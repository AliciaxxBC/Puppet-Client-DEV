/* Puppet Client Puppet Size — Bondage Club appearance adapter.
 *
 * Verified against upstream Bondage Club master (2026-12-27):
 * - Height assets H0900..H1000 use ZoomModifier 0.90..1.00 (labels 155..175 cm).
 * - CharacterAppearanceSetHeightModifiers(C) computes C.HeightModifier and
 *   C.HeightRatioProportion, then sets C.HeightRatio from the Height item (or
 *   ForceFullHeight). CharacterRefresh(C, false, false) runs it and rebuilds
 *   the character canvas locally without a server update.
 * - DrawCharacter uses C.HeightRatio for visual scaling. HeightModifier and
 *   HeightRatioProportion control vertical offset and are never changed here.
 *
 * This adapter installs one Mod SDK hook on CharacterAppearanceSetHeightModifiers
 * only while a nonzero Puppet Size lock is enforced, adds the requested delta to
 * the Player's freshly computed HeightRatio after inner hooks, and removes the
 * hook on unlock, clear or destroy. No timers, polling, observers or network
 * traffic are used.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const SHARED = ROOT.PuppetClientPuppetSizeShared || null;
  if (!SHARED || typeof SHARED.sanitise !== "function" ||
      !Number.isFinite(SHARED.MIN_VISUAL_RATIO) ||
      !Number.isFinite(SHARED.MAX_VISUAL_RATIO) ||
      !Number.isFinite(SHARED.RATIO_PER_CM)) {
    console.error("[Puppet Client Puppet Size] Shared model is unavailable.");
    return;
  }
  const HOOK_NAME = "CharacterAppearanceSetHeightModifiers";
  const HOOK_PRIORITY = 1000;
  const MIN_RATIO = SHARED.MIN_VISUAL_RATIO;
  const MAX_RATIO = SHARED.MAX_VISUAL_RATIO;
  const RATIO_PER_CM = SHARED.RATIO_PER_CM;
  const DELTA_EPSILON = 0.0000005;
  const TARGET_TOLERANCE = 0.0005;
  const UNAVAILABLE_MESSAGE = "Bondage Club height controls are unavailable; Puppet Size was not applied.";

  function finiteNumber(value, fallback) {
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function round6(value) {
    const rounded = Math.round(value * 1000000) / 1000000;
    return rounded === 0 ? 0 : rounded;
  }

  function unavailableError() {
    return new Error(UNAVAILABLE_MESSAGE);
  }

  function alterTargetRatio(base, delta) {
    let target = round6(base) + delta;
    if (target < MIN_RATIO) target = MIN_RATIO;
    else if (target > MAX_RATIO) target = MAX_RATIO;
    return round6(target);
  }

  function create(options) {
    const injectedApi = options && typeof options === "object" ? options.modApi : null;

    let destroyed = false;
    let enforced = false;
    let desiredDelta = 0;
    let lastBaseRatio = null;
    let hookRemover = null;

    function playerCharacter() {
      const player = ROOT.Player;
      return player && typeof player === "object" ? player : null;
    }

    function modApi() {
      if (injectedApi && typeof injectedApi.hookFunction === "function") return injectedApi;
      const sdk = ROOT.PuppetClientModSDK;
      const api = sdk && typeof sdk === "object" ? sdk.api : null;
      return api && typeof api.hookFunction === "function" ? api : null;
    }

    function hasHeightFunction() {
      return typeof ROOT[HOOK_NAME] === "function";
    }

    function hasRefreshFunction() {
      return typeof ROOT.CharacterRefresh === "function";
    }

    function isSupported(player, api) {
      try {
        const target = player === undefined ? playerCharacter() : player;
        const sdk = api === undefined ? modApi() : api;
        return !!(sdk && hasHeightFunction() && hasRefreshFunction() && target);
      } catch (error) {
        return false;
      }
    }

    function forceFullHeightFor(player) {
      const target = player || playerCharacter();
      const settings = target && typeof target === "object" ? target.VisualSettings : null;
      return !!(settings && typeof settings === "object" && settings.ForceFullHeight === true);
    }

    function readNative(player) {
      const target = player || playerCharacter();
      if (!target || typeof target !== "object") {
        return { available: false, assetName: null, ratio: 1 };
      }
      let item = null;
      if (typeof ROOT.InventoryGet === "function") {
        try { item = ROOT.InventoryGet(target, "Height"); }
        catch (error) { item = null; }
      }
      if (!item && Array.isArray(target.Appearance)) {
        for (const candidate of target.Appearance) {
          const asset = candidate && typeof candidate === "object" ? candidate.Asset : null;
          const group = asset && typeof asset === "object" ? asset.Group : null;
          if (group && typeof group === "object" && group.Name === "Height") {
            item = candidate;
            break;
          }
        }
      }
      const asset = item && typeof item === "object" ? item.Asset : null;
      const assetName = asset && typeof asset.Name === "string" && asset.Name.trim()
        ? asset.Name.trim() : null;
      const rawZoom = asset && asset.ZoomModifier !== undefined && asset.ZoomModifier !== null
        ? asset.ZoomModifier : 1;
      const numericZoom = finiteNumber(rawZoom, null);
      const ratio = round6(numericZoom === null ? 1 : clamp(numericZoom, 0, 1));
      return { available: assetName != null, assetName, ratio };
    }

    function nativeBaseRatio(player) {
      const target = player || playerCharacter();
      return forceFullHeightFor(target) ? 1 : readNative(target).ratio;
    }

    function currentHeightRatio(player) {
      const target = player || playerCharacter();
      return target ? finiteNumber(target.HeightRatio, null) : null;
    }

    // Hot path: runs on every CharacterAppearanceSetHeightModifiers call while
    // a size lock is active. Keep it allocation-free and inline the clamp so
    // natural BC refreshes for the Player pay only a few comparisons.
    function heightHook(args, next) {
      if (typeof next !== "function") return undefined;
      const result = next(args);
      if (!enforced || desiredDelta === 0) return result;
      try {
        const character = args && args[0];
        const player = ROOT.Player;
        if (!player || typeof player !== "object" || character !== player) return result;
        const raw = character.HeightRatio;
        const base = typeof raw === "number" && Number.isFinite(raw)
          ? Math.round(raw * 1000000) / 1000000 : 1;
        lastBaseRatio = base === 0 ? 0 : base;
        let target = base + desiredDelta;
        if (target < MIN_RATIO) target = MIN_RATIO;
        else if (target > MAX_RATIO) target = MAX_RATIO;
        character.HeightRatio = Math.round(target * 1000000) / 1000000;
      } catch (error) {
        console.warn("[Puppet Client Puppet Size] Height hook failed.", error);
      }
      return result;
    }

    function removeHook() {
      const remover = hookRemover;
      hookRemover = null;
      if (typeof remover !== "function") return;
      try { remover(); }
      catch (error) {
        console.warn("[Puppet Client Puppet Size] Height hook cleanup failed.", error);
      }
    }

    function ensureHook() {
      if (typeof hookRemover === "function") return;
      const api = modApi();
      if (!api || !hasHeightFunction()) throw unavailableError();
      let remover;
      try {
        remover = api.hookFunction(HOOK_NAME, HOOK_PRIORITY, heightHook);
      } catch (error) {
        console.warn("[Puppet Client Puppet Size] Height hook could not be installed.", error);
        throw unavailableError();
      }
      if (typeof remover !== "function") {
        console.warn("[Puppet Client Puppet Size] Height hook did not return a cleanup function.");
        throw unavailableError();
      }
      hookRemover = remover;
    }

    function restoreNative() {
      const player = playerCharacter();
      if (!player) return { refreshed: false, restored: false };
      if (hasRefreshFunction()) {
        try {
          ROOT.CharacterRefresh(player, false, false);
          return { refreshed: true, restored: true };
        } catch (error) {
          console.warn("[Puppet Client Puppet Size] Normal appearance refresh failed.", error);
        }
      }
      let recomputed = false;
      if (hasHeightFunction()) {
        try {
          ROOT[HOOK_NAME](player);
          recomputed = true;
        } catch (error) {
          console.warn("[Puppet Client Puppet Size] Height recompute failed during restore.", error);
        }
      }
      let direct = false;
      try {
        player.HeightRatio = round6(forceFullHeightFor(player) ? 1 : readNative(player).ratio);
        direct = true;
      } catch (error) {
        direct = false;
      }
      return { refreshed: false, restored: direct || recomputed };
    }

    function rollbackAfterRefreshFailure(previous) {
      if (previous && previous.enforcing) {
        enforced = true;
        desiredDelta = previous.delta;
        lastBaseRatio = previous.base;
        try {
          const player = playerCharacter();
          if (player) {
            const base = finiteNumber(previous.base, null);
            player.HeightRatio = alterTargetRatio(base === null ? nativeBaseRatio(player) : base, previous.delta);
          }
        } catch (error) { /* best effort */ }
        return;
      }
      enforced = false;
      desiredDelta = 0;
      lastBaseRatio = previous ? previous.base : null;
      removeHook();
      try {
        const player = playerCharacter();
        if (player) player.HeightRatio = round6(nativeBaseRatio(player));
      } catch (error) { /* best effort */ }
    }

    function inactiveResult() {
      return { hookActive: false, refreshed: false, restored: false };
    }

    function apply(state) {
      if (destroyed) return inactiveResult();
      const desired = SHARED.sanitise(state);
      const wantEnforced = desired.lockEnabled === true && desired.adjustmentCm !== 0;
      const nextDelta = wantEnforced ? desired.adjustmentCm * RATIO_PER_CM : 0;

      if (wantEnforced) {
        // Fail closed even on the idempotent repeat path: the Player, SDK and
        // required BC functions must still exist before reporting success.
        const api = modApi();
        const playerBefore = playerCharacter();
        if (!api || !hasHeightFunction() || !hasRefreshFunction() || !playerBefore) {
          throw unavailableError();
        }
        // Repeated identical enforcement is the common repeat path: return
        // after the cheap liveness checks without touching BC state.
        if (enforced && typeof hookRemover === "function" &&
            Math.abs(desiredDelta - nextDelta) < DELTA_EPSILON) {
          const observedBase = finiteNumber(lastBaseRatio, null);
          const base = observedBase === null ? nativeBaseRatio(playerBefore) : observedBase;
          return {
            hookActive: true,
            refreshed: false,
            targetRatio: alterTargetRatio(base, nextDelta),
            applied: true
          };
        }

        const previous = {
          enforcing: !!(enforced && typeof hookRemover === "function"),
          delta: desiredDelta,
          base: lastBaseRatio
        };
        ensureHook();
        enforced = true;
        desiredDelta = nextDelta;
        lastBaseRatio = null;

        let refreshError = null;
        try {
          ROOT.CharacterRefresh(playerBefore, false, false);
        } catch (error) {
          refreshError = error;
        }
        if (refreshError) {
          rollbackAfterRefreshFailure(previous);
          throw refreshError;
        }

        const player = playerCharacter();
        if (!player) {
          rollbackAfterRefreshFailure(previous);
          throw unavailableError();
        }
        const observedBase = finiteNumber(lastBaseRatio, null);
        const base = observedBase === null ? round6(nativeBaseRatio(player)) : round6(observedBase);
        const expected = alterTargetRatio(base, nextDelta);
        const actual = currentHeightRatio(player);
        if (observedBase === null) lastBaseRatio = base;
        if (actual === null || Math.abs(actual - expected) > TARGET_TOLERANCE) {
          try {
            player.HeightRatio = expected;
          } catch (error) {
            rollbackAfterRefreshFailure(previous);
            throw unavailableError();
          }
        }
        return { hookActive: true, refreshed: true, targetRatio: expected, applied: true };
      }

      const wasActive = enforced || typeof hookRemover === "function";
      if (!wasActive) return inactiveResult();
      enforced = false;
      desiredDelta = 0;
      lastBaseRatio = null;
      removeHook();
      const restored = restoreNative();
      return {
        hookActive: false,
        refreshed: restored.refreshed === true,
        restored: restored.restored === true
      };
    }

    function clear() {
      if (destroyed) return inactiveResult();
      try {
        return apply({ adjustmentCm: 0, lockEnabled: false });
      } catch (error) {
        enforced = false;
        desiredDelta = 0;
        lastBaseRatio = null;
        removeHook();
        return inactiveResult();
      }
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      const wasActive = enforced || typeof hookRemover === "function";
      enforced = false;
      desiredDelta = 0;
      lastBaseRatio = null;
      removeHook();
      if (wasActive) {
        try { restoreNative(); }
        catch (error) { /* cleanup is best effort */ }
      }
    }

    function snapshot() {
      let player = null;
      try { player = playerCharacter(); }
      catch (error) { player = null; }
      const forceFullHeight = (() => {
        try { return forceFullHeightFor(player); }
        catch (error) { return false; }
      })();
      const native = (() => {
        try { return readNative(player); }
        catch (error) { return { available: false, assetName: null, ratio: 1 }; }
      })();
      const current = currentHeightRatio(player);
      const activeHook = !!(enforced && typeof hookRemover === "function");
      const observedBase = finiteNumber(lastBaseRatio, null);
      let baseRatio;
      if (activeHook && observedBase !== null) {
        baseRatio = round6(observedBase);
      } else if (activeHook) {
        baseRatio = round6(forceFullHeight ? 1 : native.ratio);
      } else if (current !== null) {
        baseRatio = round6(current);
      } else {
        baseRatio = round6(forceFullHeight ? 1 : native.ratio);
      }
      return {
        supported: isSupported(player),
        hookActive: activeHook,
        forceFullHeight,
        nativeHeightRatio: native.ratio,
        nativeHeightAsset: native.assetName,
        nativeAvailable: native.available,
        baseRatio,
        appliedRatio: current !== null ? round6(current) : baseRatio
      };
    }

    return Object.freeze({ apply, clear, destroy, snapshot });
  }

  ROOT.PuppetClientPuppetSizeBC = Object.freeze({ create });
  console.info("[Puppet Client Puppet Size] Bondage Club appearance adapter ready.");
})();
