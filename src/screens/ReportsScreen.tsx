import { useEffect, useMemo, useState } from 'react';
import Header from '../components/Header';
import type { Session, Settings } from '../db/types';
import { getSettings, listCompletedSessions } from '../db/db';
import { addDays, startOfWeek } from '../history/dates';
import { shortDate } from '../history/format';
import { hashQuery, navigate } from '../router';
import {
  compact, formatDuration, formatMetric, METRIC_LABEL, monthlyReport, weeklyReport,
  type PainFlag, type PersonalRecord, type Totals,
} from '../reports/reports';
import { GoalColumns, TrendLine } from '../reports/charts';

type Period = 'week' | 'month';

export default function ReportsScreen() {
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [period, setPeriod] = useState<Period>(hashQuery().get('period') === 'month' ? 'month' : 'week');
  /** How many weeks/months back from now. */
  const [back, setBack] = useState(0);

  useEffect(() => {
    void listCompletedSessions().then(setSessions);
    void getSettings().then(setSettings);
  }, []);

  function choose(p: Period) {
    setPeriod(p);
    setBack(0);
    navigate(`/reports?period=${p}`, { replace: true });
  }

  if (!sessions || !settings) return <Header title="Reports" back="/" />;

  return (
    <>
      <Header title="Reports" back="/" />
      <main className="screen">
        <div className="segmented" role="radiogroup" aria-label="Report period">
          {(['week', 'month'] as const).map((p) => (
            <button key={p} role="radio" aria-checked={period === p} className={period === p ? 'active' : ''} onClick={() => choose(p)}>
              {p === 'week' ? 'Weekly' : 'Monthly'}
            </button>
          ))}
        </div>
        {period === 'week' ? (
          <WeekView sessions={sessions} settings={settings} back={back} setBack={setBack} />
        ) : (
          <MonthView sessions={sessions} settings={settings} back={back} setBack={setBack} />
        )}
      </main>
    </>
  );
}

interface ViewProps {
  sessions: Session[];
  settings: Settings;
  back: number;
  setBack: (n: number) => void;
}

