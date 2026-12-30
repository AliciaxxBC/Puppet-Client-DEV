# Known pitfalls

Verified pitfalls only. Each entry states the symptom, the rule and the source to check. Re-check current source before relying on historical notes.
Related: [ARCHITECTURE.md](ARCHITECTURE.md), [CODING-STANDARDS.md](CODING-STANDARDS.md), [COMPATIBILITY-MATRIX.md](COMPATIBILITY-MATRIX.md), [workflows/bug-investigation.md](workflows/bug-investigation.md).

## Repository and documentation

1. **Stale documentation looks authoritative.**
   Historical task sections and older notes keep superseded versions, test counts and bundle sizes: `AI_STATE.txt` sections, `PROGRESS.md` task records, earlier `README.md` performance paragraphs and older Task notes in `Documentation/` describe the state of their own task, not today.
   **Rule:** trust `package.json`, `dist/manifest.json`, `scripts/build-config.js`, the source and the tests. Use [CURRENT-STATE.md](CURRENT-STATE.md) for the verified snapshot and correct maps when facts change.

2. **Hand-edited generated output.**
   `dist/*.js`, `dist/manifest.json` and `dist/puppetlogo.png` are generated; the loader hashes sizes and SHA-256; CI fails if `git diff --exit-code -- dist` is dirty; the build refuses stale extra files in `dist/`; `.gitattributes` forces `dist/**` to LF.
   **Rule:** edit source under `Core/`, `UI/`, `Features/` or `scripts/`, then run `npm run build:bundles` and commit source with regenerated `dist/`.

3. **Line endings on Windows.**
   Tracked text files can appear as CRLF in the working tree while the index is LF (`git ls-files --eol`); `dist/**` must remain LF because hashes depend on bytes.
   **Rule:** do not convert line endings or bypass `.gitattributes`; let the build write `dist/`.

## Loader, build and versions

4. **`TextEncoder.encode` static bug.**
   `TextEncoder` has no static `encode`; constructing an encoder and reading `.encode` from the constructor broke startup ("encoder.encode is not a function", Task 4).
   **Rule:** always use `new TextEncoder().encode(...)` (the loader has `getUtf8Encoder()`). Keep manifest validation, UTF-8 byte size, IIFE-wrapper and SHA-256 checks, and verify loader changes with the mocked-browser tests in `Tests/Loader.test.js`. Source: `Puppet-Client-DEV.user.js`, `AI_STATE.txt` section I.

5. **Version concepts are separate.**
   The version concepts are app/package (and userscript `@version`), DEV loader, Stable loader, manifest format, `minLoaderVersion`, runtime contract, protocol/message version, storage schema, Mod SDK identity and vendored SDK. Verified current values live in [CURRENT-STATE.md](CURRENT-STATE.md).
   **Rule:** never treat them as one version. Do not bump `LOADER_VERSION`, `@version`/package version or `MIN_LOADER_VERSION` for ordinary feature or control-bundle releases. Raise `MIN_LOADER_VERSION` only when an older loader genuinely cannot validate the changed manifest. Source: `scripts/build-config.js` comments, `AI_STATE.txt` section A/E, `Tests/Build.test.js`, `Tests/Loader.test.js`.

6. **Wrong repository or loader.**
   DEV is `AliciaxxBC/Puppet-Client-DEV` with `Puppet-Client-DEV.user.js` and raw DEV `main` URLs. Stable is `AliciaxxBC/Puppet-Client` with `Puppet-Client.user.js` (loader `0.18.0`).
   **Rule:** stay in DEV; never modify the Stable loader or repository; never enable both loaders on one page. Source: `README.md`, `AI_STATE.txt` section A/E.

## Feature wiring and ordering

7. **Feature installer dependency order failure.**
   Runtime-2 once installed the Words executor before Sedate, which threw "Puppet Client Sedate must be installed before the Words executor." during startup (fixed in `0.19.1`).
   **Rule:** declare real dependencies on module definitions (`Features/Executors/Words.js` uses `dependencies: ["sedate"]`), keep `scripts/build-config.js` order (Sedate before Speech Controls and Words; Speech Rules before Speech Controls; Text-Overlay-Shared before the Text Overlay executor; shared models before executors), and let the composers install in dependency order and uninstall in reverse. Do not rely on load order alone for runtime dependencies. Source: `Core/Puppet-Features.js`, `Features/Executors/Words.js`, `AI_STATE.txt` section Q.

8. **Catalogue and workspace metadata drift.**
   `Tests/Build.test.js` asserts exact equality between `Core/Control-Catalogue.js` (id, title, description, keywords for all catalogue controls) and the literals in each `Features/Controls/<Name>.js`. A control bundle may contain only its workspace (plus `Features/Position-Icons.js` for `position-controller`).
   **Rule:** update the catalogue, the workspace, `scripts/build-config.js` (`CONTROL_BUNDLES` and `BUNDLES`) and tests together.

