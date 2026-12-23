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

## Task 33 — Attention Spotlight, Key Confusion, Input Delay and Focus Blur (0.25.0)

- Added three lazy per-control bundles outside required startup JS: `control-attention-spotlight` 22,687 bytes, `control-key-confusion` 18,912 bytes and `control-input-delay` 20,798 bytes (62,397 bytes total, downloaded only when their workspace is opened). `control-tunnel-vision` grew from 18,649 to 22,670 bytes (+4,021) for the Focus Blur quick switch and contextual controls.
- Added shared input/feature models and all three executors to required `runtime-2`: `Features/Input-Hook-Shared.js`, `Features/Attention-Spotlight-Shared.js`, `Features/Key-Confusion-Shared.js`, `Features/Input-Delay-Shared.js`, `Features/Executors/Attention-Spotlight.js`, `Features/Executors/Key-Confusion.js`, `Features/Executors/Input-Delay.js`, plus additive `.ve-*` UI rules in `Features/Visual-Effects-UI.js`. `runtime-2` is 451,921 bytes (+55,911 vs 396,010). `runtime-1` is 236,306 (+265). The executors must live in startup JS so Puppet-side controls apply as soon as a command arrives; only the workspaces are lazy.
- Required startup JS is 696,720 bytes (+62,176 / +9.7% vs 640,544 in 0.24.0); optional JS is 381,009 bytes (+66,418 / +21.1% vs 314,591); total executable JS across 18 bundles is 1,077,729 bytes (+122,594 / +12.8% vs 955,135). The Task 33 additions are 122,594 bytes including the three lazy controls; the optional increase is 62,397 lazy control bytes plus the 4,021-byte Tunnel Vision bundle increase. Manifest v2 build `a385a9686bab6a85`, minimum loader 0.21.0 due to allow-list growth from 15 to 18 bundles. All Task 29–32 lazy-loading, content-hash caching, shared model/UI, DOM reuse and CSS optimisations remain intact.
- Attention Spotlight reuses two layer nodes (lit masked layer and dark shadow) inside one click-through root; pointer tracking is passive and only attached in cursor mode; smoothing and animated breathing/drift/brightness variation use rAF only while active/moving and stop when hidden or reduced-motion. No cursor coordinates are sent through Puppet Client messages; the Puppet follows its own local pointer.
- Key Confusion attaches capture keydown/keyup listeners only while enabled with active mappings, uses constant-time key-code lookups and a emitted-count map to release held synthetic keys correctly, and removes all listeners/commands on disable or unmount. Replacement events are marked synthetic so mappings cannot loop.
- Input Delay uses two bounded pending maps (one entry per physical key plus at most 24 combined pending key/click entries), one timer per pending entry, no polling, no unbounded queue, and cancels timers/releases delivered keys on every configuration change, disable, clear, blur, hidden tab, pagehide or unmount. Auto-repeat creates no queued keydowns; queue saturation passes the original event through unmodified.
- Focus Blur reuses the existing Tunnel Vision root, focus engine, pointer/resize/visibility/rAF lifecycle and single preview stage, adding one reusable backdrop-blur node; preserving the shared dark-mask nodes avoids a second overlay system.
- Verification: build `a385a9686bab6a85`, 549 pass / 0 fail across 55 test files. The +717-byte runtime-2 growth after the single audit pass is the input safety hardening (offline cleanup, key-up ownership, interactive-target pass-through); Tunnel Vision +3 bytes is header copy. A temporary local headless-Edge harness with real shared/UI/control browser code and the actual core design-token CSS checked all four workspaces (no page/console errors, no horizontal overflow at 760 px and 496 px content width) and found/fixed two CSS issues (stretched tint input, overlapping timeline labels). It used a local rAF timer shim where headless frames stop and is not live Bondage Club; real-browser GPU/paint profiling, long-session performance, live two-account sync, BCX/BC+ coexistence and CacheStorage are **NOT TESTED**.


## Task 34 — Input Scrambler, Chat Scrambler, Text Pulses and feature removal (0.26.0)

Task 34 removed the obsolete Attention Spotlight, Input Delay and manual Key Confusion code and added three controls with local Puppet execution. Current sizing (build `6cda7db178c22a3a`, 18 bundles, minLoader 0.22.0):

