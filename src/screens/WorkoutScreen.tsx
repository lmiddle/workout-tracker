import { useCallback, useEffect, useState } from 'react';
import Header from '../components/Header';
import Stepper from '../components/Stepper';
import { confirmDialog } from '../components/dialogs';
import ExerciseNotes from '../components/ExerciseNotes';
import type { LoggedSet, Session, SessionExercise, TimerState, WeightUnit } from '../db/types';
import { getSession, getSettings, saveSession, saveSettings } from '../db/db';
import { useVoiceCoach } from '../workout/useVoiceCoach';
import { speechSupported } from '../workout/voice';
import { describeExercise, formatSeconds, sectionName, sessionSectionIds } from '../db/model';
import { navigate } from '../router';
import { formatDoneSet, formatSideSet, shortDate } from '../history/format';
import { alertGo, alertHoldDone, alertRestDone, unlockAudio } from '../workout/alerts';
import {
  addSet,
  advanceTimers,
  cancelTimer,
  completeWeightedSet,
  currentSetIndex,
  extendRest,
  finishSession,
  goToExercise,
  isExerciseResolved,
  isHolding,
  reopenSet,
  sectionProgress,
  sessionStats,
  setExerciseNotes,
  setExerciseSkipped,
  setSessionNote,
  skipRest,
  skipSet,
  startTimedSet,
  stopTimedSet,
  timerRemaining,
  updateSet,
  type TimerEvent,
  lastSetFor,
  setLabel,
  setPosition,
} from '../workout/session';
import { useWakeLock } from '../workout/wakeLock';

/** Current time, refreshed every `intervalMs` while non-null, and whenever the app becomes visible. */
function useNow(intervalMs: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (intervalMs === null) return;
    const tick = () => setNow(Date.now());
    tick();
    const id = window.setInterval(tick, intervalMs);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [intervalMs]);
  return now;
}

function fireAlerts(events: TimerEvent[]) {
  const last = events[events.length - 1];
  if (events.includes('holdFinished')) alertHoldDone();
  else if (last === 'holdStarted') alertGo();
  else if (last === 'restFinished') alertRestDone();
}

/** Countdown text that never shows a negative or a fraction: 4.2s left -> "0:05". */
function countdown(timer: TimerState, now: number): string {
  return formatSeconds(Math.max(0, Math.ceil(timerRemaining(timer, now))));
}

