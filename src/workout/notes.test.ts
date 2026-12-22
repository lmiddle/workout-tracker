import { describe, expect, it } from 'vitest';
import { newExercise, newProgram, upsertExercise } from '../db/model';
import { finishSession, hasNotes, setExerciseNotes, setSessionNote, startSession } from './session';
import { notesSummary } from '../components/ExerciseNotes';

const make = () =>
  startSession(upsertExercise(upsertExercise(newProgram('P', 0), 'workout', newExercise('weighted', 'A')), 'workout', newExercise('weighted', 'B')), 0);

describe('exercise notes', () => {
  it('starts empty and updates one exercise only', () => {
    let s = make();
    expect(hasNotes(s.exercises[0])).toBe(false);
    s = setExerciseNotes(s, 1, { painLevel: 4, painText: 'left knee' });
    expect(s.exercises[1]).toMatchObject({ painLevel: 4, painText: 'left knee', feltGood: '' });
    expect(hasNotes(s.exercises[0])).toBe(false);
    expect(hasNotes(s.exercises[1])).toBe(true);
  });

  it('pain level 0 counts as a note, clearing to null does not', () => {
    let s = setExerciseNotes(make(), 0, { painLevel: 0 });
    expect(hasNotes(s.exercises[0])).toBe(true);
    s = setExerciseNotes(s, 0, { painLevel: null });
    expect(hasNotes(s.exercises[0])).toBe(false);
  });

  it('whitespace-only text is not a note', () => {
    expect(hasNotes({ painText: '  ', feltGood: '\n', painLevel: null })).toBe(false);
  });

  it('notes survive finishing, and the session note is kept', () => {
    let s = setExerciseNotes(make(), 0, { feltGood: 'smooth' });
    s = setSessionNote(finishSession(s, 10), 'Slept badly');
    expect(s.exercises[0].feltGood).toBe('smooth');
    expect(s.note).toBe('Slept badly');
  });

  it('summarizes for buttons and banners', () => {
    expect(notesSummary({ painLevel: 3, painText: 'x', feltGood: 'y' })).toBe('Hurt 3/10 · Felt good');
    expect(notesSummary({ painLevel: null, painText: 'x', feltGood: '' })).toBe('Hurt');
    expect(notesSummary({ painLevel: null, painText: '', feltGood: '' })).toBe('');
  });
});
