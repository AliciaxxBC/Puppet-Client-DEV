/* Puppet Client Interface Control — Block Leaving controller.
 *
 * Enforces the restriction locally on the Puppet's client. Verified against
 * upstream Bondage Club master (`ChatRoom.js`, `KeybindingDefaults.js`):
 * - ChatRoomCanLeave returns false while blocked. BC uses it for the Exit
 *   top-menu button state, ChatRoomAttemptLeave and ChatRoomProcessSlowLeave
 *   (called every ChatRoomRun, so a pending slow leave is cancelled instead
 *   of completing).
 * - ChatRoomAttemptLeave and ChatRoomMenuPerformAction("Exit") are guarded as
 *   defense in depth. These cover the top-menu Exit button, the Shift+Escape
 *   "chatroom_leave" keybinding (calls ChatRoomAttemptLeave directly) and
 *   direct action calls.
 * - ChatRoomLeave itself is intentionally not hooked: server kicks, Safeword
 *   relocation, BCX forced room changes, leash-beep relocation and other
 *   game-driven exits call it directly and must still work.
 * - The in-game Exit door button is marked with the shared Puppet Client
 *   pink/raspberry blocked indicator through a data attribute and style node.
 *   Recreated buttons are re-tagged by ChatRoomTopMenuSync. Original BC
 *   classes, inline styles, icons and text are never changed.
 *
 * Hooks are installed only while the restriction is active, chain through
 * `next(args)` when unblocked (compatible with BCX's ChatRoomCanLeave hook)
 * and are removed on disable, clear, untether or destroy. apply(state) is
 * idempotent and destroy() removes everything.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const SHARED = ROOT.PuppetClientInterfaceControlShared || null;
  const MARKER = ROOT.PuppetClientInterfaceMarker || null;
  if (!SHARED || typeof SHARED.isLeavingBlocked !== "function") {
    console.error("[Puppet Client Interface Control] Shared model unavailable for Block Leaving.");
    return;
  }
  if (!MARKER || typeof MARKER.create !== "function") {
    console.error("[Puppet Client Interface Control] Button marker helper unavailable for Block Leaving.");
    return;
  }

  const EXIT_BUTTON_ID = "chat-room-menu-Exit";
  const BLOCK_ATTR = "data-pc-interface-blocked";
  const STYLE_ID = "pc-interface-leaving-style";

  ROOT.PuppetClientInterfaceLeaving = Object.freeze({
    create(env) {
      const modApi = env && env.modApi;
      if (!modApi || typeof modApi.hookFunction !== "function") {
        throw new Error("Puppet Client Mod SDK is unavailable; Block Leaving hooks cannot be installed.");
      }

      let active = false;
      let destroyed = false;
      const hookRemovers = [];
      const marker = MARKER.create({
        styleId: STYLE_ID,
        buttonId: EXIT_BUTTON_ID,
        attribute: BLOCK_ATTR,
        styleFlag: "data-pc-interface-leaving",
        variant: "leaving"
      });

      function addHook(target, path, priority, callback) {
        const remove = modApi.hookFunction(path, priority, callback);
        if (typeof remove !== "function") {
          throw new Error("The hook for " + path + " did not return a cleanup function.");
        }
        target.push(remove);
      }

      function removeHooks() {
        while (hookRemovers.length) {
          const remove = hookRemovers.pop();
          try { remove(); } catch (error) {
            console.warn("[Puppet Client Interface Control] Block Leaving hook cleanup failed:", error);
          }
        }
      }

      function activate() {
        const installed = [];
        try {
          addHook(installed, "ChatRoomCanLeave", 100, (args, next) => {
            if (active) return false;
            return next(args);
          });
          addHook(installed, "ChatRoomAttemptLeave", 100, (args, next) => {
            if (active) return false;
            return next(args);
          });
          addHook(installed, "ChatRoomMenuPerformAction", 100, (args, next) => {
            if (active && String(args && args[0] || "") === "Exit") return false;
            return next(args);
          });
          addHook(installed, "ChatRoomTopMenuSync", 0, (args, next) => {
            const result = next(args);
            if (active) marker.sync();
            return result;
          });
        } catch (error) {
          while (installed.length) {
            const remove = installed.pop();
            try { remove(); } catch (_) {}
          }
          active = false;
          marker.release();
          throw error;
        }
        hookRemovers.push(...installed);
        active = true;
        marker.sync();
      }

      function deactivate() {
        active = false;
        removeHooks();
        marker.release();
      }

      function apply(state) {
        if (destroyed) throw new Error("Block Leaving controller is destroyed.");
        const want = SHARED.isLeavingBlocked(state) === true;
        if (want === active) {
          if (want) marker.sync();
          return;
        }
        if (want) activate();
        else deactivate();
      }

      function destroy() {
        if (destroyed) return;
        destroyed = true;
        active = false;
        removeHooks();
        marker.release();
      }

      return { apply, destroy };
    }
  });
})();
