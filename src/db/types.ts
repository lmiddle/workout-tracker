// Core data model. See spec sections 2, 3 and 10.
//
// Design notes:
// - A Program embeds its exercises (one record per program). Programs are small,
//   so this keeps reads, writes and reordering simple and atomic.
// - A program has an ordered list of named sections (at least one). New programs
//   start with Mobility and Workout. Programs saved before sections could be
//   added stored a fixed { mobility, workout } object; see `normalizeProgram`.
// - An Exercise keeps BOTH the weighted and timed fields. Only the ones for its
//   current `type` are shown and used. Switching type and back restores the old values.
// - Sessions copy (snapshot) each exercise when they start, so later program
//   edits never change past history (spec 4: "changes apply to future sessions only").
// - History is looked up by `exerciseId + type` (see `historyKey`), so weighted
//   and timed history for the same exercise never mix (spec 3).

export type ExerciseType = 'weighted' | 'timed';

/** A section's id, unique within its program. The two starting sections use 'mobility' and 'workout'. */
export type SectionKey = string;

/** Names for the two original sections, for sessions recorded before sections had names. */
export const LEGACY_SECTION_LABELS: Record<string, string> = {
  mobility: 'Mobility',
  workout: 'Workout',
};

export interface ProgramSection {
  id: SectionKey;
  name: string;
  /**
   * Circuit: rotate through the exercises one set at a time (set 1 of each,
   * then set 2 of each...). Otherwise every set of one exercise, then the next.
   */
  circuit: boolean;
  exercises: Exercise[];
}

/** What a session remembers about each section of its program. */
export type SessionSection = Omit<ProgramSection, 'exercises'>;

export type Cues = [string, string, string];

export interface Exercise {
  id: string;
  name: string;
  type: ExerciseType;
  sets: number;
  restSeconds: number;
  cues: Cues;
  notes: string;

  // Used when type === 'weighted'
  targetReps: number | null;
  /** null means bodyweight / no weight */
  targetWeight: number | null;

  // Used when type === 'timed'
  targetDurationSeconds: number | null;
  /** Get-ready countdown before each timed set. 0 disables it. */
  getReadySeconds: number;

  /**
   * Done one side at a time (left, then right). Each set is logged per side.
   * Missing on exercises saved before this existed, which means false.
   */
  perSide?: boolean;
  /** Timed + perSide: countdown between the left and right hold. 0 goes straight on. Missing means 5. */
  switchSeconds?: number;

  /**
   * Different targets for each set (e.g. a pyramid: 20 lb x 10, 25 x 8, 30 x 6).
   * Missing or false: every set uses the targets above.
   */
  varySets?: boolean;
  /** With varySets: one entry per set, in order. A missing entry repeats the last one. */
  setTargets?: SetTarget[];
}

/** Targets for one set. Weighted sets use reps and weight (null = bodyweight); timed sets use seconds. */
export interface SetTarget {
  reps: number | null;
  weight: number | null;
  seconds: number | null;
}

export type Side = 'left' | 'right';

export interface Program {
  id: string;
  name: string;
  archived: boolean;
  /** Sort order on the programs list (lower first). */
  position: number;
  /** In order. Always at least one. */
  sections: ProgramSection[];
  createdAt: number;
  updatedAt: number;
}

// ---------------------------------------------------------------------------
// Sessions. Defined now so the database schema is stable; used from step 2 on.
// ---------------------------------------------------------------------------

export type SetStatus = 'pending' | 'done' | 'skipped';

/**
 * One planned set. Pending sets hold the prefilled values (targets now, "last
 * time" from step 3); confirming a set marks it done with whatever values it holds.
 */
export interface WeightedSet {
  kind: 'weighted';
  status: SetStatus;
  /** null means bodyweight */
  weight: number | null;
  reps: number;
  completedAt: number | null;
  /** The user changed this set's values during the session (not just the prefill). */
  touched?: boolean;
  /** Which side, for an exercise done one side at a time. */
  side?: Side;
}

export interface TimedSet {
  kind: 'timed';
  status: SetStatus;
  /** Planned hold for this set (editable before starting). */
  targetSeconds: number;
  /** Actual seconds held (can be less than target if stopped early). null until done. */
  durationSeconds: number | null;
  completedAt: number | null;
  /** The user changed this set's values during the session (not just the prefill). */
  touched?: boolean;
  /** Which side, for an exercise done one side at a time. */
  side?: Side;
}

export type LoggedSet = WeightedSet | TimedSet;

/** What was logged for an exercise (same id and type) in the most recent completed session. */
export interface LastPerformance {
  sessionId: string;
  /** When that session started. */
  date: number;
  /** The exercise as it was in that session, including its targets then. */
  exercise: Exercise;
  /** Only the sets that were done. */
  sets: LoggedSet[];
  /** Notes from that session (absent on records from before step 5). */
  painText?: string;
  painLevel?: number | null;
  feltGood?: string;
}

export interface SessionExercise {
  /** Snapshot of the exercise as it was when the session started. */
  exercise: Exercise;
  section: SectionKey;
  sets: LoggedSet[];
  /** "Last time" reference, captured when the session started. Absent on sessions from before step 3. */
  lastTime?: LastPerformance | null;
  skipped: boolean;
  painText: string;
  /** 0-10, null if not recorded */
  painLevel: number | null;
  feltGood: string;
}

/**
 * The one running timer, stored as timestamps (not ticks) so it stays correct
 * if the screen dims, the phone locks, or the app is closed and reopened.
 */
export type TimerState =
  | { kind: 'rest'; startedAt: number; durationSeconds: number }
  | {
      kind: 'getReady';
      startedAt: number;
      durationSeconds: number;
      exerciseIndex: number;
      setIndex: number;
      /** The countdown between the left and right side of a set. */
      switching?: boolean;
    }
  | { kind: 'hold'; startedAt: number; durationSeconds: number; exerciseIndex: number; setIndex: number };

export type SessionStatus = 'in_progress' | 'completed';

export interface Session {
  id: string;
  programId: string;
  /** Program name at the time of the session. */
  programName: string;
  status: SessionStatus;
  startedAt: number;
  finishedAt: number | null;
  /** Every exercise, section by section, in program order. */
  exercises: SessionExercise[];
  /** The program's sections when the session started. Absent on older sessions (Mobility, then Workout, one at a time). */
  sections?: SessionSection[];
  /** Index into `exercises` of the exercise on screen. */
  currentIndex: number;
  timer: TimerState | null;
  note: string;
  /** `historyKey`s of every exercise in this session, indexed for fast lookups. */
  historyKeys: string[];
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export type WeightUnit = 'lb' | 'kg';

export interface Settings {
  key: 'app';
  weeklyGoal: number;
  weightUnit: WeightUnit;
  /** 0 = Sunday, 1 = Monday */
  weekStartsOn: 0 | 1;
  /** When the last backup was exported or copied, for the reminder. */
  lastBackupAt: number | null;
  /** Spoken tips and countdowns during workouts. Missing (older data) means on. */
  voice?: boolean;
  /**
   * iPhone: 'mix' plays over music (music keeps going; the silent switch mutes the app).
   * 'loud' plays even on silent, but takes over from music. Missing means 'mix'.
   */
  soundMode?: SoundMode;
}

export type SoundMode = 'mix' | 'loud';

export const DEFAULT_SETTINGS: Settings = {
  key: 'app',
  weeklyGoal: 3,
  weightUnit: 'lb',
  weekStartsOn: 1,
  lastBackupAt: null,
  voice: true,
  soundMode: 'mix',
};
