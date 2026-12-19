import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  closeDB, copyProgram, createProgram, deleteProgram, getProgram, getSettings,
  listPrograms, reorderPrograms, saveProgram, saveSettings, setProgramArchived, DB_NAME,
} from './db';
import { newExercise, upsertExercise } from './model';

beforeEach(async () => {
  await closeDB();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = () => resolve();
  });
});

describe('programs store', () => {
  it('creates, saves and lists programs in order', async () => {
    const a = await createProgram('A');
    const b = await createProgram('B');
    await saveProgram(upsertExercise(a, 'mobility', newExercise('timed', 'Cat-cow')));
    const all = await listPrograms();
    expect(all.map((p) => p.name)).toEqual(['A', 'B']);
    expect(all[0].sections.mobility[0].name).toBe('Cat-cow');
    expect(b.position).toBe(1);
  });

  it('reorders, duplicates, archives and deletes', async () => {
    const a = await createProgram('A');
    const b = await createProgram('B');
    await reorderPrograms([b.id, a.id]);
    expect((await listPrograms()).map((p) => p.name)).toEqual(['B', 'A']);

    const copy = await copyProgram(a.id);
    expect((await listPrograms()).map((p) => p.name)).toEqual(['B', 'A', 'A (copy)']);

    await setProgramArchived(copy!.id, true);
    expect((await getProgram(copy!.id))?.archived).toBe(true);

    await deleteProgram(copy!.id);
    expect(await getProgram(copy!.id)).toBeUndefined();
  });
});

describe('settings store', () => {
  it('returns defaults and saves changes', async () => {
    expect(await getSettings()).toMatchObject({ weeklyGoal: 3, weightUnit: 'lb' });
    await saveSettings({ weeklyGoal: 4 });
    expect(await getSettings()).toMatchObject({ weeklyGoal: 4, weightUnit: 'lb' });
  });
});

describe('sessions store', () => {
  it('finds the in-progress session', async () => {
    const { saveSession, getInProgressSession, getSession } = await import('./db');
    const { startSession, finishSession } = await import('../workout/session');
    const p = await createProgram('A');
    const done = finishSession(startSession(p, 1000), 2000);
    const live = startSession(p, 3000);
    await saveSession(done);
    await saveSession(live);
    expect((await getInProgressSession())?.id).toBe(live.id);
    expect((await getSession(done.id))?.status).toBe('completed');
  });
});
