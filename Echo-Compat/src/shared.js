/* Echo Puppet Size Compat shared model.
 * Pure height table and helpers for the standalone Echo receiver extension.
 * No DOM, timers, storage, network or game access.
 *
 * Mirrors the authoritative Puppet Client table (Features/Puppet-Size-Shared.js):
 * 24 assets in Echo Clothing Ext's shared Height Adjustment group
 * (额外身高_Luzi), one per 10 cm step from -150 cm through +80 cm.
 * Modifier convention is Echo-style Zoom/HeightRatio units:
 * 10 cm = 0.02 HeightRatio, so one centimetre is 0.002.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;

  const ASSET_FAMILY = "Female3DCG";
  const ASSET_GROUP = "额外身高_Luzi";
  const GROUP_DESCRIPTION = "🍔Height Adjustment";
  const NATIVE_HEIGHT_GROUP = "Height";

  const MIN_CM = -150;
  const MAX_CM = 80;
  const STEP_CM = 10;
  const STEP_COUNT = 24;
  const RATIO_PER_CM = 0.002;
  const MIN_HEIGHT_RATIO = 0.15;
  const MAX_HEIGHT_RATIO = 2.0;

  function round6(value) {
    const rounded = Math.round(value * 1000000) / 1000000;
    return Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
  }

  function assetNameForCm(cm) {
    if (cm < 0) return "身高减" + String(Math.abs(cm)) + "cm";
    if (cm > 0) return "身高加" + String(cm) + "cm";
    return "身高0cm";
  }

  function assetDescriptionForCm(cm) {
    if (cm === 0) return "0cm";
    return (cm > 0 ? "+" : "-") + String(Math.abs(cm)) + "cm";
  }

  function sortOverrideForIndex(index) {
    if (typeof index !== "number" || !Number.isInteger(index) ||
        index < 0 || index >= STEP_COUNT) return null;
    return String(index).padStart(2, "0") + ":";
  }

  const HEIGHT_ASSETS = Object.freeze((() => {
    const entries = [];
    for (let index = 0; index < STEP_COUNT; index += 1) {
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
  const ECHO_ORIGINAL_NAMES = Object.freeze([
    "身高减40cm", "身高减30cm", "身高减20cm", "身高减10cm",
    "身高加10cm", "身高加20cm", "身高加30cm", "身高加40cm"
  ]);
  const BY_CM = new Map(HEIGHT_ASSETS.map(entry => [entry.adjustmentCm, entry]));
  const BY_INDEX = new Map(HEIGHT_ASSETS.map(entry => [entry.index, entry]));
  const BY_NAME = new Map(HEIGHT_ASSETS.map(entry => [entry.assetName, entry]));

  function assetForAdjustment(cm) {
    return typeof cm === "number" && Number.isFinite(cm) ? (BY_CM.get(cm) || null) : null;
  }

  function assetForIndex(index) {
    return typeof index === "number" && Number.isInteger(index) ? (BY_INDEX.get(index) || null) : null;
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

  function zoomModifierForAssetName(name) {
    if (typeof name !== "string" || !name) return null;
    const entry = BY_NAME.get(name);
    return entry ? entry.zoomModifier : null;
  }

  function withZoomModifier(baseZoom, name) {
    if (typeof baseZoom !== "number" || !Number.isFinite(baseZoom)) return null;
    const modifier = zoomModifierForAssetName(name);
    if (modifier === null) return null;
    return round6(baseZoom + modifier);
  }

  function clampHeightRatio(ratio) {
    if (typeof ratio !== "number" || !Number.isFinite(ratio)) return 1;
    const clamped = Math.max(MIN_HEIGHT_RATIO, Math.min(MAX_HEIGHT_RATIO, ratio));
    return round6(clamped);
  }

  function resolveHeightRatio(baseRatio, name) {
    const base = typeof baseRatio === "number" && Number.isFinite(baseRatio) ? baseRatio : 1;
    const next = withZoomModifier(base, name);
    return clampHeightRatio(next === null ? base : next);
  }

  ROOT.EchoPuppetSizeCompatShared = Object.freeze({
    ASSET_FAMILY,
    ASSET_GROUP,
    GROUP_DESCRIPTION,
    NATIVE_HEIGHT_GROUP,
    MIN_CM,
    MAX_CM,
    STEP_CM,
    STEP_COUNT,
    RATIO_PER_CM,
    MIN_HEIGHT_RATIO,
    MAX_HEIGHT_RATIO,
    HEIGHT_ASSETS,
    ASSET_NAMES,
    ECHO_ORIGINAL_NAMES,
    round6,
    assetNameForCm,
    assetDescriptionForCm,
    sortOverrideForIndex,
    assetForAdjustment,
    assetForIndex,
    adjustmentForAssetName,
    isHeightAssetName,
    isEchoOriginalAssetName,
    zoomModifierForAssetName,
    withZoomModifier,
    clampHeightRatio,
    resolveHeightRatio
  });
})();
