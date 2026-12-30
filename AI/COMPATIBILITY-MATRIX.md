# Compatibility Matrix — Boundaries, Versions and Verification

Purpose: show which compatibility boundaries exist, what must stay true, and what is actually verified. Keep this file aligned with source, `../package.json`, `../dist/manifest.json` and `../scripts/build-config.js`. Detailed rules live in `../Documentation/UPDATE-ARCHITECTURE.md`, `../Documentation/COMPATIBILITY.md`, `../Documentation/LIVE-VERIFICATION.md` and `../Documentation/RELEASE-PROCEDURE.md`.

## 1. Version concepts are separate

| Concept | Owner | Rule |
|---|---|---|
| Loader version | `../Puppet-Client-DEV.user.js` (`LOADER_VERSION`) | Changes only for real loader capability changes; the Stable loader is untouched. |
| Userscript/package/app version | `../package.json`, userscript `@version`, manifest `version` | Userscript test asserts `@version` equals package version. |
| Manifest format | loader, `../scripts/build-config.js` | Change only with loader + tests + docs. |
| Minimum loader | manifest `minLoaderVersion`, build config | Keep while manifest shape is unchanged; never raise for ordinary features. |
| Runtime contract | build config, loader, Health/Contracts | Internal module interface generation. |
| Protocol | Transport, Session, Puppet/Puppeteer cores | Sender identity only from server envelope; unsupported versions rejected/counted, never reinterpreted. |
| Storage schema | `../Core/Storage.js` | Additive migrations only; preserve unknown fields; reject newer unsupported schemas untouched. |
| Mod SDK identity / vendored SDK | `../Core/Mod-SDK.js`, `../Core/Vendor-Mod-SDK.js` | One registration named `PuppetClient`; reuse `PuppetClientModSDK.api`. |
| Build ID | generated `../dist/manifest.json` | First 16 hex of SHA-256 over ordered bundle/asset `path:sha256` lines; never hand-edit `dist/`. |

Verified current values live in one place: [CURRENT-STATE.md](CURRENT-STATE.md). Read them there or from source/`dist/manifest.json` before a release; do not copy them into other documents. Never treat these as one version. An ordinary application or control-bundle release does not bump the loader or `minLoaderVersion`; a loader change is a deliberate, tested event (see `../Documentation/RELEASE-PROCEDURE.md`).

## 2. Compatibility boundaries

| Boundary | Requirement | How it is checked | Live status |
|---|---|---|---|
| Loader ↔ manifest | Manifest v2 fields, 3 fixed required startup bundles first/in order, safe optional `branding.js` / `control-<id>.js` paths, unique paths, contiguous order, positive bytes, SHA-256, one `dist/puppetlogo.png` asset; derived optional/control lists. | `../Tests/Loader.test.js`, `../Tests/Build.test.js`, CI `git diff --exit-code -- dist`. | Real browsers/userscript managers/CSP: **NOT TESTED**. |
| Build ↔ source | `../scripts/build-config.js` is the single definition; no missing/duplicate/unsafe/extra modules; no stale extra `dist/` files; deterministic manifest `buildId`; `dist/** -text` LF rule. | `npm run build:bundles`, `Tests/Build.test.js`, CI workflow. | Fully checked locally/CI (Node only). |
| Runtime contracts | Modules validate required globals/methods via `Core/Contracts.js`; missing member names the module; no fake fallbacks. | `Tests/Contracts.test.js`, `Tests/Health.test.js`, `Tests/FeatureRegression.test.js`. | Mocked environment only. |
| Game APIs | Bondage Club globals/functions/DOM accessed through `Core/Compatibility.js` capability checks; missing capability reports `unsupported`/`degraded`; no assumption that functions/HTML exist. | Compatibility/feature tests with mocked game; read-only source checks recorded in docs. | Real BC behaviour/DOM: **NOT TESTED**. |
| Mod SDK | Official vendored Mod SDK; one registration `PuppetClient` before login; hooks owned and removable; callback errors still chain `next(args)`; Session owns priority-0 `ChatRoomCharacterUpdate`. | `Tests/ModSDK-Integration.test.js` (real vendored SDK), `Tests/Session-Reconcile.test.js`, `Tests/Compatibility.test.js`. | Real SDK in live game: **NOT TESTED**. |
| BCX / BC+ addons | Coexist by chaining through Mod SDK priority hooks; Interface Control uses priority 100 for overlap gates and calls `next(args)` while unblocked; Perception restores borrowed state in `finally`; never overwrite game functions directly. | Feature hook tests and mocks; docs note priority overlap. | Real BCX/BC+ coexistence: **NOT TESTED**. |
| Echo Clothing Ext | Puppet Size integrates into Echo's existing `额外身高_Luzi` group (24 height items); Echo's 8 originals + `缩小地上`/`缩小浮空` preserved; Echo optional, no runtime dependency; Puppet Client receiver hooks and all 24 assets start at runtime-2 load (pre-login, surviving GameStart `AssetLoadAll` and login/first room sync before compose); the executor adopts the hooks without duplicates, adds only the observer and removes all installed hooks (up to 8) on destroy; live R135 sends `{ Group, Name }` via `ServerBundledItemFromAppearanceItem` and drops it where `AssetGet` returns null (Puppet Client receivers resolve all 24; Echo-only receivers resolve Echo's 8 originals but stay native with Echo's dead R135 height hook and drop the 16 PC-added names; stock receivers drop all 24; native `Height` spans only 0.900..1.000); public server reference accepts/persists arbitrary bundles (live server retention NOT TESTED); receivers that need extended heights require Puppet Client; standalone Echo receiver addon was removed (Task 60) and must not be reintroduced. | `Tests/PuppetSize.test.js`, `PuppetSizeMultiplayer` (incl. fast-path repair, R135 bundle-conversion model, pre-login receiver bootstrap, login/relogin and fail-closed tests), `PuppetSizePerformance`, `PuppetSizeUI` with mocked BC/Echo hooks. | Real Echo/BC/BCX/BC+ rendering, two-account visibility and live server retention: **NOT TESTED**. |
| Storage | Schema 3; additive migration from 1/2; preserve unknown fields; reject newer schema untouched; verified write/read-back/rollback; no authoritative localStorage; critical writes immediate, presentation prefs coalesced 250 ms. | `Tests/Persistence.test.js`, `Tests/Migration.test.js`, `Tests/StorageCoalesce.test.js`. | Real `ServerPlayerExtensionSettingsSync`: **NOT TESTED**. |
| Protocol | `PUPPET/1` message version 1; strict type checks (`"1"` rejected); envelope sender only; unsupported packets consumed/counted; `to`/`messageId` routing; dedupe bounded; journal retries bounded. | `Tests/Protocol.test.js`, `Tests/Connectivity.test.js`, `Tests/Bond-Engine.test.js`. | Live room/beep delivery and two accounts: **NOT TESTED**. |
| Feature isolation | Optional feature failure reports `degraded`/`failed` and does not break unrelated features; dependencies installed first (`Puppet-Features` topological order); cleanup reverse order. | `Tests/FeatureInstaller.test.js`, `Tests/FeatureRegression.test.js`. | Mocked only. |
| UI / DOM | `textContent` for player text (no `innerHTML`); shared scoped tokens/classes from `Core/Puppeteer-Core.js`; centralized `Core/Layers.js` priorities; responsive breakpoints and `prefers-reduced-motion`; incremental DOM reuse. | UI/feature UI tests in Node VM; visual review only if explicitly performed. | Real game layout/browser visuals: **NOT TESTED**. |
| Deployment | Push to DEV `main`; CI rebuilds, checks `git diff --exit-code -- dist`, validates AI infrastructure, runs `npm test`; raw GitHub serves committed files from pinned commit; no force-push, no Stable repo changes. | `.github/workflows/bond-engine.yml`, `../Documentation/RELEASE-PROCEDURE.md`, release check script. | Raw GitHub URL verification is manual. |

