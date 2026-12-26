// Spoken coaching during a workout.
//
// What is said:
// - Every set: the exercise and set ("Press, set 2", "Lunge, set 1, left side").
//   Weighted: once any rest is over. Timed: as the get-ready countdown starts.
// - The first time an exercise comes up in a workout: all its focus cues, right
//   after that announcement (timed: right after the get-ready countdown).
// - Holds: time left every 10 seconds, then 5, 4, 3, 2, 1. Get-ready: 3, 2, 1.
// - Rest: nothing (the beep at the end stays).
//
// It never talks over itself and nothing is ever cut off. Only one thing is
// said at a time, in this order of importance:
// 1. announcements and cues: always said in full, in order;
// 2. countdown numbers: said if nothing else is being said (otherwise skipped);
// 3. time left ("20 seconds"): only if it can finish before the next countdown
//    number, otherwise skipped, since a late "20 seconds" would be wrong.
//
// The logic is in `VoiceCoach`, driven by `update(session, now)` several times
// a second. It talks to the phone's voice through a small `SpeechEngine`, so tests
// can swap in a fake engine and a fake clock.

import type { Session, SessionExercise, TimerState } from '../db/types';
import { currentSetIndex, setPosition } from './session';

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
  /** A countdown number (vs. a time-left callout). */
  number: boolean;
}

/**
 * Timed callouts, latest first.
 * - Holds: time left every 10 seconds, then 5, 4, 3, 2, 1.
 * - Get-ready: 3, 2, 1 (5 to 1 if it's 8 seconds or longer).
 * - Rest: none.
 */
export function calloutsFor(t: TimerState): Callout[] {
  const d = t.durationSeconds;
  const out: Callout[] = [];
  const countdown = (from: number) => {
    for (let n = from; n >= 1; n--) out.push({ at: n, text: String(n), number: true });
  };
  if (t.kind === 'rest') return out;
  if (t.kind === 'getReady') {
    countdown(d >= 8 ? 5 : Math.min(3, d - 2));
    return out;
  }
  for (let at = Math.floor((d - 1) / 10) * 10; at > 5; at -= 10) out.push({ at, text: sayTime(at), number: false });
  countdown(Math.min(5, d - 1));
  return out;
}

/** "Press, set 2" / "Lunge, set 1, left side". */
export function announceSet(x: SessionExercise, setIndex: number): string {
  const { number, side } = setPosition(x.sets, setIndex);
  return `${x.exercise.name}, set ${number}${side ? `, ${side} side` : ''}`;
}

/** Minimal storage (localStorage in the app) so nothing is repeated if the app is reopened mid-workout. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const STORE_KEY = 'voice-coach';
/** Weighted: wait this long after arriving on a set (or rest ending) before announcing it. */
const SETTLE_MS = 1000;
/** Pause after a hold starts (and its beep) before the cues. */
const AFTER_GO_MS = 500;
/** Leave at least this much quiet before a countdown number. */
const MARGIN_MS = 300;
/** A callout is only said within this long of its moment; older ones (app was asleep) are dropped. */
const FRESH_MS = 800;

export class VoiceCoach {
  private speakingId = 0;
  private nextId = 1;
  /** Safety net in case the engine never reports the end. */
  private busyUntil = 0;
  /** Announcements and cues waiting to be said, for exercise `queueFor`. */
  private queue: string[] = [];
  private queueFor = -1;
  private speakingAnnouncement = false;
  private timerKey = '';
  private prevRemainingMs = Infinity;
  private currentIndex = -1;
  /** When the current exercise came on screen, or the last timer ended, whichever is later. */
  private settledSince = 0;
  private hadTimer = false;
  /** Exercises whose cues were read. */
  private cuesDone = new Set<number>();
  /** Sets already announced, as "exercise:set". */
  private announced = new Set<string>();

  constructor(
    private engine: SpeechEngine,
    private sessionId: string,
    private store?: KeyValueStore,
  ) {
    try {
      const saved = JSON.parse(store?.getItem(STORE_KEY) ?? 'null') as { sessionId: string; cues: number[]; sets: string[] } | null;
      if (saved?.sessionId === sessionId) {
        this.cuesDone = new Set(saved.cues);
        this.announced = new Set(saved.sets);
      }
    } catch {
      // ignore
    }
  }

  /** Go quiet and forget anything queued. */
  stop(): void {
    if (this.speakingId) this.engine.cancel();
    this.speakingId = 0;
    this.speakingAnnouncement = false;
    this.queue = [];
  }

