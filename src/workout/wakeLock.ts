// Keep the screen on during a workout (spec 5). The browser drops the lock
// whenever the page is hidden, so re-acquire it when the app comes back.
import { useEffect, useState } from 'react';

type Sentinel = { release(): Promise<void>; addEventListener(t: 'release', cb: () => void): void };

/** 'blocked': the browser has the feature but refused it (e.g. inside an embedded viewer). */
export type WakeLockStatus = 'unsupported' | 'blocked' | 'active' | 'inactive';

export function useWakeLock(enabled: boolean): WakeLockStatus {
  const supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator;
  const [status, setStatus] = useState<WakeLockStatus>(supported ? 'inactive' : 'unsupported');

  useEffect(() => {
    if (!enabled || !supported) return;
    let sentinel: Sentinel | null = null;
    let cancelled = false;

    async function acquire() {
      if (cancelled || document.visibilityState !== 'visible' || sentinel) return;
      try {
        const s = (await (navigator as unknown as { wakeLock: { request(t: 'screen'): Promise<Sentinel> } }).wakeLock.request(
          'screen',
        )) as Sentinel;
        if (cancelled) {
          void s.release();
          return;
        }
        sentinel = s;
        setStatus('active');
        s.addEventListener('release', () => {
          sentinel = null;
          if (!cancelled) setStatus('inactive');
        });
      } catch (e) {
        // NotAllowedError: refused by the page's host (permissions policy) or low battery mode.
        // Either way, try again on the next visibility change.
        setStatus((e as DOMException)?.name === 'NotAllowedError' ? 'blocked' : 'inactive');
      }
    }

    const onVisible = () => void acquire();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    void acquire();

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      void sentinel?.release();
      sentinel = null;
    };
  }, [enabled, supported]);

  return status;
}