function PeriodNav({ title, sub, back, setBack, what }: { title: string; sub: string; back: number; setBack: (n: number) => void; what: string }) {
  return (
    <div className="cal-head">
      <button className="icon-btn" aria-label={`Previous ${what}`} onClick={() => setBack(back + 1)}>
        ‹
      </button>
      <div className="cal-title">
        <div>{title}</div>
        <div className="muted small">{sub}</div>
      </div>
      <button className="icon-btn" aria-label={`Next ${what}`} disabled={back === 0} onClick={() => setBack(back - 1)}>
        ›
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Weekly
// ---------------------------------------------------------------------------

function WeekView({ sessions, settings, back, setBack }: ViewProps) {
  const now = Date.now();
  const r = useMemo(
    () => weeklyReport(sessions, addDays(startOfWeek(now, settings.weekStartsOn), -7 * back), settings.weeklyGoal, settings.weekStartsOn),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sessions, settings, back],
  );
  const last = addDays(r.end, -1);
  const title = `${shortDate(r.start)} – ${shortDate(last)}`;
  const sub = back === 0 ? 'This week' : back === 1 ? 'Last week' : `${back} weeks ago`;
  const hit = r.totals.workouts >= r.goal;

  return (
    <>
      <PeriodNav title={title} sub={sub} back={back} setBack={setBack} what="week" />

      <section className="card report-card report-goal">
        <div className="field-label">Workouts</div>
        <div className="report-goal-row">
          <span className="hero-number">{r.totals.workouts}</span>
          <span className="muted">of {r.goal} goal</span>
        </div>
        <div className="goal-bar" aria-hidden>
          <div className={`goal-fill ${hit ? 'goal-hit' : ''}`} style={{ width: `${Math.min(100, (r.totals.workouts / r.goal) * 100)}%` }} />
        </div>
        <div className="small">{hit ? '✓ Goal reached' : `${r.goal - r.totals.workouts} to go${back === 0 ? '' : ' (missed)'}`}</div>
      </section>

      <TotalsTiles t={r.totals} unit={settings.weightUnit} />
      <Records records={r.records} unit={settings.weightUnit} />
      <Pain flags={r.pain} />

      {r.sessions.length > 0 && (
        <section>
          <h3 className="section-title">Workouts this week</h3>
          <div className="list">
            {r.sessions.map((s) => (
              <button key={s.id} className="card card-button" onClick={() => navigate(`/session/${s.id}`)}>
                <div className="card-title">{s.programName}</div>
                <div className="muted small">{new Date(s.startedAt).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}</div>
              </button>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Monthly
// ---------------------------------------------------------------------------

function MonthView({ sessions, settings, back, setBack }: ViewProps) {
  const today = new Date();
  const first = new Date(today.getFullYear(), today.getMonth() - back, 1);
  const r = useMemo(
    () => monthlyReport(sessions, first.getFullYear(), first.getMonth(), settings.weeklyGoal, settings.weekStartsOn),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sessions, settings, back],
  );
  const monthName = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const prevName = new Date(r.year, r.month - 1, 1).toLocaleDateString(undefined, { month: 'long' });
  const c = r.consistency;
  const unit = settings.weightUnit;
  const monthStart = first.getTime();

  return (
    <>
      <PeriodNav title={monthName} sub={back === 0 ? 'This month' : back === 1 ? 'Last month' : `${back} months ago`} back={back} setBack={setBack} what="month" />

      <section className="card report-card">
        <h3 className="chart-title">Workouts per week</h3>
        <p className="muted small chart-sub">Weeks starting {settings.weekStartsOn === 1 ? 'Monday' : 'Sunday'}; the dashed line is your goal.</p>
        <GoalColumns
          goal={r.goal}
          unitLabel="workouts"
          ariaLabel={`Workouts per week in ${monthName}: ${r.weeks.map((w) => `week of ${shortDate(w.start)}, ${w.count}`).join('; ')}. Goal ${r.goal}.`}
          bars={r.weeks.map((w) => ({
            label: shortDate(w.start),
            value: w.count,
            faded: w.current || w.future,
            note: w.current ? 'so far' : w.future ? 'not yet' : undefined,
          }))}
        />
      </section>

      <section>
        <h3 className="section-title">Consistency</h3>
        <div className="tiles">
          <Tile label="Weeks at goal" value={c.weeksCounted ? `${c.weeksHit} of ${c.weeksCounted}` : '—'} />
          <Tile label="Per week" value={c.averagePerWeek ? c.averagePerWeek.toFixed(1) : '0'} />
          <Tile label="Longest break" value={c.longestBreak === null ? '—' : `${c.longestBreak} day${c.longestBreak === 1 ? '' : 's'}`} />
        </div>
      </section>

      <section>
        <h3 className="section-title">Compared with {prevName}</h3>
        <TotalsTiles t={r.totals} prev={r.previous} prevName={prevName} unit={unit} />
      </section>

      {r.trends.length > 0 && (
        <section>
          <h3 className="section-title">Exercise trends</h3>
          <p className="muted small">Best set each workout, over the last 3 months. This month is shaded.</p>
          <div className="list">
            {r.trends.map((t) => {
              const fmt = (v: number) => formatMetric(t.metric, v, unit);
              const change = t.before === null ? null : t.monthBest - t.before;
              return (
                <div key={t.key} className="card report-card trend-card">
                  <div className="trend-head">
                    <div>
                      <div className="card-title">{t.name}</div>
                      <div className="muted small">{METRIC_LABEL[t.metric]}</div>
                    </div>
                    <div className="trend-best">
                      <div className="stat-value-sm">{fmt(t.monthBest)}</div>
                      <div className="muted small">
                        {change === null ? 'first month' : change === 0 ? 'same as before' : `${change > 0 ? '▲ +' : '▼ −'}${fmt(Math.abs(change))} vs before`}
                      </div>
                    </div>
                  </div>
                  {t.points.length > 1 ? (
                    <TrendLine
                      points={t.points}
                      format={fmt}
                      highlightFrom={monthStart}
                      ariaLabel={`${t.name}, ${METRIC_LABEL[t.metric].toLowerCase()} per workout: ${t.points.map((p) => `${shortDate(p.date)} ${fmt(p.value)}`).join(', ')}`}
                    />
                  ) : (
                    <p className="muted small">One workout so far. The trend line appears after the next one.</p>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <Records records={r.records} unit={unit} />
      <Pain flags={r.pain} />
    </>
  );
}

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

function Tile({ label, value, delta }: { label: string; value: string; delta?: string }) {
  return (
    <div className="tile">
      <div className="tile-label">{label}</div>
      <div className="tile-value">{value}</div>
      {delta && <div className="tile-delta">{delta}</div>}
    </div>
  );
}

function delta(now: number, before: number, fmt: (n: number) => string, prevName: string): string {
  const d = now - before;
  if (d === 0) return `same as ${prevName}`;
  return `${d > 0 ? '▲ +' : '▼ −'}${fmt(Math.abs(d))} vs ${prevName}`;
}

function TotalsTiles({ t, prev, prevName = '', unit }: { t: Totals; prev?: Totals; prevName?: string; unit: string }) {
  const n = (x: number) => compact(x);
  const mins = (s: number) => (s > 0 && s < 30 ? '<1 min' : `${Math.round(s / 60)} min`);
  const d = (a: number, b: number, f: (x: number) => string) => (prev ? delta(a, b, f, prevName) : undefined);
  return (
    <div className="tiles">
      {prev && <Tile label="Workouts" value={String(t.workouts)} delta={d(t.workouts, prev.workouts, n)} />}
      <Tile label="Sets" value={n(t.sets)} delta={d(t.sets, prev?.sets ?? 0, n)} />
      <Tile label={`Volume (${unit})`} value={n(t.volume)} delta={d(t.volume, prev?.volume ?? 0, n)} />
      <Tile label="Time training" value={mins(t.workoutSeconds)} delta={d(t.workoutSeconds, prev?.workoutSeconds ?? 0, mins)} />
      {(t.holdSeconds > 0 || (prev?.holdSeconds ?? 0) > 0) && (
        <Tile label="Time holding" value={formatDuration(t.holdSeconds)} delta={d(t.holdSeconds, prev?.holdSeconds ?? 0, formatDuration)} />
      )}
      {(t.bodyweightReps > 0 || (prev?.bodyweightReps ?? 0) > 0) && (
        <Tile label="Bodyweight reps" value={n(t.bodyweightReps)} delta={d(t.bodyweightReps, prev?.bodyweightReps ?? 0, n)} />
      )}
    </div>
  );
}

function Records({ records, unit }: { records: PersonalRecord[]; unit: string }) {
  return (
    <section>
      <h3 className="section-title">Personal records</h3>
      {records.length === 0 ? (
        <p className="muted small">None this time. A record is beating your best from every earlier workout.</p>
      ) : (
        <ul className="report-list">
          {records.map((p, i) => (
            <li key={i}>
              <span className="pr-badge" aria-hidden>
                ★
              </span>
              <div>
                <strong>{p.name}</strong>: {formatMetric(p.metric, p.value, unit)}
                <div className="muted small">
                  {shortDate(p.date)} · up from {formatMetric(p.metric, p.previous, unit)}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Pain({ flags }: { flags: PainFlag[] }) {
  return (
    <section>
      <h3 className="section-title">Pain flagged</h3>
      {flags.length === 0 ? (
        <p className="muted small">Nothing flagged.</p>
      ) : (
        <ul className="report-list">
          {flags.map((f, i) => (
            <li key={i} className="pain-item">
              <span className="pain-badge" aria-hidden>
                !
              </span>
              <button className="link-like" onClick={() => navigate(`/session/${f.sessionId}`)}>
                <strong>{f.exercise}</strong>
                {f.level !== null && f.level > 0 ? ` · ${f.level}/10` : ''}
                {f.text && <span> · “{f.text}”</span>}
                <div className="muted small">{shortDate(f.date)}</div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
