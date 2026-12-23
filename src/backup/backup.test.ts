import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  closeDB, createProgram, exportAll, getLastPerformance, getSettings, importAll, listCompletedSessions, listPrograms,
  saveProgram, saveSession, saveSettings, DB_NAME,
} from '../db/db';
import { historyKey, newExercise, upsertExercise } from '../db/model';
import { completeWeightedSet, finishSession, setExerciseNotes, setSessionNote, startSession, updateSet } from '../workout/session';
import { backupJson, buildBackup, describeBackup, parseBackup, sessionsToCsv } from './backup';

beforeEach(async () => {
  await closeDB();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = () => resolve();
  });
});

async function seed() {
  const squat = { ...newExercise('weighted', 'Squat, "goblet"'), sets: 1, targetWeight: 50, targetReps: 8 };
  const p = upsertExercise(await createProgram('Legs'), 'workout', squat);
  await saveProgram(p);
  let s = startSession(p, new Date(2026, 11, 1, 9, 5).getTime());
  s = updateSet(s, 0, 0, { weight: 55 });
  s = completeWeightedSet(s, 0, 0, s.startedAt + 1000);
  s = setExerciseNotes(s, 0, { painLevel: 2, painText: 'knee,\nleft' });
  s = setSessionNote(finishSession(s, s.startedAt + 60_000), '=SUM(A1)');
  await saveSession(s);
  await saveSettings({ weightUnit: 'kg', weeklyGoal: 4 });
  return { p, s, key: historyKey(squat.id, 'weighted') };
}

describe('backup round trip', () => {
  it('exports everything and restores it into an empty device', async () => {
    const { key } = await seed();
    const text = backupJson(buildBackup(await exportAll(), 123));
    await closeDB();
    await new Promise<void>((r) => { const q = indexedDB.deleteDatabase(DB_NAME); q.onsuccess = () => r(); });
    expect(await listPrograms()).toHaveLength(0);

    const parsed = parseBackup(text);
    if (!parsed.ok) throw new Error(parsed.error);
    expect(describeBackup(parsed.backup)).toBe('1 program and 1 workout');
    await importAll(parsed.backup, 'replace');

    expect((await listPrograms()).map((p) => p.name)).toEqual(['Legs']);
    expect(await listCompletedSessions()).toHaveLength(1);
    expect((await getSettings()).weightUnit).toBe('kg');
    // Indexes are rebuilt, so "last time" still works after a restore.
    expect((await getLastPerformance(key))?.sets[0]).toMatchObject({ weight: 55 });
  });

  it('replace removes what was there; merge keeps both and this device\'s settings', async () => {
    const { p } = await seed();
    const backup = buildBackup(await exportAll());
    await createProgram('Upper');
    await saveSettings({ weightUnit: 'lb' });

    await importAll(backup, 'merge');
    expect((await listPrograms()).map((x) => x.name)).toEqual(['Legs', 'Upper']);
    expect((await getSettings()).weightUnit).toBe('lb');

    const other = await createProgram('Core');
    const fromElsewhere = { ...backup, programs: [{ ...p, id: 'x1', name: 'Imported', position: 0 }] };
    await importAll(fromElsewhere, 'merge');
    const names = (await listPrograms()).map((x) => x.name);
    expect(names.indexOf('Imported')).toBeGreaterThan(names.indexOf(other.name));

    await importAll(backup, 'replace');
    expect((await listPrograms()).map((x) => x.name)).toEqual(['Legs']);
    expect((await getSettings()).weightUnit).toBe('kg');
  });
});

describe('parseBackup', () => {
  it('rejects things that are not backups, with a plain message', () => {
    expect(parseBackup('hello')).toMatchObject({ ok: false, error: expect.stringContaining("couldn't be read") });
    expect(parseBackup('{"a":1}')).toMatchObject({ ok: false, error: expect.stringContaining("doesn't look like") });
    expect(parseBackup('{"app":"workout-tracker","version":99,"programs":[],"sessions":[]}')).toMatchObject({ ok: false, error: expect.stringContaining('newer version') });
    expect(parseBackup('{"app":"workout-tracker","version":1,"programs":[{"id":"a"}],"sessions":[]}')).toMatchObject({ ok: false, error: expect.stringContaining('Program 1') });
  });

  it('fills in missing settings and fields from older backups', () => {
    const r = parseBackup(JSON.stringify({
      app: 'workout-tracker', version: 1, programs: [],
      sessions: [{ id: 's', status: 'completed', startedAt: 1, exercises: [{ exercise: { id: 'e', type: 'timed', name: 'Plank' }, sets: [] }] }],
    }));
    if (!r.ok) throw new Error(r.error);
    expect(r.backup.settings).toMatchObject({ weeklyGoal: 3, weightUnit: 'lb', weekStartsOn: 1 });
    expect(r.backup.sessions[0]).toMatchObject({ note: '', historyKeys: ['e:timed'] });
    expect(r.backup.sessions[0].exercises[0]).toMatchObject({ painText: '', painLevel: null, feltGood: '' });
  });
});

describe('CSV', () => {
  it('has one row per set, quotes text safely and blocks formulas', async () => {
    const { s } = await seed();
    const csv = sessionsToCsv([s], 'kg');
    const lines = csv.trim().split('\r\n');
    expect(lines[0]).toContain('date,time,program,section,exercise');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe('2026-12-01,09:05,Legs,Workout,"Squat, ""goblet""",weighted,1,,done,55,kg,8,,,2,"knee,\nleft",,\'=SUM(A1)');
  });
});
