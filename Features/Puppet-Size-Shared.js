/* Puppet Client Puppet Size shared model.
 * Pure helpers shared by the Controls workspace, Bondage Club adapter and
 * Puppet executor: strict command validation, lenient saved-state sanitising,
 * the authoritative -150..+80 cm mapping (24 Puppet Client custom assets),
 * height-ratio conversion, the independent lock model, effective/applied size
 * calculation and display formatting. No DOM, timers, storage, network or game
 * access.
 *
 * Puppet Client owns the hidden group PuppetClient_Height and 24 hidden step
 * assets, one for every 10 cm increment from -150 cm through +80 cm including
 * a real zero asset. The ratio mapping follows Echo Clothing Ext's step
 * convention: 10 cm = 0.02 HeightRatio, so one adjustment centimetre is
 * 0.002 HeightRatio. Bondage Club clamps rendered height ratios to the safe
 * 0.15..2.0 range; normal native heights (ratio 0.90..1.00, or 1.00 with
 * Force Full Height) plus -0.30..+0.16 give 0.60..1.16, so every normal-height
 * selection is truthful without clamping.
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
  // Echo Clothing Ext maps 10 cm to 0.02 HeightRatio (0.002 per cm). Puppet
  // Client keeps this parity for its own 24-asset group.
  const RATIO_PER_CM = 0.002;
  // Bondage Club's displayed Height scale maps 0.01 ratio to 2 display cm
  // (0.90..1.00 = 155..175 cm), so display height uses 0.005 ratio per cm.
  const DISPLAY_RATIO_PER_CM = 0.005;
  const MIN_VISUAL_RATIO = 0.15;
  const MAX_VISUAL_RATIO = 2.0;

  const ASSET_FAMILY = "Female3DCG";
  const ASSET_GROUP = "PuppetClient_Height";
  const ASSET_PREFIX = "PuppetClient_Height_";

  function roundTo(value, factor) {
    const rounded = Math.round(value * factor) / factor;
    return Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
  }

  function assetNameForCm(cm) {
    if (cm < 0) return ASSET_PREFIX + "M" + String(Math.abs(cm));
    if (cm > 0) return ASSET_PREFIX + "P" + String(cm);
    return ASSET_PREFIX + "0";
  }

  // Single authoritative mapping between slider value, custom asset name and
  // HeightRatio delta. All other modules read this table through the helpers.
  const HEIGHT_ASSETS = Object.freeze((() => {
    const entries = [];
    for (let cm = MIN_CM; cm <= MAX_CM; cm += STEP_CM) {
      entries.push(Object.freeze({
        adjustmentCm: cm,
        assetName: assetNameForCm(cm),
        deltaRatio: roundTo(cm * RATIO_PER_CM, 1e6)
      }));
    }
    return entries;
  })());

  const ASSET_NAMES = Object.freeze(HEIGHT_ASSETS.map(entry => entry.assetName));
  const ASSET_BY_CM = new Map(HEIGHT_ASSETS.map(entry => [entry.adjustmentCm, entry]));
  const ASSET_BY_NAME = new Map(HEIGHT_ASSETS.map(entry => [entry.assetName, entry]));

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

  function isPlainObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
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
    // Lock state is explicit and independent from the adjustment. Zero may be
    // locked and a non-zero adjustment may be unlocked.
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

  function isActive(value) {
    return sanitise(value).lockEnabled === true;
  }

  // Locking always enforces the selected asset, including the real 0 cm asset.
  function requiresEnforcement(value) {
    return sanitise(value).lockEnabled === true;
  }

  function strictAdjustment(value) {
    if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value)) return null;
    const adjustmentCm = normaliseZero(value);
    if (adjustmentCm < MIN_CM || adjustmentCm > MAX_CM ||
        adjustmentCm % STEP_CM !== 0) return null;
    return adjustmentCm;
  }

  // Slider/selection updates never change lock state. Use withLock or Reset
  // (defaults) to change it.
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

  function heightAssetForAdjustment(cm) {
    const value = finiteNumber(cm);
    if (value === null || !Number.isInteger(value)) return null;
    if (value < MIN_CM || value > MAX_CM || value % STEP_CM !== 0) return null;
    return ASSET_BY_CM.get(normaliseZero(value)) || null;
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
      Visible: false,
      Random: false,
      Value: 0,
      AllowLock: false
    }));
  }

  function createGroupDefinition() {
    return {
      Group: ASSET_GROUP,
      Priority: 10,
      Default: false,
      Random: false,
      AllowNone: true,
      AllowCustomize: false,
      Category: "Appearance",
      Clothing: false,
      BodyCosplay: false,
      Asset: []
    };
  }

  function ratioFromNative(cm) {
    const value = finiteNumber(cm);
    if (value === null) return null;
    return roundTo(0.90 + (value - 155) * DISPLAY_RATIO_PER_CM, 1e6);
  }

  function heightFromRatio(ratio) {
    const value = finiteNumber(ratio);
    if (value === null) return null;
    return roundTo(155 + (value - 0.90) * 200, 10);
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
    return { assetName: name, ratio, cm: heightFromRatio(ratio), exact: false };
  }

  // `effective*` is always the truthful, clamped result of the selected
  // adjustment on the current native baseline, including while unlocked so
  // the UI can preview it. Selection maps directly to one Puppet Client asset
  // and its 0.002 ratio/cm delta; no Echo range clamp exists. `applied*` is
  // the result once the lock enforces the selection.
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
    const active = s.lockEnabled === true;
    const enforced = active;
    const rawRatio = roundTo(baseRatio + s.adjustmentCm * RATIO_PER_CM, 1e6);
    const targetRatio = roundTo(clamp(rawRatio, MIN_VISUAL_RATIO, MAX_VISUAL_RATIO), 1e6);
    const effectiveAdjustmentCm = normaliseZero(
      Math.round((targetRatio - baseRatio) / RATIO_PER_CM)
    );
    const effectiveHeightCm = (nativeCm !== null || forceFullHeight)
      ? heightFromRatio(targetRatio)
      : null;
    const effectiveScale = baseRatio > 0
      ? roundTo(targetRatio / baseRatio, 1e3)
      : 1;
    const appliedRatio = active ? targetRatio : baseRatio;
    const appliedHeightCm = (nativeCm !== null || forceFullHeight)
      ? heightFromRatio(appliedRatio)
      : null;
    const appliedAdjustmentCm = active ? effectiveAdjustmentCm : 0;
    const clampedAtMax = rawRatio > MAX_VISUAL_RATIO + 0.000001;
    const clampedAtMin = rawRatio < MIN_VISUAL_RATIO - 0.000001;
    return {
      adjustmentCm: s.adjustmentCm,
      lockEnabled: s.lockEnabled,
      active,
      enforced,
      nativeCm,
      nativeRatio,
      forceFullHeight,
      baseRatio,
      rawRatio,
      targetRatio,
      effectiveRatio: targetRatio,
      effectiveAdjustmentCm,
      effectiveHeightCm,
      effectiveScale,
      appliedRatio,
      appliedAdjustmentCm,
      appliedHeightCm,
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
    const effectiveHeightCm = finiteNumber(raw.effectiveHeightCm);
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

    // Applied/synchronised runtime state. Missing asset readiness fails closed
    // in defensive sanitising; canonical executor snapshots always set it.
    const predictedAppliedRatio = baseState.lockEnabled ? targetRatio : baseRatio;
    const appliedRatio = ratioInRange(raw.appliedRatio, predictedAppliedRatio);
    const rawAppliedAdjustment = finiteNumber(raw.appliedAdjustmentCm);
    const appliedAdjustmentCm = rawAppliedAdjustment === null
      ? (baseState.lockEnabled ? effectiveAdjustmentCm : 0)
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
      else if (baseState.lockEnabled && !assetsAvailable) applicationStatus = "unavailable";
      else if (lastApplicationError) applicationStatus = "error";
      else if (baseState.lockEnabled && applied) applicationStatus = "applied";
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
      effectiveHeightCm,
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
    RATIO_PER_CM,
    DISPLAY_RATIO_PER_CM,
    MIN_VISUAL_RATIO,
    MAX_VISUAL_RATIO,
    ASSET_FAMILY,
    ASSET_GROUP,
    HEIGHT_ASSETS,
    ASSET_NAMES,
    APPLICATION_STATUSES,
    NATIVE_HEIGHT_CM,
    defaults,
    clone,
    sanitise,
    normalise,
    isActive,
    requiresEnforcement,
    withAdjustment,
    withLock,
    heightAssetForAdjustment,
    adjustmentForHeightAsset,
    isOwnedHeightAsset,
    createAssetDefinitions,
    createGroupDefinition,
    ratioFromNative,
    heightFromRatio,
    nativeFromAsset,
    computeSize,
    sanitiseSnapshot,
    formatAdjustment,
    formatHeight,
    formatScale
  });
  console.info("[Puppet Client Puppet Size] Shared model ready.");
})();
