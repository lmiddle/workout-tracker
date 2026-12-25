import { useEffect, useState } from 'react';
import Header from '../components/Header';
import { confirmDialog } from '../components/dialogs';
import NumberField from '../components/NumberField';
import type { Exercise, ExerciseType, Program, SectionKey, SetTarget, WeightUnit } from '../db/types';
import { getProgram, getSettings, saveProgram } from '../db/db';
import {
  findExercise, formatSeconds, getSection, newExercise, removeExercise, setTargetsOf, upsertExercise, validateExercise,
} from '../db/model';
import { hashQuery, navigate } from '../router';

interface Props {
  programId: string;
  /** 'new' to add an exercise */
  exerciseId: string;
}

const CUE_PLACEHOLDERS = ['e.g. Brace core', 'e.g. Knees out', 'e.g. Drive through heels'];

export default function ExerciseEditorScreen({ programId, exerciseId }: Props) {
  const isNew = exerciseId === 'new';
  const [program, setProgram] = useState<Program | null | undefined>(undefined);
  const [draft, setDraft] = useState<Exercise | null>(null);
  const [section, setSection] = useState<SectionKey>('workout');
  const [originalType, setOriginalType] = useState<ExerciseType | null>(null);
  const [unit, setUnit] = useState<WeightUnit>('lb');
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => {
    void getSettings().then((s) => setUnit(s.weightUnit));
    void getProgram(programId).then((p) => {
      setProgram(p ?? null);
      if (!p) return;
      if (isNew) {
        const q = hashQuery().get('section');
        // The section the "+ Add to …" button was in; otherwise the last section.
        setSection(q && getSection(p, q) ? q : p.sections[p.sections.length - 1].id);
        setDraft(newExercise('weighted'));
      } else {
        const found = findExercise(p, exerciseId);
        if (found) {
          setSection(found.section);
          setDraft(structuredClone(found.exercise));
          setOriginalType(found.exercise.type);
        }
      }
    });
  }, [programId, exerciseId, isNew]);

  const back = `/program/${programId}`;

  if (program === undefined) return <Header title="" back={back} />;
  if (program === null || !draft) {
    return (
      <>
        <Header title="Not found" back={back} />
        <main className="screen">
          <p>This exercise doesn't exist.</p>
        </main>
      </>
    );
  }

  const set = <K extends keyof Exercise>(key: K, value: Exercise[K]) =>
    setDraft((d) => (d ? { ...d, [key]: value } : d));

  function setType(type: ExerciseType) {
    setDraft((d) => {
      if (!d || d.type === type) return d;
      // Fresh exercises get type-appropriate rest defaults; edited ones keep theirs.
      const restSeconds = isNew && d.restSeconds === newExercise(d.type).restSeconds
        ? newExercise(type).restSeconds
        : d.restSeconds;
      return { ...d, type, restSeconds };
    });
  }

  /** Changing the number of sets keeps the per-set list the same length (new rows copy the last). */
  function setSets(v: number | null) {
    setDraft((d) => {
      if (!d) return d;
      const next = { ...d, sets: v as number };
      if (d.varySets && v !== null && Number.isInteger(v) && v >= 1 && v <= 50) next.setTargets = setTargetsOf(next);
      return next;
    });
  }

  function setVary(on: boolean) {
    setDraft((d) => {
      if (!d) return d;
      // Turning it on starts every row at the current single target (or the rows from before).
      const rows = d.setTargets?.length ? setTargetsOf({ ...d, varySets: true }) : setTargetsOf({ ...d, varySets: false });
      return { ...d, varySets: on, setTargets: rows };
    });
  }

  function setTarget(i: number, patch: Partial<SetTarget>) {
    setDraft((d) => {
      if (!d) return d;
      const rows = setTargetsOf(d).map((t, j) => (j === i ? { ...t, ...patch } : t));
      return { ...d, setTargets: rows };
    });
  }

  function setCue(index: number, value: string) {
    setDraft((d) => {
      if (!d) return d;
      const cues = [...d.cues] as Exercise['cues'];
      cues[index] = value;
      return { ...d, cues };
    });
  }

  async function handleSave() {
    if (!draft || !program) return;
    const rows = draft.varySets ? setTargetsOf(draft) : draft.setTargets;
    const cleaned: Exercise = {
      ...draft,
      setTargets: rows,
      // The first set's numbers double as the exercise's main target.
      ...(draft.varySets && rows?.length
        ? draft.type === 'weighted'
          ? { targetReps: rows[0].reps, targetWeight: rows[0].weight }
          : { targetDurationSeconds: rows[0].seconds }
        : {}),
      name: draft.name.trim(),
      cues: draft.cues.map((c) => c.trim()) as Exercise['cues'],
      notes: draft.notes.trim(),
    };
    const problems = validateExercise(cleaned);
    setErrors(problems);
    if (problems.length) {
      window.scrollTo(0, 0);
      return;
    }
    await saveProgram(upsertExercise(program, section, cleaned));
    navigate(back, { replace: true });
  }

  async function handleDelete() {
    if (!program || !draft) return;
    if (!(await confirmDialog(`Remove "${draft.name || 'this exercise'}"?`, { confirmLabel: 'Remove', danger: true }))) return;
    await saveProgram(removeExercise(program, draft.id));
    navigate(back, { replace: true });
  }

  const typeChanged = originalType !== null && originalType !== draft.type;

  return (
    <>
      <Header title={isNew ? 'Add exercise' : 'Edit exercise'} back={back} />
      <main className="screen">
        {errors.length > 0 && (
          <div className="banner banner-error" role="alert">
            {errors.map((e) => (
              <div key={e}>{e}</div>
            ))}
          </div>
        )}

        <label className="field">
          <span className="field-label">Name</span>
          <input
            type="text"
            value={draft.name}
            autoFocus={isNew}
            placeholder="e.g. Goblet squat"
            onChange={(e) => set('name', e.target.value)}
          />
        </label>

        <div className="field">
          <span className="field-label">Type</span>
          <div className="segmented" role="radiogroup" aria-label="Exercise type">
            {(['weighted', 'timed'] as const).map((t) => (
              <button
                key={t}
                role="radio"
                aria-checked={draft.type === t}
                className={draft.type === t ? 'active' : ''}
                onClick={() => setType(t)}
              >
                {t === 'weighted' ? 'Weighted (reps)' : 'Timed (hold)'}
              </button>
            ))}
          </div>
          {typeChanged && (
            <span className="field-hint">
              History is kept separately per type. Past {originalType} sets won't be used as "last time" for{' '}
              {draft.type} sets.
            </span>
          )}
        </div>

        <div className="field">
          <span className="field-label">Section</span>
          <div className="segmented segmented-wrap" role="radiogroup" aria-label="Section">
            {(program?.sections ?? []).map((s, i) => (
              <button
                key={s.id}
                type="button"
                role="radio"
                aria-checked={section === s.id}
                className={section === s.id ? 'active' : ''}
                onClick={() => setSection(s.id)}
              >
                {i + 1}. {s.name}
              </button>
            ))}
          </div>
        </div>

        <div className="grid-2">
          <NumberField
            label="Sets"
            value={draft.sets}
            onChange={setSets}
            hint={draft.perSide ? 'Per side' : undefined}
          />
          <NumberField
            label="Rest"
            suffix="sec"
            value={draft.restSeconds}
            onChange={(v) => set('restSeconds', v as number)}
            hint={draft.restSeconds > 0 ? formatSeconds(draft.restSeconds) : undefined}
          />
        </div>

        <div className="field">
          <span className="field-label" id="sides-label">
            Sides
          </span>
          <div className="segmented" role="radiogroup" aria-labelledby="sides-label">
            {[false, true].map((each) => (
              <button
                key={String(each)}
                type="button"
                role="radio"
                aria-checked={(draft.perSide === true) === each}
                className={(draft.perSide === true) === each ? 'active' : ''}
                onClick={() => set('perSide', each)}
              >
                {each ? 'Each side' : 'Both at once'}
              </button>
            ))}
          </div>
          <span className="field-hint">
            {draft.perSide
              ? draft.type === 'weighted'
                ? 'Each set is done left, then right, and logged per side. Rest starts after the right side.'
                : 'Each set holds left, then a short switch countdown, then right. Rest starts after the right side.'
              : 'Pick “Each side” for one-sided moves, like lunges or side planks, to log left and right separately.'}
          </span>
        </div>

        <div className="field">
          <span className="field-label" id="vary-label">
            Targets
          </span>
          <div className="segmented" role="radiogroup" aria-labelledby="vary-label">
            {[false, true].map((vary) => (
              <button
                key={String(vary)}
                type="button"
                role="radio"
                aria-checked={(draft.varySets === true) === vary}
                className={(draft.varySets === true) === vary ? 'active' : ''}
                onClick={() => setVary(vary)}
              >
                {vary ? 'Different per set' : 'Same every set'}
              </button>
            ))}
          </div>
          {draft.varySets && (
            <span className="field-hint">
              {draft.type === 'weighted'
                ? 'Give each set its own reps and weight, like 20 lb × 10, then 25 × 8, then 30 × 6.'
                : 'Give each set its own hold time.'}
            </span>
          )}
        </div>

        {draft.varySets && (
          <div className="set-targets">
            {setTargetsOf(draft).map((t, i) => (
              <div className="set-target-row" key={i}>
                <span className="set-target-num">Set {i + 1}</span>
                {draft.type === 'weighted' ? (
                  <>
                    <NumberField label="Reps" value={t.reps} onChange={(v) => setTarget(i, { reps: v })} />
                    <NumberField
                      label="Weight"
                      suffix={unit}
                      decimal
                      placeholder="BW"
                      value={t.weight}
                      onChange={(v) => setTarget(i, { weight: v })}
                    />
                  </>
                ) : (
                  <NumberField
                    label="Hold"
                    suffix="sec"
                    value={t.seconds}
                    onChange={(v) => setTarget(i, { seconds: v })}
                    hint={t.seconds ? formatSeconds(t.seconds) : undefined}
                  />
                )}
              </div>
            ))}
            {draft.type === 'weighted' && <span className="field-hint">Leave weight empty for bodyweight.</span>}
          </div>
        )}

        {draft.type === 'weighted' ? (
          !draft.varySets && (
          <div className="grid-2">
            <NumberField label="Target reps" value={draft.targetReps} onChange={(v) => set('targetReps', v)} />
            <NumberField
              label="Target weight"
              suffix={unit}
              decimal
              placeholder="Bodyweight"
              value={draft.targetWeight}
              onChange={(v) => set('targetWeight', v)}
              hint="Leave empty for bodyweight"
            />
          </div>
          )
        ) : (
          <div className="grid-2">
            {!draft.varySets && (
              <NumberField
                label="Target duration"
                suffix="sec"
                value={draft.targetDurationSeconds}
                onChange={(v) => set('targetDurationSeconds', v)}
                hint={draft.targetDurationSeconds ? formatSeconds(draft.targetDurationSeconds) : undefined}
              />
            )}
            <NumberField
              label="Get-ready countdown"
              suffix="sec"
              value={draft.getReadySeconds}
              onChange={(v) => set('getReadySeconds', v as number)}
              hint="0 to skip"
            />
            {draft.perSide && (
              <NumberField
                label="Switch sides countdown"
                suffix="sec"
                value={draft.switchSeconds ?? 5}
                onChange={(v) => set('switchSeconds', v as number)}
                hint="Between left and right. 0 to go straight on"
              />
            )}
          </div>
        )}

        <fieldset className="field">
          <legend className="field-label">Focus cues (shown during the workout, and read aloud the first time)</legend>
          {draft.cues.map((cue, i) => (
            <input
              key={i}
              type="text"
              className="cue-input"
              maxLength={40}
              value={cue}
              placeholder={CUE_PLACEHOLDERS[i]}
              aria-label={`Focus cue ${i + 1}`}
              onChange={(e) => setCue(i, e.target.value)}
            />
          ))}
        </fieldset>

        <label className="field">
          <span className="field-label">Notes</span>
          <textarea
            rows={3}
            value={draft.notes}
            placeholder="Setup, equipment, variations…"
            onChange={(e) => set('notes', e.target.value)}
          />
        </label>

        <button className="btn btn-primary btn-block" onClick={handleSave}>
          {isNew ? 'Add exercise' : 'Save'}
        </button>
        {!isNew && (
          <button className="btn btn-ghost btn-danger btn-block" onClick={handleDelete}>
            Remove exercise
          </button>
        )}
      </main>
    </>
  );
}
