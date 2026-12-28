/* Echo Puppet Size Compat receiver height rendering.
 *
 * Adds height rendering for the 24 shared Echo Height Adjustment items
 * (group 额外身高_Luzi, -150..+80 cm in 10 cm steps) on Echo-only receivers
 * without Puppet Client. Stateless: the worn appearance asset is the only
 * input, so the same rules apply to local Player and remote characters.
 *
 * Live Bondage Club R135:
 * - CharacterAppearanceSetHeightModifiers(C) sets C.HeightRatio from the
 *   native Height item. A priority-1000 post-next hook applies the shared
 *   resolver once (clamp 0.15..2.0) for any wearer of one of the 24 names.
 *   ForceFullHeight, 0 cm, Echo utility items and unknown names are untouched.
 *
 * Legacy Bondage Club where CharacterAppearanceGetCurrentValue is still called:
 * - Priority-1000 extension of Echo's effective Height/Zoom lookup returns
 *   native Height ZoomModifier (default 1) + shared modifier, unclamped, for
 *   all 24 names. Because ours runs outermost, it replaces Echo's private
 *   priority-1 sum for the 8 originals and extends the same lookup to the 16
 *   added names. Echo utility items (缩小地上 / 缩小浮空) keep Echo's OverrideZoom.
 * - Stage 2 skips only when BC consumed that Stage 1 lookup value during the
 *   same computation (clamped 0..1, differs from native-only), so the modifier
 *   is applied exactly once. An inspection call cannot suppress the modifier.
 *
 * Puppet Client coexistence:
 * - options.isSuppressed() reports whether Puppet Client's height hook is
 *   active. When true, both hooks act as pure pass-throughs, so Puppet Client
 *   stays the only modifier source (no double application in either hook order).
 *
 * No writes, network messages, storage, timers, polling, observers, rAF or
 * Puppet Client globals. Hooks are removed on destroy().
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const SHARED = ROOT.EchoPuppetSizeCompatShared || null;
  if (!SHARED ||
      typeof SHARED.ASSET_GROUP !== "string" || !SHARED.ASSET_GROUP ||
      typeof SHARED.zoomModifierForAssetName !== "function" ||
      typeof SHARED.withZoomModifier !== "function" ||
      typeof SHARED.resolveHeightRatio !== "function" ||
      typeof SHARED.adjustmentForAssetName !== "function") {
    console.error("[Echo Puppet Size Compat] Shared model is unavailable; height rendering was not installed.");
    return;
  }

  const GROUP = SHARED.ASSET_GROUP;
  const NATIVE_HEIGHT_GROUP = typeof SHARED.NATIVE_HEIGHT_GROUP === "string" && SHARED.NATIVE_HEIGHT_GROUP
    ? SHARED.NATIVE_HEIGHT_GROUP : "Height";
  const LOOKUP_HOOK = "CharacterAppearanceGetCurrentValue";
  const HEIGHT_HOOK = "CharacterAppearanceSetHeightModifiers";
  const LOOKUP_PRIORITY = 1000;
  const HEIGHT_PRIORITY = 1000;

  function errorText(error) {
    return String(error && error.message ? error.message : error || "Unknown error.").slice(0, 200);
  }

  function isFiniteNumber(value) {
    return typeof value === "number" && Number.isFinite(value);
  }

  function callNext(args, next) {
    return typeof next === "function" ? next(args) : undefined;
  }

  // Thin validated wrappers over the one shared height table. No local height
  // math lives in this module.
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

  function forceFullHeight() {
    const player = ROOT.Player;
    return !!(player && player.VisualSettings && player.VisualSettings.ForceFullHeight === true);
  }

  // Worn item in a group: BC's InventoryGet when available, else appearance scan.
  function wornGroupItem(character, groupName) {
    if (!character || typeof character !== "object") return null;
    try {
      if (typeof ROOT.InventoryGet === "function") {
        const item = ROOT.InventoryGet(character, groupName);
        if (item && item.Asset) return item;
      }
    } catch (error) { /* fall back to the appearance scan */ }
    try {
      const appearance = Array.isArray(character.Appearance) ? character.Appearance : null;
      if (!appearance) return null;
      for (const candidate of appearance) {
        const asset = candidate && candidate.Asset;
        const group = asset && asset.Group;
        if (asset && group && group.Name === groupName) return candidate;
      }
    } catch (error) { /* ignore */ }
    return null;
  }

  // Recognized shared Height Adjustment asset name worn by the character.
  // Echo utility items (缩小地上 / 缩小浮空) and unknown names return null.
  function wornHeightAssetName(character) {
    const item = wornGroupItem(character, GROUP);
    const asset = item && item.Asset;
    const name = asset && typeof asset.Name === "string" && asset.Name ? asset.Name : null;
    if (!name) return null;
    try {
      if (SHARED.adjustmentForAssetName(name) === null) return null;
    } catch (error) {
      return null;
    }
    return name;
  }

  // Native Height item zoom (0.9..1.0 in BC), read from the game lookup or the
  // character appearance. Returns null when no numeric zoom is available.
  function nativeHeightZoom(character) {
    const item = wornGroupItem(character, NATIVE_HEIGHT_GROUP);
    const asset = item && item.Asset;
    const zoom = asset ? asset.ZoomModifier : undefined;
    return isFiniteNumber(zoom) ? zoom : null;
  }

  function install(modApi, options) {
    const opts = options && typeof options === "object" ? options : {};
    const suppressedCallback = typeof opts.isSuppressed === "function"
      ? opts.isSuppressed : function () { return false; };
    const api = modApi && typeof modApi.hookFunction === "function" ? modApi : null;

    function failed(reason) {
      return Object.freeze({
        ok: false,
        reason: reason,
        lookupInstalled: false,
        heightInstalled: false,
        hookActive: false,
        destroy() {}
      });
    }

    if (!api) {
      return failed("The Bondage Club Mod SDK is unavailable; height hooks were not installed.");
    }
    if (typeof ROOT[HEIGHT_HOOK] !== "function") {
      return failed("Bondage Club height modifier API is unavailable; height hooks were not installed.");
    }

    let closed = false;
    let lookupRemover = null;
    let heightRemover = null;
    // Per-computation markers (weak, so characters are never retained):
    // `computing` is set while our CharacterAppearanceSetHeightModifiers hook
    // runs; `lookupValue` stores the extended value returned by the
    // CharacterAppearanceGetCurrentValue stage during that computation.
    const computing = new WeakSet();
    const lookupValue = new WeakMap();

    function isSuppressedSafe() {
      try {
        return !!suppressedCallback();
      } catch (error) {
        return false;
      }
    }

    // ---- Legacy / Echo lookup extension (CharacterAppearanceGetCurrentValue) --
    // Echo's original override added ZoomModifier for its 8 names at priority 1.
    // Ours is priority 1000 (outermost): it calls next(args) first, then returns
    // native Height ZoomModifier + shared modifier for all 24 recognised names,
    // replacing Echo's sum for the originals (never adding to it) and covering
    // the 16 added names. Echo tools keep next()'s OverrideZoom.
    function lookupHook(args, next) {
      const result = callNext(args, next);
      try {
        if (closed) return result;
        if (isSuppressedSafe()) return result;
        if (!args || args[1] !== "Height" || args[2] !== "Zoom") return result;
        const character = args[0];
        if (!character || typeof character !== "object") return result;
        if (forceFullHeight()) return result;
        const assetName = wornHeightAssetName(character);
        if (!assetName) return result;
        // Native base only: never reuse next(args)'s result as the base because
        // Echo's priority-1 hook may already have added its private modifier.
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

    // ---- Height application (live BC R135 stage) -------------------------------
    // BC sets C.HeightRatio from the native Height item just before this
    // post-hook runs. Apply the shared resolver once for any character wearing
    // any of the 24 recognised names. If the lookup stage already handled this
    // computation (legacy BC) and BC's resulting 0..1-clamped HeightRatio
    // reflects that changed value, skip so it is not applied twice.
    function heightHook(args, next) {
      if (closed || isSuppressedSafe()) return callNext(args, next);
      const character = args && args[0];
      const isCharacter = !!(character && typeof character === "object");
      if (!isCharacter) return callNext(args, next);

      try {
        lookupValue.delete(character);
        computing.add(character);
      } catch (error) { /* markers are best effort */ }

      let result;
      try {
        result = callNext(args, next);
      } finally {
        try { computing.delete(character); } catch (error) { /* ignore */ }
      }

      try {
        let pendingLookup;
        try {
          pendingLookup = lookupValue.get(character);
          lookupValue.delete(character);
        } catch (error) { pendingLookup = undefined; }
        if (closed) return result;
        if (isSuppressedSafe()) return result;
        if (forceFullHeight()) return result;
        // Legacy BC consumes the CharacterAppearanceGetCurrentValue result
        // through CharacterGetHeight's 0..1 clamp. Skip only when the ratio BC
        // just produced matches that consumed value AND differs from BC's
        // native-only result; if both coincide (native base 1.0 with a positive
        // modifier), an inspection call cannot be distinguished from
        // consumption, so Stage 2 applies the shared resolver instead.
        if (isFiniteNumber(pendingLookup) && isFiniteNumber(character.HeightRatio)) {
          const consumed = Math.max(0, Math.min(1, pendingLookup));
          const nativeZoom = nativeHeightZoom(character);
          const nativeOnly = nativeZoom === null ? 1 : Math.max(0, Math.min(1, nativeZoom));
          if (Math.abs(character.HeightRatio - consumed) <= 1e-9 &&
              Math.abs(character.HeightRatio - nativeOnly) > 1e-9) return result;
        }
        const assetName = wornHeightAssetName(character);
        if (!assetName) return result;
        let adjustmentCm = null;
        try { adjustmentCm = SHARED.adjustmentForAssetName(assetName); } catch (error) { adjustmentCm = null; }
        if (adjustmentCm === null || adjustmentCm === 0) return result;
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

    function destroy() {
      if (closed) return;
      closed = true;
      if (typeof lookupRemover === "function") {
        try { lookupRemover(); } catch (error) { /* ignore */ }
      }
      lookupRemover = null;
      if (typeof heightRemover === "function") {
        try { heightRemover(); } catch (error) { /* ignore */ }
      }
      heightRemover = null;
    }

    // Optional legacy/Echo lookup stage: failure here must not disable the live
    // R135 height hook.
    if (typeof ROOT[LOOKUP_HOOK] === "function") {
      try {
        const remover = api.hookFunction(LOOKUP_HOOK, LOOKUP_PRIORITY, lookupHook);
        if (typeof remover === "function") lookupRemover = remover;
      } catch (error) { /* keep the live R135 height hook working */ }
    }

    let reason = null;
    try {
      const remover = api.hookFunction(HEIGHT_HOOK, HEIGHT_PRIORITY, heightHook);
      if (typeof remover === "function") heightRemover = remover;
      else reason = "Bondage Club height hook could not be installed.";
    } catch (error) {
      reason = errorText(error);
    }

    if (!heightRemover) {
      closed = true;
      if (typeof lookupRemover === "function") {
        try { lookupRemover(); } catch (error) { /* ignore */ }
      }
      lookupRemover = null;
      return failed(reason || "Bondage Club height hook could not be installed.");
    }

    return Object.freeze({
      ok: true,
      reason: null,
      get lookupInstalled() { return !closed && typeof lookupRemover === "function"; },
      get heightInstalled() { return !closed && typeof heightRemover === "function"; },
      get hookActive() { return !closed && typeof heightRemover === "function"; },
      destroy
    });
  }

  ROOT.EchoPuppetSizeCompatHeight = Object.freeze({ install });
  console.info("[Echo Puppet Size Compat] Height rendering module loaded.");
})();
