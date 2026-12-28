# 0002 — Zero runtime dependencies, plain IIFE modules, single build config

**Status:** Accepted
**Date:** 2026-12-28

## Context

The client runs inside Bondage Club's page context with page CSP, no bundler runtime and no server. Keeping the codebase small, inspectable and deterministic matters more than framework convenience.

## Decision

- Maintained source lives in `Core/`, `UI/` and `Features/` as plain browser JavaScript IIFE modules using `"use strict"` and explicit `window` globals (for example `PuppetClientLayers`, `PuppetClientControls`, `PuppetClientPuppeteerFeatures`).
- Runtime dependencies are **zero**. `esbuild` is a dev-only dependency used by `scripts/optimise.js` to minify bundles. Node 20+ built-ins (`node:test`, `node:vm`) provide tests; there is no lint or typecheck script.
- `scripts/build-config.js` is the single source for bundle allow-list, source module order, manifest versions and assets. `scripts/build-bundles.js` validates it, rejects stale extra `dist/` files and writes bundles and `dist/manifest.json` atomically.
- `dist/**` and `dist/manifest.json` are generated; never hand-edit them. `.gitattributes` keeps `dist/**` as LF so byte sizes and SHA-256 hashes match across platforms. Source and regenerated `dist` are committed together.

## Consequences

- Adding a dependency needs a real justification; the default is to reuse existing shared modules (`Core/Compatibility.js`, `Core/Contracts.js`, `Core/Control-State.js`, `Core/Storage.js`, shared `Features/*-Shared.js`).
- New modules must be registered in `scripts/build-config.js` in the correct order and loaded through the existing bundles; adding a control needs a catalogue entry, workspace, executor/shared modules and tests.
- Node files are CommonJS test harnesses; browser source stays dependency-free.

## Sources

- [package.json](../../package.json)
- [scripts/build-config.js](../../scripts/build-config.js)
- [scripts/build-bundles.js](../../scripts/build-bundles.js)
- [Documentation/FILE_INVENTORY.md](../../Documentation/FILE_INVENTORY.md)
- [AI_STATE.txt](../../AI_STATE.txt) section B
