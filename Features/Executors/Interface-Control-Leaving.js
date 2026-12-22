/* Puppet Client Interface Control — Block Leaving controller.
 *
 * Enforces the restriction locally on the Puppet's client:
 * - ChatRoomCanLeave returns false while blocked. BC uses this both for the
 *   Exit button state and for ChatRoomAttemptLeave / slow-leave processing.
 * - ChatRoomAttemptLeave and ChatRoomMenuPerformAction("Exit") are guarded as
 *   defense in depth, so direct action calls cannot bypass the restriction.
 * - The in-game Exit door button is marked red with a scoped style node and a
 *   data attribute while blocked. Recreated buttons are re-tagged by
 *   ChatRoomTopMenuSync. Original BC classes and inline styles are never
 *   changed. The shared marker helper owns the style node and button tag.
 *
 * Server-forced exits, BCX forced relocations and room transitions call
 * ChatRoomLeave directly and are intentionally not intercepted.
 *
 * Lifecycle: hooks and the style node exist only while the restriction is
 * active. apply(state) is idempotent and destroy() removes everything.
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
  const STYLE_TEXT = [
    `#${EXIT_BUTTON_ID}[${BLOCK_ATTR}="true"]{`,
    "background:linear-gradient(180deg,#ff6075 0%,#dc2e49 52%,#8f1023 100%)!important;",
    "border-color:#ff9cac!important;color:#fff!important;opacity:1!important;filter:none!important;",
    "box-shadow:0 0 0 1px rgba(255,120,140,.72),0 0 14px rgba(255,52,86,.6),inset 0 1px 0 rgba(255,255,255,.36)!important;",
    "}",
    `#${EXIT_BUTTON_ID}[${BLOCK_ATTR}="true"]:hover{`,
    "background:linear-gradient(180deg,#ff7888 0%,#e63552 52%,#a41429 100%)!important;",
    "}",
    `#${EXIT_BUTTON_ID}[${BLOCK_ATTR}="true"] img{`,
    "filter:brightness(0) invert(1) drop-shadow(0 0 3px rgba(90,0,10,.65))!important;opacity:1!important;",
    "}"
  ].join("");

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
        styleText: STYLE_TEXT,
        buttonId: EXIT_BUTTON_ID,
        attribute: BLOCK_ATTR,
        styleFlag: "data-pc-interface-leaving"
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
