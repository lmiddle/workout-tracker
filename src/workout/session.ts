// Workout-mode logic (spec 5). Pure functions: each takes a Session and returns
// a new one, so the screen can save after every change and tests stay simple.

import type { Exercise, LastPerformance, LoggedSet, Program, SectionKey, Session, SessionExercise, Side, TimerState } from '../db/types';
import { historyKey, isPerSide, newId, sectionName, switchSecondsOf, targetFor, variesBySet } from '../db/model';

// ---------------------------------------------------------------------------
// Creating a session
// ---------------------------------------------------------------------------

/** The planned (pending) set for an exercise, prefilled from its targets. */
export function plannedSet(e: Exercise, i = 0): LoggedSet {
  const t = targetFor(e, i);
  return e.type === 'weighted'
    ? { kind: 'weighted', status: 'pending', weight: t.weight, reps: t.reps ?? 0, completedAt: null }
    : {
        kind: 'timed',
        status: 'pending',
        targetSeconds: t.seconds ?? 0,
        durationSeconds: null,
        completedAt: null,
      };
}

/** Did the targets for this exercise's type change in the program since `then`? */
function targetsChanged(now: Exercise, then: Exercise): boolean {
  if (variesBySet(now) !== variesBySet(then)) return true;
  const n = variesBySet(now) ? Math.min(now.sets, then.sets) : 1;
  for (let i = 0; i < n; i++) {
    const a = targetFor(now, i);
    const b = targetFor(then, i);
    const differs = now.type === 'weighted' ? a.weight !== b.weight || a.reps !== b.reps : a.seconds !== b.seconds;
    if (differs) return true;
  }
  return false;
}

/**
 * Planned sets for an exercise (spec 6). Each set copies the same-numbered set
 * from last time; extra sets copy last time's final set. Falls back to the
 * program's targets when there's no history, or when the targets were changed
 * in the program since then (a deliberate edit should win).
 */
export function prefillSets(e: Exercise, last: LastPerformance | null): LoggedSet[] {
  const usable = last && last.exercise.type === e.type && last.sets.length > 0 && !targetsChanged(e, last.exercise);
  // An each-side exercise plans every set twice: left, then right.
  const sides: (Side | undefined)[] = isPerSide(e) ? ['left', 'right'] : [undefined];
  const out: LoggedSet[] = [];
  for (let i = 0; i < e.sets; i++) {
    for (const side of sides) {
      let set: LoggedSet;
      if (!usable) set = plannedSet(e, i);
      else {
        const from = lastSetFor(last.sets, i, side)!;
        set =
          from.kind === 'weighted'
            ? { kind: 'weighted', status: 'pending', weight: from.weight, reps: from.reps, completedAt: null }
            : // Timed: repeat the hold you planned last time; what you actually held shows as reference.
              { kind: 'timed', status: 'pending', targetSeconds: from.targetSeconds, durationSeconds: null, completedAt: null };
      }
      out.push(side ? { ...set, side } : set);
    }
  }
  return out;
}

/**
 * The set from last time that matches set number `i` (0-based) on `side`:
 * left follows last time's left, right follows right. If last time wasn't done
 * per side (or this time isn't), the sides fall back to the plain sets, so
 * switching "Each side" on or off keeps a useful prefill. Past the end, the last one.
 */
export function lastSetFor(sets: LoggedSet[], i: number, side?: Side): LoggedSet | null {
  if (!sets.length) return null;
  const hasSides = sets.some((s) => s.side);
  let pool = sets;
  if (side && hasSides) pool = sets.filter((s) => s.side === side);
  else if (!side && hasSides) pool = sets.filter((s) => s.side !== 'right');
  if (!pool.length) pool = sets;
  return pool[Math.min(i, pool.length - 1)];
}

/** "Set 2 · Right" pieces: the set's number counted on its own side, and the side. */
export function setPosition(sets: LoggedSet[], i: number): { number: number; side?: Side } {
  const side = sets[i]?.side;
  return { number: sets.slice(0, i + 1).filter((s) => s.side === side).length, side };
}

export function setLabel(sets: LoggedSet[], i: number): string {
  const { number, side } = setPosition(sets, i);
  return side ? `Set ${number} · ${side === 'left' ? 'Left' : 'Right'}` : `Set ${number}`;
}

