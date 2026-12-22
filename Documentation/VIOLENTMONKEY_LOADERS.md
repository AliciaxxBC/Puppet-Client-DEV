# Puppet Client userscript loaders

## Install once

### Stable loader

Install or replace the Stable userscript:

`https://raw.githubusercontent.com/AliciaxxBC/Puppet-Client/main/Puppet-Client.user.js`

Use only one Puppet Client entry in Tampermonkey or Violentmonkey. Disable older separate controller or listener userscripts. Do not install individual source or bundle files. Stable is a separate repository and is not modified by DEV work.

### Separate Development loader

Install the separate Development userscript from the Development repository:

`https://raw.githubusercontent.com/AliciaxxBC/Puppet-Client-DEV/main/Puppet-Client-DEV.user.js`

- Userscript name: **Puppet Client DEV**.
- `@namespace` and `@homepageURL`: `https://github.com/AliciaxxBC/Puppet-Client-DEV`.
- `@downloadURL` and `@updateURL`: `https://raw.githubusercontent.com/AliciaxxBC/Puppet-Client-DEV/main/Puppet-Client-DEV.user.js`.
- The loader fetches `dist/manifest.json`, bundles and assets only from `https://raw.githubusercontent.com/AliciaxxBC/Puppet-Client-DEV/` (pinned to the resolved `main` commit). It does not fetch code or assets from the Stable repository.
- Console messages and the startup error badge use the `[Puppet Client DEV]` / `Puppet Client DEV` prefix.
- Do not enable the Stable and DEV loaders together on the same page: both register the single `PuppetClient` Mod SDK identity. Disable one in the userscript manager before testing the other.

## Loader versions and compatibility

- Stable file: `Puppet-Client.user.js` (loader 0.18.0, untouched by DEV work).
- Development file: `Puppet-Client-DEV.user.js` (loader 0.23.0, userscript `@version` 0.28.0 follows the application version).
- DEV manifest: format version 2, minimum loader version 0.22.0, runtime contract 1, protocol `PUPPET/1`.
- Loader 0.23.0 derives the optional bundle list and the `loadControl(id)` map from the validated manifest. Only the three required startup bundle paths and the safe optional-bundle path pattern are fixed in the loader. Adding, removing or renaming a control bundle therefore changes `scripts/build-config.js` and the generated manifest only; it does not change `LOADER_VERSION`, `minLoaderVersion` or the userscript.
- The minimum loader version stays `0.22.0` for release 0.28.0 because installed loader 0.22.0 derives optional bundles from the validated manifest and can consume the current 19-bundle manifest. Do not raise it on ordinary application releases; raise it only when an older loader genuinely cannot consume the new manifest.
- `@grant none`, `@run-at document-end`, `@inject-into page`, `@noframes`.
- `@downloadURL` and `@updateURL` both target the main-branch installer. Userscript-manager auto-updates replace the installed DEV userscript in place; users do not uninstall or reinstall it. An older DEV loader (for example 0.21.0, which expects the previous 18-bundle list with the removed controls) that reaches the current manifest fails closed with a minimum-loader incompatibility error (category `incompatible-loader`) and executes nothing until Violentmonkey updates the userscript. Loader 0.22.0 already accepts the current manifest and needs no compatibility update for release 0.28.0.
- No third-party `@require`; Mod SDK 1.2.0 is bundled and loaded first.
- Exactly one branch selector: `CHANNEL = "main"`.
- A page-session guard stops a duplicate loader or application from starting twice.

## Startup sequence

1. Wait for `document.body`.
2. Resolve the current `main` commit SHA from GitHub with a fresh, cache-busted request. If the lookup fails, use cache-busted `main` URLs as before; manifest hashes still reject a mixed build.
3. Load and validate `dist/manifest.json` for that commit:
   - manifest format version 2, channel, application version and build identifier;
   - minimum compatible loader version;
   - runtime contract and protocol versions;
   - the three fixed required startup bundle paths first and in order: `bootstrap.js`, `runtime-1.js`, `runtime-2.js`;
   - only safe optional bundle paths after them: `dist/Puppet-Client.branding.js` or `dist/Puppet-Client.control-<id>.js` where `<id>` matches `[a-z0-9][a-z0-9-]*`, with no unexpected fields, no duplicate paths and contiguous `order` values;
   - the branding bundle `branding.js` must be present;
   - the optional bundle list and the control-id map (`control-<id>.js` -> `<id>`) are derived from the validated manifest, so new control bundles load with the installed loader without an update;
   - exactly one allowed asset: `dist/puppetlogo.png`;
   - positive byte sizes and SHA-256 hashes for every bundle and asset.
   A validated manifest for a pinned commit is cached by commit SHA and reused when the resolved commit has not changed.
