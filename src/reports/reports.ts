// Weekly and monthly reports (spec 9). Pure functions over completed sessions.

import type { ExerciseType, LoggedSet, Session } from '../db/types';
import { historyKey } from '../db/model';
import { addDays, daysBetween, monthGrid, startOfWeek, type WeekStart } from '../history/dates';

// ---------------------------------------------------------------------------
// Totals
// ---------------------------------------------------------------------------

export interface Totals {
  workouts: number;
  /** Done sets of any kind. */
  sets: number;
  /** Sum of weight × reps over weighted sets that had a weight. */
  volume: number;
  /** Reps from bodyweight sets (no weight), which have no volume number. */
  bodyweightReps: number;
  /** Seconds actually held over timed sets. */
  holdSeconds: number;
  /** Time spent working out, start to finish. */
  workoutSeconds: number;
}

const doneSets = (s: Session): LoggedSet[] =>
  s.exercises.flatMap((x) => (x.skipped ? [] : x.sets.filter((z) => z.status === 'done')));

export function totals(sessions: Session[]): Totals {
  const t: Totals = { workouts: sessions.length, sets: 0, volume: 0, bodyweightReps: 0, holdSeconds: 0, workoutSeconds: 0 };
  for (const s of sessions) {
    if (s.finishedAt) t.workoutSeconds += Math.max(0, (s.finishedAt - s.startedAt) / 1000);
    for (const set of doneSets(s)) {
      t.sets++;
      if (set.kind === 'weighted') {
        if (set.weight === null || set.weight === 0) t.bodyweightReps += set.reps;
        else t.volume += set.weight * set.reps;
      } else {
        t.holdSeconds += set.durationSeconds ?? 0;
      }
    }
  }
  return t;
}

const inRange = (sessions: Session[], from: number, to: number) =>
  sessions.filter((s) => s.status === 'completed' && s.startedAt >= from && s.startedAt < to);

// ---------------------------------------------------------------------------
// Per-exercise history, trends and personal records
// ---------------------------------------------------------------------------

/** Which number a trend and its records follow. */
export type Metric = 'weight' | 'reps' | 'hold';

export interface Point {
  date: number;
  sessionId: string;
  value: number;
}

export interface ExerciseHistory {
  key: string;
  name: string;
  type: ExerciseType;
  metric: Metric;
  points: Point[]; // oldest first, one per session
}

/** The best value of a session's done sets for this metric, or null if none apply. */
function best(sets: LoggedSet[], metric: Metric): number | null {
  let top: number | null = null;
  for (const s of sets) {
    const v =
      metric === 'hold'
        ? s.kind === 'timed'
          ? (s.durationSeconds ?? 0)
          : null
        : s.kind !== 'weighted'
          ? null
          : metric === 'weight'
            ? s.weight
            : s.reps;
    if (v !== null && v > 0 && (top === null || v > top)) top = v;
  }
  return top;
}

/**
 * Every exercise's history, keyed like "last time" (id + type). Weighted
 * exercises follow their heaviest set if they were ever done with weight,
 * otherwise their most reps (bodyweight). Timed exercises follow longest hold.
 */
export function exerciseHistories(sessions: Session[]): Map<string, ExerciseHistory> {
  const done = sessions.filter((s) => s.status === 'completed').sort((a, b) => a.startedAt - b.startedAt);
  const raw = new Map<string, { name: string; type: ExerciseType; entries: { s: Session; sets: LoggedSet[] }[] }>();
  for (const s of done) {
    for (const x of s.exercises) {
      if (x.skipped) continue;
      const sets = x.sets.filter((z) => z.status === 'done');
      if (!sets.length) continue;
      const key = historyKey(x.exercise.id, x.exercise.type);
      const entry = raw.get(key) ?? { name: x.exercise.name, type: x.exercise.type, entries: [] };
      entry.name = x.exercise.name; // latest name wins
      entry.entries.push({ s, sets });
      raw.set(key, entry);
    }
  }
  const out = new Map<string, ExerciseHistory>();
  for (const [key, { name, type, entries }] of raw) {
    const metric: Metric =
      type === 'timed'
        ? 'hold'
        : entries.some((e) => e.sets.some((z) => z.kind === 'weighted' && (z.weight ?? 0) > 0))
          ? 'weight'
          : 'reps';
    const points: Point[] = [];
    for (const { s, sets } of entries) {
      const v = best(sets, metric);
      if (v !== null) points.push({ date: s.startedAt, sessionId: s.id, value: v });
    }
    if (points.length) out.set(key, { key, name, type, metric, points });
  }
  return out;
}

