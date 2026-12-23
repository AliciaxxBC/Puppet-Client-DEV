/* Puppet Client Perception restraint/tie indicator suppression.
 * The small restraint/tie indicator beneath room characters is Bondage Club's
 * DrawStatus "Struggle" status bubble (Icons/Status/Struggle0-2.png). While
 * Restraint Perception is active this module hides only that status locally
 * for every character through a single chained Mod SDK DrawStatus hook.
 * Orgasm icon precedence, all other status icons, names, arousal meters and
 * BC's own ShowStatus/ChatRoomHideIconState gates stay untouched. Real
 * character state, server state and other players' screens are never changed.
 * Disabled: the genuine indicator returns immediately and the hook is removed.
 * No timers, polling, observers, DOM access, storage, network or dependencies.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  if (ROOT.PuppetClientPerceptionIndicators) return;

  const STATUS_HOOK = "DrawStatus";
  const STRUGGLE_STATUS = "Struggle";
  const HOOK_PRIORITY = 0;

  function isObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function readCommonTime(root) {
    try {
      if (root && typeof root.CommonTime === "function") return root.CommonTime();
    } catch (_) {}
    try {
      if (typeof CommonTime === "function") return CommonTime();
    } catch (_) {}
    return null;
  }

  function hasOrgasmStatus(character) {
    const settings = character && character.ArousalSettings;
    if (!settings || typeof settings !== "object") return false;
    const timer = settings.OrgasmTimer;
    return typeof timer === "number" && Number.isFinite(timer) && timer > 0;
  }

  // BC DrawStatus clears expired StatusTimer values itself before drawing.
  // Let that cleanup run (without drawing) instead of freezing a stale timer.
  function hasExpiredStatusTimer(character, root) {
    if (!character || character.StatusTimer === undefined || character.StatusTimer === null) return false;
    if (typeof character.StatusTimer !== "number" || !Number.isFinite(character.StatusTimer)) return false;
    const now = readCommonTime(root);
    return typeof now === "number" && Number.isFinite(now) && character.StatusTimer < now;
  }

  function shouldHideStatus(character, root) {
    if (!isObject(character)) return false;
    if (character.Status !== STRUGGLE_STATUS) return false;
    if (hasOrgasmStatus(character)) return false;
    if (hasExpiredStatusTimer(character, root)) return false;
    return true;
  }

  ROOT.PuppetClientPerceptionIndicators = Object.freeze({
    STATUS_HOOK,
    STRUGGLE_STATUS,
    HOOK_PRIORITY,
    create(env) {
      const options = env && typeof env === "object" ? env : {};
      const root = options.root || ROOT;
      const modApi = options.modApi;
      if (!modApi || typeof modApi.hookFunction !== "function") {
        throw new Error("Puppet Client Mod SDK is unavailable; Perception indicator hooks cannot be installed.");
      }

      let destroyed = false;
      let active = false;
      let hookRemover = null;

      function removeHook() {
        if (!hookRemover) return;
        const remove = hookRemover;
        hookRemover = null;
        try {
          remove();
        } catch (error) {
          try {
            console.warn("[Puppet Client Perception] Indicator hook cleanup failed:", error);
          } catch (_) {}
        }
      }

      function statusHook(args, next) {
        if (!active || destroyed) return next(args);
        try {
          const character = Array.isArray(args) ? args[0] : null;
          if (shouldHideStatus(character, root)) return undefined;
        } catch (_) {
          // Fail open: a hook bug must never break status rendering.
        }
        return next(args);
      }

      function installHook() {
        if (hookRemover) return;
        const remove = modApi.hookFunction(STATUS_HOOK, HOOK_PRIORITY, statusHook);
        if (typeof remove !== "function") {
          throw new Error("The hook for " + STATUS_HOOK + " did not return a cleanup function.");
        }
        hookRemover = remove;
      }

      function apply(nextActive) {
        if (destroyed) return;
        if (nextActive === true) {
          if (active && hookRemover) return;
          try {
            installHook();
          } catch (error) {
            removeHook();
            active = false;
            throw error;
          }
          active = true;
          return;
        }
        active = false;
        removeHook();
      }

      function destroy() {
        if (destroyed) return;
        destroyed = true;
        active = false;
        removeHook();
      }

      return Object.freeze({ apply, destroy });
    }
  });

  console.info("[Puppet Client Perception] Indicator suppression ready.");
})();
