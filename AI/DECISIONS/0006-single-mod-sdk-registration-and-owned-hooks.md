# 0006 — Single Mod SDK registration and owned, removable hooks

**Status:** Accepted
**Date:** 2026-12-28
**Values in this record:** at acceptance; current verified values are in [../CURRENT-STATE.md](../CURRENT-STATE.md).

## Context

The addon must intercept Bondage Club functions (messages, room updates, drawing, wardrobe, pose, arousal, etc.) without conflicting with other addons such as BCX or duplicating itself across page loads.

## Decision

- `Core/Vendor-Mod-SDK.js` vendors the official Bondage Club Mod SDK `1.2.0`; `Core/Mod-SDK.js` registers exactly one identity named `PuppetClient` (identity version `1.31.0`) before login, refuses a second registration, and exposes the frozen `window.PuppetClientModSDK.api`. Feature modules reuse that API.
- The bootstrap bundle loads `Core/Vendor-Mod-SDK.js` then `Core/Mod-SDK.js`; feature/runtime modules never call `bcModSdk.registerMod` again.
- Hooks are owned through `Core/Compatibility.js` (`registerHook(owner, functionName, priority, handler)`) or the shared SDK API: they de-duplicate by owner/function, wrap callback errors so `next(args)` still passes through where required, chain via `next`, and return a remover that is called on disable, destroy, logout or module failure.
- Higher-priority/overlapping addon hooks must call `next(args)` when they do not intercept, preserving other addons. Example: `Core/Session.js` owns the single `ChatRoomCharacterUpdate` hook at priority 0 with a 30 ms debounce and 2 s fallback; Puppet Size uses priority-1000 hooks while installed and removes them on destroy; Interface Control installs hooks only while a restriction is active.
- Missing SDK, missing game API or failed hook installation is reported through capability/feature status and fails closed for that feature, not by overwriting game functions.

## Consequences

- Do not directly overwrite game functions; do not install hooks permanently when disabled; do not leave listeners/timers/intervals behind on cleanup.
- Hook changes need `Tests/ModSDK-Integration.test.js` plus the feature tests to verify chaining, order and cleanup.
- Real coexistence with BCX/BC+ and other addons remains **NOT TESTED** in the live game.

## Sources

- [Core/Mod-SDK.js](../../Core/Mod-SDK.js)
- [Core/Compatibility.js](../../Core/Compatibility.js)
- [Core/Session.js](../../Core/Session.js)
- [Documentation/MODSDK-INTEGRATION.md](../../Documentation/MODSDK-INTEGRATION.md)
- [Tests/ModSDK-Integration.test.js](../../Tests/ModSDK-Integration.test.js)