- Required startup JS: **694,348 bytes** (bootstrap 8,493; runtime-1 236,296; runtime-2 449,559) — 2,372 bytes less than 0.25.0.
- Optional JS + branding: **381,969 bytes** (branding 816 + 14 lazy control bundles) — 960 bytes more than 0.25.0.
- Total JS: **1,076,317 bytes** — 1,412 bytes less than 0.25.0.
- New lazy workspaces: `control-input-scrambler.js` 12,795 bytes, `control-chat-scrambler.js` 13,834 bytes, `control-text-pulses.js` 36,728 bytes. Removed: `control-attention-spotlight.js` 22,687, `control-key-confusion.js` 18,912, `control-input-delay.js` 20,798.
- Input Scrambler: local `rng()*100 < chance` per eligible typed letter; document capture listeners exist only while enabled; no polling, no timers, no per-key hidden messages; own synthetic write is marked and ignored.
- Chat Scrambler: one `MutationObserver` on `#TextAreaChatLog` plus a shallow body observer; event-driven only (no polling or full-chat scans); own writes filtered; original text kept per text node for restoration; no network traffic.
- Text Pulses: local `setTimeout` chains with tracked timer buckets, bounded reusable node pools, CSS transform/opacity compositing and a single layer/style node; no per-pulse hidden messages; disable cancels all timers and removes nodes, layer and style.
- Only control configuration is sent through the existing `PUPPET/1` control-state transport; no new protocol messages were added. Focus Blur remains inside Tunnel Vision.

## Task 38 — blocking reliability, blocked visuals and performance polish (0.30.0)

**Scope and constraints:** no dependencies, no new polling/timers/observers/network traffic, lazy bundles unchanged, manifest v2 and SHA-256 verification unchanged, existing UI/layout/theme and storage/protocol contracts preserved. Attention Spotlight was removed in Task 34 and is not present in 0.30.0; Tunnel Vision / Focus Blur was optimised as the cursor-tracking path and Spotlight was not restored.

**Build (app 0.30.0, loader 0.23.0 unchanged, minLoaderVersion 0.22.0 unchanged, build `35c468a777d44233`, 19 bundles):** bootstrap 8,493; runtime-1 239,945 (+1,919 vs 0.29.0); runtime-2 533,151 (+3,947); branding 816; controls: speech 40,871, luck 10,487, sedate 11,355, blindness 45,553, distortion 19,638, tunnel-vision 25,251 (+1,486), input-scrambler 13,617, chat-scrambler 14,822, text-pulses 40,220 (+2,018), type 14,082, words 12,519, text-overlay 63,307, orgasm-controller 49,399 (+201), position-controller 59,822, interface-control 14,957 (+54). Required startup 781,589 (+5,866); optional+branding 436,716 (+3,759); total 1,218,305 bytes (+9,625). `package.json`, `package-lock.json` and `Puppet-Client-DEV.user.js` `@version` are 0.30.0; `LOADER_VERSION` stays 0.23.0; no new runtime module or bundle was added.

**Implemented hot-path changes:**
- **Storage / account writes:** verified writes reuse their serialized snapshot and comparable form instead of cloning the complete account record again; `setControlSettings`, `setPanelPositions` and `setMiniWindows` have no-op fast paths when the incoming value is identical; `Core/Storage.js` adds `setControlSetting(featureId, participant, key, value)` so `Puppeteer-Core.writeSetting` updates one key without reading/cloning the whole per-participant settings map (falling back to the old API when absent); `destroy()` flushes pending preferences and removes pagehide/visibilitychange listeners idempotently. The loader now calls `accountStore?.destroy?.()` on account detach and startup-failure cleanup.
- **Text Pulses workspace:** slider `input` events only mutate local state and immediate labels; commits happen on `change` with selective modes (`interval`, `burst`, `schedule`). A committed-state key suppresses duplicate sends/saves for unchanged commits (trim-only edits, reset-at-defaults, no-op toggles). Pool rows use a keyed `poolRows` map and are patched/reused instead of rebuilt; shared widget setters skip unchanged DOM writes. Deterministic tests measured slider input at 0 text/attribute writes and 0 sends, a real change at 1 send / 1 `setSetting` / 1 publish, and pool edits retaining existing row nodes.
- **Tunnel Vision / Focus Blur cursor path:** `pointermove` records only the latest client coordinates and schedules at most one `requestAnimationFrame`; `applyPointerTarget`/`tunnelVisionPlan` run once per frame; CSS application diffs changed properties; lag uses one throttled timer; hidden documents record pointer coordinates without running frames; reduced motion runs no loop; rAF stops when settled; listeners, rAF handles and timers are cleaned up. Preview pointer movement is coalesced through one rAF and cursor listeners attach only in cursor mode; `lockPointerEvents` is applied once when the root is created and plan styles include explicit `display` values for safe restoration.
- **Chat Scrambler:** shared scrambling/class handling avoids per-character/per-class allocations and repeated class reads; `characterData` and added-text paths use a single-node eligibility fast path (`isMessageTextNode`) with a `null` fallback to `collectMessageTextNodes` for legacy rows.
- **Orgasm Controller:** the 1-second local status ticker is no longer created for the whole mounted workspace. `ensureStatusTicker()` starts it only while a confirmed timer is running or a forced-request countdown is active and the document is visible; it stops when idle, hidden or unmounted. No network message is sent on a tick.
- **Shared UI/mini hot paths:** `Features/Visual-Effects-UI.js` setters skip unchanged text/attributes/values; `UI/Control-Panel.js` skips unchanged target/pin DOM writes; `Features/Mini-Controls-Drag.js` skips duplicate transform writes.

