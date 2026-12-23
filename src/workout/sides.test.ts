import { describe, expect, it } from 'vitest';
import type { Exercise, LastPerformance, LoggedSet } from '../db/types';
import { describeExercise, newExercise, newProgram, upsertExercise } from '../db/model';
import {
  addSet, advanceTimers, completeWeightedSet, lastSetFor, prefillSets, setLabel, startSession, startTimedSet,
  stopTimedSet, updateSet,
} from './session';

const lunge: Exercise = { ...newExercise('weighted', 'Lunge'), sets: 2, targetReps: 8, targetWeight: 20, restSeconds: 60, perSide: true };
const sidePlank: Exercise = {
  ...newExercise('timed', 'Side plank'), sets: 1, targetDurationSeconds: 30, getReadySeconds: 3, restSeconds: 45, perSide: true, switchSeconds: 5,
};
// A second exercise follows, so the last set here is not the end of the workout (which has no rest).
const start = (e: Exercise, history = new Map<string, LastPerformance>()) =>
  startSession(upsertExercise(upsertExercise(newProgram('P', 0), 'workout', e), 'workout', newExercise('weighted', 'Next')), 0, history);

describe('each side: planning', () => {
  it('plans every set as left then right, labelled per side', () => {
    const s = start(lunge);
    const sets = s.exercises[0].sets;
    expect(sets.map((x) => x.side)).toEqual(['left', 'right', 'left', 'right']);
    expect(sets.map((_, i) => setLabel(sets, i))).toEqual(['Set 1 · Left', 'Set 1 · Right', 'Set 2 · Left', 'Set 2 · Right']);
  });

  it('describes the target with "each side"', () => {
    expect(describeExercise(lunge, 'lb')).toBe('2 × 8 each side @ 20 lb');
    expect(describeExercise(sidePlank, 'lb')).toBe('1 × 0:30 hold each side');
  });

  it('exercises saved before this feature stay one-sided', () => {
    const old = { ...lunge } as Partial<Exercise>;
    delete old.perSide;
    const sets = start(old as Exercise).exercises[0].sets;
    expect(sets).toHaveLength(2);
    expect(sets.every((x) => x.side === undefined)).toBe(true);
  });
});

describe('each side: logging', () => {
  it('no rest between left and right; rest after the right side', () => {
    let s = start(lunge);
    s = completeWeightedSet(s, 0, 0, 1000);
    expect(s.timer).toBeNull();
    s = completeWeightedSet(s, 0, 1, 2000);
    expect(s.timer).toMatchObject({ kind: 'rest', durationSeconds: 60 });
  });

  it('a change to one side carries to that side only', () => {
    let s = start(lunge);
    s = updateSet(s, 0, 0, { weight: 15 }); // weaker left
    s = completeWeightedSet(s, 0, 0, 1);
    const sets = s.exercises[0].sets as Extract<LoggedSet, { kind: 'weighted' }>[];
    expect(sets.map((x) => x.weight)).toEqual([15, 20, 15, 20]);
  });

  it('adding a set adds one of each side', () => {
    let s = start(lunge);
    s = updateSet(s, 0, 3, { reps: 6 });
    s = addSet(s, 0);
    const sets = s.exercises[0].sets as Extract<LoggedSet, { kind: 'weighted' }>[];
    expect(sets).toHaveLength(6);
    expect(sets.slice(4).map((x) => [x.side, x.reps])).toEqual([['left', 8], ['right', 6]]);
    expect(setLabel(sets, 5)).toBe('Set 3 · Right');
  });
});

describe('each side: timed holds', () => {
  it('left hold -> switch countdown -> right hold -> rest, from timestamps', () => {
    let s = startTimedSet(start(sidePlank), 0, 0, 0);
    // 3s get ready + 30s left + 5s switch + 30s right = 68s, then rest.
    let r = advanceTimers(s, 33_500);
    expect(r.session.timer).toMatchObject({ kind: 'getReady', switching: true, setIndex: 1, durationSeconds: 5 });
    expect(r.events).toEqual(['holdStarted', 'holdFinished']);
    r = advanceTimers(r.session, 38_100);
    expect(r.session.timer).toMatchObject({ kind: 'hold', setIndex: 1 });
    expect(r.events).toEqual(['holdStarted']);
    r = advanceTimers(r.session, 68_100);
    expect(r.session.timer).toMatchObject({ kind: 'rest', durationSeconds: 45 });
    const sets = r.session.exercises[0].sets as Extract<LoggedSet, { kind: 'timed' }>[];
    expect(sets.map((x) => [x.side, x.durationSeconds])).toEqual([['left', 30], ['right', 30]]);

    // A phone asleep through the whole thing still logs both sides.
    s = startTimedSet(start(sidePlank), 0, 0, 0);
    expect(advanceTimers(s, 200_000).session.exercises[0].sets.every((x) => x.status === 'done')).toBe(true);
  });

  it('stopping the left early still moves on to the right side', () => {
    let s = startTimedSet(start({ ...sidePlank, getReadySeconds: 0 }), 0, 0, 0);
    s = stopTimedSet(s, 20_000);
    expect(s.exercises[0].sets[0]).toMatchObject({ status: 'done', durationSeconds: 20 });
    expect(s.timer).toMatchObject({ kind: 'getReady', switching: true, setIndex: 1 });
  });

  it('switch countdown of 0 goes straight into the right hold', () => {
    const s = startTimedSet(start({ ...sidePlank, getReadySeconds: 0, switchSeconds: 0 }), 0, 0, 0);
    const r = advanceTimers(s, 30_100);
    expect(r.session.timer).toMatchObject({ kind: 'hold', setIndex: 1, startedAt: 30_000 });
    expect(r.events).toEqual(['holdFinished', 'holdStarted']);
  });
});

describe('each side: last time', () => {
  const done = (side: 'left' | 'right' | undefined, weight: number): LoggedSet => ({
    kind: 'weighted', status: 'done', weight, reps: 8, completedAt: 1, ...(side ? { side } : {}),
  });

  it('prefills left from left and right from right', () => {
    const last: LastPerformance = { sessionId: 'a', date: 0, exercise: lunge, sets: [done('left', 15), done('right', 20)] };
    const sets = prefillSets(lunge, last) as Extract<LoggedSet, { kind: 'weighted' }>[];
    expect(sets.map((x) => [x.side, x.weight])).toEqual([['left', 15], ['right', 20], ['left', 15], ['right', 20]]);
  });

  it('turning "each side" on or off keeps a sensible prefill', () => {
    const plain = { ...lunge, perSide: false };
    const lastPlain: LastPerformance = { sessionId: 'a', date: 0, exercise: plain, sets: [done(undefined, 25)] };
    expect((prefillSets(lunge, lastPlain) as Extract<LoggedSet, { kind: 'weighted' }>[]).map((x) => x.weight)).toEqual([25, 25, 25, 25]);
    const lastSided: LastPerformance = { sessionId: 'a', date: 0, exercise: lunge, sets: [done('left', 15), done('right', 20)] };
    expect((prefillSets(plain, lastSided) as Extract<LoggedSet, { kind: 'weighted' }>[]).map((x) => x.weight)).toEqual([15, 15]);
    expect(lastSetFor([], 0, 'left')).toBeNull();
  });
});
