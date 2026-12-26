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

const said = (e: FakeEngine) => e.log.map((x) => x.text);

/** Tap Done on whatever weighted set is up, once any rest is over and it's been on screen `dwell` ms. */
function doneWhenReady(dwell = 9000) {
  let since = 0;
  let lastKey = '';
  return (s: Session, t: number) => {
    const x = s.exercises[s.currentIndex];
    const i = currentSetIndex(x);
    const key = `${s.currentIndex}:${i}:${!!s.timer}`;
    if (key !== lastKey) { lastKey = key; since = t; }
    if (s.timer || i === -1 || x.exercise.type !== 'weighted' || t - since < dwell) return s;
    return completeWeightedSet(s, s.currentIndex, i, t);
  };
}

describe('what gets said', () => {
  it('says times naturally', () => {
    expect(sayTime(20)).toBe('20 seconds');
    expect(sayTime(60)).toBe('1 minute');
    expect(sayTime(90)).toBe('1 minute 30');
  });

  it('holds: every 10 seconds, then 5 to 1; get ready: 3, 2, 1; rest: nothing', () => {
    expect(calloutsFor({ kind: 'hold', startedAt: 0, durationSeconds: 45, exerciseIndex: 0, setIndex: 0 }).map((x) => x.text))
      .toEqual(['40 seconds', '30 seconds', '20 seconds', '10 seconds', '5', '4', '3', '2', '1']);
    expect(calloutsFor({ kind: 'getReady', startedAt: 0, durationSeconds: 5, exerciseIndex: 0, setIndex: 0 }).map((x) => x.text))
      .toEqual(['3', '2', '1']);
    expect(calloutsFor({ kind: 'rest', startedAt: 0, durationSeconds: 90 })).toEqual([]);
  });
});

describe('timed hold', () => {
  it('announces the set, counts in, reads every cue, then time left and the countdown', () => {
    const engine = new FakeEngine();
    const s0 = sessionWith([plank(45)]);
    const coach = new VoiceCoach(engine, s0.id);
    run(startTimedSet(s0, 0, 0, 1000), 55_000, engine, coach, 1000);
    expect(said(engine)).toEqual([
      'Plank, set 1', '3', '2', '1',
      'Squeeze your glutes', 'Keep your hips level', 'Breathe slowly',
      '30 seconds', '20 seconds', '10 seconds', '5', '4', '3', '2', '1',
    ]);
    expect(engine.log.some((x) => x.cut)).toBe(false);
    checkTiming(engine.log);
    const holdEnd = 1000 + 5000 + 45_000;
    for (const n of [5, 4, 3, 2, 1]) {
      const spoken = engine.log.filter((x) => x.text === String(n)).pop()!;
      expect(Math.abs(spoken.start - (holdEnd - n * 1000))).toBeLessThanOrEqual(200);
    }
  });

  it('second set: the announcement, but no cues; and nothing during rest', () => {
    const engine = new FakeEngine();
    const s0 = sessionWith([plank(20)]);
    const coach = new VoiceCoach(engine, s0.id);
    let r = run(startTimedSet(s0, 0, 0, 0), 25_000, engine, coach, 0);
    engine.log = [];
    r = run(r.session, 30_000, engine, coach, r.t); // the 30-second rest
    expect(engine.log).toHaveLength(0);
    run(startTimedSet(r.session, 0, currentSetIndex(r.session.exercises[0]), r.t), 30_000, engine, coach, r.t);
    expect(said(engine)[0]).toBe('Plank, set 2');
    expect(said(engine).some((t) => t.includes('glutes'))).toBe(false);
  });

  it('a short hold still reads every cue, skipping countdown numbers it would talk over', () => {
    const engine = new FakeEngine();
    const s0 = sessionWith([plank(10, 1, 0)]);
    const coach = new VoiceCoach(engine, s0.id);
    run(startTimedSet(s0, 0, 0, 0), 12_000, engine, coach, 0);
    const texts = said(engine);
    expect(texts.slice(0, 4)).toEqual(['Plank, set 1', 'Squeeze your glutes', 'Keep your hips level', 'Breathe slowly']);
    expect(texts.at(-1)).toBe('1');
    expect(engine.log.some((x) => x.cut)).toBe(false);
    checkTiming(engine.log);
  });

  it('a slow phone voice never gets talked over', () => {
    const engine = new FakeEngine(2.5);
    const s0 = sessionWith([plank(20, 1)]);
    const coach = new VoiceCoach(engine, s0.id);
    run(startTimedSet(s0, 0, 0, 0), 30_000, engine, coach, 0);
    expect(said(engine)).toContain('Breathe slowly');
    expect(engine.log.some((x) => x.cut)).toBe(false);
    checkTiming(engine.log);
  });

  it('each side: "Switch sides" between left and right, announced once per set', () => {
    const engine = new FakeEngine();
    const s0 = sessionWith([{ ...plank(20, 1), perSide: true, switchSeconds: 5 }]);
    const coach = new VoiceCoach(engine, s0.id);
    run(startTimedSet(s0, 0, 0, 0), 60_000, engine, coach, 0);
    const texts = said(engine);
    expect(texts[0]).toBe('Plank, set 1, left side');
    expect(texts).toContain('Switch sides');
    expect(texts.filter((t) => t.includes('glutes'))).toHaveLength(1);
    checkTiming(engine.log);
  });
});

describe('weighted exercises', () => {
  it('in a circuit: each set announced after rest, cues the first time only', () => {
    const engine = new FakeEngine();
    const s0 = sessionWith([weighted('Press', 2, 30), weighted('Row', 2, 30)]);
    const coach = new VoiceCoach(engine, s0.id);
    let s = s0;
    const act = doneWhenReady();
    s = run(s, 200_000, engine, coach, 0, act).session;
    expect(said(engine)).toEqual([
      'Press, set 1', 'Press tip one', 'Press tip two', 'Press tip three',
      'Row, set 1', 'Row tip one', 'Row tip two', 'Row tip three',
      'Press, set 2',
      'Row, set 2',
    ]);
    expect(engine.log.some((x) => x.cut)).toBe(false);
    checkTiming(engine.log);
    // Announcements come after the rest, never during it.
    const row1 = engine.log.find((x) => x.text === 'Row, set 1')!;
    expect(row1.start).toBeGreaterThan(9000 + 30_000);
  });

  it('each side: left and right are announced', () => {
    const engine = new FakeEngine();
    const s0 = sessionWith([{ ...weighted('Lunge', 1, 30), perSide: true }]);
    run(s0, 30_000, engine, new VoiceCoach(engine, s0.id), 0, doneWhenReady());
    expect(said(engine).filter((t) => t.startsWith('Lunge, set'))).toEqual(['Lunge, set 1, left side', 'Lunge, set 1, right side']);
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
    run(s0, 8000, e1, new VoiceCoach(e1, s0.id, store), 0);
    expect(e1.log.length).toBe(4);
    const e2 = new FakeEngine();
    run(s0, 8000, e2, new VoiceCoach(e2, s0.id, store), 10_000);
    expect(e2.log).toHaveLength(0);
  });
});
