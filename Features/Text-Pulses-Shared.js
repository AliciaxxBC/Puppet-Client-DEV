/* Puppet Client Text Pulses shared model.
 * Pure schema, defaults, strict/lenient validation, pool and scheduling
 * helpers plus safe central placement maths shared by the control workspace,
 * its live preview and the Puppet executor. No DOM access, no timers and no
 * dependencies.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  if (ROOT.PuppetClientTextPulsesShared) return;

  const CONTROL_ID = "text-pulses";
  const MAX_POOL_ENTRIES = 30;
  const MAX_ENTRY_CHARS = 120;
  const MAX_CONFIG_CHARS = 15000;
  const MAX_PULSES_PER_BURST = 8;
  const MIN_PULSES_PER_BURST = 1;

  const MODES = Object.freeze(["single", "burst"]);
  const UNITS = Object.freeze(["seconds", "minutes"]);
  const WEIGHTS = Object.freeze(["normal", "semibold", "bold"]);
  const WEIGHT_CSS = Object.freeze({ normal: "400", semibold: "600", bold: "800" });
  const ENTRANCES = Object.freeze(["fade", "pop", "slide", "none"]);
  const EXITS = Object.freeze(["fade", "shrink", "none"]);
  const BURST_PRESET_NAMES = Object.freeze(["double", "triple", "rapid", "custom"]);
  const BURST_PRESETS = Object.freeze({
    double: Object.freeze({ label: "Double", count: 2, gapMs: 700, overlap: true }),
    triple: Object.freeze({ label: "Triple", count: 3, gapMs: 500, overlap: true }),
    rapid: Object.freeze({ label: "Rapid Burst", count: 5, gapMs: 150, overlap: true })
  });
  const INTERVAL_RANGES = Object.freeze({
    seconds: Object.freeze([1, 600]),
    minutes: Object.freeze([1, 60])
  });
  const RANGES = Object.freeze({
    burstCount: Object.freeze([MIN_PULSES_PER_BURST, MAX_PULSES_PER_BURST]),
    gapMs: Object.freeze([100, 5000]),
    horizontalSpread: Object.freeze([0, 100]),
    verticalSpread: Object.freeze([0, 100]),
    centerBias: Object.freeze([0, 100]),
    minEdge: Object.freeze([8, 120]),
    fontSize: Object.freeze([14, 96]),
    opacity: Object.freeze([10, 100]),
    durationMs: Object.freeze([400, 10000]),
    pulseIntensity: Object.freeze([10, 100]),
    pulseSize: Object.freeze([10, 100]),
    pulseDurationMs: Object.freeze([150, 3000]),
    fadeSpeed: Object.freeze([10, 100]),
    pulseCount: Object.freeze([1, 5])
  });

  const TOP_KEYS = Object.freeze([
    "enabled", "pool", "allowRepeats", "mode", "interval",
    "burst", "position", "appearance", "pulse"
  ]);
  const ENTRY_KEYS = Object.freeze(["id", "text", "enabled"]);
  const INTERVAL_KEYS = Object.freeze(["value", "unit"]);
  const BURST_KEYS = Object.freeze([
    "preset", "count", "gapMs", "distinctEntries", "newPosition", "overlap"
  ]);
  const POSITION_KEYS = Object.freeze([
    "horizontalSpread", "verticalSpread", "centerBias", "minEdge"
  ]);
  const APPEARANCE_KEYS = Object.freeze([
    "fontSize", "color", "opacity", "weight", "shadow", "outline",
    "durationMs", "entrance", "exit"
  ]);
  const PULSE_KEYS = Object.freeze([
    "color", "intensity", "size", "durationMs", "fadeSpeed", "count"
  ]);

  const POOL_ID = /^[a-z0-9][a-z0-9-]{0,23}$/i;
  const HEX_COLOR = /^#[0-9a-f]{6}$/i;
  const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

  const isPlainObject = value => !!value && typeof value === "object" && !Array.isArray(value);

  function hasExactKeys(value, keys) {
    if (!isPlainObject(value)) return false;
    const found = Object.keys(value);
    if (found.length !== keys.length) return false;
    for (const key of keys) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) return false;
    }
    return true;
  }

  function isFiniteNumber(value) {
    return typeof value === "number" && Number.isFinite(value);
  }

  function isStrictIntInRange(value, range) {
    return isFiniteNumber(value) && Number.isInteger(value) &&
      value >= range[0] && value <= range[1];
  }

  function clampInt(value, range, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.max(range[0], Math.min(range[1], Math.round(number)));
  }

  function validHexColor(value) {
    return typeof value === "string" && HEX_COLOR.test(value);
  }

  function cleanEntryText(value) {
    if (typeof value !== "string") return "";
    return value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  }

  function truncateChars(text, max) {
    const chars = Array.from(text);
    return chars.length > max ? chars.slice(0, max).join("") : text;
  }

  function entryTextError(value) {
    if (typeof value !== "string") return "Entry text must be a string.";
    const trimmed = value.trim();
    if (!trimmed) return "Entry text cannot be empty.";
    if (CONTROL_CHARS.test(value)) return "Entry text cannot contain line breaks or control characters.";
    if (Array.from(trimmed).length > MAX_ENTRY_CHARS) {
      return "Entry text cannot exceed " + MAX_ENTRY_CHARS + " characters.";
    }
    return null;
  }

  function examplePool() {
    return [
      { id: "ex-1", text: "Good pet.", enabled: true },
      { id: "ex-2", text: "Obey.", enabled: true },
      { id: "ex-3", text: "You belong to me.", enabled: true }
    ];
  }

  function resolveBurstPreset(preset, count, gapMs, overlap) {
    const matches = name => {
      const meta = BURST_PRESETS[name];
      return meta.count === count && meta.gapMs === gapMs && (overlap === true) === meta.overlap;
    };
    if (preset === "custom") return "custom";
    if ((preset === "double" || preset === "triple" || preset === "rapid") && matches(preset)) {
      return preset;
    }
    for (const name of ["double", "triple", "rapid"]) {
      if (matches(name)) return name;
    }
    return "custom";
  }

  function matchBurstPreset(count, gapMs, overlap) {
    for (const name of ["double", "triple", "rapid"]) {
      const meta = BURST_PRESETS[name];
      if (meta.count === count && meta.gapMs === gapMs && (overlap === true) === meta.overlap) {
        return name;
      }
    }
    return "custom";
  }

  function textPulsesDefaults() {
    return {
      enabled: false,
      pool: examplePool(),
      allowRepeats: true,
      mode: "single",
      interval: { value: 1, unit: "minutes" },
      burst: {
        preset: "triple",
        count: 3,
        gapMs: 500,
        distinctEntries: true,
        newPosition: true,
        overlap: true
      },
      position: { horizontalSpread: 60, verticalSpread: 45, centerBias: 50, minEdge: 32 },
      appearance: {
        fontSize: 32,
        color: "#ff4fa3",
        opacity: 95,
        weight: "bold",
        shadow: true,
        outline: false,
        durationMs: 2200,
        entrance: "pop",
        exit: "fade"
      },
      pulse: {
        color: "#ff2d8d",
        intensity: 65,
        size: 55,
        durationMs: 900,
        fadeSpeed: 60,
        count: 2
      }
    };
  }

  function sanitisePool(value) {
    if (!Array.isArray(value)) return examplePool();
    const result = [];
    const seenIds = new Set();
    for (const raw of value) {
      if (result.length >= MAX_POOL_ENTRIES) break;
      if (!isPlainObject(raw)) continue;
      const text = truncateChars(cleanEntryText(raw.text), MAX_ENTRY_CHARS);
      if (!text) continue;
      let id = typeof raw.id === "string" && POOL_ID.test(raw.id) && !seenIds.has(raw.id)
        ? raw.id : "";
      if (!id) {
        let index = 1;
        while (seenIds.has("e-" + index)) index += 1;
        id = "e-" + index;
      }
      seenIds.add(id);
      result.push({ id, text, enabled: raw.enabled !== false });
    }
    return result;
  }

  function sanitiseInterval(value) {
    const source = isPlainObject(value) ? value : {};
    const unit = UNITS.includes(source.unit) ? source.unit : "minutes";
    const range = INTERVAL_RANGES[unit];
    const fallback = unit === "minutes" ? 1 : 30;
    return { value: clampInt(source.value, range, fallback), unit };
  }

  function sanitiseBurst(value) {
    const source = isPlainObject(value) ? value : {};
    const count = clampInt(source.count, RANGES.burstCount, 3);
    const gapMs = clampInt(source.gapMs, RANGES.gapMs, 500);
    const distinctEntries = typeof source.distinctEntries === "boolean" ? source.distinctEntries : true;
    const newPosition = typeof source.newPosition === "boolean" ? source.newPosition : true;
    const overlap = typeof source.overlap === "boolean" ? source.overlap : true;
    let preset;
    if (typeof source.preset === "string" && BURST_PRESET_NAMES.includes(source.preset)) {
      preset = source.preset;
    } else {
      preset = matchBurstPreset(count, gapMs, overlap);
    }
    return {
      preset: resolveBurstPreset(preset, count, gapMs, overlap),
      count,
      gapMs,
      distinctEntries,
      newPosition,
      overlap
    };
  }

  function sanitiseTextPulses(value) {
    const base = textPulsesDefaults();
    const source = isPlainObject(value) ? value : {};
    const interval = sanitiseInterval(source.interval);
    const burst = sanitiseBurst(source.burst);
    const positionSource = isPlainObject(source.position) ? source.position : {};
    const appearanceSource = isPlainObject(source.appearance) ? source.appearance : {};
    const pulseSource = isPlainObject(source.pulse) ? source.pulse : {};
    const state = {
      enabled: source.enabled === true,
      pool: Array.isArray(source.pool) ? sanitisePool(source.pool) : base.pool,
      allowRepeats: typeof source.allowRepeats === "boolean" ? source.allowRepeats : base.allowRepeats,
      mode: MODES.includes(source.mode) ? source.mode : base.mode,
      interval,
      burst,
      position: {
        horizontalSpread: clampInt(positionSource.horizontalSpread, RANGES.horizontalSpread, base.position.horizontalSpread),
        verticalSpread: clampInt(positionSource.verticalSpread, RANGES.verticalSpread, base.position.verticalSpread),
        centerBias: clampInt(positionSource.centerBias, RANGES.centerBias, base.position.centerBias),
        minEdge: clampInt(positionSource.minEdge, RANGES.minEdge, base.position.minEdge)
      },
      appearance: {
        fontSize: clampInt(appearanceSource.fontSize, RANGES.fontSize, base.appearance.fontSize),
        color: validHexColor(appearanceSource.color) ? appearanceSource.color.toLowerCase() : base.appearance.color,
        opacity: clampInt(appearanceSource.opacity, RANGES.opacity, base.appearance.opacity),
        weight: WEIGHTS.includes(appearanceSource.weight) ? appearanceSource.weight : base.appearance.weight,
        shadow: typeof appearanceSource.shadow === "boolean" ? appearanceSource.shadow : base.appearance.shadow,
        outline: typeof appearanceSource.outline === "boolean" ? appearanceSource.outline : base.appearance.outline,
        durationMs: clampInt(appearanceSource.durationMs, RANGES.durationMs, base.appearance.durationMs),
        entrance: ENTRANCES.includes(appearanceSource.entrance) ? appearanceSource.entrance : base.appearance.entrance,
        exit: EXITS.includes(appearanceSource.exit) ? appearanceSource.exit : base.appearance.exit
      },
      pulse: {
        color: validHexColor(pulseSource.color) ? pulseSource.color.toLowerCase() : base.pulse.color,
        intensity: clampInt(pulseSource.intensity, RANGES.pulseIntensity, base.pulse.intensity),
        size: clampInt(pulseSource.size, RANGES.pulseSize, base.pulse.size),
        durationMs: clampInt(pulseSource.durationMs, RANGES.pulseDurationMs, base.pulse.durationMs),
        fadeSpeed: clampInt(pulseSource.fadeSpeed, RANGES.fadeSpeed, base.pulse.fadeSpeed),
        count: clampInt(pulseSource.count, RANGES.pulseCount, base.pulse.count)
      }
    };
    return state;
  }

  // Strict validation for commands. Every field and nested key is required.
  function normaliseTextPulses(value) {
    if (!hasExactKeys(value, TOP_KEYS)) return null;
    if (typeof value.enabled !== "boolean") return null;
    if (typeof value.allowRepeats !== "boolean") return null;
    if (!MODES.includes(value.mode)) return null;
    if (!Array.isArray(value.pool) || value.pool.length > MAX_POOL_ENTRIES) return null;
    const seenIds = new Set();
    for (const entry of value.pool) {
      if (!hasExactKeys(entry, ENTRY_KEYS)) return null;
      if (typeof entry.id !== "string" || !POOL_ID.test(entry.id) || seenIds.has(entry.id)) return null;
      seenIds.add(entry.id);
      if (typeof entry.text !== "string" || entry.text !== entry.text.trim()) return null;
      if (entryTextError(entry.text)) return null;
      if (typeof entry.enabled !== "boolean") return null;
    }
    if (!hasExactKeys(value.interval, INTERVAL_KEYS)) return null;
    if (!UNITS.includes(value.interval.unit)) return null;
    if (!isStrictIntInRange(value.interval.value, INTERVAL_RANGES[value.interval.unit])) return null;

    if (!hasExactKeys(value.burst, BURST_KEYS)) return null;
    if (!BURST_PRESET_NAMES.includes(value.burst.preset)) return null;
    if (!isStrictIntInRange(value.burst.count, RANGES.burstCount)) return null;
    if (!isStrictIntInRange(value.burst.gapMs, RANGES.gapMs)) return null;
    for (const key of ["distinctEntries", "newPosition", "overlap"]) {
      if (typeof value.burst[key] !== "boolean") return null;
    }
    if (resolveBurstPreset(value.burst.preset, value.burst.count, value.burst.gapMs, value.burst.overlap) !== value.burst.preset) {
      return null;
    }

    if (!hasExactKeys(value.position, POSITION_KEYS)) return null;
    if (!isStrictIntInRange(value.position.horizontalSpread, RANGES.horizontalSpread)) return null;
    if (!isStrictIntInRange(value.position.verticalSpread, RANGES.verticalSpread)) return null;
    if (!isStrictIntInRange(value.position.centerBias, RANGES.centerBias)) return null;
    if (!isStrictIntInRange(value.position.minEdge, RANGES.minEdge)) return null;

    if (!hasExactKeys(value.appearance, APPEARANCE_KEYS)) return null;
    if (!isStrictIntInRange(value.appearance.fontSize, RANGES.fontSize)) return null;
    if (!validHexColor(value.appearance.color)) return null;
    if (!isStrictIntInRange(value.appearance.opacity, RANGES.opacity)) return null;
    if (!WEIGHTS.includes(value.appearance.weight)) return null;
    if (typeof value.appearance.shadow !== "boolean" || typeof value.appearance.outline !== "boolean") return null;
    if (!isStrictIntInRange(value.appearance.durationMs, RANGES.durationMs)) return null;
    if (!ENTRANCES.includes(value.appearance.entrance)) return null;
    if (!EXITS.includes(value.appearance.exit)) return null;

    if (!hasExactKeys(value.pulse, PULSE_KEYS)) return null;
    if (!validHexColor(value.pulse.color)) return null;
    if (!isStrictIntInRange(value.pulse.intensity, RANGES.pulseIntensity)) return null;
    if (!isStrictIntInRange(value.pulse.size, RANGES.pulseSize)) return null;
    if (!isStrictIntInRange(value.pulse.durationMs, RANGES.pulseDurationMs)) return null;
    if (!isStrictIntInRange(value.pulse.fadeSpeed, RANGES.fadeSpeed)) return null;
    if (!isStrictIntInRange(value.pulse.count, RANGES.pulseCount)) return null;

    const result = sanitiseTextPulses(value);
    return JSON.stringify(result).length <= MAX_CONFIG_CHARS ? result : null;
  }

  function parsePoolLines(value) {
    if (typeof value !== "string") return [];
    return value
      .split(/\r\n|\r|\n/)
      .map(line => line.replace(/[\t\u00a0]/g, " ").trim())
      .filter(Boolean);
  }

  function createPoolEntry(text, existingIds) {
    const clean = truncateChars(cleanEntryText(text), MAX_ENTRY_CHARS);
    if (!clean) return null;
    const used = new Set();
    if (existingIds && typeof existingIds[Symbol.iterator] === "function") {
      for (const id of existingIds) used.add(String(id));
    }
    let index = 1;
    let id = "e-" + index;
    while (used.has(id)) {
      index += 1;
      id = "e-" + index;
    }
    return { id, text: clean, enabled: true };
  }

  function applyBurstPreset(name, current) {
    const base = sanitiseBurst(current);
    if (name === "double" || name === "triple" || name === "rapid") {
      const meta = BURST_PRESETS[name];
      return {
        ...base,
        preset: name,
        count: meta.count,
        gapMs: meta.gapMs,
        overlap: meta.overlap
      };
    }
    return { ...base, preset: "custom" };
  }

  function intervalMs(interval) {
    const clean = sanitiseInterval(interval);
    return clean.unit === "minutes" ? clean.value * 60000 : clean.value * 1000;
  }

  function formatInterval(interval) {
    const clean = sanitiseInterval(interval);
    const unit = clean.unit === "minutes"
      ? (clean.value === 1 ? "minute" : "minutes")
      : (clean.value === 1 ? "second" : "seconds");
    return "Every " + clean.value + " " + unit;
  }

  function randomUnit(rng) {
    let value;
    try {
      value = Number(typeof rng === "function" ? rng() : 0.5);
    } catch {
      value = 0.5;
    }
    if (!Number.isFinite(value)) value = 0.5;
    return Math.max(0, Math.min(0.999999, value));
  }

  // Pick one random enabled entry. Disabled entries are never selected.
  // When repeats are not allowed, the previous entry is avoided while at
  // least one other enabled candidate exists.
  function pickEntry(pool, options) {
    const opts = isPlainObject(options) ? options : {};
    const rng = typeof opts.rng === "function" ? opts.rng : Math.random;
    const entries = (Array.isArray(pool) ? pool : []).filter(entry =>
      entry && isPlainObject(entry) && entry.enabled !== false &&
      typeof entry.text === "string" && entry.text.trim().length > 0
    );
    if (!entries.length) return null;
    const excluded = opts.excludeIds instanceof Set
      ? opts.excludeIds
      : new Set(Array.isArray(opts.excludeIds) ? opts.excludeIds : []);
    let candidates = excluded.size
      ? entries.filter(entry => !excluded.has(entry.id))
      : entries.slice();
    if (!candidates.length) candidates = entries.slice();
    if (opts.allowRepeats === false && candidates.length > 1 && opts.lastId != null) {
      const withoutLast = candidates.filter(entry => entry.id !== opts.lastId);
      if (withoutLast.length) candidates = withoutLast;
    }
    const index = Math.min(candidates.length - 1, Math.floor(randomUnit(rng) * candidates.length));
    return candidates[index];
  }

  function safeEdge(viewport, position) {
    const width = Math.max(1, Number(viewport && viewport.width) || 1280);
    const height = Math.max(1, Number(viewport && viewport.height) || 720);
    const minEdge = clampInt(position && position.minEdge, RANGES.minEdge, 32);
    return Math.min(minEdge, Math.max(0, Math.min(width, height) / 4));
  }

  function maxTextWidth(viewport, position) {
    const width = Math.max(1, Number(viewport && viewport.width) || 1280);
    const height = Math.max(1, Number(viewport && viewport.height) || 720);
    const edge = safeEdge({ width, height }, position);
    return Math.max(80, Math.floor(width - 2 * edge));
  }

  // Compute a top-left text position inside a safe central region. Spreads
  // scale the random half-range around the centre and centreBias pulls values
  // toward the middle without ever leaving the safe area.
  function computePosition(viewport, box, positionConfig, rng) {
    const width = Math.max(1, Number(viewport && viewport.width) || 1280);
    const height = Math.max(1, Number(viewport && viewport.height) || 720);
    const position = isPlainObject(positionConfig) ? {
      horizontalSpread: clampInt(positionConfig.horizontalSpread, RANGES.horizontalSpread, 60),
      verticalSpread: clampInt(positionConfig.verticalSpread, RANGES.verticalSpread, 45),
      centerBias: clampInt(positionConfig.centerBias, RANGES.centerBias, 50),
      minEdge: clampInt(positionConfig.minEdge, RANGES.minEdge, 32)
    } : { horizontalSpread: 60, verticalSpread: 45, centerBias: 50, minEdge: 32 };
    const edge = safeEdge({ width, height }, position);
    const maxBoxWidth = Math.max(0, width - 2 * edge);
    const maxBoxHeight = Math.max(0, height - 2 * edge);
    const boxWidth = Math.min(Math.max(0, Number(box && box.width) || 0), maxBoxWidth);
    const boxHeight = Math.min(Math.max(0, Number(box && box.height) || 0), maxBoxHeight);
    const exponent = 1 + position.centerBias / 20;

    const centerX = (width - boxWidth) / 2;
    const rangeX = Math.max(0, (maxBoxWidth - boxWidth) / 2) * (position.horizontalSpread / 100);
    const rawX = randomUnit(rng) * 2 - 1;
    const biasedX = Math.sign(rawX) * Math.pow(Math.abs(rawX), exponent);
    let x = centerX + biasedX * rangeX;

    const centerY = (height - boxHeight) / 2;
    const rangeY = Math.max(0, (maxBoxHeight - boxHeight) / 2) * (position.verticalSpread / 100);
    const rawY = randomUnit(rng) * 2 - 1;
    const biasedY = Math.sign(rawY) * Math.pow(Math.abs(rawY), exponent);
    let y = centerY + biasedY * rangeY;

    x = Math.max(edge, Math.min(width - edge - boxWidth, x));
    y = Math.max(edge, Math.min(height - edge - boxHeight, y));
    if (!Number.isFinite(x)) x = edge;
    if (!Number.isFinite(y)) y = edge;
    return { x: Math.round(x), y: Math.round(y) };
  }

  function hexToRgba(hex, alpha) {
    if (!validHexColor(hex)) return "rgba(0, 0, 0, 0)";
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    const numeric = Number(alpha);
    const a = Number.isFinite(numeric) ? Math.max(0, Math.min(1, numeric)) : 1;
    return "rgba(" + r + ", " + g + ", " + b + ", " + (Math.round(a * 1000) / 1000) + ")";
  }

  function pulsePeakOpacity(intensity) {
    const value = clampInt(intensity, RANGES.pulseIntensity, 65);
    return Math.max(0.1, Math.min(1, value / 100));
  }

  // Higher fade speeds start fading earlier in the pulse animation.
  function pulseFadeOffset(fadeSpeed) {
    const speed = clampInt(fadeSpeed, RANGES.fadeSpeed, 60);
    return Math.max(0, Math.min(0.95, 1 - speed / 100));
  }

  ROOT.PuppetClientTextPulsesShared = Object.freeze({
    CONTROL_ID,
    LIMITS: Object.freeze({
      MAX_POOL_ENTRIES,
      MAX_ENTRY_CHARS,
      MAX_CONFIG_CHARS,
      MAX_PULSES_PER_BURST,
      MIN_PULSES_PER_BURST
    }),
    MODES,
    UNITS,
    WEIGHTS,
    WEIGHT_CSS,
    ENTRANCES,
    EXITS,
    BURST_PRESET_NAMES,
    BURST_PRESETS,
    INTERVAL_RANGES,
    RANGES,
    POOL_ID,
    validHexColor,
    cleanEntryText,
    entryTextError,
    parsePoolLines,
    createPoolEntry,
    examplePool,
    textPulsesDefaults,
    defaults: textPulsesDefaults,
    sanitiseTextPulses,
    sanitise: sanitiseTextPulses,
    normaliseTextPulses,
    normalise: normaliseTextPulses,
    sanitisePool,
    sanitiseInterval,
    sanitiseBurst,
    applyBurstPreset,
    matchBurstPreset,
    resolveBurstPreset,
    intervalMs,
    formatInterval,
    pickEntry,
    maxTextWidth,
    computePosition,
    hexToRgba,
    pulsePeakOpacity,
    pulseFadeOffset
  });

  console.info("[Puppet Client Text Pulses] Shared model ready.");
})();
