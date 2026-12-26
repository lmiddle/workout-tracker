// Sound + vibration alerts for timers. iPhone has no vibration API, and only
// plays Web Audio after a user tap, so call `unlockAudio()` from a tap handler
// (e.g. Start workout / Start set) before relying on beeps.

import type { SoundMode } from '../db/types';
import { unlockSpeech } from './voice';

let ctx: AudioContext | null = null;
let soundMode: SoundMode = 'mix';

interface AudioSessionLike {
  type: string;
}
const audioSession = (): AudioSessionLike | undefined =>
  typeof navigator === 'undefined' ? undefined : (navigator as unknown as { audioSession?: AudioSessionLike }).audioSession;

/** Whether the phone lets the app choose between mixing with music and playing on silent (iPhone, iOS 17+). */
export const soundModeSupported = (): boolean => !!audioSession();

/**
 * 'mix': "ambient" sound that plays over music without stopping it (muted by the silent switch).
 * 'loud': "playback" sound that plays even on silent, but takes over from music.
 */
export function setSoundMode(mode: SoundMode): void {
  soundMode = mode;
  applyAudioSession();
}

function applyAudioSession(): void {
  const s = audioSession();
  if (!s) return;
  try {
    s.type = soundMode === 'mix' ? 'ambient' : 'playback';
  } catch {
    // ignore
  }
}

export function unlockAudio(): void {
  applyAudioSession();
  unlockSpeech();
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx ??= new AC();
    if (ctx.state === 'suspended') void ctx.resume();
    // A silent blip fully unlocks audio on iOS.
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.value = 0;
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.01);
  } catch {
    // ignore
  }
}

function beep(times: number, freq: number, lengthSec = 0.18, gapSec = 0.12): void {
  if (!ctx) return;
  const start = ctx.currentTime + 0.02;
  for (let i = 0; i < times; i++) {
    const t = start + i * (lengthSec + gapSec);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = freq;
    osc.type = 'square';
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.35, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + lengthSec);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + lengthSec + 0.02);
  }
}

function vibrate(pattern: number[]): void {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // ignore
  }
}

/** Hold reached zero: the loudest alert. */
export function alertHoldDone(): void {
  beep(3, 880);
  vibrate([300, 120, 300, 120, 300]);
}

/** Get-ready finished, hold begins. */
export function alertGo(): void {
  beep(1, 660, 0.25);
  vibrate([200]);
}

/** Rest is over. */
export function alertRestDone(): void {
  beep(2, 740);
  vibrate([250, 120, 250]);
}
