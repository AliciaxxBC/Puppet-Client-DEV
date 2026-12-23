/* Puppet Client Interface Control — Block Wardrobe controller.
 * Local Puppet-side restriction that prevents the SUB from opening or using
 * the Wardrobe and Change Clothes screens while active. Enforcement covers
 * Bondage Club's own clothes-change permission check, the top-menu Dress
 * action, the chat-room appearance editor entry, the underlying Appearance
 * screen loader, the Appearance screen Wardrobe button, and the Wardrobe
 * screen open/load/run pathways. An already-open Appearance or Wardrobe
 * screen for the SUB (including a wardrobe preview overlay that returns to
 * Appearance) is closed when the block becomes active, and an open
 * Appearance screen cannot commit changes (Accept).
 *
 * The in-game wardrobe button is marked with the shared Puppet Client
 * blocked-button style via the shared marker helper (variant "wardrobe");
 * original BC classes and inline styles are never changed. Hooks, the style
 * node and the button tag exist only while the restriction is active and are
 * removed on disable or destroy. No timers, observers or network messages
 * are used.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const SHARED = ROOT.PuppetClientInterfaceControlShared || null;
  const MARKER = ROOT.PuppetClientInterfaceMarker || null;
  const STYLE_ID = "pc-interface-wardrobe-style";
  const BLOCKED_ATTR = "data-pc-interface-blocked";
  const WARDROBE_BUTTON_ID = "chat-room-menu-Dress";
  const HOOK_PRIORITY = 100;

  if (!SHARED || typeof SHARED.isWardrobeBlocked !== "function") {
    console.error("[Puppet Client Interface Control] Shared model is unavailable; Block Wardrobe controller not registered.");
    return;
  }
  if (!MARKER || typeof MARKER.create !== "function") {
    console.error("[Puppet Client Interface Control] Button marker helper unavailable for Block Wardrobe.");
    return;
  }

  function resolvedPromise() {
    try {
      const P = typeof ROOT.Promise === "function" ? ROOT.Promise
        : (typeof Promise === "function" ? Promise : null);
      return P && typeof P.resolve === "function" ? P.resolve() : undefined;
    } catch {
      return undefined;
    }
  }

  // Identify the SUB's own character using Bondage Club's own data
  // (C === Player, IsPlayer(), MemberNumber, ID === 0), never display names,
  // sprite order or screen position.
  function isSelfCharacter(character) {
    if (!character || typeof character !== "object") return false;
    const player = ROOT.Player;
    if (player && typeof player === "object") {
      if (character === player) return true;
      if (typeof character.IsPlayer === "function") {
        try {
          if (character.IsPlayer() === true) return true;
        } catch {}
      }
      const member = Number(character.MemberNumber);
      const own = Number(player.MemberNumber);
      if (Number.isSafeInteger(member) && member > 0 &&
          Number.isSafeInteger(own) && own > 0) {
        return member === own;
      }
      if (character.ID === 0) return true;
      return false;
    }
    if (typeof character.IsPlayer === "function") {
      try { return character.IsPlayer() === true; } catch {}
    }
    return character.ID === 0;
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
        buttonId: WARDROBE_BUTTON_ID,
        attribute: BLOCKED_ATTR,
        variant: "wardrobe"
      });

      function hook(name, priority, callback) {
        const remove = modApi.hookFunction(name, priority, callback);
        if (typeof remove !== "function") {
          throw new Error("The hook for " + name + " did not return a cleanup function.");
        }
        removers.push({ name, remove });
      }

      // If the SUB is already inside the Wardrobe screen, close it. Upstream
      // WardrobeExit() first dismisses an open preview overlay and only leaves
      // the screen on the next call, returning to Wardrobe.returnScreen which
      // can be Appearance when the wardrobe was opened from Appearance. Loop
      // a bounded number of times so both steps finish in this hook/enable
      // pass, then close a self Appearance editor that became visible. Never
      // runs when not in Wardrobe.
      function exitWardrobeIfNeeded() {
        if (ROOT.CurrentScreen !== "Wardrobe") return false;
        for (let attempt = 0; attempt < 3 && ROOT.CurrentScreen === "Wardrobe"; attempt += 1) {
          if (typeof ROOT.WardrobeExit !== "function") break;
          try {
            ROOT.WardrobeExit();
          } catch (error) {
            console.warn("[Puppet Client Interface Control] Could not close the open Wardrobe screen:", error);
            break;
          }
        }
        if (ROOT.CurrentScreen === "Appearance") exitAppearanceIfNeeded();
        return true;
      }

      // If the SUB is editing their own appearance (Change Clothes) when the
      // block becomes active, cancel the editor and restore the backup. The
      // AppearanceExit handler may only leave a sub-dialog, so call the direct
      // exit that closes the editor and restores the saved appearance.
      function exitAppearanceIfNeeded() {
        if (ROOT.CurrentScreen !== "Appearance") return false;
        const selected = ROOT.CharacterAppearanceSelection;
        if (!isSelfCharacter(selected)) return false;
        if (typeof ROOT.CharacterAppearanceExit !== "function") return false;
        try {
          ROOT.CharacterAppearanceExit(selected);
          return true;
        } catch (error) {
          console.warn("[Puppet Client Interface Control] Could not close the open Appearance screen:", error);
          return false;
        }
      }

      function installHooks() {
        if (removers.length > 0) return;

        // Bondage Club's own clothes-change permission check. Returning false
        // for the SUB's own character makes the game treat the Dress action as
        // blocked (menu state, top-menu handler and dialog gates) without
        // affecting clothes changes on other characters.
        hook("Player.CanChangeClothesOn", HOOK_PRIORITY, (args, next) => {
          if (closed || !active) return next(args);
          if (isSelfCharacter(args && args[0])) return false;
          return next(args);
        });

        // Room top-menu action dispatcher: stop the Dress action directly.
        hook("ChatRoomMenuPerformAction", HOOK_PRIORITY, (args, next) => {
          if (closed || !active) return next(args);
          if (String(args && args[0] || "") === "Dress") return undefined;
          return next(args);
        });

        // Chat room "Wardrobe" (Dress) top-menu handler.
        hook("ChatRoomOpenWardrobeScreen", HOOK_PRIORITY, (args, next) => {
          if (closed || !active) return next(args);
          return undefined;
        });

        // Chat-room entry into the appearance editor (Change Clothes).
        // Self only: other-character appearance stays under Block Player
        // Interaction, which hooks this same function for non-self.
        hook("ChatRoomAppearanceLoadCharacter", HOOK_PRIORITY, (args, next) => {
          if (closed || !active) return next(args);
          if (isSelfCharacter(args && args[0])) return undefined;
          return next(args);
        });

        // Underlying Appearance screen loader for Change Clothes.
        hook("CharacterAppearanceLoadCharacter", HOOK_PRIORITY, (args, next) => {
          if (closed || !active) return next(args);
          if (isSelfCharacter(args && args[0])) return undefined;
          return next(args);
        });

        // Appearance screen "Wardrobe" button handler.
        hook("CharacterAppearanceWardrobeLoad", HOOK_PRIORITY, (args, next) => {
          if (closed || !active) return next(args);
          return undefined;
        });

        // The actual Wardrobe screen transition.
        hook("WardrobeOpenCharacter", HOOK_PRIORITY, (args, next) => {
          if (closed || !active) return next(args);
          return resolvedPromise();
        });

        // Never initialise the Wardrobe screen while blocked, even when
        // another pathway navigates to it directly.
        hook("WardrobeLoad", HOOK_PRIORITY, (args, next) => {
          if (closed || !active) return next(args);
          return resolvedPromise();
        });

        // Leave the Wardrobe screen if it is already open when the block
        // becomes active, and keep it unusable until the block is removed.
        hook("WardrobeRun", HOOK_PRIORITY, (args, next) => {
          if (closed || !active) return next(args);
          if (exitWardrobeIfNeeded()) return undefined;
          return next(args);
        });

        // Final guard for the Appearance editor: an editor opened before the
        // block cannot commit changes (Accept).
        hook("CharacterAppearanceReady", HOOK_PRIORITY, (args, next) => {
          if (closed || !active) return next(args);
          if (isSelfCharacter(args && args[0])) {
            exitAppearanceIfNeeded();
            return undefined;
          }
          return next(args);
        });

        // Tag the room-menu wardrobe button after every top-menu sync so
        // recreated buttons get the Puppet Client blocked style on the next
        // frame.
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
        exitAppearanceIfNeeded();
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
