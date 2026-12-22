import { useCallback, useEffect, useState } from 'react';
import Header from '../components/Header';
import SummaryCard from '../components/SummaryCard';
import { daysSinceBackup, needsBackupReminder } from '../backup/files';
import { summarize, type Summary } from '../history/dates';
import { confirmDialog, promptDialog } from '../components/dialogs';
import type { Program, Session } from '../db/types';
import {
  createProgram,
  deleteProgram,
  deleteSession,
  getInProgressSession,
  getSettings,
  listCompletedSessions,
  listPrograms,
  reorderPrograms,
  setProgramArchived,
} from '../db/db';
import { moveItem } from '../db/model';
import { navigate } from '../router';
import { unlockAudio } from '../workout/alerts';
import { startWorkout } from '../workout/startWorkout';

export default function ProgramsScreen() {
  const [programs, setPrograms] = useState<Program[] | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [unfinished, setUnfinished] = useState<Session | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [remindBackup, setRemindBackup] = useState<number | null | false>(false);

  const reload = useCallback(async () => {
    setPrograms(await listPrograms());
    setUnfinished((await getInProgressSession()) ?? null);
    const [done, settings] = await Promise.all([listCompletedSessions(), getSettings()]);
    setSummary(summarize(done, Date.now(), settings.weeklyGoal, settings.weekStartsOn));
    setRemindBackup(needsBackupReminder(settings.lastBackupAt, done.length) ? daysSinceBackup(settings.lastBackupAt) : false);
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);

  if (!programs) return <Header title="Programs" />;

  const active = programs.filter((p) => !p.archived);
  const archived = programs.filter((p) => p.archived);

  async function handleCreate() {
    const name = await promptDialog('New program', { placeholder: 'e.g. Lower Body Day', confirmLabel: 'Create' });
    if (name === null) return;
    const program = await createProgram(name);
    navigate(`/program/${program.id}`);
  }

  async function handleMove(index: number, delta: number) {
    const reordered = moveItem(active, index, index + delta);
    // Archived programs keep their place after the active ones.
    await reorderPrograms([...reordered, ...archived].map((p) => p.id));
    await reload();
  }

  async function handleRestore(id: string) {
    await setProgramArchived(id, false);
    await reload();
  }

  async function handleDiscard() {
    if (!unfinished) return;
    if (
      !(await confirmDialog(`Discard the unfinished "${unfinished.programName}" workout?`, {
        message: 'Nothing from it will be saved.',
        confirmLabel: 'Discard',
        danger: true,
      }))
    )
      return;
    await deleteSession(unfinished.id);
    await reload();
  }

  async function handleDelete(p: Program) {
    if (
      !(await confirmDialog(`Delete "${p.name}" permanently?`, {
        message: 'Past workout history is kept.',
        confirmLabel: 'Delete',
        danger: true,
      }))
    )
      return;
    await deleteProgram(p.id);
    await reload();
  }

  return (
    <>
      <Header
        title="Workouts"
        wide
        actions={
          <>
            <a className="icon-btn" href="#/reports" aria-label="Reports">
              <ReportsIcon />
            </a>
            <a className="icon-btn" href="#/calendar" aria-label="Calendar">
              <CalendarIcon />
            </a>
            <a className="icon-btn" href="#/settings" aria-label="Settings">
              ⚙
            </a>
          </>
        }
      />
      <main className="screen">
        {unfinished && (
          <div className="resume-card">
            <div>
              <div className="card-title">Workout in progress</div>
              <div className="card-sub">
                {unfinished.programName} · started{' '}
                {new Date(unfinished.startedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
              </div>
            </div>
            <div className="button-row">
              <button className="btn btn-ghost" onClick={handleDiscard}>
                Discard
              </button>
              <button
                className="btn btn-primary"
                onClick={() => {
                  unlockAudio();
                  navigate(`/workout/${unfinished.id}`);
                }}
              >
                Resume
              </button>
            </div>
          </div>
        )}

        {summary && <SummaryCard summary={summary} />}
        {remindBackup !== false && (
          <a className="backup-reminder" href="#/settings">
            <span aria-hidden>⤓</span>
            <span>
              <strong>Back up your workouts.</strong>{' '}
              {remindBackup === null ? 'You haven’t made a backup yet.' : `Your last backup was ${remindBackup} days ago.`} Tap to open Backup.
            </span>
          </a>
        )}

        <h2 className="list-heading">Programs</h2>

        {active.length === 0 && (
          <div className="empty">
            <p>No programs yet.</p>
            <p className="muted">Create one, e.g. "Lower Body Day".</p>
          </div>
        )}

        <ul className="list">
          {active.map((p, i) => (
            <li key={p.id} className="card card-row">
              <a className="card-main" href={`#/program/${p.id}`}>
                <span className="card-title">{p.name}</span>
                <span className="card-sub">
                  Mobility {p.sections.mobility.length} · Workout {p.sections.workout.length}
                </span>
              </a>
              <div className="reorder">
                <button
                  className="icon-btn icon-start"
                  aria-label={`Start ${p.name}`}
                  disabled={p.sections.mobility.length + p.sections.workout.length === 0}
                  onClick={() => startWorkout(p.id)}
                >
                  ▶
                </button>
                <button
                  className="icon-btn"
                  aria-label={`Move ${p.name} up`}
                  disabled={i === 0}
                  onClick={() => handleMove(i, -1)}
                >
                  ▲
                </button>
                <button
                  className="icon-btn"
                  aria-label={`Move ${p.name} down`}
                  disabled={i === active.length - 1}
                  onClick={() => handleMove(i, 1)}
                >
                  ▼
                </button>
              </div>
            </li>
          ))}
        </ul>

        <button className="btn btn-primary btn-block" onClick={handleCreate}>
          + New program
        </button>

        {archived.length > 0 && (
          <section className="archived">
            <button className="btn btn-ghost btn-block" onClick={() => setShowArchived((s) => !s)}>
              {showArchived ? 'Hide' : 'Show'} archived ({archived.length})
            </button>
            {showArchived && (
              <ul className="list">
                {archived.map((p) => (
                  <li key={p.id} className="card card-row card-archived">
                    <a className="card-main" href={`#/program/${p.id}`}>
                      <span className="card-title">{p.name}</span>
                      <span className="card-sub">Archived</span>
                    </a>
                    <div className="row-actions">
                      <button className="btn btn-small" onClick={() => handleRestore(p.id)}>
                        Restore
                      </button>
                      <button className="btn btn-small btn-danger" onClick={() => handleDelete(p)}>
                        Delete
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </main>
    </>
  );
}

function ReportsIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
      <path d="M4 20h16M7 16v-5M12 16V6M17 16v-8" />
    </svg>
  );
}

function CalendarIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </svg>
  );
}
