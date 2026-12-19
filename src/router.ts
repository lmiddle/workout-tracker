// Minimal hash router. Hash routes work offline and from the home screen
// without any server rewrite rules.
import { useEffect, useState } from 'react';

export type Route =
  | { name: 'programs' }
  | { name: 'program'; programId: string }
  | { name: 'exercise'; programId: string; exerciseId: string } // exerciseId may be 'new'
  | { name: 'workout'; sessionId: string }
  | { name: 'settings' };

export function parseHash(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] === 'program' && parts[1]) {
    if (parts[2] === 'exercise' && parts[3]) {
      return { name: 'exercise', programId: parts[1], exerciseId: parts[3] };
    }
    return { name: 'program', programId: parts[1] };
  }
  if (parts[0] === 'workout' && parts[1]) return { name: 'workout', sessionId: parts[1] };
  if (parts[0] === 'settings') return { name: 'settings' };
  return { name: 'programs' };
}

/** Query params after `?` in the hash, e.g. #/program/x/exercise/new?section=mobility */
export function hashQuery(): URLSearchParams {
  const q = window.location.hash.split('?')[1];
  return new URLSearchParams(q ?? '');
}

export function navigate(path: string, { replace = false } = {}): void {
  const hash = `#${path}`;
  if (replace) window.location.replace(hash);
  else window.location.hash = hash;
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(window.location.hash));
  useEffect(() => {
    const onChange = () => {
      setRoute(parseHash(window.location.hash));
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}
