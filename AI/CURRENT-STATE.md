# Current state

Concise verified snapshot. Source, `package.json` and `dist/manifest.json` win over this file. Update it after every substantial task; keep it short.

Last verified: 2026-12-29 (Task 63, Speech Presets inside Speech Controls).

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
| Bundles | 21 bundles: bootstrap, runtime-1, runtime-2 required; branding + 17 `control-*` optional | `dist/manifest.json`, `scripts/build-config.js` |
| Bundle bytes | Required startup 928,365 (bootstrap 8,493; runtime-1 244,131; runtime-2 675,741); total bundles 1,416,737 | `dist/manifest.json` |
| Build ID | `545c628e36290c1e` | `dist/manifest.json` |
| Tests | 94 test files; 891 pass / 0 fail (Task 63 verification) | `package.json`, `PROGRESS.md` |
| Dependencies | zero runtime dependencies; `esbuild` dev dependency | `package.json` |
| Node | `>= 20` | `package.json` |

Task 63 added Speech Presets to the existing Speech Controls workspace and pure shared engine in `Features/Speech-Rules.js` (config `presets: { enabled, animal, intensity }`; six animal ids and four intensity ids; deterministic, idempotent, sentence-aware transformation). Pipeline order is replacements → blocked-word check → shouting check → word/character limit checks → preset transformation, so preset sounds never change existing rule outcomes; if preset sounds would exceed the platform chat-length limit, the preset stage is skipped for that message, and Forced Speech rejects any final text over the limit. Idempotency detects generated vocalisations with expressive markers, so natural sentences that contain words like "meow" or "bark" still transform. Workspace panel/preview/mini live in `Features/Controls/Speech-Controls.js`; `Features/Active-Model.js` and `Features/Active-Actions.js` treat enabled presets as active and preserve preset selection when Speech Controls is disabled. No new module, bundle, control id, dependency, storage schema, protocol message or loader change. Task 63 verification: `npm run build:bundles` produced build `545c628e36290c1e` (21 bundles; runtime-2 675,741 bytes, control-speech-controls 52,840 bytes, total 1,416,737 bytes), `npm test` passed 891 / 0 fail across 94 files, focused preset suites passed (92 / 0), `node scripts/check-ai-infra.js` passes, and live Bondage Club/browser checks are **NOT TESTED**. Independent `freebuff-auditor` review scored SPEC 7, DESIGN 6, CORRECTNESS 5, QUALITY 6; the lead fixed its reproduced issues with a hard chat-length guard, marker-based idempotency detection, cleaner digraph elongation with Unicode-safe boundaries, and corrected stale test counts. See the Task 63 entry in `PROGRESS.md`.

## Common commands

- Full suite: `npm test`
- Focused: `node --test Tests/<Name>.test.js`, `npm run test:bond-engine`, `npm run test:ui`
- Build delivery bundles: `npm run build:bundles`
- Verify committed bundles match source: `git diff --exit-code -- dist`
- Benchmark: `npm run benchmark`
- AI infrastructure check: `node scripts/check-ai-infra.js`
- Syntax check: `node --check <file>`

## Current task and next action

Latest task: Task 63, Speech Presets inside Speech Controls (six animal personalities, four intensities, preview, persistence/sync and Active awareness).

Active checkpoint: none (see `AI/TASK-HANDOFF.md`).

Next action: read `AGENTS.md`, this file, and the relevant skill and map for the task. Live Bondage Club verification remains **NOT TESTED** for all features.
