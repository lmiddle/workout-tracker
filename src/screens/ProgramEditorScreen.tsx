import { useCallback, useEffect, useState } from 'react';
import Header from '../components/Header';
import { confirmDialog, promptDialog } from '../components/dialogs';
import type { Program, ProgramSection, SectionKey, WeightUnit } from '../db/types';
import { copyProgram, getProgram, getSettings, saveProgram, setProgramArchived } from '../db/db';
import {
  addSection, allExercises, describeExercise, getSection, moveExercise, moveSection, removeExercise, removeSection, updateSection,
} from '../db/model';
import { navigate } from '../router';
import { startWorkout } from '../workout/startWorkout';

export default function ProgramEditorScreen({ programId }: { programId: string }) {
  const [program, setProgram] = useState<Program | null | undefined>(undefined);
  const [unit, setUnit] = useState<WeightUnit>('lb');
  const [name, setName] = useState('');

  const reload = useCallback(async () => {
    const p = await getProgram(programId);
    setProgram(p ?? null);
    if (p) setName(p.name);
  }, [programId]);

  useEffect(() => {
    void reload();
    void getSettings().then((s) => setUnit(s.weightUnit));
  }, [reload]);

  if (program === undefined) return <Header title="" back="/" />;
  if (program === null) {
    return (
      <>
        <Header title="Not found" back="/" />
        <main className="screen">
          <p>This program doesn't exist.</p>
        </main>
      </>
    );
  }

  async function update(next: Program) {
    setProgram(next);
    await saveProgram(next);
  }

  async function saveName() {
    const trimmed = name.trim();
    if (!program) return;
    if (!trimmed) {
      setName(program.name);
      return;
    }
    if (trimmed !== program.name) await update({ ...program, name: trimmed, updatedAt: Date.now() });
  }

  async function handleDuplicate() {
    const copy = await copyProgram(programId);
    if (copy) navigate(`/program/${copy.id}`);
  }

  async function handleArchive() {
    if (!program) return;
    if (
      !program.archived &&
      !(await confirmDialog(`Archive "${program.name}"?`, {
        message:
          'Archiving hides it from your list of programs. It is not deleted, and your workout history stays. You can bring it back with “Show archived” at the bottom of the home screen.\n\nYou don’t need to archive to save: programs save automatically.',
        confirmLabel: 'Archive',
      }))
    )
      return;
    await setProgramArchived(programId, !program.archived);
    if (program.archived) await reload();
    else navigate('/');
  }

  async function handleAddSection() {
    if (!program) return;
    const name = await promptDialog('New section', { placeholder: 'e.g. Upper body', confirmLabel: 'Add' });
    if (name === null || !name.trim()) return;
    await update(addSection(program, name));
  }

  async function handleRenameSection(sec: ProgramSection) {
    if (!program) return;
    const name = await promptDialog('Rename section', { initial: sec.name, confirmLabel: 'Save' });
    if (name === null || !name.trim()) return;
    await update(updateSection(program, sec.id, { name }));
  }

  async function handleDeleteSection(sec: ProgramSection) {
    if (!program) return;
    const n = sec.exercises.length;
    const ok = await confirmDialog(`Delete "${sec.name}"?`, {
      message: n
        ? `Its ${n} exercise${n === 1 ? '' : 's'} will be removed from this program. Past workouts keep their history.`
        : undefined,
      confirmLabel: 'Delete',
      danger: true,
    });
    if (ok) await update(removeSection(program, sec.id));
  }

  async function handleRemove(section: SectionKey, exerciseId: string, exerciseName: string) {
    if (!program) return;
    if (
      !(await confirmDialog(`Remove "${exerciseName || 'this exercise'}" from ${getSection(program, section)?.name ?? 'this section'}?`, {
        confirmLabel: 'Remove',
        danger: true,
      }))
    )
      return;
    await update(removeExercise(program, exerciseId));
  }

  return (
    <>
      <Header title="Edit program" back="/" />
      <main className="screen">
        {program.archived && <div className="banner">This program is archived.</div>}

        {!program.archived && (
          <button
            className="btn btn-primary btn-block btn-huge"
            disabled={allExercises(program).length === 0}
            onClick={() => startWorkout(program.id)}
          >
            ▶ Start workout
          </button>
        )}

        <label className="field">
          <span className="field-label">Program name</span>
          <input
            type="text"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              // Save as you type, so leaving the app mid-edit keeps the new name.
              const trimmed = e.target.value.trim();
              if (trimmed && program) void update({ ...program, name: trimmed, updatedAt: Date.now() });
            }}
            onBlur={saveName}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          />
          <span className="field-hint">Everything on this screen saves automatically. There's no Save button.</span>
        </label>

        {program.sections.map((sec, sectionIndex) => {
          const { id: section, exercises } = sec;
          return (
            <section key={section} className="section">
              <div className="section-head">
                <h2 className="section-title">
                  <span className="section-num">{sectionIndex + 1}</span> {sec.name}
                  <span className="section-count">{exercises.length}</span>
                </h2>
                <div className="reorder">
                  <button className="icon-btn" aria-label={`Rename ${sec.name}`} onClick={() => handleRenameSection(sec)}>
                    ✎
                  </button>
                  <button
                    className="icon-btn"
                    aria-label={`Move ${sec.name} up`}
                    disabled={sectionIndex === 0}
                    onClick={() => update(moveSection(program, sectionIndex, sectionIndex - 1))}
                  >
                    ▲
                  </button>
                  <button
                    className="icon-btn"
                    aria-label={`Move ${sec.name} down`}
                    disabled={sectionIndex === program.sections.length - 1}
                    onClick={() => update(moveSection(program, sectionIndex, sectionIndex + 1))}
                  >
                    ▼
                  </button>
                  {program.sections.length > 1 && (
                    <button className="icon-btn icon-danger" aria-label={`Delete ${sec.name}`} onClick={() => handleDeleteSection(sec)}>
                      ✕
                    </button>
                  )}
                </div>
              </div>

              <div className="segmented segmented-small" role="radiogroup" aria-label={`${sec.name} order`}>
                {[true, false].map((circuit) => (
                  <button
                    key={String(circuit)}
                    type="button"
                    role="radio"
                    aria-checked={sec.circuit === circuit}
                    className={sec.circuit === circuit ? 'active' : ''}
                    onClick={() => update(updateSection(program, section, { circuit }))}
                  >
                    {circuit ? 'Circuit' : 'One at a time'}
                  </button>
                ))}
              </div>
              <p className="field-hint section-hint">
                {sec.circuit
                  ? 'Set 1 of each exercise in order, then set 2 of each, and so on. Then on to the next section.'
                  : 'All sets of one exercise, then the next.'}
              </p>

              {exercises.length === 0 && <p className="muted small">No exercises yet.</p>}

              <ul className="list">
                {exercises.map((ex, i) => (
                  <li key={ex.id} className="card card-row">
                    <a className="card-main" href={`#/program/${program.id}/exercise/${ex.id}`}>
                      <span className="card-title">
                        {ex.name || 'Unnamed'} <span className={`tag tag-${ex.type}`}>{ex.type}</span>
                      </span>
                      <span className="card-sub">{describeExercise(ex, unit)}</span>
                    </a>
                    <div className="reorder">
                      <button
                        className="icon-btn"
                        aria-label={`Move ${ex.name} up`}
                        disabled={i === 0}
                        onClick={() => update(moveExercise(program, section, i, i - 1))}
                      >
                        ▲
                      </button>
                      <button
                        className="icon-btn"
                        aria-label={`Move ${ex.name} down`}
                        disabled={i === exercises.length - 1}
                        onClick={() => update(moveExercise(program, section, i, i + 1))}
                      >
                        ▼
                      </button>
                      <button
                        className="icon-btn icon-danger"
                        aria-label={`Remove ${ex.name}`}
                        onClick={() => handleRemove(section, ex.id, ex.name)}
                      >
                        ✕
                      </button>
                    </div>
                  </li>
                ))}
              </ul>

              <a
                className="btn btn-secondary btn-block"
                href={`#/program/${program.id}/exercise/new?section=${section}`}
              >
                + Add to {sec.name}
              </a>
            </section>
          );
        })}

        <button className="btn btn-ghost btn-block" onClick={handleAddSection}>
          + Add section
        </button>

        <p className="muted small">
          Changes apply to future workouts only. Past sessions keep the version they were logged with.
        </p>

        <div className="button-row">
          <button className="btn btn-ghost" onClick={handleDuplicate}>
            Duplicate
          </button>
          <button className="btn btn-ghost" onClick={handleArchive}>
            {program.archived ? 'Restore' : 'Archive'}
          </button>
        </div>
      </main>
    </>
  );
}
