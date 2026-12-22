import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';

/**
 * Writes sw.js, the service worker that makes the app work offline. It lists
 * every file of this build, so a new build means a new cache; the old one is
 * deleted once the new version takes over.
 */
function serviceWorker(): Plugin {
  return {
    name: 'workout-sw',
    apply: 'build',
    generateBundle(_options, bundle) {
      const publicFiles = readdirSync('public').filter((f: string) => !f.startsWith('.'));
      const files = ['./', ...Object.keys(bundle), ...publicFiles].filter((f) => f !== 'sw.js');
      const version = createHash('sha256').update(files.join('\n')).digest('hex').slice(0, 12);
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: `// Generated at build time. Offline support for Workout Tracker.
const CACHE = 'workout-tracker-${version}';
const FILES = ${JSON.stringify(files)};

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('workout-tracker-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    // The page: try the network for the newest version, fall back to the cached copy offline.
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('./', copy));
          return res;
        })
        .catch(() => caches.match('./', { ignoreSearch: true, ignoreVary: true })),
    );
    return;
  }
  // Everything else is versioned by the build: cache first.
  event.respondWith(caches.match(req, { ignoreSearch: true, ignoreVary: true }).then((hit) => hit || fetch(req)));
});
`,
      });
    },
  };
}

export default defineConfig({
  // Relative asset paths, so the built app works from any folder or host.
  base: './',
  plugins: [react(), serviceWorker()],
  test: { environment: 'node' },
} as any);
