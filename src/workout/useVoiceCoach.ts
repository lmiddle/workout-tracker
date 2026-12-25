import { useEffect, useRef } from 'react';
import type { Session } from '../db/types';
import { browserSpeech, speechSupported, VoiceCoach } from './voice';

/** Run the voice coach for an in-progress session while `enabled`. */
export function useVoiceCoach(session: Session | null | undefined, enabled: boolean): void {
  const latest = useRef(session);
  latest.current = session;
  const id = session?.id;
  const active = session?.status === 'in_progress';

  useEffect(() => {
    if (!enabled || !active || !id || !speechSupported()) return;
    let store: Storage | undefined;
    try {
      store = window.localStorage;
    } catch {
      store = undefined;
    }
    const coach = new VoiceCoach(browserSpeech, id, store);
    const tick = () => {
      if (latest.current) coach.update(latest.current, Date.now());
    };
    const timer = window.setInterval(tick, 150);
    return () => {
      window.clearInterval(timer);
      coach.stop();
    };
  }, [enabled, active, id]);
}