/** Just finished the left side of a set whose right side is still to do: no rest in between. */
function rightSideNext(x: SessionExercise, setIndex: number): boolean {
  const s = x.sets[setIndex];
  const n = x.sets[setIndex + 1];
  return !x.skipped && s?.side === 'left' && n?.side === 'right' && n.status === 'pending';
}

/** `history` maps historyKey -> last performance (missing = never done). */
export function startSession(
  program: Program,
  now = Date.now(),
  history: ReadonlyMap<string, LastPerformance> = new Map(),
): Session {
  const exercises: SessionExercise[] = program.sections.flatMap(({ id: section, exercises: list }) =>
    list.map((e) => {
      const last = history.get(historyKey(e.id, e.type)) ?? null;
      return {
      exercise: structuredClone(e),
      section,
      sets: prefillSets(e, last),
      lastTime: last,
      skipped: false,
      painText: '',
      painLevel: null,
      feltGood: '',
      };
    }),
  );
  return {
    id: newId(),
    programId: program.id,
    programName: program.name,
    status: 'in_progress',
    startedAt: now,
    finishedAt: null,
    exercises,
    sections: program.sections.map(({ id, name, circuit }) => ({ id, name, circuit })),
    currentIndex: 0,
    timer: null,
    note: '',
    historyKeys: [...new Set(exercises.map((x) => historyKey(x.exercise.id, x.exercise.type)))],
  };
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export interface SectionProgress {
  section: SectionKey;
  name: string;
  /** This exercise's place in its section, e.g. 2 for "2 of 3". */
  position: number;
  total: number;
  circuit: boolean;
  /** Circuit only: the round this exercise is on, and how many rounds the section has. */
  round: number;
  rounds: number;
}

/** e.g. "Upper body 2 of 3 · Round 2 of 3". */
export function sectionProgress(session: Session, index: number): SectionProgress {
  const section = session.exercises[index].section;
  const inSection = session.exercises.filter((x) => x.section === section);
  const position = session.exercises.slice(0, index + 1).filter((x) => x.section === section).length;
  const rounds = Math.max(0, ...inSection.map((x) => (x.skipped ? 0 : setCount(x))));
  const next = nextSetNumber(session.exercises[index]);
  return {
    section,
    name: sectionName(session, section),
    position,
    total: inSection.length,
    circuit: isCircuit(session, section),
    round: Math.min(rounds, next === Infinity ? setCount(session.exercises[index]) : next),
    rounds,
  };
}

/** Is this section run as a circuit? Sessions from before sections had settings: no. */
export function isCircuit(session: Pick<Session, 'sections'>, section: SectionKey): boolean {
  return session.sections?.find((s) => s.id === section)?.circuit === true;
}

/** Number of sets, counting a left+right pair once. */
function setCount(x: SessionExercise): number {
  return x.sets.length ? setPosition(x.sets, x.sets.length - 1).number : 0;
}

/** The set number (a left+right pair counts once) of the first pending set; Infinity when none is left. */
function nextSetNumber(x: SessionExercise): number {
  const i = currentSetIndex(x);
  return i === -1 ? Infinity : setPosition(x.sets, i).number;
}

/**
 * Where to go after a set of exercise `from` is logged or skipped.
 *
 * Circuit sections go round by round: set 1 of every exercise in order, then
 * set 2 of each, and so on. An exercise with fewer sets drops out once it's
 * done, so a third set only visits the exercises that have one. When the
 * whole section is done, go on to the next section's first exercise that has
 * something left. One-at-a-time sections stay put (you tap Next yourself).
 */
export function nextAfterSet(session: Session, from: number): number {
  const x = session.exercises[from];
  if (!x || !isCircuit(session, x.section)) return from;
  const n = session.exercises.length;
  const inSection = session.exercises.map((e, i) => ({ e, i })).filter(({ e }) => e.section === x.section);
  // The lowest round still open, starting from the exercise after this one and wrapping round.
  const order = (i: number) => (i - from - 1 + n) % n;
  let best: { i: number; round: number } | null = null;
  for (const { e, i } of inSection) {
    const round = nextSetNumber(e);
    if (round === Infinity) continue;
    if (!best || round < best.round || (round === best.round && order(i) < order(best.i))) best = { i, round };
  }
  if (best) return best.i;
  // Section finished: on to the next section, skipping anything already done there.
  const later = session.exercises.findIndex((e, i) => i > from && e.section !== x.section && !isExerciseResolved(e));
  return later === -1 ? from : later;
}

function advance(session: Session, from: number): Session {
  return { ...session, currentIndex: nextAfterSet(session, from) };
}

/** Index of the first pending set, or -1 if every set is done or skipped. */
export function currentSetIndex(x: SessionExercise): number {
  return x.skipped ? -1 : x.sets.findIndex((s) => s.status === 'pending');
}

export function isExerciseResolved(x: SessionExercise): boolean {
  return x.skipped || x.sets.every((s) => s.status !== 'pending');
}

/** Seconds left on a timer (can be negative once expired). */
export function timerRemaining(timer: TimerState, now: number): number {
  // Never more than the full duration, even if `now` is a moment stale.
  return Math.min(timer.durationSeconds, timer.durationSeconds - (now - timer.startedAt) / 1000);
}

/** Is a timed set currently counting (get-ready or hold)? Other actions are locked while it runs. */
export function isHolding(session: Session): boolean {
  return session.timer?.kind === 'getReady' || session.timer?.kind === 'hold';
}

// ---------------------------------------------------------------------------
// Changing sets and exercises
// ---------------------------------------------------------------------------

function mapExercise(session: Session, index: number, fn: (x: SessionExercise) => SessionExercise): Session {
  return { ...session, exercises: session.exercises.map((x, i) => (i === index ? fn(x) : x)) };
}

function mapSet(session: Session, exIndex: number, setIndex: number, fn: (s: LoggedSet) => LoggedSet): Session {
  return mapExercise(session, exIndex, (x) => ({ ...x, sets: x.sets.map((s, i) => (i === setIndex ? fn(s) : s)) }));
}

function startRest(session: Session, exIndex: number, at: number): Session {
  const rest = session.exercises[exIndex].exercise.restSeconds;
  // No rest once there's nothing left to do.
  const nothingLeft = session.exercises.every(isExerciseResolved);
  if (rest <= 0 || nothingLeft) return { ...session, timer: null };
  return { ...session, timer: { kind: 'rest', startedAt: at, durationSeconds: rest } };
}

/** Change the values of a set (before or after confirming it). */
export function updateSet(session: Session, exIndex: number, setIndex: number, patch: Partial<LoggedSet>): Session {
  return mapSet(session, exIndex, setIndex, (s) => ({ ...s, ...patch, touched: true }) as LoggedSet);
}

/**
 * After a set you changed is confirmed, later sets you haven't touched take the
 * same values: bump the weight on set 1 and sets 2 and 3 follow.
 */
function carryForward(session: Session, exIndex: number, setIndex: number): Session {
  const done = session.exercises[exIndex].sets[setIndex];
  // Planned set by set (a pyramid): each set keeps its own numbers.
  if (!done.touched || variesBySet(session.exercises[exIndex].exercise)) return session;
  return mapExercise(session, exIndex, (x) => ({
    ...x,
    sets: x.sets.map((s, i) => {
      // Each side carries to its own later sets: a lighter left doesn't change the right.
      if (i <= setIndex || s.status !== 'pending' || s.touched || s.kind !== done.kind || s.side !== done.side) return s;
      return done.kind === 'weighted' && s.kind === 'weighted'
        ? { ...s, weight: done.weight, reps: done.reps }
        : done.kind === 'timed' && s.kind === 'timed'
          ? { ...s, targetSeconds: done.targetSeconds }
          : s;
    }),
  }));
}

/** Confirm a weighted set as-is and start the rest timer. */
export function completeWeightedSet(session: Session, exIndex: number, setIndex: number, now = Date.now()): Session {
  const next = carryForward(
    mapSet(session, exIndex, setIndex, (s) => ({ ...s, status: 'done', completedAt: now })),
    exIndex,
    setIndex,
  );
  // Left side done: go straight to the right side; rest comes after both.
  if (rightSideNext(next.exercises[exIndex], setIndex)) return { ...next, timer: null };
  return advance(startRest(next, exIndex, now), exIndex);
}

/** Put a done or skipped set back to pending. */
export function reopenSet(session: Session, exIndex: number, setIndex: number): Session {
  return mapSet(session, exIndex, setIndex, (s) =>
    s.kind === 'timed'
      ? { ...s, status: 'pending', completedAt: null, durationSeconds: null }
      : { ...s, status: 'pending', completedAt: null },
  );
}

/** Add an extra set, copying the values of the last set. */
export function addSet(session: Session, exIndex: number): Session {
  return mapExercise(session, exIndex, (x) => {
    const copy = (base: LoggedSet): LoggedSet =>
      base.kind === 'timed'
        ? { ...base, status: 'pending', durationSeconds: null, completedAt: null }
        : { ...base, status: 'pending', completedAt: null };
    if (isPerSide(x.exercise)) {
      // One more set means one more of each side, copying that side's last values.
      const lastOf = (side: Side): LoggedSet => ({
        ...([...x.sets].reverse().find((s) => s.side === side) ?? x.sets[x.sets.length - 1] ?? plannedSet(x.exercise)),
        side,
      });
      return { ...x, skipped: false, sets: [...x.sets, copy(lastOf('left')), copy(lastOf('right'))] };
    }
    const last = x.sets[x.sets.length - 1];
    return { ...x, skipped: false, sets: [...x.sets, copy(last ?? plannedSet(x.exercise))] };
  });
}

export function skipSet(session: Session, exIndex: number, setIndex: number): Session {
  const next = mapSet(session, exIndex, setIndex, (s) => ({ ...s, status: 'skipped' }));
  return rightSideNext(next.exercises[exIndex], setIndex) ? next : advance(next, exIndex);
}

/** Skip (or un-skip) a whole exercise. Skipping moves on: in a circuit to the next set due, otherwise to the next exercise. */
export function setExerciseSkipped(session: Session, exIndex: number, skipped: boolean): Session {
  const next = mapExercise(session, exIndex, (x) => ({ ...x, skipped }));
  if (!skipped) return next;
  const x = next.exercises[exIndex];
  if (isCircuit(next, x.section)) return advance(next, exIndex);
  return goToExercise(next, exIndex + 1);
}

export function goToExercise(session: Session, index: number): Session {
  const clamped = Math.max(0, Math.min(session.exercises.length - 1, index));
  return { ...session, currentIndex: clamped };
}

// ---------------------------------------------------------------------------
// Timers
// ---------------------------------------------------------------------------

/** Start a timed set: the get-ready countdown first if the exercise has one. */
export function startTimedSet(session: Session, exIndex: number, setIndex: number, now = Date.now()): Session {
  const set = session.exercises[exIndex].sets[setIndex];
  if (set.kind !== 'timed') return session;
  const getReady = session.exercises[exIndex].exercise.getReadySeconds;
  const timer: TimerState =
    getReady > 0
      ? { kind: 'getReady', startedAt: now, durationSeconds: getReady, exerciseIndex: exIndex, setIndex }
      : { kind: 'hold', startedAt: now, durationSeconds: set.targetSeconds, exerciseIndex: exIndex, setIndex };
  return { ...session, timer };
}

function finishHold(session: Session, heldSeconds: number, at: number): Session {
  const t = session.timer;
  if (!t || t.kind !== 'hold') return session;
  const next = mapSet(session, t.exerciseIndex, t.setIndex, (s) => ({
    ...s,
    status: 'done',
    durationSeconds: Math.max(0, Math.round(heldSeconds)),
    completedAt: at,
  }));
  const carried = carryForward(next, t.exerciseIndex, t.setIndex);
  const x = carried.exercises[t.exerciseIndex];
  if (rightSideNext(x, t.setIndex)) {
    // Left hold done: count down "Switch sides", then hold the right side. Rest comes after both.
    const right = t.setIndex + 1;
    const set = x.sets[right];
    const switchFor = switchSecondsOf(x.exercise);
    const timer: TimerState =
      switchFor > 0
        ? { kind: 'getReady', startedAt: at, durationSeconds: switchFor, exerciseIndex: t.exerciseIndex, setIndex: right, switching: true }
        : { kind: 'hold', startedAt: at, durationSeconds: set.kind === 'timed' ? set.targetSeconds : 0, exerciseIndex: t.exerciseIndex, setIndex: right };
    return { ...carried, timer };
  }
  return advance(startRest(carried, t.exerciseIndex, at), t.exerciseIndex);
}

/** Stop a hold early and record the time actually held. During get-ready, cancels instead. */
export function stopTimedSet(session: Session, now = Date.now()): Session {
  const t = session.timer;
  if (!t) return session;
  if (t.kind === 'getReady') return { ...session, timer: null };
  if (t.kind !== 'hold') return session;
  const held = Math.min(t.durationSeconds, (now - t.startedAt) / 1000);
  return finishHold(session, held, now);
}

/** Abandon a get-ready or hold without logging anything. */
export function cancelTimer(session: Session): Session {
  return { ...session, timer: null };
}

export function skipRest(session: Session): Session {
  return session.timer?.kind === 'rest' ? { ...session, timer: null } : session;
}

export function extendRest(session: Session, seconds: number): Session {
  const t = session.timer;
  if (t?.kind !== 'rest') return session;
  return { ...session, timer: { ...t, durationSeconds: t.durationSeconds + seconds } };
}

export type TimerEvent = 'holdStarted' | 'holdFinished' | 'restFinished';

/**
 * Move any expired timers forward, using their own end timestamps (not `now`),
 * so a phone that slept through the end still logs exactly the right times.
 */
export function advanceTimers(session: Session, now = Date.now()): { session: Session; events: TimerEvent[] } {
  const events: TimerEvent[] = [];
  let s = session;
  // Loop: one call may need several steps, e.g. get-ready -> hold -> rest -> done.
  for (let guard = 0; guard < 10 && s.timer; guard++) {
    const t: TimerState = s.timer;
    const endsAt = t.startedAt + t.durationSeconds * 1000;
    if (now < endsAt) break;
    if (t.kind === 'getReady') {
      const set = s.exercises[t.exerciseIndex].sets[t.setIndex];
      const target = set.kind === 'timed' ? set.targetSeconds : 0;
      s = {
        ...s,
        timer: { kind: 'hold', startedAt: endsAt, durationSeconds: target, exerciseIndex: t.exerciseIndex, setIndex: t.setIndex },
      };
      events.push('holdStarted');
    } else if (t.kind === 'hold') {
      s = finishHold(s, t.durationSeconds, endsAt);
      events.push('holdFinished');
      // No switch countdown: the right side's hold starts at once.
      if (s.timer?.kind === 'hold') events.push('holdStarted');
    } else {
      s = { ...s, timer: null };
      events.push('restFinished');
    }
  }
  return { session: s, events };
}

// ---------------------------------------------------------------------------
// Finishing
// ---------------------------------------------------------------------------

/** Mark the session completed. Sets never confirmed become skipped. */
export function finishSession(session: Session, now = Date.now()): Session {
  return {
    ...session,
    status: 'completed',
    finishedAt: now,
    timer: null,
    exercises: session.exercises.map((x) => ({
      ...x,
      sets: x.sets.map((s) => (s.status === 'pending' ? { ...s, status: 'skipped' } : s)),
    })),
  };
}

export function sessionStats(session: Session): { doneSets: number; totalSets: number; exercisesDone: number } {
  let doneSets = 0;
  let totalSets = 0;
  let exercisesDone = 0;
  for (const x of session.exercises) {
    const done = x.sets.filter((s) => s.status === 'done').length;
    doneSets += done;
    totalSets += x.skipped ? 0 : x.sets.length;
    if (done > 0) exercisesDone++;
  }
  return { doneSets, totalSets, exercisesDone };
}

// ---------------------------------------------------------------------------
// Notes (spec 7)
// ---------------------------------------------------------------------------

export type ExerciseNotes = Pick<SessionExercise, 'painText' | 'painLevel' | 'feltGood'>;

export function setExerciseNotes(session: Session, exIndex: number, patch: Partial<ExerciseNotes>): Session {
  return mapExercise(session, exIndex, (x) => ({ ...x, ...patch }));
}

export function setSessionNote(session: Session, note: string): Session {
  return { ...session, note };
}

/** True when the exercise has any pain or felt-good note. */
export function hasNotes(n: Partial<ExerciseNotes>): boolean {
  return Boolean(n.painText?.trim() || n.feltGood?.trim() || (n.painLevel !== null && n.painLevel !== undefined));
}
