import { describe, expect, it } from 'vitest';
import type { Exercise, Session } from '../db/types';
import { newExercise, newProgram, upsertExercise } from '../db/model';
import {
  completeWeightedSet, finishSession, setExerciseNotes, setExerciseSkipped, startSession, startTimedSet,
  stopTimedSet, updateSet,
} from '../workout/session';
import { compact, exerciseHistories, formatDuration, monthlyReport, personalRecords, totals, weeklyReport } from './reports';

const at = (m: number, d: number, h = 10) => new Date(2026, m, d, h).getTime();

const squat: Exercise = { ...newExercise('weighted', 'Squat'), sets: 2, targetWeight: 100, targetReps: 5 };
const pushup: Exercise = { ...newExercise('weighted', 'Push-up'), sets: 1, targetWeight: null, targetReps: 10 };
const plank: Exercise = { ...newExercise('timed', 'Plank'), sets: 1, targetDurationSeconds: 60, getReadySeconds: 0 };
let program = newProgram('P', 0);
for (const e of [squat, pushup, plank]) program = upsertExercise(program, 'workout', e);

/** A finished workout: squat sets at `weight`, push-ups `reps`, plank held `hold` seconds. */
function workout(t: number, weight: number, reps = 10, hold = 30, pain?: { level: number; text: string }): Session {
  let s = startSession(program, t);
  s = updateSet(s, 0, 0, { weight });
  s = completeWeightedSet(s, 0, 0, t + 1);
  s = updateSet(s, 0, 1, { weight });
  s = completeWeightedSet(s, 0, 1, t + 2);
  s = updateSet(s, 1, 0, { reps });
  s = completeWeightedSet(s, 1, 0, t + 3);
  s = startTimedSet(s, 2, 0, t + 4);
  s = stopTimedSet(s, t + 4 + hold * 1000);
  if (pain) s = setExerciseNotes(s, 0, { painLevel: pain.level, painText: pain.text });
  return finishSession(s, t + 3_600_000);
}

describe('totals', () => {
  it('splits volume, bodyweight reps and hold time', () => {
    const t = totals([workout(at(11, 1), 100, 12, 45)]);
    expect(t).toEqual({ workouts: 1, sets: 4, volume: 2 * 100 * 5, bodyweightReps: 12, holdSeconds: 45, workoutSeconds: 3600 });
  });

  it('ignores skipped exercises', () => {
    const s = finishSession(setExerciseSkipped(startSession(program, 0), 0, true), 1);
    expect(totals([s]).sets).toBe(0);
  });
});

describe('histories and records', () => {
  const sessions = [workout(at(11, 1), 100, 10, 30), workout(at(11, 8), 110, 8, 40), workout(at(11, 15), 105, 12, 40)];
  const h = exerciseHistories(sessions);

  it('picks a metric per exercise', () => {
    const byName = Object.fromEntries([...h.values()].map((x) => [x.name, x]));
    expect(byName.Squat.metric).toBe('weight');
    expect(byName['Push-up'].metric).toBe('reps');
    expect(byName.Plank.metric).toBe('hold');
    expect(byName.Squat.points.map((p) => p.value)).toEqual([100, 110, 105]);
  });

  it('first session is a baseline; ties are not records', () => {
    const all = personalRecords(h, 0, Infinity);
    expect(all.map((r) => [r.name, r.value, r.previous])).toEqual([
      ['Squat', 110, 100],
      ['Plank', 40, 30],
      ['Push-up', 12, 10],
    ]);
  });

  it('limits records to the period', () => {
    expect(personalRecords(h, at(11, 14), at(11, 21)).map((r) => r.name)).toEqual(['Push-up']);
  });
});

describe('weeklyReport', () => {
  it('counts the week, its records and its pain flags', () => {
    const sessions = [
      workout(at(11, 1), 100),
      workout(at(11, 8), 110, 10, 30, { level: 3, text: 'left knee' }),
      workout(at(11, 10), 90),
    ];
    const r = weeklyReport(sessions, at(11, 9), 3, 1); // week of Mon Dec 7
    expect(r.totals.workouts).toBe(2);
    expect(r.records.map((x) => x.name)).toEqual(['Squat']);
    expect(r.pain).toEqual([expect.objectContaining({ exercise: 'Squat', level: 3, text: 'left knee' })]);
  });

  it('pain level 0 with no text is not flagged', () => {
    const r = weeklyReport([workout(at(11, 8), 100, 10, 30, { level: 0, text: '' })], at(11, 8), 3, 1);
    expect(r.pain).toHaveLength(0);
  });
});

describe('monthlyReport', () => {
  const sessions = [
    workout(at(10, 20), 90), // November
    workout(at(11, 1), 100),
    workout(at(11, 2), 100),
    workout(at(11, 3), 100),
    workout(at(11, 9), 105),
    workout(at(11, 22), 110),
  ];
  const r = monthlyReport(sessions, 2026, 11, 3, 1, at(11, 23));

  it('lists every week overlapping the month, counted in full', () => {
    expect(r.weeks.map((w) => w.count)).toEqual([3, 1, 0, 1, 0]);
    expect(r.weeks.map((w) => w.current)).toEqual([false, false, false, true, false]);
  });

  it('consistency counts finished weeks (current week only once hit)', () => {
    expect(r.consistency.weeksHit).toBe(1);
    expect(r.consistency.weeksCounted).toBe(3);
    expect(r.consistency.longestBreak).toBe(13); // Dec 9 -> Dec 22
  });

  it('compares with the previous month', () => {
    expect(r.totals.workouts).toBe(5);
    expect(r.previous.workouts).toBe(1);
  });

  it('trends show the month best against the value before the month', () => {
    const squatTrend = r.trends.find((t) => t.name === 'Squat')!;
    expect(squatTrend.monthBest).toBe(110);
    expect(squatTrend.before).toBe(90);
    expect(squatTrend.points.map((p) => p.value)).toEqual([90, 100, 100, 100, 105, 110]);
  });
});

describe('formatting', () => {
  it('compacts big numbers and formats durations', () => {
    expect(compact(1284)).toBe('1,284');
    expect(compact(12_340)).toBe('12.3K');
    expect(compact(20_000)).toBe('20K');
    expect(formatDuration(95)).toBe('1:35');
    expect(formatDuration(3725)).toBe('1:02:05');
  });
});
