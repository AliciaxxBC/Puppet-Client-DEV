/* Puppet Client Visual Effects shared model.
 * Pure schema, validation, presets and rendering plans for Distortion and
 * Tunnel Vision (including the Focus Blur vision style). Loaded before both
 * executors and reused by both lazy control previews so the preview and the
 * Puppet-side renderer share one model.
 * Tunnel Vision keeps its existing fields for dark-mask appearance. Focus Blur
 * is an additional viewMode inside the same control and schema: shared focus
 * settings (mode, shape, radius, offsets, cursor smoothing/lag, dynamic radius,
 * breathing, transition) drive both styles, while focusBlur stores independent
 * blur appearance (intensity, maxBlur, softness, falloff, clarity, variation).
 * Legacy payloads/configs without viewMode/focusBlur stay valid and map to
 * viewMode "tunnel" with default Focus Blur settings.
 * No DOM access and no dependencies.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;

  const DISTORTION_EFFECT_KEYS = Object.freeze([
    "chromatic", "warp", "static", "glitch", "haze", "color", "vignette"
  ]);
  const DISTORTION_PRESET_NAMES = Object.freeze([
    "subtle", "unsettling", "glitched", "hazy", "disorienting", "extreme", "custom"
  ]);
  const DISTORTION_EDGE_MODES = Object.freeze(["full", "soft", "vignette"]);
  const DISTORTION_WARP_DIRECTIONS = Object.freeze(["horizontal", "vertical", "diagonal", "both"]);
  const DISTORTION_VIGNETTE_SHAPES = Object.freeze(["ellipse", "circle"]);
  const TUNNEL_VISION_MODES = Object.freeze(["fixed", "cursor", "offset", "dynamic"]);
  const TUNNEL_VISION_SHAPES = Object.freeze(["circle", "ellipse"]);
  const TUNNEL_VISION_VIEW_MODES = Object.freeze(["tunnel", "focus-blur"]);
  const FOCUS_BLUR_KEYS = Object.freeze(["intensity", "maxBlur", "softness", "falloff", "clarity", "variation"]);

  const MAX_CONFIG_CHARS = 16000;
  const MAX_NOISE_CACHE = 8;

  const isObject = value => !!value && typeof value === "object" && !Array.isArray(value);
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const round = (value, digits) => {
    const factor = Math.pow(10, digits === undefined ? 0 : digits);
    return Math.round(value * factor) / factor;
  };
  const isFiniteNumber = value => typeof value === "number" && Number.isFinite(value);
  const pickEnum = (value, allowed, fallback) =>
    typeof value === "string" && allowed.includes(value) ? value : fallback;
  const isHex = value => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
  const safeHex = (value, fallback) => isHex(value) ? value.toLowerCase() : fallback;
  const deepFreeze = value => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    return Object.freeze(value);
  };

  // ---- Distortion schema -------------------------------------------------

  function distortionDefaults() {
    return {
      enabled: false,
      preset: "subtle",
      intensity: 50,
      speed: 100,
      effects: {
        chromatic: { enabled: true, separation: 35, intensity: 70, pulse: false },
        warp: { enabled: false, intensity: 45, scale: 45, speed: 40, direction: "both", animated: true },
        static: { enabled: false, intensity: 45, density: 45, frequency: 35, opacity: 35, bursts: false },
        glitch: { enabled: false, frequency: 40, duration: 260, intensity: 55, randomization: 45, burstProbability: 50 },
        haze: { enabled: true, blur: 45, opacity: 22, tint: "#b48cff", tintEnabled: false, edge: "soft" },
        color: { enabled: false, hue: 0, saturation: 100, contrast: 100, brightness: 100, tint: "#ff4fa3", tintEnabled: false, tintOpacity: 35 },
        vignette: { enabled: false, darkness: 55, radius: 52, feather: 45, shape: "ellipse" }
      }
    };
  }

  function distortionRanges() {
    return {
      intensity: [0, 100],
      speed: [25, 200],
      chromatic: { separation: [0, 100], intensity: [0, 100] },
      warp: { intensity: [0, 100], scale: [0, 100], speed: [0, 100] },
      static: { intensity: [0, 100], density: [0, 100], frequency: [0, 100], opacity: [0, 100] },
      glitch: { frequency: [0, 100], duration: [100, 1200], intensity: [0, 100], randomization: [0, 100], burstProbability: [0, 100] },
      haze: { blur: [0, 100], opacity: [0, 100] },
      color: { hue: [-180, 180], saturation: [0, 200], contrast: [50, 200], brightness: [50, 200], tintOpacity: [0, 100] },
      vignette: { darkness: [0, 100], radius: [10, 90], feather: [0, 100] }
    };
  }

  const DISTORTION_RANGES = Object.freeze(distortionRanges());

  function clampNumber(value, min, max, fallback) {
    if (!isFiniteNumber(value)) return fallback;
    return Math.round(clamp(value, min, max));
  }

  function sanitiseChromatic(value, base) {
    const source = isObject(value) ? value : {};
    const r = DISTORTION_RANGES.chromatic;
    return {
      enabled: source.enabled === true,
      separation: clampNumber(source.separation, r.separation[0], r.separation[1], base.separation),
      intensity: clampNumber(source.intensity, r.intensity[0], r.intensity[1], base.intensity),
      pulse: source.pulse === true
    };
  }

  function sanitiseWarp(value, base) {
    const source = isObject(value) ? value : {};
    const r = DISTORTION_RANGES.warp;
    return {
      enabled: source.enabled === true,
      intensity: clampNumber(source.intensity, r.intensity[0], r.intensity[1], base.intensity),
      scale: clampNumber(source.scale, r.scale[0], r.scale[1], base.scale),
      speed: clampNumber(source.speed, r.speed[0], r.speed[1], base.speed),
      direction: pickEnum(source.direction, DISTORTION_WARP_DIRECTIONS, base.direction),
      animated: source.animated !== false
    };
  }

  function sanitiseStatic(value, base) {
    const source = isObject(value) ? value : {};
    const r = DISTORTION_RANGES.static;
    return {
      enabled: source.enabled === true,
      intensity: clampNumber(source.intensity, r.intensity[0], r.intensity[1], base.intensity),
      density: clampNumber(source.density, r.density[0], r.density[1], base.density),
      frequency: clampNumber(source.frequency, r.frequency[0], r.frequency[1], base.frequency),
      opacity: clampNumber(source.opacity, r.opacity[0], r.opacity[1], base.opacity),
      bursts: source.bursts === true
    };
  }

  function sanitiseGlitch(value, base) {
    const source = isObject(value) ? value : {};
    const r = DISTORTION_RANGES.glitch;
    return {
      enabled: source.enabled === true,
      frequency: clampNumber(source.frequency, r.frequency[0], r.frequency[1], base.frequency),
      duration: clampNumber(source.duration, r.duration[0], r.duration[1], base.duration),
      intensity: clampNumber(source.intensity, r.intensity[0], r.intensity[1], base.intensity),
      randomization: clampNumber(source.randomization, r.randomization[0], r.randomization[1], base.randomization),
      burstProbability: clampNumber(source.burstProbability, r.burstProbability[0], r.burstProbability[1], base.burstProbability)
    };
  }

  function sanitiseHaze(value, base) {
    const source = isObject(value) ? value : {};
    const r = DISTORTION_RANGES.haze;
    return {
      enabled: source.enabled === true,
      blur: clampNumber(source.blur, r.blur[0], r.blur[1], base.blur),
      opacity: clampNumber(source.opacity, r.opacity[0], r.opacity[1], base.opacity),
      tint: safeHex(source.tint, base.tint),
      tintEnabled: source.tintEnabled === true,
      edge: pickEnum(source.edge, DISTORTION_EDGE_MODES, base.edge)
    };
  }

  function sanitiseColor(value, base) {
    const source = isObject(value) ? value : {};
    const r = DISTORTION_RANGES.color;
    return {
      enabled: source.enabled === true,
      hue: clampNumber(source.hue, r.hue[0], r.hue[1], base.hue),
      saturation: clampNumber(source.saturation, r.saturation[0], r.saturation[1], base.saturation),
      contrast: clampNumber(source.contrast, r.contrast[0], r.contrast[1], base.contrast),
      brightness: clampNumber(source.brightness, r.brightness[0], r.brightness[1], base.brightness),
      tint: safeHex(source.tint, base.tint),
      tintEnabled: source.tintEnabled === true,
      tintOpacity: clampNumber(source.tintOpacity, r.tintOpacity[0], r.tintOpacity[1], base.tintOpacity)
    };
  }

  function sanitiseVignette(value, base) {
    const source = isObject(value) ? value : {};
    const r = DISTORTION_RANGES.vignette;
    return {
      enabled: source.enabled === true,
      darkness: clampNumber(source.darkness, r.darkness[0], r.darkness[1], base.darkness),
      radius: clampNumber(source.radius, r.radius[0], r.radius[1], base.radius),
      feather: clampNumber(source.feather, r.feather[0], r.feather[1], base.feather),
      shape: pickEnum(source.shape, DISTORTION_VIGNETTE_SHAPES, base.shape)
    };
  }

  // Lenient conversion for stored state, restored records and UI drafts.
  function sanitiseDistortion(value) {
    const base = distortionDefaults();
    const source = isObject(value) ? value : {};
    const effects = isObject(source.effects) ? source.effects : {};
    return {
      enabled: source.enabled === true,
      preset: pickEnum(source.preset, DISTORTION_PRESET_NAMES, base.preset),
      intensity: clampNumber(source.intensity, 0, 100, base.intensity),
      speed: clampNumber(source.speed, 25, 200, base.speed),
      effects: {
        chromatic: sanitiseChromatic(effects.chromatic, base.effects.chromatic),
        warp: sanitiseWarp(effects.warp, base.effects.warp),
        static: sanitiseStatic(effects.static, base.effects.static),
        glitch: sanitiseGlitch(effects.glitch, base.effects.glitch),
        haze: sanitiseHaze(effects.haze, base.effects.haze),
        color: sanitiseColor(effects.color, base.effects.color),
        vignette: sanitiseVignette(effects.vignette, base.effects.vignette)
      }
    };
  }

  function validNumber(value, range, integer) {
    return isFiniteNumber(value) && value >= range[0] && value <= range[1] &&
      (!integer || Number.isInteger(value));
  }

  function hasOnlyKeys(value, allowed) {
    if (!isObject(value)) return false;
    const keys = Object.keys(value);
    return keys.every(key => allowed.includes(key)) && allowed.every(key => Object.prototype.hasOwnProperty.call(value, key));
  }

  // Strict validation for commands. Every effect field is required.
  function normaliseDistortion(value) {
    if (!hasOnlyKeys(value, ["enabled", "preset", "intensity", "speed", "effects"])) return null;
    if (typeof value.enabled !== "boolean") return null;
    if (typeof value.preset !== "string" || !DISTORTION_PRESET_NAMES.includes(value.preset)) return null;
    if (!validNumber(value.intensity, DISTORTION_RANGES.intensity, false) ||
        !validNumber(value.speed, DISTORTION_RANGES.speed, false)) return null;
    if (!isObject(value.effects)) return null;
    const e = value.effects;
    const chromatic = e.chromatic;
    const warp = e.warp;
    const stat = e.static;
    const glitch = e.glitch;
    const haze = e.haze;
    const color = e.color;
    const vignette = e.vignette;
    if (!hasOnlyKeys(chromatic, ["enabled", "separation", "intensity", "pulse"]) ||
        !hasOnlyKeys(warp, ["enabled", "intensity", "scale", "speed", "direction", "animated"]) ||
        !hasOnlyKeys(stat, ["enabled", "intensity", "density", "frequency", "opacity", "bursts"]) ||
        !hasOnlyKeys(glitch, ["enabled", "frequency", "duration", "intensity", "randomization", "burstProbability"]) ||
        !hasOnlyKeys(haze, ["enabled", "blur", "opacity", "tint", "tintEnabled", "edge"]) ||
        !hasOnlyKeys(color, ["enabled", "hue", "saturation", "contrast", "brightness", "tint", "tintEnabled", "tintOpacity"]) ||
        !hasOnlyKeys(vignette, ["enabled", "darkness", "radius", "feather", "shape"])) return null;

    if (typeof chromatic.enabled !== "boolean" || typeof chromatic.pulse !== "boolean" ||
        !validNumber(chromatic.separation, DISTORTION_RANGES.chromatic.separation, false) ||
        !validNumber(chromatic.intensity, DISTORTION_RANGES.chromatic.intensity, false)) return null;
    if (typeof warp.enabled !== "boolean" || typeof warp.animated !== "boolean" ||
        !validNumber(warp.intensity, DISTORTION_RANGES.warp.intensity, false) ||
        !validNumber(warp.scale, DISTORTION_RANGES.warp.scale, false) ||
        !validNumber(warp.speed, DISTORTION_RANGES.warp.speed, false) ||
        typeof warp.direction !== "string" || !DISTORTION_WARP_DIRECTIONS.includes(warp.direction)) return null;
    if (typeof stat.enabled !== "boolean" || typeof stat.bursts !== "boolean" ||
        !validNumber(stat.intensity, DISTORTION_RANGES.static.intensity, false) ||
        !validNumber(stat.density, DISTORTION_RANGES.static.density, false) ||
        !validNumber(stat.frequency, DISTORTION_RANGES.static.frequency, false) ||
        !validNumber(stat.opacity, DISTORTION_RANGES.static.opacity, false)) return null;
    if (typeof glitch.enabled !== "boolean" ||
        !validNumber(glitch.frequency, DISTORTION_RANGES.glitch.frequency, false) ||
        !validNumber(glitch.duration, DISTORTION_RANGES.glitch.duration, true) ||
        !validNumber(glitch.intensity, DISTORTION_RANGES.glitch.intensity, false) ||
        !validNumber(glitch.randomization, DISTORTION_RANGES.glitch.randomization, false) ||
        !validNumber(glitch.burstProbability, DISTORTION_RANGES.glitch.burstProbability, false)) return null;
    if (typeof haze.enabled !== "boolean" || typeof haze.tintEnabled !== "boolean" ||
        !isHex(haze.tint) || typeof haze.edge !== "string" || !DISTORTION_EDGE_MODES.includes(haze.edge) ||
        !validNumber(haze.blur, DISTORTION_RANGES.haze.blur, false) ||
        !validNumber(haze.opacity, DISTORTION_RANGES.haze.opacity, false)) return null;
    if (typeof color.enabled !== "boolean" || typeof color.tintEnabled !== "boolean" || !isHex(color.tint) ||
        !validNumber(color.hue, DISTORTION_RANGES.color.hue, false) ||
        !validNumber(color.saturation, DISTORTION_RANGES.color.saturation, false) ||
        !validNumber(color.contrast, DISTORTION_RANGES.color.contrast, false) ||
        !validNumber(color.brightness, DISTORTION_RANGES.color.brightness, false) ||
        !validNumber(color.tintOpacity, DISTORTION_RANGES.color.tintOpacity, false)) return null;
    if (typeof vignette.enabled !== "boolean" || typeof vignette.shape !== "string" ||
        !DISTORTION_VIGNETTE_SHAPES.includes(vignette.shape) ||
        !validNumber(vignette.darkness, DISTORTION_RANGES.vignette.darkness, false) ||
        !validNumber(vignette.radius, DISTORTION_RANGES.vignette.radius, false) ||
        !validNumber(vignette.feather, DISTORTION_RANGES.vignette.feather, false)) return null;

    const result = sanitiseDistortion(value);
    return JSON.stringify(result).length <= MAX_CONFIG_CHARS ? result : null;
  }

  function presetSource(name) {
    const base = distortionDefaults();
    if (name === "subtle") return base;
    const preset = sanitiseDistortion(base);
    preset.enabled = false;
    preset.preset = name;
    if (name === "unsettling") {
      preset.intensity = 65; preset.speed = 110;
      preset.effects.chromatic = { enabled: true, separation: 40, intensity: 65, pulse: true };
      preset.effects.warp = { enabled: true, intensity: 45, scale: 40, speed: 35, direction: "both", animated: true };
      preset.effects.haze.enabled = false;
      preset.effects.vignette = { enabled: true, darkness: 55, radius: 50, feather: 60, shape: "ellipse" };
    } else if (name === "glitched") {
      preset.intensity = 70; preset.speed = 120;
      preset.effects.chromatic = { enabled: true, separation: 50, intensity: 65, pulse: false };
      preset.effects.static = { enabled: true, intensity: 55, density: 50, frequency: 55, opacity: 40, bursts: true };
      preset.effects.glitch = { enabled: true, frequency: 55, duration: 320, intensity: 70, randomization: 55, burstProbability: 65 };
      preset.effects.haze.enabled = false;
    } else if (name === "hazy") {
      preset.intensity = 60; preset.speed = 100;
      preset.effects.chromatic.enabled = false;
      preset.effects.haze = { enabled: true, blur: 60, opacity: 48, tint: "#b48cff", tintEnabled: true, edge: "soft" };
      preset.effects.color = { enabled: true, hue: 0, saturation: 88, contrast: 104, brightness: 99, tint: "#ff4fa3", tintEnabled: false, tintOpacity: 35 };
    } else if (name === "disorienting") {
      preset.intensity = 75; preset.speed = 120;
      preset.effects.chromatic = { enabled: true, separation: 45, intensity: 70, pulse: true };
      preset.effects.warp = { enabled: true, intensity: 65, scale: 55, speed: 50, direction: "both", animated: true };
      preset.effects.haze.enabled = false;
      preset.effects.color = { enabled: true, hue: 55, saturation: 150, contrast: 110, brightness: 100, tint: "#ff4fa3", tintEnabled: false, tintOpacity: 35 };
      preset.effects.vignette = { enabled: true, darkness: 55, radius: 46, feather: 65, shape: "ellipse" };
    } else if (name === "extreme") {
      preset.intensity = 100; preset.speed = 150;
      preset.effects.chromatic = { enabled: true, separation: 90, intensity: 85, pulse: true };
      preset.effects.warp = { enabled: true, intensity: 85, scale: 70, speed: 80, direction: "both", animated: true };
      preset.effects.static = { enabled: true, intensity: 70, density: 65, frequency: 80, opacity: 42, bursts: false };
      preset.effects.glitch = { enabled: true, frequency: 75, duration: 450, intensity: 85, randomization: 80, burstProbability: 75 };
      preset.effects.haze = { enabled: true, blur: 40, opacity: 25, tint: "#ff4fd8", tintEnabled: true, edge: "vignette" };
      preset.effects.color = { enabled: true, hue: 120, saturation: 175, contrast: 125, brightness: 95, tint: "#ff4fa3", tintEnabled: true, tintOpacity: 30 };
      preset.effects.vignette = { enabled: true, darkness: 70, radius: 35, feather: 35, shape: "ellipse" };
    }
    return sanitiseDistortion(preset);
  }

  const DISTORTION_PRESET_LABELS = Object.freeze({
    subtle: "Subtle",
    unsettling: "Unsettling",
    glitched: "Glitched",
    hazy: "Hazy",
    disorienting: "Disorienting",
    extreme: "Extreme",
    custom: "Custom"
  });

  const DISTORTION_PRESETS = {};
  for (const name of DISTORTION_PRESET_NAMES) {
    DISTORTION_PRESETS[name] = Object.freeze({
      label: DISTORTION_PRESET_LABELS[name],
      config: name === "custom" ? null : deepFreeze(presetSource(name))
    });
  }
  Object.freeze(DISTORTION_PRESETS);

  function applyDistortionPreset(name) {
    if (typeof name === "string" && name !== "custom" && DISTORTION_PRESET_NAMES.includes(name)) {
      const source = presetSource(name);
      source.enabled = false;
      source.preset = name;
      return source;
    }
    const fallback = distortionDefaults();
    fallback.enabled = false;
    fallback.preset = "custom";
    return sanitiseDistortion(fallback);
  }

  function matchDistortionPreset(config) {
    const target = sanitiseDistortion(config);
    const targetEffects = JSON.stringify(target.effects);
    for (const name of DISTORTION_PRESET_NAMES) {
      if (name === "custom") continue;
      const candidate = presetSource(name);
      if (candidate.intensity === target.intensity && candidate.speed === target.speed &&
          JSON.stringify(candidate.effects) === targetEffects) return name;
    }
    return "custom";
  }

  // ---- Tunnel Vision schema ----------------------------------------------

  function focusBlurDefaults() {
    return {
      intensity: 72,
      maxBlur: 18,
      softness: 55,
      falloff: 50,
      clarity: 60,
      variation: 15
    };
  }

  const FOCUS_BLUR_RANGES = Object.freeze({
    intensity: [0, 100],
    maxBlur: [0, 40],
    softness: [0, 100],
    falloff: [0, 100],
    clarity: [0, 100],
    variation: [0, 100]
  });

  function sanitiseFocusBlur(value, base) {
    const source = isObject(value) ? value : {};
    const fallback = base || focusBlurDefaults();
    const result = {};
    for (const key of FOCUS_BLUR_KEYS) {
      const range = FOCUS_BLUR_RANGES[key];
      result[key] = clampNumber(source[key], range[0], range[1], fallback[key]);
    }
    return result;
  }

  function tunnelVisionDefaults() {
    return {
      enabled: false,
      viewMode: "tunnel",
      mode: "fixed",
      shape: "ellipse",
      radius: 34,
      darkness: 88,
      softness: 45,
      offsetX: 0,
      offsetY: 0,
      sensitivity: 100,
      smoothing: 60,
      lag: 0,
      minRadius: 20,
      maxRadius: 48,
      changeSpeed: 35,
      randomness: 20,
      breathing: false,
      breathingDepth: 12,
      transitionMs: 220,
      focusBlur: focusBlurDefaults()
    };
  }

  const TUNNEL_RANGES = Object.freeze({
    radius: [5, 85],
    darkness: [0, 100],
    softness: [0, 100],
    offsetX: [-50, 50],
    offsetY: [-50, 50],
    sensitivity: [25, 200],
    smoothing: [0, 100],
    lag: [0, 300],
    minRadius: [5, 85],
    maxRadius: [5, 85],
    changeSpeed: [5, 100],
    randomness: [0, 100],
    breathingDepth: [0, 40],
    transitionMs: [0, 1000]
  });

  function tunnelNumber(value, key, fallback) {
    const range = TUNNEL_RANGES[key];
    return clampNumber(value, range[0], range[1], fallback);
  }

  // Lenient conversion for stored state, restored records and UI drafts.
  function sanitiseTunnelVision(value) {
    const base = tunnelVisionDefaults();
    const source = isObject(value) ? value : {};
    const state = {
      enabled: source.enabled === true,
      viewMode: pickEnum(source.viewMode, TUNNEL_VISION_VIEW_MODES, base.viewMode),
      mode: pickEnum(source.mode, TUNNEL_VISION_MODES, base.mode),
      shape: pickEnum(source.shape, TUNNEL_VISION_SHAPES, base.shape),
      radius: tunnelNumber(source.radius, "radius", base.radius),
      darkness: tunnelNumber(source.darkness, "darkness", base.darkness),
      softness: tunnelNumber(source.softness, "softness", base.softness),
      offsetX: tunnelNumber(source.offsetX, "offsetX", base.offsetX),
      offsetY: tunnelNumber(source.offsetY, "offsetY", base.offsetY),
      sensitivity: tunnelNumber(source.sensitivity, "sensitivity", base.sensitivity),
      smoothing: tunnelNumber(source.smoothing, "smoothing", base.smoothing),
      lag: tunnelNumber(source.lag, "lag", base.lag),
      minRadius: tunnelNumber(source.minRadius, "minRadius", base.minRadius),
      maxRadius: tunnelNumber(source.maxRadius, "maxRadius", base.maxRadius),
      changeSpeed: tunnelNumber(source.changeSpeed, "changeSpeed", base.changeSpeed),
      randomness: tunnelNumber(source.randomness, "randomness", base.randomness),
      breathing: source.breathing === true,
      breathingDepth: tunnelNumber(source.breathingDepth, "breathingDepth", base.breathingDepth),
      transitionMs: tunnelNumber(source.transitionMs, "transitionMs", base.transitionMs),
      focusBlur: sanitiseFocusBlur(source.focusBlur, base.focusBlur)
    };
    if (state.minRadius > state.maxRadius) {
      const low = state.maxRadius;
      state.maxRadius = state.minRadius;
      state.minRadius = low;
    }
    return state;
  }

  // Strict validation for commands. Legacy payloads with only the original
  // Tunnel Vision fields remain valid and receive viewMode "tunnel" plus
  // default Focus Blur appearance settings.
  function normaliseTunnelVision(value) {
    if (!isObject(value)) return null;
    const legacyKeys = ["enabled", "mode", "shape", "radius", "darkness", "softness", "offsetX", "offsetY",
      "sensitivity", "smoothing", "lag", "minRadius", "maxRadius", "changeSpeed", "randomness",
      "breathing", "breathingDepth", "transitionMs"];
    const allowedKeys = legacyKeys.concat(["viewMode", "focusBlur"]);
    const keys = Object.keys(value);
    if (keys.some(key => !allowedKeys.includes(key))) return null;
    for (const key of legacyKeys) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) return null;
    }
    if (typeof value.enabled !== "boolean") return null;
    if (typeof value.mode !== "string" || !TUNNEL_VISION_MODES.includes(value.mode)) return null;
    if (typeof value.shape !== "string" || !TUNNEL_VISION_SHAPES.includes(value.shape)) return null;
    for (const key of Object.keys(TUNNEL_RANGES)) {
      if (!validNumber(value[key], TUNNEL_RANGES[key], false)) return null;
    }
    if (value.minRadius > value.maxRadius) return null;
    if (typeof value.breathing !== "boolean") return null;
    if (Object.prototype.hasOwnProperty.call(value, "viewMode")) {
      if (typeof value.viewMode !== "string" || !TUNNEL_VISION_VIEW_MODES.includes(value.viewMode)) return null;
    }
    if (Object.prototype.hasOwnProperty.call(value, "focusBlur")) {
      const blur = value.focusBlur;
      if (!isObject(blur) || !hasOnlyKeys(blur, FOCUS_BLUR_KEYS)) return null;
      for (const key of FOCUS_BLUR_KEYS) {
        if (!validNumber(blur[key], FOCUS_BLUR_RANGES[key], false)) return null;
      }
    }
    const result = sanitiseTunnelVision(value);
    return JSON.stringify(result).length <= MAX_CONFIG_CHARS ? result : null;
  }

  function safeSize(width, height) {
    return {
      width: isFiniteNumber(width) && width > 0 ? width : 1280,
      height: isFiniteNumber(height) && height > 0 ? height : 720
    };
  }

  function tunnelVisionFixedFocus(config, width, height) {
    const state = sanitiseTunnelVision(config);
    const size = safeSize(width, height);
    if (state.mode === "offset") {
      return {
        x: clamp(size.width * (0.5 + state.offsetX / 100), 0, size.width),
        y: clamp(size.height * (0.5 + state.offsetY / 100), 0, size.height)
      };
    }
    return { x: size.width / 2, y: size.height / 2 };
  }

  function tunnelVisionCursorTarget(config, width, height, clientX, clientY) {
    const state = sanitiseTunnelVision(config);
    const size = safeSize(width, height);
    const cx = size.width / 2;
    const cy = size.height / 2;
    const px = isFiniteNumber(clientX) ? clientX : cx;
    const py = isFiniteNumber(clientY) ? clientY : cy;
    const sensitivity = state.sensitivity / 100;
    return {
      x: clamp(cx + (px - cx) * sensitivity, 0, size.width),
      y: clamp(cy + (py - cy) * sensitivity, 0, size.height)
    };
  }

  function tunnelVisionSmoothingAlpha(smoothing, dtMs) {
    const value = isFiniteNumber(smoothing) ? clamp(smoothing, 0, 100) : 60;
    if (value <= 0) return 1;
    const dt = isFiniteNumber(dtMs) && dtMs >= 0 ? dtMs : 16;
    if (dt === 0) return 0;
    const tau = Math.max(12, (value / 100) * 400);
    return clamp(1 - Math.exp(-dt / tau), 0, 1);
  }

  // ---- Colour and deterministic helpers ---------------------------------

  function hexToRgb(hex) {
    const value = safeHex(hex, "#000000").slice(1);
    return {
      r: parseInt(value.slice(0, 2), 16),
      g: parseInt(value.slice(2, 4), 16),
      b: parseInt(value.slice(4, 6), 16)
    };
  }

  function rgba(hex, alpha) {
    const color = hexToRgb(hex);
    const a = clamp(isFiniteNumber(alpha) ? alpha : 0, 0, 1);
    return "rgba(" + color.r + "," + color.g + "," + color.b + "," + a.toFixed(3) + ")";
  }

  function hash01(seed) {
    const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
    return value - Math.floor(value);
  }

  function fullOverlayStyle(visible, extra) {
    return Object.assign({
      position: "absolute",
      inset: "0",
      width: "100%",
      height: "100%",
      pointerEvents: "none",
      display: visible ? "block" : "none"
    }, extra || {});
  }

  // ---- Distortion rendering plan ----------------------------------------

  const NOISE_CACHE = new Map();

  function makeNoiseDataUrl(intensity, density, seed) {
    const frequency = (0.28 + (density / 100) * 1.35).toFixed(2);
    const octaves = 1 + Math.round((density / 100) * 1);
    const contrast = 0.8 + (intensity / 100) * 1.35;
    const intercept = 0.5 - 0.5 * contrast;
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160">' +
      '<filter id="n" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">' +
      '<feTurbulence type="fractalNoise" baseFrequency="' + frequency + '" numOctaves="' + octaves + '" seed="' + seed + '" stitchTiles="stitch"/>' +
      '<feColorMatrix type="saturate" values="0"/>' +
      '<feComponentTransfer>' +
      '<feFuncR type="linear" slope="' + contrast.toFixed(2) + '" intercept="' + intercept.toFixed(2) + '"/>' +
      '<feFuncG type="linear" slope="' + contrast.toFixed(2) + '" intercept="' + intercept.toFixed(2) + '"/>' +
      '<feFuncB type="linear" slope="' + contrast.toFixed(2) + '" intercept="' + intercept.toFixed(2) + '"/>' +
      '<feFuncA type="linear" slope="0" intercept="1"/>' +
      '</feComponentTransfer>' +
      '</filter>' +
      '<rect width="160" height="160" fill="#808080" filter="url(#n)"/>' +
      '</svg>';
    return 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")';
  }

  function noiseFrames(intensity, density) {
    const key = Math.round(intensity) + ":" + Math.round(density);
    if (NOISE_CACHE.has(key)) {
      const existing = NOISE_CACHE.get(key);
      NOISE_CACHE.delete(key);
      NOISE_CACHE.set(key, existing);
      return existing;
    }
    const frames = [11, 29, 47, 71].map(seed => makeNoiseDataUrl(intensity, density, seed));
    NOISE_CACHE.set(key, frames);
    while (NOISE_CACHE.size > MAX_NOISE_CACHE) {
      NOISE_CACHE.delete(NOISE_CACHE.keys().next().value);
    }
    return frames;
  }

  function hazeMask(edge) {
    if (edge === "soft") {
      return "radial-gradient(ellipse at center, rgba(0,0,0,1) 42%, rgba(0,0,0,0.6) 78%, rgba(0,0,0,0) 100%)";
    }
    if (edge === "vignette") {
      return "radial-gradient(ellipse at center, rgba(0,0,0,0.35) 0%, rgba(0,0,0,0.75) 55%, rgba(0,0,0,1) 100%)";
    }
    return "none";
  }

  function buildCanvasFilter(idPrefix, enabled, chromatic, warp, reducedMotion, timeMs, state, overall, viewportScale) {
    const id = idPrefix + "-canvas-filter";
    const chromaActive = enabled && chromatic.enabled && chromatic.separation > 0 && chromatic.intensity > 0 && overall > 0;
    const warpActive = enabled && warp.enabled && warp.intensity > 0 && overall > 0;
    if (!chromaActive && !warpActive) {
      return { active: false, id, styleValue: "none", svg: "" };
    }
    let body = "";
    let input = "SourceGraphic";
    if (warpActive) {
      const animation = !reducedMotion && warp.animated && warp.speed > 0;
      const phase = animation ? (timeMs / 1000) * (state.speed / 100) * (0.4 + warp.speed / 100 * 1.4) : 0;
      const baseFrequency = 0.035 - (warp.scale / 100) * 0.027;
      const frequency = animation ? baseFrequency * (0.88 + 0.22 * Math.sin(phase * 2.1)) : baseFrequency;
      const seedBase = Math.round(warp.scale * 1.3 + warp.intensity * 0.7);
      const seed = 1 + Math.floor((seedBase + (animation ? Math.floor(phase * 1.7) : 0)) % 97 + 97) % 97;
      let pair;
      if (warp.direction === "horizontal") pair = frequency.toFixed(4) + " " + (frequency * 2.8).toFixed(4);
      else if (warp.direction === "vertical") pair = (frequency * 2.8).toFixed(4) + " " + frequency.toFixed(4);
      else if (warp.direction === "diagonal") pair = frequency.toFixed(4) + " " + (frequency * 1.55).toFixed(4);
      else pair = frequency.toFixed(4) + " " + frequency.toFixed(4);
      const amplitude = 30 * viewportScale * overall * (warp.intensity / 100) *
        (animation ? 0.85 + 0.15 * Math.sin(phase * 1.3) : 1);
      body += '<feTurbulence type="fractalNoise" baseFrequency="' + pair +
        '" numOctaves="1" seed="' + seed + '" result="pcWarpNoise"/>' +
        '<feDisplacementMap in="' + input + '" in2="pcWarpNoise" scale="' + amplitude.toFixed(2) +
        '" xChannelSelector="R" yChannelSelector="G" result="pcWarped"/>';
      input = "pcWarped";
    }
    if (chromaActive) {
      const pulse = chromatic.pulse && !reducedMotion
        ? 0.68 + 0.32 * (0.5 + 0.5 * Math.sin((timeMs / 1000) * Math.PI * 2 * (state.speed / 100) * 0.9))
        : 1;
      const separation = 18 * viewportScale * overall * (chromatic.separation / 100) *
        (chromatic.intensity / 100) * pulse;
      const sep = separation.toFixed(2);
      const neg = (-separation).toFixed(2);
      body += '<feColorMatrix in="' + input + '" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="pcRed"/>' +
        '<feOffset in="pcRed" dx="' + sep + '" dy="0" result="pcRedShift"/>' +
        '<feColorMatrix in="' + input + '" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="pcGreen"/>' +
        '<feColorMatrix in="' + input + '" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="pcBlue"/>' +
        '<feOffset in="pcBlue" dx="' + neg + '" dy="0" result="pcBlueShift"/>' +
        '<feBlend in="pcRedShift" in2="pcGreen" mode="screen" result="pcRG"/>' +
        '<feBlend in="pcRG" in2="pcBlueShift" mode="screen" result="pcRGB"/>';
    }
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" aria-hidden="true" focusable="false">' +
      '<defs><filter id="' + id + '" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">' +
      body + '</filter></defs></svg>';
    return { active: true, id, styleValue: "url(#" + id + ")", svg };
  }

  function glitchPlan(config, timeMs, width, overall, reducedMotion) {
    const g = config.effects.glitch;
    const canRender = config.enabled && g.enabled && overall > 0 && g.intensity > 0 &&
      g.duration > 0 && g.frequency > 0 && g.burstProbability > 0 && !reducedMotion;
    const flashBase = {
      backgroundImage: "none",
      mixBlendMode: "screen",
      opacity: "0"
    };
    if (!canRender) {
      return {
        visible: false,
        active: false,
        contributes: false,
        bands: [],
        flash: { visible: false, style: fullOverlayStyle(false, flashBase) }
      };
    }
    const interval = 7200 - g.frequency * 67;
    const slot = Math.floor(timeMs / interval);
    const slotTime = timeMs - slot * interval;
    const seed = g.randomization * 0.37 + g.intensity * 0.19 + g.frequency * 0.11;
    const jitter = (hash01(slot * 3.17 + seed) - 0.5) * (g.randomization / 100) * interval * 0.45;
    const local = slotTime + jitter;
    const duration = g.duration * (1 + (hash01(slot * 7.71 + seed) - 0.5) * (g.randomization / 100) * 0.5);
    const triggered = hash01(slot * 57.31 + seed * 1.9) * 100 < g.burstProbability;
    const active = triggered && local >= 0 && local < duration;
    if (!active) {
      return {
        visible: false,
        active: false,
        contributes: true,
        bands: [],
        flash: { visible: false, style: fullOverlayStyle(false, flashBase) }
      };
    }
    const bucket = Math.floor(timeMs / 70);
    const palette = ["255,79,163", "64,224,255", "255,255,255", "8,4,16"];
    const count = Math.min(5, 1 + Math.floor((g.intensity / 100) * 2.2 +
      hash01(slot * 3.13 + bucket * 0.37 + seed) * 2.2));
    const bands = [];
    for (let index = 0; index < count; index += 1) {
      const h1 = hash01(slot * 17.3 + bucket * 5.7 + index * 13.7 + seed);
      const h2 = hash01(slot * 23.9 + bucket * 9.1 + index * 7.3 + seed * 0.7);
      const h3 = hash01(slot * 31.1 + bucket * 3.3 + index * 11.9 + seed * 1.3);
      const top = h1 * 93;
      const height = 1.4 + h2 * (3 + g.intensity * 0.07);
      const shift = (h3 * 2 - 1) * (g.intensity / 100) * width * 0.11;
      const color = palette[Math.floor(h2 * palette.length) % palette.length];
      const alpha = clamp(0.16 + overall * 0.34 * (0.35 + h3 * 0.65), 0.06, 0.78);
      bands.push({
        style: {
          position: "absolute",
          left: "0",
          top: top.toFixed(2) + "%",
          width: "100%",
          height: height.toFixed(2) + "%",
          transform: "translateX(" + shift.toFixed(1) + "px)",
          backgroundColor: "rgba(" + color + "," + alpha.toFixed(3) + ")",
          opacity: String(clamp(0.55 + overall * 0.45, 0, 1)),
          display: "block",
          pointerEvents: "none",
          mixBlendMode: "screen"
        }
      });
    }
    const flashVisible = hash01(slot * 5.91 + bucket * 0.11 + seed) < 0.55;
    return {
      visible: true,
      active: true,
      contributes: true,
      bands,
      flash: {
        visible: flashVisible,
        style: fullOverlayStyle(flashVisible, {
          backgroundImage: flashVisible
            ? "linear-gradient(90deg, rgba(255,79,163," + (0.22 * overall).toFixed(3) + "), rgba(64,224,255," +
              (0.16 * overall).toFixed(3) + "), rgba(255,255,255," + (0.10 * overall).toFixed(3) + "))"
            : "none",
          mixBlendMode: "screen",
          opacity: flashVisible ? "1" : "0"
        })
      }
    };
  }

  function distortionPlan(config, width, height, timeMs, options) {
    const state = sanitiseDistortion(config);
    const size = safeSize(width, height);
    const opts = isObject(options) ? options : {};
    const reducedMotion = opts.reducedMotion === true;
    let idPrefix = typeof opts.idPrefix === "string" ? opts.idPrefix.replace(/[^A-Za-z0-9_-]/g, "") : "pc-distortion";
    if (!idPrefix) idPrefix = "pc-distortion";
    if (!/^[A-Za-z]/.test(idPrefix)) idPrefix = "pc-" + idPrefix;
    const time = isFiniteNumber(timeMs) && timeMs > 0 ? timeMs : 0;
    const viewportScale = clamp(Math.min(size.width, size.height) / 720, 0.35, 1.25);
    const overall = state.intensity / 100;
    const enabled = state.enabled === true;
    const effects = state.effects;

    const chromatic = effects.chromatic;
    const chromaContributes = enabled && overall > 0 && chromatic.enabled &&
      chromatic.separation > 0 && chromatic.intensity > 0;

    const warp = effects.warp;
    const warpContributes = enabled && overall > 0 && warp.enabled && warp.intensity > 0;

    const stat = effects.static;
    const staticContributes = enabled && overall > 0 && stat.enabled && stat.intensity > 0 && stat.opacity > 0;

    const glitch = glitchPlan(state, time, size.width, overall, reducedMotion);

    const hz = effects.haze;
    const hazeContributes = enabled && overall > 0 && hz.enabled && hz.opacity > 0 &&
      (hz.blur > 0 || hz.tintEnabled);

    const color = effects.color;
    const colorContributes = enabled && overall > 0 && color.enabled;
    const colorTintVisible = colorContributes && color.tintEnabled && color.tintOpacity > 0;

    const vignette = effects.vignette;
    const vignetteAlpha = (vignette.darkness / 100) * overall;
    const vignetteContributes = enabled && overall > 0 && vignette.enabled && vignetteAlpha > 0;

    const hasVisibleEffect = chromaContributes || warpContributes || staticContributes ||
      glitch.contributes || hazeContributes || colorContributes || vignetteContributes;
    const active = enabled && hasVisibleEffect;
    const animated = enabled && !reducedMotion && (
      (chromaContributes && chromatic.pulse) ||
      (warpContributes && warp.animated && warp.speed > 0) ||
      (staticContributes && (stat.frequency > 0 || stat.bursts)) ||
      glitch.contributes
    );

    // Haze layer
    const hazeBlur = hazeContributes ? (hz.blur / 100) * 22 * viewportScale * overall : 0;
    const hazeFilter = hazeContributes ? "blur(" + hazeBlur.toFixed(2) + "px)" : "none";
    const hazeMaskValue = hazeContributes ? hazeMask(hz.edge) : "none";
    const hazeStyle = fullOverlayStyle(hazeContributes, {
      backdropFilter: hazeFilter,
      "-webkit-backdrop-filter": hazeFilter,
      backgroundColor: hazeContributes && hz.tintEnabled ? rgba(hz.tint, 0.55) : "transparent",
      opacity: hazeContributes ? String(clamp(hz.opacity / 100, 0, 1)) : "0",
      maskImage: hazeMaskValue,
      "-webkit-mask-image": hazeMaskValue
    });

    // Colour backdrop layer
    const hue = color.hue * overall;
    const saturation = 100 + (color.saturation - 100) * overall;
    const contrast = 100 + (color.contrast - 100) * overall;
    const brightness = 100 + (color.brightness - 100) * overall;
    const colorFilter = colorContributes
      ? "hue-rotate(" + hue.toFixed(1) + "deg) saturate(" + saturation.toFixed(1) + "%) contrast(" +
        contrast.toFixed(1) + "%) brightness(" + brightness.toFixed(1) + "%)"
      : "none";
    const colorStyle = fullOverlayStyle(colorContributes, {
      backdropFilter: colorFilter,
      "-webkit-backdrop-filter": colorFilter
    });

    // Colour tint layer
    const colorTint = color.tintOpacity / 100 * overall;
    const colorTintStyle = fullOverlayStyle(colorTintVisible, {
      backgroundColor: colorTintVisible ? rgba(color.tint, colorTint) : "transparent",
      mixBlendMode: "soft-light",
      opacity: "1"
    });

    // Static noise layer
    let noiseVisible = staticContributes;
    if (staticContributes && stat.bursts && !reducedMotion) {
      const cycle = Math.max(1000, 4200 - stat.frequency * 28);
      const slot = Math.floor(time / cycle);
      const phase = time - slot * cycle;
      const chance = 0.45 + stat.frequency / 250;
      const on = hash01(slot * 41.7 + stat.intensity * 0.3) < chance &&
        phase < Math.max(250, cycle * (0.25 + (stat.frequency / 100) * 0.45));
      noiseVisible = staticContributes && on;
    }
    const frames = staticContributes ? noiseFrames(stat.intensity, stat.density) : null;
    const stepMs = Math.max(70, 900 - stat.frequency * 8);
    const frameIndex = reducedMotion || stat.frequency <= 0 ? 0 : Math.floor(time / stepMs) % 4;
    const noisePosX = frameIndex * 53 % 160;
    const noisePosY = frameIndex * 97 % 160;
    const noiseStyle = fullOverlayStyle(noiseVisible, {
      backgroundImage: staticContributes ? frames[frameIndex] : "none",
      backgroundRepeat: "repeat",
      backgroundSize: Math.round(96 + stat.density * 1.4) + "px " + Math.round(96 + stat.density * 1.4) + "px",
      backgroundPosition: noisePosX + "px " + noisePosY + "px",
      opacity: staticContributes ? String(clamp(stat.opacity / 100 * overall, 0, 1)) : "0",
      mixBlendMode: "screen"
    });

    // Vignette layer
    const innerVignette = clamp(vignette.radius * (1 - vignette.feather / 100 * 0.75), 0, 99.5);
    const outerVignette = clamp(Math.max(innerVignette + 0.5, vignette.radius * (1 + vignette.feather / 100 * 0.75)), 0, 100);
    const vignetteShape = vignette.shape === "circle" ? "circle" : "ellipse";
    const vignetteImage = vignetteContributes
      ? "radial-gradient(" + vignetteShape + " at 50% 50%, rgba(0,0,0,0) " + innerVignette.toFixed(1) +
        "%, rgba(0,0,0," + vignetteAlpha.toFixed(3) + ") " + outerVignette.toFixed(1) +
        "%, rgba(0,0,0," + vignetteAlpha.toFixed(3) + ") 100%)"
      : "none";
    const vignetteStyle = fullOverlayStyle(vignetteContributes, { backgroundImage: vignetteImage });

    const canvas = buildCanvasFilter(idPrefix, enabled, chromatic, warp, reducedMotion, time, state, overall, viewportScale);

    return {
      active,
      animated,
      hasVisibleEffect,
      canvas,
      layers: {
        haze: { visible: hazeContributes, style: hazeStyle },
        color: { visible: colorContributes, style: colorStyle },
        colorTint: { visible: colorTintVisible, style: colorTintStyle },
        noise: { visible: noiseVisible, style: noiseStyle },
        vignette: { visible: vignetteContributes, style: vignetteStyle }
      },
      glitch: {
        visible: glitch.visible,
        active: glitch.active,
        bands: glitch.bands,
        flash: glitch.flash
      }
    };
  }

  // ---- Tunnel Vision / Focus Blur rendering plan -----------------------

  function hiddenBlurStyle() {
    return {
      position: "absolute",
      inset: "0",
      width: "100%",
      height: "100%",
      display: "none",
      pointerEvents: "none",
      backgroundColor: "transparent",
      backdropFilter: "none",
      "-webkit-backdrop-filter": "none",
      maskImage: "none",
      "-webkit-mask-image": "none"
    };
  }

  function tunnelVisionPlan(config, width, height, timeMs, focus, options) {
    const state = sanitiseTunnelVision(config);
    const size = safeSize(width, height);
    const opts = isObject(options) ? options : {};
    const reducedMotion = opts.reducedMotion === true;
    const active = state.enabled === true;
    const time = isFiniteNumber(timeMs) && timeMs > 0 ? timeMs / 1000 : 0;
    const minDim = Math.min(size.width, size.height);
    const viewMode = state.viewMode === "focus-blur" ? "focus-blur" : "tunnel";
    const blurAnimated = viewMode === "focus-blur" && state.focusBlur.variation > 0;
    const animated = active && !reducedMotion &&
      (state.mode === "dynamic" || state.breathing || blurAnimated);

    let radiusPercent = state.radius;
    if (state.mode === "dynamic") {
      if (reducedMotion) {
        radiusPercent = (state.minRadius + state.maxRadius) / 2;
      } else {
        const speed = 0.55 + (state.changeSpeed / 100) * 1.85;
        const smoothing = state.smoothing / 100;
        const phase = time * speed * (1 - smoothing * 0.25);
        const baseWave = 0.5 + 0.5 * Math.sin(phase);
        const wobble = (Math.sin(phase * 0.63 + 1.3) * 0.5 +
          Math.sin(phase * 1.07 + 0.4) * 0.28 +
          Math.sin(phase * 0.31 + 2.1) * 0.22) * 0.5 + 0.5;
        const mix = clamp((state.randomness / 100) * (1 - smoothing * 0.35), 0, 1);
        const amount = clamp(baseWave * (1 - mix) + wobble * mix, 0, 1);
        radiusPercent = state.minRadius + (state.maxRadius - state.minRadius) * amount;
      }
    }
    if (active && state.breathing && !reducedMotion) {
      const rate = 0.22 + (state.breathingDepth / 40) * 0.16;
      const pulse = Math.sin(time * Math.PI * 2 * rate);
      radiusPercent *= 1 + (state.breathingDepth / 100) * pulse;
    }
    radiusPercent = clamp(radiusPercent, 2, 95);
    const baseRadiusPx = minDim * radiusPercent / 100;

    let focusPoint;
    if (state.mode === "cursor") {
      const supplied = isObject(focus) && isFiniteNumber(focus.x) && isFiniteNumber(focus.y)
        ? focus : { x: size.width / 2, y: size.height / 2 };
      focusPoint = {
        x: clamp(supplied.x, 0, size.width),
        y: clamp(supplied.y, 0, size.height)
      };
    } else {
      focusPoint = tunnelVisionFixedFocus(state, size.width, size.height);
    }

    const focusResult = {
      x: Number(focusPoint.x.toFixed(2)),
      y: Number(focusPoint.y.toFixed(2))
    };
    const radiusResult = Number(baseRadiusPx.toFixed(2));

    if (viewMode === "focus-blur") {
      const fb = state.focusBlur;
      const variation = fb.variation / 100;
      const variationScale = !reducedMotion && variation > 0
        ? 1 + Math.sin(time * 1.8) * variation * 0.18
        : 1;
      const blurPx = clamp(fb.maxBlur * (fb.intensity / 100) * variationScale, 0, 40);
      const visible = active && blurPx > 0.01;
      const softness = fb.softness / 100;
      const clarity = fb.clarity / 100;
      const falloff = fb.falloff / 100;
      const clearPx = baseRadiusPx * (0.35 + clarity * 0.55);
      const outerPx = baseRadiusPx * (1.05 + falloff * 0.35 + softness * 0.45);
      const clearStop = Number((softness <= 0.001 && falloff <= 0.001
        ? 99.5
        : clamp(clearPx / Math.max(outerPx, 0.01) * 100, 0, 99.5)).toFixed(2));
      const transparent = "rgba(0,0,0,0)";
      const opaque = "rgba(0,0,0,1)";
      const maskGradient = state.shape === "circle"
        ? "radial-gradient(circle " + outerPx.toFixed(2) + "px at " + focusPoint.x.toFixed(2) + "px " +
          focusPoint.y.toFixed(2) + "px, " + transparent + " " + clearStop.toFixed(2) + "%, " +
          opaque + " 100%)"
        : "radial-gradient(ellipse " + (outerPx * 1.35).toFixed(2) + "px " + outerPx.toFixed(2) + "px at " +
          focusPoint.x.toFixed(2) + "px " + focusPoint.y.toFixed(2) + "px, " + transparent + " " +
          clearStop.toFixed(2) + "%, " + opaque + " 100%)";
      const filterValue = visible ? "blur(" + blurPx.toFixed(2) + "px)" : "none";
      const blurStyle = visible ? {
        position: "absolute",
        inset: "0",
        width: "100%",
        height: "100%",
        display: "block",
        pointerEvents: "none",
        backgroundColor: "transparent",
        backdropFilter: filterValue,
        "-webkit-backdrop-filter": filterValue,
        maskImage: maskGradient,
        "-webkit-mask-image": maskGradient
      } : hiddenBlurStyle();
      const tunnelStyle = {
        position: "absolute",
        inset: "0",
        width: "100%",
        height: "100%",
        display: "none",
        pointerEvents: "none",
        backgroundImage: "none",
        backgroundColor: "transparent"
      };
      return {
        active,
        animated: active && visible && !reducedMotion &&
          (state.mode === "dynamic" || state.breathing || blurAnimated),
        viewMode,
        style: tunnelStyle,
        blurStyle,
        focus: focusResult,
        radiusPx: radiusResult,
        innerStop: clearStop,
        outerStop: 100,
        clearStop,
        blurOuterStop: 100,
        blurPx: visible ? Number(blurPx.toFixed(2)) : 0,
        blurFalloff: fb.falloff,
        shape: state.shape
      };
    }

    const softness = state.softness / 100;
    const innerPx = baseRadiusPx * (1 - 0.55 * softness);
    const outerPx = baseRadiusPx * (1 + 0.20 * softness);
    const innerStop = Number((softness <= 0.001 ? 99.5 : clamp(innerPx / outerPx * 100, 0, 99.5)).toFixed(2));
    const outerStop = 100;
    const darkAlpha = clamp(state.darkness / 100, 0, 1);
    const darkColor = "rgba(0,0,0," + darkAlpha.toFixed(3) + ")";
    const clearColor = "rgba(0,0,0,0)";
    const gradient = state.shape === "circle"
      ? "radial-gradient(circle " + outerPx.toFixed(2) + "px at " + focusPoint.x.toFixed(2) + "px " +
        focusPoint.y.toFixed(2) + "px, " + clearColor + " " + innerStop.toFixed(2) + "%, " + darkColor + " " + outerStop.toFixed(2) + "%)"
      : "radial-gradient(ellipse " + (outerPx * 1.35).toFixed(2) + "px " + outerPx.toFixed(2) + "px at " +
        focusPoint.x.toFixed(2) + "px " + focusPoint.y.toFixed(2) + "px, " + clearColor + " " +
        innerStop.toFixed(2) + "%, " + darkColor + " " + outerStop.toFixed(2) + "%)";

    const style = active ? {
      position: "absolute",
      inset: "0",
      width: "100%",
      height: "100%",
      display: "block",
      pointerEvents: "none",
      backgroundImage: gradient,
      backgroundColor: "transparent"
    } : {
      position: "absolute",
      inset: "0",
      width: "100%",
      height: "100%",
      display: "none",
      pointerEvents: "none",
      backgroundImage: "none",
      backgroundColor: "transparent"
    };

    return {
      active,
      animated,
      viewMode,
      style,
      blurStyle: hiddenBlurStyle(),
      focus: focusResult,
      radiusPx: radiusResult,
      innerStop,
      outerStop,
      clearStop: innerStop,
      blurOuterStop: 100,
      blurPx: 0,
      blurFalloff: state.focusBlur.falloff,
      shape: state.shape
    };
  }

  ROOT.PuppetClientVisualEffectsShared = Object.freeze({
    DISTORTION_EFFECT_KEYS,
    DISTORTION_PRESET_NAMES,
    DISTORTION_PRESETS,
    DISTORTION_EDGE_MODES,
    DISTORTION_WARP_DIRECTIONS,
    DISTORTION_VIGNETTE_SHAPES,
    TUNNEL_VISION_MODES,
    TUNNEL_VISION_SHAPES,
    TUNNEL_VISION_VIEW_MODES,
    FOCUS_BLUR_KEYS,
    MAX_CONFIG_CHARS,
    distortionDefaults,
    sanitiseDistortion,
    normaliseDistortion,
    matchDistortionPreset,
    applyDistortionPreset,
    focusBlurDefaults,
    sanitiseFocusBlur,
    tunnelVisionDefaults,
    sanitiseTunnelVision,
    normaliseTunnelVision,
    tunnelVisionFixedFocus,
    tunnelVisionCursorTarget,
    tunnelVisionSmoothingAlpha,
    distortionPlan,
    tunnelVisionPlan
  });

  console.info("[Puppet Client Visual Effects] Shared Distortion and Tunnel Vision model ready.");
})();
