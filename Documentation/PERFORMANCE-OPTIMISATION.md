# Task 29 — Extreme performance optimisation (v0.22.0)

This record compares the pre-Task-29 build (`main` at `a08b10e`, app 0.21.0, loader 0.18.0) with the optimised DEV build (app 0.22.0, DEV loader 0.19.0, manifest format 2). All timings and sizes come from this repository on Node `v26.15.1` (Windows x64). Browser/network timings and live Bondage Club behaviour were **not** measured here.

## Architecture changes

1. **Granular bundles and manifest format 2.** `scripts/build-config.js` now defines 13 ordered bundles:
   - required startup: `bootstrap.js`, `runtime-1.js`, `runtime-2.js`;
   - optional: `branding.js` and one bundle per control (`speech-controls`, `luck`, `sedate`, `blindness`, `type`, `words`, `text-overlay`, `orgasm-controller`, `position-controller`).
   The old optional `runtime-3.js` bundle is removed. Each bundle is minified by esbuild (`scripts/optimise.js`) and still starts with an IIFE wrapper. The manifest lists bundles plus the verified `dist/puppetlogo.png` asset with exact bytes and SHA-256.
2. **Verified asset caching in the DEV loader.** The loader resolves the latest `main` commit, reuses a cached validated manifest for that commit, and fetches immutable commit-pinned bundle/asset URLs without cache-busting query strings. CacheStorage stores manifests, bundles and assets by content hash. Every cached bundle and asset is re-verified (size, wrapper/HTML checks, SHA-256) before use; corrupt entries are discarded and fetched again. HTTP cache and CacheStorage failures fall back safely to verified network downloads. Available network retries, CSP execution routes (nonce inline, Blob, external), duplicate guard, Mod SDK verification and health gate remain.
3. **On-demand control loading.** `Core/Control-Catalogue.js` in `runtime-2` provides the control titles, descriptions and keywords without loading any control implementation. `UI/Control-Panel.js` renders the catalogue and calls `PuppetClientRuntime.loadControl(id)` only when a control is opened or preloaded on hover/focus. Concurrent requests share one load; loaded controls stay registered; network failures can be retried; integrity/execution failures fail only that control. `loadOptionalBundles()` remains as a compatibility helper.
4. **Lazy workspaces and incremental UI.** `Core/Puppeteer-Core.js` registers navigation and workspaces immediately but mounts a workspace only on first activation and keeps it alive afterwards. The Tethering request popup is created and bound at module load so requests still work before the Tethering workspace is opened; the workspace room timer runs only while visible. Dashboard peer cards and buttons are reused and updated in place. Control cards are cached and reused with pre-normalised search metadata. Logs renders only while visible.
5. **Branding separation.** `Core/Branding.js` no longer contains the 1.27 MB base64 PNG (now ~1.4 KB source, 816-byte minified bundle). The build copies the exact root `puppetlogo.png` bytes to `dist/puppetlogo.png`; the loader verifies the binary asset and creates a local `blob:` URL before executing the branding bundle. The eager 96x96 `Core/Logo.js` data URI stays in `runtime-1`. The original artwork is unchanged.
6. **Shared runtime tuning.** `Core/Session.js` and `Core/Storage.js` avoid full journal/record clones on idle maintenance (`getJournalSchedule`, `getAccountRecordIds`), skip `Engine.expireTransactions()` unless a transaction is actually due, keep the earliest maintenance timer, and reuse the private confirmed snapshot on verified writes. `Core/Puppet-Core.js` caches command classification indexes with invalidation on registration changes. `Features/Speech-Rules.js` adds an ASCII normalisation fast path, pre-normalised window segments, one-pass word statistics, faster shouting counting and skips every-N counter copies when unused; benchmark result hashes are unchanged.
7. **Feature screen interactions.** Text Overlay, Speech Controls and Position Controller batch repeated DOM creation with `DocumentFragment`s and skip unchanged tile/row writes. Orgasm Controller, Blindness and the Orgasm request popup use visibility-aware tickers, conditional text/class writes and listener cleanup. Only `contain: layout style` was added to two scrollable lists; no colours, gradients, shadows, radii, typography, spacing, transitions or layout rules were changed.

## Bundle and transfer sizes

