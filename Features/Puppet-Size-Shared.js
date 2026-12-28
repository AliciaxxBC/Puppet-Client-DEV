/* Puppet Client Puppet Size shared model.
 * Pure helpers shared by the Controls workspace and the Puppet executor:
 * strict command validation, lenient saved-state sanitising, the documented
 * Bondage Club height-ratio conversion, native height mapping, the independent
 * lock model, effective/applied size calculation and display formatting.
 * No DOM, timers, storage, network or game access.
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
  // Echo Clothing Ext step assets map 10 cm to 0.02 ZoomModifier delta (0.02
  // per 10 cm), so one Echo adjustment centimetre is 0.002 HeightRatio.
  const RATIO_PER_CM = 0.002;
  // Bondage Club's displayed Height scale maps 0.01 ratio to 2 display cm
  // (0.90..1.00 = 155..175 cm), so display height uses 0.005 ratio per cm.
  const DISPLAY_RATIO_PER_CM = 0.005;
  const MIN_VISUAL_RATIO = 0.15;
  // Echo widens the draw canvas to 1000 px (about 2x normal width), so a
  // modest overscale (native 1.00 + Echo +40 cm = 1.08) renders truthfully.
  const MAX_VISUAL_RATIO = 2.0;
  // Verified stock Echo height representation: group and hidden step items.
  // Echo defines only -40..+40 cm in 10 cm steps. Values below -40 cm cannot
  // be represented by stock Echo assets and clamp truthfully to -40 cm.
  const MIN_ECHO_CM = -40;
  const MAX_ECHO_CM = 40;
  const ECHO_GROUP = "\u989d\u5916\u8eab\u9ad8_Luzi";
  const ECHO_ITEMS = Object.freeze({
    "-40": "\u8eab\u9ad8\u51cf40cm",
    "-30": "\u8eab\u9ad8\u51cf30cm",
    "-20": "\u8eab\u9ad8\u51cf20cm",
    "-10": "\u8eab\u9ad8\u51cf10cm",
    "10": "\u8eab\u9ad8\u52a010cm",
    "20": "\u8eab\u9ad8\u52a020cm",
    "30": "\u8eab\u9ad8\u52a030cm",
    "40": "\u8eab\u9ad8\u52a040cm"
  });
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

  // True only when the lock must actually enforce a visual override. A zero
  // adjustment can stay locked without installing or keeping an appearance
  // override active.
  function requiresEnforcement(value) {
    const s = sanitise(value);
    return s.lockEnabled === true && s.adjustmentCm !== 0;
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

  function echoItemForAdjustment(cm) {
    const value = finiteNumber(cm);
    if (value === null) return null;
    const snapped = normaliseZero(Math.round(value / STEP_CM) * STEP_CM);
    return ECHO_ITEMS[String(snapped)] || null;
  }

  function adjustmentForEchoItem(name) {
    if (typeof name !== "string" || !name) return null;
    for (const [cm, itemName] of Object.entries(ECHO_ITEMS)) {
      if (itemName === name) return Number(cm);
    }
    return null;
  }

  // The maximum adjustment that stock Echo step items can represent. Values
  // below -40 cm clamp to -40 cm; callers show the limit rather than a fake
  // rendered height.
  function clampToEchoRange(cm) {
    const value = finiteNumber(cm);
    if (value === null) return 0;
    const snapped = normaliseZero(clamp(
      Math.round(value / STEP_CM) * STEP_CM, MIN_CM, MAX_CM
    ));
    return normaliseZero(clamp(snapped, MIN_ECHO_CM, MAX_ECHO_CM));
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
  // the UI can preview it. Selection converts to Echo's verified stock range
  // (limited to -40..+40 cm) and mapping (0.002 ratio per cm). `applied*` is
  // the predicted appearance once the lock is enforced; the BC
  // adapter/executor replace it with observed values.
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
    const representableAdjustmentCm = clampToEchoRange(s.adjustmentCm);
    const echoClamped = representableAdjustmentCm !== s.adjustmentCm;
    const enforced = active && representableAdjustmentCm !== 0;
    const rawRatio = roundTo(baseRatio + representableAdjustmentCm * RATIO_PER_CM, 1e6);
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
      representableAdjustmentCm,
      echoClamped,
      rawRatio,
      targetRatio,
      effectiveRatio: targetRatio,
      effectiveAdjustmentCm,
      effectiveHeightCm,
      effectiveScale,
      appliedRatio,
      appliedAdjustmentCm,
      appliedHeightCm,
      clamped: clampedAtMax || clampedAtMin || echoClamped,
      clampedAtMax,
      clampedAtMin,
      echoClamped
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
    const rawRepresentable = finiteNumber(raw.representableAdjustmentCm);
    const representableAdjustmentCm = rawRepresentable === null
      ? clampToEchoRange(effectiveAdjustmentCm)
      : normaliseZero(clamp(Math.round(rawRepresentable), MIN_ECHO_CM, MAX_ECHO_CM));
    const echoClamped = raw.echoClamped === true ||
      representableAdjustmentCm !== baseState.adjustmentCm;
    const rawScale = finiteNumber(raw.effectiveScale);
    const effectiveScale = rawScale === null
      ? 1
      : roundTo(Math.max(0, rawScale), 1e3);
    const asset = typeof raw.nativeHeightAsset === "string" && raw.nativeHeightAsset.trim()
      ? raw.nativeHeightAsset.trim() : null;

    // Applied/synchronised runtime state. Missing Echo readiness fails closed
    // in defensive sanitising; canonical executor snapshots always set it.
    const predictedAppliedRatio = baseState.lockEnabled ? targetRatio : baseRatio;
    const appliedRatio = ratioInRange(raw.appliedRatio, predictedAppliedRatio);
    const rawAppliedAdjustment = finiteNumber(raw.appliedAdjustmentCm);
    const appliedAdjustmentCm = rawAppliedAdjustment === null
      ? (baseState.lockEnabled ? effectiveAdjustmentCm : 0)
      : normaliseZero(clamp(Math.round(rawAppliedAdjustment), MIN_CM, MAX_CM));
    const appliedHeightCm = finiteNumber(raw.appliedHeightCm);
    const echoAvailable = raw.echoAvailable === true;
    const echoReason = typeof raw.echoReason === "string" && raw.echoReason.trim()
      ? raw.echoReason.trim().slice(0, 240) : null;
    const echoMode = typeof raw.echoMode === "string" && raw.echoMode.trim()
      ? raw.echoMode.trim().slice(0, 64) : null;
    const pending = raw.pending === true;
    const applied = raw.applied === true;
    const synchronised = raw.synchronised === true;
    const lastApplicationError = typeof raw.lastApplicationError === "string" &&
      raw.lastApplicationError.trim()
      ? raw.lastApplicationError.slice(0, 240) : null;
    let applicationStatus = APPLICATION_STATUSES.includes(raw.applicationStatus)
      ? raw.applicationStatus : null;
    if (!applicationStatus) {
      if (pending) applicationStatus = "pending";
      else if (baseState.lockEnabled && !echoAvailable) applicationStatus = "unavailable";
      else if (lastApplicationError) applicationStatus = "error";
      else if (baseState.lockEnabled && applied) applicationStatus = "applied";
      else applicationStatus = "idle";
    }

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
      representableAdjustmentCm,
      echoClamped,
      effectiveHeightCm,
      effectiveScale,
      clamped: raw.clamped === true || echoClamped,
      clampedAtMax: raw.clampedAtMax === true,
      clampedAtMin: raw.clampedAtMin === true,
      hookActive: raw.hookActive === true,
      supported: raw.supported === true,
      applied,
      appliedRatio,
      appliedAdjustmentCm,
      appliedHeightCm,
      pending,
      applicationStatus,
      echoAvailable,
      echoReason,
      echoMode,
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
    MIN_ECHO_CM,
    MAX_ECHO_CM,
    ECHO_GROUP,
    ECHO_ITEMS,
    MIN_VISUAL_RATIO,
    MAX_VISUAL_RATIO,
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
    echoItemForAdjustment,
    adjustmentForEchoItem,
    clampToEchoRange,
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
