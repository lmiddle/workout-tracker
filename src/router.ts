// Minimal router. The current route lives in memory, and is mirrored to the
// URL hash where the host allows it (back button and reload in a normal browser
// or installed app). Inside embedded viewers that block hash changes, the
// in-memory route alone keeps navigation working.
import { useEffect, useState } from 'react';

export type Route =
  | { name: 'programs' }
  | { name: 'program'; programId: string }
  | { name: 'exercise'; programId: string; exerciseId: string } // exerciseId may be 'new'
  | { name: 'workout'; sessionId: string }
  | { name: 'calendar' }
  | { name: 'reports' }
  | { name: 'session'; sessionId: string }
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
  if (parts[0] === 'calendar') return { name: 'calendar' };
  if (parts[0] === 'reports') return { name: 'reports' };
  if (parts[0] === 'session' && parts[1]) return { name: 'session', sessionId: parts[1] };
  if (parts[0] === 'settings') return { name: 'settings' };
  return { name: 'programs' };
}

function readHash(): string {
  try {
    return window.location.hash.startsWith('#/') ? window.location.hash.slice(1) : '/';
  } catch {
    return '/';
  }
}

/** Current path, e.g. "/program/abc/exercise/new?section=mobility". */
let currentPath = readHash();
const listeners = new Set<() => void>();

function setPath(path: string) {
  if (path === currentPath) return;
  currentPath = path;
  listeners.forEach((l) => l());
}

/** Query params of the current path, e.g. ?section=mobility */
export function hashQuery(): URLSearchParams {
  return new URLSearchParams(currentPath.split('?')[1] ?? '');
}

export function navigate(path: string, { replace = false } = {}): void {
  setPath(path);
  try {
    const hash = `#${path}`;
    if (replace) window.history.replaceState(null, '', hash);
    else if (window.location.hash !== hash) window.history.pushState(null, '', hash);
  } catch {
    // The host doesn't allow changing the URL; the in-memory route still works.
  }
}

if (typeof window !== 'undefined') {
  // Back/forward buttons and typed URLs.
  const sync = () => {
    const fromUrl = readHash();
    if (window.location.hash.startsWith('#/') || fromUrl === '/') setPath(fromUrl);
  };
  window.addEventListener('popstate', sync);
  window.addEventListener('hashchange', sync);

  // In-app links (<a href="#/...">) go through navigate(), not the browser.
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.('a[href^="#/"]');
    if (!a) return;
    e.preventDefault();
    navigate(a.getAttribute('href')!.slice(1));
  });
}

export function useRoute(): Route {
  const [path, setLocal] = useState(currentPath);
  useEffect(() => {
    const onChange = () => {
      setLocal(currentPath);
      window.scrollTo(0, 0);
    };
    listeners.add(onChange);
    onChange();
    return () => {
      listeners.delete(onChange);
    };
  }, []);
  return parseHash(`#${path}`);
}
