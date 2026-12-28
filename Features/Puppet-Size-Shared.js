/* Puppet Client Puppet Size shared model.
 * Pure helpers shared by the Controls workspace and the Puppet executor:
 * strict command validation, lenient saved-state sanitising, the documented
 * Bondage Club height-ratio conversion, native height mapping and display
 * formatting. No DOM, timers, storage, network or game access.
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
  const MAX_CM = 40;
  const STEP_CM = 10;
  // Bondage Club's displayed Height scale: 0.01 Zoom/Ratio = 2 cm, so one
  // displayed centimetre is 0.005 HeightRatio. This is a visual convention,
  // not a literal physical measurement.
  const RATIO_PER_CM = 0.005;
  const MIN_VISUAL_RATIO = 0.15;
  const MAX_VISUAL_RATIO = 1.0;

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

  function roundTo(value, factor) {
    return normaliseZero(Math.round(value * factor) / factor);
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

  function strictAdjustment(value) {
    if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value)) return null;
    const adjustmentCm = normaliseZero(value);
    if (adjustmentCm < MIN_CM || adjustmentCm > MAX_CM ||
        adjustmentCm % STEP_CM !== 0) return null;
    return adjustmentCm;
  }

  function withAdjustment(current, adjustmentCm) {
    const base = sanitise(current);
    const nextCm = strictAdjustment(adjustmentCm);
    if (nextCm === null) return null;
    if (nextCm === 0) return { adjustmentCm: 0, lockEnabled: false };
    return { adjustmentCm: nextCm, lockEnabled: true };
  }

  function withLock(current, lockEnabled) {
    if (typeof lockEnabled !== "boolean") return null;
    const base = sanitise(current);
    return { adjustmentCm: base.adjustmentCm, lockEnabled };
  }

  function ratioFromNative(cm) {
    const value = finiteNumber(cm);
    if (value === null) return null;
    return roundTo(0.90 + (value - 155) * RATIO_PER_CM, 1e6);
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
    const active = s.lockEnabled === true;
    const rawRatio = active
      ? roundTo(baseRatio + s.adjustmentCm * RATIO_PER_CM, 1e6)
      : baseRatio;
    const targetRatio = active
      ? roundTo(clamp(rawRatio, MIN_VISUAL_RATIO, MAX_VISUAL_RATIO), 1e6)
      : baseRatio;
    const effectiveAdjustmentCm = normaliseZero(
      Math.round((targetRatio - baseRatio) / RATIO_PER_CM)
    );
    const effectiveHeightCm = (nativeCm !== null || forceFullHeight)
      ? heightFromRatio(targetRatio)
      : null;
    const effectiveScale = baseRatio > 0
      ? roundTo(targetRatio / baseRatio, 1e3)
      : 1;
    const clampedAtMax = active && rawRatio > MAX_VISUAL_RATIO + 0.000001;
    const clampedAtMin = active && rawRatio < MIN_VISUAL_RATIO - 0.000001;
    return {
      adjustmentCm: s.adjustmentCm,
      lockEnabled: s.lockEnabled,
      active,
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
      clamped: clampedAtMax || clampedAtMin,
      clampedAtMax,
      clampedAtMin
    };
  }

  function ratioInRange(value, fallback) {
    const number = finiteNumber(value);
    if (number === null) return fallback;
    return roundTo(clamp(number, 0, 2), 1e6);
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
    return {
      adjustmentCm: baseState.adjustmentCm,
      lockEnabled: baseState.lockEnabled,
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
      clamped: raw.clamped === true,
      clampedAtMax: raw.clampedAtMax === true,
      clampedAtMin: raw.clampedAtMin === true,
      hookActive: raw.hookActive === true,
      supported: raw.supported === true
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
    MIN_VISUAL_RATIO,
    MAX_VISUAL_RATIO,
    NATIVE_HEIGHT_CM,
    defaults,
    clone,
    sanitise,
    normalise,
    isActive,
    withAdjustment,
    withLock,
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
