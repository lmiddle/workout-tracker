import { describe, expect, it } from 'vitest';
import type { Exercise, Session } from '../db/types';
import { addSection, newExercise, newProgram, removeSection, upsertExercise } from '../db/model';
import { advanceTimers, completeWeightedSet, currentSetIndex, startSession, startTimedSet } from './session';
import { calloutsFor, estimateSeconds, sayTime, VoiceCoach, type KeyValueStore, type SpeechEngine } from './voice';

interface Spoken { text: string; start: number; end: number; cut: boolean }

/** Speaks for exactly the estimated time (the coach's own guess), on a fake clock. */
class FakeEngine implements SpeechEngine {
  log: Spoken[] = [];
  now = 0;
  private current: (Spoken & { onDone: () => void }) | null = null;
  /** Make the "voice" slower than the estimate, like a slow phone voice. */
  constructor(private slowness = 1) {}
  speak(text: string, onDone: () => void) {
    if (this.current) throw new Error(`talked over "${this.current.text}" with "${text}"`);
    const s = { text, start: this.now, end: this.now + estimateSeconds(text) * 1000 * this.slowness, cut: false };
    this.log.push(s);
    this.current = { ...s, onDone };
    this.current = Object.assign(s, { onDone });
  }
  cancel() {
    if (!this.current) return;
    this.current.cut = true;
    this.current.end = this.now;
    this.current = null;
  }
  tick(now: number) {
    this.now = now;
    if (this.current && now >= this.current.end) {
      const c = this.current;
      this.current = null;
      c.onDone();
    }
  }
}

class MemoryStore implements KeyValueStore {
  data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
}

const cues: Exercise['cues'] = ['Squeeze your glutes', 'Keep your hips level', 'Breathe slowly'];
const plank = (seconds: number, sets = 2, getReady = 5): Exercise => ({
  ...newExercise('timed', 'Plank'), cues, sets, targetDurationSeconds: seconds, getReadySeconds: getReady, restSeconds: 30,
});
const weighted = (name: string, sets = 2, rest = 30): Exercise => ({
  ...newExercise('weighted', name), cues: [`${name} tip one`, `${name} tip two`, `${name} tip three`], sets, restSeconds: rest,
});

function sessionWith(exercises: Exercise[]): Session {
  let p = removeSection(newProgram('P', 0), 'workout');
  p = addSection(p, 'Main');
  const id = p.sections[1].id;
  p = removeSection(p, 'mobility');
  for (const e of exercises) p = upsertExercise(p, id, e);
  return startSession(p, 0);
}

/** Run the clock forward, letting timers and the coach do their thing. `act` can tap buttons along the way. */
function run(
  session: Session,
  ms: number,
  engine: FakeEngine,
  coach: VoiceCoach,
  from: number,
  act?: (s: Session, t: number) => Session,
): { session: Session; t: number } {
  let s = session;
  let t = from;
  for (; t <= from + ms; t += 100) {
    engine.tick(t);
    s = advanceTimers(s, t).session;
    if (act) s = act(s, t);
    coach.update(s, t);
  }
  return { session: s, t };
}

/** Nothing ever overlaps, and countdown numbers land on time. */
function checkTiming(log: Spoken[]) {
  for (let i = 1; i < log.length; i++) expect(log[i].start).toBeGreaterThanOrEqual(log[i - 1].end);
}

describe('what gets said', () => {
  it('says times naturally', () => {
    expect(sayTime(20)).toBe('20 seconds');
    expect(sayTime(60)).toBe('1 minute');
    expect(sayTime(90)).toBe('1 minute 30');
    expect(sayTime(120)).toBe('2 minutes');
  });

  it('holds: every 10 seconds, then 5 to 1', () => {
    const c = calloutsFor({ kind: 'hold', startedAt: 0, durationSeconds: 45, exerciseIndex: 0, setIndex: 0 });
    expect(c.map((x) => x.text)).toEqual(['40 seconds', '30 seconds', '20 seconds', '10 seconds', '5', '4', '3', '2', '1']);
  });

  it('rest: every 30 seconds and at 10, then 5 to 1', () => {
    const c = calloutsFor({ kind: 'rest', startedAt: 0, durationSeconds: 90 });
    expect(c.map((x) => x.text)).toEqual(['1 minute', '30 seconds', '10 seconds', '5', '4', '3', '2', '1']);
  });

  it('get ready: a heads-up then 3, 2, 1', () => {
    const c = calloutsFor({ kind: 'getReady', startedAt: 0, durationSeconds: 5, exerciseIndex: 0, setIndex: 0 });
    expect(c.map((x) => x.text)).toEqual(['Get ready', '3', '2', '1']);
    const sw = calloutsFor({ kind: 'getReady', startedAt: 0, durationSeconds: 5, exerciseIndex: 0, setIndex: 1, switching: true });
    expect(sw[0].text).toBe('Switch sides');
  });
});

