/* Puppet Client Puppet Size — Bondage Club appearance adapter.
 *
 * Verified against current Bondage Club source (R135 / R136 alpha):
 * - Height assets live in Echo Clothing Ext's shared Height Adjustment group
 *   (额外身高_Luzi), never in a separate Puppet Client group. The group can also
 *   contain Echo's non-height tools (缩小地上, 缩小浮空); those items are never
 *   removed or rewritten unless the user explicitly equips a height item or the
 *   lock re-asserts its target over them.
 * - One authoritative modifier table lives in Puppet-Size-Shared.js
 *   (zoomModifier = adjustmentCm × 0.002; Echo originals and the added values
 *   share it). Two resolution stages use that same table and never sum:
 *   1. Echo's stage, CharacterAppearanceGetCurrentValue(C, "Height", "Zoom"),
 *      is dead in live BC R135 (zero call sites across all game scripts) but is
 *      still called by BC <= R130. A priority-1000 hook extends Echo's effective
 *      lookup so all 24 recognised names resolve to native Height zoom + the
 *      shared modifier. It is outermost (Echo's HookManager default priority is
 *      1), so it replaces Echo's private sum for those names instead of adding
 *      to it; Echo's OverrideZoom for 缩小地上 / 缩小浮空 stays untouched.
 *   2. The live BC R135 stage, CharacterAppearanceSetHeightModifiers(C), sets
 *      C.HeightRatio from the native Height item. A priority-1000 post-hook
 *      applies the same shared resolver once for any character wearing one of
 *      the 24 names. When stage 1 already ran inside this computation (legacy
 *      BC), stage 2 skips, so the modifier is never applied twice.
 * - Receiver bootstrap: both hooks above are installed when this module loads
 *   in runtime-2 (before login), so login appearance loading and the first
 *   room sync already resolve the shared assets and render the height for any
 *   character. Together with the wardrobe module's pre-login asset hooks this
 *   removes the post-login compose window. The executor's BC.create() adopts
 *   those hooks (never duplicates them) and adds only its character observer;
 *   destroy() removes observer, receiver hooks and wardrobe hooks. Receivers
 *   must run Puppet Client: stock and Echo-only receivers cannot resolve or
 *   render the added sizes (no native appearance representation exists).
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
      typeof SHARED.withZoomModifier !== "function" ||
      typeof SHARED.resolveHeightRatio !== "function" ||
      typeof SHARED.ASSET_GROUP !== "string" || !SHARED.ASSET_GROUP) {
    console.error("[Puppet Client Puppet Size] Shared model is unavailable or incompatible.");
    return;
  }

  const GROUP = SHARED.ASSET_GROUP;
  const FAMILY = typeof SHARED.ASSET_FAMILY === "string" && SHARED.ASSET_FAMILY
    ? SHARED.ASSET_FAMILY : "Female3DCG";
  const NATIVE_HEIGHT_GROUP = typeof SHARED.NATIVE_HEIGHT_GROUP === "string" && SHARED.NATIVE_HEIGHT_GROUP
    ? SHARED.NATIVE_HEIGHT_GROUP : "Height";
  const LOOKUP_HOOK = "CharacterAppearanceGetCurrentValue";
  const HEIGHT_HOOK = "CharacterAppearanceSetHeightModifiers";
  const OBSERVER_HOOK = "CharacterLoadCanvas";
  const LOOKUP_PRIORITY = 1000;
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

  // Per-computation markers (weak, so characters are never retained):
  // `computing` is set while our CharacterAppearanceSetHeightModifiers hook
  // computes; `lookupValue` stores the extended value returned by the
  // CharacterAppearanceGetCurrentValue stage during that computation so the
  // post-hook can confirm BC actually consumed it before skipping.
  const computing = new WeakSet();
  const lookupValue = new WeakMap();
  // Shared receiver hook handle installed at module load and adopted by the
  // executor controller. null after cleanup; a later controller reinstalls it.
  let receiverHooks = null;

  function sdkApi() {
    const sdk = ROOT.PuppetClientModSDK;
    const api = sdk && typeof sdk === "object" ? sdk.api : null;
    return api && typeof api.hookFunction === "function" ? api : null;
  }

  function errorText(error) {
    const text = error && typeof error.message === "string" && error.message ? error.message : String(error || "Unknown error.");
    return text.slice(0, 200);
  }

  function isFiniteNumber(value) {
    return typeof value === "number" && Number.isFinite(value);
  }

  // Thin validated wrappers over the one shared Height/Zoom formula. No local
  // height math lives in this adapter.
  function sharedWithZoomModifier(baseZoom, assetName) {
    try {
      const value = SHARED.withZoomModifier(baseZoom, assetName);
      return isFiniteNumber(value) ? value : null;
    } catch (error) {
      return null;
    }
  }

  function sharedResolveHeightRatio(baseRatio, assetName) {
    try {
      const value = SHARED.resolveHeightRatio(baseRatio, assetName);
      return isFiniteNumber(value) ? value : null;
    } catch (error) {
      return null;
    }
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

  function receiverWardrobe() {
    const wardrobe = ROOT.PuppetClientPuppetSizeWardrobe;
    return wardrobe && typeof wardrobe.findItem === "function" ? wardrobe : null;
  }

  function forceFullHeight() {
    const player = playerCharacter();
    return !!(player && player.VisualSettings && player.VisualSettings.ForceFullHeight === true);
  }

  // Native Height item zoom (0.9..1.0 in BC), read from the game lookup or
  // the character appearance. Returns null when no numeric zoom is available.
  function nativeHeightZoom(character) {
    let item = null;
    try {
      if (typeof ROOT.InventoryGet === "function") {
        item = ROOT.InventoryGet(character, NATIVE_HEIGHT_GROUP);
      }
    } catch (error) { item = null; }
    if (!item) {
      try {
        const appearance = character && Array.isArray(character.Appearance) ? character.Appearance : null;
        if (appearance) {
          for (const candidate of appearance) {
            const asset = candidate && candidate.Asset;
            const group = asset && asset.Group;
            if (group && group.Name === NATIVE_HEIGHT_GROUP) { item = candidate; break; }
          }
        }
      } catch (error) { item = null; }
    }
    const zoom = item && item.Asset ? item.Asset.ZoomModifier : undefined;
    return isFiniteNumber(zoom) ? zoom : null;
  }

  function receiverSafeFindItem(character) {
    if (!character || typeof character !== "object") return null;
    const wardrobe = receiverWardrobe();
    if (!wardrobe) return null;
    try {
      const entry = wardrobe.findItem(character);
      return entry && typeof entry === "object" ? entry : null;
    } catch (error) {
      return null;
    }
  }

  // ---- Height lookup extension (Echo's effective stage). ---------------------
  // Echo's original override added ZoomModifier for its 8 names on this legacy
  // function. Ours is installed at priority 1000 (Echo's progressiveHook
  // default is 1, so ours is outermost): it calls next(args) first, then
  // resolves the shared Height/Zoom value for all 24 recognised names from
  // the same Shared table, replacing Echo's sum for those names instead of
  // adding to it. Echo tools (缩小地上 / 缩小浮空) keep next()'s OverrideZoom.
  // Live BC R135 never calls this function; it remains inert there.
  function lookupHook(args, next) {
    const result = typeof next === "function" ? next(args) : undefined;
    try {
      if (!args || args[1] !== "Height" || args[2] !== "Zoom") return result;
      const character = args[0];
      if (!character || typeof character !== "object") return result;
      if (forceFullHeight()) return result;
      const entry = receiverSafeFindItem(character);
      if (!entry || !entry.item || entry.known !== true) return result;
      const assetName = typeof entry.assetName === "string" && entry.assetName ? entry.assetName : null;
      if (!assetName) return result;
      // Native base only: never reuse next(args)'s result here, because Echo's
      // priority-1 hook may already have added its own modifier to it. BC's
      // CharacterGetHeight defaults a missing/non-numeric native zoom to 1.
      let base = nativeHeightZoom(character);
      if (base === null) base = 1;
      const extended = sharedWithZoomModifier(base, assetName);
      if (extended === null) return result;
      if (computing.has(character)) {
        try { lookupValue.set(character, extended); } catch (error) { /* ignore */ }
      }
      return extended;
    } catch (error) { /* never break appearance lookups */ }
    return result;
  }

  // ---- Height application (live BC R135 stage). ------------------------------
  // BC sets C.HeightRatio from the native Height item just before this
  // post-hook runs. Apply the shared resolver once for any character wearing
  // any of the 24 recognised names. If the CharacterAppearanceGetCurrentValue
  // stage already handled this computation (legacy BC) and BC's resulting
  // HeightRatio reflects a change from BC's native-only value, skip so the
  // modifier is never applied twice. ForceFullHeight keeps BC's forced 1.0
  // ratio.
  function heightHook(args, next) {
    const character = args && args[0];
    const isCharacter = !!(character && typeof character === "object");
    if (isCharacter) {
      try { lookupValue.delete(character); } catch (error) { /* ignore */ }
      try { computing.add(character); } catch (error) { /* ignore */ }
    }
    let result;
    try {
      result = typeof next === "function" ? next(args) : undefined;
    } finally {
      if (isCharacter) {
        try { computing.delete(character); } catch (error) { /* ignore */ }
      }
    }
    try {
      let pendingLookup;
      if (isCharacter) {
        try {
          pendingLookup = lookupValue.get(character);
          lookupValue.delete(character);
        } catch (error) { pendingLookup = undefined; }
      }
      if (!isCharacter) return result;
      if (forceFullHeight()) return result;
      // Legacy BC consumes the CharacterAppearanceGetCurrentValue result
      // through CharacterGetHeight's 0..1 clamp. Skip only when the ratio BC
      // just produced matches that consumed value AND differs from BC's
      // native-only result; if both coincide (native base 1.0 with a positive
      // modifier), a non-consuming inspection call cannot be distinguished
      // from consumption, so Stage 2 applies the shared resolver instead of
      // letting an inspection call suppress the modifier.
      if (isFiniteNumber(pendingLookup) && isFiniteNumber(character.HeightRatio)) {
        const consumed = Math.max(0, Math.min(1, pendingLookup));
        const nativeZoom = nativeHeightZoom(character);
        const nativeOnly = nativeZoom === null ? 1 : Math.max(0, Math.min(1, nativeZoom));
        if (Math.abs(character.HeightRatio - consumed) <= 1e-9 &&
            Math.abs(character.HeightRatio - nativeOnly) > 1e-9) return result;
      }
      const entry = receiverSafeFindItem(character);
      if (!entry || !entry.item || entry.known !== true) return result;
      const assetName = typeof entry.assetName === "string" && entry.assetName ? entry.assetName : null;
      if (!assetName || entry.adjustmentCm === 0) return result;
      const propertyRatio = character.HeightRatio;
      let base = isFiniteNumber(propertyRatio) ? propertyRatio : null;
      const returnedRatio = isFiniteNumber(result) ? result : null;
      if (base === null) base = returnedRatio;
      if (base === null) return result;
      const nextRatio = sharedResolveHeightRatio(base, assetName);
      if (nextRatio === null) return result;
      if (isFiniteNumber(propertyRatio)) {
        if (nextRatio !== character.HeightRatio) character.HeightRatio = nextRatio;
      } else {
        character.HeightRatio = nextRatio;
      }
      return returnedRatio !== null ? nextRatio : result;
    } catch (error) { /* never break character drawing */ }
    return result;
  }

  // ---- Shared receiver hook lifecycle ----------------------------------------
  // Installed at module load (before login) and adopted by the executor
  // controller so login appearance loading and the first room sync already
  // apply the shared height for any character. destroy() removes both hooks.
  function installReceiverHooks(modApi) {
    const api = modApi && typeof modApi.hookFunction === "function" ? modApi : sdkApi();
    if (!api) return null;
    if (receiverHooks && receiverHooks.api === api && receiverHooks.ok === true) {
      return receiverHooks;
    }
    if (receiverHooks) {
      try { receiverHooks.destroy(); } catch (error) { /* ignore */ }
      receiverHooks = null;
    }
    const handle = {
      api,
      lookupRemover: null,
      heightRemover: null,
      ok: false,
      reason: null,
      destroy() {
        if (typeof handle.lookupRemover === "function") {
          try { handle.lookupRemover(); } catch (error) { /* ignore */ }
        }
        handle.lookupRemover = null;
        if (typeof handle.heightRemover === "function") {
          try { handle.heightRemover(); } catch (error) { /* ignore */ }
        }
        handle.heightRemover = null;
        handle.ok = false;
        if (receiverHooks === handle) receiverHooks = null;
      }
    };
    if (typeof ROOT[LOOKUP_HOOK] === "function") {
      // Optional compatibility stage: live R135 defines this function but
      // never calls it. Failure here must not disable the live height hook.
      try {
        const remove = api.hookFunction(LOOKUP_HOOK, LOOKUP_PRIORITY, lookupHook);
        if (typeof remove === "function") handle.lookupRemover = remove;
      } catch (error) { /* keep the live R135 height hook working */ }
    }
    if (typeof ROOT[HEIGHT_HOOK] !== "function") {
      handle.reason = "Bondage Club height modifier API is unavailable.";
    } else {
      try {
        const remove = api.hookFunction(HEIGHT_HOOK, HEIGHT_PRIORITY, heightHook);
        if (typeof remove === "function") handle.heightRemover = remove;
        else handle.reason = "Bondage Club height hook could not be installed.";
      } catch (error) {
        handle.reason = errorText(error);
      }
    }
    handle.ok = typeof handle.heightRemover === "function";
    receiverHooks = handle;
    return handle;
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
    let receiverHandle = null;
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
      return !!(receiverHandle && receiverHandle.ok === true &&
        typeof receiverHandle.heightRemover === "function" &&
        observerRemover && wardrobeHandle && wardrobeHandle.ok !== false);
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
      const receiverWasActive = !!(receiverHooks && receiverHooks.api === modApi && receiverHooks.ok === true);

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

      // Adopt the pre-login receiver hooks when present; never duplicate them.
      try {
        if (!receiverHandle || receiverHandle.api !== modApi || receiverHandle.ok !== true) {
          receiverHandle = installReceiverHooks(modApi);
        }
      } catch (error) {
        receiverHandle = null;
        reason = reason || errorText(error);
      }
      if (!receiverHandle) {
        reason = reason || "Puppet Client Mod SDK is unavailable; height hooks were not installed.";
      } else if (receiverHandle.ok !== true) {
        reason = reason || receiverHandle.reason || "Bondage Club height hook could not be installed.";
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
      // After an in-page logout the receiver hooks were removed; when they are
      // installed again after relogin, repair the local canvas once (quiet,
      // no account sync or room update) if a recognised height item is worn.
      if (active && !receiverWasActive && typeof ROOT.CharacterRefresh === "function") {
        const player = playerCharacter();
        const entry = player ? safeFindItem(player) : null;
        if (entry && entry.item && entry.known === true) {
          suppressDepth += 1;
          try {
            ROOT.CharacterRefresh(player, false, false);
          } catch (error) { /* canvas repair is best effort */ }
          finally {
            suppressDepth -= 1;
          }
        }
      }
      return { ok: active, hookActive: active, reason: active ? null : (reason || "Height Adjustment hooks could not be installed.") };
    }

    function destroy() {
      if (closed) return;
      closed = true;
      if (typeof observerRemover === "function") {
        try { observerRemover(); } catch (error) { /* ignore */ }
      }
      observerRemover = null;
      if (receiverHandle && typeof receiverHandle.destroy === "function") {
        try { receiverHandle.destroy(); } catch (error) { /* ignore */ }
      }
      receiverHandle = null;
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

  try {
    const api = sdkApi();
    if (api) installReceiverHooks(api);
  } catch (error) { /* create() retries when the executor composes */ }

  ROOT.PuppetClientPuppetSizeBC = Object.freeze({ create: create });
  console.info("[Puppet Client Puppet Size] Bondage Club adapter loaded.");
})();
