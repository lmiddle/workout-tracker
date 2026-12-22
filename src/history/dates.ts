// Calendar and summary math (spec 8). Everything uses the phone's local time.

import type { Session } from '../db/types';

/** 0 = weeks start on Sunday, 1 = Monday. */
export type WeekStart = 0 | 1;

const DAY = 24 * 60 * 60 * 1000;

export function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function addDays(ms: number, days: number): number {
  const d = new Date(ms);
  d.setDate(d.getDate() + days); // calendar days, so daylight-saving changes don't shift dates
  return d.getTime();
}

export function startOfWeek(ms: number, weekStart: WeekStart): number {
  const d = new Date(startOfDay(ms));
  const back = (d.getDay() - weekStart + 7) % 7;
  return addDays(d.getTime(), -back);
}

/** "2026-12-22" in local time. */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Whole calendar days between two times (local midnight to midnight). */
export function daysBetween(earlier: number, later: number): number {
  return Math.round((startOfDay(later) - startOfDay(earlier)) / DAY);
}

export function daysAgoText(days: number): string {
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return `${days} days ago`;
}

/** Completed sessions only, newest first. */
export function completedNewestFirst(sessions: Session[]): Session[] {
  return sessions.filter((s) => s.status === 'completed').sort((a, b) => b.startedAt - a.startedAt);
}

function countInRange(sessions: Session[], from: number, to: number): number {
  return sessions.filter((s) => s.status === 'completed' && s.startedAt >= from && s.startedAt < to).length;
}

export interface Summary {
  lastWorkoutAt: number | null;
  daysAgo: number | null;
  thisWeek: number;
  lastWeek: number;
  goal: number;
  /** Weeks in a row hitting the goal, ending last week (plus this week once it's hit). */
  streak: number;
}

export function summarize(sessions: Session[], now: number, goal: number, weekStart: WeekStart): Summary {
  const done = completedNewestFirst(sessions);
  const thisWeekStart = startOfWeek(now, weekStart);
  const lastWeekStart = addDays(thisWeekStart, -7);
  const thisWeek = countInRange(done, thisWeekStart, addDays(thisWeekStart, 7));
  const lastWeek = countInRange(done, lastWeekStart, thisWeekStart);

  // Count back from last week. This week only adds once the goal is met, so an
  // unfinished week never breaks the streak.
  let streak = thisWeek >= goal ? 1 : 0;
  const oldest = done.length ? done[done.length - 1].startedAt : now;
  for (let start = lastWeekStart; start + 7 * DAY > oldest; start = addDays(start, -7)) {
    if (countInRange(done, start, addDays(start, 7)) >= goal) streak++;
    else break;
  }

  const last = done[0]?.startedAt ?? null;
  return {
    lastWorkoutAt: last,
    daysAgo: last === null ? null : daysBetween(last, now),
    thisWeek,
    lastWeek,
    goal,
    streak,
  };
}

/**
 * Weeks of the month grid for `year`/`month` (month 0-11): each week is 7 day
 * timestamps (local midnight), including the spill-over days of the months
 * either side.
 */
export function monthGrid(year: number, month: number, weekStart: WeekStart): number[][] {
  const first = new Date(year, month, 1).getTime();
  let day = startOfWeek(first, weekStart);
  const weeks: number[][] = [];
  do {
    const week: number[] = [];
    for (let i = 0; i < 7; i++) {
      week.push(day);
      day = addDays(day, 1);
    }
    weeks.push(week);
  } while (new Date(day).getMonth() === month);
  return weeks;
}

/** Sessions grouped by dayKey. */
export function byDay(sessions: Session[]): Map<string, Session[]> {
  const map = new Map<string, Session[]>();
  for (const s of completedNewestFirst(sessions)) {
    const k = dayKey(s.startedAt);
    map.set(k, [...(map.get(k) ?? []), s]);
  }
  return map;
}

export function durationMinutes(s: Session): number | null {
  return s.finishedAt ? Math.max(0, Math.round((s.finishedAt - s.startedAt) / 60000)) : null;
}