export default function WorkoutScreen({ sessionId }: { sessionId: string }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [unit, setUnit] = useState<WeightUnit>('lb');
  const [voice, setVoice] = useState(false);
  /** Set opened for editing on the current exercise; null = follow the next pending set. */
  const [editing, setEditing] = useState<number | null>(null);

  const commit = useCallback((next: Session) => {
    setSession(next);
    void saveSession(next);
  }, []);

  useEffect(() => {
    void getSettings().then((s) => {
      setUnit(s.weightUnit);
      setVoice(s.voice !== false);
    });
    void getSession(sessionId).then((s) => {
      if (!s) return setSession(null);
      // Catch up on timers that ended while the app was closed, without beeping.
      const { session: caughtUp, events } = advanceTimers(s);
      if (events.length) void saveSession(caughtUp);
      setSession(caughtUp);
    });
  }, [sessionId]);

  const inProgress = session?.status === 'in_progress';
  const wakeLock = useWakeLock(inProgress);
  const now = useNow(inProgress && session?.timer ? 200 : null);
  useVoiceCoach(session, voice);

  // Advance timers from their timestamps on every tick.
  useEffect(() => {
    if (!session?.timer || session.status !== 'in_progress') return;
    const { session: next, events } = advanceTimers(session, now);
    if (events.length) {
      commit(next);
      fireAlerts(events);
      if (events.includes('holdFinished')) setEditing(null);
    }
  }, [now, session, commit]);

  if (session === undefined) return <Header title="" back="/" />;
  if (session === null) {
    return (
      <>
        <Header title="Not found" back="/" />
        <main className="screen">
          <p>This workout doesn't exist.</p>
        </main>
      </>
    );
  }

  if (session.status === 'completed') {
    return <WorkoutSummary session={session} onNote={(note) => commit(setSessionNote(session, note))} />;
  }

  const exIndex = session.currentIndex;
  const x = session.exercises[exIndex];
  const holding = isHolding(session);
  const timerSet =
    session.timer && session.timer.kind !== 'rest' && session.timer.exerciseIndex === exIndex ? session.timer.setIndex : null;
  const activeSet = timerSet ?? editing ?? currentSetIndex(x);
  const progress = sectionProgress(session, exIndex);
  const isLast = exIndex === session.exercises.length - 1;
  const allDone = session.exercises.every(isExerciseResolved);
  const sectionIds = sessionSectionIds(session);
  const cues = x.exercise.cues.filter((c) => c.trim());

  const go = (index: number) => {
    setEditing(null);
    commit(goToExercise(session, index));
  };

  const doneEditing = () => setEditing(null);

  async function handleFinish() {
    if (!session) return;
    const pending = session.exercises.reduce(
      (n, e) => n + (e.skipped ? 0 : e.sets.filter((s) => s.status === 'pending').length),
      0,
    );
    const ok = await confirmDialog('Finish workout?', {
      message: pending ? `${pending} unlogged set${pending === 1 ? '' : 's'} will be marked skipped.` : undefined,
      confirmLabel: 'Finish',
      cancelLabel: 'Keep going',
    });
    if (!ok) return;
    commit(finishSession(session));
    window.scrollTo(0, 0);
  }

  return (
    <>
      <Header
        title={session.programName}
        back="/"
        actions={
          speechSupported() && (
            <button
              className={`icon-btn voice-toggle ${voice ? 'voice-on' : ''}`}
              aria-label={voice ? 'Voice coach on. Tap to mute' : 'Voice coach off. Tap to turn on'}
              aria-pressed={voice}
              onClick={() => {
                unlockAudio();
                setVoice(!voice);
                void saveSettings({ voice: !voice });
              }}
            >
              {voice ? <SpeakerIcon /> : <SpeakerOffIcon />}
            </button>
          )
        }
      />
      <main className="screen workout">
        <div className="progress">
          <span className="progress-label">
            {progress.name} {progress.position} of {progress.total}
            {progress.circuit && progress.rounds > 1 && (
              <span className="progress-round"> · Round {progress.round} of {progress.rounds}</span>
            )}
          </span>
          <span className="progress-overall">
            {exIndex + 1}/{session.exercises.length}
          </span>
        </div>
        <div className="progress-dots" aria-hidden>
          {session.exercises.map((e, i) => (
            <span
              key={i}
              className={[
                'dot',
                `dot-s${sectionIds.indexOf(e.section) % 2}`,
                i === 0 || session.exercises[i - 1].section !== e.section ? 'dot-section-start' : '',
                i === exIndex ? 'dot-current' : '',
                isExerciseResolved(e) ? 'dot-done' : '',
              ].join(' ')}
            />
          ))}
        </div>

        {cues.length > 0 && (
          <ol className="cues">
            {cues.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ol>
        )}

        <div className="exercise-head">
          <h2 className="exercise-name">
            {x.exercise.name} <span className={`tag tag-${x.exercise.type}`}>{x.exercise.type}</span>
          </h2>
          <p className="muted">
            Target: {describeExercise(x.exercise, unit)}
            {x.exercise.restSeconds > 0 && ` · rest ${formatSeconds(x.exercise.restSeconds)}`}
          </p>
          {x.lastTime && (
            <p className="last-time">
              Last time · {shortDate(x.lastTime.date)}: {x.lastTime.sets.map((s) => formatSideSet(s, unit)).join(' · ')}
            </p>
          )}
          {x.lastTime && (x.lastTime.painText?.trim() || (x.lastTime.painLevel ?? null) !== null) && (
            <p className="last-pain">
              <strong>
                Last time: hurt{(x.lastTime.painLevel ?? null) !== null ? ` ${x.lastTime.painLevel}/10` : ''}
              </strong>
              {x.lastTime.painText?.trim() && ` · “${x.lastTime.painText.trim()}”`}
            </p>
          )}
          {x.exercise.notes && <p className="muted small exercise-notes">{x.exercise.notes}</p>}
        </div>

        {x.skipped ? (
          <div className="banner skipped-banner">
            <span>Exercise skipped</span>
            <button className="btn btn-small" onClick={() => commit(setExerciseSkipped(session, exIndex, false))}>
              Undo
            </button>
          </div>
        ) : (
          <ul className="sets">
            {x.sets.map((s, i) =>
              i === activeSet ? (
                <li key={i}>
                  <SetEditor
                    index={i}
                    label={setLabel(x.sets, i)}
                    lastSet={x.lastTime ? lastSetFor(x.lastTime.sets, setPosition(x.sets, i).number - 1, s.side) : null}
                    set={s}
                    exercise={x}
                    unit={unit}
                    timer={timerSet === i ? session.timer : null}
                    now={now}
                    onChange={(patch) => commit(updateSet(session, exIndex, i, patch))}
                    onComplete={() => {
                      unlockAudio();
                      setEditing(null);
                      commit(completeWeightedSet(session, exIndex, i));
                    }}
                    onStart={() => {
                      unlockAudio();
                      commit(startTimedSet(session, exIndex, i));
                    }}
                    onStop={() => {
                      setEditing(null);
                      commit(stopTimedSet(session));
                    }}
                    onCancelTimer={() => commit(cancelTimer(session))}
                    onSkip={() => {
                      setEditing(null);
                      commit(skipSet(session, exIndex, i));
                    }}
                    onReopen={() => {
                      setEditing(i);
                      commit(reopenSet(session, exIndex, i));
                    }}
                    onClose={doneEditing}
                  />
                </li>
              ) : (
                <li key={i}>
                  <button className={`set-row set-${s.status} ${s.side ? 'set-row-sided' : ''}`} disabled={holding} onClick={() => setEditing(i)}>
                    <span className="set-num">{setLabel(x.sets, i)}</span>
                    <span className="set-val">{setSummary(s, unit)}</span>
                    <span className="set-status" aria-label={s.status}>
                      {s.status === 'done' ? '✓' : s.status === 'skipped' ? 'skipped' : ''}
                    </span>
                  </button>
                </li>
              ),
            )}
            {activeSet === -1 && (
              <li className="all-done">All sets logged ✓</li>
            )}
          </ul>
        )}

        <div className="button-row">
          <button className="btn btn-ghost" disabled={holding} onClick={() => commit(addSet(session, exIndex))}>
            + Add set
          </button>
          {!x.skipped && (
            <button
              className="btn btn-ghost"
              disabled={holding}
              onClick={() => {
                setEditing(null);
                commit(setExerciseSkipped(session, exIndex, true));
              }}
            >
              Skip exercise
            </button>
          )}
        </div>

        <ExerciseNotes
          key={exIndex}
          notes={x}
          onChange={(patch) => commit(setExerciseNotes(session, exIndex, patch))}
        />

        {!isLast && !allDone && (
          <button className="btn btn-ghost btn-block" disabled={holding} onClick={handleFinish}>
            Finish workout early
          </button>
        )}

        {(wakeLock === 'unsupported' || wakeLock === 'blocked') && (
          <p className="muted small">
            This browser won't keep the screen awake here, so your screen may dim. Timers stay accurate either way.
          </p>
        )}
      </main>

      <footer className="workout-footer">
        {session.timer?.kind === 'rest' && (
          <div className="rest-bar" role="timer" aria-live="off">
            <span className="rest-label">Rest</span>
            <span className="rest-time">{countdown(session.timer, now)}</span>
            <button className="btn btn-small" onClick={() => commit(extendRest(session, 15))}>
              +15s
            </button>
            <button className="btn btn-small" onClick={() => commit(skipRest(session))}>
              Skip
            </button>
          </div>
        )}
        <div className="nav-row">
          <button className="btn btn-ghost nav-prev" disabled={exIndex === 0 || holding} onClick={() => go(exIndex - 1)}>
            ‹ Prev
          </button>
          {isLast || allDone ? (
            <button className="btn btn-primary nav-next" disabled={holding} onClick={handleFinish}>
              Finish Workout
            </button>
          ) : (
            <button
              className={`btn nav-next ${isExerciseResolved(x) ? 'btn-primary' : 'btn-ghost'}`}
              disabled={holding}
              onClick={() => go(exIndex + 1)}
            >
              {session.exercises[exIndex + 1].section !== x.section ? `Start ${sectionName(session, session.exercises[exIndex + 1].section)} ›` : 'Next ›'}
            </button>
          )}
        </div>
      </footer>
    </>
  );
}

function setSummary(s: LoggedSet, unit: string): string {
  if (s.kind === 'weighted') {
    return `${s.weight === null ? 'BW' : `${s.weight} ${unit}`} × ${s.reps}`;
  }
  return s.status === 'done' && s.durationSeconds !== null
    ? `${formatSeconds(s.durationSeconds)} held`
    : `${formatSeconds(s.targetSeconds)} target`;
}

interface SetEditorProps {
  index: number;
  /** "Set 2" or "Set 2 · Left" */
  label: string;
  /** The same-numbered set from last time, if there was one. */
  lastSet: LoggedSet | null;
  set: LoggedSet;
  exercise: SessionExercise;
  unit: WeightUnit;
  timer: TimerState | null;
  now: number;
  onChange: (patch: Partial<LoggedSet>) => void;
  onComplete: () => void;
  onStart: () => void;
  onStop: () => void;
  onCancelTimer: () => void;
  onSkip: () => void;
  onReopen: () => void;
  onClose: () => void;
}

function SetEditor(p: SetEditorProps) {
  const { set, unit, timer, now } = p;
  const title = (
    <div className="set-editor-title">
      <span>{p.label}</span>
      {p.lastSet && <span className="set-last">last time: {formatDoneSet(p.lastSet, unit)}</span>}
    </div>
  );

  if (set.status === 'skipped') {
    return (
      <div className="set-editor">
        {title}
        <p className="muted">Skipped</p>
        <div className="button-row">
          <button className="btn btn-ghost" onClick={p.onClose}>
            Close
          </button>
          <button className="btn" onClick={p.onReopen}>
            Undo skip
          </button>
        </div>
      </div>
    );
  }

  const done = set.status === 'done';

  if (set.kind === 'weighted') {
    return (
      <div className={`set-editor ${done ? 'set-editor-done' : ''}`}>
        {title}
        <div className="grid-2">
          <Stepper
            label={`Weight (${unit})`}
            value={set.weight}
            step={unit === 'kg' ? 2.5 : 5}
            decimal
            nullable
            nullLabel="BW"
            onChange={(v) => p.onChange({ weight: v })}
          />
          <Stepper label="Reps" value={set.reps} step={1} onChange={(v) => p.onChange({ reps: v ?? 0 })} />
        </div>
        {done ? (
          <div className="button-row">
            <button className="btn btn-ghost" onClick={p.onReopen}>
              Mark not done
            </button>
            <button className="btn btn-primary" onClick={p.onClose}>
              ✓ Saved
            </button>
          </div>
        ) : (
          <>
            <button className="btn btn-primary btn-huge" onClick={p.onComplete}>
              ✓ Done
            </button>
            <button className="btn btn-link" onClick={p.onSkip}>
              Skip this set
            </button>
          </>
        )}
      </div>
    );
  }

  // Timed
  if (timer?.kind === 'getReady') {
    return (
      <div className="set-editor set-editor-live">
        {title}
        <div className={`big-timer get-ready ${timer.switching ? 'switching' : ''}`}>
          <span className="big-timer-label">{timer.switching ? 'Switch sides · right side next' : 'Get ready'}</span>
          <span className="big-timer-value">{Math.max(0, Math.ceil(timerRemaining(timer, now)))}</span>
        </div>
        <button className="btn btn-ghost btn-block" onClick={p.onCancelTimer}>
          Cancel
        </button>
      </div>
    );
  }

  if (timer?.kind === 'hold') {
    const remaining = Math.max(0, timerRemaining(timer, now));
    const held = Math.max(0, Math.min(timer.durationSeconds, Math.floor((now - timer.startedAt) / 1000)));
    const pct = timer.durationSeconds > 0 ? 100 * (1 - remaining / timer.durationSeconds) : 100;
    return (
      <div className="set-editor set-editor-live">
        {title}
        <div className="big-timer">
          <span className="big-timer-label">Hold</span>
          <span className="big-timer-value">{formatSeconds(Math.ceil(remaining))}</span>
          <div className="timer-bar">
            <div className="timer-bar-fill" style={{ width: `${pct}%` }} />
          </div>
        </div>
        <button className="btn btn-danger-solid btn-huge" onClick={p.onStop}>
          ■ Stop ({formatSeconds(held)})
        </button>
      </div>
    );
  }

  return (
    <div className={`set-editor ${done ? 'set-editor-done' : ''}`}>
      {title}
      {done ? (
        <Stepper
          label="Held"
          value={set.durationSeconds}
          step={5}
          format={formatSeconds}
          onChange={(v) => p.onChange({ durationSeconds: v ?? 0 })}
        />
      ) : (
        <Stepper
          label="Target"
          value={set.targetSeconds}
          step={5}
          min={1}
          format={formatSeconds}
          onChange={(v) => p.onChange({ targetSeconds: v ?? 1 })}
        />
      )}
      {done ? (
        <div className="button-row">
          <button className="btn btn-ghost" onClick={p.onReopen}>
            Redo set
          </button>
          <button className="btn btn-primary" onClick={p.onClose}>
            ✓ Saved
          </button>
        </div>
      ) : (
        <>
          <button className="btn btn-primary btn-huge" onClick={p.onStart}>
            ▶ Start {p.exercise.exercise.getReadySeconds > 0 ? `(${p.exercise.exercise.getReadySeconds}s get ready)` : ''}
          </button>
          <button className="btn btn-link" onClick={p.onSkip}>
            Skip this set
          </button>
        </>
      )}
    </div>
  );
}

function WorkoutSummary({ session, onNote }: { session: Session; onNote: (note: string) => void }) {
  const stats = sessionStats(session);
  const minutes = session.finishedAt ? Math.round((session.finishedAt - session.startedAt) / 60000) : 0;
  return (
    <>
      <Header title="Workout saved" back="/" />
      <main className="screen">
        <div className="summary-hero">
          <div className="summary-check">✓</div>
          <h2>{session.programName}</h2>
          <p className="muted">
            {new Date(session.startedAt).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}
          </p>
        </div>
        <div className="stat-grid">
          <div className="stat">
            <span className="stat-value">{minutes < 1 ? '<1' : minutes}</span>
            <span className="stat-label">minutes</span>
          </div>
          <div className="stat">
            <span className="stat-value">{stats.doneSets}</span>
            <span className="stat-label">sets logged</span>
          </div>
          <div className="stat">
            <span className="stat-value">{stats.exercisesDone}</span>
            <span className="stat-label">exercises</span>
          </div>
        </div>
        <label className="field session-note">
          <span className="field-label">How did it go? (session note)</span>
          <textarea
            rows={3}
            value={session.note}
            placeholder="Energy, sleep, anything worth remembering"
            onChange={(e) => onNote(e.target.value)}
          />
        </label>
        <p className="muted small">You can add or change notes later from the calendar.</p>
        <button className="btn btn-primary btn-block" onClick={() => navigate('/')}>
          Done
        </button>
      </main>
    </>
  );
}

function SpeakerIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M11 5 6 9H3v6h3l5 4V5z" fill="currentColor" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />
    </svg>
  );
}

function SpeakerOffIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M11 5 6 9H3v6h3l5 4V5z" fill="currentColor" />
      <path d="m16 9 6 6M22 9l-6 6" />
    </svg>
  );
}
