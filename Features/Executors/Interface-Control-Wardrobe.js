/* Puppet Client Interface Control — Block Wardrobe controller.
 * Local Puppet-side restriction that prevents the SUB from opening or using
 * the Wardrobe screen while active. The in-game wardrobe button is marked red
 * with a scoped data attribute and injected style via the shared marker
 * helper; original BC classes and inline styles are never changed. Hooks, the
 * style node and the button tag exist only while the restriction is active
 * and are removed on disable or destroy. No timers, observers or network
 * messages are used.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const SHARED = ROOT.PuppetClientInterfaceControlShared || null;
  const MARKER = ROOT.PuppetClientInterfaceMarker || null;
  const STYLE_ID = "pc-interface-wardrobe-style";
  const BLOCKED_ATTR = "data-pc-interface-blocked";
  const WARDROBE_BUTTON_ID = "chat-room-menu-Dress";

  if (!SHARED || typeof SHARED.isWardrobeBlocked !== "function") {
    console.error("[Puppet Client Interface Control] Shared model is unavailable; Block Wardrobe controller not registered.");
    return;
  }
  if (!MARKER || typeof MARKER.create !== "function") {
    console.error("[Puppet Client Interface Control] Button marker helper unavailable for Block Wardrobe.");
    return;
  }

  // Scoped only to our own data attribute on the room-menu wardrobe button.
  // The attribute is added and removed by this controller; BC's own button
  // classes, icons and data attributes are left untouched.
  const STYLE_TEXT = [
    "#" + WARDROBE_BUTTON_ID + "[" + BLOCKED_ATTR + '="true"]{',
    "background:linear-gradient(180deg,#f25468,#a80f2b)!important;",
    "border-color:#ff8a9a!important;",
    "color:#fff!important;",
    "box-shadow:0 0 0 1px rgba(255,90,110,.8),0 0 12px rgba(255,38,74,.65),inset 0 1px 0 rgba(255,255,255,.28)!important;",
    "filter:saturate(1.15) brightness(1.04)!important}",
    "#" + WARDROBE_BUTTON_ID + "[" + BLOCKED_ATTR + '="true"]:hover{',
    "background:linear-gradient(180deg,#ff6579,#bf1331)!important;",
    "border-color:#ffb3bd!important;",
    "box-shadow:0 0 0 1px rgba(255,120,140,.9),0 0 16px rgba(255,45,85,.75),inset 0 1px 0 rgba(255,255,255,.35)!important}",
    "#" + WARDROBE_BUTTON_ID + "[" + BLOCKED_ATTR + '="true"] .button-image,',
    "#" + WARDROBE_BUTTON_ID + "[" + BLOCKED_ATTR + '="true"] img,',
    "#" + WARDROBE_BUTTON_ID + "[" + BLOCKED_ATTR + '="true"] canvas{',
    "filter:brightness(0) invert(1) drop-shadow(0 0 4px rgba(255,255,255,.5))!important;opacity:1!important}",
    "#" + WARDROBE_BUTTON_ID + "[" + BLOCKED_ATTR + '="true"] .button-tooltip{color:#ffe0e4!important}'
  ].join("");

  function resolvedPromise() {
    try {
      const P = typeof ROOT.Promise === "function" ? ROOT.Promise
        : (typeof Promise === "function" ? Promise : null);
      return P && typeof P.resolve === "function" ? P.resolve() : undefined;
    } catch {
      return undefined;
    }
  }

  ROOT.PuppetClientInterfaceWardrobe = Object.freeze({
    create(env) {
      const modApi = env && env.modApi;
      if (!modApi || typeof modApi.hookFunction !== "function") {
        throw new Error("Puppet Client Mod SDK is unavailable; Block Wardrobe hooks cannot be installed.");
      }

      let closed = false;
      let active = false;
      const removers = [];
      const marker = MARKER.create({
        styleId: STYLE_ID,
        styleText: STYLE_TEXT,
        buttonId: WARDROBE_BUTTON_ID,
        attribute: BLOCKED_ATTR
      });

      function hook(name, priority, callback) {
        const remove = modApi.hookFunction(name, priority, callback);
        if (typeof remove !== "function") {
          throw new Error("The hook for " + name + " did not return a cleanup function.");
        }
        removers.push({ name, remove });
      }

      // If the SUB is already inside the Wardrobe screen, close it. A preview
      // overlay may consume the first call; WardrobeRun calls this again on the
      // next frame, so the screen still closes. Never runs when not in Wardrobe.
      function exitWardrobeIfNeeded() {
        if (ROOT.CurrentScreen !== "Wardrobe") return false;
        if (typeof ROOT.WardrobeExit === "function") {
          try {
            ROOT.WardrobeExit();
          } catch (error) {
            console.warn("[Puppet Client Interface Control] Could not close the open Wardrobe screen:", error);
          }
        }
        return true;
      }

      function installHooks() {
        if (removers.length > 0) return;

        // Chat room "Wardrobe" (Dress) top-menu button handler.
        hook("ChatRoomOpenWardrobeScreen", 100, (args, next) => {
          if (closed || !active) return next(args);
          return undefined;
        });

        // Appearance screen "Wardrobe" button handler.
        hook("CharacterAppearanceWardrobeLoad", 100, (args, next) => {
          if (closed || !active) return next(args);
          return undefined;
        });

        // The actual Wardrobe screen transition.
        hook("WardrobeOpenCharacter", 100, (args, next) => {
          if (closed || !active) return next(args);
          return resolvedPromise();
        });

        // Never initialise the Wardrobe screen while blocked, even when
        // another pathway navigates to it directly.
        hook("WardrobeLoad", 100, (args, next) => {
          if (closed || !active) return next(args);
          return resolvedPromise();
        });

        // Leave the Wardrobe screen if it is already open when the block
        // becomes active, and keep it unusable until the block is removed.
        hook("WardrobeRun", 100, (args, next) => {
          if (closed || !active) return next(args);
          if (exitWardrobeIfNeeded()) return undefined;
          return next(args);
        });

        // Tag the room-menu wardrobe button after every top-menu sync so
        // recreated buttons become red on the next frame.
        hook("ChatRoomTopMenuSync", 0, (args, next) => {
          const result = next(args);
          if (!closed && active) marker.sync();
          return result;
        });
      }

      function removeHooks() {
        for (let index = removers.length - 1; index >= 0; index -= 1) {
          try {
            removers[index].remove();
          } catch (error) {
            console.warn("[Puppet Client Interface Control] Block Wardrobe hook cleanup failed:", error);
          }
        }
        removers.length = 0;
      }

      function enable() {
        if (active) return;
        active = true;
        try {
          installHooks();
        } catch (error) {
          active = false;
          removeHooks();
          marker.release();
          throw error;
        }
        marker.sync();
        exitWardrobeIfNeeded();
      }

      function disable() {
        active = false;
        removeHooks();
        marker.release();
      }

      function apply(state) {
        if (closed) throw new Error("Block Wardrobe controller is destroyed.");
        const next = !!(state && SHARED.isWardrobeBlocked(state));
        if (next === active) {
          if (next) marker.sync();
          return;
        }
        if (next) enable();
        else disable();
      }

      function destroy() {
        if (closed) return;
        closed = true;
        active = false;
        removeHooks();
        marker.release();
      }

      return { apply, destroy };
    }
  });

  console.info("[Puppet Client Interface Control] Block Wardrobe controller registered.");
})();
