import { describe, expect, it } from 'vitest';
import {
  describeExercise, duplicateProgram, findExercise, historyKey, moveExercise, moveItem,
  newExercise, newProgram, removeExercise, upsertExercise, validateExercise,
} from './model';

describe('program structure', () => {
  it('new programs start with empty Mobility and Workout sections', () => {
    const p = newProgram('  Lower Body Day ', 0);
    expect(p.name).toBe('Lower Body Day');
    expect(p.sections.map((x) => [x.id, x.name, x.exercises.length])).toEqual([['mobility', 'Mobility', 0], ['workout', 'Workout', 0]]);
    expect(newProgram('   ', 0).name).toBe('Untitled program');
  });

  it('upsert adds, updates in place, and moves across sections', () => {
    let p = newProgram('P', 0);
    const a = newExercise('weighted', 'A');
    const b = newExercise('timed', 'B');
    p = upsertExercise(p, 'workout', a);
    p = upsertExercise(p, 'workout', b);
    p = upsertExercise(p, 'workout', { ...a, name: 'A2' });
    expect(p.sections.find((s) => s.id === "workout")!.exercises.map((e) => e.name)).toEqual(['A2', 'B']);

    p = upsertExercise(p, 'mobility', b);
    expect(p.sections.find((s) => s.id === "workout")!.exercises.map((e) => e.name)).toEqual(['A2']);
    expect(p.sections.find((s) => s.id === "mobility")!.exercises.map((e) => e.name)).toEqual(['B']);
    expect(findExercise(p, b.id)?.section).toBe('mobility');
  });

  it('reorders and removes exercises', () => {
    let p = newProgram('P', 0);
    for (const n of ['1', '2', '3']) p = upsertExercise(p, 'workout', newExercise('weighted', n));
    p = moveExercise(p, 'workout', 0, 2);
    expect(p.sections.find((s) => s.id === "workout")!.exercises.map((e) => e.name)).toEqual(['2', '3', '1']);
    p = removeExercise(p, p.sections.find((s) => s.id === "workout")!.exercises[1].id);
    expect(p.sections.find((s) => s.id === "workout")!.exercises.map((e) => e.name)).toEqual(['2', '1']);
  });

  it('duplicate gives new program and exercise ids, same content', () => {
    let p = newProgram('Legs', 0);
    p = upsertExercise(p, 'mobility', newExercise('timed', 'Hip opener'));
    const copy = duplicateProgram(p, 1);
    expect(copy.id).not.toBe(p.id);
    expect(copy.name).toBe('Legs (copy)');
    expect(copy.sections.find((s) => s.id === "mobility")!.exercises[0].name).toBe('Hip opener');
    expect(copy.sections.find((s) => s.id === "mobility")!.exercises[0].id).not.toBe(p.sections.find((s) => s.id === "mobility")!.exercises[0].id);
  });
});

describe('moveItem', () => {
  it('ignores out-of-range moves', () => {
    expect(moveItem([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
    expect(moveItem([1, 2, 3], 2, 3)).toEqual([1, 2, 3]);
    expect(moveItem([1, 2, 3], 2, 0)).toEqual([3, 1, 2]);
  });
});

describe('exercise types', () => {
  it('keeps history separate per type', () => {
    expect(historyKey('x', 'weighted')).not.toBe(historyKey('x', 'timed'));
  });

  it('switching type keeps the other type fields for switching back', () => {
    const e = { ...newExercise('weighted', 'Plank'), targetWeight: 25 };
    const timed = { ...e, type: 'timed' as const };
    expect({ ...timed, type: 'weighted' as const }.targetWeight).toBe(25);
  });

  it('validates only the fields for the current type', () => {
    const w = { ...newExercise('weighted', 'Squat'), targetDurationSeconds: null };
    expect(validateExercise(w)).toEqual([]);
    expect(validateExercise({ ...w, targetWeight: null })).toEqual([]); // bodyweight ok
    expect(validateExercise({ ...w, targetReps: null })).toHaveLength(1);
    expect(validateExercise({ ...w, name: ' ', sets: 0 })).toHaveLength(2);

    const t = { ...newExercise('timed', 'Plank'), targetReps: null };
    expect(validateExercise(t)).toEqual([]);
    expect(validateExercise({ ...t, targetDurationSeconds: 0 })).toHaveLength(1);
  });

  it('describes exercises', () => {
    expect(describeExercise({ ...newExercise('weighted'), targetWeight: 135 }, 'lb')).toBe('3 × 8 @ 135 lb');
    expect(describeExercise(newExercise('weighted'), 'lb')).toBe('3 × 8 @ bodyweight');
    expect(describeExercise({ ...newExercise('timed'), targetDurationSeconds: 90 }, 'lb')).toBe('3 × 1:30 hold');
  });
});
