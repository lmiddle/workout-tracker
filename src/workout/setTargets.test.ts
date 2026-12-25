import { describe, expect, it } from 'vitest';
import type { Exercise, LastPerformance } from '../db/types';
import { describeExercise, historyKey, newExercise, newProgram, targetFor, upsertExercise, validateExercise } from '../db/model';
import { completeWeightedSet, startSession, updateSet } from './session';

const pyramid: Exercise = {
  ...newExercise('weighted', 'Press'),
  sets: 3,
  targetReps: 10,
  targetWeight: 20,
  varySets: true,
  setTargets: [
    { reps: 10, weight: 20, seconds: null },
    { reps: 8, weight: 25, seconds: null },
    { reps: 6, weight: 30, seconds: null },
  ],
};
const holds: Exercise = {
  ...newExercise('timed', 'Plank'),
  sets: 3,
  varySets: true,
  setTargets: [
    { reps: null, weight: null, seconds: 30 },
    { reps: null, weight: null, seconds: 45 },
    { reps: null, weight: null, seconds: 60 },
  ],
};
const start = (e: Exercise, history = new Map<string, LastPerformance>()) =>
  startSession(upsertExercise(newProgram('P', 0), 'workout', e), 0, history);

describe('different targets per set', () => {
  it('plans each set with its own numbers', () => {
    const s = start(pyramid);
    expect(s.exercises[0].sets.map((x) => (x.kind === 'weighted' ? [x.weight, x.reps] : null))).toEqual([[20, 10], [25, 8], [30, 6]]);
    const t = start(holds);
    expect(t.exercises[0].sets.map((x) => (x.kind === 'timed' ? x.targetSeconds : null))).toEqual([30, 45, 60]);
  });

  it('extra sets repeat the last row; turning it off uses the single target', () => {
    expect(targetFor({ ...pyramid, sets: 4 }, 3)).toMatchObject({ reps: 6, weight: 30 });
    expect(targetFor({ ...pyramid, varySets: false }, 2)).toMatchObject({ reps: 10, weight: 20 });
  });

  it('changing one set does not change the others', () => {
    let s = start(pyramid);
    s = updateSet(s, 0, 0, { weight: 22.5 });
    s = completeWeightedSet(s, 0, 0, 0);
    expect(s.exercises[0].sets.map((x) => (x.kind === 'weighted' ? x.weight : null))).toEqual([22.5, 25, 30]);
  });

  it('next time, each set comes from the same set last time', () => {
    const last: LastPerformance = {
      sessionId: 'x',
      date: 0,
      exercise: pyramid,
      sets: [
        { kind: 'weighted', status: 'done', weight: 22.5, reps: 10, completedAt: 0 },
        { kind: 'weighted', status: 'done', weight: 27.5, reps: 8, completedAt: 0 },
        { kind: 'weighted', status: 'done', weight: 30, reps: 7, completedAt: 0 },
      ],
      painText: '',
      painLevel: null,
      feltGood: '',
    };
    const s = start(pyramid, new Map([[historyKey(pyramid.id, 'weighted'), last]]));
    expect(s.exercises[0].sets.map((x) => (x.kind === 'weighted' ? [x.weight, x.reps] : null))).toEqual([[22.5, 10], [27.5, 8], [30, 7]]);
    // Editing a set's target in the program wins over last time.
    const edited = { ...pyramid, setTargets: [pyramid.setTargets![0], { reps: 8, weight: 35, seconds: null }, pyramid.setTargets![2]] };
    const t = start(edited, new Map([[historyKey(pyramid.id, 'weighted'), last]]));
    expect(t.exercises[0].sets.map((x) => (x.kind === 'weighted' ? x.weight : null))).toEqual([20, 35, 30]);
  });

  it('describes and validates', () => {
    expect(describeExercise(pyramid, 'lb')).toBe('20 × 10 · 25 × 8 · 30 × 6 lb');
    expect(describeExercise(holds, 'lb')).toBe('0:30 · 0:45 · 1:00 hold');
    const mixed = { ...pyramid, setTargets: [{ reps: 12, weight: null, seconds: null }, { reps: 8, weight: 10, seconds: null }], sets: 2 };
    expect(describeExercise(mixed, 'kg')).toBe('BW × 12 · 10 × 8 kg');
    const bw = { ...pyramid, sets: 2, setTargets: [{ reps: 12, weight: null, seconds: null }, { reps: 10, weight: null, seconds: null }] };
    expect(describeExercise(bw, 'lb')).toBe('12 · 10 reps');
    expect(validateExercise({ ...pyramid, setTargets: [{ reps: 0, weight: 20, seconds: null }] })).toContain('Set 1: reps must be a whole number, 1 or more.');
    expect(validateExercise({ ...holds, setTargets: [{ reps: null, weight: null, seconds: null }] })).toContain('Set 1: hold must be 1 second or more.');
  });
});
