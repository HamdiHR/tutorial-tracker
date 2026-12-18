# Changelog

## 0.59.8 (2026-12-18)

### Other
- v2.0 phase B1: organizations, centers, roles, permissions, invitations and audit (database only, additive)

## 0.59.7 (2026-12-12)

### Fixes
- Fix hosted-library e2e: click the card's open link (cards now have action buttons)

## 0.59.6 (2026-12-12)

### Other
- Refresh on Today or Tutorials loads the full sidebar, same as navigating

## 0.59.5 (2026-12-12)

### Other
- Sidebar stays usable when the page is opened straight on Today or Tutorials

## 0.59.4 (2026-12-12)

### Other
- one global level and all plans together (5c)
- today e2e: wait for the redirect

## 0.59.3 (2026-12-10)

### Other
- Today page across all active tutorials (5b)

## 0.59.2 (2026-12-09)

### Other
- pause, archive, restore, duplicate, export and import a tutorial (5a)

## 0.59.1 (2026-12-08)

### Other
- Studio on phones: contained map, 44px targets, sticky details; phone e2e

## 0.59.0 (2026-12-07)

### Features
- update an existing tutorial (match by name keeps progress, diff, dry run, new immutable version, download as markdown, map marks)

## 0.58.0 (2026-12-06)

### Features
- Studio map in the import preview (lanes, boxes, arrows, details panel with rename, move, merge, delete)

## 0.57.0 (2026-12-06)

### Features
- demo mode with a simulated AI, example tutorial and messy notes, example zip download

## 0.56.1 (2026-12-06)

### Other
- Tutorials page and many-files import: drop files or a folder, one sprint per file, reorder, merge into one tutorial

## 0.56.0 (2026-12-05)

### Features
- Structure with AI in the import screen, resumable and verbatim (phase 4b/4c)
- AI import job core (phase 4b): windows, line-range blocks, lossless assemble, resume, rate-limit handling, coverage

## 0.55.1 (2026-12-05)

### Fixes
- AI test picks a current model when the default is retired (Gemini 2.5 flash refused for new users)

## 0.55.0 (2026-12-05)

### Features
- AI key vault, provider adapters (Gemini, OpenRouter, Anthropic) and Test my key (phase 4a)

## 0.54.1 (2026-12-05)

### Fixes
- Fix false 'Another device changed your data' when working solo

## 0.54.0 (2026-12-03)

### Features
- production backup and restore scripts and a rehearsal of the migration on a copy of real data

## 0.53.0 (2026-12-03)

### Features
- v1.0 phase 3c: import from a web address (allowlisted server fetch), sample and blank templates

## 0.52.0 (2026-12-03)

### Features
- v1.0 phase 3b-2: review editor in the import screen (rename, delete, reorder, merge, reading-only, edit step text with safe preview, undo)

## 0.51.0 (2026-12-02)

### Features
- v1.0 phase 3b: deterministic markdown importer, create-tutorial (tt_create_tutorial, POST /api/tutorials) and import screen

## 0.50.1 (2026-12-02)

### Fixes
- escape text after raw-HTML tags in markdown, block protocol-relative links, https-only images, plain-text fallback for symbol-flooded text; add hostile-markdown tests (unit and browser)

## 0.50.0 (2026-12-01)

### Features
- v1.0 phase 2c: per-tutorial offline (device copy, pack cache, engine built from the pack in the worker, outbox ops carry their tutorial)

### Fixes
- run test files one at a time; the two database test files cleared each other's rows on runners with more cores

## 0.49.0 (2026-12-01)

### Features
- v1.0 phase 2b: Library, tutorial switcher and per-tutorial client API (other tutorials work online)

## 0.48.0 (2026-12-01)

### Features
- v1.0 phase 2a server: /api/t/<tutorial>/..., library list, content built from stored packs

## 0.47.0 (2026-11-30)

### Features
- v1.0 phase 1 data model: tutorials, packs, per-tutorial progress, parity test

## 0.46.2 (2026-11-30)

### Fixes
- refused migration shows each URL's user and host (never passwords)
- guard test passes the database password (CI Postgres requires one)

## 0.46.1 (2026-11-30)

### Fixes
- environment guard names the variable that points at the production project

## 0.46.0 (2026-11-29)

### Features
- staging environment, migration safety guard, STAGING tag, environments guide

## 0.45.0 (2026-11-29)

### Features
- conflict copies for step body edits, tests for refused and expired-login uploads

## 0.44.0 (2026-11-29)

### Features
- export the timeline as PNG, SVG or PDF

## 0.43.0 (2026-11-29)

### Features
- keyboard shortcuts (j/k, /, ?), fix stray null text in the Sync card

## 0.42.0 (2026-11-29)

### Features
- per-task activity feed and restore from backup, Using offline guide

### Other
- v0.40 phase 5: ask the browser to keep the device data

## 0.41.0 (2026-11-29)

### Other
- v0.41 phase 5: offline files. Attach with no connection, upload in order later; viewed pictures stay visible offline
- v0.40 phase 5: ask the browser to keep the device data

## 0.40.2 (2026-11-28)

### Other
- v0.40 phase 5: two tabs. One tab owns the engine and the outbox (Web Locks); others use the server and take over

## 0.40.1 (2026-11-28)

### Other
- v0.40 phase 4: pull. Notice changes made on another device while the app is open, offer a Refresh
- v0.40 phase 4: Sync panel (waiting changes, Sync now, JSON export, reset device), status chip, sign-out warning

## 0.40.0 (2026-11-28)

### Other
- Version management: release script, build id in the app, CI version check
- v0.40 phase 4: Sync panel (waiting changes, Sync now, JSON export, reset device), status chip, sign-out warning
- v0.40 phase 4: conflicts. Newest note wins, the other is kept as a Conflict copy; checkbox/status newest wins
- v0.40 phase 4: offline changes are dated when made; clock correction from the server time
- v0.40 phase 4 (client): save offline, upload later (outbox, rebase, operation ids)
- v0.40 phase 4 (database): tt_ops, tt_apply_v2 (idempotent saves), updated_at, SQL tests