**Verification boundary:** measurements above are deterministic Node VM assertions and operation/write counts, not browser frame-time or real game benchmarks. Full `npm test` is 712 pass / 0 fail across 75 files. New/updated performance suites: `Tests/GeneralPerformance.test.js`, `Tests/TextPulsesPerformance.test.js`, `Tests/CursorTrackingPerformance.test.js`, `Tests/PerformanceQA.test.js`, plus updated `Tests/InterfacePerformance.test.js`. The final Task 38 audit fixes add bounded preview-overlay Wardrobe closure, allow BC null pose resets through the Position guard for reconciliation, validate setting keys, and document optional Storage contract methods; the shared marker CSS was rendered once in a synthetic headless-Chrome page (original background/icons preserved, pink/raspberry + purple tint/ring/glow visible; hover and live game not reviewed). Live browser frame rate, real pointer hardware, real chat DOM timing, ExtensionSettings sync and BCX/BC+ coexistence remain **NOT TESTED**.

## Task 39 — blocked-button colour refinement (0.30.0, version unchanged)

**Scope:** CSS palette values only in `Features/Interface-Control-Marker.js`; no new JS logic, DOM work, selectors, shadow layers, blur radii, filters, animations, timers, observers, listeners, network traffic, dependencies or bundles. **Build:** app 0.30.0, build `ab401e9641b93a9f`, 19 bundles: runtime-2 533,147 bytes (-4 vs Task 38), required startup 781,585 (-4), optional+branding 436,716 unchanged, total 1,218,301 (-4). The marker still builds one static CSS string per active blocked button and keeps its cached fast-path sync and release. **Verification:** full `npm test` 712 pass / 0 fail across 75 files; focused marker/controller/performance tests 53 pass; synthetic headless-Chrome base/hover preview inspected; live browser/game visual review and frame-time measurements **NOT TESTED**.

## Task 40 — exact blocked-button pink #FF83E6 (0.30.0 unchanged)

**Scope:** CSS palette values and comments only in `Features/Interface-Control-Marker.js`; both variants share one frozen palette. The visible 999px inset fill and 1px ring use literal `#FF83E6`; the existing outer glow keeps its 10/14px blur and alpha (`0.37` / `0.44`) with exact RGB `rgba(255, 131, 230, ...)`. No new JS, DOM work, selectors, layers, filters, animations, timers, observers, listeners, network traffic, dependencies or bundles. **Build:** app 0.30.0, loader 0.23.0 and minLoaderVersion 0.22.0 unchanged, build `abcd838d3756d0a1`, 19 bundles: runtime-2 532,723 bytes (-424 vs Task 39), required startup 781,161 (-424), optional+branding 436,716 unchanged, total 1,217,877 (-424). The marker still builds one static CSS string per active blocked button and keeps its cached fast-path sync/release. **Verification:** full `npm test` 712 pass / 0 fail across 75 files; focused marker/controller/performance tests 53 pass; synthetic headless-Chrome base/hover preview inspected; live browser/game visual review and frame-time measurements **NOT TESTED**.

## Task 41 — final blocked-button pink #FFADF2 (0.30.0 unchanged)

**Scope:** CSS palette values and comments only in `Features/Interface-Control-Marker.js`; both variants share one frozen palette. The visible 999px inset fill and 1px ring use literal `#FFADF2`; the existing outer glow keeps its 10/14px blur and alpha (`0.37` / `0.44`) with exact RGB `rgba(255, 173, 242, ...)`. No new JS, DOM work, selectors, layers, filters, animations, timers, observers, listeners, network traffic, dependencies or bundles. **Build:** app 0.30.0, loader 0.23.0 and minLoaderVersion 0.22.0 unchanged, build `53e29fffffc610ac`, 19 bundles: runtime-2 532,723 bytes (same size as Task 40), required startup 781,161 unchanged, optional+branding 436,716 unchanged, total 1,217,877 unchanged; loader and version unchanged. The marker still builds one static CSS string per active blocked button and keeps its cached fast-path sync/release. **Verification:** full `npm test` 712 pass / 0 fail across 75 files; focused marker/controller/performance tests 53 pass; synthetic headless-Chrome base/hover preview inspected; live browser/game visual review and frame-time measurements **NOT TESTED**.