  update(session: Session, now: number): void {
    if (session.status !== 'in_progress') {
      this.stop();
      return;
    }
    this.queueAnnouncements(session, now);
    // Queued announcements go first; timer callouts only fill the quiet.
    if (this.queue.length && this.quiet(now)) {
      this.say(this.queue.shift()!, now, true);
    }
    this.handleTimer(session.timer, now);
  }

  private quiet(now: number): boolean {
    if (!this.speakingId) return true;
    return now > this.busyUntil && !this.engine.isSpeaking?.();
  }

  private say(text: string, now: number, announcement: boolean): void {
    const id = this.nextId++;
    this.speakingId = id;
    this.speakingAnnouncement = announcement;
    this.busyUntil = now + estimateSeconds(text) * 2000 + 1500;
    const done = () => {
      if (this.speakingId === id) {
        this.speakingId = 0;
        this.speakingAnnouncement = false;
      }
    };
    try {
      this.engine.speak(text, done);
    } catch {
      done(); // the phone's voice failed: stay quiet rather than get stuck
    }
  }

  private enqueue(idx: number, items: string[]): void {
    if (this.queueFor !== idx) this.queue = [];
    this.queueFor = idx;
    this.queue.push(...items);
  }

  private cuesOf(x: SessionExercise): string[] {
    return x.exercise.cues.map((c) => c.trim()).filter(Boolean);
  }

  private queueAnnouncements(session: Session, now: number): void {
    const idx = session.currentIndex;
    const x = session.exercises[idx];
    const t = session.timer;
    if (idx !== this.currentIndex) {
      this.currentIndex = idx;
      this.settledSince = now;
      // Moved on: what was being said about another exercise stops.
      if (this.queueFor !== idx) {
        this.queue = [];
        if (this.speakingAnnouncement) this.stop();
      }
    }
    if (this.hadTimer && !t) this.settledSince = now; // rest (or a hold) just ended
    this.hadTimer = !!t;
    if (!x || x.skipped) return;

    let changed = false;
    if (x.exercise.type === 'timed') {
      if (t && t.kind !== 'rest' && t.exerciseIndex === idx) {
        const key = `${idx}:${t.setIndex}`;
        const switching = t.kind === 'getReady' && t.switching;
        // As the get-ready countdown starts (or the hold, if there's none): which exercise and set.
        if (!switching && !this.announced.has(key)) {
          this.announced.add(key);
          this.enqueue(idx, [announceSet(x, t.setIndex)]);
          changed = true;
        }
        if (switching && !this.announced.has(`${key}:switch`)) {
          this.announced.add(`${key}:switch`);
          this.enqueue(idx, ['Switch sides']);
          changed = true;
        }
        // Right after the countdown, the first time: every cue.
        if (t.kind === 'hold' && now - t.startedAt >= AFTER_GO_MS && !this.cuesDone.has(idx)) {
          this.cuesDone.add(idx);
          const cues = this.cuesOf(x);
          if (cues.length) this.enqueue(idx, cues);
          changed = true;
        }
      }
    } else {
      // Weighted: once rest is over and the set has been on screen a moment.
      const i = currentSetIndex(x);
      const key = `${idx}:${i}`;
      if (i !== -1 && !t && now - this.settledSince >= SETTLE_MS && !this.announced.has(key)) {
        this.announced.add(key);
        const items = [announceSet(x, i)];
        if (!this.cuesDone.has(idx)) {
          this.cuesDone.add(idx);
          items.push(...this.cuesOf(x));
        }
        this.enqueue(idx, items);
        changed = true;
      }
    }
    if (changed) this.save();
  }

  /** Say a timer callout if one is due and nothing else is being said. */
  private handleTimer(t: TimerState | null, now: number): void {
    if (!t) {
      this.timerKey = '';
      return;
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
    const c = due[due.length - 1];
    if (!c || !this.quiet(now) || this.queue.length) return;
    if (!c.number) {
      const next = callouts.find((x) => x.number && x.at * 1000 < remaining);
      const nextAt = next ? now + (remaining - next.at * 1000) : Infinity;
      if (now + estimateSeconds(c.text) * 1000 > nextAt - MARGIN_MS) return;
    }
    this.say(c.text, now, false);
  }

  private save(): void {
    try {
      this.store?.setItem(
        STORE_KEY,
        JSON.stringify({ sessionId: this.sessionId, cues: [...this.cuesDone], sets: [...this.announced] }),
      );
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
