/* Puppet Client Puppet Size shared model.
 * Pure helpers shared by the Controls workspace, Bondage Club adapter and
 * Puppet executor: strict command validation, lenient saved-state sanitising,
 * the authoritative -150..+80 cm mapping (24 Puppet Client custom assets),
 * discrete 0..23 step-index helpers, proportional BC height model, the
 * independent lock model and display formatting. No DOM, timers, storage,
 * network or game access.
 *
 * Puppet Client owns the group PuppetClient_Height and 24 step assets, one for
 * every 10 cm increment from -150 cm through +80 cm including a real zero
 * asset. The ratio mapping follows Echo Clothing Ext's step convention:
 * 10 cm = 0.02 HeightRatio, so one adjustment centimetre is 0.002 HeightRatio.
 * Bondage Club renders HeightRatio as a linear visual scale. Effective physical
 * height is therefore proportional to the native baseline:
 *   nativeHeightCm * targetRatio / baseRatio
 * (or 175 * targetRatio when Force Full Height sets the baseline ratio to 1).
 * Normal native heights (0.90..1.00) plus -0.30..+0.16 give 0.60..1.16, so
 * selections are not normally clamped by the 0.15..2.0 safety range.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;

  const CONTROL_ID = "puppet-size";
  const COMMANDS = Object.freeze({
    set: "puppetSize.set",
    clear: "puppetSize.clear",
    get: "puppetSize.get"
  });
  const MIN_CM = -150;
  const MAX_CM = 80;
  const STEP_CM = 10;
  const STEP_COUNT = 24;
  const MIN_INDEX = 0;
  const MAX_INDEX = STEP_COUNT - 1;
  const RATIO_PER_CM = 0.002;
  const FORCE_FULL_HEIGHT_CM = 175;
  const MIN_VISUAL_RATIO = 0.15;
  const MAX_VISUAL_RATIO = 2.0;

  const ASSET_FAMILY = "Female3DCG";
  const ASSET_GROUP = "PuppetClient_Height";
  const ASSET_PREFIX = "PuppetClient_Height_";
  const GROUP_DESCRIPTION = "Puppet Size";

  function roundTo(value, factor) {
    const rounded = Math.round(value * factor) / factor;
    return Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
  }

  function normaliseZero(value) {
    return Object.is(value, -0) || value === 0 ? 0 : value;
  }

  function clamp(value, min, max) {
    if (value < min) return min;
    if (value > max) return max;
    return value;
  }

  function finiteNumber(value) {
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  }

  function isPlainObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function assetNameForCm(cm) {
    if (cm < 0) return ASSET_PREFIX + "M" + String(Math.abs(cm));
    if (cm > 0) return ASSET_PREFIX + "P" + String(cm);
    return ASSET_PREFIX + "0";
  }

  // ASCII-only description text for BC Change Clothes labels and search.
  function assetDescriptionForCm(cm) {
    const value = strictAdjustment(cm);
    if (value === null) return GROUP_DESCRIPTION;
    if (value === 0) return "0 cm";
    return (value > 0 ? "+" : "-") + Math.abs(value) + " cm";
  }

  // Single authoritative mapping between slider index, centimetres, asset name
  // and HeightRatio delta. All other modules read this table through helpers.
  const HEIGHT_ASSETS = Object.freeze((() => {
    const entries = [];
    for (let index = MIN_INDEX; index <= MAX_INDEX; index += 1) {
      const adjustmentCm = MIN_CM + index * STEP_CM;
      entries.push(Object.freeze({
        index,
        adjustmentCm,
        assetName: assetNameForCm(adjustmentCm),
        deltaRatio: roundTo(adjustmentCm * RATIO_PER_CM, 1e6),
        description: assetDescriptionForCm(adjustmentCm)
      }));
    }
    return entries;
  })());

  const ASSET_NAMES = Object.freeze(HEIGHT_ASSETS.map(entry => entry.assetName));
  const ASSET_BY_CM = new Map(HEIGHT_ASSETS.map(entry => [entry.adjustmentCm, entry]));
  const ASSET_BY_NAME = new Map(HEIGHT_ASSETS.map(entry => [entry.assetName, entry]));
  const ASSET_BY_INDEX = new Map(HEIGHT_ASSETS.map(entry => [entry.index, entry]));

  const APPLICATION_STATUSES = Object.freeze([
    "idle",
    "pending",
    "applied",
    "unavailable",
    "error"
  ]);

  const NATIVE_HEIGHT_CM = (() => {
    const map = {};
    for (let value = 900; value <= 1000; value += 10) {
      map["H" + String(value).padStart(4, "0")] = 155 + ((value - 900) / 10) * 2;
    }
    return Object.freeze(map);
  })();

  function defaults() {
    return { adjustmentCm: 0, lockEnabled: false };
  }

  function clone(value) {
    if (value === undefined) return undefined;
    if (value === null) return null;
    try { return JSON.parse(JSON.stringify(value)); }
    catch { return null; }
  }

  function sanitise(value) {
    if (!isPlainObject(value)) return defaults();
    let adjustmentCm = 0;
    if (typeof value.adjustmentCm === "number" && Number.isFinite(value.adjustmentCm)) {
      adjustmentCm = clamp(
        Math.round(value.adjustmentCm / STEP_CM) * STEP_CM,
        MIN_CM,
        MAX_CM
      );
      adjustmentCm = normaliseZero(adjustmentCm);
    }
    return {
      adjustmentCm,
      lockEnabled: value.lockEnabled === true
    };
  }

  function normalise(value) {
    if (!isPlainObject(value)) return null;
    if (typeof value.adjustmentCm !== "number" || !Number.isFinite(value.adjustmentCm) ||
        !Number.isInteger(value.adjustmentCm)) return null;
    const adjustmentCm = normaliseZero(value.adjustmentCm);
    if (adjustmentCm < MIN_CM || adjustmentCm > MAX_CM ||
        adjustmentCm % STEP_CM !== 0) return null;
    if (typeof value.lockEnabled !== "boolean") return null;
    return {
      adjustmentCm,
      lockEnabled: value.lockEnabled
    };
  }

  function strictAdjustment(value) {
    if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value)) return null;
    const adjustmentCm = normaliseZero(value);
    if (adjustmentCm < MIN_CM || adjustmentCm > MAX_CM ||
        adjustmentCm % STEP_CM !== 0) return null;
    return adjustmentCm;
  }

  // ---- Discrete slider helpers (integer index 0..23) ----------------------
  function stepIndexToAdjustment(index) {
    if (typeof index !== "number" || !Number.isFinite(index) || !Number.isInteger(index)) return null;
    if (index < MIN_INDEX || index > MAX_INDEX) return null;
    return MIN_CM + index * STEP_CM;
  }

  function adjustmentToStepIndex(cm) {
    const value = strictAdjustment(cm);
    if (value === null) return null;
    return (value - MIN_CM) / STEP_CM;
  }

  function snapStepIndex(index) {
    const value = finiteNumber(index);
    if (value === null) return null;
    return clamp(Math.round(value), MIN_INDEX, MAX_INDEX);
  }

  function withAdjustment(current, adjustmentCm) {
    const base = sanitise(current);
    const nextCm = strictAdjustment(adjustmentCm);
    if (nextCm === null) return null;
    return { adjustmentCm: nextCm, lockEnabled: base.lockEnabled };
  }

  function withLock(current, lockEnabled) {
    if (typeof lockEnabled !== "boolean") return null;
    const base = sanitise(current);
    return { adjustmentCm: base.adjustmentCm, lockEnabled };
  }

  // A selection is active whenever it differs from native or is locked at zero.
  // The lock flag itself controls enforcement, not whether the item is worn.
  function isActive(value) {
    const state = sanitise(value);
    return state.adjustmentCm !== 0 || state.lockEnabled === true;
  }

  // Lock independently enforces the selected asset against external changes.
  function requiresEnforcement(value) {
    return sanitise(value).lockEnabled === true;
  }

  function heightAssetForAdjustment(cm) {
    const value = strictAdjustment(cm);
    return value === null ? null : (ASSET_BY_CM.get(normaliseZero(value)) || null);
  }

  function heightAssetForIndex(index) {
    if (typeof index !== "number" || !Number.isInteger(index)) return null;
    return ASSET_BY_INDEX.get(index) || null;
  }

  function adjustmentForHeightAsset(name) {
    if (typeof name !== "string" || !name) return null;
    const entry = ASSET_BY_NAME.get(name);
    return entry ? entry.adjustmentCm : null;
  }

  function isOwnedHeightAsset(name) {
    return typeof name === "string" && ASSET_BY_NAME.has(name);
  }

  function createAssetDefinitions() {
    return HEIGHT_ASSETS.map(entry => ({
      Name: entry.assetName,
      Description: entry.description,
      Visible: false,
      Random: false,
      Value: 0,
      AllowLock: false,
      Wear: true
    }));
  }

  function createGroupDefinition() {
    return {
      Group: ASSET_GROUP,
      Description: GROUP_DESCRIPTION,
      Priority: 10,
      Default: false,
      Random: false,
      AllowNone: true,
      // BC AppearanceLoad lists a custom group in Change Clothes only when it
      // is an Appearance group with AllowCustomize true.
      AllowCustomize: true,
      AllowColorize: false,
      Category: "Appearance",
      Clothing: false,
      BodyCosplay: false,
      HasPreviewImages: false,
      Asset: []
    };
  }

  // Bondage Club draws characters with a linear HeightRatio scale. Derive the
  // physical height proportionally from the current native baseline. Never
  // extrapolate a centimetre label when the native height is unknown.
  function effectiveHeightCm(context) {
    const c = isPlainObject(context) ? context : {};
    const rawRatio = finiteNumber(c.ratio);
    if (rawRatio === null) return null;
    const ratio = roundTo(clamp(rawRatio, 0, MAX_VISUAL_RATIO), 1e6);
    const forceFullHeight = c.forceFullHeight === true;
    if (forceFullHeight) {
      const rawBase = finiteNumber(c.baseRatio);
      const base = rawBase !== null && rawBase > 0 ? rawBase : 1;
      return roundTo(FORCE_FULL_HEIGHT_CM * ratio / base, 10);
    }
    const nativeCm = finiteNumber(c.nativeCm != null ? c.nativeCm : c.cm);
    const rawBase = finiteNumber(c.baseRatio);
    if (nativeCm === null || nativeCm <= 0 || rawBase === null || rawBase <= 0) return null;
    return roundTo(nativeCm * ratio / rawBase, 10);
  }

  function nativeFromAsset(assetName, zoom) {
    const name = typeof assetName === "string" && assetName.trim()
      ? assetName.trim() : null;
    const rawZoom = finiteNumber(zoom);
    const ratio = rawZoom === null ? 1 : roundTo(clamp(rawZoom, 0, 1), 1e6);
    if (!name) return { assetName: null, ratio, cm: null, exact: false };
    const mapped = NATIVE_HEIGHT_CM[name.toUpperCase()];
    if (typeof mapped === "number") {
      return { assetName: name, ratio, cm: mapped, exact: true };
    }
    return { assetName: name, ratio, cm: null, exact: false };
  }

  // `effective*` is the selected adjustment on the current native baseline.
  // `applied*` mirrors the selection because panel/wardrobe selection applies
  // immediately regardless of Lock; runtime snapshots replace it with the
  // ratio actually observed on the character.
  function computeSize(state, native) {
    const s = sanitise(state);
    const n = isPlainObject(native) ? native : {};
    const rawNativeRatio = finiteNumber(n.ratio);
    const nativeRatio = roundTo(clamp(rawNativeRatio === null ? 1 : rawNativeRatio, 0, 1), 1e6);
    const forceFullHeight = n.forceFullHeight === true;
    const derivedBase = forceFullHeight ? 1 : nativeRatio;
    const providedBase = finiteNumber(n.baseRatio);
    const baseRatio = providedBase === null
      ? derivedBase
      : roundTo(clamp(providedBase, 0, 2), 1e6);
    const nativeCm = finiteNumber(n.cm);
    const entry = heightAssetForAdjustment(s.adjustmentCm);
    const rawRatio = roundTo(baseRatio + s.adjustmentCm * RATIO_PER_CM, 1e6);
    const targetRatio = roundTo(clamp(rawRatio, MIN_VISUAL_RATIO, MAX_VISUAL_RATIO), 1e6);
    const effectiveAdjustmentCm = normaliseZero(
      Math.round((targetRatio - baseRatio) / RATIO_PER_CM)
    );
    const effectiveHeight = effectiveHeightCm({
      ratio: targetRatio,
      nativeCm,
      forceFullHeight,
      baseRatio
    });
    const effectiveScale = baseRatio > 0 ? roundTo(targetRatio / baseRatio, 1e3) : 1;
    const clampedAtMax = rawRatio > MAX_VISUAL_RATIO + 0.000001;
    const clampedAtMin = rawRatio < MIN_VISUAL_RATIO - 0.000001;
    return {
      adjustmentCm: s.adjustmentCm,
      lockEnabled: s.lockEnabled,
      active: isActive(s),
      enforced: s.lockEnabled === true,
      nativeCm,
      nativeRatio,
      forceFullHeight,
      baseRatio,
      rawRatio,
      targetRatio,
      effectiveRatio: targetRatio,
      effectiveAdjustmentCm,
      effectiveHeightCm: effectiveHeight,
      effectiveScale,
      appliedRatio: targetRatio,
      appliedAdjustmentCm: effectiveAdjustmentCm,
      appliedHeightCm: effectiveHeight,
      clamped: clampedAtMax || clampedAtMin,
      clampedAtMax,
      clampedAtMin,
      assetName: entry ? entry.assetName : null,
      deltaRatio: entry ? entry.deltaRatio : 0
    };
  }

  function ratioInRange(value, fallback) {
    const number = finiteNumber(value);
    if (number === null) return fallback;
    return roundTo(clamp(number, 0, 2), 1e6);
  }

  function trimmedString(value, maxLength) {
    return typeof value === "string" && value.trim()
      ? value.trim().slice(0, maxLength) : null;
  }

  function sanitiseSnapshot(raw) {
    if (!isPlainObject(raw)) return null;
    const baseState = sanitise({
      adjustmentCm: raw.adjustmentCm,
      lockEnabled: raw.lockEnabled
    });
    const rawNativeRatio = finiteNumber(raw.nativeHeightRatio);
    const nativeHeightRatio = roundTo(
      clamp(rawNativeRatio === null ? 1 : rawNativeRatio, 0, 1),
      1e6
    );
    const forceFullHeight = raw.forceFullHeight === true;
    const fallbackBase = forceFullHeight ? 1 : nativeHeightRatio;
    const baseRatio = ratioInRange(raw.baseRatio, fallbackBase);
    const targetRatio = ratioInRange(raw.targetRatio, baseRatio);
    const effectiveRatio = ratioInRange(raw.effectiveRatio, targetRatio);
    const nativeHeightCm = finiteNumber(raw.nativeHeightCm);
    const effectiveHeightCmValue = finiteNumber(raw.effectiveHeightCm);
    const rawEffectiveAdjustment = finiteNumber(raw.effectiveAdjustmentCm);
    const effectiveAdjustmentCm = rawEffectiveAdjustment === null
      ? 0
      : normaliseZero(Math.round(rawEffectiveAdjustment));
    const rawScale = finiteNumber(raw.effectiveScale);
    const effectiveScale = rawScale === null
      ? 1
      : roundTo(Math.max(0, rawScale), 1e3);
    const asset = typeof raw.nativeHeightAsset === "string" && raw.nativeHeightAsset.trim()
      ? raw.nativeHeightAsset.trim() : null;

    const mapped = heightAssetForAdjustment(baseState.adjustmentCm);
    const assetName = mapped ? mapped.assetName : null;

    const predictedAppliedRatio = targetRatio;
    const appliedRatio = ratioInRange(raw.appliedRatio, predictedAppliedRatio);
    const rawAppliedAdjustment = finiteNumber(raw.appliedAdjustmentCm);
    const appliedAdjustmentCm = rawAppliedAdjustment === null
      ? effectiveAdjustmentCm
      : normaliseZero(clamp(Math.round(rawAppliedAdjustment), MIN_CM, MAX_CM));
    const appliedHeightCm = finiteNumber(raw.appliedHeightCm);
    const assetsAvailable = raw.assetsAvailable === true;
    const assetsReason = trimmedString(raw.assetsReason, 240);
    const assetsMode = trimmedString(raw.assetsMode, 64);
    const pending = raw.pending === true;
    const applied = raw.applied === true;
    const synchronised = raw.synchronised === true;
    const localItem = trimmedString(raw.localItem, 120);
    const lastApplicationError = trimmedString(raw.lastApplicationError, 240);
    let applicationStatus = APPLICATION_STATUSES.includes(raw.applicationStatus)
      ? raw.applicationStatus : null;
    if (!applicationStatus) {
      if (pending) applicationStatus = "pending";
      else if (!assetsAvailable) applicationStatus = "unavailable";
      else if (lastApplicationError) applicationStatus = "error";
      else if (applied) applicationStatus = "applied";
      else applicationStatus = "idle";
    }

    return {
      adjustmentCm: baseState.adjustmentCm,
      lockEnabled: baseState.lockEnabled,
      assetName,
      nativeHeightCm,
      nativeHeightRatio,
      nativeHeightAsset: asset,
      nativeHeightExact: raw.nativeHeightExact === true,
      forceFullHeight,
      baseRatio,
      targetRatio,
      effectiveRatio,
      effectiveAdjustmentCm,
      effectiveHeightCm: effectiveHeightCmValue,
      effectiveScale,
      clamped: raw.clamped === true || raw.clampedAtMax === true || raw.clampedAtMin === true,
      clampedAtMax: raw.clampedAtMax === true,
      clampedAtMin: raw.clampedAtMin === true,
      hookActive: raw.hookActive === true,
      supported: raw.supported === true && assetsAvailable,
      applied,
      appliedRatio,
      appliedAdjustmentCm,
      appliedHeightCm,
      localItem,
      pending,
      applicationStatus,
      assetsAvailable,
      assetsReason,
      assetsMode,
      synchronised,
      lastApplicationError
    };
  }

  function formatAdjustment(cm) {
    const numeric = finiteNumber(cm);
    const value = numeric === null ? 0 : normaliseZero(Math.round(numeric));
    if (value === 0) return "0 cm";
    return (value > 0 ? "+" : "\u2212") + Math.abs(value) + " cm";
  }

  function formatHeight(cm) {
    const value = finiteNumber(cm);
    return value === null ? "Unknown" : Math.round(value) + " cm";
  }

  function formatEffectiveHeight(cm) {
    const value = finiteNumber(cm);
    return value === null ? "Unknown" : "\u2248 " + Math.round(value) + " cm";
  }

  function formatScale(scale) {
    const value = finiteNumber(scale);
    return value === null ? "Unknown" : Math.round(value * 100) + "%";
  }

  ROOT.PuppetClientPuppetSizeShared = Object.freeze({
    CONTROL_ID,
    COMMANDS,
    MIN_CM,
    MAX_CM,
    STEP_CM,
    STEP_COUNT,
    MIN_INDEX,
    MAX_INDEX,
    RATIO_PER_CM,
    FORCE_FULL_HEIGHT_CM,
    MIN_VISUAL_RATIO,
    MAX_VISUAL_RATIO,
    ASSET_FAMILY,
    ASSET_GROUP,
    GROUP_DESCRIPTION,
    HEIGHT_ASSETS,
    ASSET_NAMES,
    APPLICATION_STATUSES,
    NATIVE_HEIGHT_CM,
    defaults,
    clone,
    sanitise,
    normalise,
    strictAdjustment,
    isActive,
    requiresEnforcement,
    stepIndexToAdjustment,
    adjustmentToStepIndex,
    snapStepIndex,
    withAdjustment,
    withLock,
    heightAssetForAdjustment,
    heightAssetForIndex,
    adjustmentForHeightAsset,
    isOwnedHeightAsset,
    createAssetDefinitions,
    createGroupDefinition,
    effectiveHeightCm,
    nativeFromAsset,
    computeSize,
    sanitiseSnapshot,
    assetDescriptionForCm,
    formatAdjustment,
    formatHeight,
    formatEffectiveHeight,
    formatScale
  });
  console.info("[Puppet Client Puppet Size] Shared model ready.");
})();
