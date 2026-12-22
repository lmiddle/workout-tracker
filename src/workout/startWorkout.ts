import { deleteSession, getHistoryForProgram, getInProgressSession, getProgram, saveSession } from '../db/db';
import { navigate } from '../router';
import { alertDialog, chooseDialog } from '../components/dialogs';
import { unlockAudio } from './alerts';
import { startSession } from './session';

/** Start a workout for a program, handling an unfinished one first. Call from a tap handler. */
export async function startWorkout(programId: string): Promise<void> {
  unlockAudio();
  const existing = await getInProgressSession();
  if (existing) {
    const choice = await chooseDialog(
      'Unfinished workout',
      [
        { label: `Resume "${existing.programName}"`, value: 'resume', style: 'primary' },
        { label: 'Discard it and start new', value: 'discard', style: 'danger' },
        { label: 'Cancel', value: 'cancel', style: 'ghost' },
      ],
      `You didn't finish your "${existing.programName}" workout.`,
    );
    if (choice === 'resume') {
      navigate(`/workout/${existing.id}`);
      return;
    }
    if (choice !== 'discard') return;
    await deleteSession(existing.id);
  }
  const program = await getProgram(programId);
  if (!program) return;
  if (program.sections.mobility.length + program.sections.workout.length === 0) {
    await alertDialog('Add at least one exercise to this program first.');
    return;
  }
  const session = startSession(program, Date.now(), await getHistoryForProgram(program));
  await saveSession(session);
  navigate(`/workout/${session.id}`);
}
