import { describe, expect, it } from 'vitest';
import type { Session } from '../db/types';
import { byDay, daysAgoText, daysBetween, monthGrid, startOfWeek, summarize } from './dates';

// Local-time helpers. Dec 2026: the 1st is a Tuesday; Mon Dec 21, Tue Dec 22.
const at = (m: number, d: number, h = 10) => new Date(2026, m, d, h).getTime();
const s = (t: number, status: Session['status'] = 'completed'): Session =>
  ({ id: String(t), startedAt: t, finishedAt: t + 3_600_000, status }) as Session;

describe('weeks', () => {
  it('start on Monday or Sunday', () => {
    expect(new Date(startOfWeek(at(11, 22), 1)).getDate()).toBe(21);
    expect(new Date(startOfWeek(at(11, 22), 0)).getDate()).toBe(20);
    expect(new Date(startOfWeek(at(11, 20), 1)).getDate()).toBe(14); // Sunday belongs to the week before
  });
});

describe('days ago', () => {
  it('counts calendar days, not 24h blocks', () => {
    expect(daysBetween(at(11, 21, 23), at(11, 22, 1))).toBe(1);
    expect(daysAgoText(0)).toBe('today');
    expect(daysAgoText(1)).toBe('yesterday');
    expect(daysAgoText(3)).toBe('3 days ago');
  });
});

describe('summarize', () => {
  const now = at(11, 23); // Wed Dec 23
  it('handles no workouts', () => {
    expect(summarize([], now, 3, 1)).toMatchObject({ lastWorkoutAt: null, daysAgo: null, thisWeek: 0, lastWeek: 0, streak: 0 });
  });

  it('counts this week, last week, last workout, and ignores unfinished sessions', () => {
    const sessions = [s(at(11, 14)), s(at(11, 16)), s(at(11, 18)), s(at(11, 21)), s(at(11, 22, 18)), s(at(11, 23), 'in_progress')];
    const r = summarize(sessions, now, 3, 1);
    expect(r.thisWeek).toBe(2);
    expect(r.lastWeek).toBe(3);
    expect(r.lastWorkoutAt).toBe(at(11, 22, 18));
    expect(r.daysAgo).toBe(1);
  });

  it('streak: consecutive goal weeks, current week counts only once hit', () => {
    const wk = (mon: number) => [s(at(11, mon)), s(at(11, mon + 1)), s(at(11, mon + 2))];
    // Weeks of Nov 30 (Dec 1-3 counted), Dec 7, Dec 14 hit 3; this week (Dec 21) has 1.
    const sessions = [...wk(1), ...wk(7), ...wk(14), s(at(11, 21))];
    expect(summarize(sessions, now, 3, 1).streak).toBe(3);
    expect(summarize([...sessions, s(at(11, 22)), s(at(11, 23))], now, 3, 1).streak).toBe(4);
    // A gap breaks it
    expect(summarize([...wk(1), ...wk(14)], now, 3, 1).streak).toBe(1);
    // Missed last week -> 0 even if older weeks hit
    expect(summarize([...wk(7)], now, 3, 1).streak).toBe(0);
  });
});

describe('monthGrid', () => {
  it('lays out December 2026 in full weeks', () => {
    const mon = monthGrid(2026, 11, 1);
    expect(mon).toHaveLength(5); // Nov 30 .. Jan 3
    expect(new Date(mon[0][0]).getDate()).toBe(30);
    expect(new Date(mon[4][6]).getDate()).toBe(3);
    const sun = monthGrid(2026, 11, 0);
    expect(new Date(sun[0][0]).getDate()).toBe(29); // Sun Nov 29
    expect(sun.every((w) => w.length === 7)).toBe(true);
  });
});

describe('byDay', () => {
  it('groups completed sessions by local date', () => {
    const m = byDay([s(at(11, 22, 7)), s(at(11, 22, 19)), s(at(11, 21)), s(at(11, 20), 'in_progress')]);
    expect(m.get('2026-12-22')).toHaveLength(2);
    expect(m.get('2026-12-20')).toBeUndefined();
  });
});
