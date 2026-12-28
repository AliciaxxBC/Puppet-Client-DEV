/* Puppet Client Puppet Size shared model.
 * Pure helpers shared by the wardrobe, Bondage Club adapter, executor and
 * control panel. No DOM, timers, storage, network or game access.
 *
 * The authoritative height table is HEIGHT_ASSETS: 24 wardrobe assets in Echo
 * Clothing Ext's shared Height Adjustment group (额外身高_Luzi), one per 10 cm
 * step from -150 cm through +80 cm, including a real 0 cm asset. Names follow
 * Echo's existing convention so the 8 original Echo height assets are adopted
 * instead of duplicated (身高加10cm..40cm, 身高减10cm..40cm). The slider index
 * (0..23), centimetres, asset name and HeightRatio delta are all derived from
 * that one table.
 *
 * Ratio convention (same scale Echo Clothing Ext documents): 10 cm = 0.02
 * Bondage Club HeightRatio, so one centimetre is 0.002 HeightRatio. Each
 * entry's `zoomModifier` is the Echo-style Height/Zoom modifier; `deltaRatio`
 * is kept as an identical compatibility alias. `withZoomModifier` mirrors
 * Echo's `ret + ZoomModifier` lookup result (unclamped, for the
 * CharacterAppearanceGetCurrentValue stage) and `resolveHeightRatio` is the
 * single clamped HeightRatio calculation used by the live Bondage Club R135
 * CharacterAppearanceSetHeightModifiers stage.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;

  const CONTROL_ID = "puppet-size";
  const TITLE = "Puppet Size";
  const COMMANDS = Object.freeze({
    set: "puppetSize.set",
    clear: "puppetSize.clear",
    get: "puppetSize.get"
  });
  const ASSET_FAMILY = "Female3DCG";
  // Echo Clothing Ext's existing Height Adjustment group. Never create a
  // separate Puppet Client group.
  const ASSET_GROUP = "额外身高_Luzi";
  const GROUP_DESCRIPTION = "🍔Height Adjustment";

  const MIN_CM = -150;
  const MAX_CM = 80;
  const STEP_CM = 10;
  const STEP_COUNT = 24;
  const MIN_STEP_INDEX = 0;
  const MAX_STEP_INDEX = STEP_COUNT - 1;
  const NEUTRAL_CM = 0;
  // -150..-10 cm are indices 0..14, 0 cm is index 15, +10..+80 cm are 16..23.
  const NEUTRAL_STEP_INDEX = (NEUTRAL_CM - MIN_CM) / STEP_CM;
  const RATIO_PER_CM = 0.002;
  const MIN_HEIGHT_RATIO = 0.15;
  const MAX_HEIGHT_RATIO = 2.0;
  // Bondage Club's native height group; its ZoomModifier is the base ratio.
  const NATIVE_HEIGHT_GROUP = "Height";

  const APPLICATION_STATUSES = Object.freeze(["applied", "not-applied", "unavailable"]);

  function round6(value) {
    const rounded = Math.round(value * 1000000) / 1000000;
    return Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
  }

  function isPlainObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function isInteger(value) {
    return typeof value === "number" && Number.isFinite(value) && Number.isInteger(value);
  }

  function trimmedString(value, maxLength) {
    return typeof value === "string" && value.trim()
      ? value.trim().slice(0, maxLength) : null;
  }

  // Echo's existing asset names: 身高减<abs>cm for negative, 身高加<n>cm for
  // positive. The neutral asset uses the same convention.
  function assetNameForCm(cm) {
    if (cm < 0) return "身高减" + String(Math.abs(cm)) + "cm";
    if (cm > 0) return "身高加" + String(cm) + "cm";
    return "身高0cm";
  }

  // Echo-style ASCII labels for Bondage Club Change Clothes tiles: "+10cm",
  // "-40cm", "0cm".
  function assetDescriptionForCm(cm) {
    if (cm === 0) return "0cm";
    return (cm > 0 ? "+" : "-") + String(Math.abs(cm)) + "cm";
  }

  function sortOverrideForIndex(index) {
    if (!isInteger(index) || index < MIN_STEP_INDEX || index > MAX_STEP_INDEX) return null;
    return String(index).padStart(2, "0") + ":";
  }

  const HEIGHT_ASSETS = Object.freeze((() => {
    const entries = [];
    for (let index = MIN_STEP_INDEX; index <= MAX_STEP_INDEX; index += 1) {
      const adjustmentCm = MIN_CM + index * STEP_CM;
      const zoomModifier = round6(adjustmentCm * RATIO_PER_CM);
      entries.push(Object.freeze({
        index,
        adjustmentCm,
        assetName: assetNameForCm(adjustmentCm),
        description: assetDescriptionForCm(adjustmentCm),
        zoomModifier,
        deltaRatio: zoomModifier
      }));
    }
    return entries;
  })());

  const ASSET_NAMES = Object.freeze(HEIGHT_ASSETS.map(entry => entry.assetName));
  // The 8 height assets Echo already registers (-40..-10 cm, +10..+40 cm).
  const ECHO_ORIGINAL_NAMES = Object.freeze([
    "身高减40cm", "身高减30cm", "身高减20cm", "身高减10cm",
    "身高加10cm", "身高加20cm", "身高加30cm", "身高加40cm"
  ]);
  const BY_CM = new Map(HEIGHT_ASSETS.map(entry => [entry.adjustmentCm, entry]));
  const BY_INDEX = new Map(HEIGHT_ASSETS.map(entry => [entry.index, entry]));
  const BY_NAME = new Map(HEIGHT_ASSETS.map(entry => [entry.assetName, entry]));

  function normalizeZero(value) {
    return Object.is(value, -0) || value === 0 ? 0 : value;
  }

  function strictAdjustment(value) {
    if (!isInteger(value)) return null;
    const cm = normalizeZero(value);
    return BY_CM.has(cm) ? cm : null;
  }

  function stepIndexToAdjustment(index) {
    if (!isInteger(index) || index < MIN_STEP_INDEX || index > MAX_STEP_INDEX) return null;
    return normalizeZero(MIN_CM + index * STEP_CM);
  }

  function adjustmentToStepIndex(cm) {
    const value = strictAdjustment(cm);
    return value === null ? null : BY_CM.get(value).index;
  }

  function defaultState() {
    return { adjustmentCm: NEUTRAL_CM, lockEnabled: false };
  }

  // Strict command validation: the adjustment must be one of the 24 exact
  // values. No rounding or coercion, so intermediate values cannot reach the
  // Puppet. lockEnabled defaults to false unless it is literally true.
  function normaliseState(raw) {
    if (!isPlainObject(raw)) return null;
    const adjustmentCm = strictAdjustment(raw.adjustmentCm);
    if (adjustmentCm === null) return null;
    return { adjustmentCm, lockEnabled: raw.lockEnabled === true };
  }

  // Lenient saved-state sanitising: bad fields fall back to neutral (never
  // rounded to a nearby step).
  function sanitiseState(raw) {
    if (!isPlainObject(raw)) return defaultState();
    const adjustmentCm = strictAdjustment(raw.adjustmentCm);
    return {
      adjustmentCm: adjustmentCm === null ? NEUTRAL_CM : adjustmentCm,
      lockEnabled: raw.lockEnabled === true
    };
  }

  function isActiveState(state) {
    const safe = sanitiseState(state);
    return safe.adjustmentCm !== 0 || safe.lockEnabled === true;
  }

  function assetForAdjustment(cm) {
    const value = strictAdjustment(cm);
    return value === null ? null : (BY_CM.get(value) || null);
  }

  function assetForIndex(index) {
    if (!isInteger(index)) return null;
    return BY_INDEX.get(index) || null;
  }

  function adjustmentForAssetName(name) {
    if (typeof name !== "string" || !name) return null;
    const entry = BY_NAME.get(name);
    return entry ? entry.adjustmentCm : null;
  }

  function isHeightAssetName(name) {
    return typeof name === "string" && BY_NAME.has(name);
  }

  function isEchoOriginalAssetName(name) {
    return typeof name === "string" && ECHO_ORIGINAL_NAMES.includes(name);
  }

  // Echo-style modifier lookup for every recognized height asset name (the 8
  // Echo originals and the 16 added values share this one table). Returns null
  // for Echo's utility items and unknown names.
  function zoomModifierForAssetName(name) {
    if (typeof name !== "string" || !name) return null;
    const entry = BY_NAME.get(name);
    return entry ? entry.zoomModifier : null;
  }

  // Echo's CharacterAppearanceGetCurrentValue lookup formula: base Height/Zoom
  // value + the recognized asset's ZoomModifier. No clamp here; Bondage Club's
  // own CharacterGetHeight clamps the returned value on that legacy path.
  function withZoomModifier(baseZoom, name) {
    if (typeof baseZoom !== "number" || !Number.isFinite(baseZoom)) return null;
    const modifier = zoomModifierForAssetName(name);
    if (modifier === null) return null;
    return round6(baseZoom + modifier);
  }

  // Clamp a Bondage Club HeightRatio to a safe render range. Non-finite input
  // falls back to a normal 1.0 ratio.
  function clampHeightRatio(ratio) {
    if (typeof ratio !== "number" || !Number.isFinite(ratio)) return 1;
    const clamped = Math.max(MIN_HEIGHT_RATIO, Math.min(MAX_HEIGHT_RATIO, ratio));
    return round6(clamped);
  }

  // Single HeightRatio calculation for the live BC R135 stage: native base
  // ratio plus the recognized asset's modifier, clamped and rounded. Unknown
  // names and the neutral 0 cm asset resolve to the clamped base unchanged.
  function resolveHeightRatio(baseRatio, name) {
    const base = typeof baseRatio === "number" && Number.isFinite(baseRatio) ? baseRatio : 1;
    const next = withZoomModifier(base, name);
    return clampHeightRatio(next === null ? base : next);
  }

  // "−150 cm", "+10 cm", "0 cm" for the UI. The minus sign is U+2212.
  function formatAdjustment(cm) {
    const value = strictAdjustment(cm);
    if (value === null || value === 0) return "0 cm";
    return (value > 0 ? "+" : "\u2212") + String(Math.abs(value)) + " cm";
  }

  // Snapshot of the executor/BC adapter for the panel and presence. Unknown
  // fields are dropped. An invalid adjustmentCm falls back to neutral 0 cm
  // (matching sanitiseState); missing applied/equipped flags are derived from
  // the worn item so older or partial payloads stay coherent.
  function sanitiseSnapshot(raw) {
    if (!isPlainObject(raw)) return null;
    const adjustmentCm = strictAdjustment(raw.adjustmentCm);
    const safeCm = adjustmentCm === null ? NEUTRAL_CM : adjustmentCm;
    const selected = BY_CM.get(safeCm);
    const assetName = isHeightAssetName(raw.assetName) ? raw.assetName : selected.assetName;
    const wornAssetName = trimmedString(raw.wornAssetName, 120);
    const wornCm = strictAdjustment(raw.wornAdjustmentCm);
    const assetsAvailable = raw.assetsAvailable === true;
    const equipped = typeof raw.equipped === "boolean"
      ? raw.equipped
      : (!!wornAssetName && wornAssetName === assetName);
    const applied = typeof raw.applied === "boolean" ? raw.applied : equipped;
    let applicationStatus = APPLICATION_STATUSES.includes(raw.applicationStatus)
      ? raw.applicationStatus : null;
    if (!applicationStatus) {
      if (!assetsAvailable) applicationStatus = "unavailable";
      else applicationStatus = applied ? "applied" : "not-applied";
    }
    return {
      adjustmentCm: safeCm,
      lockEnabled: raw.lockEnabled === true,
      assetName,
      equipped,
      applied,
      wornAssetName,
      wornAdjustmentCm: wornCm,
      hasForeignItem: raw.hasForeignItem === true,
      assetsAvailable,
      assetsReason: trimmedString(raw.assetsReason, 240),
      supported: raw.supported === true,
      hookActive: raw.hookActive === true,
      applicationStatus
    };
  }

  ROOT.PuppetClientPuppetSizeShared = Object.freeze({
    CONTROL_ID,
    TITLE,
    COMMANDS,
    ASSET_FAMILY,
    ASSET_GROUP,
    GROUP_DESCRIPTION,
    MIN_CM,
    MAX_CM,
    STEP_CM,
    STEP_COUNT,
    MIN_STEP_INDEX,
    MAX_STEP_INDEX,
    NEUTRAL_CM,
    NEUTRAL_STEP_INDEX,
    RATIO_PER_CM,
    MIN_HEIGHT_RATIO,
    MAX_HEIGHT_RATIO,
    NATIVE_HEIGHT_GROUP,
    HEIGHT_ASSETS,
    ASSET_NAMES,
    ECHO_ORIGINAL_NAMES,
    sortOverrideForIndex,
    stepIndexToAdjustment,
    adjustmentToStepIndex,
    defaultState,
    normaliseState,
    sanitiseState,
    isActiveState,
    assetForAdjustment,
    assetForIndex,
    adjustmentForAssetName,
    isHeightAssetName,
    isEchoOriginalAssetName,
    zoomModifierForAssetName,
    withZoomModifier,
    resolveHeightRatio,
    clampHeightRatio,
    formatAdjustment,
    sanitiseSnapshot
  });
})();
