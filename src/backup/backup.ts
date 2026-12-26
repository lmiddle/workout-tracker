// Backup files (spec 10): JSON with everything, and an optional CSV of logged sets.

import type { AllData } from '../db/db';
import type { Program, Session, Settings } from '../db/types';
import { DEFAULT_SETTINGS } from '../db/types';
import { historyKey, normalizeProgram, sectionName } from '../db/model';
import { setPosition } from '../workout/session';

export const BACKUP_APP = 'workout-tracker';
export const BACKUP_VERSION = 1;

export interface BackupFile extends AllData {
  app: typeof BACKUP_APP;
  version: number;
  exportedAt: number;
}

export function buildBackup(data: AllData, now = Date.now()): BackupFile {
  return { app: BACKUP_APP, version: BACKUP_VERSION, exportedAt: now, ...data };
}

export function backupJson(b: BackupFile): string {
  return JSON.stringify(b, null, 1);
}

const pad = (n: number) => String(n).padStart(2, '0');
function stamp(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export const backupFileName = (t: number) => `workout-backup-${stamp(t)}.json`;
export const csvFileName = (t: number) => `workout-history-${stamp(t)}.csv`;

// ---------------------------------------------------------------------------
// Reading a backup
// ---------------------------------------------------------------------------

export type ParseResult = { ok: true; backup: BackupFile } | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function checkProgram(p: unknown): p is Program {
  if (!isObj(p) || !isStr(p.id) || !isStr(p.name)) return false;
  const okExercises = (list: unknown) =>
    Array.isArray(list) && list.every((e) => isObj(e) && isStr(e.id) && (e.type === 'weighted' || e.type === 'timed'));
  // Current backups: a list of sections. Older backups: { mobility, workout }.
  if (Array.isArray(p.sections)) {
    return p.sections.every((s) => isObj(s) && isStr(s.id) && isStr(s.name) && okExercises(s.exercises));
  }
  if (!isObj(p.sections)) return false;
  return okExercises(p.sections.mobility) && okExercises(p.sections.workout);
}

function checkSession(s: unknown): s is Session {
  return (
    isObj(s) &&
    isStr(s.id) &&
    isNum(s.startedAt) &&
    (s.status === 'in_progress' || s.status === 'completed') &&
    Array.isArray(s.exercises) &&
    s.exercises.every((x) => isObj(x) && isObj(x.exercise) && Array.isArray(x.sets))
  );
}

/** Fill fields that older backups may not have. */
function normalizeSession(s: Session): Session {
  return {
    ...s,
    note: s.note ?? '',
    timer: s.timer ?? null,
    currentIndex: s.currentIndex ?? 0,
    finishedAt: s.finishedAt ?? null,
    exercises: s.exercises.map((x) => ({ ...x, painText: x.painText ?? '', painLevel: x.painLevel ?? null, feltGood: x.feltGood ?? '', skipped: !!x.skipped })),
    historyKeys: [...new Set(s.exercises.map((x) => historyKey(x.exercise.id, x.exercise.type)))],
  };
}

export function parseBackup(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text.trim());
  } catch {
    return { ok: false, error: "This isn't a backup file: it couldn't be read as JSON. Make sure you copied the whole text." };
  }
  if (!isObj(raw) || raw.app !== BACKUP_APP) return { ok: false, error: "This doesn't look like a Workout Tracker backup." };
  if (!isNum(raw.version) || raw.version > BACKUP_VERSION) {
    return { ok: false, error: 'This backup was made by a newer version of the app. Update the app, then try again.' };
  }
  if (!Array.isArray(raw.programs) || !Array.isArray(raw.sessions)) return { ok: false, error: 'The backup is missing its programs or workouts.' };
  const badP = raw.programs.findIndex((p) => !checkProgram(p));
  if (badP >= 0) return { ok: false, error: `Program ${badP + 1} in the backup is damaged, so nothing was imported.` };
  const badS = raw.sessions.findIndex((s) => !checkSession(s));
  if (badS >= 0) return { ok: false, error: `Workout ${badS + 1} in the backup is damaged, so nothing was imported.` };

  const st = isObj(raw.settings) ? raw.settings : {};
  const settings: Settings = {
    ...DEFAULT_SETTINGS,
    weeklyGoal: isNum(st.weeklyGoal) && st.weeklyGoal >= 1 && st.weeklyGoal <= 14 ? Math.round(st.weeklyGoal) : DEFAULT_SETTINGS.weeklyGoal,
    weightUnit: st.weightUnit === 'kg' ? 'kg' : 'lb',
    weekStartsOn: st.weekStartsOn === 0 ? 0 : 1,
    lastBackupAt: isNum(st.lastBackupAt) ? st.lastBackupAt : null,
    voice: st.voice !== false,
    soundMode: st.soundMode === 'loud' ? 'loud' : 'mix',
  };
  const programs = (raw.programs as Program[]).map((p, i) =>
    normalizeProgram({
      ...p,
      position: isNum(p.position) ? p.position : i,
      archived: !!p.archived,
      sections: Array.isArray(p.sections) ? p.sections.map((s) => ({ ...s, circuit: s.circuit === true })) : p.sections,
    }),
  );
  const sessions = (raw.sessions as Session[]).map(normalizeSession);
  return {
    ok: true,
    backup: { app: BACKUP_APP, version: raw.version, exportedAt: isNum(raw.exportedAt) ? raw.exportedAt : 0, programs, sessions, settings },
  };
}

/** e.g. "3 programs and 24 workouts" */
export function describeBackup(b: AllData): string {
  const p = b.programs.length;
  const w = b.sessions.filter((s) => s.status === 'completed').length;
  return `${p} program${p === 1 ? '' : 's'} and ${w} workout${w === 1 ? '' : 's'}`;
}

// ---------------------------------------------------------------------------
// CSV of logged sets
// ---------------------------------------------------------------------------

const CSV_HEAD = [
  'date', 'time', 'program', 'section', 'exercise', 'type', 'set', 'side', 'status', 'weight', 'unit', 'reps',
  'target_seconds', 'held_seconds', 'pain_level', 'what_hurt', 'felt_good', 'session_note',
];

function cell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  // Quote anything with a comma, quote or line break; neutralize spreadsheet formulas.
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** One row per set of every completed workout, oldest first. */
export function sessionsToCsv(sessions: Session[], unit: string): string {
  const rows = [CSV_HEAD.join(',')];
  const done = sessions.filter((s) => s.status === 'completed').sort((a, b) => a.startedAt - b.startedAt);
  for (const s of done) {
    const d = new Date(s.startedAt);
    const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    for (const x of s.exercises) {
      x.sets.forEach((set, i) => {
        const status = x.skipped ? 'skipped' : set.status;
        const weighted = set.kind === 'weighted';
        rows.push(
          [
            date, time, s.programName, sectionName(s, x.section), x.exercise.name, x.exercise.type,
            setPosition(x.sets, i).number, set.side ?? '', status,
            weighted ? set.weight : null, weighted && set.weight !== null ? unit : null, weighted ? set.reps : null,
            weighted ? null : set.targetSeconds, weighted ? null : set.durationSeconds,
            x.painLevel, x.painText, x.feltGood, s.note,
          ]
            .map(cell)
            .join(','),
        );
      });
    }
  }
  return rows.join('\r\n') + '\r\n';
}