export interface PersonalRecord {
  key: string;
  name: string;
  metric: Metric;
  date: number;
  value: number;
  previous: number;
}

/**
 * Records set between `from` and `to`. A record beats every earlier session of
 * that exercise. The very first session is a baseline, not a record.
 */
export function personalRecords(histories: Map<string, ExerciseHistory>, from: number, to: number): PersonalRecord[] {
  const prs: PersonalRecord[] = [];
  for (const h of histories.values()) {
    let top: number | null = null;
    for (const p of h.points) {
      if (top !== null && p.value > top && p.date >= from && p.date < to) {
        prs.push({ key: h.key, name: h.name, metric: h.metric, date: p.date, value: p.value, previous: top });
      }
      if (top === null || p.value > top) top = p.value;
    }
  }
  return prs.sort((a, b) => a.date - b.date);
}

// ---------------------------------------------------------------------------
// Pain flags
// ---------------------------------------------------------------------------

export interface PainFlag {
  date: number;
  sessionId: string;
  exercise: string;
  level: number | null;
  text: string;
}

/** Exercises with a pain level above 0 or any "what hurt" text. */
export function painFlags(sessions: Session[]): PainFlag[] {
  const flags: PainFlag[] = [];
  for (const s of [...sessions].sort((a, b) => a.startedAt - b.startedAt)) {
    for (const x of s.exercises) {
      const text = x.painText?.trim() ?? '';
      const level = x.painLevel ?? null;
      if (text || (level !== null && level > 0)) {
        flags.push({ date: s.startedAt, sessionId: s.id, exercise: x.exercise.name, level, text });
      }
    }
  }
  return flags;
}

// ---------------------------------------------------------------------------
// Weekly report
// ---------------------------------------------------------------------------

export interface WeeklyReport {
  start: number;
  end: number; // exclusive
  goal: number;
  totals: Totals;
  records: PersonalRecord[];
  pain: PainFlag[];
  sessions: Session[];
}

export function weeklyReport(all: Session[], weekOf: number, goal: number, weekStart: WeekStart): WeeklyReport {
  const start = startOfWeek(weekOf, weekStart);
  const end = addDays(start, 7);
  const sessions = inRange(all, start, end);
  return {
    start,
    end,
    goal,
    totals: totals(sessions),
    records: personalRecords(exerciseHistories(all), start, end),
    pain: painFlags(sessions),
    sessions,
  };
}

// ---------------------------------------------------------------------------
// Monthly report
// ---------------------------------------------------------------------------

export interface WeekCount {
  start: number;
  count: number;
  /** The week hasn't ended yet. */
  current: boolean;
  /** The week hasn't started yet; not counted toward consistency. */
  future: boolean;
}

export interface Trend {
  key: string;
  name: string;
  metric: Metric;
  /** Points from the trend window (up to 3 months ending with this month). */
  points: Point[];
  /** Best value this month, and the comparison value before the month (if any). */
  monthBest: number;
  before: number | null;
}

export interface MonthlyReport {
  year: number;
  month: number;
  goal: number;
  weeks: WeekCount[];
  totals: Totals;
  previous: Totals;
  trends: Trend[];
  records: PersonalRecord[];
  pain: PainFlag[];
  consistency: {
    weeksHit: number;
    weeksCounted: number;
    averagePerWeek: number;
    /** Longest gap in days between workouts this month (including from the last one before it). */
    longestBreak: number | null;
  };
}

