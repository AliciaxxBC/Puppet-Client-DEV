# Current state

Concise verified snapshot. Source, `package.json` and `dist/manifest.json` win over this file. Update it after every substantial task; keep it short.

Last verified: 2026-12-29 (Task 65 Tarot Cards refinement integrated; build, focused tests and full suite verified).

## Repository and versions

| Item | Verified value | Source |
|---|---|---|
| Repository | `AliciaxxBC/Puppet-Client-DEV` (DEV only; Stable repo untouched) | Git remote `origin` |
| Application / userscript version | `0.40.0` | `package.json`, `dist/manifest.json` |
| DEV loader version | `0.23.0` | `Puppet-Client-DEV.user.js` |
| Stable loader in repo | `0.18.0`, untouched | `Puppet-Client.user.js` |
| Manifest format / minimum loader | `2` / `0.22.0` | `dist/manifest.json`, `scripts/build-config.js` |
| Runtime contract / protocol | `1` / `PUPPET/1` message version `1` | `dist/manifest.json`, `Core/Transport.js` |
| Storage schema | `3` | `Core/Storage.js` |
| Mod SDK identity | `PuppetClient` `1.31.0`; vendored SDK `1.2.0` | `Core/Mod-SDK.js`, `Core/Vendor-Mod-SDK.js` |
| Bundles | 22 bundles: bootstrap, runtime-1, runtime-2 required; branding + 18 `control-*` optional | `scripts/build-config.js`, `dist/manifest.json` |
| Bundle bytes | Startup 1,060,119 bytes; all bundles 1,592,697 bytes; `control-tarot-cards` 44,142 bytes | `dist/manifest.json` |
| Build ID | `449bc8443b71546c` | `dist/manifest.json` |
| Tests | 105 test files in `package.json`; full suite 1,010 pass / 0 fail; focused Tarot tests: 113 pass / 0 fail across 11 files (includes difficulty balance simulation, responsive layout, workspace UX, real-handler live-adjustment integration and lifecycle refinement) | `package.json`, test runs |
| Dependencies | zero runtime dependencies; `esbuild` dev dependency | `package.json` |
| Node | `>= 20` | `package.json` |

Task 65 adds the **Tarot Cards** control (`tarot-cards`): a Puppeteer workspace in the existing Control section, a pure weighted randomization engine, an independent full-screen Puppet selection overlay, and a Puppet executor that orchestrates existing control executors. `Features/Tarot-Cards-Shared.js`, `Features/Tarot-Cards-Overlay.js` and `Features/Executors/Tarot-Cards.js` load at the end of runtime-2; `Features/Controls/Tarot-Cards.js` is the lazy `control-tarot-cards` workspace. `Core/Puppet-Core.js` adds `getControlInfo` and `applyControlLocally` (persisted revision/history, relation/epoch checks, rollback, optional restore mode) and restores `tarot-cards` records after the individual controls they own. Offers use `tarot-cards.set` (`offer`/`end`) and `tarot-cards.clear`; active cards carry independent durations, baselines, applied revisions and can end early or expire with owned-only restoration that skips controls changed since activation. The refinement pass made the overlay viewport-aware for windowed browsers (`computeLayout` row/two-one/stack layouts, compact density, `dvh`, safe-area padding, internal card scrolling, visible choice footer, state-aware card labels, document-level modal focus containment/restore, optional active-only ResizeObserver with passive resize fallback and full cleanup), made the workspace session-first with a live config summary/disclosure toggle, labelled ARIA groups/errors and narrow breakpoints, and hardened the executor (same-session replay handling, disabled-baseline restore, final authorization re-check with rollback, concurrent END sharing one restore pass, fail-closed missing auth). No new storage schema, protocol message, loader change, dependency or runtime hook. See [../Documentation/TAROT-CARDS.md](../Documentation/TAROT-CARDS.md). Task 64 Speech Presets (seven deterministic animal translators) remains unchanged.

## Common commands

- Full suite: `npm test`
- Focused: `node --test Tests/<Name>.test.js`, `npm run test:bond-engine`, `npm run test:ui`
- Build delivery bundles: `npm run build:bundles`
- Verify committed bundles match source: `git diff --exit-code -- dist`
- Benchmark: `npm run benchmark`
- AI infrastructure check: `node scripts/check-ai-infra.js`
- Syntax check: `node --check <file>`

## Current task and next action

Latest task: Task 65 Tarot Cards refinement — responsive windowed UI + intuitive UX (SUPER SWARM: 6 wave-1 + 3 wave-2 real workers + lead integration + 1 independent auditor; audit findings fixed by lead).

Active checkpoint: none (`AI/TASK-HANDOFF.md` cleared).

Next action: none for Task 65; committed and pushed to DEV `main` after full verification. Live Bondage Club/BCX/BC+ verification remains **NOT TESTED** for all features; the overlay was checked only in a local headless Chrome harness over a mock game page.
