# Workout Tracker PWA

Mobile-first, local-only workout program builder and logger. See the requirements spec for the full feature list.

## Run

```bash
npm install
npm run dev      # dev server, also reachable from your phone on the same Wi-Fi
npm test         # unit tests (model + IndexedDB layer)
npm run build    # production build in dist/
```

## Structure

- `src/db/types.ts`: data model (Program, Exercise, Session, Settings)
- `src/db/model.ts`: pure helpers (create, duplicate, reorder, validate)
- `src/db/db.ts`: IndexedDB storage via `idb`
- `src/screens/`: Programs list, Program editor, Exercise editor, Workout, Settings
- `src/workout/session.ts`: workout-mode logic (sets, skips, timestamp-based timers)
- `src/workout/wakeLock.ts`, `alerts.ts`: keep screen on; beep/vibrate at timer end
- `src/history/`: calendar, weekly counts, streak and formatting helpers
- `src/reports/`: weekly/monthly report math and the SVG charts
- `src/backup/`: JSON backup and restore, CSV history export
- `src/pwa.ts`, `public/`, the `workout-sw` plugin in `vite.config.ts`: install and offline support
- `src/router.ts`: tiny hash router (works offline / from the home screen)

## Progress (spec §13 build order)

- [x] 1. Data model, program builder, two-section structure
- [x] 2. Workout mode (weighted + timed, timers, Wake Lock)
- [x] 3. Prefill from last session
- [x] 4. Session saving, calendar, home summary
- [x] 5. Notes and pain tracking
- [x] 6. Weekly and monthly reports
- [x] 7. Export/import, PWA install polish
- [ ] 8. v2 items

Added beyond the spec:

- **Each side** exercises: sets logged left then right, rest after both sides, a switch-sides countdown for holds.
- **Custom sections**: a program has any number of named sections (new programs start with Mobility and
  Workout). Each section runs as a **circuit** (set 1 of every exercise, then set 2 of each, and so on;
  exercises with fewer sets drop out) or **one at a time**. Programs saved before this change are
  converted when the app opens (database version 2), and older backups still restore.

## Installing on a phone

The live app is at https://lmiddle.github.io/workout-tracker/ . Every push to `main`
runs `.github/workflows/pages.yml`, which tests, builds and publishes it.

`npm run build` writes the finished app to `dist/`. To install it, put the contents of
`dist/` on any static web host that serves over https (for example GitHub Pages or
Netlify), open that address on the phone, and use "Add to Home Screen". The app then
works offline. Inside an embedded viewer the app still runs, but it can't install,
work offline or download files; use "Copy backup text" there instead.
