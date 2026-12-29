# Current state

Concise verified snapshot. Source, `package.json` and `dist/manifest.json` win over this file. Update it after every substantial task; keep it short.

Last verified: 2026-12-29 (Task 65, Tarot Cards implementation integrated; build and full suite verified).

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
| Bundle bytes | Startup 1,044,663 bytes; all bundles 1,572,926 bytes; `control-tarot-cards` 39,827 bytes | `dist/manifest.json` |
| Build ID | `bf1f9ea0445e22f7` | `dist/manifest.json` |
| Tests | 100 test files in `package.json`; full suite 981 pass / 0 fail; focused Tarot tests: 84 pass / 0 fail (includes real-executor compatibility and authorization revocation) | `package.json`, test runs |
| Dependencies | zero runtime dependencies; `esbuild` dev dependency | `package.json` |
| Node | `>= 20` | `package.json` |

Task 65 adds the **Tarot Cards** control (`tarot-cards`): a Puppeteer workspace in the existing Control section, a pure weighted randomization engine, an independent full-screen Puppet selection overlay, and a Puppet executor that orchestrates existing control executors. `Features/Tarot-Cards-Shared.js`, `Features/Tarot-Cards-Overlay.js` and `Features/Executors/Tarot-Cards.js` load at the end of runtime-2; `Features/Controls/Tarot-Cards.js` is the lazy `control-tarot-cards` workspace. `Core/Puppet-Core.js` adds `getControlInfo` and `applyControlLocally` (persisted revision/history, relation/epoch checks, rollback, optional restore mode) and restores `tarot-cards` records after the individual controls they own. Offers use `tarot-cards.set` (`offer`/`end`) and `tarot-cards.clear`; active cards carry independent durations, baselines, applied revisions and can end early or expire with owned-only restoration that skips controls changed since activation. No new storage schema, protocol message, loader change, dependency or runtime hook. See [../Documentation/TAROT-CARDS.md](../Documentation/TAROT-CARDS.md). Task 64 Speech Presets (seven deterministic animal translators) remains unchanged.

## Common commands

- Full suite: `npm test`
- Focused: `node --test Tests/<Name>.test.js`, `npm run test:bond-engine`, `npm run test:ui`
- Build delivery bundles: `npm run build:bundles`
- Verify committed bundles match source: `git diff --exit-code -- dist`
- Benchmark: `npm run benchmark`
- AI infrastructure check: `node scripts/check-ai-infra.js`
- Syntax check: `node --check <file>`

## Current task and next action

Latest task: Task 65, Tarot Cards (SUPER SWARM: 4 wave-1 + 5 wave-2 specialists + lead integration + independent auditor; audit fixes applied by lead).

Active checkpoint: see `AI/TASK-HANDOFF.md`.

Next action: none for Task 65; committed and pushed to DEV `main` after full verification. Live Bondage Club/BCX/BC+ verification remains **NOT TESTED** for all features.
