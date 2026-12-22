// IndexedDB storage (spec 10). All data stays on the device.

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { LastPerformance, Program, Session, Settings } from './types';
import { DEFAULT_SETTINGS } from './types';
import { duplicateProgram, historyKey, newProgram } from './model';

export const DB_NAME = 'workout-tracker';
export const DB_VERSION = 1;

interface WorkoutDB extends DBSchema {
  programs: {
    key: string;
    value: Program;
    indexes: { by_position: number };
  };
  sessions: {
    key: string;
    value: Session;
    indexes: {
      by_startedAt: number;
      by_programId: string;
      by_status: string;
      /** multiEntry: find every session containing a given exercise+type */
      by_historyKey: string;
    };
  };
  settings: {
    key: string;
    value: Settings;
  };
}

let dbPromise: Promise<IDBPDatabase<WorkoutDB>> | null = null;

export function getDB(): Promise<IDBPDatabase<WorkoutDB>> {
  if (!dbPromise) {
    dbPromise = openDB<WorkoutDB>(DB_NAME, DB_VERSION, {
      upgrade(db, oldVersion) {
        // Add a new `if (oldVersion < N)` block for each future schema change.
        if (oldVersion < 1) {
          const programs = db.createObjectStore('programs', { keyPath: 'id' });
          programs.createIndex('by_position', 'position');

          const sessions = db.createObjectStore('sessions', { keyPath: 'id' });
          sessions.createIndex('by_startedAt', 'startedAt');
          sessions.createIndex('by_programId', 'programId');
          sessions.createIndex('by_status', 'status');
          sessions.createIndex('by_historyKey', 'historyKeys', { multiEntry: true });

          db.createObjectStore('settings', { keyPath: 'key' });
        }
      },
    });
  }
  return dbPromise;
}

/** For tests: forget the cached connection. */
export async function closeDB(): Promise<void> {
  if (dbPromise) (await dbPromise).close();
  dbPromise = null;
}

/** Ask the browser not to evict our data under storage pressure. Best effort. */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch {
    // ignore
  }
  return false;
}

// ---------------------------------------------------------------------------
// Programs
// ---------------------------------------------------------------------------

/** All programs sorted by position (active and archived). */
export async function listPrograms(): Promise<Program[]> {
  const db = await getDB();
  return db.getAllFromIndex('programs', 'by_position');
}

export async function getProgram(id: string): Promise<Program | undefined> {
  return (await getDB()).get('programs', id);
}

export async function saveProgram(program: Program): Promise<void> {
  await (await getDB()).put('programs', program);
}

async function nextPosition(): Promise<number> {
  const all = await listPrograms();
  return all.length ? Math.max(...all.map((p) => p.position)) + 1 : 0;
}

export async function createProgram(name: string): Promise<Program> {
  const program = newProgram(name, await nextPosition());
  await saveProgram(program);
  return program;
}

export async function copyProgram(id: string): Promise<Program | undefined> {
  const source = await getProgram(id);
  if (!source) return undefined;
  const copy = duplicateProgram(source, await nextPosition());
  await saveProgram(copy);
  return copy;
}

export async function setProgramArchived(id: string, archived: boolean): Promise<void> {
  const program = await getProgram(id);
  if (!program) return;
  await saveProgram({ ...program, archived, updatedAt: Date.now() });
}

/** Permanently delete a program. Past sessions keep their own snapshot, so history survives. */
export async function deleteProgram(id: string): Promise<void> {
  await (await getDB()).delete('programs', id);
}

/** Save a new order. `orderedIds` lists program ids in the desired order. */
export async function reorderPrograms(orderedIds: string[]): Promise<void> {
  const db = await getDB();
  const tx = db.transaction('programs', 'readwrite');
  await Promise.all(
    orderedIds.map(async (id, position) => {
      const p = await tx.store.get(id);
      if (p && p.position !== position) await tx.store.put({ ...p, position });
    }),
  );
  await tx.done;
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export async function getSettings(): Promise<Settings> {
  const stored = await (await getDB()).get('settings', 'app');
  return { ...DEFAULT_SETTINGS, ...stored };
}

export async function saveSettings(patch: Partial<Omit<Settings, 'key'>>): Promise<Settings> {
  const next = { ...(await getSettings()), ...patch, key: 'app' as const };
  await (await getDB()).put('settings', next);
  return next;
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

export async function saveSession(session: Session): Promise<void> {
  await (await getDB()).put('sessions', session);
}

export async function getSession(id: string): Promise<Session | undefined> {
  return (await getDB()).get('sessions', id);
}

export async function deleteSession(id: string): Promise<void> {
  await (await getDB()).delete('sessions', id);
}

/** The unfinished workout, if any (most recent first if somehow several). */
export async function getInProgressSession(): Promise<Session | undefined> {
  const all = await (await getDB()).getAllFromIndex('sessions', 'by_status', 'in_progress');
  return all.sort((a, b) => b.startedAt - a.startedAt)[0];
}

/**
 * The most recent completed session in which this exercise (same id AND type)
 * had at least one done set. Weighted and timed history never mix (spec 3).
 */
export async function getLastPerformance(key: string): Promise<LastPerformance | null> {
  const sessions = await (await getDB()).getAllFromIndex('sessions', 'by_historyKey', key);
  const completed = sessions
    .filter((s) => s.status === 'completed')
    .sort((a, b) => (b.finishedAt ?? b.startedAt) - (a.finishedAt ?? a.startedAt));
  for (const s of completed) {
    for (const x of s.exercises) {
      if (x.skipped || historyKey(x.exercise.id, x.exercise.type) !== key) continue;
      const done = x.sets.filter((set) => set.status === 'done');
      if (done.length) {
        return {
          sessionId: s.id,
          date: s.startedAt,
          exercise: x.exercise,
          sets: done,
          painText: x.painText,
          painLevel: x.painLevel,
          feltGood: x.feltGood,
        };
      }
    }
  }
  return null;
}

/** Last performance for every exercise in a program, keyed by historyKey. */
export async function getHistoryForProgram(program: Program): Promise<Map<string, LastPerformance>> {
  const keys = new Set(
    [...program.sections.mobility, ...program.sections.workout].map((e) => historyKey(e.id, e.type)),
  );
  const map = new Map<string, LastPerformance>();
  await Promise.all(
    [...keys].map(async (k) => {
      const last = await getLastPerformance(k);
      if (last) map.set(k, last);
    }),
  );
  return map;
}

/** Every completed session, newest first. */
export async function listCompletedSessions(): Promise<Session[]> {
  const all = await (await getDB()).getAllFromIndex('sessions', 'by_status', 'completed');
  return all.sort((a, b) => b.startedAt - a.startedAt);
}
