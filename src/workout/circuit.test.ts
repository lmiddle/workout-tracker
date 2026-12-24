import { describe, expect, it } from 'vitest';
import type { Exercise, Program, Session } from '../db/types';
import {
  addSection, moveSection, newExercise, newProgram, normalizeProgram, removeSection, sectionName, updateSection, upsertExercise,
} from '../db/model';
import {
  advanceTimers, completeWeightedSet, currentSetIndex, sectionProgress, setExerciseSkipped, skipSet, startSession, startTimedSet,
} from './session';

const weighted = (name: string, sets: number, rest = 30): Exercise => ({ ...newExercise('weighted', name), sets, targetReps: 10, targetWeight: 20, restSeconds: rest });
const timed = (name: string, sets: number): Exercise => ({ ...newExercise('timed', name), sets, targetDurationSeconds: 3, restSeconds: 0, getReadySeconds: 0 });

/** A program: Mobility (one exercise), Upper body (A, B, C), Lower body (D). */
function program(upper: Exercise[], opts: { circuit?: boolean } = {}): Program {
  let p = newProgram('P', 0);
  p = upsertExercise(p, 'mobility', weighted('Stretch', 1, 0));
  p = removeSection(p, 'workout');
  p = addSection(p, 'Upper body');
  const upperId = p.sections[1].id;
  if (opts.circuit === false) p = updateSection(p, upperId, { circuit: false });
  for (const e of upper) p = upsertExercise(p, upperId, e);
  p = addSection(p, 'Lower body');
  p = upsertExercise(p, p.sections[2].id, weighted('D', 2));
  return p;
}

/** Do whatever set is on screen, as the workout screen's Done button would. Returns the exercise names visited. */
function runThrough(session: Session, steps: number): string[] {
  const visited: string[] = [];
  let s = session;
  let now = 1_000_000;
  for (let n = 0; n < steps; n++) {
    const x = s.exercises[s.currentIndex];
    const i = currentSetIndex(x);
    if (i === -1) break;
    visited.push(`${x.exercise.name}${i + 1}`);
    s = x.exercise.type === 'weighted' ? completeWeightedSet(s, s.currentIndex, i, now) : startTimedSet(s, s.currentIndex, i, now);
    now += 60_000;
    s = advanceTimers(s, now).session; // rest (or hold) runs out
  }
  return visited;
}

describe('sections', () => {
  it('adds, renames, reorders and deletes sections', () => {
    let p = newProgram('P', 0);
    p = addSection(p, '  Upper body ');
    p = addSection(p, 'Lower body');
    expect(p.sections.map((s) => s.name)).toEqual(['Mobility', 'Workout', 'Upper body', 'Lower body']);
    p = updateSection(p, p.sections[3].id, { name: 'Legs' });
    p = updateSection(p, p.sections[3].id, { name: '   ' }); // blank keeps the old name
    p = moveSection(p, 3, 0);
    expect(p.sections.map((s) => s.name)).toEqual(['Legs', 'Mobility', 'Workout', 'Upper body']);
    p = removeSection(p, 'workout');
    expect(p.sections.map((s) => s.name)).toEqual(['Legs', 'Mobility', 'Upper body']);
    for (const s of [...p.sections]) p = removeSection(p, s.id);
    expect(p.sections).toHaveLength(1); // the last section stays
  });

  it('new sections are circuits', () => {
    expect(addSection(newProgram('P', 0), 'X').sections[2].circuit).toBe(true);
  });

  it('converts programs saved before sections could be added', () => {
    const a = weighted('A', 2);
    const m = weighted('M', 1);
    const old = { ...newProgram('Old', 0), sections: { mobility: [m], workout: [a] } } as unknown as Program;
    const p = normalizeProgram(old);
    expect(p.sections.map((s) => [s.id, s.name, s.exercises.map((e) => e.name)])).toEqual([
      ['mobility', 'Mobility', ['M']],
      ['workout', 'Workout', ['A']],
    ]);
    expect(normalizeProgram(p)).toBe(p); // already up to date: untouched
  });

  it('runs sections in program order and names them', () => {
    const s = startSession(program([weighted('A', 1)]));
    expect(s.exercises.map((x) => x.exercise.name)).toEqual(['Stretch', 'A', 'D']);
    expect(sectionName(s, s.exercises[1].section)).toBe('Upper body');
    expect(sectionName({}, 'mobility')).toBe('Mobility'); // older sessions
  });
});