9. **Wrong bundle placement.**
   `Core/Control-Catalogue.js` and `UI/Control-Panel.js` load in `runtime-2`. Each control implementation is a lazy optional `dist/Puppet-Client.control-<id>.js` bundle; required bundles are only bootstrap, runtime-1 and runtime-2.
   **Rule:** keep control workspaces lazy; put a shared pure model in `runtime-2` only when executors or multiple controls need it; never add required startup weight for an optional control.

## Storage and protocol

10. **Storage schema damage.**
    The canonical store is `Player.ExtensionSettings.PuppetClient` (schema 3), synced through `ServerPlayerExtensionSettingsSync`. Migrations are additive from schema 1/2, preserve unknown fields, reject newer unsupported schemas untouched, and roll back failed writes. No authoritative `localStorage` state exists. Legacy `safemode`, `allowPuppeteerSafemode` and `allowForcedSpeech` fields are stripped, not revived.
    **Rule:** never make non-additive schema changes, drop unknown fields, reset data for malformed records, or add a second state store; use existing sections and the durable journal. Source: `Core/Storage.js`, `README.md`, `AI_STATE.txt` section B.7.

11. **Protocol trust mistakes.**
    `PUPPET/1` (`Core/Transport.js`) accepts identity only from the server envelope (`ChatRoomMessage.Sender`, `ServerAccountBeep.MemberNumber`); packet-body sender claims are stripped. Message version must be numeric `1` (string `"1"` is rejected). Unknown protocol/version packets are consumed and counted, not reinterpreted. Hidden room messages and BCX account beeps are both supported with bounded duplicate protection.
    **Rule:** never trust packet-body identity or reinterpret unsupported packets; keep authorisation in `Core/Bond-Engine.js` and `Core/Session.js`, not the GUI. Source: `Core/Transport.js`, `Tests/Protocol.test.js`, `Documentation/UPDATE-ARCHITECTURE.md`.

## UI, hooks and feature invariants

12. **Parallel control state.**
    Control records, revisions, request journal and clear tombstones live in `Core/Control-State.js` and `Core/Storage.js`, coordinated by `Core/Puppet-Core.js`, `Core/Puppeteer-Core.js` and `Core/Session.js`. The Puppeteer persists a requested record before sending and confirms only a matching revision response; Puppet commands are idempotent by operation ID and revision.
    **Rule:** reuse the shared control pipeline; never add a second feature-state store or confirm from a stale response. Source: `Core/Control-State.js`, `Core/Puppet-Core.js`, `Core/Puppeteer-Core.js`.

13. **Blocked-button visual and layering drift.**
    The Interface Control blocked marker uses the exact pink `#FFADF2` via scoped static opaque inset `box-shadow` in `Features/Interface-Control-Marker.js` (Tasks 38–41 settled the colour after earlier attempts). It must not override `background`/`background-image`/`filter`, invert icons or add animation. Stacking order comes only from `Core/Layers.js`: `GAME` < `DISTORTION` < `TUNNEL_VISION` < `BLINDNESS` < `WORDS` < `WATERMARK` < `TEXT_PULSES` < `PANEL` < `MINI_WINDOWS` < `TEXT_OVERLAY` < `POPUP` < `TYPE_OVERLAY` < `ERROR_BADGE`. The watermark stays below the panel and Text Overlay above it.
    **Rule:** use shared `--pc-*` tokens/classes, scope CSS, render untrusted text with `textContent`, and take layer values from `PuppetClientLayers`. Source: `Features/Interface-Control-Marker.js`, `Core/Layers.js`, `README.md`.

14. **Unowned, unchained or uncleaned hooks.**
    There is one Mod SDK identity, `PuppetClient`. `Core/Compatibility.js` `registerHook(owner, functionName, priority, handler)` owns and deduplicates hooks (errors pass through to `next`); `Core/Session.js` owns `ChatRoomCharacterUpdate` and falls back to 2 s polling without overwriting the game function when the hook is unavailable; BCX-compatible overlaps use priority-100 wrappers that call `next(args)` while passive. Perception's `DrawArousalMeter` redirect uses `Number.MAX_SAFE_INTEGER`; Puppet Size hooks use priority `1000` (observer `900`).
    **Rule:** never overwrite game functions or register a second Mod SDK identity; dispose every hook on cleanup; keep hooks inert while a feature is off; restore lent objects in `finally`. Source: `Core/Compatibility.js`, `Core/Session.js`, `Documentation/MODSDK-INTEGRATION.md`, `Documentation/COMPATIBILITY.md`.