describe('timed hold', () => {
  it('get ready, countdown, tips after it, time left, final countdown, with no overlaps', () => {
    const engine = new FakeEngine();
    const s0 = sessionWith([plank(45)]);
    const coach = new VoiceCoach(engine, s0.id);
    const s1 = startTimedSet(s0, 0, 0, 1000);
    run(s1, 55_000, engine, coach, 1000);
    const texts = engine.log.map((x) => x.text);
    expect(texts).toEqual([
      'Get ready', '3', '2', '1',
      'Plank. Squeeze your glutes', 'Keep your hips level', 'Breathe slowly',
      '30 seconds', '20 seconds', '10 seconds', '5', '4', '3', '2', '1',
    ]);
    // "40 seconds" is skipped because the tips are still being read then.
    expect(engine.log.some((x) => x.cut)).toBe(false);
    checkTiming(engine.log);
    // Countdown numbers start within a fraction of a second of their moment.
    const holdStart = 1000 + 5000;
    const holdEnd = holdStart + 45_000;
    for (const n of [5, 4, 3, 2, 1]) {
      const spoken = engine.log.filter((x) => x.text === String(n)).pop()!;
      expect(Math.abs(spoken.start - (holdEnd - n * 1000))).toBeLessThanOrEqual(200);
    }
  });

  it('tips are read only for the first set', () => {
    const engine = new FakeEngine();
    const s0 = sessionWith([plank(20)]);
    const coach = new VoiceCoach(engine, s0.id);
    let r = run(startTimedSet(s0, 0, 0, 0), 30_000, engine, coach, 0);
    engine.log = [];
    r = run(startTimedSet(r.session, 0, currentSetIndex(r.session.exercises[0]), r.t), 30_000, engine, coach, r.t);
    expect(engine.log.map((x) => x.text).some((t) => t.includes('glutes') || t.includes('hips'))).toBe(false);
  });

  it('a short hold reads only the tips that fit, and never cuts the countdown', () => {
    const engine = new FakeEngine();
    const s0 = sessionWith([plank(10, 1, 0)]);
    const coach = new VoiceCoach(engine, s0.id);
    run(startTimedSet(s0, 0, 0, 0), 12_000, engine, coach, 0);
    const texts = engine.log.map((x) => x.text);
    expect(texts[0]).toBe('Plank. Squeeze your glutes');
    expect(texts.slice(-5)).toEqual(['5', '4', '3', '2', '1']);
    expect(texts).not.toContain('Breathe slowly');
    expect(engine.log.some((x) => x.cut)).toBe(false);
    checkTiming(engine.log);
  });

  it('if the phone voice is slower than expected, the countdown still wins', () => {
    const engine = new FakeEngine(2.5);
    const s0 = sessionWith([plank(10, 1, 0)]);
    const coach = new VoiceCoach(engine, s0.id);
    run(startTimedSet(s0, 0, 0, 0), 12_000, engine, coach, 0);
    expect(engine.log.slice(-5).map((x) => x.text)).toEqual(['5', '4', '3', '2', '1']);
    const five = engine.log.find((x) => x.text === '5')!;
    expect(Math.abs(five.start - 5000)).toBeLessThanOrEqual(200);
    checkTiming(engine.log);
  });
});

describe('weighted exercises in a circuit', () => {
  it('reads each exercise\'s tips once, during rest if needed, without clashing with the rest countdown', () => {
    const engine = new FakeEngine();
    const s0 = sessionWith([weighted('Press', 2, 30), weighted('Row', 2, 30)]);
    const coach = new VoiceCoach(engine, s0.id);
    // Tap Done whenever the rest is over and the current set has been on screen a few seconds.
    let lastDone = 0;
    const act = (s: Session, t: number) => {
      if (s.timer || t - lastDone < 9000) return s;
      const i = currentSetIndex(s.exercises[s.currentIndex]);
      if (i === -1) return s;
      lastDone = t;
      return completeWeightedSet(s, s.currentIndex, i, t);
    };
    run(s0, 200_000, engine, coach, 0, act);
    const texts = engine.log.map((x) => x.text);
    expect(texts.filter((t) => t.startsWith('Press. '))).toHaveLength(1);
    expect(texts.filter((t) => t.startsWith('Row. '))).toHaveLength(1);
    expect(texts.filter((t) => t.includes('tip')).length).toBe(6);
    expect(engine.log.some((x) => x.cut)).toBe(false);
    checkTiming(engine.log);
  });

  it('tapping quickly past an exercise stays quiet', () => {
    const engine = new FakeEngine();
    const s0 = sessionWith([weighted('Press'), weighted('Row')]);
    const coach = new VoiceCoach(engine, s0.id);
    run({ ...s0, currentIndex: 1 }, 300, engine, coach, 0);
    run({ ...s0, currentIndex: 0 }, 300, engine, coach, 400);
    expect(engine.log).toHaveLength(0);
  });

  it('remembers across reopening the app', () => {
    const store = new MemoryStore();
    const s0 = sessionWith([weighted('Press')]);
    const e1 = new FakeEngine();
    run(s0, 3000, e1, new VoiceCoach(e1, s0.id, store), 0);
    expect(e1.log.length).toBeGreaterThan(0);
    const e2 = new FakeEngine();
    run(s0, 3000, e2, new VoiceCoach(e2, s0.id, store), 5000);
    expect(e2.log).toHaveLength(0);
  });
});
