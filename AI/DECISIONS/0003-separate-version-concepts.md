# 0003 — Separate version concepts

**Status:** Accepted
**Date:** 2026-12-28
**Values in this record:** at acceptance; current verified values are in [../CURRENT-STATE.md](../CURRENT-STATE.md).

## Context

Several independent compatibility contracts ship in one repository. Treating them as one version caused confusion about when userscript reinstall, manifest checks, wire compatibility or storage migration is required.

## Decision

Keep these versions separate and never treat them as interchangeable:

| Concept | Value at acceptance (2026-12-28) | Owner |
|---|---|---|
| Application / userscript `@version` | `0.40.0` | `package.json`, manifest `version`, `Puppet-Client-DEV.user.js` header |
| DEV loader | `0.23.0` | `LOADER_VERSION` in `Puppet-Client-DEV.user.js` |
| Stable loader (untouched) | `0.18.0` | `Puppet-Client.user.js` |
| Manifest format | `2` | loader, `scripts/build-config.js` |
| Minimum loader | `0.22.0` | `dist/manifest.json`, `scripts/build-config.js` |
| Runtime contract | `1` | loader, build config, `Core/Health.js` |
| Protocol | `PUPPET/1`, message version `1` | `Core/Transport.js`, Session, cores |
| Storage schema | `3` | `Core/Storage.js` |
| Mod SDK identity | `PuppetClient` `1.31.0` (SDK `1.2.0`) | `Core/Mod-SDK.js`, `Core/Vendor-Mod-SDK.js` |

- An application release bumps the application version and rebuilds `dist`; it does not change the loader version or `minLoaderVersion`.
- A loader version bump is for genuine loader capabilities or security fixes and is paired with tests and, only when required, `minLoaderVersion`.
- Protocol and storage schema bump only for intentional, tested compatibility changes with an explicit migration/negotiation policy.

## Consequences

- `Tests/Loader.test.js` and `Tests/Build.test.js` enforce `@version`/package version parity and loader/build-config agreement.
- Docs that show an older value are stale; check `package.json`, `dist/manifest.json`, `Core/Storage.js` and loader constants before trusting a number.

## Sources

- [Documentation/COMPATIBILITY.md](../../Documentation/COMPATIBILITY.md)
- [Documentation/UPDATE-ARCHITECTURE.md](../../Documentation/UPDATE-ARCHITECTURE.md)
- [scripts/build-config.js](../../scripts/build-config.js)
- [Core/Mod-SDK.js](../../Core/Mod-SDK.js)
- [Core/Storage.js](../../Core/Storage.js)
