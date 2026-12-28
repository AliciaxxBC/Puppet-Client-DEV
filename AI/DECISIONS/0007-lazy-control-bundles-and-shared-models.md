# 0007 — Lazy per-control bundles with shared runtime-2 models and mini controls

**Status:** Accepted
**Date:** 2026-12-28
**Values in this record:** at acceptance; current verified values are in [../CURRENT-STATE.md](../CURRENT-STATE.md).

## Context

The addon had grown to a large mandatory startup payload. Every player loads the same client, often only to use a few controls, and Bondage Club startup performance matters.

## Decision

- Required startup is limited to three bundles: `bootstrap` (vendored SDK + registration), `runtime-1` (core modules: Layers, Compatibility, Contracts, Health, Activity-Log, Control-State, Storage, Logo, Puppeteer-Core, Puppet-Core, Transport, Bond-Engine) and `runtime-2` (Session, tethering/control/active/logs UI, control catalogue, mini controls runtime, feature composers, shared models/UI and all puppet executors).
- Branding (`Core/Branding.js` + verified PNG asset) and each catalogue control (`Features/Controls/<Name>.js` in its own `dist/Puppet-Client.control-<id>.js`) are optional bundles loaded on demand by `PuppetClientRuntime` when a control is opened, hovered or preloaded. `Core/Control-Catalogue.js` in `runtime-2` provides metadata so the Control workspace renders before any implementation loads.
- Shared pure models and UI helpers (`Features/*-Shared.js`, `Features/Visual-Effects-UI.js`, shared modules for visual effects, interaction, interface control, perception, Puppet Size, speech rules, timed blindness) live in `runtime-2` and are reused by executors and lazy workspaces instead of being duplicated per bundle.
- Universal Pinned Mini Controls runtime (`Features/Mini-Controls-*.js`) lives in `runtime-2`; each control workspace supplies its compact mini definition and communicates through the shared `PuppetClientMiniShared` bus and existing control APIs. Minis and the Active workspace stay event-driven (no polling loops, timers, observers or DOM scans in the runtime).
- Performance work reuses existing shared systems (`Features/Speech-Rules.js` indexes/cache, storage write coalescing, rAF-coalesced pointer tracking, bounded timers/node pools, incremental DOM reuse) and is measured with `npm run benchmark` and focused `*Performance*.test.js` tests.

## Consequences

- Adding a control adds one lazy bundle plus shared/executor modules in `runtime-2`; keep required startup bytes stable unless justified and report size deltas.
- The DEV loader (0.23.0 at acceptance) loads new control bundles from the manifest automatically; `LOADER_VERSION` is not bumped for ordinary control additions.
- Do not add polling, timers, observers or global listeners just to keep state in sync; use existing events/buses. Full benchmark/live-browser timings remain mock-based; live game performance is **NOT TESTED**.

## Sources

- [scripts/build-config.js](../../scripts/build-config.js)
- [Core/Control-Catalogue.js](../../Core/Control-Catalogue.js)
- [UI/Control-Panel.js](../../UI/Control-Panel.js)
- [Documentation/PERFORMANCE-OPTIMISATION.md](../../Documentation/PERFORMANCE-OPTIMISATION.md)
- [Documentation/PERFORMANCE-RESULTS.md](../../Documentation/PERFORMANCE-RESULTS.md)