| Metric | Before (0.21.0) | After (0.22.0) | Change |
|---|---:|---:|---:|
| Required startup JS bytes | 1,039,448 | 573,733 | -465,715 (-44.8%) |
| Optional/deferred JS bytes | 1,705,260 | 276,941 | -1,428,319 (-83.8%) |
| Total executable JS bytes | 2,744,708 | 850,674 | -1,894,034 (-69.0%) |
| Branding logo asset (binary PNG) | 0 (1,269,208 base64 inside runtime-3) | 951,428 | exact PNG bytes, no base64 in JS |
| Opening full panel (incremental) | +1,705,260 JS (all UI + branding) | +952,244 (816 JS + 951,428 PNG) | -753,016 (-44.2%) |
| Opening Control workspace (incremental) | 0 if panel already opened runtime-3; 1,705,260 from cold start | 0 (catalogue already in runtime-2) | control UI not loaded |
| Opening one control (incremental) | 0 after runtime-3, otherwise all 1,705,260 | 9,780–54,340 | only that control bundle |

Bundle sizes after build `d49560bbf4562568` (version 0.22.0):

- `dist/Puppet-Client.bootstrap.js`: 8,493 bytes (was 10,988)
- `dist/Puppet-Client.runtime-1.js`: 235,826 bytes (was 398,563)
- `dist/Puppet-Client.runtime-2.js`: 329,414 bytes (was 629,897)
- `dist/Puppet-Client.branding.js`: 816 bytes
- `dist/Puppet-Client.control-luck.js`: 9,780 bytes
- `dist/Puppet-Client.control-sedate.js`: 10,588 bytes
- `dist/Puppet-Client.control-words.js`: 10,619 bytes
- `dist/Puppet-Client.control-type.js`: 11,979 bytes
- `dist/Puppet-Client.control-speech-controls.js`: 39,387 bytes
- `dist/Puppet-Client.control-blindness.js`: 43,111 bytes
- `dist/Puppet-Client.control-orgasm-controller.js`: 44,458 bytes
- `dist/Puppet-Client.control-position-controller.js`: 51,863 bytes
- `dist/Puppet-Client.control-text-overlay.js`: 54,340 bytes
- `dist/puppetlogo.png`: 951,428 bytes (exact root PNG; SHA-256 `0e460bc951275dfdd272f744bcfc6266b772408c3912ae9516bc56af4a2500aa`)

## Measurements (`node scripts/benchmark.js all`)

| Metric | Before | After | Notes |
|---|---:|---:|---|
| Required bundle parse median / worst | 0.02 ms / 0.13 ms | 0.01 ms / 0.08 ms | first parse, Node VM, required bundles only |
| All-bundle cold parse worst | 54.01 ms | 34.99 ms | all 13 bundles; V8 timing variance applies |
| Idle room-array reads / 120 s (fallback / hook / hidden) | 128 / 56 / 24 | 128 / 56 / 24 | unchanged; required for detection latency |
| Idle full journal reads / 120 s | 22 (fallback; 46 hook, 30 hidden before tuning) | 0 | replaced by lightweight schedule metadata |
| Idle full peer-record reads / 120 s | 82 (fallback; 46 hook, 30 hidden) | 0 | replaced by lightweight identity list |
| Idle lightweight store reads / 120 s | 0 | 104 (fallback) / 68 (hook) / 52 (hidden) | small metadata reads, no deep clones |
| Saved-peer detection median / hook | 800 ms / 40 ms | 800 ms / 40 ms | fallback latency and hook speed unchanged |
| Storage verified writes / 100 rapid UI settings | 1 | 1 | coalescing preserved |
| Storage rapid-setting workload median | 3.86 ms | 3.72 ms | Node VM; in noise range |
| Storage relationship writes (20 toggles) | 3.18 ms (old files, Agent 6 run) | 2.50 ms | ~-18% to -21% across runs |
| Speech repeating corpus median (120 messages) | 717.59 ms | 690.59 ms | hash `c57f65ac…2330` identical |
| Speech cold unique messages median (60) | 265.10 ms | 227.01 ms | ~-14%; unique hash `04e69433…3058` identical |

Node VM timings vary between runs, especially under parallel load. Bundle sizes, hashes and read counts are exact. No real-browser layout, paint, memory or network timings were measured; UI improvements (element reuse, fragment batching, lazy workspaces, visibility pause) are covered by deterministic DOM tests rather than browser profiling.

## Visual preservation

