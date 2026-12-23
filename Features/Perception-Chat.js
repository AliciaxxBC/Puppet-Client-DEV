/* Puppet Client Perception chat filter.
 * Hides only BC system Action notifications about clothing or restraint
 * changes made to the player while the matching Perception option is active.
 * Uses BC's own message-handler pipeline at priority 320 (after arousal and
 * BC's sensory-deprivation hiders, before the display handler at 500).
 * The handler is registered lazily while Perception is active and removed by
 * exact identity when no longer needed. Pure local filtering: no network
 * messages, no chat-history scans and no modification of other handlers.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  if (ROOT.PuppetClientPerceptionChat) return;

  const SHARED = ROOT.PuppetClientPerceptionShared;
  if (!SHARED || typeof SHARED.isActive !== "function" ||
      typeof SHARED.sanitise !== "function" ||
      typeof SHARED.buildSettingPrefixes !== "function" ||
      typeof SHARED.shouldSuppressMessage !== "function") {
    console.error("[Puppet Client Perception] Shared model is unavailable; chat filter cannot start.");
    return;
  }

  const PRIORITY = 320;
  const DESCRIPTION = "Puppet Client Perception: hide unnoticed clothing and restraint notifications";
  const TABLE_NAMES = Object.freeze([
    "TypedItemDataLookup",
    "ModularItemDataLookup",
    "VibratorModeDataLookup",
    "VariableHeightDataLookup",
    "TextItemDataLookup",
    "NoArchItemDataLookup"
  ]);

  // BC classic scripts may hold globals as window properties or as top-level
  // lexical bindings. Resolve both without caching across reconnect.
  function readGlobal(root, name) {
    if (root && root[name] !== undefined) return root[name];
    switch (name) {
      case "Player": return typeof Player !== "undefined" ? Player : undefined;
      case "ChatRoomRegisterMessageHandler":
        return typeof ChatRoomRegisterMessageHandler !== "undefined" ? ChatRoomRegisterMessageHandler : undefined;
      case "ChatRoomMessageHandlers":
        return typeof ChatRoomMessageHandlers !== "undefined" ? ChatRoomMessageHandlers : undefined;
      case "TypedItemDataLookup":
        return typeof TypedItemDataLookup !== "undefined" ? TypedItemDataLookup : undefined;
      case "ModularItemDataLookup":
        return typeof ModularItemDataLookup !== "undefined" ? ModularItemDataLookup : undefined;
      case "VibratorModeDataLookup":
        return typeof VibratorModeDataLookup !== "undefined" ? VibratorModeDataLookup : undefined;
      case "VariableHeightDataLookup":
        return typeof VariableHeightDataLookup !== "undefined" ? VariableHeightDataLookup : undefined;
      case "TextItemDataLookup":
        return typeof TextItemDataLookup !== "undefined" ? TextItemDataLookup : undefined;
      case "NoArchItemDataLookup":
        return typeof NoArchItemDataLookup !== "undefined" ? NoArchItemDataLookup : undefined;
      default: return undefined;
    }
  }

  function create(env) {
    const options = env && typeof env === "object" ? env : {};
    const root = options.root || ROOT;

    let state = SHARED.defaults();
    let active = false;
    let destroyed = false;
    let registered = false;
    let warnedUnavailable = false;
    let settingPrefixes = null;
    let handler = null;

    function getSettingPrefixes() {
      if (settingPrefixes && settingPrefixes.length > 0) return settingPrefixes;
      const tables = [];
      for (const name of TABLE_NAMES) {
        const table = readGlobal(root, name);
        if (table && typeof table === "object") tables.push(table);
      }
      if (tables.length === 0) return settingPrefixes;
      const prefixes = SHARED.buildSettingPrefixes(tables);
      if (Array.isArray(prefixes) && prefixes.length > 0) settingPrefixes = prefixes;
      return settingPrefixes;
    }

    function buildHandler() {
      if (handler) return handler;
      handler = {
        Description: DESCRIPTION,
        Priority: PRIORITY,
        Callback(data, sender, msg, metadata) {
          try {
            if (destroyed || !active) return false;
            const player = readGlobal(root, "Player");
            const own = player && player.MemberNumber != null ? Number(player.MemberNumber) : 0;
            if (!Number.isFinite(own) || own <= 0) return false;
            const prefixes = getSettingPrefixes();
            return SHARED.shouldSuppressMessage(data, metadata, state, {
              playerMemberNumber: own,
              settingPrefixes: prefixes || []
            }) === true;
          } catch (error) {
            // Never let a filter bug swallow chat.
            return false;
          }
        }
      };
      return handler;
    }

    function registerHandler() {
      if (destroyed) return false;
      if (registered) return true;
      const register = readGlobal(root, "ChatRoomRegisterMessageHandler");
      if (typeof register !== "function") {
        if (!warnedUnavailable) {
          warnedUnavailable = true;
          console.warn("[Puppet Client Perception] ChatRoomRegisterMessageHandler is unavailable; chat notifications cannot be filtered.");
        }
        return false;
      }
      const current = buildHandler();
      const list = readGlobal(root, "ChatRoomMessageHandlers");
      if (Array.isArray(list) && list.indexOf(current) !== -1) {
        registered = true;
        return true;
      }
      try {
        register(current);
        registered = true;
        return true;
      } catch (error) {
        console.error("[Puppet Client Perception] Could not register the chat filter:", error);
        registered = false;
        return false;
      }
    }

    // BC exposes no handler unregister API. Remove only our exact handler
    // object; if the handler list is unavailable, keep `registered` set so a
    // later active apply cannot create a duplicate (the callback is inert).
    function unregisterHandler() {
      if (!handler) {
        registered = false;
        return false;
      }
      const list = readGlobal(root, "ChatRoomMessageHandlers");
      if (!Array.isArray(list)) return false;
      for (let index = list.length - 1; index >= 0; index -= 1) {
        if (list[index] === handler) {
          list.splice(index, 1);
          registered = false;
          return true;
        }
      }
      // Our handler is not in the live list; allow a fresh registration later.
      registered = false;
      return false;
    }

    function apply(nextState) {
      if (destroyed) return;
      state = SHARED.sanitise(nextState);
      active = SHARED.isActive(state);
      if (active) registerHandler();
      else {
        // Mark inert first so an unremovable handler can never suppress.
        unregisterHandler();
      }
    }

    function destroy() {
      if (destroyed) return;
      active = false;
      destroyed = true;
      unregisterHandler();
      handler = null;
      registered = false;
      settingPrefixes = null;
      state = SHARED.defaults();
    }

    return Object.freeze({
      apply,
      destroy,
      getHandler: () => handler,
      isRegistered: () => registered
    });
  }

  ROOT.PuppetClientPerceptionChat = Object.freeze({
    create,
    PRIORITY,
    DESCRIPTION
  });

  console.info("[Puppet Client Perception] Chat filter ready.");
})();
