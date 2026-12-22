# Compatibility and maintenance guide

Puppet Client is designed to detect, contain and diagnose compatibility failures. It does not guarantee that external changes can never break a feature.

## Version rules

| Version | Where it lives | When to change it |
|---|---|---|
| Loader version | DEV `0.23.0` — `LOADER_VERSION` in `Puppet-Client-DEV.user.js` (Stable `Puppet-Client.user.js` is untouched at loader `0.18.0`) | Only when the installed userscript needs new loader functionality or a security fix. Never for ordinary application releases or control-bundle changes. |
| Userscript `@version` | Header of `Puppet-Client-DEV.user.js` (DEV; Stable `Puppet-Client.user.js` untouched) | Together with `package.json` version so userscript managers offer an update. |
| Application version | `package.json` version → manifest `version` | Every published application release. Does not require a loader reinstall. |
| Manifest format | `MANIFEST_VERSION` in loader and `scripts/build-config.js` | Only when manifest fields change incompatibly; loader and builder must agree. |
| Runtime contract | `RUNTIME_CONTRACT_VERSION` in loader and build config | Only when module globals/contracts change incompatibly. |
| Protocol | `PUPPET/1`, message version `1` in `Transport`, `Puppet-Core`, `Puppeteer-Core`, `Session` | Only for an intentional wire change with a compatibility policy. Do not bump for an app release. |
| Storage schema | `VERSION` in `Core/Storage.js` | Only for an additive, tested account-data migration. |

The manifest's `minLoaderVersion` is the minimum loader that can consume the manifest. Existing installations at or above it load new builds automatically. An older loader shows a clear minimum-loader error; it never executes an incompatible release. For release 0.27.0 the minimum stays at `0.22.0`, because installed loader 0.22.0 can still consume the unchanged 18-bundle manifest. Do not raise it on ordinary application releases; raise it only when an older loader genuinely cannot consume the new manifest.

## Adding or changing a source module

1. Add/edit the file under `Core/`, `UI/` or `Features/`.
2. Add it to the correct bundle and position in `scripts/build-config.js` (`BUNDLES`). `ALLOWED_BUNDLES` and `OPTIONAL_BUNDLES` in the build definition list the bundle paths; control workspaces go in their own `CONTROL_BUNDLES` entry. The loader derives optional bundles and control ids from the validated manifest, so these lists are not hardcoded in the loader. Shared visual-effects/input modules (`Features/Visual-Effects-Shared.js`, `Features/Visual-Effects-UI.js`, `Features/Input-Scrambler-Shared.js`, `Features/Chat-Scrambler-Shared.js`, `Features/Text-Pulses-Shared.js`) live in `runtime-2`; each visual/interaction control bundle contains only its workspace.
3. Respect load order: `Layers`, `Compatibility`, `Contracts`, `Health`, `Activity-Log`, `Control-State`, `Storage`, `Logo`, `Puppeteer-Core`, `Puppet-Core`, `Transport`, `Bond-Engine`; runtime-2 adds Session, Tethering UI, Puppeteer features, `Control-Catalogue` (before Control-Panel), Control/Logs UI, Puppet features, Speech Rules, shared helpers and executors; `branding.js` holds only `Core/Branding.js`; each `control-*.js` holds one `Features/Controls/*.js` module.
4. If the module exposes a shared global API, add or update its contract in `Core/Contracts.js`.
5. Run `npm run build:bundles`, `npm test`, and check `git diff --exit-code -- dist`.
6. Never use one module twice in the same bundle; the builder rejects duplicates, missing modules, unsafe paths and stale `dist/` files.

## Adding a bundle

The loader hardcodes only the three required startup bundle paths and anchored safe patterns for optional bundles, so a compromised manifest cannot redirect execution to an arbitrary URL. Optional bundles must be `dist/Puppet-Client.branding.js` or `dist/Puppet-Client.control-<id>.js` where `<id>` matches `[a-z0-9][a-z0-9-]*`; the manifest must list the three required startup bundles first and in order and must include the branding bundle.

Adding or removing a control bundle is a build-definition change, not a loader change:

1. Add or edit the bundle and modules in `scripts/build-config.js` (`BUNDLES`, `ALLOWED_BUNDLES`, `OPTIONAL_BUNDLES`, `CONTROL_BUNDLES`).
2. Run `npm run build:bundles` to regenerate `dist/` and the manifest, then `npm test`.
3. Do not change `LOADER_VERSION` or `Puppet-Client-DEV.user.js` for an ordinary control-bundle addition. Loader 0.23.0 and later derives optional bundles and control ids from the validated manifest, so installed copies load the new control on demand without a userscript update.
4. `minLoaderVersion` stays `0.22.0` while the manifest bundle list is unchanged, because installed loader 0.22.0 can consume it. Loader 0.22.0 hardcodes the current 18 paths, so a later release that changes the bundle set may set `minLoaderVersion` to `0.23.0` so any not-yet-updated 0.22.0 installation gets a clear compatibility message; loader 0.23.0 and later still need no loader change.