All shared tokens, CSS values and templates in `Core/Puppeteer-Core.js`, `UI/Control-Panel.js`, `UI/Tethering-Panel.js`, `UI/Logs-Panel.js` and the control modules are unchanged, except `contain: layout style` added to the Text Overlay saved-list and Speech Controls list scroll containers. Existing styling regex/DOM tests and all function/feature tests pass. The PNG artwork is the exact original file bytes. There was no browser screenshot review for this task; live visual verification in Bondage Club is **NOT TESTED**.

## Compatibility and update path

- DEV loader `Puppet-Client-DEV.user.js` is loader 0.19.0; userscript `@version` and app version are 0.22.0; manifest minimum loader is 0.19.0 and manifest format is 2.
- Existing DEV installations auto-update the userscript through the unchanged `@updateURL`/`@downloadURL` metadata in Violentmonkey; no uninstall/reinstall is needed. A 0.18.0 loader that reaches the new manifest fails closed with `Build manifest version 2 is incompatible with loader v0.18.0.` (category `manifest`) and executes nothing until the userscript manager completes the update. Fresh installations get loader 0.19.0 and load manifest v2 directly.
- Stable `Puppet-Client.user.js` and the Stable repository were not modified.
- The build now uses the `esbuild` devDependency (`package.json`, `package-lock.json`); runtime still has zero dependencies. CI runs `npm ci` before `npm run build:bundles`.

## Verification

- `npm run build:bundles`: passed, manifest v2, build `d49560bbf4562568`.
- `git diff --exit-code -- dist`: clean after the final commit.
- `npm test`: 464 pass, 0 fail (45 files), including new `Tests/Branding.test.js`, `Tests/PerformanceOptimisation.test.js` and `Tests/RenderingPerformance.test.js`, plus loader cache/asset/control tests and lazy-workspace/UI reuse tests. A Greek final/medial sigma cluster-normalisation regression test covers the post-audit Speech-Rules fix.
- `node --check`: passed on changed modules and all 13 generated bundles.

**Not tested:** live Bondage Club (real server transport, ExtensionSettings sync, real browser CSP/CacheStorage, real network), real browser rendering/profiling, Firefox/other browsers, Docker/Linux timing parity. No Web Worker was added: the remaining per-message/per-interaction work is small and transferring game/DOM state to a worker would add more latency and complexity than it removes.

## Task 32 — Distortion and Tunnel Vision additions (0.24.0)

- Added two lazy per-control bundles: `control-distortion` 17,879 bytes and `control-tunnel-vision` 18,649 bytes. They are outside required startup JS and download only when their workspace is opened.
- Added shared pure model and UI helper plus both Puppet executors to required `runtime-2`: 396,010 bytes (+64,211 vs 331,799 in 0.23.1). Required startup JS is 640,544 bytes (+64,426 / +11.2% vs 576,118); optional JS is 314,591 bytes (+36,528 / +13.1%); total executable JS across 15 bundles is 955,135 bytes (+100,954 / +11.8% vs 854,181). Manifest v2 build `2ec07f7f778db96a`, minimum loader 0.20.0 due to allow-list growth from 13 to 15 bundles.
- Distortion avoids per-frame DOM creation: five glitch band nodes are allocated once and restyled, noise uses four cached SVG data-URL frames per bounded signature cache, the SVG filter is rebuilt only when its structure changes and otherwise updates `baseFrequency`/`seed`/`scale`/`dx` attributes in place, canvas filter target is resolved once per render, and the rAF animation loop renders at most every 80 ms only while an enabled effect is animated and visible. Reduced motion freezes animated effects.
- Tunnel Vision reuses one root and one radial-gradient mask; pointer events are passive and attached only in cursor mode; cursor smoothing uses rAF only while moving; non-cursor animated modes render at most every 32 ms; resize is debounced 120 ms; hidden tabs stop frames and resume on visibility; exit transition timers are cleared on cleanup. Both executors remove listeners, timers, rAF work and owned DOM on disable/clear/unmount/reconnect.
- New automated tests cover plans, validation, executors, cleanup, combined Blindness + Distortion + Tunnel Vision, serialized canvas-filter restore, persistence/restore and performance regression guards. Headless-Edge verification is synthetic; no real-browser paint/memory profiling or live Bondage Club measurement was performed.
- Automatic degradation boundary: there is no frame-time monitor, GPU tier detection or automatic quality downgrade. Reduced motion freezes animated effects, hidden tabs pause frames, and each effect can be disabled independently; heavy presets rely on browser-composited CSS/SVG filters. Adaptive fallback for weak hardware is **NOT TESTED** and not implemented.
