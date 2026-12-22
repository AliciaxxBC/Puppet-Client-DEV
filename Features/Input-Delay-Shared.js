/* Puppet Client Input Delay shared model.
 * Pure schema, strict validation and deterministic delay calculation for the
 * Input Delay control and Puppet executor. No DOM access, no timers and no
 * dependencies. Supported key metadata and formatting come from the shared
 * input-hook helpers when available.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  if (ROOT.PuppetClientInputDelayShared) return;

  const MODES = Object.freeze(["fixed", "variable", "progressive"]);
  const MAX_CONFIG_CHARS = 8000;
  const MAX_RESULT_MS = 3000;
  const DELAY_KEYS = Object.freeze([
    "delayMs", "variationMs", "minDelayMs", "maxDelayMs",
    "startDelayMs", "endDelayMs", "rampSeconds"
  ]);
  const TOP_KEYS = Object.freeze([
    "enabled", "mode", "delayMs", "variationMs", "minDelayMs",
    "maxDelayMs", "startDelayMs", "endDelayMs", "rampSeconds", "categories"
  ]);
  const CATEGORY_KEYS = Object.freeze(["keyboard", "mouse"]);
  const RANGES = Object.freeze({
    delayMs: [0, 2000],
    variationMs: [0, 1000],
    minDelayMs: [0, 2000],
    maxDelayMs: [0, 2000],
    startDelayMs: [0, 2000],
    endDelayMs: [0, 2000],
    rampSeconds: [1, 300]
  });

  function isObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function isFiniteNumber(value) {
    return typeof value === "number" && Number.isFinite(value);
  }

  function isIntegerInRange(value, range) {
    return isFiniteNumber(value) && Number.isInteger(value) &&
      value >= range[0] && value <= range[1];
  }

  function clampNumber(value, range, fallback) {
    if (!isFiniteNumber(value)) return fallback;
    return Math.round(Math.max(range[0], Math.min(range[1], value)));
  }

  function hasExactKeys(value, keys) {
    if (!isObject(value)) return false;
    const found = Object.keys(value);
    return found.length === keys.length &&
      keys.every(key => Object.prototype.hasOwnProperty.call(value, key));
  }

  function inputDelayDefaults() {
    return {
      enabled: false,
      mode: "fixed",
      delayMs: 200,
      variationMs: 0,
      minDelayMs: 80,
      maxDelayMs: 320,
      startDelayMs: 60,
      endDelayMs: 600,
      rampSeconds: 20,
      categories: {
        keyboard: true,
        mouse: false
      }
    };
  }

  // Lenient conversion for saved state, restored records and UI drafts.
  function sanitiseInputDelay(value) {
    const base = inputDelayDefaults();
    const source = isObject(value) ? value : {};
    const categories = isObject(source.categories) ? source.categories : {};
    const state = {
      enabled: source.enabled === true,
      mode: MODES.includes(source.mode) ? source.mode : base.mode,
      delayMs: clampNumber(source.delayMs, RANGES.delayMs, base.delayMs),
      variationMs: clampNumber(source.variationMs, RANGES.variationMs, base.variationMs),
      minDelayMs: clampNumber(source.minDelayMs, RANGES.minDelayMs, base.minDelayMs),
      maxDelayMs: clampNumber(source.maxDelayMs, RANGES.maxDelayMs, base.maxDelayMs),
      startDelayMs: clampNumber(source.startDelayMs, RANGES.startDelayMs, base.startDelayMs),
      endDelayMs: clampNumber(source.endDelayMs, RANGES.endDelayMs, base.endDelayMs),
      rampSeconds: clampNumber(source.rampSeconds, RANGES.rampSeconds, base.rampSeconds),
      categories: {
        keyboard: typeof categories.keyboard === "boolean"
          ? categories.keyboard : base.categories.keyboard,
        mouse: typeof categories.mouse === "boolean"
          ? categories.mouse : base.categories.mouse
      }
    };
    if (state.minDelayMs > state.maxDelayMs) {
      const low = state.maxDelayMs;
      state.maxDelayMs = state.minDelayMs;
      state.minDelayMs = low;
    }
    return state;
  }

  // Strict validation for commands. Every field must be present and valid.
  function normaliseInputDelay(value) {
    if (!hasExactKeys(value, TOP_KEYS)) return null;
    if (typeof value.enabled !== "boolean") return null;
    if (typeof value.mode !== "string" || !MODES.includes(value.mode)) return null;
    for (const key of DELAY_KEYS) {
      if (!isIntegerInRange(value[key], RANGES[key])) return null;
    }
    if (value.minDelayMs > value.maxDelayMs) return null;
    if (!hasExactKeys(value.categories, CATEGORY_KEYS)) return null;
    if (typeof value.categories.keyboard !== "boolean" ||
        typeof value.categories.mouse !== "boolean") return null;
    const result = sanitiseInputDelay(value);
    return JSON.stringify(result).length <= MAX_CONFIG_CHARS ? result : null;
  }

  function delayForInput(config, elapsedMs, randomValue) {
    const state = sanitiseInputDelay(config);
    const elapsed = isFiniteNumber(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
    const random = isFiniteNumber(randomValue) ? Math.max(0, Math.min(1, randomValue)) : 0.5;
    let base;
    let jitter = 0;
    if (state.mode === "variable") {
      base = state.minDelayMs + (state.maxDelayMs - state.minDelayMs) * random;
      const rounded = Math.round(base);
      return Math.max(0, Math.min(MAX_RESULT_MS, Math.max(state.minDelayMs, Math.min(state.maxDelayMs, rounded))));
    }
    if (state.mode === "progressive") {
      const rampMs = state.rampSeconds * 1000;
      const progress = rampMs > 0 ? Math.max(0, Math.min(1, elapsed / rampMs)) : 1;
      base = state.startDelayMs + (state.endDelayMs - state.startDelayMs) * progress;
      if (state.variationMs > 0) jitter = (random * 2 - 1) * state.variationMs;
    } else {
      base = state.delayMs;
      if (state.variationMs > 0) jitter = (random * 2 - 1) * state.variationMs;
    }
    const total = Math.round(base + jitter);
    return Math.max(0, Math.min(MAX_RESULT_MS, total));
  }

  function formatDelay(value) {
    const shared = ROOT.PuppetClientInputShared;
    if (shared && typeof shared.formatDelay === "function") {
      return shared.formatDelay(value);
    }
    const ms = Math.max(0, Math.round(isFiniteNumber(Number(value)) ? Number(value) : 0));
    if (ms === 0) return "No delay (0 ms)";
    if (ms >= 1000) {
      const seconds = (ms / 1000).toFixed(2).replace(/\.?0+$/, "");
      return ms + " ms (" + seconds + " s)";
    }
    return ms + " ms (" + (ms / 1000).toFixed(2) + " s)";
  }

  ROOT.PuppetClientInputDelayShared = Object.freeze({
    MODES,
    RANGES,
    MAX_CONFIG_CHARS,
    MAX_RESULT_MS,
    inputDelayDefaults,
    sanitiseInputDelay,
    normaliseInputDelay,
    delayForInput,
    formatDelay,
    defaults: inputDelayDefaults,
    sanitise: sanitiseInputDelay,
    normalise: normaliseInputDelay
  });

  console.info("[Puppet Client Input Delay] Shared delay model ready.");
})();
