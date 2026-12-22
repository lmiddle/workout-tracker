// Install and offline support (spec 1). Everything here is best effort: inside
// an embedded viewer, or a browser without these features, the app still works
// online and keeps its data.

import { useEffect, useState } from 'react';

/** Shown inside another page (such as an embedded viewer), which blocks downloads, install and offline. */
export const framed = (() => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
})();

export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || framed || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Not available here (e.g. not https). The app still works online.
    });
  });
}

/** Running from the home screen rather than a browser tab. */
export function isInstalled(): boolean {
  try {
    return window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
  } catch {
    return false;
  }
}

export type InstallKind = 'installed' | 'prompt' | 'ios' | 'manual' | 'embedded';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
    listeners.forEach((l) => l());
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    listeners.forEach((l) => l());
  });
}

function currentKind(): InstallKind {
  if (framed) return 'embedded';
  if (isInstalled()) return 'installed';
  if (deferred) return 'prompt';
  if (/iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'ios';
  return 'manual';
}

/** What kind of install help to show here, and a function to show the browser's install prompt where one exists. */
export function useInstall(): { kind: InstallKind; install: () => Promise<void> } {
  const [kind, setKind] = useState<InstallKind>(currentKind);
  useEffect(() => {
    const l = () => setKind(currentKind());
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return {
    kind,
    install: async () => {
      if (!deferred) return;
      await deferred.prompt();
      await deferred.userChoice.catch(() => null);
      deferred = null;
      setKind(currentKind());
    },
  };
}
