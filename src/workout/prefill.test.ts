import { describe, expect, it } from 'vitest';
import type { Exercise, LastPerformance, TimedSet, WeightedSet } from '../db/types';
import { historyKey, newExercise, newProgram, upsertExercise } from '../db/model';
import { completeWeightedSet, prefillSets, startSession, startTimedSet, stopTimedSet, updateSet } from './session';

const squat: Exercise = { ...newExercise('weighted', 'Squat'), sets: 3, targetWeight: 135, targetReps: 8 };
const w = (weight: number | null, reps: number): WeightedSet => ({ kind: 'weighted', status: 'done', weight, reps, completedAt: 1 });
const last = (sets: WeightedSet[] | TimedSet[], exercise: Exercise = squat): LastPerformance => ({ sessionId: 's', date: 1, exercise, sets });

describe('prefillSets', () => {
  it('uses targets when there is no history', () => {
    expect(prefillSets(squat, null).map((s) => [(s as WeightedSet).weight, (s as WeightedSet).reps])).toEqual([
      [135, 8], [135, 8], [135, 8],
    ]);
  });

  it('copies each set from last time, repeating the final set if there were fewer', () => {
    const sets = prefillSets(squat, last([w(140, 8), w(145, 6)])) as WeightedSet[];
    expect(sets.map((s) => [s.weight, s.reps])).toEqual([[140, 8], [145, 6], [145, 6]]);
    expect(sets.every((s) => s.status === 'pending' && !s.touched)).toBe(true);
  });

  it('keeps the program set count, not last time\'s', () => {
    expect(prefillSets({ ...squat, sets: 2 }, last([w(1, 1), w(2, 2), w(3, 3)]))).toHaveLength(2);
  });

  it('keeps bodyweight sets as bodyweight', () => {
    expect((prefillSets(squat, last([w(null, 12)]))[0] as WeightedSet).weight).toBeNull();
  });

  it('uses the program targets if they were edited since last time', () => {
    const bumped = { ...squat, targetWeight: 155 };
    expect((prefillSets(bumped, last([w(140, 8)]))[0] as WeightedSet).weight).toBe(155);
  });

  it('timed: repeats last planned hold, not the time actually held', () => {
    const plank = { ...newExercise('timed', 'Plank'), sets: 2, targetDurationSeconds: 30 };
    const held: TimedSet = { kind: 'timed', status: 'done', targetSeconds: 40, durationSeconds: 25, completedAt: 1 };
    const sets = prefillSets(plank, last([held], plank)) as TimedSet[];
    expect(sets.map((s) => s.targetSeconds)).toEqual([40, 40]);
    expect(sets[0].durationSeconds).toBeNull();
  });
});

describe('startSession with history', () => {
  it('prefills and records the last-time reference', () => {
    const p = upsertExercise(newProgram('P', 0), 'workout', squat);
    const history = new Map([[historyKey(squat.id, 'weighted'), last([w(150, 5)])]]);
    const s = startSession(p, 0, history);
    expect((s.exercises[0].sets[2] as WeightedSet).weight).toBe(150);
    expect(s.exercises[0].lastTime?.sets).toHaveLength(1);
  });
});

describe('carry forward', () => {
  const start = () => startSession(upsertExercise(newProgram('P', 0), 'workout', squat), 0);

  it('a changed set passes its values to later untouched sets', () => {
    let s = start();
    s = updateSet(s, 0, 0, { weight: 145 });
    s = updateSet(s, 0, 2, { reps: 5 }); // set 3 edited by hand: must be left alone
    s = completeWeightedSet(s, 0, 0, 1);
    const sets = s.exercises[0].sets as WeightedSet[];
    expect(sets.map((x) => [x.weight, x.reps])).toEqual([[145, 8], [145, 8], [135, 5]]);
  });

  it('confirming an unchanged set changes nothing else', () => {
    let s = start();
    s = updateSet(s, 0, 1, { weight: 100 });
    s = completeWeightedSet(s, 0, 0, 1);
    expect((s.exercises[0].sets[1] as WeightedSet).weight).toBe(100);
  });

  it('timed: a changed hold target carries forward', () => {
    const plank = { ...newExercise('timed', 'Plank'), sets: 3, targetDurationSeconds: 30, getReadySeconds: 0 };
    let s = startSession(upsertExercise(newProgram('P', 0), 'workout', plank), 0);
    s = updateSet(s, 0, 0, { targetSeconds: 45 });
    s = startTimedSet(s, 0, 0, 0);
    s = stopTimedSet(s, 20_000);
    expect((s.exercises[0].sets as TimedSet[]).map((x) => x.targetSeconds)).toEqual([45, 45, 45]);
  });
});
