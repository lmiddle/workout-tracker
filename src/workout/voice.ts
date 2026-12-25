// Spoken coaching: an exercise's tips the first time it comes up in a workout,
// time left during holds and rest, and a 5-4-3-2-1 countdown.
//
// The one rule that matters most: never talk over itself. Only one thing is
// spoken at a time, and when two things want the same moment:
// - the countdown always wins (it cuts off anything else);
// - a time-left callout ("20 seconds") is simply skipped if something else is
//   being said, since a late "20 seconds" would be wrong;
// - a tip is only started if it can finish before the countdown begins, using a
//   cautious estimate of how long it takes to say. Tips that don't fit are dropped.
//
// The logic is in `VoiceCoach`, driven by `update(session, now)` several times
// a second. It talks to the phone's voice through a small `SpeechEngine`, so tests
// can swap in a fake engine and a fake clock.

import type { Session, TimerState } from '../db/types';
import { currentSetIndex } from './session';

export interface SpeechEngine {
  /** Start saying `text`. Call `onDone` when it finishes or is cut off. */
  speak(text: string, onDone: () => void): void;
  /** Stop whatever is being said. */
  cancel(): void;
  /** Whether the engine is still talking, if it can tell. */
  isSpeaking?(): boolean;
}

/** Spoken words per second, on the slow side so estimates err long. */
const WORDS_PER_SECOND = 2.4;

/** Roughly how long `text` takes to say, in seconds. */
export function estimateSeconds(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return 0.35 + words / WORDS_PER_SECOND;
}

/** 20 -> "20 seconds", 60 -> "1 minute", 90 -> "1 minute 30". */
export function sayTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (!m) return `${s} seconds`;
  const mins = m === 1 ? '1 minute' : `${m} minutes`;
  return s ? `${mins} ${s}` : mins;
}

export interface Callout {
  /** Seconds left on the timer when this is said. */
  at: number;
  text: string;
  /** Countdown numbers: always said, cutting off anything else. */
  must: boolean;
}

/**
 * What to say during a timer, latest first.
 * - Holds: time left every 10 seconds, then 5, 4, 3, 2, 1.
 * - Rest: every 30 seconds and at 10 seconds, then 5, 4, 3, 2, 1.
 * - Get-ready: "Get ready" (or "Switch sides"), then 3, 2, 1 (5 to 1 if it's 8 seconds or longer).
 */
export function calloutsFor(t: TimerState): Callout[] {
  const d = t.durationSeconds;
  const out: Callout[] = [];
  const countdown = (from: number) => {
    for (let n = from; n >= 1; n--) out.push({ at: n, text: String(n), must: true });
  };
  if (t.kind === 'getReady') {
    if (d >= 2) out.push({ at: d, text: t.switching ? 'Switch sides' : 'Get ready', must: false });
    countdown(d >= 8 ? 5 : Math.min(3, d - 2));
    return out;
  }
  const marks = new Set<number>();
  const step = t.kind === 'hold' ? 10 : 30;
  for (let at = step; at < d; at += step) if (at > 5) marks.add(at);
  if (t.kind === 'rest' && d > 12) marks.add(10);
  for (const at of [...marks].sort((a, b) => b - a)) out.push({ at, text: sayTime(at), must: false });
  countdown(Math.min(5, d - 1));
  return out;
}

/** Minimal storage (localStorage in the app) so tips aren't repeated if the app is reopened mid-workout. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const TIPS_KEY = 'voice-tips';
/** Wait this long on a weighted exercise before reading its tips, so tapping past it stays quiet. */
const SETTLE_MS = 1200;
/** Pause after a hold starts (and its beep) before the tips. */
const AFTER_GO_MS = 500;
/** Leave at least this much quiet before a countdown starts. */
const MARGIN_MS = 400;
/** A callout is only said within this long of its moment; older ones (app was asleep) are dropped. */
const FRESH_MS = 800;

export class VoiceCoach {
  private speakingId = 0;
  private nextId = 1;
  private speakingTip = false;
  /** Safety net in case the engine never reports the end. */
  private busyUntil = 0;
  private tipQueue: string[] = [];
  private tipQueueFor = -1;
  private timerKey = '';
  private prevRemainingMs = Infinity;
  private currentIndex = -1;
  private currentSince = 0;
  private tipsDone = new Set<number>();

  constructor(
    private engine: SpeechEngine,
    private sessionId: string,
    private store?: KeyValueStore,
  ) {
    try {
      const saved = JSON.parse(store?.getItem(TIPS_KEY) ?? 'null') as { sessionId: string; done: number[] } | null;
      if (saved?.sessionId === sessionId) this.tipsDone = new Set(saved.done);
    } catch {
      // ignore
    }
  }

  /** Go quiet and forget anything queued. */
  stop(): void {
    if (this.speakingId) this.engine.cancel();
    this.speakingId = 0;
    this.speakingTip = false;
    this.tipQueue = [];
  }

  update(session: Session, now: number): void {
    if (session.status !== 'in_progress') {
      this.stop();
      return;
    }
    const nextMustAt = this.handleTimer(session.timer, now);
    this.handleTips(session, now, nextMustAt);
  }

