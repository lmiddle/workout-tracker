import { useEffect, useState } from 'react';
import Header from '../components/Header';
import { confirmDialog } from '../components/dialogs';
import ExerciseNotes from '../components/ExerciseNotes';
import type { Session, WeightUnit } from '../db/types';
import { deleteSession, getSession, getSettings, saveSession } from '../db/db';
import { setExerciseNotes, setLabel, setSessionNote } from '../workout/session';
import { dayKey, durationMinutes } from '../history/dates';
import { formatDoneSet, longDate, timeOfDay } from '../history/format';
import { navigate } from '../router';
import { sectionName, sessionSectionIds } from '../db/model';

export default function SessionDetailScreen({ sessionId }: { sessionId: string }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [unit, setUnit] = useState<WeightUnit>('lb');

  useEffect(() => {
    void getSession(sessionId).then((s) => setSession(s ?? null));
    void getSettings().then((s) => setUnit(s.weightUnit));
  }, [sessionId]);

  const back = session ? `/calendar?day=${dayKey(session.startedAt)}` : '/calendar';

  if (session === undefined) return <Header title="" back={back} />;
  if (session === null) {
    return (
      <>
        <Header title="Not found" back="/calendar" />
        <main className="screen">
          <p>This workout doesn't exist.</p>
        </main>
      </>
    );
  }

  const mins = durationMinutes(session);
  const update = (next: Session) => {
    setSession(next);
    void saveSession(next);
  };
  // Index into session.exercises, which the per-section lists below are filtered from.
  const indexOf = (x: Session['exercises'][number]) => session.exercises.indexOf(x);
  const doneSets = session.exercises.reduce((n, x) => n + x.sets.filter((s) => s.status === 'done').length, 0);

  async function handleDelete() {
    if (!session) return;
    const ok = await confirmDialog('Delete this workout?', {
      message: 'It will be removed from your calendar, history and reports. This cannot be undone.',
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    await deleteSession(session.id);
    navigate(back, { replace: true });
  }

  return (
    <>
      <Header title="Workout" back={back} />
      <main className="screen">
        <div>
          <h2 className="detail-title">{session.programName}</h2>
          <p className="muted detail-sub">
            {longDate(session.startedAt)} · {timeOfDay(session.startedAt)}
          </p>
        </div>

        <div className="stat-grid">
          <div className="stat">
            <span className="stat-value">{mins === null ? '–' : mins < 1 ? '<1' : mins}</span>
            <span className="stat-label">minutes</span>
          </div>
          <div className="stat">
            <span className="stat-value">{doneSets}</span>
            <span className="stat-label">sets logged</span>
          </div>
          <div className="stat">
            <span className="stat-value">{session.exercises.filter((x) => x.sets.some((s) => s.status === 'done')).length}</span>
            <span className="stat-label">exercises</span>
          </div>
        </div>

        <label className="field session-note">
          <span className="field-label">Session note</span>
          <textarea
            rows={3}
            value={session.note}
            placeholder="How did it go?"
            onChange={(e) => update(setSessionNote(session, e.target.value))}
          />
        </label>

        {sessionSectionIds(session).map((section) => {
          const list = session.exercises.filter((x) => x.section === section);
          if (!list.length) return null;
          return (
            <section key={section} className="section">
              <h2 className="section-title">{sectionName(session, section)}</h2>
              <ul className="list">
                {list.map((x, i) => (
                  <li key={i} className={`card detail-ex ${x.skipped ? 'card-archived' : ''}`}>
                    <div className="detail-ex-head">
                      <span className="card-title">{x.exercise.name}</span>
                      <span className={`tag tag-${x.exercise.type}`}>{x.exercise.type}</span>
                    </div>
                    {x.skipped ? (
                      <p className="muted small">Skipped</p>
                    ) : (
                      <ol className="detail-sets">
                        {x.sets.map((s, j) => (
                          <li key={j} className={s.status === 'done' ? '' : 'detail-set-skipped'}>
                            <span className="muted">{setLabel(x.sets, j)}</span>
                            <span>{s.status === 'done' ? formatDoneSet(s, unit) : 'skipped'}</span>
                          </li>
                        ))}
                      </ol>
                    )}
                    {(x.painText.trim() || x.painLevel !== null || x.feltGood.trim()) && (
                      <div className="detail-notes small">
                        {(x.painText.trim() || x.painLevel !== null) && (
                          <p>
                            <strong>Hurt{x.painLevel !== null ? ` (${x.painLevel}/10)` : ''}:</strong> {x.painText.trim() || '—'}
                          </p>
                        )}
                        {x.feltGood.trim() && (
                          <p>
                            <strong>Felt good:</strong> {x.feltGood}
                          </p>
                        )}
                      </div>
                    )}
                    <div className="detail-notes-edit">
                      <ExerciseNotesEditButton
                        x={x}
                        onChange={(patch) => update(setExerciseNotes(session, indexOf(x), patch))}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}

        <button className="btn btn-ghost btn-danger btn-block" onClick={handleDelete}>
          Delete workout
        </button>
      </main>
    </>
  );
}

/** Notes stay out of the way on this screen until you choose to edit them. */
function ExerciseNotesEditButton({
  x,
  onChange,
}: {
  x: Session['exercises'][number];
  onChange: Parameters<typeof ExerciseNotes>[0]['onChange'];
}) {
  const [editing, setEditing] = useState(false);
  if (!editing) {
    const has = x.painText.trim() || x.painLevel !== null || x.feltGood.trim();
    return (
      <button className="btn btn-link btn-left" onClick={() => setEditing(true)}>
        {has ? 'Edit notes' : '+ Add notes'}
      </button>
    );
  }
  return (
    <>
      <ExerciseNotes notes={x} onChange={onChange} defaultOpen />
      <button className="btn btn-small btn-block" onClick={() => setEditing(false)}>
        Done
      </button>
    </>
  );
}
