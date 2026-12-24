import { describe, expect, it } from 'vitest';
import type { Session, TimedSet, WeightedSet } from '../db/types';
import { newExercise, newProgram, upsertExercise } from '../db/model';
import {
  addSet, advanceTimers, completeWeightedSet, currentSetIndex, extendRest, finishSession, isExerciseResolved,
  reopenSet, sectionProgress, sessionStats, setExerciseSkipped, skipSet, startSession, startTimedSet, stopTimedSet,
  updateSet,
} from './session';

const T0 = 1_700_000_000_000;
const sec = (n: number) => T0 + n * 1000;

function makeSession(): Session {
  let p = newProgram('Legs', 0);
  p = upsertExercise(p, 'workout', { ...newExercise('weighted', 'Squat'), targetWeight: 135, sets: 2, restSeconds: 90 });
  p = upsertExercise(p, 'mobility', { ...newExercise('timed', 'Plank'), targetDurationSeconds: 30, sets: 2, getReadySeconds: 5, restSeconds: 20 });
  p = upsertExercise(p, 'mobility', { ...newExercise('timed', 'Hang'), targetDurationSeconds: 20, sets: 1, getReadySeconds: 0, restSeconds: 0 });
  return startSession(p, T0);
}

describe('startSession', () => {
  it('orders Mobility before Workout and prefills sets from targets', () => {
    const s = makeSession();
    expect(s.exercises.map((x) => x.exercise.name)).toEqual(['Plank', 'Hang', 'Squat']);
    expect(s.exercises[2].sets[0]).toMatchObject({ kind: 'weighted', status: 'pending', weight: 135, reps: 8 });
    expect(s.exercises[0].sets[0]).toMatchObject({ kind: 'timed', status: 'pending', targetSeconds: 30 });
    expect(s.historyKeys).toHaveLength(3);
    expect(s.status).toBe('in_progress');
  });

  it('snapshots exercises so later program edits do not leak in', () => {
    let p = newProgram('P', 0);
    const e = newExercise('weighted', 'Row');
    p = upsertExercise(p, 'workout', e);
    const s = startSession(p);
    p.sections.find((s) => s.id === "workout")!.exercises[0].name = 'Changed';
    expect(s.exercises[0].exercise.name).toBe('Row');
  });

  it('reports section progress', () => {
    const s = makeSession();
    expect(sectionProgress(s, 1)).toMatchObject({ section: 'mobility', position: 2, total: 2 });
    expect(sectionProgress(s, 2)).toMatchObject({ section: 'workout', position: 1, total: 1 });
  });
});

describe('weighted sets', () => {
  it('confirms a set, starts rest, and moves to the next pending set', () => {
    let s = makeSession();
    s = updateSet(s, 2, 0, { reps: 10 });
    s = completeWeightedSet(s, 2, 0, sec(10));
    const set = s.exercises[2].sets[0] as WeightedSet;
    expect(set).toMatchObject({ status: 'done', reps: 10, completedAt: sec(10) });
    expect(s.timer).toEqual({ kind: 'rest', startedAt: sec(10), durationSeconds: 90 });
    expect(currentSetIndex(s.exercises[2])).toBe(1);
  });

  it('adds, skips and reopens sets', () => {
    let s = makeSession();
    s = addSet(s, 2);
    expect(s.exercises[2].sets).toHaveLength(3);
    s = skipSet(s, 2, 0);
    expect(currentSetIndex(s.exercises[2])).toBe(1);
    s = reopenSet(s, 2, 0);
    expect(currentSetIndex(s.exercises[2])).toBe(0);
  });

  it('skipping an exercise resolves it', () => {
    let s = makeSession();
    s = setExerciseSkipped(s, 2, true);
    expect(isExerciseResolved(s.exercises[2])).toBe(true);
    expect(currentSetIndex(s.exercises[2])).toBe(-1);
  });

  it('no rest after the very last set of the workout', () => {
    let s = makeSession();
    s = setExerciseSkipped(s, 0, true);
    s = setExerciseSkipped(s, 1, true);
    s = completeWeightedSet(s, 2, 0, sec(1));
    expect(s.timer?.kind).toBe('rest');
    s = completeWeightedSet(s, 2, 1, sec(100));
    expect(s.timer).toBeNull();
  });
});

describe('timers use timestamps', () => {
  it('get-ready -> hold -> done -> rest, from end times, even if checked late', () => {
    let s = startTimedSet(makeSession(), 0, 0, T0);
    expect(s.timer?.kind).toBe('getReady');

    // Phone slept; first check happens 100s later. Everything resolves from timestamps.
    const r = advanceTimers(s, sec(100));
    expect(r.events).toEqual(['holdStarted', 'holdFinished', 'restFinished']);
    const set = r.session.exercises[0].sets[0] as TimedSet;
    expect(set.durationSeconds).toBe(30);
    expect(set.completedAt).toBe(sec(35)); // 5s get-ready + 30s hold
    expect(r.session.timer).toBeNull();
  });

  it('nothing changes before a timer ends', () => {
    const s = startTimedSet(makeSession(), 0, 0, T0);
    expect(advanceTimers(s, sec(4.9)).events).toEqual([]);
    const r = advanceTimers(s, sec(5));
    expect(r.events).toEqual(['holdStarted']);
    expect(r.session.timer).toMatchObject({ kind: 'hold', startedAt: sec(5), durationSeconds: 30 });
  });

  it('stopping early records time actually held', () => {
    let s = startTimedSet(makeSession(), 1, 0, T0); // no get-ready
    expect(s.timer?.kind).toBe('hold');
    s = stopTimedSet(s, sec(12.4));
    expect((s.exercises[1].sets[0] as TimedSet).durationSeconds).toBe(12);
    expect(s.timer).toBeNull(); // rest is 0 for this exercise
  });

  it('stopping during get-ready cancels without logging', () => {
    let s = startTimedSet(makeSession(), 0, 0, T0);
    s = stopTimedSet(s, sec(2));
    expect(s.timer).toBeNull();
    expect(s.exercises[0].sets[0].status).toBe('pending');
  });

  it('rest can be extended', () => {
    let s = completeWeightedSet(makeSession(), 2, 0, T0);
    s = extendRest(s, 15);
    expect(advanceTimers(s, sec(100)).events).toEqual([]);
    expect(advanceTimers(s, sec(105)).events).toEqual(['restFinished']);
  });
});

describe('finishSession', () => {
  it('marks unlogged sets skipped and counts stats', () => {
    let s = completeWeightedSet(makeSession(), 2, 0, sec(1));
    s = finishSession(s, sec(600));
    expect(s.status).toBe('completed');
    expect(s.finishedAt).toBe(sec(600));
    expect(s.timer).toBeNull();
    expect(s.exercises.flatMap((x) => x.sets).filter((x) => x.status === 'pending')).toHaveLength(0);
    expect(sessionStats(s)).toMatchObject({ doneSets: 1, exercisesDone: 1 });
  });
});