15. **Perception touching real player state.**
    Perception is a local-only shadow illusion: it never modifies `Player.Appearance`, `ActivePose`, `PoseMapping` or server state and sends no fabricated appearance/pose packets. Shadow draws restore lent fields (`ArousalSettings`, `ArousalZoom`, `AllowItem`, `ID`, `MemberNumber`, `Status`, `StatusTimer`) in `finally` and never lend height/pose fields. Blocked buttons stay visually normal white locally.
    **Rule:** keep all Perception effects local to the Puppet's screen and preserve the real character and server state. Source: `README.md`, `Features/Perception-Presentation.js`, `Documentation/PERCEPTION-RESEARCH.md`.

16. **Puppet Size regressions.**
    Puppet Size uses Echo Clothing Ext's shared Height Adjustment group `额外身高_Luzi` with 24 items from −150 to +80 cm in 10 cm steps (adopts Echo's 8 originals and preserves `缩小地上`/`缩小浮空`). There is no separate `PuppetClient_Height` group (superseded in Tasks 56–58). `Features/Puppet-Size-Shared.js` (`HEIGHT_ASSETS`, `zoomModifier`) is the only mapping; priority-1000 `CharacterAppearanceGetCurrentValue` and `CharacterAppearanceSetHeightModifiers` hooks coordinate to apply once; priority-900 `CharacterLoadCanvas` observes/asserts. **Receiver bootstrap (Task 67):** the wardrobe's 5 hooks and the lookup/height receiver hooks must install at runtime-2 module load (before login) so BC's `GameStart` `AssetLoadAll` reset, login appearance load and first room sync resolve/render the shared item before the executor composes; the controller must adopt those hooks without duplicates, add only the observer and remove all installed hooks (up to 8) on destroy (re-arm performs one quiet local refresh for a worn recognised item). Never move receiver hook installation back behind post-login compose. Stock and Echo-only receivers stay native (no native representation for ratios below 0.90 or above 1.00). Task 60 removed the standalone Echo receiver addon because it is not the desired distribution model; do not re-add it.
    **Rule:** keep the shared group, single modifier table and pre-login receiver bootstrap; check `Documentation/PUPPET-SIZE.md` before touching wardrobe, height hooks or receiver behaviour. Source: `Features/Puppet-Size-Shared.js`, `Features/Puppet-Size-Wardrobe.js`, `Features/Puppet-Size-BC.js`, `AI_STATE.txt` top section.

17. **Reintroducing removed features.**
    Removed and test-guarded: Safemode and its permission UI/fields; old profile-menu integration and old Synchronisation UI; Perception `Both` option; Attention Spotlight, Key Confusion and Input Delay controls; standalone Echo receiver addon.
    **Rule:** do not restore these without an explicit task and deliberate test updates. Guards live in `Tests/Bond-Engine.test.js`, `Tests/Persistence.test.js`, `Tests/Loader.test.js`, `Tests/FeatureRegression.test.js`, `Tests/Perception.test.js`, `Tests/Build.test.js` and related suites.

## Verification limits

18. **Mistaking Node VM tests for live game verification.**
    Every automated test runs in Node (`node:test` + `node:vm`) with mocked DOM, game APIs and Mod SDK. There is no live Bondage Club, BCX, BC+, Echo, browser-layout or two-account verification here.
    **Rule:** never claim live behaviour from tests or a successful build. Report live checks as **NOT TESTED** and list what still needs live observation (`Documentation/LIVE-VERIFICATION.md`).

19. **Toolchain assumptions.**
    Node >= 20 is required (verified locally: Node v26.15.1, npm 11.21.3), the session shell is Git Bash on Windows, there is no lint or typecheck script, and `npm test` lists every test file explicitly in `package.json` (count in `CURRENT-STATE.md`). New test files must be added to that `test` script, which the lead owns during parallel work.
    **Rule:** use `node --check <file>` for syntax, `node scripts/check-ai-infra.js` for AI infrastructure checks, and never assume a new test file runs automatically.

## Agent workflow

20. **Worker scope or Git overreach.**
    In Task 61 a spawned worker wrote files outside its assigned ownership (including lead-owned `AGENTS.md`), committed to the task branch, merged to `main` and pushed while the lead was still working. Worker reports can describe work they did not own or were not allowed to do.
    **Rule:** workers never run Git write commands (`add`, `commit`, `checkout`, `switch`, `merge`, `push`, `stash`); only the lead commits, merges and pushes. After any worker run, the lead verifies `git branch --show-current`, `git status`, `git log --oneline -5` and the changed-file list against ownership, then inspects the actual diff before continuing or trusting a report. Source: `PROGRESS.md` Task 61; `AI/workflows/swarm-execution.md`.
