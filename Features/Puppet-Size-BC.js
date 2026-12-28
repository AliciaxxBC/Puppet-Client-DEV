/* Puppet Client Puppet Size — Bondage Club appearance adapter.
 *
 * Verified against current Bondage Club source (R135 / R136 alpha):
 * - Height assets live in Echo Clothing Ext's shared Height Adjustment group
 *   (额外身高_Luzi), never in a separate Puppet Client group. The group can also
 *   contain Echo's non-height tools (缩小地上, 缩小浮空); those items are never
 *   removed or rewritten unless the user explicitly equips a height item or the
 *   lock re-asserts its target over them.
 * - CharacterLoadCanvas(C) calls CharacterAppearanceSetHeightModifiers(C), which
 *   sets C.HeightRatio (native Height item zoom, or 1 when ForceFullHeight is on).
 *   A priority-1000 post-hook adds one recognised height asset's delta once, for
 *   any character wearing it. Echo's CharacterAppearanceGetCurrentValue hook is
 *   dead in current BC (zero call sites), so it is not used.
 * - CharacterLoadCanvas(Player) runs for every local appearance path (Change
 *   Clothes select/remove/cancel, CharacterRefresh, room single-item and full
 *   character sync). A guarded post-observer adopts external wardrobe changes
 *   while unlocked and re-asserts the locked height item while Lock is enabled.
 * - Own writes use InventoryWear(Player, name, GROUP, "Default", ..., false) or
 *   InventoryRemove(Player, GROUP, false), then one CharacterRefresh(Player,
 *   false, false), ServerPlayerAppearanceSync() and
 *   ChatRoomCharacterItemUpdate(Player, GROUP) — only when the worn asset
 *   actually changes. Passive observation sends no network messages.
 * - No timers, polling, observers or extra network messages exist.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const SHARED = ROOT.PuppetClientPuppetSizeShared || null;
  if (!SHARED || typeof SHARED.assetForAdjustment !== "function" ||
      typeof SHARED.ASSET_GROUP !== "string" || !SHARED.ASSET_GROUP) {
    console.error("[Puppet Client Puppet Size] Shared model is unavailable or incompatible.");
    return;
  }

  const GROUP = SHARED.ASSET_GROUP;
  const FAMILY = typeof SHARED.ASSET_FAMILY === "string" && SHARED.ASSET_FAMILY
    ? SHARED.ASSET_FAMILY : "Female3DCG";
  const RATIO_PER_CM = Number.isFinite(SHARED.RATIO_PER_CM) ? SHARED.RATIO_PER_CM : 0.002;
  const MIN_RATIO = Number.isFinite(SHARED.MIN_HEIGHT_RATIO) ? SHARED.MIN_HEIGHT_RATIO : 0.15;
  const MAX_RATIO = Number.isFinite(SHARED.MAX_HEIGHT_RATIO) ? SHARED.MAX_HEIGHT_RATIO : 2.0;
  const HEIGHT_HOOK = "CharacterAppearanceSetHeightModifiers";
  const OBSERVER_HOOK = "CharacterLoadCanvas";
  const HEIGHT_PRIORITY = 1000;
  const OBSERVER_PRIORITY = 900;
  const NONE_KEY = "__none__";
  const OTHER_PREFIX = "other:";
  const DEFAULT_UNAVAILABLE_REASON = "Height Adjustment assets are unavailable.";

  const WRITE_ERROR = "Puppet Size could not update the appearance.";
  const REMOVE_ERROR = "Puppet Size could not remove the height item.";
  const UNAVAILABLE_ERROR = "Puppet Size is unavailable.";
  const PLAYER_ERROR = "The Puppet is unavailable.";
  const INVALID_ERROR = "Invalid Puppet Size adjustment.";

  function sdkApi() {
    const sdk = ROOT.PuppetClientModSDK;
    const api = sdk && typeof sdk === "object" ? sdk.api : null;
    return api && typeof api.hookFunction === "function" ? api : null;
  }

  function errorText(error) {
    const text = error && typeof error.message === "string" && error.message ? error.message : String(error || "Unknown error.");
    return text.slice(0, 200);
  }

  function round6(value) {
    const rounded = Math.round(value * 1000000) / 1000000;
    return rounded === 0 ? 0 : rounded;
  }

  function clampRatio(value) {
    if (typeof SHARED.clampHeightRatio === "function") {
      try {
        const clamped = SHARED.clampHeightRatio(value);
        if (typeof clamped === "number" && Number.isFinite(clamped)) return round6(clamped);
      } catch (error) { /* fall back to local clamp */ }
    }
    return round6(Math.max(MIN_RATIO, Math.min(MAX_RATIO, value)));
  }

  function assetForAdjustment(cm) {
    if (typeof cm !== "number" || !Number.isFinite(cm)) return null;
    try {
      const entry = SHARED.assetForAdjustment(cm);
      if (!entry || typeof entry !== "object" || typeof entry.assetName !== "string" || !entry.assetName) return null;
      if (typeof entry.adjustmentCm !== "number" || !Number.isFinite(entry.adjustmentCm)) return null;
      return entry;
    } catch (error) {
      return null;
    }
  }

  function playerCharacter() {
    const player = ROOT.Player;
    return player && typeof player === "object" ? player : null;
  }

  function create(options) {
    const opts = options && typeof options === "object" ? options : {};
    const modApi = opts.modApi && typeof opts.modApi.hookFunction === "function" ? opts.modApi : sdkApi();
    if (!modApi) return null;
    const wardrobe = opts.wardrobe && typeof opts.wardrobe.findItem === "function"
      ? opts.wardrobe : (ROOT.PuppetClientPuppetSizeWardrobe || null);
    if (!wardrobe || typeof wardrobe.findItem !== "function" ||
        typeof wardrobe.availability !== "function" || typeof wardrobe.install !== "function") {
      return null;
    }
    const getPolicy = typeof opts.getPolicy === "function" ? opts.getPolicy : function () { return null; };
    const onExternalChange = typeof opts.onExternalChange === "function" ? opts.onExternalChange : null;

    let closed = false;
    let heightRemover = null;
    let observerRemover = null;
    let wardrobeHandle = null;
    let suppressDepth = 0;
    let lastKey = NONE_KEY;

    function safeFindItem(character) {
      if (!character || typeof character !== "object") return null;
      try {
        const entry = wardrobe.findItem(character);
        return entry && typeof entry === "object" ? entry : null;
      } catch (error) {
        return null;
      }
    }

    // Known height assets use their asset name as key. Non-height occupants of
    // the shared Echo group (for example 缩小地上) get a distinct key so the
    // unlocked observer can report the change without removing the Echo item.
    function keyOf(entry) {
      if (!entry || !entry.item) return NONE_KEY;
      if (entry.known === true && typeof entry.assetName === "string" && entry.assetName) return entry.assetName;
      const name = typeof entry.assetName === "string" ? entry.assetName : "";
      return OTHER_PREFIX + name;
    }

    function availability() {
      try {
        const info = wardrobe.availability();
        if (info && typeof info === "object") {
          return {
            ok: info.ok === true,
            reason: typeof info.reason === "string" && info.reason ? info.reason : null
          };
        }
      } catch (error) { /* fall through */ }
      return { ok: false, reason: DEFAULT_UNAVAILABLE_REASON };
    }

    function resolveAvailability(retry) {
      let avail = availability();
      if (!avail.ok && retry === true && typeof wardrobe.ensureRegistered === "function") {
        try { wardrobe.ensureRegistered(); } catch (error) { /* availability() below reports the result */ }
        avail = availability();
      }
      return avail;
    }

    function hooksActive() {
      return !!(heightRemover && observerRemover && wardrobeHandle && wardrobeHandle.ok !== false);
    }

    function read() {
      const player = playerCharacter();
      const entry = player ? safeFindItem(player) : null;
      const hasItem = !!(entry && entry.item);
      const known = hasItem && entry.known === true &&
        typeof entry.assetName === "string" && entry.assetName &&
        typeof entry.adjustmentCm === "number" && Number.isFinite(entry.adjustmentCm);
      const avail = resolveAvailability(true);
      const active = hooksActive();
      return {
        wornAssetName: hasItem && typeof entry.assetName === "string" && entry.assetName ? entry.assetName : null,
        wornAdjustmentCm: known ? entry.adjustmentCm : null,
        known,
        hasForeignItem: hasItem && !known,
        applied: known,
        assetsAvailable: avail.ok,
        assetsReason: avail.ok ? null : (avail.reason || DEFAULT_UNAVAILABLE_REASON),
        hookActive: active,
        supported: active && avail.ok
      };
    }

    // ---- Height application: add one asset delta after BC computes HeightRatio.
    // Works for every one of the 24 shared height assets (including Echo's 8
    // original assets) and for every character wearing one. Non-height Echo
    // items in the same group leave the native result untouched.
    function heightHook(args, next) {
      const result = typeof next === "function" ? next(args) : undefined;
      try {
        const character = args && args[0];
        if (!character || typeof character !== "object") return result;
        // This setting forces a 1.0 ratio and bypasses native height modifiers;
        // do not add a delta on top of it.
        const player = playerCharacter();
        if (player && player.VisualSettings && player.VisualSettings.ForceFullHeight === true) return result;
        const entry = safeFindItem(character);
        if (!entry || !entry.item || entry.known !== true) return result;
        const cm = entry.adjustmentCm;
        if (typeof cm !== "number" || !Number.isFinite(cm) || cm === 0) return result;
        const propertyRatio = character.HeightRatio;
        let base = typeof propertyRatio === "number" && Number.isFinite(propertyRatio) ? propertyRatio : null;
        const returnedRatio = typeof result === "number" && Number.isFinite(result) ? result : null;
        if (base === null) base = returnedRatio;
        if (base === null) return result;
        const nextRatio = clampRatio(round6(base + cm * RATIO_PER_CM));
        if (propertyRatio !== null && propertyRatio !== undefined) {
          if (nextRatio !== character.HeightRatio) character.HeightRatio = nextRatio;
        } else if (returnedRatio === null) {
          character.HeightRatio = nextRatio;
        }
        return returnedRatio !== null ? nextRatio : result;
      } catch (error) { /* never break character drawing */ }
      return result;
    }

    // ---- Writes -----------------------------------------------------------------
    function writeAsset(player, assetName, liveAsset) {
      if (typeof ROOT.InventoryWear === "function") {
        const item = ROOT.InventoryWear(player, assetName, GROUP, "Default", null, null, null, false);
        if (item != null) return true;
      }
      if (typeof ROOT.CharacterAppearanceSetItem === "function" && liveAsset) {
        const item = ROOT.CharacterAppearanceSetItem(player, GROUP, liveAsset, {
          color: [], difficultyFactor: 0, initExtendedItem: false
        });
        return item != null;
      }
      throw new Error("Bondage Club appearance write API is unavailable.");
    }

    function restoreOccupant(player, before) {
      try {
        if (!before || !before.item) {
          if (typeof ROOT.InventoryRemove === "function") {
            ROOT.InventoryRemove(player, GROUP, false);
            return true;
          }
          if (typeof ROOT.CharacterAppearanceSetItem === "function") {
            ROOT.CharacterAppearanceSetItem(player, GROUP, null);
            return true;
          }
          return false;
        }
        const beforeAsset = before.item.Asset;
        const beforeName = beforeAsset && typeof beforeAsset.Name === "string" && beforeAsset.Name
          ? beforeAsset.Name : before.assetName;
        if (typeof beforeName !== "string" || !beforeName) return false;
        return writeAsset(player, beforeName, beforeAsset);
      } catch (error) {
        return false;
      }
    }

    // Returns null on success or a short error text when refresh/sync fails.
    function refreshAndSync(player) {
      let error = null;
      suppressDepth += 1;
      try {
        ROOT.CharacterRefresh(player, false, false);
      } catch (caught) {
        error = errorText(caught);
      } finally {
        suppressDepth -= 1;
      }
      try {
        if (typeof ROOT.ServerPlayerAppearanceSync === "function") ROOT.ServerPlayerAppearanceSync();
      } catch (caught) {
        if (!error) error = errorText(caught);
      }
      try {
        if (typeof ROOT.ChatRoomCharacterItemUpdate === "function") {
          ROOT.ChatRoomCharacterItemUpdate(player, GROUP);
        }
      } catch (caught) {
        if (!error) error = errorText(caught);
      }
      return error;
    }

    function applyAsset(player, target) {
      if (closed) return { ok: false, changed: false, error: UNAVAILABLE_ERROR };
      if (!player) return { ok: false, changed: false, error: PLAYER_ERROR };
      if (!target || typeof target.assetName !== "string" || !target.assetName) {
        return { ok: false, changed: false, error: INVALID_ERROR };
      }
      if (typeof ROOT.InventoryWear !== "function" && typeof ROOT.CharacterAppearanceSetItem !== "function") {
        return { ok: false, changed: false, error: "Bondage Club appearance write API is unavailable." };
      }
      if (typeof ROOT.CharacterRefresh !== "function") {
        return { ok: false, changed: false, error: "Bondage Club refresh API is unavailable." };
      }
      const avail = resolveAvailability(true);
      if (!avail.ok) {
        return {
          ok: false, changed: false,
          error: "Height Adjustment assets are unavailable" + (avail.reason ? " (" + avail.reason + ")" : "") + "."
        };
      }

      const before = safeFindItem(player);
      // Explicit selection and lock enforcement replace any occupant of the
      // shared group, including Echo's non-height tools.
      if (before && before.item && before.known === true && before.assetName === target.assetName) {
        lastKey = target.assetName;
        return { ok: true, changed: false };
      }

      let live = null;
      try {
        if (typeof wardrobe.asset === "function") live = wardrobe.asset(target.adjustmentCm);
      } catch (error) { live = null; }
      if (live && (typeof live.Name !== "string" || live.Name !== target.assetName)) live = null;
      if (live && live.Group && live.Group.Name && live.Group.Name !== GROUP) live = null;
      if (!live && typeof ROOT.AssetGet === "function") {
        try { live = ROOT.AssetGet(FAMILY, GROUP, target.assetName); } catch (error) { live = null; }
        if (live && live.Name !== target.assetName) live = null;
        if (live && live.Group && live.Group.Name && live.Group.Name !== GROUP) live = null;
      }
      if (!live) return { ok: false, changed: false, error: "Height Adjustment assets are unavailable." };

      const beforeKey = keyOf(before);
      suppressDepth += 1;
      try {
        const wrote = writeAsset(player, target.assetName, live);
        if (!wrote) {
          const now = safeFindItem(player);
          lastKey = keyOf(now);
          return { ok: false, changed: keyOf(now) !== beforeKey, error: WRITE_ERROR };
        }
        const after = safeFindItem(player);
        if (!after || !after.item || after.known !== true || after.assetName !== target.assetName) {
          restoreOccupant(player, before);
          const now = safeFindItem(player);
          lastKey = keyOf(now);
          return { ok: false, changed: keyOf(now) !== beforeKey, error: WRITE_ERROR };
        }
        lastKey = target.assetName;
        const syncError = refreshAndSync(player);
        if (syncError) {
          return {
            ok: false, changed: true,
            error: "Height Adjustment was equipped, but the appearance refresh or synchronisation failed: " + syncError
          };
        }
        return { ok: true, changed: true };
      } catch (error) {
        lastKey = keyOf(safeFindItem(player));
        return { ok: false, changed: false, error: errorText(error) };
      } finally {
        suppressDepth -= 1;
      }
    }

    function equip(adjustmentCm) {
      const target = assetForAdjustment(adjustmentCm);
      if (!target) return { ok: false, changed: false, error: INVALID_ERROR };
      return applyAsset(playerCharacter(), target);
    }

    function remove() {
      if (closed) return { ok: false, changed: false, error: UNAVAILABLE_ERROR };
      const player = playerCharacter();
      if (!player) return { ok: false, changed: false, error: PLAYER_ERROR };
      if (typeof ROOT.InventoryRemove !== "function" && typeof ROOT.CharacterAppearanceSetItem !== "function") {
        return { ok: false, changed: false, error: "Bondage Club appearance write API is unavailable." };
      }
      if (typeof ROOT.CharacterRefresh !== "function") {
        return { ok: false, changed: false, error: "Bondage Club refresh API is unavailable." };
      }

      const before = safeFindItem(player);
      if (!before || !before.item) {
        lastKey = NONE_KEY;
        return { ok: true, changed: false };
      }
      if (before.known !== true) {
        // Echo's non-height tools (or any unknown occupant) are left untouched.
        lastKey = keyOf(before);
        return { ok: true, changed: false };
      }
      const beforeKey = keyOf(before);

      suppressDepth += 1;
      try {
        if (typeof ROOT.InventoryRemove === "function") {
          ROOT.InventoryRemove(player, GROUP, false);
        } else {
          ROOT.CharacterAppearanceSetItem(player, GROUP, null);
        }
        const after = safeFindItem(player);
        if (after && after.item) {
          lastKey = keyOf(after);
          return { ok: false, changed: keyOf(after) !== beforeKey, error: REMOVE_ERROR };
        }
        lastKey = NONE_KEY;
        const syncError = refreshAndSync(player);
        if (syncError) {
          return {
            ok: false, changed: true,
            error: "Height Adjustment was removed, but the appearance refresh or synchronisation failed: " + syncError
          };
        }
        return { ok: true, changed: true };
      } catch (error) {
        lastKey = keyOf(safeFindItem(player));
        return { ok: false, changed: false, error: errorText(error) };
      } finally {
        suppressDepth -= 1;
      }
    }

    // ---- Canvas observer: lock enforcement + unlocked wardrobe adoption. --------
    function reconcilePlayer(player) {
      const entry = safeFindItem(player);
      const key = keyOf(entry);

      let policy = null;
      try { policy = getPolicy(); } catch (error) { policy = null; }
      if (policy && policy.lockEnabled === true) {
        const target = assetForAdjustment(policy.adjustmentCm);
        if (!target) { lastKey = key; return; }
        if (key === target.assetName) { lastKey = key; return; }
        // Locked: restore the selected height item over any other group
        // occupant (height item, Echo tool or unknown) without notifying the
        // executor.
        applyAsset(player, target);
        lastKey = keyOf(safeFindItem(player));
        return;
      }

      if (key === lastKey) return;
      lastKey = key;
      if (!onExternalChange) return;

      const hasItem = !!(entry && entry.item);
      const known = hasItem && entry.known === true &&
        typeof entry.assetName === "string" && entry.assetName &&
        typeof entry.adjustmentCm === "number" && Number.isFinite(entry.adjustmentCm);
      const change = {
        kind: !hasItem ? "removed" : (known ? "selected" : "unknown"),
        assetName: hasItem && typeof entry.assetName === "string" && entry.assetName ? entry.assetName : null,
        adjustmentCm: known ? entry.adjustmentCm : null,
        known
      };
      try {
        onExternalChange(change);
      } catch (error) {
        console.warn("[Puppet Client Puppet Size] Wardrobe reconciliation failed:", error);
      }
    }

    function refreshHook(args, next) {
      const result = typeof next === "function" ? next(args) : undefined;
      try {
        if (closed || suppressDepth > 0) return result;
        const player = playerCharacter();
        const character = args && args[0];
        if (!player || character !== player) return result;
        reconcilePlayer(player);
      } catch (error) { /* never break CharacterLoadCanvas */ }
      return result;
    }

    // ---- Hook lifecycle ---------------------------------------------------------
    function installHooks() {
      if (closed) return { ok: false, hookActive: false, reason: UNAVAILABLE_ERROR };
      let reason = null;

      if (wardrobeHandle && wardrobeHandle.ok === false) {
        try {
          if (typeof wardrobeHandle.destroy === "function") wardrobeHandle.destroy();
        } catch (error) { /* retry install below */ }
        wardrobeHandle = null;
      }
      if (!wardrobeHandle) {
        try {
          wardrobeHandle = wardrobe.install(modApi) || null;
        } catch (error) {
          wardrobeHandle = null;
          reason = errorText(error);
        }
      }
      if (!wardrobeHandle) {
        reason = reason || "Height Adjustment wardrobe hooks could not be installed.";
      } else if (wardrobeHandle.ok === false) {
        reason = reason || (typeof wardrobeHandle.reason === "string" && wardrobeHandle.reason
          ? wardrobeHandle.reason : "Height Adjustment wardrobe hooks are not active.");
      }

      if (!heightRemover) {
        if (typeof ROOT[HEIGHT_HOOK] !== "function") {
          reason = reason || "Bondage Club height modifier API is unavailable.";
        } else {
          try {
            const remover = modApi.hookFunction(HEIGHT_HOOK, HEIGHT_PRIORITY, heightHook);
            if (typeof remover === "function") heightRemover = remover;
            else reason = reason || "Bondage Club height hook could not be installed.";
          } catch (error) {
            reason = reason || errorText(error);
          }
        }
      }

      if (!observerRemover) {
        if (typeof ROOT[OBSERVER_HOOK] !== "function") {
          reason = reason || "Bondage Club canvas API is unavailable.";
        } else {
          try {
            const remover = modApi.hookFunction(OBSERVER_HOOK, OBSERVER_PRIORITY, refreshHook);
            if (typeof remover === "function") observerRemover = remover;
            else reason = reason || "Bondage Club canvas hook could not be installed.";
          } catch (error) {
            reason = reason || errorText(error);
          }
        }
      }

      try {
        if (typeof wardrobe.ensureRegistered === "function") wardrobe.ensureRegistered();
      } catch (error) { /* availability() reports readiness */ }

      const active = hooksActive();
      if (active) lastKey = keyOf(safeFindItem(playerCharacter()));
      return { ok: active, hookActive: active, reason: active ? null : (reason || "Height Adjustment hooks could not be installed.") };
    }

    function destroy() {
      if (closed) return;
      closed = true;
      if (typeof heightRemover === "function") {
        try { heightRemover(); } catch (error) { /* ignore */ }
      }
      heightRemover = null;
      if (typeof observerRemover === "function") {
        try { observerRemover(); } catch (error) { /* ignore */ }
      }
      observerRemover = null;
      if (wardrobeHandle && typeof wardrobeHandle.destroy === "function") {
        try { wardrobeHandle.destroy(); } catch (error) { /* ignore */ }
      }
      wardrobeHandle = null;
    }

    lastKey = keyOf(safeFindItem(playerCharacter()));
    installHooks();

    return Object.freeze({
      installHooks: installHooks,
      read: read,
      equip: equip,
      remove: remove,
      destroy: destroy
    });
  }

  ROOT.PuppetClientPuppetSizeBC = Object.freeze({ create: create });
  console.info("[Puppet Client Puppet Size] Bondage Club adapter loaded.");
})();
