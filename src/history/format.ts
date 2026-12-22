import type { LoggedSet } from '../db/types';
import { formatSeconds } from '../db/model';

/** "135 lb × 8", "BW × 12", or for a hold "0:25 of 0:30" (just "0:30" when fully held). */
export function formatDoneSet(s: LoggedSet, unit: string): string {
  if (s.kind === 'weighted') return `${s.weight === null ? 'BW' : `${s.weight} ${unit}`} × ${s.reps}`;
  const held = s.durationSeconds ?? 0;
  return held < s.targetSeconds ? `${formatSeconds(held)} of ${formatSeconds(s.targetSeconds)}` : formatSeconds(held);
}

export function shortDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function longDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}

export function timeOfDay(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
