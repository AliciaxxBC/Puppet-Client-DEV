---
name: performance-engineering
description: "Use when changing hot paths, timers, observers, DOM updates, storage writes, polling, transport activity or bundle composition, or when measuring and preventing CPU, memory and startup regressions."
metadata:
  category: engineering
---

# Performance engineering

## When to use

- Any change touching timers, intervals, animation frames, MutationObserver, event listeners, polling, room scans, storage writes, command bursts, large lists or bundle composition.
- Before optimising, and before accepting a change that adds work to startup or per-frame paths.

## Project performance model

- Read first: `Documentation/PERFORMANCE-BASELINE.md`, `Documentation/PERFORMANCE-BASELINE.json`, `Documentation/PERFORMANCE-RESULTS.md`, `Documentation/PERFORMANCE-OPTIMISATION.md` and `scripts/benchmark.js`.
- Startup is three required minified bundles (`bootstrap`, `runtime-1`, `runtime-2`) plus lazy optional bundles (`branding` and one per control, loaded on demand through `PuppetClientRuntime.loadControl`). Shared models, shared UI helpers and all Puppet executors live in `runtime-2`; control workspaces are lazy.
- Keep required startup lean: no control UI in `runtime-1`/`runtime-2`; no large base64 assets in JS (`dist/puppetlogo.png` is a verified asset and `Core/Logo.js` is a small eager data URI).
- Session is event-driven: one owned Mod SDK `ChatRoomCharacterUpdate` hook at priority 0 (30 ms debounce) with 5 s hook-active, 2 s no-hook and 15 s hidden fallback; room scans are change-based. Do not add poll loops.
- Storage coalesces `setControlSettings` and `setPanelPositions` (250 ms bounded timer) and verifies writes. Do not persist or send on every keystroke or slider event; workspaces commit on change/debounce and skip unchanged values.
- `Features/Speech-Rules.js` uses indexed candidate matching, bounded banded edit distance and a 16-entry per-engine prepared-message cache. Keep benchmark result hashes identical when refactoring it.
- UI patterns: reuse DOM rows/cards incrementally instead of rebuilding; update only changed text, classes and disabled states; bind events once; clean up on unmount. Visual effects coalesce pointer moves to at most one animation frame, write only changed CSS values, pause when the document is hidden and stop when settled; reduced motion freezes animation.

## Method

1. Define the metric before coding: affected path, input size, expected work and current baseline. Prefer deterministic counters (DOM writes, listeners, timers, hooks, storage sync writes, room reads, bundle bytes) over noisy timings.
2. Measure with the lightest tool that covers the path:
   - `npm run benchmark` runs `node scripts/benchmark.js`; `node scripts/benchmark.js all` runs the full set (see the script header for modes).
   - Focused performance tests: `Tests/GeneralPerformance.test.js`, `Tests/RenderingPerformance.test.js`, `Tests/PerformanceQA.test.js`, `Tests/InterfacePerformance.test.js`, `Tests/PositionPerformance.test.js`, `Tests/PerceptionPerformance.test.js`, `Tests/PuppetSizePerformance.test.js`, `Tests/TextPulsesPerformance.test.js`, `Tests/CursorTrackingPerformance.test.js`, `Tests/PerformanceOptimisation.test.js`.
   - `npm run build:bundles` and `dist/manifest.json` for exact per-bundle bytes and required-startup total.
3. Optimise only the measured bottleneck. Preserve observable behaviour, counters and result hashes.
4. Re-measure and record exact before/after numbers. State Node VM or synthetic limits honestly.

## Rules and common mistakes

- Do not add permanent timers, polling, global listeners, DOM scans or observers that run while a feature is inactive. Attach only while active: Interface Control installs hooks only for active restrictions; Perception hooks are conditional and removed on disable/destroy.
- Pause hidden work (`document.hidden`), stop animation frames and timers when idle or disabled, and cancel everything on cleanup (`clearTimeout`, `cancelAnimationFrame`, `removeEventListener`, observer `disconnect`, hook `dispose`). Ignore the feature's own writes in mutation observers.
- Avoid per-frame DOM creation; reuse nodes and bounded pools; batch with `DocumentFragment`; cap caches and buffers.
- Do not clone large state on idle ticks; use the lightweight schedule and identity helpers in `Core/Session.js` and `Core/Storage.js`.
- Do not add dependencies, Web Workers or external services for small work.
- Do not run the full suite or full benchmark repeatedly while iterating. Run the focused check, then the required final checks once.
- Never present Node VM numbers as browser or live-game performance. Live browser/Bondage Club timing is **NOT TESTED** unless actually measured in the live environment.

## Quick review checklist

- Does the new work run only while the feature is active and the page is visible?
- Does every new listener, timer, observer, animation frame and hook have a matching cleanup path?
- Are DOM updates incremental (reused nodes, changed-only writes) rather than full rebuilds?
- Does any slider or input send commands or save storage before the value is committed?
- Does the change keep required startup bytes unchanged or explain the exact delta?
- Are shared models/executors reused instead of duplicating loops or logic?
- Does the focused performance test or benchmark cover the new risk?

## Completion criteria

- Measured or deterministic evidence exists for the change (bundle bytes, read/write counts, timer/listener/hook counts, focused benchmark or test).
- No new idle work and no leaks; a test covers disable/clear/unmount cleanup.
- Bundle composition is respected (`runtime-1`/`runtime-2` versus lazy control) and the required-startup byte delta is reported.
- `npm run build:bundles`, the relevant tests and `git diff --exit-code -- dist` pass; results are recorded in the task report.
