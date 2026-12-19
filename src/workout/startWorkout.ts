import { deleteSession, getInProgressSession, getProgram, saveSession } from '../db/db';
import { navigate } from '../router';
import { unlockAudio } from './alerts';
import { startSession } from './session';

/** Start a workout for a program, handling an unfinished one first. Call from a tap handler. */
export async function startWorkout(programId: string): Promise<void> {
  unlockAudio();
  const existing = await getInProgressSession();
  if (existing) {
    if (window.confirm(`You have an unfinished "${existing.programName}" workout. Resume it?`)) {
      navigate(`/workout/${existing.id}`);
      return;
    }
    if (!window.confirm('Discard the unfinished workout and start a new one?')) return;
    await deleteSession(existing.id);
  }
  const program = await getProgram(programId);
  if (!program) return;
  if (program.sections.mobility.length + program.sections.workout.length === 0) {
    window.alert('Add at least one exercise to this program first.');
    return;
  }
  const session = startSession(program);
  await saveSession(session);
  navigate(`/workout/${session.id}`);
}