4. Download the three required startup bundles (`bootstrap.js`, `runtime-1.js`, `runtime-2.js`) from that commit. Pinned commit URLs are immutable and use normal HTTP caching without cache-busting query strings. Before execution, verify every bundle: UTF-8 byte size, minimum length, no HTML, IIFE wrapper (accepts minified `(()=>{...})();`), and SHA-256.
5. Execute the bootstrap bundle (Mod SDK, then Puppet Client registration). Verify `window.bcModSdk`, the registration API and the registered `PuppetClient` identity.
6. Execute runtime-1 and runtime-2 in dependency order, then verify layers, Tethering registration, panel and the health report. Health must not report ready if an essential module, SDK registration, capability or UI mount is missing.
7. Start the pre-login panel/runtime monitor. Account and room services attach after login when game globals are ready.

## Verified asset caching

- When CacheStorage is available, validated bundles, the branding PNG and pinned manifests are stored under cache `puppet-client-v2`, keyed by content SHA-256 (manifests by commit).
- Cached bundles pass the same size, wrapper/HTML and SHA-256 checks before use. Cached assets are re-hashed as raw bytes. A corrupt or mismatched cache entry is deleted and downloaded again; if the network copy is unavailable, startup fails closed instead of using the corrupt entry.
- CacheStorage unavailability or storage errors are handled safely by falling back to verified network downloads. `window.__PUPPET_CLIENT_REMOTE_LOADER__` exposes `cacheHits`, `cacheMisses`, `manifestCacheHit` and `cacheAvailable`.
- Version checking stays separate from asset download: the ref lookup runs each page load; unchanged commit manifests and content-hashed bundles are reused instead of re-downloaded.

## On-demand UI loading

`window.PuppetClientRuntime` provides:

- `loadControl(id)` — validate the control id against the control-id map derived from the validated manifest, download/verify/cache only that control bundle and execute it once. Concurrent requests share one promise. Network failures can be retried; integrity, manifest and execution failures are permanent for that control only.
- `preloadControl(id)` — trigger `loadControl(id)` for hover/focus preloading; never rejects.
- `loadBranding()` — download and verify the exact `dist/puppetlogo.png` asset plus the small branding bundle, create a local `blob:` URL (data-URI fallback if Blob URLs are unavailable), set `window.PuppetClientBrandingAsset`, then execute the branding bundle once.
- `loadOptionalBundles()` — compatibility helper that loads branding and every control exactly once.
- `getOptionalState()` — optional-load status and loaded paths.

Opening the full panel requests branding once. The Control workspace renders its catalogue from `runtime-2` without loading control implementations; opening a control loads only that control's bundle. Previously loaded controls stay registered and reopen without another download. Integrity/execution failures fail only the affected optional module and show a retry/reload message; core features remain active.

## Execution routes and CSP

Execution uses nonce-authorised inline script when a page CSP nonce exists, then Blob-backed script, then the pinned raw GitHub URL. The loader never uses `eval` or `new Function`. Source fetches need `connect-src` to permit `api.github.com` and `raw.githubusercontent.com`; execution needs an authorised nonce, `blob:`, or the raw GitHub origin under `script-src`.

## Retry and failure handling

- Network requests retry up to three times with bounded exponential backoff (500 ms, 1000 ms, 2000 ms, capped at 4000 ms) and a bounded abort timeout when supported.
- Startup retries up to three times while no source has executed.
- Deterministic manifest/compatibility/integrity rejection is not retried.
- Failures record a structured category (`network`, `manifest`, `incompatible-loader`, `incompatible-runtime`, `protocol`, `integrity`, `execution`, `initialisation`) in `window.__PUPPET_CLIENT_REMOTE_LOADER__`.
- If startup fails, no partial application starts and a dismissible startup error badge explains the reason. A later page load retries normally without reinstalling.

## Publishing and deployment

- `npm run build:bundles` validates `scripts/build-config.js`, refuses stale files in `dist/`, minifies all 19 bundles with esbuild (`scripts/optimise.js`), copies the exact `puppetlogo.png` asset, writes files atomically and emits deterministic manifest v2 (version, build ID, minimum loader, runtime contract, protocol, per-bundle and per-asset size/SHA-256).
- GitHub Actions runs `npm ci`, rebuilds `dist/` and runs `git diff --exit-code -- dist`, then the full test suite.
- GitHub raw content for the pinned commit is the single hosting mechanism. To publish: change source, run `npm run build:bundles`, commit source and regenerated `dist/` including the asset, and push to `main`. Existing installations pick up the manifest/bundles on the next page load; ordinary application releases and control-bundle changes do not change `LOADER_VERSION` or `minLoaderVersion`. Only a genuine loader capability or security change bumps `LOADER_VERSION`, the userscript `@version` with `package.json`, and (when older loaders cannot consume the new manifest) `minLoaderVersion`; Violentmonkey then delivers the repaired loader through `@updateURL`.
- Roll back with a revert or corrective release on `main`; account data is never erased by a rollback.

## Diagnostics

- `window.__PUPPET_CLIENT_REMOTE_LOADER__` — loader state, versions, build ID, commit, cache fields, failure category and error.
- `PuppetClientHealth.report()` / `PuppetClientHealth.format()` — privacy-safe component/capability/storage/feature report.

Real-game boot remains NOT TESTED until exercised in Bondage Club; see `Documentation/LIVE-VERIFICATION.md`.