export function monthlyReport(
  all: Session[],
  year: number,
  month: number,
  goal: number,
  weekStart: WeekStart,
  now = Date.now(),
): MonthlyReport {
  const start = new Date(year, month, 1).getTime();
  const end = new Date(year, month + 1, 1).getTime();
  const prevStart = new Date(year, month - 1, 1).getTime();
  const sessions = inRange(all, start, end);

  // Every week that overlaps the month, counted in full so it compares fairly with the weekly goal.
  const thisWeek = startOfWeek(now, weekStart);
  const weeks: WeekCount[] = monthGrid(year, month, weekStart).map((days) => {
    const ws = days[0];
    return {
      start: ws,
      count: inRange(all, ws, addDays(ws, 7)).length,
      current: ws === thisWeek,
      future: ws > thisWeek,
    };
  });
  // Consistency counts finished weeks, plus the current one once its goal is met.
  const counted = weeks.filter((w) => !w.future && (!w.current || w.count >= goal));
  const weeksHit = counted.filter((w) => w.count >= goal).length;

  // Longest break: gaps between consecutive workouts touching this month, and up to today if the month is current.
  const ordered = all.filter((s) => s.status === 'completed').sort((a, b) => a.startedAt - b.startedAt);
  const lastBefore = [...ordered].reverse().find((s) => s.startedAt < start);
  const times = [...(lastBefore ? [lastBefore.startedAt] : []), ...sessions.map((s) => s.startedAt).sort((a, b) => a - b)];
  let longestBreak: number | null = null;
  for (let i = 1; i < times.length; i++) {
    const gap = daysBetween(times[i - 1], times[i]);
    if (longestBreak === null || gap > longestBreak) longestBreak = gap;
  }

  const histories = exerciseHistories(all);
  const windowStart = new Date(year, month - 2, 1).getTime();
  const trends: Trend[] = [];
  for (const h of histories.values()) {
    const inMonth = h.points.filter((p) => p.date >= start && p.date < end);
    if (!inMonth.length) continue;
    const beforePoints = h.points.filter((p) => p.date < start);
    trends.push({
      key: h.key,
      name: h.name,
      metric: h.metric,
      points: h.points.filter((p) => p.date >= windowStart && p.date < end),
      monthBest: Math.max(...inMonth.map((p) => p.value)),
      before: beforePoints.length ? beforePoints[beforePoints.length - 1].value : null,
    });
  }
  trends.sort((a, b) => a.name.localeCompare(b.name));

  const finishedWeeks = weeks.filter((w) => !w.future).length;
  return {
    year,
    month,
    goal,
    weeks,
    totals: totals(sessions),
    previous: totals(inRange(all, prevStart, start)),
    trends,
    records: personalRecords(histories, start, end),
    pain: painFlags(sessions),
    consistency: {
      weeksHit,
      weeksCounted: counted.length,
      averagePerWeek: finishedWeeks ? sessions.length / finishedWeeks : 0,
      longestBreak,
    },
  };
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

/** 1,284 under 10,000; 12.3K above. */
export function compact(n: number): string {
  if (Math.abs(n) < 10_000) return Math.round(n).toLocaleString('en-US');
  if (Math.abs(n) < 1_000_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
}

/** 95 -> "1:35", 3725 -> "1:02:05" */
export function formatDuration(seconds: number): string {
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}

export function formatMetric(metric: Metric, value: number, unit: string): string {
  if (metric === 'weight') return `${value} ${unit}`;
  if (metric === 'reps') return `${value} reps`;
  return formatDuration(value);
}

export const METRIC_LABEL: Record<Metric, string> = {
  weight: 'Heaviest set',
  reps: 'Most reps',
  hold: 'Longest hold',
};