describe('circuit order', () => {
  it('goes round by round, then on to the next section', () => {
    const s = startSession(program([weighted('A', 2), weighted('B', 2), weighted('C', 2)]));
    expect(runThrough(s, 20)).toEqual(['Stretch1', 'A1', 'B1', 'C1', 'A2', 'B2', 'C2', 'D1', 'D2']);
  });

  it('only visits exercises that still have a set left', () => {
    const s = startSession(program([weighted('A', 2), weighted('B', 3), weighted('C', 2)]));
    expect(runThrough(s, 20)).toEqual(['Stretch1', 'A1', 'B1', 'C1', 'A2', 'B2', 'C2', 'B3', 'D1', 'D2']);
  });

  it('works with timed holds too', () => {
    const s = startSession(program([timed('Plank', 2), weighted('Row', 2)]));
    expect(runThrough(s, 20)).toEqual(['Stretch1', 'Plank1', 'Row1', 'Plank2', 'Row2', 'D1', 'D2']);
  });

  it('keeps the rest timer running while showing the next exercise', () => {
    let s = startSession(program([weighted('A', 2, 45), weighted('B', 2)]));
    s = { ...s, currentIndex: 1 };
    s = completeWeightedSet(s, 1, 0, 0);
    expect(s.currentIndex).toBe(2); // B is on screen
    expect(s.timer?.kind).toBe('rest');
    expect(s.timer?.durationSeconds).toBe(45);
  });

  it('skipping a set or an exercise moves on in circuit order', () => {
    let s = startSession(program([weighted('A', 2), weighted('B', 2), weighted('C', 2)]));
    s = { ...s, currentIndex: 1 };
    s = skipSet(s, 1, 0); // skip A1
    expect(s.exercises[s.currentIndex].exercise.name).toBe('B');
    s = setExerciseSkipped(s, 2, true); // skip B altogether
    expect(s.exercises[s.currentIndex].exercise.name).toBe('C');
    expect(runThrough(s, 20)).toEqual(['C1', 'A2', 'C2', 'D1', 'D2']);
  });

  it('shows the round', () => {
    let s = startSession(program([weighted('A', 2), weighted('B', 3)]));
    expect(sectionProgress(s, 1)).toMatchObject({ name: 'Upper body', position: 1, total: 2, circuit: true, round: 1, rounds: 3 });
    s = completeWeightedSet({ ...s, currentIndex: 1 }, 1, 0, 0);
    s = completeWeightedSet(s, 2, 0, 0);
    expect(sectionProgress(s, s.currentIndex)).toMatchObject({ position: 1, round: 2 });
  });

  it('one-at-a-time sections keep every set of an exercise together', () => {
    const s = startSession(program([weighted('A', 2), weighted('B', 2)], { circuit: false }));
    let t = completeWeightedSet({ ...s, currentIndex: 1 }, 1, 0, 0);
    expect(t.currentIndex).toBe(1); // still on A for its second set
    t = completeWeightedSet(t, 1, 1, 0);
    expect(t.currentIndex).toBe(1); // you tap Next yourself, as before
  });

  it('per-side exercises do both sides before moving on', () => {
    const lunge = { ...weighted('Lunge', 2), perSide: true };
    const s = startSession(program([lunge, weighted('B', 2)]));
    let t = completeWeightedSet({ ...s, currentIndex: 1 }, 1, 0, 0); // left
    expect(t.currentIndex).toBe(1);
    t = completeWeightedSet(t, 1, 1, 0); // right
    expect(t.exercises[t.currentIndex].exercise.name).toBe('B');
  });

  it('a finished workout stays on its last exercise', () => {
    const s = startSession(program([weighted('A', 1)]));
    const visited = runThrough(s, 20);
    expect(visited).toEqual(['Stretch1', 'A1', 'D1', 'D2']);
  });
});
