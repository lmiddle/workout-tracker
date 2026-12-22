import { useEffect, useMemo, useState } from 'react';
import Header from '../components/Header';
import type { Session, Settings } from '../db/types';
import { getSettings, listCompletedSessions } from '../db/db';
import { byDay, dayKey, durationMinutes, monthGrid } from '../history/dates';
import { timeOfDay } from '../history/format';
import { hashQuery, navigate } from '../router';

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

function parseDayKey(k: string | null): Date | null {
  const m = k?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

export default function CalendarScreen() {
  const initial = parseDayKey(hashQuery().get('day')) ?? new Date();
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [year, setYear] = useState(initial.getFullYear());
  const [month, setMonth] = useState(initial.getMonth());
  const [selected, setSelected] = useState<string>(dayKey(initial.getTime()));

  useEffect(() => {
    void listCompletedSessions().then(setSessions);
    void getSettings().then(setSettings);
  }, []);

  const days = useMemo(() => byDay(sessions ?? []), [sessions]);

  if (!sessions || !settings) return <Header title="Calendar" back="/" />;

  const weekStart = settings.weekStartsOn;
  const grid = monthGrid(year, month, weekStart);
  const today = dayKey(Date.now());
  const monthCount = sessions.filter((s) => {
    const d = new Date(s.startedAt);
    return d.getFullYear() === year && d.getMonth() === month;
  }).length;
  const daySessions = days.get(selected) ?? [];
  const selectedDate = parseDayKey(selected)!;

  function shift(delta: number) {
    const d = new Date(year, month + delta, 1);
    setYear(d.getFullYear());
    setMonth(d.getMonth());
  }

  function open(s: Session) {
    // Remember the selected day so Back returns here.
    navigate(`/calendar?day=${selected}`, { replace: true });
    navigate(`/session/${s.id}`);
  }

  return (
    <>
      <Header title="Calendar" back="/" />
      <main className="screen">
        <div className="cal-head">
          <button className="icon-btn" aria-label="Previous month" onClick={() => shift(-1)}>
            ‹
          </button>
          <div className="cal-title">
            <div>{new Date(year, month, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</div>
            <div className="muted small">
              {monthCount} workout{monthCount === 1 ? '' : 's'}
            </div>
          </div>
          <button className="icon-btn" aria-label="Next month" onClick={() => shift(1)}>
            ›
          </button>
        </div>

        <div className="cal-grid" role="grid" aria-label="Workouts by day">
          {Array.from({ length: 7 }, (_, i) => (
            <div key={`h${i}`} className="cal-dow" aria-hidden>
              {WEEKDAYS[(i + weekStart) % 7]}
            </div>
          ))}
          {grid.flat().map((ms) => {
            const k = dayKey(ms);
            const count = days.get(k)?.length ?? 0;
            const inMonth = new Date(ms).getMonth() === month;
            const cls = [
              'cal-day',
              inMonth ? '' : 'cal-out',
              count ? 'cal-has' : '',
              k === today ? 'cal-today' : '',
              k === selected ? 'cal-selected' : '',
            ].join(' ');
            return (
              <button
                key={k}
                className={cls}
                aria-label={`${new Date(ms).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}${count ? `, ${count} workout${count > 1 ? 's' : ''}` : ''}`}
                aria-pressed={k === selected}
                onClick={() => {
                  setSelected(k);
                  if (!inMonth) {
                    setYear(new Date(ms).getFullYear());
                    setMonth(new Date(ms).getMonth());
                  }
                }}
              >
                <span>{new Date(ms).getDate()}</span>
                {count > 1 && <span className="cal-count">{count}</span>}
              </button>
            );
          })}
        </div>

        <section className="section">
          <h2 className="section-title">
            {selectedDate.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}
          </h2>
          {daySessions.length === 0 ? (
            <p className="muted">No workout this day.</p>
          ) : (
            <ul className="list">
              {daySessions.map((s) => {
                const mins = durationMinutes(s);
                const sets = s.exercises.reduce((n, x) => n + x.sets.filter((z) => z.status === 'done').length, 0);
                return (
                  <li key={s.id} className="card">
                    <button className="card-main card-button" onClick={() => open(s)}>
                      <span className="card-title">{s.programName}</span>
                      <span className="card-sub">
                        {timeOfDay(s.startedAt)}
                        {mins !== null && ` · ${mins < 1 ? '<1' : mins} min`} · {sets} set{sets === 1 ? '' : 's'}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </main>
    </>
  );
}
