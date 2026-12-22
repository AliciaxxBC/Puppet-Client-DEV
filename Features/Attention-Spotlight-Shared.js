/* Puppet Client Attention Spotlight shared model.
 * Pure schema, validation and rendering plan for the Attention Spotlight
 * feature. Loaded once in runtime-2 and reused by both the lazy control preview
 * and the Puppet-side executor so both views share the same visual model.
 * No DOM access and no dependencies.
 *
 * Exports (window.PuppetClientAttentionSpotlightShared, frozen):
 *   SPOTLIGHT_MODES: ["center", "fixed", "cursor"]
 *   SPOTLIGHT_SHAPES: ["circle", "ellipse"]
 *   MAX_CONFIG_CHARS
 *   spotlightDefaults()
 *   sanitiseAttentionSpotlight(value)   lenient: missing/invalid fields get safe defaults
 *   normaliseAttentionSpotlight(value)  strict: returns null on invalid payloads
 *   spotlightFixedFocus(config, width, height) -> { x, y } pixels
 *   spotlightCursorTarget(config, width, height, clientX, clientY) -> { x, y } pixels
 *   spotlightSmoothingAlpha(smoothing, dtMs) -> 0..1 exponential coefficient
 *   spotlightPlan(config, width, height, timeMs, focus, options)
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;

  const SPOTLIGHT_MODES = Object.freeze(["center", "fixed", "cursor"]);
  const SPOTLIGHT_SHAPES = Object.freeze(["circle", "ellipse"]);
  const MAX_CONFIG_CHARS = 16000;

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
  const clampNumber = (value, min, max, fallback) => {
    if (!isFiniteNumber(value)) return fallback;
    return Math.round(clamp(value, min, max));
  };
  const validNumber = (value, range) =>
    isFiniteNumber(value) && value >= range[0] && value <= range[1];
  const hasOnlyKeys = (value, allowed) => {
    if (!isObject(value)) return false;
    const keys = Object.keys(value);
    return keys.every(key => allowed.includes(key)) &&
      allowed.every(key => Object.prototype.hasOwnProperty.call(value, key));
  };

  const RANGES = Object.freeze({
    x: [0, 100],
    y: [0, 100],
    offsetX: [-50, 50],
    offsetY: [-50, 50],
    radius: [5, 85],
    width: [10, 100],
    height: [10, 100],
    brightness: [0, 100],
    darkness: [0, 100],
    softness: [0, 100],
    falloff: [0, 100],
    tintOpacity: [0, 100],
    sensitivity: [25, 200],
    smoothing: [0, 100],
    lag: [0, 300],
    breathingDepth: [0, 40],
    driftAmount: [0, 20],
    driftSpeed: [5, 100],
    brightnessVariation: [0, 100],
    variationSpeed: [5, 100],
    transitionMs: [0, 1000]
  });

  const NUMBER_KEYS = Object.freeze(Object.keys(RANGES));
  const ALL_KEYS = Object.freeze([
    "enabled", "mode", "shape",
    ...NUMBER_KEYS,
    "tint", "tintEnabled", "breathing", "drift"
  ]);

  function spotlightDefaults() {
    return {
      enabled: false,
      mode: "center",
      shape: "circle",
      x: 50,
      y: 50,
      offsetX: 0,
      offsetY: 0,
      radius: 30,
      width: 56,
      height: 44,
      brightness: 35,
      darkness: 82,
      softness: 45,
      falloff: 55,
      tint: "#ffb3d5",
      tintEnabled: false,
      tintOpacity: 18,
      sensitivity: 100,
      smoothing: 55,
      lag: 0,
      breathing: false,
      breathingDepth: 12,
      drift: false,
      driftAmount: 4,
      driftSpeed: 30,
      brightnessVariation: 0,
      variationSpeed: 30,
      transitionMs: 220
    };
  }

  // Lenient conversion for stored state, restored records and UI drafts.
  function sanitiseAttentionSpotlight(value) {
    const base = spotlightDefaults();
    const source = isObject(value) ? value : {};
    const state = {
      enabled: source.enabled === true,
      mode: pickEnum(source.mode, SPOTLIGHT_MODES, base.mode),
      shape: pickEnum(source.shape, SPOTLIGHT_SHAPES, base.shape),
      tint: safeHex(source.tint, base.tint),
      tintEnabled: source.tintEnabled === true,
      breathing: source.breathing === true,
      drift: source.drift === true
    };
    for (const key of NUMBER_KEYS) {
      state[key] = clampNumber(source[key], RANGES[key][0], RANGES[key][1], base[key]);
    }
    return state;
  }

  // Strict validation for commands. Every field is required.
  function normaliseAttentionSpotlight(value) {
    if (!hasOnlyKeys(value, ALL_KEYS)) return null;
    if (typeof value.enabled !== "boolean") return null;
    if (typeof value.mode !== "string" || !SPOTLIGHT_MODES.includes(value.mode)) return null;
    if (typeof value.shape !== "string" || !SPOTLIGHT_SHAPES.includes(value.shape)) return null;
    if (!isHex(value.tint)) return null;
    if (typeof value.tintEnabled !== "boolean") return null;
    if (typeof value.breathing !== "boolean") return null;
    if (typeof value.drift !== "boolean") return null;
    for (const key of NUMBER_KEYS) {
      if (!validNumber(value[key], RANGES[key])) return null;
    }
    const result = sanitiseAttentionSpotlight(value);
    return JSON.stringify(result).length <= MAX_CONFIG_CHARS ? result : null;
  }

  function safeSize(width, height) {
    return {
      width: isFiniteNumber(width) && width > 0 ? width : 1280,
      height: isFiniteNumber(height) && height > 0 ? height : 720
    };
  }

  function clampFocus(point, width, height) {
    return {
      x: clamp(point && isFiniteNumber(point.x) ? point.x : width / 2, 0, width),
      y: clamp(point && isFiniteNumber(point.y) ? point.y : height / 2, 0, height)
    };
  }

  // Fixed focus for centre and fixed-position modes, including the optional
  // offset. Cursor mode uses the supplied local pointer target instead.
  function spotlightFixedFocus(config, width, height) {
    const state = sanitiseAttentionSpotlight(config);
    const size = safeSize(width, height);
    let bx = size.width / 2;
    let by = size.height / 2;
    if (state.mode === "fixed") {
      bx = size.width * (state.x / 100);
      by = size.height * (state.y / 100);
    }
    if (state.mode !== "cursor") {
      bx += size.width * (state.offsetX / 100);
      by += size.height * (state.offsetY / 100);
    }
    return clampFocus({ x: bx, y: by }, size.width, size.height);
  }

  function spotlightCursorTarget(config, width, height, clientX, clientY) {
    const state = sanitiseAttentionSpotlight(config);
    const size = safeSize(width, height);
    const cx = size.width / 2;
    const cy = size.height / 2;
    const px = isFiniteNumber(clientX) ? clientX : cx;
    const py = isFiniteNumber(clientY) ? clientY : cy;
    const sensitivity = state.sensitivity / 100;
    return clampFocus({
      x: cx + (px - cx) * sensitivity,
      y: cy + (py - cy) * sensitivity
    }, size.width, size.height);
  }

  function spotlightSmoothingAlpha(smoothing, dtMs) {
    const value = isFiniteNumber(smoothing) ? clamp(smoothing, 0, 100) : 55;
    if (value <= 0) return 1;
    const dt = isFiniteNumber(dtMs) && dtMs >= 0 ? dtMs : 16;
    if (dt === 0) return 0;
    const tau = Math.max(12, (value / 100) * 400);
    return clamp(1 - Math.exp(-dt / tau), 0, 1);
  }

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

  function radialGradient(shape, outerRx, outerRy, x, y, stops) {
    const head = shape === "circle"
      ? "radial-gradient(circle " + outerRx.toFixed(2) + "px at " + x.toFixed(2) +
        "px " + y.toFixed(2) + "px, "
      : "radial-gradient(ellipse " + outerRx.toFixed(2) + "px " + outerRy.toFixed(2) +
        "px at " + x.toFixed(2) + "px " + y.toFixed(2) + "px, ";
    return head + stops.join(", ") + ")";
  }

  function spotlightPlan(config, width, height, timeMs, focus, options) {
    const state = sanitiseAttentionSpotlight(config);
    const size = safeSize(width, height);
    const opts = isObject(options) ? options : {};
    const reducedMotion = opts.reducedMotion === true;
    const active = state.enabled === true;
    const time = isFiniteNumber(timeMs) && timeMs > 0 ? timeMs / 1000 : 0;
    const minDim = Math.min(size.width, size.height);
    const animated = active && !reducedMotion && (
      (state.breathing && state.breathingDepth > 0) ||
      (state.drift && state.driftAmount > 0) ||
      (state.brightnessVariation > 0 && state.brightness > 0)
    );

    let focusPoint;
    if (state.mode === "cursor") {
      focusPoint = clampFocus(isObject(focus) ? focus : null, size.width, size.height);
    } else {
      focusPoint = spotlightFixedFocus(state, size.width, size.height);
    }

    // Slowly drifting spotlight: smooth deterministic offset around the base
    // focus. Reduced motion keeps the spotlight still.
    if (active && state.drift && !reducedMotion) {
      const rate = 0.12 + (state.driftSpeed / 100) * 0.38;
      const amplitude = minDim * (state.driftAmount / 100);
      focusPoint = clampFocus({
        x: focusPoint.x + Math.sin(time * Math.PI * 2 * rate + 0.7) * amplitude,
        y: focusPoint.y + Math.cos(time * Math.PI * 2 * rate * 0.73 + 1.9) * amplitude * 0.72
      }, size.width, size.height);
    }

    let rx;
    let ry;
    if (state.shape === "circle") {
      rx = ry = minDim * (state.radius / 100);
    } else {
      rx = size.width * (state.width / 200);
      ry = size.height * (state.height / 200);
    }
    if (active && state.breathing && !reducedMotion) {
      const rate = 0.16 + (state.breathingDepth / 40) * 0.14;
      const pulse = Math.sin(time * Math.PI * 2 * rate);
      const scale = 1 + (state.breathingDepth / 100) * pulse;
      rx *= scale;
      ry *= scale;
    }
    rx = Math.max(1, rx);
    ry = Math.max(1, ry);

    const softness = clamp(state.softness / 100, 0, 1);
    const falloff = clamp(state.falloff / 100, 0, 1);
    const outerScale = 1 + 0.55 * softness + 0.25 * falloff;
    const outerRx = rx * outerScale;
    const outerRy = ry * outerScale;
    const innerNumerator = clamp(1 - 0.55 * softness - 0.10 * falloff, 0.1, 1);
    const innerStop = softness <= 0.001 && falloff <= 0.001
      ? 99.5
      : clamp((innerNumerator / outerScale) * 100, 2, 99.5);
    const midStop = clamp(
      innerStop + (100 - innerStop) * (0.35 + 0.30 * falloff),
      innerStop,
      99.8
    );
    const midAlpha = clamp(0.5 + 0.35 * falloff, 0, 1);

    const lightMaskStops = [
      "rgba(0,0,0,1) 0%",
      "rgba(0,0,0,1) " + innerStop.toFixed(2) + "%",
      "rgba(0,0,0," + midAlpha.toFixed(3) + ") " + midStop.toFixed(2) + "%",
      "rgba(0,0,0,0) 100%"
    ];
    const darkAlpha = clamp(state.darkness / 100, 0, 1);
    const shadowStops = [
      "rgba(0,0,0,0) 0%",
      "rgba(0,0,0,0) " + innerStop.toFixed(2) + "%",
      "rgba(0,0,0," + (darkAlpha * midAlpha).toFixed(3) + ") " + midStop.toFixed(2) + "%",
      "rgba(0,0,0," + darkAlpha.toFixed(3) + ") 100%"
    ];

    const tintVisible = active && state.tintEnabled && state.tintOpacity > 0;
    let boost = (state.brightness / 100) * 0.85;
    if (state.brightnessVariation > 0 && !reducedMotion) {
      const rate = 0.15 + (state.variationSpeed / 100) * 0.35;
      const wave = Math.sin(time * Math.PI * 2 * rate + 1.1);
      const amount = (state.brightnessVariation / 100) * 0.35;
      boost = clamp(boost * (1 + wave * amount), 0, 1.4);
    }
    const brightnessValue = 1 + boost;
    const hasBrightness = state.brightness > 0;
    const lightVisible = active && (hasBrightness || tintVisible);
    const shadowVisible = active && state.darkness > 0;
    const lightFilter = lightVisible && hasBrightness
      ? "brightness(" + brightnessValue.toFixed(3) + ")"
      : "none";
    const lightMask = lightVisible
      ? radialGradient(state.shape, outerRx, outerRy, focusPoint.x, focusPoint.y, lightMaskStops)
      : "none";
    const shadowImage = shadowVisible
      ? radialGradient(state.shape, outerRx, outerRy, focusPoint.x, focusPoint.y, shadowStops)
      : "none";

    const baseLayer = {
      position: "absolute",
      inset: "0",
      width: "100%",
      height: "100%",
      pointerEvents: "none"
    };

    const lightStyle = {
      ...baseLayer,
      display: lightVisible ? "block" : "none",
      backdropFilter: lightFilter,
      "-webkit-backdrop-filter": lightFilter,
      backgroundColor: tintVisible ? rgba(state.tint, state.tintOpacity / 100) : "transparent",
      maskImage: lightMask,
      "-webkit-mask-image": lightMask
    };
    const shadowStyle = {
      ...baseLayer,
      display: shadowVisible ? "block" : "none",
      backgroundImage: shadowImage,
      backgroundColor: "transparent"
    };

    return {
      active,
      animated,
      hasVisibleEffect: lightVisible || shadowVisible,
      mode: state.mode,
      shape: state.shape,
      focus: { x: Number(focusPoint.x.toFixed(2)), y: Number(focusPoint.y.toFixed(2)) },
      radiusPx: Number(Math.max(rx, ry).toFixed(2)),
      radiusX: Number(rx.toFixed(2)),
      radiusY: Number(ry.toFixed(2)),
      outerRadiusX: Number(outerRx.toFixed(2)),
      outerRadiusY: Number(outerRy.toFixed(2)),
      innerStop: Number(innerStop.toFixed(2)),
      midStop: Number(midStop.toFixed(2)),
      outerStop: 100,
      light: { visible: lightVisible, style: lightStyle },
      shadow: { visible: shadowVisible, style: shadowStyle }
    };
  }

  ROOT.PuppetClientAttentionSpotlightShared = Object.freeze({
    SPOTLIGHT_MODES,
    SPOTLIGHT_SHAPES,
    MAX_CONFIG_CHARS,
    spotlightDefaults,
    sanitiseAttentionSpotlight,
    normaliseAttentionSpotlight,
    spotlightFixedFocus,
    spotlightCursorTarget,
    spotlightSmoothingAlpha,
    spotlightPlan
  });

  console.info("[Puppet Client Attention Spotlight] Shared model ready.");
})();
