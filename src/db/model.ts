// Pure helpers for creating and changing programs and exercises.
// No database access here, so these are easy to test.

import type { Exercise, ExerciseType, Program, ProgramSection, SectionKey, Session, SetTarget } from './types';
import { LEGACY_SECTION_LABELS } from './types';

/** Random id. Works without a secure context (e.g. testing over LAN http on a phone). */
export function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    try {
      return crypto.randomUUID();
    } catch {
      // randomUUID throws outside secure contexts in some browsers
    }
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function historyKey(exerciseId: string, type: ExerciseType): string {
  return `${exerciseId}:${type}`;
}

export function newExercise(type: ExerciseType, name = ''): Exercise {
  return {
    id: newId(),
    name,
    type,
    sets: 3,
    restSeconds: type === 'weighted' ? 90 : 30,
    cues: ['', '', ''],
    notes: '',
    targetReps: 8,
    targetWeight: null,
    targetDurationSeconds: 30,
    getReadySeconds: 5,
    perSide: false,
    switchSeconds: 5,
  };
}

/** Done one side at a time (older exercises have no such field). */
export const isPerSide = (e: Exercise): boolean => e.perSide === true;
export const switchSecondsOf = (e: Exercise): number => e.switchSeconds ?? 5;

/** Has different targets for each set. */
export const variesBySet = (e: Exercise): boolean => e.varySets === true && (e.setTargets?.length ?? 0) > 0;

/** The exercise's single target, used for every set unless it varies by set. */
export function baseTarget(e: Exercise): SetTarget {
  return { reps: e.targetReps, weight: e.targetWeight, seconds: e.targetDurationSeconds };
}

/** Targets for set number `i` (0-based). Sets past the end of the list repeat the last entry. */
export function targetFor(e: Exercise, i: number): SetTarget {
  if (!variesBySet(e)) return baseTarget(e);
  const list = e.setTargets!;
  return { ...list[Math.min(i, list.length - 1)] };
}

/** One target per set, as the editor shows them. */
export function setTargetsOf(e: Exercise): SetTarget[] {
  return Array.from({ length: Math.max(1, e.sets || 1) }, (_, i) => targetFor(e, i));
}

