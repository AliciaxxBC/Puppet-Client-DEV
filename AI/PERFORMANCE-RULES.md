# Performance rules

Goal: keep Puppet Client light while adding features: investigate first, implement efficiently, verify the important effects.
Source of truth: `scripts/build-config.js`, `dist/manifest.json`, performance tests and `Documentation/PERFORMANCE-RESULTS.md`.
Related: [ARCHITECTURE.md](ARCHITECTURE.md), [CODING-STANDARDS.md](CODING-STANDARDS.md), [FEATURE-MAP.md](FEATURE-MAP.md).

## Verified performance architecture

- Manifest v2 delivery has 3 required startup bundles (`bootstrap`, `runtime-1`, `runtime-2`), one optional branding bundle and 18 optional per-control bundles loaded on demand by the loader (`PuppetClientRuntime`, verified cache, deduplicated).
- `Core/Control-Catalogue.js` renders the Control catalogue before any control bundle loads. Opening, hovering or focusing a control requests only that bundle; failures affect only that control.
- Build facts (build ID, bundle count, per-bundle and required-startup bytes) live in [CURRENT-STATE.md](CURRENT-STATE.md) and `../dist/manifest.json`; re-read them after every build and never quote stale numbers.
- Shared complex models and UI helpers live once in `runtime-2` (`Features/Visual-Effects-Shared.js`, `Visual-Effects-UI.js`, `Speech-Rules.js`, `Text-Overlay-Shared.js`, `Blindness-Timer.js`, `Mini-Controls-*.js`, `Interface-Control-*`, `Perception-*`, `Puppet-Size-*`, `Tarot-Cards-Shared.js`) and are reused by executors and lazy workspaces. The Tarot Cards overlay creates at most one ResizeObserver on its root only while open, falls back to one passive window resize listener when unavailable, adds an optional passive `visualViewport` resize listener plus three document capture listeners (keydown, focusin, mousedown) for modal focus containment, and removes all of them with its DOM, style, card listeners and timer on close; the workspace runs one countdown ticker only while an active view is mounted.
- `Core/Storage.js` coalesces only harmless presentation preferences (`setControlSettings`, `setPanelPositions`, 250 ms bounded timer, flushed on hide/pagehide); critical writes are immediate; identical snapshots are skipped.
- `Core/Session.js` uses one owned Mod SDK `ChatRoomCharacterUpdate` hook (priority 0, 30 ms debounce) with a stable 5 s fallback while the hook is active, 2 s polling when the hook is absent and 15 s when the tab is hidden; visible/online triggers immediate recovery.
- `Features/Input-Scrambler-Shared.js`, `Chat-Scrambler-Shared.js` and `Text-Pulses-Shared.js` replace removed controls with local event-driven work. `Features/Speech-Rules.js` uses indexed candidate matching and a bounded 16-entry prepared message cache.
- Full details and historical measurements: `Documentation/PERFORMANCE-OPTIMISATION.md`, `Documentation/PERFORMANCE-RESULTS.md`, `Documentation/PERFORMANCE-BASELINE.md`, `Documentation/PERFORMANCE-BASELINE.json`.

## Rules for new or changed work

1. **Measure or estimate before optimising.** Find the existing hot path and reuse the shared helper. Run `npm run benchmark` or a focused performance test only when the change touches measured paths; record before and after numbers. Do not claim a speedup without a measurement.
2. **No unnecessary always-on work.** Do not add polling, `setInterval`, animation-frame loops, MutationObservers, ResizeObservers, global listeners or DOM scans unless the active feature genuinely needs them. Inactive features must have zero timers, observers, hooks and listeners.
3. **Tie work to activity and visibility.** Install hooks/observers/listeners on activate or first use, and remove them on disable, clear, reconnect, unmount, stop and account detach. Pause or stop animation and pointer work while `document.hidden`; resume on visibility change with `PuppetClientCompat` bounded helpers or existing patterns.
4. **Coalesce and diff.** Batch pointer moves to at most one animation frame (Tunnel Vision / Focus Blur computes one shared plan per frame, writes only changed CSS values, uses a throttled lag timer and stops when settled; reduced-motion handling is preserved). Use existing debounce/throttle helpers; avoid duplicate timers.
5. **Minimise allocations and DOM work.** Reuse rows/nodes (incremental list rendering in Active, Saved Overlays and Text Pulses), reuse bounded node pools with tracked timers, update text/attributes only when values change (signature dedupe in Active Sync), and avoid rebuilding whole trees on each input. Keep slider edits local; commit once on change.
6. **Keep effects local.** Input Scrambler works on `#InputChat` events; Chat Scrambler mutates only local chat rendering with own-write filtering and original-text records; Text Pulses schedules locally. Do not send per-event network packets; send only validated configuration or state changes with revisions/operation IDs.
7. **Keep bundles lean.** No new runtime dependency (zero dependencies). New control code belongs in its lazy `Features/Controls/<Name>.js` bundle; put a module in `runtime-2` only when executors or several controls need it. Do not copy shared helpers into several bundles (for example `Features/Position-Icons.js` stays only in the lazy Position Controller bundle). After `npm run build:bundles`, inspect `dist/manifest.json` for unexpected required-startup growth and check optional bundle deltas.
8. **Bound memory and clean up.** Remove DOM nodes, styles, hooks, listeners, observers, rAF handles and timers on cleanup; restore canvas filters or lent objects in `finally`; clear caches, maps and node pools; keep storage lists inside existing bounds (activity log 80 per tether/240 total, journal cap 400, control history bounded, dedupe cache bounded).
9. **Never trade reliability for speed.** Preserve loader size/hash verification and content caching, manifest validation, sender authentication, revision and operation-ID idempotency, journal/ack persistence, retry/backoff, reconciliation, Safeword and permission gates.

## Verification

- Focused suites: `Tests/PerformanceOptimisation.test.js`, `Tests/PerformanceQA.test.js`, `Tests/GeneralPerformance.test.js`, `Tests/RenderingPerformance.test.js`, `Tests/CursorTrackingPerformance.test.js`, `Tests/InterfacePerformance.test.js`, `Tests/PerceptionPerformance.test.js`, `Tests/PositionPerformance.test.js`, `Tests/PuppetSizePerformance.test.js`, `Tests/TextPulsesPerformance.test.js`, `Tests/TarotCardsPerformance.test.js`, `Tests/TarotCardsResponsive.test.js`.
- `npm run benchmark` runs `scripts/benchmark.js` against Node VM mocks. It measures bundle bytes, mocked startup parse, idle room reads, storage writes and speech workload; it is **not** a live browser or Bondage Club measurement.
- After any source change: `npm run build:bundles`, then compare `dist/manifest.json` bytes against the previous build; `git diff --exit-code -- dist` must pass in CI.
- Live Bondage Club CPU, memory, rendering, frame timing and network behaviour are **NOT TESTED** unless observed in the live game. Never present Node VM numbers as live-game results.

## Review checklist

- [ ] Does the feature do nothing when inactive (no timers, observers, hooks, listeners, scans)?
- [ ] Are hooks/timers/listeners/observers/DOM nodes/styles all removed on disable, clear, unmount, reconnect and detach?
- [ ] Is work event-driven, coalesced and diffed instead of polled or re-rendered?
- [ ] Are shared models/helpers reused instead of duplicated?
- [ ] Is each module in the right bundle (lazy control vs `runtime-2`) with no unexpected required-startup growth?
- [ ] Are there no new dependencies, external services or background loops?
- [ ] Is the verification evidence recorded with exact commands and the live-game limit stated?