## 3. Environment and limits

- Runtime: plain browser JavaScript IIFE modules; zero runtime dependencies; esbuild is a dev dependency only. Node `>= 20` for build/tests (CI uses Node 22; local workspace Node 26.15.1 at verification time).
- Loader requires page `connect-src` for `api.github.com` / `raw.githubusercontent.com` and a working injection route (nonce, Blob URL or raw GitHub script); strict CSP can block startup.
- `crypto.subtle` and `TextEncoder` require a secure context (BC runs on HTTPS). Always construct `new TextEncoder()`; there is no static `TextEncoder.encode`.
- GitHub API ref lookup is unauthenticated and rate-limited; the loader falls back to cache-busted `main` URLs, still protected by manifest SHA-256/size checks and one-commit fetching.
- Client-side trust limit: each player controls their browser/userscript and can bypass local checks; checks are consensual control, not a server-enforced security boundary.
- Node VM tests use mocked game/DOM/SDK/network objects. They are not a browser and do not prove live Bondage Club behaviour.

## 4. Do-not-break checklist

- Do not edit `../dist/*` or `../dist/manifest.json` by hand; rebuild with `npm run build:bundles`.
- Do not add/remove/rename required bundles, change manifest field shape, or change optional path rules without updating loader + build config + tests + docs together.
- Do not bump `LOADER_VERSION` / `minLoaderVersion` / `package.json` version for ordinary feature/control work; do not conflate version concepts.
- Do not touch `../Puppet-Client.user.js` (Stable) or the `AliciaxxBC/Puppet-Client` repository.
- Do not change protocol fields, sender identity source, storage schema non-additively, or authorization placement (engine/Session, not GUI).
- Do not reintroduce removed features (Safemode, old profile integration/Synchronisation UI, retired Perception `both`, Attention Spotlight/Key Confusion/Input Delay, standalone Echo receiver addon).
- Do not claim live verification from tests/builds; label live Bondage Club/BCX/BC+/Echo checks **NOT TESTED** unless observed.

## 5. Reference documents

- [../Documentation/UPDATE-ARCHITECTURE.md](../Documentation/UPDATE-ARCHITECTURE.md) — ten compatibility boundaries, failure taxonomy, recovery.
- [../Documentation/COMPATIBILITY.md](../Documentation/COMPATIBILITY.md) — maintenance guide, module/bundle/storage/protocol changes.
- [../Documentation/LIVE-VERIFICATION.md](../Documentation/LIVE-VERIFICATION.md) — live checks still required.
- [../Documentation/RELEASE-PROCEDURE.md](../Documentation/RELEASE-PROCEDURE.md) — release checklist, publish verification, rollback.
- [../Documentation/MODSDK-INTEGRATION.md](../Documentation/MODSDK-INTEGRATION.md) — SDK registration, hook ownership, fallbacks.
- [../Documentation/FEATURE-DEPENDENCIES.md](../Documentation/FEATURE-DEPENDENCIES.md) — per-feature dependency map.
