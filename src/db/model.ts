// Pure helpers for creating and changing programs and exercises.
// No database access here, so these are easy to test.

import type { Exercise, ExerciseType, Program, SectionKey } from './types';
import { SECTION_ORDER } from './types';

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

export function newProgram(name: string, position: number, now = Date.now()): Program {
  return {
    id: newId(),
    name: name.trim() || 'Untitled program',
    archived: false,
    position,
    sections: { mobility: [], workout: [] },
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
    sections: {
      mobility: copyExercises(source.sections.mobility),
      workout: copyExercises(source.sections.workout),
    },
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

export function findExercise(
  program: Program,
  exerciseId: string,
): { section: SectionKey; index: number; exercise: Exercise } | null {
  for (const section of SECTION_ORDER) {
    const index = program.sections[section].findIndex((e) => e.id === exerciseId);
    if (index !== -1) return { section, index, exercise: program.sections[section][index] };
  }
  return null;
}

function withSections(program: Program, sections: Program['sections']): Program {
  return { ...program, sections, updatedAt: Date.now() };
}

/**
 * Insert or update an exercise. If it already exists in another section it is
 * moved to the end of `section`; if it exists in the same section it stays in place.
 */
export function upsertExercise(program: Program, section: SectionKey, exercise: Exercise): Program {
  const existing = findExercise(program, exercise.id);
  const sections = { ...program.sections };
  if (existing && existing.section === section) {
    sections[section] = sections[section].map((e) => (e.id === exercise.id ? exercise : e));
  } else {
    if (existing) {
      sections[existing.section] = sections[existing.section].filter((e) => e.id !== exercise.id);
    }
    sections[section] = [...sections[section], exercise];
  }
  return withSections(program, sections);
}

export function removeExercise(program: Program, exerciseId: string): Program {
  const found = findExercise(program, exerciseId);
  if (!found) return program;
  return withSections(program, {
    ...program.sections,
    [found.section]: program.sections[found.section].filter((e) => e.id !== exerciseId),
  });
}

export function moveExercise(program: Program, section: SectionKey, from: number, to: number): Program {
  return withSections(program, {
    ...program.sections,
    [section]: moveItem(program.sections[section], from, to),
  });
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
  if (e.type === 'weighted') {
    const weight = e.targetWeight === null ? 'bodyweight' : `${e.targetWeight} ${unit}`;
    return `${e.sets} × ${e.targetReps ?? '?'}${isPerSide(e) ? ' each side' : ''} @ ${weight}`;
  }
  return `${e.sets} × ${formatSeconds(e.targetDurationSeconds ?? 0)} hold${isPerSide(e) ? ' each side' : ''}`;
}