  private quiet(now: number): boolean {
    if (!this.speakingId) return true;
    return now > this.busyUntil && !this.engine.isSpeaking?.();
  }

  private say(text: string, now: number, tip: boolean): void {
    if (this.speakingId) this.engine.cancel();
    const id = this.nextId++;
    this.speakingId = id;
    this.speakingTip = tip;
    this.busyUntil = now + estimateSeconds(text) * 2000 + 1500;
    const done = () => {
      if (this.speakingId === id) {
        this.speakingId = 0;
        this.speakingTip = false;
      }
    };
    try {
      this.engine.speak(text, done);
    } catch {
      done(); // the phone's voice failed: stay quiet rather than get stuck
    }
  }

  /** Say any callout that's due. Returns when the next countdown number is due (ms clock time), or Infinity. */
  private handleTimer(t: TimerState | null, now: number): number {
    if (!t) {
      this.timerKey = '';
      return Infinity;
    }
    const key = t.kind === 'rest' ? `rest|${t.startedAt}` : `${t.kind}|${t.startedAt}|${t.exerciseIndex}|${t.setIndex}`;
    if (key !== this.timerKey) {
      this.timerKey = key;
      this.prevRemainingMs = t.durationSeconds * 1000 + 1;
    }
    const remaining = t.startedAt + t.durationSeconds * 1000 - now;
    const callouts = calloutsFor(t);
    const due = callouts.filter(
      (c) => this.prevRemainingMs > c.at * 1000 && c.at * 1000 >= remaining && remaining > c.at * 1000 - FRESH_MS,
    );
    this.prevRemainingMs = remaining;

    const nextMust = (after: number) => {
      const c = callouts.find((x) => x.must && x.at * 1000 < after);
      return c ? now + (remaining - c.at * 1000) : Infinity;
    };

    const c = due[due.length - 1];
    if (c) {
      if (c.must) {
        if (this.speakingTip) this.tipQueue = [];
        this.say(c.text, now, false);
      } else if (this.quiet(now) && now + estimateSeconds(c.text) * 1000 <= nextMust(remaining) - MARGIN_MS) {
        this.say(c.text, now, false);
      }
    }
    return nextMust(remaining);
  }

  private handleTips(session: Session, now: number, nextMustAt: number): void {
    const idx = session.currentIndex;
    const x = session.exercises[idx];
    const t = session.timer;
    if (idx !== this.currentIndex) {
      this.currentIndex = idx;
      this.currentSince = now;
    }
    // Moved on: tips for another exercise stop.
    if (this.tipQueueFor !== idx) {
      this.tipQueue = [];
      if (this.speakingTip) this.stop();
      this.tipQueueFor = -1;
    }
    if (!x) return;

    const cues = x.exercise.cues.map((c) => c.trim()).filter(Boolean);
    if (!this.tipsDone.has(idx) && cues.length && !x.skipped && currentSetIndex(x) !== -1) {
      const ready =
        x.exercise.type === 'timed'
          ? // Timed: right after the get-ready countdown, as the first hold starts.
            t?.kind === 'hold' && t.exerciseIndex === idx && now - t.startedAt >= AFTER_GO_MS
          : // Weighted: once it's been on screen a moment (rest may still be running).
            (!t || t.kind === 'rest') && now - this.currentSince >= SETTLE_MS;
      if (ready) {
        this.tipsDone.add(idx);
        this.save();
        this.tipQueue = [`${x.exercise.name}. ${cues[0]}`, ...cues.slice(1)];
        this.tipQueueFor = idx;
      }
    }

    if (this.tipQueue.length && this.tipQueueFor === idx && this.quiet(now)) {
      const text = this.tipQueue[0];
      if (now + estimateSeconds(text) * 1000 > nextMustAt - MARGIN_MS) {
        this.tipQueue = []; // not enough time before the countdown: skip the rest
      } else {
        this.tipQueue.shift();
        this.say(text, now, true);
      }
    }
  }

  private save(): void {
    try {
      this.store?.setItem(TIPS_KEY, JSON.stringify({ sessionId: this.sessionId, done: [...this.tipsDone] }));
    } catch {
      // ignore (private mode, full storage)
    }
  }
}

// ---------------------------------------------------------------------------
// The phone's voice
// ---------------------------------------------------------------------------

export const speechSupported = (): boolean => typeof window !== 'undefined' && 'speechSynthesis' in window;

let lastCancel = 0;

export const browserSpeech: SpeechEngine = {
  speak(text, onDone) {
    const synth = window.speechSynthesis;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-US';
    u.rate = 1;
    u.onend = () => onDone();
    u.onerror = () => onDone();
    // Safari can drop an utterance started right after cancel(); give it a moment.
    if (Date.now() - lastCancel < 60) window.setTimeout(() => synth.speak(u), 60);
    else synth.speak(u);
  },
  cancel() {
    lastCancel = Date.now();
    window.speechSynthesis.cancel();
  },
  isSpeaking: () => window.speechSynthesis.speaking,
};

let unlocked = false;

/** iPhone only lets a page speak after a tap: call from a tap handler (done in `unlockAudio`). */
export function unlockSpeech(): void {
  if (unlocked || !speechSupported()) return;
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    window.speechSynthesis.speak(u);
    unlocked = true;
  } catch {
    // ignore
  }
}