export function newProgram(name: string, position: number, now = Date.now()): Program {
  return {
    id: newId(),
    name: name.trim() || 'Untitled program',
    archived: false,
    position,
    sections: [newSection('Mobility', 'mobility'), newSection('Workout', 'workout')],
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Copy a program. Exercises get new ids, so the copy builds its own history
 * and doesn't share "last time" prefill with the original.
 */
export function duplicateProgram(source: Program, position: number, now = Date.now()): Program {
  const copyExercises = (list: Exercise[]) =>
    list.map((e) => ({ ...e, id: newId(), cues: [...e.cues] as Exercise['cues'] }));
  return {
    ...source,
    id: newId(),
    name: `${source.name} (copy)`,
    archived: false,
    position,
    sections: source.sections.map((s) => ({ ...s, exercises: copyExercises(s.exercises) })),
    createdAt: now,
    updatedAt: now,
  };
}

/** Return a new array with the item at `from` moved to `to`. Out-of-range moves are no-ops. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const copy = [...list];
  if (from < 0 || from >= copy.length || to < 0 || to >= copy.length || from === to) return copy;
  const [item] = copy.splice(from, 1);
  copy.splice(to, 0, item);
  return copy;
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

export function newSection(name: string, id: SectionKey = newId(), circuit = true): ProgramSection {
  return { id, name: name.trim() || 'Section', circuit, exercises: [] };
}

/** Every exercise of a program, section by section. */
export function allExercises(program: Program): Exercise[] {
  return program.sections.flatMap((s) => s.exercises);
}

export function getSection(program: Program, id: SectionKey): ProgramSection | undefined {
  return program.sections.find((s) => s.id === id);
}

/**
 * Bring a program saved by an older version up to date: the fixed
 * { mobility, workout } sections become a list (Mobility first), set to circuit.
 * Programs already in the new shape are returned unchanged.
 */
export function normalizeProgram(p: Program): Program {
  const raw = p.sections as unknown;
  if (Array.isArray(raw)) {
    if (raw.length) return p;
    return { ...p, sections: [newSection('Workout', 'workout')] };
  }
  const old = (raw ?? {}) as Record<string, Exercise[] | undefined>;
  return {
    ...p,
    sections: [
      { ...newSection('Mobility', 'mobility'), exercises: old.mobility ?? [] },
      { ...newSection('Workout', 'workout'), exercises: old.workout ?? [] },
    ],
  };
}

/** A section's name in a session, including sessions from before sections had names. */
export function sectionName(session: Pick<Session, 'sections'>, id: SectionKey): string {
  return session.sections?.find((s) => s.id === id)?.name ?? LEGACY_SECTION_LABELS[id] ?? 'Section';
}

/** Sections of a session in order, for grouping (older sessions: in the order they appear). */
export function sessionSectionIds(session: Pick<Session, 'sections' | 'exercises'>): SectionKey[] {
  if (session.sections?.length) return session.sections.map((s) => s.id);
  return [...new Set(session.exercises.map((x) => x.section))];
}

function withSections(program: Program, sections: ProgramSection[]): Program {
  return { ...program, sections, updatedAt: Date.now() };
}

function mapSection(program: Program, id: SectionKey, fn: (s: ProgramSection) => ProgramSection): Program {
  return withSections(program, program.sections.map((s) => (s.id === id ? fn(s) : s)));
}

export function addSection(program: Program, name: string): Program {
  return withSections(program, [...program.sections, newSection(name)]);
}

export function updateSection(program: Program, id: SectionKey, patch: Partial<Pick<ProgramSection, 'name' | 'circuit'>>): Program {
  return mapSection(program, id, (s) => ({ ...s, ...patch, name: (patch.name ?? s.name).trim() || s.name }));
}

/** Delete a section and its exercises. The last section can't be deleted. */
export function removeSection(program: Program, id: SectionKey): Program {
  if (program.sections.length <= 1) return program;
  return withSections(program, program.sections.filter((s) => s.id !== id));
}

export function moveSection(program: Program, from: number, to: number): Program {
  return withSections(program, moveItem(program.sections, from, to));
}

// ---------------------------------------------------------------------------
// Exercises
// ---------------------------------------------------------------------------

export function findExercise(
  program: Program,
  exerciseId: string,
): { section: SectionKey; index: number; exercise: Exercise } | null {
  for (const s of program.sections) {
    const index = s.exercises.findIndex((e) => e.id === exerciseId);
    if (index !== -1) return { section: s.id, index, exercise: s.exercises[index] };
  }
  return null;
}

/**
 * Insert or update an exercise. If it already exists in another section it is
 * moved to the end of `section`; if it exists in the same section it stays in place.
 * An unknown section id falls back to the last section.
 */
export function upsertExercise(program: Program, section: SectionKey, exercise: Exercise): Program {
  const target = getSection(program, section) ? section : program.sections[program.sections.length - 1].id;
  const existing = findExercise(program, exercise.id);
  return withSections(
    program,
    program.sections.map((s) => {
      if (existing && existing.section === target) {
        return s.id === target ? { ...s, exercises: s.exercises.map((e) => (e.id === exercise.id ? exercise : e)) } : s;
      }
      if (existing && s.id === existing.section) return { ...s, exercises: s.exercises.filter((e) => e.id !== exercise.id) };
      if (s.id === target) return { ...s, exercises: [...s.exercises, exercise] };
      return s;
    }),
  );
}

export function removeExercise(program: Program, exerciseId: string): Program {
  const found = findExercise(program, exerciseId);
  if (!found) return program;
  return mapSection(program, found.section, (s) => ({ ...s, exercises: s.exercises.filter((e) => e.id !== exerciseId) }));
}

export function moveExercise(program: Program, section: SectionKey, from: number, to: number): Program {
  return mapSection(program, section, (s) => ({ ...s, exercises: moveItem(s.exercises, from, to) }));
}

/** Problems that should block saving an exercise. Empty array means valid. */
export function validateExercise(e: Exercise): string[] {
  const errors: string[] = [];
  const isWholeAtLeast = (n: number | null, min: number) => n !== null && Number.isInteger(n) && n >= min;
  if (!e.name.trim()) errors.push('Name is required.');
  if (!isWholeAtLeast(e.sets, 1)) errors.push('Sets must be a whole number, 1 or more.');
  if (!isWholeAtLeast(e.restSeconds, 0)) errors.push('Rest must be 0 seconds or more.');
  if (e.type === 'weighted') {
    if (!isWholeAtLeast(e.targetReps, 1)) errors.push('Target reps must be a whole number, 1 or more.');
    if (e.targetWeight !== null && !(e.targetWeight >= 0)) errors.push('Target weight cannot be negative.');
  } else {
    if (!isWholeAtLeast(e.targetDurationSeconds, 1)) errors.push('Target duration must be 1 second or more.');
    if (!isWholeAtLeast(e.getReadySeconds, 0)) errors.push('Get-ready countdown must be 0 seconds or more.');
    if (isPerSide(e) && !isWholeAtLeast(switchSecondsOf(e), 0)) errors.push('Switch-sides countdown must be 0 seconds or more.');
  }
  if (variesBySet(e)) {
    setTargetsOf(e).forEach((t, i) => {
      if (e.type === 'weighted') {
        if (!isWholeAtLeast(t.reps, 1)) errors.push(`Set ${i + 1}: reps must be a whole number, 1 or more.`);
        if (t.weight !== null && !(t.weight >= 0)) errors.push(`Set ${i + 1}: weight cannot be negative.`);
      } else if (!isWholeAtLeast(t.seconds, 1)) {
        errors.push(`Set ${i + 1}: hold must be 1 second or more.`);
      }
    });
  }
  return errors;
}

/** 90 -> "1:30", 45 -> "0:45" */
export function formatSeconds(total: number): string {
  const m = Math.floor(total / 60);
  const s = Math.round(total % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** One-line description used in lists, e.g. "3 × 8 @ 135 lb" or "3 × 0:30 hold". */
export function describeExercise(e: Exercise, unit: string): string {
  const each = isPerSide(e) ? ' each side' : '';
  if (variesBySet(e)) {
    const list = setTargetsOf(e);
    if (e.type === 'timed') return `${list.map((t) => formatSeconds(t.seconds ?? 0)).join(' · ')} hold${each}`;
    const anyWeight = list.some((t) => t.weight !== null);
    const one = (t: SetTarget) => `${t.weight === null ? (anyWeight ? 'BW' : '') : t.weight}${t.weight === null && !anyWeight ? '' : ' × '}${t.reps ?? '?'}`;
    return `${list.map(one).join(' · ')}${anyWeight ? ` ${unit}` : ' reps'}${each}`;
  }
  if (e.type === 'weighted') {
    const weight = e.targetWeight === null ? 'bodyweight' : `${e.targetWeight} ${unit}`;
    return `${e.sets} × ${e.targetReps ?? '?'}${isPerSide(e) ? ' each side' : ''} @ ${weight}`;
  }
  return `${e.sets} × ${formatSeconds(e.targetDurationSeconds ?? 0)} hold${isPerSide(e) ? ' each side' : ''}`;
}
