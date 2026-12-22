/* Puppet Client Interface Control — Block Player Interaction controller.
 * Local Puppet-side enforcement for "Block Player Interaction" and its
 * "Also Block Self" option. No timers, observers, DOM listeners, polling or
 * network messages: five owned Mod SDK hooks are installed only while the
 * restriction is active and are removed immediately when it is disabled.
 *
 * Verified Bondage Club pathways (upstream master snapshot):
 * - ChatRoomCharacterView.js ChatRoomCharacterViewClickCharacter(C, ...):
 *   left-click/tap on a room sprite, including the sprite name row (whisper
 *   target) and arousal meter, then ChatRoomFocusCharacter(C).
 * - ChatRoomMapView.js ChatRoomMapViewClick(): left-click/tap on a map
 *   character or name tag ends at ChatRoomFocusCharacter(C), which is hooked
 *   below. ChatRoomMapViewClick is intentionally not hooked because
 *   ChatRoomViews.Map.Click captures its function reference at startup, so a
 *   Mod SDK global hook never fires. Map focus state can still update before
 *   ChatRoomFocusCharacter stops the character dialog/profile from opening.
 * - ChatRoom.js ChatRoomFocusCharacter(C, options): opens the character
 *   dialog from sprite/map clicks, contextual "Examine" and self-expression
 *   commands. Blocks before any dialog state, chat request or OwnerRule text.
 * - ContextualMenu.js ContextualMenu.show(contextType, contextData, options):
 *   right-click/long-press "character" menu in the room view and map view
 *   (Examine, Change Clothes, Whisper Target, Admin actions).
 * - InformationSheet.js InformationSheetLoadCharacter(C): opens a character
 *   profile, including from an already-open interaction dialog.
 * - ChatRoom.js ChatRoomAppearanceLoadCharacter(C): opens another character's
 *   appearance editor from a character pathway (dialog / context menu).
 *   Own appearance loading is intentionally left to Block Wardrobe so the two
 *   restrictions stay independent.
 *
 * Chat interaction is preserved: ChatRoomMessageNameClick (chat log name
 * click), the chat input, /whisper commands, ChatRoomSetTarget, emotes and
 * ordinary interface buttons are never hooked. Server- or admin-driven
 * dialog refreshes are not blocked. A character dialog opened before the
 * restriction is enabled stays usable until closed; every new selection,
 * profile, appearance or character-menu pathway is blocked.
 *
 * Identity uses Bondage Club's own data (C === Player, C.IsPlayer(),
 * Player.MemberNumber / C.MemberNumber, local Character.ID === 0), never
 * display names, sprite order or screen position.
 */
(() => {
  "use strict";

  const ROOT = window;
  const SHARED = ROOT.PuppetClientInterfaceControlShared || null;
  const HOOK_PRIORITY = 100;

  if (!SHARED || typeof SHARED.isPlayerInteractionBlocked !== "function" ||
      typeof SHARED.defaults !== "function") {
    console.error("[Puppet Client Interface Control] Shared model is unavailable; Block Player Interaction cannot load.");
    return;
  }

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

  function create(env) {
    if (!env || !env.modApi || typeof env.modApi.hookFunction !== "function") {
      throw new Error("Puppet Client Mod SDK is unavailable; Block Player Interaction hooks cannot be installed.");
    }

    let closed = false;
    let installed = false;
    let state = SHARED.defaults();
    let hookRemovers = [];

    function active() {
      return !closed && !!state && state.blockPlayerInteraction === true;
    }

    function isBlockedCharacter(character) {
      if (!active()) return false;
      if (!character || typeof character !== "object") return false;
      return SHARED.isPlayerInteractionBlocked(state, isSelfCharacter(character)) === true;
    }

    // Opening another character's appearance editor is part of player
    // interaction. Own appearance/wardrobe stays under Block Wardrobe.
    function blocksOtherCharacter(character) {
      if (!active()) return false;
      if (!character || typeof character !== "object") return false;
      if (isSelfCharacter(character)) return false;
      return SHARED.isPlayerInteractionBlocked(state, false) === true;
    }

    const hookDefinitions = [
      ["ChatRoomCharacterViewClickCharacter", (args, next) => {
        if (isBlockedCharacter(args && args[0])) return true;
        return next(args);
      }],
      ["ChatRoomFocusCharacter", (args, next) => {
        if (isBlockedCharacter(args && args[0])) return;
        return next(args);
      }],
      ["ContextualMenu.show", (args, next) => {
        const contextType = args && typeof args[0] === "string" ? args[0] : "";
        const data = args && args[1];
        if (contextType === "character" && data && isBlockedCharacter(data.character)) {
          // Consume the right-click event so the browser menu does not open
          // in place of the blocked game menu.
          try {
            const event = args && args[2] && args[2].event;
            event?.preventDefault?.();
            event?.stopPropagation?.();
          } catch {}
          return false;
        }
        return next(args);
      }],
      ["InformationSheetLoadCharacter", (args, next) => {
        if (isBlockedCharacter(args && args[0])) return;
        return next(args);
      }],
      ["ChatRoomAppearanceLoadCharacter", (args, next) => {
        if (blocksOtherCharacter(args && args[0])) return;
        return next(args);
      }]
    ];

    function uninstall() {
      if (!installed && hookRemovers.length === 0) return;
      const pending = hookRemovers;
      hookRemovers = [];
      installed = false;
      for (let index = pending.length - 1; index >= 0; index -= 1) {
        try {
          pending[index]();
        } catch (error) {
          console.warn("[Puppet Client Interface Control] Interaction hook cleanup failed:", error);
        }
      }
    }

    function install() {
      if (installed || closed) return;
      const added = [];
      try {
        for (const [path, hook] of hookDefinitions) {
          const remove = env.modApi.hookFunction(path, HOOK_PRIORITY, hook);
          if (typeof remove !== "function") {
            throw new Error("The hook for " + path + " did not return a cleanup function.");
          }
          added.push(remove);
        }
      } catch (error) {
        for (let index = added.length - 1; index >= 0; index -= 1) {
          try { added[index](); } catch {}
        }
        throw error;
      }
      hookRemovers = added;
      installed = true;
    }

    function apply(nextState) {
      if (closed) throw new Error("Block Player Interaction controller is destroyed.");
      state = nextState && typeof nextState === "object"
        ? nextState
        : SHARED.defaults();
      // Hooks read the current state at call time so enabling/disabling
      // Also Block Self takes effect immediately without re-installing hooks.
      if (state.blockPlayerInteraction === true) install();
      else uninstall();
    }

    function destroy() {
      if (closed) return;
      closed = true;
      uninstall();
      state = SHARED.defaults();
    }

    return { apply, destroy };
  }

  ROOT.PuppetClientInterfaceInteraction = Object.freeze({ create });

  console.info("[Puppet Client Interface Control] Block Player Interaction controller ready.");
})();
