# 0001 — Loader-verified manifest v2 bundle delivery

**Status:** Accepted
**Date:** 2026-12-28
**Values in this record:** at acceptance; current verified values are in [../CURRENT-STATE.md](../CURRENT-STATE.md).

## Context

Puppet Client is one Bondage Club userscript installed once by each player. Application releases and control bundles must reach installed users without reinstalling or editing the userscript, while still ensuring one coherent, unmodified release is executed from raw GitHub.

## Decision

- `Puppet-Client-DEV.user.js` is the permanent DEV loader. On every page load it resolves the current `main` commit, downloads `dist/manifest.json` from that pinned commit, validates manifest version 2 and every bundle/asset entry (paths, order, byte size, SHA-256), then executes only the required startup bundles: `bootstrap`, `runtime-1`, `runtime-2`.
- Optional bundles are limited to `dist/Puppet-Client.branding.js` and `dist/Puppet-Client.control-<id>.js` with `<id>` matching a strict safe pattern; the loader derives the optional and control bundle lists from the validated manifest. No arbitrary URLs or mixed-commit builds are allowed.
- Verified bundles and assets are cached by content hash and re-verified before use; network failures retry with bounds; integrity, manifest, compatibility or execution failures fail closed with a structured category and visible badge.
- `scripts/build-config.js` is the single build definition; `npm run build:bundles` generates minified bundles, the exact logo asset and the deterministic manifest. CI rebuilds and checks `git diff --exit-code -- dist`.
- Adding, removing or renaming a control bundle is a build-definition change, not a loader change. Only a new required bundle, asset type or path pattern needs loader changes and a loader version bump.

## Consequences

- Users get application and control updates on next page load; the Stable `Puppet-Client.user.js` stays untouched in this repository.
- `minLoaderVersion` (value at acceptance `0.22.0`) exists only to stop loaders that cannot consume the manifest; do not raise it for ordinary releases.
- Loader changes require mocked-browser tests in `Tests/Loader.test.js`; loader/build drift is caught by `Tests/Build.test.js`.

## Sources

- [Puppet-Client-DEV.user.js](../../Puppet-Client-DEV.user.js)
- [scripts/build-config.js](../../scripts/build-config.js)
- [Documentation/UPDATE-ARCHITECTURE.md](../../Documentation/UPDATE-ARCHITECTURE.md)
- [Documentation/RELEASE-PROCEDURE.md](../../Documentation/RELEASE-PROCEDURE.md)
- [Tests/Build.test.js](../../Tests/Build.test.js)