A new required startup bundle, asset type or optional path pattern is a genuine loader capability change. Update the loader, `Tests/Build.test.js` and `Tests/Loader.test.js`, bump `LOADER_VERSION`, and raise `minLoaderVersion` in `scripts/build-config.js` only if older loaders genuinely cannot consume the new manifest. `npm test` fails if the build configuration, committed manifest and loader rules drift.

Prefer adding modules to an existing bundle unless a separate load boundary is truly required.

## Changing the manifest format

1. Update `MANIFEST_VERSION` in both the loader and `scripts/build-config.js`.
2. Update `validateManifest` in both places with strict checks for required, optional, unexpected and duplicate fields.
3. Decide whether old loaders must remain supported. If not, raise `minLoaderVersion` and provide a clear update message.
4. Add tests for valid, missing, unexpected, duplicate and incompatible manifests before merging.
5. Update `Documentation/UPDATE-ARCHITECTURE.md` and this guide.

## Maintaining module contracts

- Contract definitions are in `Core/Contracts.js`; the documentation table is in `Documentation/FEATURE-DEPENDENCIES.md`.
- A required method that is removed or renamed is a contract failure reported by `PuppetClientHealth.report()` with the module and missing member.
- When changing an internal API, update all consumers in the same stage, keep compatibility wrappers where an older caller must still work, and add a regression test.
- Never replace a missing method with a fake success. Fail closed or report degraded.
- `validateInstance("PuppetClientStorage", store)` checks the account-store instance.

## Game and Mod SDK compatibility

- Use `PuppetClientCompat.probe()` to inspect required and optional capabilities.
- Use `PuppetClientCompat.safeCall()` for checked calls to external functions.
- Use `PuppetClientCompat.registerHook(owner, functionName, priority, handler)` for SDK hooks. It rejects duplicate owner/function registrations, wraps callback failures so the game's `next(args)` still runs, and exposes `dispose()`.
- Use `PuppetClientCompat.waitForElement(selector, { timeoutMs })` for a bounded DOM wait; it starts one observer and disconnects on resolution or timeout.
- Feature modules use the composers, which catch install errors and record `active`, `failed` or `stopped`. Optional failures are degraded; essential startup failures make health not ready.
- Do not guess capabilities purely from a game version. Probe actual functions/objects.

## Storage migrations

- `Core/Storage.js` owns schema migration and account validation.
- Migrations must be additive, versioned, deterministic, idempotent and tested with realistic fixtures in `Tests/Migration.test.js`.
- Preserve unknown fields when the schema version is supported. Reject a newer schema without writing or resetting it.
- Before writing migrated data, validate the result. Keep the original record for rollback if synchronisation fails or read-back does not match.
- Never clear a whole account because one optional field is missing.

## Protocol changes

- `PUPPET/1` message version 1 is the current protocol. `Core/Transport.js` exposes `supportedProtocols`, `supportedVersions`, `isCompatible()` and accepted/rejected/malformed counters.
- Unsupported protocol names or message versions are ignored and counted; unknown commands are rejected, not treated as success.
- Sender identity always comes from the game envelope (`ChatRoomMessage.Sender` or `ServerAccountBeep.MemberNumber`); packet-body `from`/`sender` claims are removed.
- A future wire change must define compatibility ranges, negotiation or explicit rejection, update `Transport`, `Puppet-Core`, `Puppeteer-Core`, `Session`, and add old/new combination tests. Do not silently reinterpret an old packet as a new command. Authorization stays enforced from verified relationship state.

## Diagnostics

Call `PuppetClientHealth.report()` or `PuppetClientHealth.format()` in the browser console. The loader also exposes `window.__PUPPET_CLIENT_REMOTE_LOADER__` with `status`, `loaderVersion`, `version`/`activeVersion`, `buildId`, `commit`, `failureCategory` and `error`. The loader writes one concise `Puppet Client health:` summary; `logSummary()` avoids repeating an unchanged summary.

Failure categories: `network`, `manifest`, `incompatible-loader`, `incompatible-runtime`, `protocol`, `integrity`, `execution`, `initialisation`.

## Rollback

Puppet Client does not auto-rollback to an unverified cache. To roll back, use the release procedure in `Documentation/RELEASE-PROCEDURE.md`: revert the bad commit or publish a corrective build on `main`. Users pick it up on the next page load without reinstalling the userscript. Account data is never erased by a rollback.
