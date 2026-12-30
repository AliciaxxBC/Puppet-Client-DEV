---
name: bc-compatibility
description: "Use when a change touches Bondage Club game functions, DOM, Mod SDK hooks, BCX or BC+ addons, Echo Clothing Ext integration or version-dependent behaviour; keeps compatibility checks capability-based and fail-closed."
metadata:
  category: engineering
---

# Bondage Club compatibility

## When to use

- Adding or changing Mod SDK hooks, game function calls, global reads, game DOM selectors, or appearance, wardrobe, pose and audio integration.
- Working with addon interactions (BCX, BC+, Echo Clothing Ext) or investigating a version-dependent pathway.

## Ground rules

- Bondage Club is external and can change. Probe actual capabilities; never guess behaviour from a version string.
- Use `Core/Compatibility.js`: `probe(requiredNames)`, `describeCapability`, `safeCall(target, method, args)`, `registerHook(owner, functionName, priority, handler)` and `waitForElement(selector, { timeoutMs })`. Feature states are `available`, `initialising`, `active`, `degraded`, `unsupported`, `failed` and `stopped`.
- `registerHook` is owned and de-duplicated per owner/function, wraps callback errors so `next(args)` still runs, and returns `{ installed, reused, dispose() }`.
- `Core/Session.js` uses the direct frozen `PuppetClientModSDK.api.hookFunction` for its single `ChatRoomCharacterUpdate` hook (priority 0, 30 ms debounce, remover on stop) because the Compat error wrapper can call `next` twice after a post-next throw. Follow that pattern when a hook must call `next` before risky code.
- One Mod SDK identity only: `Core/Mod-SDK.js` registers `PuppetClient` once before login using the vendored SDK in `Core/Vendor-Mod-SDK.js` (current versions in `AI/CURRENT-STATE.md`). Feature modules reuse `window.PuppetClientModSDK.api`; never register again.
- Fail closed. A missing required API or target gives an honest `unsupported`/`degraded` state with a clear reason. Never substitute fake success, swallow errors or overwrite game functions.

## Hook and API patterns

- Keep the remover or dispose handle and call it on disable, clear, unmount, reconnect and stop. Prefer installing hooks only while a feature is active: Interface Control has 0 hooks when idle and at most 20 active; Perception hooks are conditional; Puppet Size installs 5 wardrobe + optional lookup + height receiver hooks at runtime-2 load (pre-login); the controller adds the observer and removes all installed hooks (up to 8) on destroy.
- Pass through `next(args)` for unrelated calls and preserve arguments, `this`, return values and errors. Blocking hooks (Interface Control, Position Lock) run at priority 100 and call `next` while unblocked so BCX/BC+ hooks chain. Puppet Size uses priority-1000 hooks and a priority-900 `CharacterLoadCanvas` observer. Perception uses priorities 10 and 0, `Number.MAX_SAFE_INTEGER` for the self-meter redirect, and chat handler priority 320.
- Do not hook paths you do not need. Interface Control deliberately leaves `ChatRoomLeave` unhooked so kicks and Safeword relocation still work. Position Lock lets null or empty pose resets through.
- Re-check API existence at install time and guard calls with `safeCall` or explicit `typeof` checks. Handle missing DOM with bounded waits, not infinite loops.
- Verify game source facts read-only against the live or upstream source and record the commit or revision in docs. Do not copy upstream code or assets (licences differ).

## Addon compatibility

- BCX/BC+: expect other hooks at other priorities. Blocking hooks chain when unrestricted and existing addon hooks must keep working while Puppet Client is inactive. Interface Control markers use the shared exact `#FFADF2` inset fill and leave the BC button shape, background, icon and text intact.
- Echo Clothing Ext: Puppet Size uses Echo's shared Height Adjustment group `额外身高_Luzi` (`Features/Puppet-Size-Shared.js`, `Puppet-Size-Wardrobe.js`, `Puppet-Size-BC.js`, `Executors/Puppet-Size.js`). It adopts Echo's 8 original assets, preserves `缩小地上`/`缩小浮空`, adds the other 16 of the 24 height items, reconciles Echo-late duplicates and uses one `zoomModifier` mapping. Do not create a separate `PuppetClient_Height` group and do not reintroduce a standalone Echo receiver addon (removed in Task 60). The wardrobe/lookup/height receiver hooks install at runtime-2 load (before login) so receivers resolve and render after `AssetLoadAll`/login/first sync; the controller adopts them without duplicates. Stock and Echo-only receivers stay native (no native representation for ratios below 0.90 or above 1.00).
- Perception stays local-only on the Puppet's screen. Never modify `Player.Appearance`, `ActivePose`, `PoseMapping`, `ArousalSettings`, `AudioSettings` or server state. Restore lent fields in `finally` and redirect only a shadow `args[0]` for the real self-meter.
- Version-specific behaviour must be modelled and tested with mocks. Example: live R135 `CharacterAppearanceGetCurrentValue` has zero callers while legacy BC <= R130 clamps height lookup; `ForceFullHeight` stays 1. Mark modelled legacy behaviour as inferred, not live-verified.

## Investigation method

1. Read `Documentation/COMPATIBILITY.md`, `Documentation/UPDATE-ARCHITECTURE.md`, `Documentation/MODSDK-INTEGRATION.md`, `Documentation/LIVE-VERIFICATION.md` and `AI/COMPATIBILITY-MATRIX.md`.
2. Search `Core/` and `Features/` for the function, hook or DOM id to see every owner and priority before adding another.
3. Check `Core/Contracts.js` and `Core/Health.js` implications; add capability probes or contract entries where required.
4. Add or update mocked tests: SDK hook chains, missing API/target/remover fallbacks, throw and debounce behaviour, cleanup, old/new combinations. Run focused tests, then `npm run build:bundles`, full `npm test` and `git diff --exit-code -- dist`.
5. Update `Documentation/COMPATIBILITY.md`, `MODSDK-INTEGRATION.md` or `FEATURE-DEPENDENCIES.md` when hooks or assumptions change.

## Common mistakes

- Assuming a BC function exists or that a version number implies behaviour; hardcoding DOM ids without fallback or reporting.
- Installing hooks that never get removed, or overwriting a game function directly instead of using an owned SDK hook.
- Blocking calls without calling `next` when unrestricted, which breaks BCX/BC+ or game recovery flows.
- Adding a second Mod SDK registration or overwriting another mod's hook; changing native height or pose fields instead of the feature's own contract.
- Copying Echo or BC assets or source; claiming live compatibility from mocks.

## Completion criteria

- Capability probes and feature states cover missing APIs. Hooks are owned, correctly prioritised, pass through correctly and are removed in every cleanup path.
- Addon and version-sensitive paths have mocked coverage. Docs record verified source facts and keep unverified live behaviour **NOT TESTED**.
- Build, focused tests, full tests and the dist check pass.
