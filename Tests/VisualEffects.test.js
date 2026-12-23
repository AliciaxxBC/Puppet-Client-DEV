"use strict";

// Focused regression coverage for Distortion and Tunnel Vision.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const plain = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

const sharedSource = read("Features/Visual-Effects-Shared.js");
const uiSource = read("Features/Visual-Effects-UI.js");
const distortionExecutorSource = read("Features/Executors/Distortion.js");
const tunnelExecutorSource = read("Features/Executors/Tunnel-Vision.js");
const blindnessExecutorSource = read("Features/Executors/Blindness.js");
const distortionControlSource = read("Features/Controls/Distortion.js");
const tunnelControlSource = read("Features/Controls/Tunnel-Vision.js");
const layersSource = read("Core/Layers.js");
const controlStateSource = read("Core/Control-State.js");
const storageSource = read("Core/Storage.js");
const puppetCoreSource = read("Core/Puppet-Core.js");
const puppetFeaturesSource = read("Core/Puppet-Features.js");

function flush(count = 8) {
  return new Promise(resolve => {
    let left = count;
    const step = () => {
      left -= 1;
      if (left <= 0) resolve();
      else setImmediate(step);
    };
    setImmediate(step);
  });
}

class FakeStyle {
  setProperty(name, value) { this[String(name)] = String(value); }
  removeProperty(name) { const old = this[String(name)]; delete this[String(name)]; return old || ""; }
  getPropertyValue(name) { return this[String(name)] === undefined ? "" : String(this[String(name)]); }
}

class FakeElement {
  constructor(tag, document) {
    this.tagName = String(tag || "").toUpperCase();
    this.ownerDocument = document || null;
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this.dataset = {};
    this.style = new FakeStyle();
    this.listeners = {};
    this.className = "";
    this.id = "";
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.type = "";
    this.value = "";
    this.min = "";
    this.max = "";
    this.step = "";
    this.title = "";
    this.textContentValue = "";
    this.innerHTMLValue = "";
    this.clientWidth = 440;
    this.clientHeight = 248;
    this.naturalWidth = 0;
    this.naturalHeight = 0;
  }
  get textContent() {
    if (!this.children.length) return this.textContentValue;
    return this.textContentValue + this.children.map(child => child.textContent || "").join("");
  }
  set textContent(value) {
    this.textContentValue = String(value === undefined || value === null ? "" : value);
    this.children = [];
  }
  get innerHTML() { return this.innerHTMLValue; }
  set innerHTML(value) {
    this.innerHTMLValue = String(value === undefined || value === null ? "" : value);
    this.children = [];
  }
  get firstChild() { return this.children[0] || null; }
  get lastChild() { return this.children[this.children.length - 1] || null; }
  setAttribute(name, value) {
    this.attributes[String(name)] = String(value);
    if (name === "id") this.id = String(value);
    if (name === "class") this.className = String(value);
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, String(name))
      ? this.attributes[String(name)] : null;
  }
  hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, String(name)); }
  removeAttribute(name) { delete this.attributes[String(name)]; }
  addEventListener(type, handler) {
    if (typeof handler !== "function") return;
    (this.listeners[type] ||= []).push(handler);
  }
  removeEventListener(type, handler) {
    if (this.listeners[type]) this.listeners[type] = this.listeners[type].filter(item => item !== handler);
  }
  dispatch(type, values = {}) {
    const event = {
      type, target: this, currentTarget: this, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      ...values
    };
    for (const handler of [...(this.listeners[type] || [])]) handler.call(this, event);
    return event;
  }
  click() { if (!this.disabled) this.dispatch("click"); }
  focus() {}
  append(...nodes) {
    for (const node of nodes) {
      if (!node || typeof node !== "object") continue;
      if (node.parentNode) node.parentNode.removeChild(node);
      node.parentNode = this;
      this.children.push(node);
    }
  }
  appendChild(node) { this.append(node); return node; }
  prepend(...nodes) {
    for (const node of [...nodes].reverse()) {
      if (!node) continue;
      if (node.parentNode) node.parentNode.removeChild(node);
      node.parentNode = this;
      this.children.unshift(node);
    }
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this.append(...nodes);
  }
  removeChild(node) {
    const index = this.children.indexOf(node);
    if (index >= 0) this.children.splice(index, 1);
    if (node) node.parentNode = null;
    return node;
  }
  insertBefore(node, reference) {
    if (!reference || !this.children.includes(reference)) return this.appendChild(node);
    if (node.parentNode) node.parentNode.removeChild(node);
    const index = this.children.indexOf(reference);
    node.parentNode = this;
    this.children.splice(index, 0, node);
    return node;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  contains(node) {
    if (node === this) return true;
    return this.children.some(child => child.contains?.(node));
  }
  matches(selector) {
    const value = String(selector || "").trim();
    if (!value) return false;
    if (value.startsWith("#")) return this.id === value.slice(1);
    if (value.startsWith(".")) return String(this.className || "").split(/\s+/).includes(value.slice(1));
    if (/^[a-z0-9-]+$/i.test(value)) return this.tagName === value.toUpperCase();
    return false;
  }
  querySelectorAll(selector) {
    const found = [];
    const walk = node => {
      for (const child of node.children || []) {
        if (child.matches?.(selector)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  closest(selector) {
    let node = this;
    while (node) {
      if (node.matches?.(selector)) return node;
      node = node.parentNode;
    }
    return null;
  }
  getBoundingClientRect() {
    return {
      left: 20, top: 30, right: 20 + this.clientWidth, bottom: 30 + this.clientHeight,
      width: this.clientWidth, height: this.clientHeight, x: 20, y: 30, toJSON() { return plain(this); }
    };
  }
}

function walk(node, visit) {
  if (!node || typeof node !== "object") return;
  visit(node);
  for (const child of node.children || []) walk(child, visit);
}

function findElements(start, predicate) {
  const found = [];
  walk(start, node => { if (predicate(node)) found.push(node); });
  return found;
}

function createClock() {
  let now = 1000;
  let nextId = 0;
  const timers = new Map();
  const rafs = new Map();
  const intervals = new Map();
  function setTimeoutFn(fn, delay) {
    const id = ++nextId;
    timers.set(id, { fn, at: now + Math.max(0, Number(delay) || 0) });
    return id;
  }
  function clearTimeoutFn(id) { timers.delete(id); }
  function setIntervalFn(fn, delay) {
    const id = ++nextId;
    const ms = Math.max(1, Number(delay) || 1);
    intervals.set(id, { fn, ms, at: now + ms });
    return id;
  }
  function clearIntervalFn(id) { intervals.delete(id); }
  function requestAnimationFrameFn(fn) {
    const id = ++nextId;
    rafs.set(id, fn);
    return id;
  }
  function cancelAnimationFrameFn(id) { rafs.delete(id); }
  function advance(ms) {
    const target = now + ms;
    let guard = 0;
    while (guard < 5000) {
      guard += 1;
      const dueTimers = [...timers.entries()].filter(([, item]) => item.at <= target)
        .sort((a, b) => a[1].at - b[1].at)[0];
      const dueIntervals = [...intervals.entries()].filter(([, item]) => item.at <= target)
        .sort((a, b) => a[1].at - b[1].at)[0];
      const timerDue = dueTimers && (!dueIntervals || dueTimers[1].at <= dueIntervals[1].at);
      const intervalDue = dueIntervals && (!dueTimers || dueIntervals[1].at < dueTimers[1].at);
      if (!timerDue && !intervalDue) break;
      if (timerDue) {
        const [id, item] = dueTimers;
        timers.delete(id);
        now = item.at;
        item.fn();
      } else {
        const [id, item] = dueIntervals;
        now = item.at;
        item.at += item.ms;
        item.fn();
      }
    }
    now = target;
  }
  function runRaf(timestamp = now) {
    const entries = [...rafs.entries()];
    rafs.clear();
    for (const [, fn] of entries) fn(timestamp);
  }
  return {
    now: () => now,
    timers, intervals, rafs,
    setTimeout: setTimeoutFn, clearTimeout: clearTimeoutFn,
    setInterval: setIntervalFn, clearInterval: clearIntervalFn,
    requestAnimationFrame: requestAnimationFrameFn,
    cancelAnimationFrame: cancelAnimationFrameFn,
    advance, runRaf,
    pending: () => timers.size + intervals.size + rafs.size
  };
}

function createEnvironment() {
  const document = {
    hidden: false,
    visibilityState: "visible",
    listeners: {},
    activeElement: null,
    createElement(tag) { return new FakeElement(tag, document); },
    createElementNS(ns, tag) { return new FakeElement(tag, document); },
    getElementById(id) {
      let found = null;
      walk(document.documentElement, node => { if (!found && node.id === id) found = node; });
      return found;
    },
    querySelector(selector) {
      return document.documentElement.querySelector(selector);
    },
    querySelectorAll(selector) {
      return document.documentElement.querySelectorAll(selector);
    },
    addEventListener(type, handler) { (document.listeners[type] ||= []).push(handler); },
    removeEventListener(type, handler) {
      if (document.listeners[type]) document.listeners[type] = document.listeners[type].filter(item => item !== handler);
    },
    dispatch(type, values = {}) {
      const event = { type, target: document, currentTarget: document, preventDefault() {}, ...values };
      for (const handler of [...(document.listeners[type] || [])]) handler(event);
    }
  };
  document.documentElement = new FakeElement("html", document);
  document.head = new FakeElement("head", document);
  document.body = new FakeElement("body", document);
  document.documentElement.append(document.head, document.body);
  const canvas = new FakeElement("canvas", document);
  canvas.id = "MainCanvas";
  canvas.style.filter = "contrast(1.1)";
  document.body.append(canvas);

  const clock = createClock();
  const listeners = {};
  const mediaListeners = {};
  const matchMediaResult = {
    matches: false,
    addEventListener(type, handler) { (mediaListeners[type] ||= []).push(handler); },
    removeEventListener(type, handler) {
      if (mediaListeners[type]) mediaListeners[type] = mediaListeners[type].filter(item => item !== handler);
    },
    addListener() {}, removeListener() {}
  };
  const logger = { info() {}, warn() {}, error() {}, log() {} };
  const window = {
    document, console: logger,
    Player: { MemberNumber: 1, ExtensionSettings: {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    ServerPlayerExtensionSettingsSync() {},
    innerWidth: 1280, innerHeight: 800,
    devicePixelRatio: 1,
    performance: { now: () => clock.now() },
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    setInterval: clock.setInterval, clearInterval: clock.clearInterval,
    requestAnimationFrame: clock.requestAnimationFrame,
    cancelAnimationFrame: clock.cancelAnimationFrame,
    addEventListener(type, handler) { (listeners[type] ||= []).push(handler); },
    removeEventListener(type, handler) {
      if (listeners[type]) listeners[type] = listeners[type].filter(item => item !== handler);
    },
    dispatch(type, values = {}) {
      const event = { type, target: window, currentTarget: window, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...values };
      for (const handler of [...(listeners[type] || [])]) handler(event);
      return event;
    },
    matchMedia() { return matchMediaResult; },
    getComputedStyle() { return { transitionDuration: "0s" }; }
  };
  window.window = window;
  const context = vm.createContext({
    window, document, console: logger,
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    setInterval: clock.setInterval, clearInterval: clock.clearInterval,
    requestAnimationFrame: clock.requestAnimationFrame,
    cancelAnimationFrame: clock.cancelAnimationFrame,
    performance: window.performance,
    Date, Math
  });
  const env = { window, document, canvas, context, clock, listeners, logger };
  env.roots = prefix => findElements(document.documentElement, node =>
    typeof node.id === "string" && (node.id === prefix + "-root" ||
      (prefix === "pc-blindness" && node.id.startsWith(prefix))));
  return env;
}

function loadShared(env) {
  const sandbox = {
    window: env.window, console: env.logger,
    JSON, Math, Object, Array, String, Number, Map, Set, encodeURIComponent
  };
  const context = vm.createContext(sandbox);
  vm.runInContext(sharedSource, context, { filename: "Features/Visual-Effects-Shared.js" });
  env.window.PuppetClientVisualEffectsShared = env.window.PuppetClientVisualEffectsShared ||
    sandbox.window.PuppetClientVisualEffectsShared;
  env.shared = env.window.PuppetClientVisualEffectsShared;
  return env.shared;
}

function createSharedEnv() {
  const env = createEnvironment();
  loadShared(env);
  return env;
}

function loadExecutorEnv(moduleIds) {
  const env = createEnvironment();
  vm.runInContext(layersSource, env.context, { filename: "Core/Layers.js" });
  env.window.PuppetClientLayers = env.window.PuppetClientLayers;
  loadShared(env);
  const modules = new Map();
  env.window.PuppetClientPuppetFeatures = {
    registerModule(definition) { modules.set(definition.id, definition); return () => modules.delete(definition.id); },
    unregisterModule(id) { modules.delete(id); },
    getModules: () => [...modules.keys()]
  };
  env.window.PuppetClientPuppetFeatures = env.window.PuppetClientPuppetFeatures;
  env.modules = modules;
  const sources = {
    distortion: distortionExecutorSource,
    "tunnel-vision": tunnelExecutorSource,
    blindness: blindnessExecutorSource
  };
  for (const id of moduleIds) {
    vm.runInContext(sources[id], env.context, { filename: "Features/Executors/" + id + ".js" });
  }
  const commands = new Map();
  const puppet = {
    id: "1",
    registerCommand(name, handler, metadata = {}) {
      commands.set(name, { handler, metadata, active: true });
      return () => commands.delete(name);
    },
    setControlApplied() {}
  };
  env.commands = commands;
  env.cleanups = new Map();
  env.install = id => {
    const definition = modules.get(id);
    assert.ok(definition, "executor module not registered: " + id);
    const cleanup = definition.register(puppet);
    assert.equal(typeof cleanup, "function", "executor must return cleanup: " + id);
    env.cleanups.set(id, cleanup);
    return cleanup;
  };
  env.uninstall = id => {
    const cleanup = env.cleanups.get(id);
    if (cleanup) cleanup();
    env.cleanups.delete(id);
  };
  env.call = (name, payload) => {
    const entry = commands.get(name);
    assert.ok(entry, "missing command " + name);
    return entry.handler(payload, { isRestore: false });
  };
  env.cleanupAll = () => {
    for (const id of [...env.cleanups.keys()]) env.uninstall(id);
  };
  return env;
}

function distortionWith(overrides = {}) {
  const base = createSharedEnv().shared.distortionDefaults();
  return {
    ...base,
    ...overrides,
    effects: { ...base.effects, ...(overrides.effects || {}) }
  };
}

function tunnelWith(overrides = {}) {
  const base = createSharedEnv().shared.tunnelVisionDefaults();
  return { ...base, ...overrides };
}

// ---------------------------------------------------------------------------
// Shared model and plans
// ---------------------------------------------------------------------------

test("visual effects shared model validates defaults, presets and strict payloads", () => {
  const { shared: S } = createSharedEnv();
  assert.ok(S);
  assert.equal(Object.isFrozen(S), true);
  assert.deepEqual([...S.DISTORTION_EFFECT_KEYS], ["chromatic", "warp", "static", "glitch", "haze", "color", "vignette"]);
  assert.deepEqual([...S.DISTORTION_PRESET_NAMES], ["subtle", "unsettling", "glitched", "hazy", "disorienting", "extreme", "custom"]);
  assert.deepEqual([...S.TUNNEL_VISION_MODES], ["fixed", "cursor", "offset", "dynamic"]);
  assert.deepEqual([...S.TUNNEL_VISION_SHAPES], ["circle", "ellipse"]);

  const defaults = S.distortionDefaults();
  assert.equal(defaults.enabled, false);
  assert.equal(defaults.preset, "subtle");
  assert.equal(defaults.effects.chromatic.enabled, true);
  assert.equal(defaults.effects.haze.enabled, true);
  assert.equal(defaults.effects.warp.enabled, false);
  assert.equal(S.normaliseDistortion(defaults).preset, "subtle");
  assert.equal(S.matchDistortionPreset({ ...defaults, enabled: true }), "subtle");
  assert.equal(S.DISTORTION_PRESETS.custom.config, null);
  for (const name of ["subtle", "unsettling", "glitched", "hazy", "disorienting", "extreme"]) {
    const preset = S.DISTORTION_PRESETS[name];
    assert.ok(preset && preset.label, "named preset is present: " + name);
    const config = S.applyDistortionPreset(name);
    assert.equal(config.enabled, false);
    assert.equal(config.preset, name);
    assert.equal(S.matchDistortionPreset(config), name, "preset round-trips: " + name);
    assert.notEqual(S.normaliseDistortion({ ...config, enabled: true }), null);
  }
  const extreme = S.applyDistortionPreset("extreme");
  for (const key of S.DISTORTION_EFFECT_KEYS) {
    assert.equal(extreme.effects[key].enabled, true, "Extreme enables " + key);
  }
  const manual = S.sanitiseDistortion({ ...defaults, intensity: 73, effects: { ...defaults.effects, vignette: { ...defaults.effects.vignette, enabled: true } } });
  assert.equal(S.matchDistortionPreset(manual), "custom");

  // Lenient sanitising repairs bad stored data and clamps ranges.
  const repaired = S.sanitiseDistortion({
    enabled: "yes",
    preset: "unknown",
    intensity: 999,
    speed: -50,
    effects: {
      chromatic: { enabled: true, separation: 900, intensity: -3, pulse: 1 },
      warp: { enabled: true, intensity: 45, scale: "bad", speed: 999, direction: "sideways", animated: true },
      glitch: { enabled: true, frequency: 10, duration: 10, intensity: 55, randomization: 20, burstProbability: 101 },
      haze: { enabled: true, blur: 45, opacity: 22, tint: "#FF4FA3", tintEnabled: true, edge: "wrong" },
      vignette: { enabled: true, darkness: -5, radius: 100, feather: 200, shape: "triangle" }
    }
  });
  assert.equal(repaired.enabled, false);
  assert.equal(repaired.preset, "subtle");
  assert.equal(repaired.intensity, 100);
  assert.equal(repaired.speed, 25);
  assert.equal(repaired.effects.chromatic.enabled, true);
  assert.equal(repaired.effects.chromatic.separation, 100);
  assert.equal(repaired.effects.chromatic.intensity, 0);
  assert.equal(repaired.effects.chromatic.pulse, false);
  assert.equal(repaired.effects.warp.scale, 45);
  assert.equal(repaired.effects.warp.direction, "both");
  assert.equal(repaired.effects.glitch.duration, 100);
  assert.equal(repaired.effects.glitch.burstProbability, 100);
  assert.equal(repaired.effects.haze.tint, "#ff4fa3");
  assert.equal(repaired.effects.haze.edge, "soft");
  assert.equal(repaired.effects.vignette.darkness, 0);
  assert.equal(repaired.effects.vignette.radius, 90);
  assert.equal(repaired.effects.vignette.feather, 100);
  assert.equal(repaired.effects.vignette.shape, "ellipse");

  // Strict normalising rejects malformed outbound payloads.
  assert.equal(S.normaliseDistortion(null), null);
  assert.equal(S.normaliseDistortion([]), null);
  assert.equal(S.normaliseDistortion("bad"), null);
  assert.equal(S.normaliseDistortion({ ...defaults, enabled: "true" }), null);
  assert.equal(S.normaliseDistortion({ ...defaults, intensity: 101 }), null);
  assert.equal(S.normaliseDistortion({ ...defaults, speed: 24 }), null);
  assert.equal(S.normaliseDistortion({ ...defaults, preset: "custom-ish" }), null);
  assert.equal(S.normaliseDistortion({ ...defaults, effects: { ...defaults.effects, chromatic: { ...defaults.effects.chromatic, separation: 101 } } }), null);
  assert.equal(S.normaliseDistortion({ ...defaults, effects: { ...defaults.effects, glitch: { ...defaults.effects.glitch, duration: 99 } } }), null);
  assert.equal(S.normaliseDistortion({ ...defaults, effects: { ...defaults.effects, haze: { ...defaults.effects.haze, tint: "pink" } } }), null);
  assert.equal(S.normaliseDistortion({ ...defaults, effects: { ...defaults.effects, warp: { ...defaults.effects.warp, direction: "up" } } }), null);

  const tunnelDefaults = S.tunnelVisionDefaults();
  assert.equal(tunnelDefaults.enabled, false);
  assert.equal(tunnelDefaults.mode, "fixed");
  assert.equal(S.normaliseTunnelVision(tunnelDefaults).mode, "fixed");
  const clamped = S.sanitiseTunnelVision({
    enabled: true, mode: "cursor", shape: "circle", radius: 999, darkness: -9,
    softness: 500, offsetX: -999, offsetY: 999, sensitivity: 0, smoothing: 900,
    lag: -5, minRadius: 80, maxRadius: 20, changeSpeed: 0, randomness: 101,
    breathing: true, breathingDepth: 999, transitionMs: 5000
  });
  assert.equal(clamped.enabled, true);
  assert.equal(clamped.radius, 85);
  assert.equal(clamped.darkness, 0);
  assert.equal(clamped.softness, 100);
  assert.equal(clamped.offsetX, -50);
  assert.equal(clamped.offsetY, 50);
  assert.equal(clamped.sensitivity, 25);
  assert.equal(clamped.smoothing, 100);
  assert.equal(clamped.lag, 0);
  assert.equal(clamped.minRadius, 20);
  assert.equal(clamped.maxRadius, 80);
  assert.equal(clamped.changeSpeed, 5);
  assert.equal(clamped.randomness, 100);
  assert.equal(clamped.breathingDepth, 40);
  assert.equal(clamped.transitionMs, 1000);
  assert.equal(S.normaliseTunnelVision({ ...tunnelDefaults, minRadius: 50, maxRadius: 30 }), null);
  assert.equal(S.normaliseTunnelVision({ ...tunnelDefaults, mode: "follow" }), null);
  assert.equal(S.normaliseTunnelVision({ ...tunnelDefaults, shape: "square" }), null);
  assert.equal(S.normaliseTunnelVision({ ...tunnelDefaults, darkness: 101 }), null);
  const missingRadius = { ...tunnelDefaults };
  delete missingRadius.radius;
  assert.equal(S.normaliseTunnelVision(missingRadius), null);
});

test("distortion plan renders all seven effects, combinations and reduced-motion rules", () => {
  const { shared: S } = createSharedEnv();
  const width = 1280, height = 800;
  const off = S.distortionPlan(S.distortionDefaults(), width, height, 0, { idPrefix: "pc-test", reducedMotion: false });
  assert.equal(off.active, false);
  assert.equal(off.hasVisibleEffect, false);
  assert.equal(off.canvas.active, false);
  assert.equal(off.canvas.styleValue, "none");
  for (const key of ["haze", "color", "colorTint", "noise", "vignette"]) {
    assert.equal(off.layers[key].visible, false, key + " is hidden when disabled");
    assert.equal(off.layers[key].style.display, "none");
    assert.equal(off.layers[key].style.pointerEvents, "none");
  }
  assert.equal(off.glitch.visible, false);
  assert.equal(off.glitch.active, false);
  assert.equal(off.glitch.bands.length, 0);

  const enabled = { ...S.distortionDefaults(), enabled: true };
  const base = S.distortionPlan(enabled, width, height, 0, { idPrefix: "pc-test", reducedMotion: false });
  assert.equal(base.active, true);
  assert.equal(base.canvas.active, true);
  assert.match(base.canvas.id, /^[A-Za-z0-9_-]+$/);
  assert.equal(base.canvas.styleValue, "url(#" + base.canvas.id + ")");
  assert.match(base.canvas.svg, /<svg[\s>]/);
  assert.match(base.canvas.svg, /feColorMatrix/);
  assert.match(base.canvas.svg, /feOffset/);
  assert.doesNotMatch(base.canvas.svg, /feDisplacementMap/);
  assert.equal(base.layers.haze.visible, true);
  assert.match(base.layers.haze.style.backdropFilter, /blur\(/);
  assert.equal(typeof base.layers.haze.style["-webkit-backdrop-filter"], "string");
  assert.equal(base.layers.haze.style.display, "block");
  assert.equal(base.layers.haze.style.position, "absolute");
  assert.equal(base.layers.haze.style.pointerEvents, "none");

  const only = effect => {
    const config = S.distortionDefaults();
    config.enabled = true;
    config.intensity = 100;
    for (const key of S.DISTORTION_EFFECT_KEYS) config.effects[key].enabled = key === effect;
    return config;
  };

  const chromatic = S.distortionPlan(only("chromatic"), width, height, 0, { idPrefix: "pc-fx", reducedMotion: false });
  assert.equal(chromatic.canvas.active, true);
  assert.match(chromatic.canvas.svg, /feColorMatrix/);
  assert.equal(chromatic.layers.haze.visible, false);

  const warpConfig = only("warp");
  warpConfig.effects.warp.animated = true;
  const warpA = S.distortionPlan(warpConfig, width, height, 0, { idPrefix: "pc-fx", reducedMotion: false });
  const warpB = S.distortionPlan({ ...warpConfig, effects: { ...warpConfig.effects, warp: { ...warpConfig.effects.warp, direction: "horizontal" } } }, width, height, 0, { idPrefix: "pc-fx", reducedMotion: false });
  assert.equal(warpA.canvas.active, true);
  assert.match(warpA.canvas.svg, /feTurbulence/);
  assert.match(warpA.canvas.svg, /feDisplacementMap/);
  assert.equal(warpA.animated, true);
  assert.notEqual(warpA.canvas.svg, warpB.canvas.svg, "warp direction changes the filter");
  const warpStill = S.distortionPlan(warpConfig, width, height, 0, { idPrefix: "pc-fx", reducedMotion: true });
  assert.equal(warpStill.animated, false);

  const pulseConfig = only("chromatic");
  pulseConfig.effects.chromatic.pulse = true;
  const pulse0 = S.distortionPlan(pulseConfig, width, height, 0, { idPrefix: "pc-fx", reducedMotion: false });
  const pulse1 = S.distortionPlan(pulseConfig, width, height, 900, { idPrefix: "pc-fx", reducedMotion: false });
  assert.equal(pulse0.animated, true);
  assert.notEqual(pulse0.canvas.svg, pulse1.canvas.svg, "chromatic pulse changes separation over time");
  const pulseReduced0 = S.distortionPlan(pulseConfig, width, height, 0, { idPrefix: "pc-fx", reducedMotion: true });
  const pulseReduced1 = S.distortionPlan(pulseConfig, width, height, 900, { idPrefix: "pc-fx", reducedMotion: true });
  assert.equal(pulseReduced0.animated, false);
  assert.equal(pulseReduced0.canvas.svg, pulseReduced1.canvas.svg);

  const staticConfig = only("static");
  const staticPlan = S.distortionPlan(staticConfig, width, height, 1234, { idPrefix: "pc-fx", reducedMotion: false });
  assert.equal(staticPlan.layers.noise.visible, true);
  assert.match(staticPlan.layers.noise.style.backgroundImage, /^url\("data:image\/svg\+xml,/);
  assert.equal(typeof staticPlan.layers.noise.style.opacity, "string");
  assert.equal(staticPlan.animated, true);
  const staticReduced = S.distortionPlan(staticConfig, width, height, 1234, { idPrefix: "pc-fx", reducedMotion: true });
  assert.equal(staticReduced.layers.noise.visible, true, "static effect still shows once");
  assert.equal(staticReduced.animated, false);
  const staticBursts = only("static");
  staticBursts.effects.static.bursts = true;
  staticBursts.effects.static.frequency = 100;
  const staticBurstReduced = S.distortionPlan(staticBursts, width, height, 1234, { idPrefix: "pc-fx", reducedMotion: true });
  assert.equal(staticBurstReduced.animated, false);

  const glitchConfig = only("glitch");
  Object.assign(glitchConfig.effects.glitch, { frequency: 100, duration: 1000, intensity: 100, randomization: 0, burstProbability: 100 });
  let activeGlitch = null;
  for (let time = 0; time <= 8000 && !activeGlitch; time += 100) {
    const plan = S.distortionPlan(glitchConfig, width, height, time, { idPrefix: "pc-fx", reducedMotion: false });
    if (plan.glitch.active) activeGlitch = plan;
  }
  assert.ok(activeGlitch, "glitch must burst within its schedule");
  assert.ok(activeGlitch.glitch.visible);
  assert.ok(activeGlitch.glitch.bands.length >= 1 && activeGlitch.glitch.bands.length <= 5);
  for (const band of activeGlitch.glitch.bands) {
    assert.equal(band.style.position, "absolute");
    assert.equal(band.style.pointerEvents, "none");
    assert.equal(typeof band.style.transform, "string");
    assert.equal(typeof band.style.height, "string");
    assert.equal(typeof band.style.top, "string");
    assert.equal(typeof band.style.backgroundColor, "string");
  }
  assert.equal(activeGlitch.animated, true);
  const glitchReduced = S.distortionPlan(glitchConfig, width, height, activeGlitch ? 1000 : 0, { idPrefix: "pc-fx", reducedMotion: true });
  assert.equal(glitchReduced.glitch.active, false);
  assert.equal(glitchReduced.glitch.visible, false);
  assert.equal(glitchReduced.animated, false);

  const hazeConfig = only("haze");
  hazeConfig.effects.haze.tintEnabled = true;
  hazeConfig.effects.haze.edge = "vignette";
  const hazePlan = S.distortionPlan(hazeConfig, width, height, 0, { idPrefix: "pc-fx", reducedMotion: false });
  assert.equal(hazePlan.layers.haze.visible, true);
  assert.match(hazePlan.layers.haze.style.backgroundColor, /^rgba\(/);
  assert.equal(hazePlan.layers.haze.style.maskImage !== "none", true);
  assert.equal(typeof hazePlan.layers.haze.style["-webkit-mask-image"], "string");
  const hazeFull = only("haze");
  hazeFull.effects.haze.edge = "full";
  assert.equal(S.distortionPlan(hazeFull, width, height, 0, { idPrefix: "pc-fx", reducedMotion: false }).layers.haze.style.maskImage, "none");

  const colorConfig = only("color");
  Object.assign(colorConfig.effects.color, { hue: 90, saturation: 140, contrast: 115, brightness: 90, tintEnabled: true, tintOpacity: 60 });
  const colorPlan = S.distortionPlan(colorConfig, width, height, 0, { idPrefix: "pc-fx", reducedMotion: false });
  assert.equal(colorPlan.layers.color.visible, true);
  assert.match(colorPlan.layers.color.style.backdropFilter, /hue-rotate\(/);
  assert.match(colorPlan.layers.color.style.backdropFilter, /saturate\(/);
  assert.match(colorPlan.layers.color.style.backdropFilter, /contrast\(/);
  assert.match(colorPlan.layers.color.style.backdropFilter, /brightness\(/);
  assert.equal(colorPlan.layers.colorTint.visible, true);
  assert.equal(typeof colorPlan.layers.colorTint.style.mixBlendMode, "string");
  assert.match(colorPlan.layers.colorTint.style.backgroundColor, /^rgba\(/);

  const vignetteConfig = only("vignette");
  vignetteConfig.effects.vignette.shape = "circle";
  const vignettePlan = S.distortionPlan(vignetteConfig, width, height, 0, { idPrefix: "pc-fx", reducedMotion: false });
  assert.equal(vignettePlan.layers.vignette.visible, true);
  assert.match(vignettePlan.layers.vignette.style.backgroundImage, /radial-gradient\(/);
  assert.match(vignettePlan.layers.vignette.style.backgroundImage, /rgba\(0, ?0, ?0/);

  const all = S.applyDistortionPreset("extreme");
  all.enabled = true;
  const allPlan = S.distortionPlan(all, width, height, 0, { idPrefix: "pc-fx", reducedMotion: false });
  assert.equal(allPlan.canvas.active, true);
  assert.match(allPlan.canvas.svg, /feTurbulence/);
  assert.match(allPlan.canvas.svg, /feColorMatrix/);
  assert.equal(allPlan.layers.haze.visible, true);
  assert.equal(allPlan.layers.color.visible, true);
  assert.equal(allPlan.layers.noise.visible, true);
  assert.equal(allPlan.layers.vignette.visible, true);
  assert.equal(allPlan.hasVisibleEffect, true);

  const zero = S.distortionDefaults();
  zero.enabled = true;
  zero.intensity = 0;
  const zeroPlan = S.distortionPlan(zero, width, height, 0, { idPrefix: "pc-fx", reducedMotion: false });
  assert.equal(zeroPlan.hasVisibleEffect, false);
  assert.equal(zeroPlan.active, false);

  const safeId = S.distortionPlan(only("chromatic"), width, height, 0, { idPrefix: "bad id)<script>", reducedMotion: false });
  assert.match(safeId.canvas.id, /^[A-Za-z0-9_-]+$/);
  assert.equal(safeId.canvas.styleValue.includes("<"), false);
});

test("Tunnel Vision plan covers every mode, shape, radius, darkness, softness and reduced motion", () => {
  const { shared: S } = createSharedEnv();
  const width = 1280, height = 800;
  const defaults = S.tunnelVisionDefaults();
  const off = S.tunnelVisionPlan(defaults, width, height, 0, null, { reducedMotion: false });
  assert.equal(off.active, false);
  assert.equal(off.style.display, "none");
  assert.equal(off.style.pointerEvents, "none");
  assert.equal(off.style.backgroundImage, "none");

  const fixed = { ...defaults, enabled: true };
  const plan = S.tunnelVisionPlan(fixed, width, height, 0, null, { reducedMotion: false });
  assert.equal(plan.active, true);
  assert.equal(plan.animated, false);
  assert.equal(plan.style.display, "block");
  assert.equal(plan.style.position, "absolute");
  assert.equal(plan.style.inset, "0");
  assert.equal(plan.style.width, "100%");
  assert.equal(plan.style.height, "100%");
  assert.equal(plan.style.pointerEvents, "none");
  assert.match(plan.style.backgroundImage, /radial-gradient\(/);
  assert.match(plan.style.backgroundImage, /100(?:\.0+)?%/);
  assert.ok(Math.abs(plan.focus.x - width / 2) < 0.01);
  assert.ok(Math.abs(plan.focus.y - height / 2) < 0.01);
  assert.equal(plan.outerStop, 100);
  const circle = S.tunnelVisionPlan({ ...fixed, shape: "circle" }, width, height, 0, null, { reducedMotion: false });
  assert.notEqual(circle.style.backgroundImage, plan.style.backgroundImage);
  assert.notEqual(circle.radiusPx, undefined);
  assert.ok(S.tunnelVisionPlan({ ...fixed, radius: 70 }, width, height, 0, null, {}).radiusPx >
    S.tunnelVisionPlan({ ...fixed, radius: 20 }, width, height, 0, null, {}).radiusPx);
  const dark = S.tunnelVisionPlan({ ...fixed, darkness: 95 }, width, height, 0, null, {}).style.backgroundImage;
  const light = S.tunnelVisionPlan({ ...fixed, darkness: 20 }, width, height, 0, null, {}).style.backgroundImage;
  assert.notEqual(dark, light);
  const soft = S.tunnelVisionPlan({ ...fixed, softness: 90 }, width, height, 0, null, {});
  const hard = S.tunnelVisionPlan({ ...fixed, softness: 0 }, width, height, 0, null, {});
  assert.ok(soft.innerStop < hard.innerStop, "softness widens the feather zone");
  assert.notEqual(soft.style.backgroundImage, hard.style.backgroundImage);

  const offset = S.tunnelVisionPlan({ ...fixed, mode: "offset", offsetX: 20, offsetY: -25 }, width, height, 0, null, {});
  assert.ok(Math.abs(offset.focus.x - width * 0.7) < 0.5);
  assert.ok(Math.abs(offset.focus.y - height * 0.25) < 0.5);
  const offsetFocus = S.tunnelVisionFixedFocus({ ...fixed, mode: "offset", offsetX: 20, offsetY: -25 }, width, height);
  assert.deepEqual(plain(offsetFocus), plain({ x: offset.focus.x, y: offset.focus.y }));

  const cursor = { ...fixed, mode: "cursor", sensitivity: 100, smoothing: 0 };
  const cursorTarget = S.tunnelVisionCursorTarget(cursor, width, height, 300, 200);
  assert.deepEqual(plain(cursorTarget), plain({ x: 300, y: 200 }));
  const doubled = S.tunnelVisionCursorTarget({ ...cursor, sensitivity: 200 }, width, height, 300, 200);
  assert.deepEqual(plain(doubled), plain({ x: Math.max(0, width / 2 + (300 - width / 2) * 2), y: Math.max(0, height / 2 + (200 - height / 2) * 2) }));
  const clamped = S.tunnelVisionCursorTarget(cursor, width, height, -500, 99999);
  assert.equal(clamped.x, 0);
  assert.equal(clamped.y, height);
  const cursorPlan = S.tunnelVisionPlan(cursor, width, height, 0, { x: 300, y: 200 }, {});
  assert.equal(cursorPlan.focus.x, 300);
  assert.equal(cursorPlan.focus.y, 200);
  assert.equal(S.tunnelVisionSmoothingAlpha(0, 16), 1);
  const slow = S.tunnelVisionSmoothingAlpha(90, 16);
  const fast = S.tunnelVisionSmoothingAlpha(10, 16);
  assert.ok(slow >= 0 && slow < fast && fast <= 1, "higher smoothing follows more slowly");
  assert.ok(S.tunnelVisionSmoothingAlpha(50, 32) > S.tunnelVisionSmoothingAlpha(50, 8), "longer frames move further toward the target");

  const dynamic = { ...fixed, mode: "dynamic", minRadius: 10, maxRadius: 60, changeSpeed: 90, randomness: 40, breathing: false };
  const dynamicA = S.tunnelVisionPlan(dynamic, width, height, 0, null, { reducedMotion: false });
  const dynamicB = S.tunnelVisionPlan(dynamic, width, height, 1500, null, { reducedMotion: false });
  assert.equal(dynamicA.animated, true);
  assert.notEqual(dynamicA.radiusPx, dynamicB.radiusPx);
  const minPx = Math.min(width, height) * 10 / 100;
  const maxPx = Math.min(width, height) * 60 / 100;
  for (let time = 0; time <= 4000; time += 250) {
    const value = S.tunnelVisionPlan(dynamic, width, height, time, null, {}).radiusPx;
    assert.ok(value >= minPx * 0.95 && value <= maxPx * 1.05, "dynamic radius stays in range");
  }
  const stableA = S.tunnelVisionPlan(dynamic, width, height, 0, null, { reducedMotion: true });
  const stableB = S.tunnelVisionPlan(dynamic, width, height, 3000, null, { reducedMotion: true });
  assert.equal(stableA.animated, false);
  assert.equal(stableA.radiusPx, stableB.radiusPx);
  assert.equal(stableA.style.backgroundImage, stableB.style.backgroundImage);

  const breathing = { ...fixed, breathing: true, breathingDepth: 35, radius: 30 };
  const breathA = S.tunnelVisionPlan(breathing, width, height, 0, null, { reducedMotion: false });
  const breathB = S.tunnelVisionPlan(breathing, width, height, 1100, null, { reducedMotion: false });
  assert.equal(breathA.animated, true);
  assert.notEqual(breathA.radiusPx, breathB.radiusPx);
  const breathReduced = S.tunnelVisionPlan(breathing, width, height, 1100, null, { reducedMotion: true });
  assert.equal(breathReduced.animated, false);
});

// ---------------------------------------------------------------------------
// Puppet executors
// ---------------------------------------------------------------------------

test("Distortion executor renders, updates, combines, restores canvas filter and cleans up", () => {
  const env = loadExecutorEnv(["distortion"]);
  env.install("distortion");
  const S = env.shared;
  assert.ok(env.commands.has("distortion.set"));
  assert.ok(env.commands.has("distortion.clear"));
  assert.ok(env.commands.has("distortion.get"));
  assert.equal(env.commands.get("distortion.set").metadata.controlId, "distortion");
  assert.equal(env.commands.get("distortion.set").metadata.action, "set");
  assert.equal(env.commands.get("distortion.clear").metadata.action, "clear");
  assert.equal(env.commands.get("distortion.get").metadata.action, "get");
  assert.ok(env.commands.get("distortion.set").metadata.defaultPayload);

  const initialFilter = env.canvas.style.filter;
  const base = S.distortionDefaults();
  const payload = plain({ ...base, enabled: true });
  const result = env.call("distortion.set", payload);
  assert.equal(result.enabled, true);
  assert.equal(result.preset, "subtle");
  const roots = env.roots("pc-distortion");
  assert.equal(roots.length, 1, "one Distortion root is mounted");
  const root = roots[0];
  assert.equal(root.style.pointerEvents, "none");
  assert.equal(String(root.style.zIndex), String(env.window.PuppetClientLayers.DISTORTION));
  assert.notEqual(env.canvas.style.filter, initialFilter, "chromatic aberration filters the game canvas");
  assert.match(env.canvas.style.filter, /^url\(#/);
  const layers = findElements(root, node => node.style && typeof node.style.display === "string");
  assert.ok(layers.some(node => typeof node.style.backdropFilter === "string" && node.style.backdropFilter.includes("blur(")), "haze backdrop layer is active");

  // Update without rebuilding: existing layer nodes are reused.
  const hazeNode = layers.find(node => node.style.backdropFilter && node.style.backdropFilter.includes("blur("));
  const warpConfig = plain({ ...base, enabled: true });
  warpConfig.effects.chromatic.enabled = false;
  warpConfig.effects.haze.enabled = false;
  warpConfig.effects.warp.enabled = true;
  warpConfig.effects.warp.animated = false;
  warpConfig.effects.glitch.enabled = true;
  warpConfig.effects.glitch.frequency = 100;
  warpConfig.effects.glitch.duration = 1000;
  warpConfig.effects.glitch.burstProbability = 100;
  warpConfig.effects.static.enabled = true;
  warpConfig.effects.vignette.enabled = true;
  warpConfig.effects.color.enabled = true;
  warpConfig.effects.color.tintEnabled = true;
  const updated = env.call("distortion.set", warpConfig);
  assert.equal(updated.enabled, true);
  assert.equal(env.roots("pc-distortion").length, 1, "updates reuse the same root");
  assert.ok(findElements(env.roots("pc-distortion")[0], node => node === hazeNode).length === 1, "existing nodes are reused");
  const host = findElements(env.root ?? env.roots("pc-distortion")[0], node => typeof node.innerHTML === "string" && node.innerHTML.includes("<filter"));
  assert.ok(host.some(node => node.innerHTML.includes("feDisplacementMap")), "warp adds a displacement filter");
  assert.notEqual(env.canvas.style.filter, initialFilter);
  assert.equal(env.call("distortion.get").enabled, true);

  // Invalid payloads fail closed and leave the current effect intact.
  assert.throws(() => env.call("distortion.set", { enabled: true, preset: "subtle", intensity: "loud" }), /Distortion|invalid|settings/i);
  assert.equal(env.roots("pc-distortion").length, 1);

  // Disabling removes the root and restores the previous canvas filter.
  const disabled = env.call("distortion.set", plain({ ...base, enabled: false }));
  assert.equal(disabled.enabled, false);
  assert.equal(env.roots("pc-distortion").length, 0);
  assert.equal(env.canvas.style.filter, initialFilter);

  // Re-enable and clear.
  env.call("distortion.set", payload);
  assert.equal(env.roots("pc-distortion").length, 1);
  const cleared = env.call("distortion.clear", {});
  assert.equal(cleared.enabled, false);
  assert.equal(env.roots("pc-distortion").length, 0);
  assert.equal(env.canvas.style.filter, initialFilter);
  env.cleanupAll();
  assert.equal(env.commands.size, 0, "cleanup unregisters every command");
  assert.equal(env.canvas.style.filter, initialFilter);
  assert.equal(env.clock.pending(), 0, "cleanup leaves no timers or animation frames");
});

test("Distortion executor restores the game canvas filter if the canvas is replaced and honors reduced motion", () => {
  const env = loadExecutorEnv(["distortion"]);
  env.install("distortion");
  const S = env.shared;
  const payload = plain({ ...S.distortionDefaults(), enabled: true });
  payload.effects.chromatic.pulse = true;
  env.call("distortion.set", payload);
  assert.match(env.canvas.style.filter, /^url\(#/);
  const oldFilter = env.canvas.style.filter;
  // Replace the canvas while the effect is active; resize reacquires it.
  env.canvas.remove();
  const nextCanvas = env.document.createElement("canvas");
  nextCanvas.id = "MainCanvas";
  nextCanvas.style.filter = "brightness(0.9)";
  env.document.body.append(nextCanvas);
  env.window.dispatch("resize", {});
  env.clock.advance(200);
  assert.match(nextCanvas.style.filter, /^url\(#/, "new canvas receives the filter");
  env.canvas.style.filter = "sepia(1)";
  env.call("distortion.clear", {});
  assert.equal(nextCanvas.style.filter, "brightness(0.9)", "only our filter value is restored");
  assert.equal(env.canvas.style.filter, "sepia(1)", "another filter is not overwritten");
  env.cleanupAll();
  assert.equal(env.clock.pending(), 0);
});

test("Distortion executor restores the canvas filter when the browser serializes the SVG filter URL", () => {
  const env = loadExecutorEnv(["distortion"]);
  env.install("distortion");
  const S = env.shared;
  let rawFilter = env.canvas.style.filter;
  Object.defineProperty(env.canvas.style, "filter", {
    configurable: true,
    get() { return rawFilter; },
    set(value) {
      const text = String(value);
      rawFilter = /^url\(#/.test(text)
        ? text.replace(/^url\(#([^)]+)\)$/, 'url("#$1")')
        : text;
    }
  });
  const payload = plain({ ...S.distortionDefaults(), enabled: true });
  env.call("distortion.set", payload);
  assert.equal(env.canvas.style.filter, 'url("#pc-distortion-puppet-canvas-filter")', "browser-style quoted filter is active");
  env.call("distortion.clear", {});
  assert.equal(env.canvas.style.filter, "contrast(1.1)", "the original game canvas filter returns after clear");
  env.cleanupAll();
  assert.equal(env.clock.pending(), 0);
});

test("Tunnel Vision executor handles every mode, direct pointer following, transitions and cleanup", () => {
  const env = loadExecutorEnv(["tunnel-vision"]);
  env.install("tunnel-vision");
  const S = env.shared;
  assert.ok(env.commands.has("tunnel-vision.set"));
  assert.ok(env.commands.has("tunnel-vision.clear"));
  assert.ok(env.commands.has("tunnel-vision.get"));
  assert.equal(env.commands.get("tunnel-vision.set").metadata.controlId, "tunnel-vision");
  assert.equal(env.commands.get("tunnel-vision.set").metadata.action, "set");
  assert.ok(env.commands.get("tunnel-vision.set").metadata.defaultPayload);

  const base = S.tunnelVisionDefaults();
  const disabled = env.call("tunnel-vision.set", plain({ ...base, enabled: false }));
  assert.equal(disabled.enabled, false);
  assert.equal(env.roots("pc-tunnel-vision").length, 0);

  const set = overrides => env.call("tunnel-vision.set", plain({ ...base, ...overrides }));
  const fixed = set({ enabled: true, transitionMs: 0 });
  assert.equal(fixed.enabled, true);
  let roots = env.roots("pc-tunnel-vision");
  assert.equal(roots.length, 1);
  const root = roots[0];
  assert.equal(root.style.pointerEvents, "none");
  assert.equal(String(root.style.zIndex), String(env.window.PuppetClientLayers.TUNNEL_VISION));
  const mask = findElements(root, node => typeof node.style.backgroundImage === "string" && node.style.backgroundImage.includes("radial-gradient("))[0];
  assert.ok(mask, "mask layer renders a radial gradient");
  assert.equal(mask.style.pointerEvents, "none");
  assert.equal(mask.style.position, "absolute");
  const fixedBackground = mask.style.backgroundImage;
  assert.equal((env.listeners.pointermove || []).length, 0, "fixed mode does not listen for pointer movement");

  set({ enabled: true, mode: "offset", offsetX: 25, offsetY: -20, transitionMs: 0 });
  assert.notEqual(findElements(env.roots("pc-tunnel-vision")[0], node => node.style.backgroundImage && node.style.backgroundImage.includes("radial-gradient("))[0].style.backgroundImage, fixedBackground);

  set({ enabled: true, mode: "dynamic", minRadius: 12, maxRadius: 55, changeSpeed: 80, transitionMs: 0 });
  const dynamicMask = () => findElements(env.roots("pc-tunnel-vision")[0], node => node.style.backgroundImage && node.style.backgroundImage.includes("radial-gradient("))[0];
  assert.ok(dynamicMask());
  assert.ok(env.clock.rafs.size > 0 || env.clock.pending() > 0, "dynamic mode schedules animation");
  env.clock.runRaf(env.clock.now());
  env.clock.runRaf(env.clock.now() + 120);

  // Cursor mode is the only mode that listens to pointer movement.
  const cursor = set({ enabled: true, mode: "cursor", sensitivity: 100, smoothing: 0, lag: 0, transitionMs: 0 });
  assert.equal(cursor.mode, "cursor");
  assert.ok((env.listeners.pointermove || []).length >= 1, "cursor mode adds a pointermove listener");
  const beforeMove = dynamicMask().style.backgroundImage;
  let prevented = false;
  env.window.dispatch("pointermove", { clientX: 200, clientY: 150, preventDefault() { prevented = true; } });
  env.clock.runRaf(env.clock.now() + 50);
  const afterMove = dynamicMask().style.backgroundImage;
  assert.notEqual(afterMove, beforeMove, "cursor movement changes the mask focus");
  assert.equal(prevented, false, "pointer handling never blocks game input");

  // Leaving cursor mode removes the pointer listener but keeps the effect.
  set({ enabled: true, mode: "fixed", transitionMs: 0 });
  assert.equal((env.listeners.pointermove || []).length, 0);

  // Invalid input is rejected.
  assert.throws(() => env.call("tunnel-vision.set", { ...base, enabled: true, minRadius: 70, maxRadius: 20 }), /Tunnel|invalid|settings|radius/i);

  // Transition timing: disabled fade leaves a finite timer, then removes the root.
  set({ enabled: true, mode: "fixed", transitionMs: 300 });
  assert.equal(env.roots("pc-tunnel-vision").length, 1);
  set({ enabled: false, transitionMs: 300 });
  env.clock.advance(350);
  assert.equal(env.roots("pc-tunnel-vision").length, 0);
  assert.equal(env.clock.pending(), 0, "fade timer is cleaned after completion");

  // Re-enabling during the exit fade must restore listeners detached by beginExit.
  set({ enabled: true, mode: "fixed", transitionMs: 300 });
  assert.equal((env.listeners.resize || []).length, 1, "active Tunnel Vision listens for resize");
  set({ enabled: false, transitionMs: 300 });
  assert.equal((env.listeners.resize || []).length, 0, "exit fade detaches resize listener");
  assert.equal((env.document.listeners.visibilitychange || []).length, 0, "exit fade detaches visibility listener");
  set({ enabled: true, mode: "fixed", transitionMs: 0 });
  assert.equal((env.listeners.resize || []).length, 1, "re-enable during fade restores resize listener");
  assert.equal((env.document.listeners.visibilitychange || []).length, 1, "re-enable during fade restores visibility listener");
  env.clock.advance(350);
  assert.equal(env.roots("pc-tunnel-vision").length, 1, "stale exit timer cannot remove a re-enabled root");
  assert.equal(env.clock.pending(), 0, "re-enable clears the stale exit timer");

  // Clear removes immediately, and cleanup removes every listener/timer.
  set({ enabled: true, mode: "fixed", transitionMs: 500 });
  env.call("tunnel-vision.clear", {});
  assert.equal(env.roots("pc-tunnel-vision").length, 0);
  assert.equal(env.clock.pending(), 0, "clear cancels the transition timer");
  set({ enabled: true, mode: "cursor", smoothing: 50, transitionMs: 0 });
  env.window.dispatch("pointermove", { clientX: 400, clientY: 300 });
  env.cleanupAll();
  assert.equal((env.listeners.pointermove || []).length, 0, "cleanup removes pointer listeners");
  assert.equal(env.clock.pending(), 0, "cleanup removes timers and animation frames");
  assert.equal(env.commands.size, 0);
});

test("Blindness, Distortion and Tunnel Vision operate simultaneously and clean up independently", () => {
  const env = loadExecutorEnv(["blindness", "distortion", "tunnel-vision"]);
  env.install("blindness");
  env.install("distortion");
  env.install("tunnel-vision");
  const S = env.shared;
  env.call("blindness.set", {
    blurEnabled: true, blackoutEnabled: true, blurCoverage: "room", blackoutCoverage: "chat", blurStrength: 60, blackoutOpacity: 70
  });
  env.call("distortion.set", plain({ ...S.distortionDefaults(), enabled: true }));
  env.call("tunnel-vision.set", plain({ ...S.tunnelVisionDefaults(), enabled: true, transitionMs: 0 }));
  const blindnessLayers = () => env.roots("pc-blindness");
  assert.equal(blindnessLayers().length >= 2, true, "Blindness layers are mounted");
  assert.equal(env.roots("pc-distortion").length, 1);
  assert.equal(env.roots("pc-tunnel-vision").length, 1);

  env.call("tunnel-vision.clear", {});
  assert.equal(env.roots("pc-tunnel-vision").length, 0);
  assert.equal(env.roots("pc-distortion").length, 1, "Distortion stays after Tunnel Vision clears");
  assert.equal(blindnessLayers().length >= 2, true, "Blindness stays after Tunnel Vision clears");

  env.call("distortion.clear", {});
  assert.equal(env.roots("pc-distortion").length, 0);
  assert.equal(blindnessLayers().length >= 2, true, "Blindness stays after Distortion clears");

  env.call("distortion.set", plain({ ...S.distortionDefaults(), enabled: true }));
  env.call("tunnel-vision.set", plain({ ...S.tunnelVisionDefaults(), enabled: true, transitionMs: 0 }));
  env.call("blindness.set", {
    blurEnabled: false, blackoutEnabled: false, blurCoverage: "room", blackoutCoverage: "room", blurStrength: 50, blackoutOpacity: 100
  });
  assert.equal(blindnessLayers().length, 0);
  assert.equal(env.roots("pc-distortion").length, 1);
  assert.equal(env.roots("pc-tunnel-vision").length, 1);

  // Uninstall one executor only; the other feature stays mounted.
  env.uninstall("distortion");
  assert.equal(env.roots("pc-distortion").length, 0);
  assert.equal(env.roots("pc-tunnel-vision").length, 1);
  assert.equal(env.canvas.style.filter, "contrast(1.1)");
  env.uninstall("tunnel-vision");
  assert.equal(env.roots("pc-tunnel-vision").length, 0);
  assert.equal(env.clock.pending(), 0);

  // Re-installing after cleanup does not duplicate layers or commands.
  env.install("distortion");
  assert.equal(env.roots("pc-distortion").length, 0);
  env.call("distortion.set", plain({ ...S.distortionDefaults(), enabled: true }));
  assert.equal(env.roots("pc-distortion").length, 1);
  env.cleanupAll();
});

test("real Puppet-Core persists, restores and rejects stale visual effect commands without duplicates", async () => {
  const env = createEnvironment();
  vm.runInContext(layersSource, env.context, { filename: "Core/Layers.js" });
  vm.runInContext(controlStateSource, env.context, { filename: "Core/Control-State.js" });
  vm.runInContext(storageSource, env.context, { filename: "Core/Storage.js" });
  vm.runInContext(puppetCoreSource, env.context, { filename: "Core/Puppet-Core.js" });
  vm.runInContext(puppetFeaturesSource, env.context, { filename: "Core/Puppet-Features.js" });
  loadShared(env);
  env.window.PuppetClientVisualEffectsShared = env.shared;
  for (const [file, source] of [
    ["Features/Executors/Blindness.js", blindnessExecutorSource],
    ["Features/Executors/Distortion.js", distortionExecutorSource],
    ["Features/Executors/Tunnel-Vision.js", tunnelExecutorSource]
  ]) {
    vm.runInContext(source, env.context, { filename: file });
  }
  const store = env.window.PuppetClientStorage.create("1");
  const relationship = store.getRelationshipRecord();
  relationship.parent = { memberNumber: "2", bondId: "bond:r1" };
  store.saveRelationshipRecord(relationship);
  env.window.PuppetClientAccountStore = store;

  function createPuppetAndTransport() {
    const puppet = env.window.PuppetClientPuppetCore.create({
      id: "1",
      authorizePuppeteer: id => String(id) === "2"
    });
    let receiver = null;
    const sent = [];
    const transport = {
      send(packet) { sent.push(plain(packet)); return true; },
      subscribe(handler) { receiver = handler; return () => { if (receiver === handler) receiver = null; }; }
    };
    puppet.attachTransport(transport);
    return { puppet, sent, receiver: () => receiver };
  }

  const first = createPuppetAndTransport();
  const results = env.window.PuppetClientPuppetFeatures.compose(first.puppet);
  assert.equal(results.every(item => item.installed), true, JSON.stringify(results));
  let requestCounter = 0;
  async function command(commandName, payload, revision, operationId) {
    const requestId = "ve-req-" + (++requestCounter);
    first.receiver()({
      protocol: "PUPPET/1", version: 1, kind: "command",
      from: "2", to: "1", requestId, feature: "", command: commandName,
      payload: plain(payload), controlRevision: revision, operationId
    });
    for (let attempt = 0; attempt < 80; attempt += 1) {
      await flush(2);
      const reply = first.sent.find(packet => packet.kind === "response" && packet.requestId === requestId);
      if (reply) return reply;
    }
    assert.fail("no Puppet reply for " + commandName);
  }

  const S = env.shared;
  const distortionPayload = plain({ ...S.distortionDefaults(), enabled: true });
  const tunnelPayload = plain({ ...S.tunnelVisionDefaults(), enabled: true, transitionMs: 0 });
  const blindnessPayload = {
    blurEnabled: true, blackoutEnabled: false, blurCoverage: "room",
    blackoutCoverage: "room", blurStrength: 50, blackoutOpacity: 100
  };
  const distReply = await command("distortion.set", distortionPayload, 1, "op-dist-1");
  assert.equal(distReply.status, "ok", JSON.stringify(distReply));
  const tunnelReply = await command("tunnel-vision.set", tunnelPayload, 1, "op-tun-1");
  assert.equal(tunnelReply.status, "ok", JSON.stringify(tunnelReply));
  const blindnessReply = await command("blindness.set", blindnessPayload, 1, "op-blind-1");
  assert.equal(blindnessReply.status, "ok", JSON.stringify(blindnessReply));

  assert.equal(store.getImposedControl("2", "distortion").enabled, true);
  assert.equal(store.getImposedControl("2", "distortion").payload.enabled, true);
  assert.equal(store.getImposedControl("2", "tunnel-vision").enabled, true);
  assert.equal(store.getImposedControl("2", "tunnel-vision").status, "active");
  assert.equal(env.window.PuppetClientPuppetFeatures.getInstalledModules().includes("distortion"), true);
  assert.equal(env.window.PuppetClientPuppetFeatures.getInstalledModules().includes("tunnel-vision"), true);
  assert.equal(env.roots("pc-distortion").length, 1);
  assert.equal(env.roots("pc-tunnel-vision").length, 1);
  assert.equal(env.roots("pc-blindness").length >= 1, true);
  assert.notEqual(env.canvas.style.filter, "contrast(1.1)");

  // A stale revision is rejected and leaves the live effects untouched.
  const stale = await command("distortion.set", plain({ ...distortionPayload, enabled: false }), 1, "op-dist-stale");
  assert.equal(stale.status, "error");
  assert.equal(store.getImposedControl("2", "distortion").enabled, true);
  assert.equal(env.roots("pc-distortion").length, 1);

  // Disabling one effect does not remove the others.
  const tunnelOff = await command("tunnel-vision.set", plain({ ...tunnelPayload, enabled: false }), 2, "op-tun-2");
  assert.equal(tunnelOff.status, "ok");
  assert.equal(store.getImposedControl("2", "tunnel-vision").enabled, false);
  env.clock.advance(10);
  assert.equal(env.roots("pc-tunnel-vision").length, 0);
  assert.equal(env.roots("pc-distortion").length, 1);
  assert.equal(env.roots("pc-blindness").length >= 1, true);

  // Restart: stop the first runtime, create a fresh Puppet, compose and restore.
  env.window.PuppetClientPuppetFeatures.stop();
  first.puppet.stop();
  assert.equal(env.roots("pc-distortion").length, 0);
  assert.equal(env.roots("pc-blindness").length, 0);
  assert.equal(env.canvas.style.filter, "contrast(1.1)");
  assert.deepEqual([...first.puppet.getCommands()], [], "stopping the Puppet clears its registered commands");

  const second = createPuppetAndTransport();
  const secondResults = env.window.PuppetClientPuppetFeatures.compose(second.puppet);
  assert.equal(secondResults.every(item => item.installed), true, JSON.stringify(secondResults));
  const restored = await second.puppet.restorePersistedCommands();
  assert.ok(restored.includes("distortion"), "enabled Distortion restores after reconnect/restart");
  assert.equal(env.roots("pc-distortion").length, 1);
  assert.equal(env.roots("pc-tunnel-vision").length, 0, "disabled Tunnel Vision is not restored");
  assert.equal(env.roots("pc-blindness").length >= 1, true, "Blindness still restores");
  assert.equal(store.getImposedControl("2", "distortion").applied, true);
  assert.notEqual(env.canvas.style.filter, "contrast(1.1)");

  env.window.PuppetClientPuppetFeatures.stop();
  second.puppet.stop();
  assert.equal(env.roots("pc-distortion").length, 0);
  assert.equal(env.roots("pc-blindness").length, 0);
});

// ---------------------------------------------------------------------------
// Shared UI helper and control registration smoke checks
// ---------------------------------------------------------------------------

test("shared visual UI helper injects scoped styles and builds reusable controls", () => {
  const env = createEnvironment();
  const context = vm.createContext({ window: env.window, document: env.document, console: env.logger });
  vm.runInContext(uiSource, context, { filename: "Features/Visual-Effects-UI.js" });
  const UI = env.window.PuppetClientVisualEffectsUI;
  assert.ok(UI);
  assert.equal(Object.isFrozen(UI), true);
  const styleNode = UI.createStyleNode();
  assert.equal(String(styleNode.tagName), "STYLE");
  assert.match(styleNode.textContent, /\.ve-/);
  assert.match(styleNode.textContent, /prefers-reduced-motion/);
  assert.match(styleNode.textContent, /var\(--pc-accent/);
  assert.equal(UI.createStyleNode().textContent, styleNode.textContent);

  const changes = [];
  const toggle = UI.toggle({ label: "Enable", description: "Test", checked: false, onChange: value => changes.push(["toggle", value]) });
  toggle.input.checked = true;
  toggle.input.dispatch("change");
  assert.deepEqual(changes.pop(), ["toggle", true]);
  toggle.setDisabled(true);
  assert.equal(toggle.input.disabled, true);

  const sliderValues = [];
  const slider = UI.slider({ label: "Radius", value: 30, min: 5, max: 85, step: 1, unit: "%", onInput: value => sliderValues.push(["input", value]), onChange: value => sliderValues.push(["change", value]) });
  slider.range.value = "40";
  slider.range.dispatch("input");
  slider.range.dispatch("change");
  assert.deepEqual(sliderValues.slice(-2), [["input", 40], ["change", 40]]);
  slider.set(55);
  assert.equal(String(slider.number.value), "55");
  assert.equal(String(slider.range.value), "55");

  const selected = [];
  const segmented = UI.segmented({ label: "Mode", options: [{ value: "fixed", label: "Fixed" }, { value: "cursor", label: "Cursor" }], value: "fixed", onChange: value => selected.push(value) });
  segmented.buttons.find(item => item.value === "cursor").button.click();
  assert.deepEqual(selected, ["cursor"]);

  const preview = UI.previewStage({ label: "Preview", caption: "Live" });
  assert.ok(preview.stage.className.includes("ve-preview-stage"));
  assert.ok(preview.scene.className.includes("ve-preview-scene"));
  assert.ok(preview.world.className.includes("ve-preview-world"));
  assert.ok(preview.focus.className.includes("ve-preview-focus"));
  const status = UI.status();
  status.set("Ready", "pending");
  assert.equal(status.node.textContent, "Ready");
});

test("new controls keep exact catalogue metadata, mount with the shared UI helper and send validated commands", () => {
  for (const [id, title, description, keywords, source, helperFile] of [
    [
      "distortion", "Distortion", "Distort the Puppet's screen with visual interference effects.",
      ["distortion", "visual", "chromatic", "aberration", "warp", "static", "noise", "glitch", "haze", "blur", "colour", "color", "vignette", "screen", "effect", "effects"],
      distortionControlSource, "Features/Controls/Distortion.js"
    ],
    [
      "tunnel-vision", "Tunnel Vision", "Restrict the Puppet's view to a configurable vision area.",
      ["tunnel", "vision", "tunnel vision", "mask", "radius", "cursor", "follow", "spotlight", "dark", "vignette", "screen", "view"],
      tunnelControlSource, "Features/Controls/Tunnel-Vision.js"
    ]
  ]) {
    const env = createEnvironment();
    env.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
    const context = vm.createContext({
      window: env.window, document: env.document, console: env.logger,
      setTimeout: env.clock.setTimeout, clearTimeout: env.clock.clearTimeout,
      requestAnimationFrame: env.clock.requestAnimationFrame, cancelAnimationFrame: env.clock.cancelAnimationFrame,
      performance: env.window.performance, Date, Math
    });
    env.window.PuppetClientVisualEffectsShared = env.window.PuppetClientVisualEffectsShared;
    loadSharedInBrowserContext(context, env);
    vm.runInContext(uiSource, context, { filename: "Features/Visual-Effects-UI.js" });
    let registration = null;
    env.window.PuppetClientControlPanel = {
      registerControl(definition) { registration = definition; return () => {}; }
    };
    vm.runInContext(source, context, { filename: helperFile });
    assert.ok(registration, helperFile + " must register a control");
    assert.equal(registration.id, id);
    assert.equal(registration.title, title);
    assert.equal(registration.description, description);
    assert.deepEqual(plain(registration.keywords), keywords);
    assert.equal(typeof registration.mount, "function");

    const settings = {};
    const sent = [];
    let responseHandler = null;
    let selectionHandler = null;
    let participantHandler = null;
    const selected = { id: "2", label: "Alice", bonded: true, metadata: {} };
    const controlContext = {
      getSelectedParticipant: () => ({ ...selected, metadata: { ...selected.metadata } }),
      getParticipants: () => [{ ...selected }],
      sendCommand(command, payload, participantId) {
        sent.push({ command, payload: plain(payload), participantId });
        return "req-" + sent.length;
      },
      onResponse(handler) { responseHandler = handler; return () => { responseHandler = null; }; },
      onSelectionChange(handler) { selectionHandler = handler; return () => { selectionHandler = null; }; },
      onParticipantStatus(handler) { participantHandler = handler; return () => { participantHandler = null; }; },
      getSetting(key, fallback, participantId) {
        const value = settings[participantId + ":" + key];
        return value === undefined ? fallback : plain(value);
      },
      setSetting(key, value, participantId) { settings[participantId + ":" + key] = plain(value); return value; },
      getControlState() { return null; },
      getControlStatus() { return { status: "none", label: "Not set", enabled: false, revision: 0, applied: false, pending: false, error: null }; },
      getLibrary() { return null; },
      setLibrary() { return null; },
      setStatus() {}
    };
    const workspace = env.document.createElement("div");
    env.document.body.append(workspace);
    let cleanup;
    assert.doesNotThrow(() => { cleanup = registration.mount(controlContext, workspace); });
    assert.equal(typeof cleanup, "function", id + " mount must return cleanup");
    if (selectionHandler) selectionHandler(selected);
    const inputs = findElements(workspace, node => String(node.tagName) === "INPUT");
    const enableToggle = inputs.find(node => node.type === "checkbox");
    assert.ok(enableToggle, id + " control must render an activation toggle");
    enableToggle.checked = true;
    enableToggle.dispatch("change");
    const activation = sent.find(item => item.command === id + ".set" && item.payload && item.payload.enabled === true);
    assert.ok(activation, id + " control must send " + id + ".set with enabled true");
    assert.equal(activation.participantId, "2");
    assert.ok(activation.payload && typeof activation.payload === "object");
    assert.ok(activation.payload.preset === undefined || typeof activation.payload.preset === "string");
    if (id === "tunnel-vision") {
      const smoothingLabels = findElements(workspace, node =>
        String(node.className || "").includes("ve-field-label") && node.textContent === "Smoothing");
      assert.ok(smoothingLabels.length >= 1, "Tunnel Vision renders the Dynamic Vision Smoothing control");
      const statusNode = findElements(workspace, node =>
        String(node.className || "").split(/\s+/).includes("ve-status"))[0];
      assert.ok(statusNode, "Tunnel Vision renders a status node");
      const requestId = "req-" + (sent.indexOf(activation) + 1);
      responseHandler({
        from: "2", command: "tunnel-vision.set", requestId, status: "ok",
        result: plain(activation.payload)
      });
      assert.match(statusNode.textContent, /active/i);
      responseHandler({
        from: "2", command: "tunnel-vision.set", requestId: "req-unsolicited", status: "ok",
        result: plain({ ...activation.payload, enabled: false })
      });
      assert.match(statusNode.textContent, /active/i, "unsolicited Tunnel Vision response is ignored");
      assert.doesNotMatch(statusNode.textContent, /off/i);
    }
    cleanup();
  }
});

test("Focus Blur schema preserves legacy configs and validates blur settings", () => {
  const { shared: S } = createSharedEnv();
  assert.deepEqual([...S.TUNNEL_VISION_VIEW_MODES], ["tunnel", "focus-blur"]);
  assert.deepEqual([...S.FOCUS_BLUR_KEYS], ["intensity", "maxBlur", "softness", "falloff", "clarity", "variation"]);
  const defaults = S.tunnelVisionDefaults();
  assert.equal(defaults.viewMode, "tunnel");
  const defaultBlur = plain(S.focusBlurDefaults());
  assert.deepEqual(plain(defaults.focusBlur), defaultBlur);
  assert.equal(S.normaliseTunnelVision(defaults).viewMode, "tunnel");

  // Legacy payloads with only the original Tunnel Vision fields remain valid.
  const legacy = plain(defaults);
  delete legacy.viewMode;
  delete legacy.focusBlur;
  const migrated = S.normaliseTunnelVision(legacy);
  assert.ok(migrated, "legacy Tunnel Vision payload is accepted");
  assert.equal(migrated.viewMode, "tunnel");
  assert.deepEqual(plain(migrated.focusBlur), defaultBlur);
  const legacySanitised = S.sanitiseTunnelVision(legacy);
  assert.equal(legacySanitised.viewMode, "tunnel");
  assert.deepEqual(plain(legacySanitised.focusBlur), defaultBlur);

  // Lenient stored data repairs unknown view modes and clamps blur fields.
  const repaired = S.sanitiseTunnelVision({
    ...plain(defaults),
    viewMode: "nope",
    focusBlur: { intensity: 999, maxBlur: -4, softness: -9, falloff: 500, clarity: "bad", variation: 1000 }
  });
  assert.equal(repaired.viewMode, "tunnel");
  assert.deepEqual(plain(repaired.focusBlur), {
    intensity: 100, maxBlur: 0, softness: 0, falloff: 100, clarity: 60, variation: 100
  });

  // Complete Focus Blur settings validate strictly.
  const blurPayload = plain({
    ...defaults,
    viewMode: "focus-blur",
    focusBlur: { intensity: 80, maxBlur: 24, softness: 65, falloff: 40, clarity: 70, variation: 20 }
  });
  const accepted = S.normaliseTunnelVision(blurPayload);
  assert.ok(accepted, "valid Focus Blur payload is accepted");
  assert.equal(accepted.viewMode, "focus-blur");
  assert.deepEqual(plain(accepted.focusBlur), blurPayload.focusBlur);
  const modeOnly = S.normaliseTunnelVision({ ...legacy, viewMode: "focus-blur" });
  assert.ok(modeOnly, "viewMode without focusBlur fills safe defaults");
  assert.equal(modeOnly.viewMode, "focus-blur");
  assert.deepEqual(plain(modeOnly.focusBlur), defaultBlur);

  // Invalid new fields are rejected without touching legacy acceptance.
  assert.equal(S.normaliseTunnelVision({ ...legacy, viewMode: "blur" }), null);
  assert.equal(S.normaliseTunnelVision({ ...legacy, focusBlur: null }), null);
  assert.equal(S.normaliseTunnelVision({ ...legacy, focusBlur: [] }), null);
  const missingBlurKey = { ...blurPayload, focusBlur: { ...blurPayload.focusBlur } };
  delete missingBlurKey.focusBlur.clarity;
  assert.equal(S.normaliseTunnelVision(missingBlurKey), null);
  assert.equal(S.normaliseTunnelVision({ ...blurPayload, focusBlur: { ...blurPayload.focusBlur, extra: 1 } }), null);
  assert.equal(S.normaliseTunnelVision({ ...blurPayload, focusBlur: { ...blurPayload.focusBlur, maxBlur: 41 } }), null);
  assert.equal(S.normaliseTunnelVision({ ...blurPayload, focusBlur: { ...blurPayload.focusBlur, intensity: "high" } }), null);
});

test("Focus Blur plan renders a masked backdrop blur across shared focus modes", () => {
  const { shared: S } = createSharedEnv();
  const width = 1280, height = 800;
  const defaults = S.tunnelVisionDefaults();

  const off = S.tunnelVisionPlan(defaults, width, height, 0, null, {});
  assert.equal(off.viewMode, "tunnel");
  assert.equal(off.blurStyle.display, "none");
  assert.equal(off.blurPx, 0);
  const tunnelEnabled = { ...defaults, enabled: true };
  const tunnelPlan = S.tunnelVisionPlan(tunnelEnabled, width, height, 0, null, {});
  assert.equal(tunnelPlan.viewMode, "tunnel");
  assert.match(tunnelPlan.style.backgroundImage, /radial-gradient\(/);
  assert.equal(tunnelPlan.blurStyle.display, "none");
  assert.equal(tunnelPlan.blurStyle.pointerEvents, "none");

  const blurConfig = plain({ ...defaults, enabled: true, viewMode: "focus-blur" });
  const blur = S.tunnelVisionPlan(blurConfig, width, height, 0, null, { reducedMotion: false });
  assert.equal(blur.active, true);
  assert.equal(blur.viewMode, "focus-blur");
  assert.equal(blur.style.display, "none");
  assert.equal(blur.style.backgroundImage, "none");
  assert.equal(blur.blurStyle.display, "block");
  assert.equal(blur.blurStyle.position, "absolute");
  assert.equal(blur.blurStyle.inset, "0");
  assert.equal(blur.blurStyle.width, "100%");
  assert.equal(blur.blurStyle.height, "100%");
  assert.equal(blur.blurStyle.pointerEvents, "none");
  assert.equal(blur.blurStyle.backgroundColor, "transparent");
  assert.match(blur.blurStyle.backdropFilter, /^blur\(\d/);
  assert.equal(blur.blurStyle["-webkit-backdrop-filter"], blur.blurStyle.backdropFilter);
  assert.match(blur.blurStyle.maskImage, /^radial-gradient\(/);
  assert.equal(blur.blurStyle["-webkit-mask-image"], blur.blurStyle.maskImage);
  assert.ok(blur.blurPx > 0 && blur.blurPx <= 40);
  assert.equal(blur.blurOuterStop, 100);

  // Intensity and maximum blur scale the real backdrop blur.
  const stronger = S.tunnelVisionPlan({ ...blurConfig, focusBlur: { ...blurConfig.focusBlur, intensity: 100, maxBlur: 32 } }, width, height, 0, null, {});
  assert.ok(stronger.blurPx > blur.blurPx);
  const zeroBlur = S.tunnelVisionPlan({ ...blurConfig, focusBlur: { ...blurConfig.focusBlur, maxBlur: 0 } }, width, height, 0, null, {});
  assert.equal(zeroBlur.blurPx, 0);
  assert.equal(zeroBlur.blurStyle.display, "none");
  const zeroIntensity = S.tunnelVisionPlan({ ...blurConfig, focusBlur: { ...blurConfig.focusBlur, intensity: 0 } }, width, height, 0, null, {});
  assert.equal(zeroIntensity.blurPx, 0);
  assert.equal(zeroIntensity.blurStyle.display, "none");

  // Focus clarity grows the clear core; softness and falloff widen the blur edge.
  const clearHigh = S.tunnelVisionPlan({ ...blurConfig, focusBlur: { ...blurConfig.focusBlur, clarity: 100 } }, width, height, 0, null, {});
  const clearLow = S.tunnelVisionPlan({ ...blurConfig, focusBlur: { ...blurConfig.focusBlur, clarity: 0 } }, width, height, 0, null, {});
  assert.ok(clearHigh.clearStop > clearLow.clearStop, "focus clarity enlarges the clear area");
  assert.notEqual(clearHigh.blurStyle.maskImage, clearLow.blurStyle.maskImage);
  const soft = S.tunnelVisionPlan({ ...blurConfig, focusBlur: { ...blurConfig.focusBlur, softness: 90, falloff: 0 } }, width, height, 0, null, {});
  const hard = S.tunnelVisionPlan({ ...blurConfig, focusBlur: { ...blurConfig.focusBlur, softness: 0, falloff: 0 } }, width, height, 0, null, {});
  assert.ok(soft.clearStop < hard.clearStop, "softness widens the transition zone");
  assert.notEqual(soft.blurStyle.maskImage, hard.blurStyle.maskImage);
  const falloffHigh = S.tunnelVisionPlan({ ...blurConfig, focusBlur: { ...blurConfig.focusBlur, falloff: 100 } }, width, height, 0, null, {});
  const falloffLow = S.tunnelVisionPlan({ ...blurConfig, focusBlur: { ...blurConfig.focusBlur, falloff: 0 } }, width, height, 0, null, {});
  assert.notEqual(falloffHigh.blurStyle.maskImage, falloffLow.blurStyle.maskImage);

  // Shape and shared focus modes drive the blur mask exactly like Tunnel Vision.
  const circle = S.tunnelVisionPlan({ ...blurConfig, shape: "circle" }, width, height, 0, null, {});
  assert.match(circle.blurStyle.maskImage, /radial-gradient\(circle /);
  assert.match(blur.blurStyle.maskImage, /radial-gradient\(ellipse /);
  assert.notEqual(circle.blurStyle.maskImage, blur.blurStyle.maskImage);
  const offset = S.tunnelVisionPlan({ ...blurConfig, mode: "offset", offsetX: 25, offsetY: -20 }, width, height, 0, null, {});
  assert.ok(Math.abs(offset.focus.x - width * 0.75) < 0.5);
  assert.ok(Math.abs(offset.focus.y - height * 0.3) < 0.5);
  const cursorPlan = S.tunnelVisionPlan({ ...blurConfig, mode: "cursor" }, width, height, 0, { x: 300, y: 200 }, {});
  assert.equal(cursorPlan.focus.x, 300);
  assert.equal(cursorPlan.focus.y, 200);
  assert.match(cursorPlan.blurStyle.maskImage, /at 300\.00px 200\.00px/);

  // Dynamic radius, breathing and blur variation animate only when allowed.
  const noVariation = { ...blurConfig.focusBlur, variation: 0 };
  const dynamic = { ...blurConfig, mode: "dynamic", minRadius: 10, maxRadius: 60, changeSpeed: 80, focusBlur: noVariation };
  const dynamicA = S.tunnelVisionPlan(dynamic, width, height, 0, null, {});
  const dynamicB = S.tunnelVisionPlan(dynamic, width, height, 1500, null, {});
  assert.equal(dynamicA.animated, true);
  assert.notEqual(dynamicA.radiusPx, dynamicB.radiusPx);
  assert.notEqual(dynamicA.blurStyle.maskImage, dynamicB.blurStyle.maskImage);
  const breathing = { ...blurConfig, breathing: true, breathingDepth: 30, focusBlur: noVariation };
  const breathA = S.tunnelVisionPlan(breathing, width, height, 0, null, {});
  const breathB = S.tunnelVisionPlan(breathing, width, height, 1100, null, {});
  assert.equal(breathA.animated, true);
  assert.notEqual(breathA.radiusPx, breathB.radiusPx);
  const variation = { ...blurConfig, focusBlur: { ...blurConfig.focusBlur, variation: 60 } };
  const varA = S.tunnelVisionPlan(variation, width, height, 0, null, { reducedMotion: false });
  const varB = S.tunnelVisionPlan(variation, width, height, 900, null, { reducedMotion: false });
  assert.equal(varA.animated, true);
  assert.notEqual(varA.blurPx, varB.blurPx);
  const varReducedA = S.tunnelVisionPlan(variation, width, height, 0, null, { reducedMotion: true });
  const varReducedB = S.tunnelVisionPlan(variation, width, height, 900, null, { reducedMotion: true });
  assert.equal(varReducedA.animated, false);
  assert.equal(varReducedA.blurPx, varReducedB.blurPx);
  assert.equal(varReducedA.blurStyle.maskImage, varReducedB.blurStyle.maskImage);
  const dynamicReduced = S.tunnelVisionPlan(dynamic, width, height, 0, null, { reducedMotion: true });
  assert.equal(dynamicReduced.animated, false);

  const disabled = S.tunnelVisionPlan({ ...blurConfig, enabled: false }, width, height, 0, null, {});
  assert.equal(disabled.active, false);
  assert.equal(disabled.style.display, "none");
  assert.equal(disabled.blurStyle.display, "none");
});

test("Tunnel Vision executor switches between dark mask and Focus Blur layers and accepts legacy payloads", () => {
  const env = loadExecutorEnv(["tunnel-vision"]);
  env.install("tunnel-vision");
  const S = env.shared;
  const base = S.tunnelVisionDefaults();
  const legacy = plain(base);
  delete legacy.viewMode;
  delete legacy.focusBlur;
  legacy.enabled = true;
  legacy.transitionMs = 0;
  const legacyResult = env.call("tunnel-vision.set", legacy);
  assert.equal(legacyResult.viewMode, "tunnel");
  assert.deepEqual(plain(legacyResult.focusBlur), plain(S.focusBlurDefaults()));
  let root = env.roots("pc-tunnel-vision")[0];
  let mask = findElements(root, node => node.id === "pc-ve-tunnel-mask")[0];
  let blur = findElements(root, node => node.id === "pc-ve-focus-blur")[0];
  assert.ok(mask && blur, "both mask and Focus Blur layers exist in the shared root");
  assert.equal(mask.style.display, "block");
  assert.equal(blur.style.display, "none");
  assert.equal(blur.style.pointerEvents, "none");
  const blurNode = blur;

  const blurConfig = plain({
    ...base,
    enabled: true,
    viewMode: "focus-blur",
    transitionMs: 0,
    mode: "fixed",
    shape: "circle",
    radius: 42,
    darkness: 77,
    softness: 22
  });
  const blurResult = env.call("tunnel-vision.set", blurConfig);
  assert.equal(blurResult.viewMode, "focus-blur");
  assert.equal(blurResult.radius, 42);
  assert.equal(blurResult.darkness, 77);
  assert.equal(blurResult.softness, 22);
  assert.equal(env.roots("pc-tunnel-vision").length, 1, "switching view style reuses the root");
  root = env.roots("pc-tunnel-vision")[0];
  mask = findElements(root, node => node.id === "pc-ve-tunnel-mask")[0];
  blur = findElements(root, node => node.id === "pc-ve-focus-blur")[0];
  assert.equal(blur, blurNode, "the blur layer node is reused");
  assert.equal(mask.style.display, "none");
  assert.equal(mask.style.backgroundImage, "none");
  assert.equal(blur.style.display, "block");
  assert.match(blur.style.backdropFilter, /^blur\(/);
  assert.equal(typeof blur.style["-webkit-backdrop-filter"], "string");
  assert.match(blur.style.maskImage, /radial-gradient\(circle /);
  assert.equal(typeof blur.style["-webkit-mask-image"], "string");
  assert.equal(blur.style.pointerEvents, "none");
  assert.equal(String(root.style.zIndex), String(env.window.PuppetClientLayers.TUNNEL_VISION));

  // Cursor mode drives Focus Blur through the same passive local pointer tracking.
  env.call("tunnel-vision.set", plain({ ...blurConfig, mode: "cursor", sensitivity: 100, smoothing: 0, lag: 0 }));
  const beforeMove = blur.style.maskImage;
  let prevented = false;
  env.window.dispatch("pointermove", { clientX: 250, clientY: 180, preventDefault() { prevented = true; } });
  env.clock.runRaf(env.clock.now() + 50);
  assert.notEqual(blur.style.maskImage, beforeMove, "cursor movement updates the Focus Blur mask");
  assert.equal(prevented, false, "Focus Blur pointer handling never blocks game input");

  // Dynamic radius and blur variation schedule animation and clean up on clear.
  env.call("tunnel-vision.set", plain({
    ...blurConfig,
    mode: "dynamic",
    minRadius: 10,
    maxRadius: 60,
    changeSpeed: 80,
    focusBlur: { ...blurConfig.focusBlur, variation: 50 }
  }));
  assert.ok(env.clock.rafs.size > 0 || env.clock.pending() > 0, "animated Focus Blur schedules frames");
  env.clock.runRaf(env.clock.now());
  env.clock.runRaf(env.clock.now() + 120);

  // Switching back restores the dark mask and keeps independent appearance settings.
  const back = env.call("tunnel-vision.set", plain({ ...blurConfig, viewMode: "tunnel" }));
  assert.equal(back.viewMode, "tunnel");
  assert.equal(back.darkness, 77);
  assert.equal(back.softness, 22);
  assert.equal(back.focusBlur.intensity, blurConfig.focusBlur.intensity);
  mask = findElements(env.roots("pc-tunnel-vision")[0], node => node.id === "pc-ve-tunnel-mask")[0];
  blur = findElements(env.roots("pc-tunnel-vision")[0], node => node.id === "pc-ve-focus-blur")[0];
  assert.equal(mask.style.display, "block");
  assert.equal(blur.style.display, "none");

  // Invalid new fields fail closed and leave the live layer intact.
  assert.throws(() => env.call("tunnel-vision.set", {
    ...blurConfig, viewMode: "focus-blur", focusBlur: { ...blurConfig.focusBlur, maxBlur: 99 }
  }), /Tunnel|invalid|settings/i);
  assert.equal(env.roots("pc-tunnel-vision").length, 1);

  // Disabling uses the shared exit fade and removes both layers afterwards.
  env.call("tunnel-vision.set", plain({ ...blurConfig, transitionMs: 250 }));
  assert.equal(env.roots("pc-tunnel-vision").length, 1);
  env.call("tunnel-vision.set", plain({ ...blurConfig, enabled: false, transitionMs: 250 }));
  env.clock.advance(300);
  assert.equal(env.roots("pc-tunnel-vision").length, 0);
  assert.equal(env.clock.pending(), 0, "Focus Blur fade leaves no timers");

  // Clear immediately removes animated Focus Blur; reconnect does not duplicate layers.
  env.call("tunnel-vision.set", plain({ ...blurConfig, enabled: true, transitionMs: 0, focusBlur: { ...blurConfig.focusBlur, variation: 80 } }));
  assert.ok(env.clock.rafs.size > 0 || env.clock.pending() > 0);
  env.call("tunnel-vision.clear", {});
  assert.equal(env.roots("pc-tunnel-vision").length, 0);
  assert.equal(env.clock.pending(), 0);
  env.cleanupAll();
  assert.equal(env.commands.size, 0);
  assert.equal(env.clock.pending(), 0);
  env.install("tunnel-vision");
  env.call("tunnel-vision.set", plain({ ...blurConfig, enabled: true, transitionMs: 0 }));
  const reinstalled = env.roots("pc-tunnel-vision");
  assert.equal(reinstalled.length, 1, "reconnect mounts one root");
  assert.equal(findElements(reinstalled[0], node => node.id === "pc-ve-focus-blur").length, 1);
  env.cleanupAll();
  assert.equal(env.roots("pc-tunnel-vision").length, 0);
  assert.equal(env.clock.pending(), 0);
});

test("Tunnel Vision control exposes the Focus Blur quick switch, contextual controls and restores legacy saved state", () => {
  const env = createEnvironment();
  env.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  const context = vm.createContext({
    window: env.window, document: env.document, console: env.logger,
    setTimeout: env.clock.setTimeout, clearTimeout: env.clock.clearTimeout,
    requestAnimationFrame: env.clock.requestAnimationFrame, cancelAnimationFrame: env.clock.cancelAnimationFrame,
    performance: env.window.performance, Date, Math
  });
  env.window.PuppetClientVisualEffectsShared = env.window.PuppetClientVisualEffectsShared;
  loadSharedInBrowserContext(context, env);
  vm.runInContext(uiSource, context, { filename: "Features/Visual-Effects-UI.js" });
  let registration = null;
  env.window.PuppetClientControlPanel = {
    registerControl(definition) { registration = definition; return () => {}; }
  };
  vm.runInContext(tunnelControlSource, context, { filename: "Features/Controls/Tunnel-Vision.js" });
  assert.ok(registration);

  const S = env.window.PuppetClientVisualEffectsShared;
  const legacySaved = plain({
    ...S.tunnelVisionDefaults(),
    enabled: true,
    mode: "offset",
    shape: "circle",
    radius: 41,
    darkness: 73,
    softness: 31,
    offsetX: 12,
    offsetY: -18,
    sensitivity: 120,
    smoothing: 45,
    lag: 20
  });
  delete legacySaved.viewMode;
  delete legacySaved.focusBlur;
  const settings = { "2:state": legacySaved };
  const sent = [];
  let responseHandler = null;
  let selectionHandler = null;
  let participantHandler = null;
  const selected = { id: "2", label: "Alice", bonded: true, metadata: {} };
  const controlContext = {
    getSelectedParticipant: () => ({ ...selected, metadata: { ...selected.metadata } }),
    getParticipants: () => [{ ...selected }],
    sendCommand(command, payload, participantId) {
      sent.push({ command, payload: plain(payload), participantId });
      return "req-" + sent.length;
    },
    onResponse(handler) { responseHandler = handler; return () => { responseHandler = null; }; },
    onSelectionChange(handler) { selectionHandler = handler; return () => { selectionHandler = null; }; },
    onParticipantStatus(handler) { participantHandler = handler; return () => { participantHandler = null; }; },
    getSetting(key, fallback, participantId) {
      const value = settings[participantId + ":" + key];
      return value === undefined ? fallback : plain(value);
    },
    setSetting(key, value, participantId) { settings[participantId + ":" + key] = plain(value); return value; },
    getControlState() { return null; },
    getControlStatus() { return { status: "none", label: "Not set", enabled: false, revision: 0, applied: false, pending: false, error: null }; },
    getLibrary() { return null; },
    setLibrary() { return null; },
    setStatus() {}
  };
  const workspace = env.document.createElement("div");
  env.document.body.append(workspace);
  let cleanup;
  assert.doesNotThrow(() => { cleanup = registration.mount(controlContext, workspace); });
  assert.equal(typeof cleanup, "function");
  if (selectionHandler) selectionHandler(selected);

  const hasClass = (node, cls) => String(node && node.className || "").split(/\s+/).includes(cls);
  const findClass = (rootNode, cls) => findElements(rootNode, node => hasClass(node, cls));
  const findSlider = labelText => {
    const wraps = findClass(workspace, "ve-slider");
    return wraps.filter(wrap => findElements(wrap, node =>
      hasClass(node, "ve-field-label") && node.textContent === labelText).length > 0);
  };
  const isHiddenInTree = node => {
    let current = node;
    while (current && current !== workspace) {
      if (current.hidden === true) return true;
      if (current.style && current.style.display === "none") return true;
      current = current.parentNode;
    }
    return false;
  };

  const enableToggle = findElements(workspace, node => node.type === "checkbox" && hasClass(node, "ve-toggle"))[0];
  assert.ok(enableToggle && enableToggle.checked === true, "legacy saved enabled state is restored");
  const switchWrap = findClass(workspace, "ve-vision-mode-switch")[0];
  assert.ok(switchWrap, "the quick mode switch uses the shared ve-vision-mode-switch class");
  const order = findElements(workspace, node => node === switchWrap || hasClass(node, "ve-preview-stage"));
  assert.equal(order.indexOf(switchWrap) < order.indexOf(findClass(workspace, "ve-preview-stage")[0]), true, "mode switch sits above the preview and settings");
  const switchButtons = findElements(switchWrap, node => node.tagName === "BUTTON" && hasClass(node, "ve-segment"));
  const tunnelButton = switchButtons.find(node => node.textContent === "Tunnel Vision");
  const blurButton = switchButtons.find(node => node.textContent === "Focus Blur");
  assert.ok(tunnelButton && blurButton, "both vision modes are selectable");
  assert.equal(tunnelButton.getAttribute("aria-pressed"), "true", "legacy state opens in Tunnel Vision mode");
  assert.equal(blurButton.getAttribute("aria-pressed"), "false");

  for (const label of ["Blur intensity", "Maximum blur", "Blur falloff", "Focus clarity", "Subtle blur variation"]) {
    assert.equal(findSlider(label).length >= 1, true, "Focus Blur control is present: " + label);
  }
  assert.equal(findSlider("Edge softness").length >= 2, true, "tunnel and Focus Blur keep separate edge softness controls");
  const darknessSlider = findSlider("Outer darkness")[0];
  const blurIntensitySlider = findSlider("Blur intensity")[0];
  assert.ok(darknessSlider && blurIntensitySlider);
  assert.equal(isHiddenInTree(darknessSlider), false, "tunnel darkness is visible in Tunnel Vision mode");
  assert.equal(isHiddenInTree(blurIntensitySlider), true, "Focus Blur controls are contextual and hidden in Tunnel Vision mode");

  const caption = findClass(workspace, "ve-preview-caption")[0];
  const focusMarker = findClass(workspace, "ve-preview-focus")[0];
  const previewBlur = findClass(workspace, "ve-preview-blur")[0];
  const previewMask = findElements(workspace, node => node.id === "pc-tunnel-vision-preview-mask")[0];
  assert.ok(caption && focusMarker && previewBlur && previewMask);
  assert.match(caption.textContent, /Tunnel Vision/);
  assert.equal(previewBlur.style.display, "none");
  assert.equal(previewMask.style.display, "block");
  const focusLeft = focusMarker.style.left;
  const focusTop = focusMarker.style.top;
  assert.ok(focusLeft && focusTop, "fixed focus marker is positioned");

  // Switch to Focus Blur: same shared focus settings and position, defaults for blur.
  blurButton.click();
  const toBlur = sent[sent.length - 1];
  assert.equal(toBlur.command, "tunnel-vision.set");
  assert.equal(toBlur.payload.viewMode, "focus-blur");
  assert.equal(toBlur.payload.enabled, true);
  assert.equal(toBlur.payload.mode, "offset");
  assert.equal(toBlur.payload.shape, "circle");
  assert.equal(toBlur.payload.radius, 41);
  assert.equal(toBlur.payload.offsetX, 12);
  assert.equal(toBlur.payload.offsetY, -18);
  assert.equal(toBlur.payload.sensitivity, 120);
  assert.equal(toBlur.payload.smoothing, 45);
  assert.equal(toBlur.payload.lag, 20);
  assert.equal(toBlur.payload.darkness, 73);
  assert.equal(toBlur.payload.softness, 31);
  assert.deepEqual(plain(toBlur.payload.focusBlur), plain(S.focusBlurDefaults()));
  assert.equal(blurButton.getAttribute("aria-pressed"), "true");
  assert.equal(tunnelButton.getAttribute("aria-pressed"), "false");
  assert.equal(isHiddenInTree(darknessSlider), true, "tunnel darkness is hidden in Focus Blur mode");
  assert.equal(isHiddenInTree(blurIntensitySlider), false, "blur controls are visible in Focus Blur mode");
  assert.equal(previewMask.style.display, "none");
  assert.equal(previewBlur.style.display, "block");
  assert.match(previewBlur.style.backdropFilter, /^blur\(/);
  assert.match(previewBlur.style.maskImage, /radial-gradient\(circle /);
  assert.match(caption.textContent, /Focus Blur/);
  assert.equal(focusMarker.style.left, focusLeft, "shared focus position is preserved on switch");
  assert.equal(focusMarker.style.top, focusTop);
  assert.equal(settings["2:state"].viewMode, "focus-blur", "mode switch saves locally");

  // Blur appearance edits update preview, save and send; switching back keeps both sets.
  const range = findElements(blurIntensitySlider, node => node.type === "range")[0];
  range.value = "85";
  range.dispatch("input");
  range.dispatch("change");
  const intensitySent = sent[sent.length - 1];
  assert.equal(intensitySent.payload.viewMode, "focus-blur");
  assert.equal(intensitySent.payload.focusBlur.intensity, 85);
  assert.equal(settings["2:state"].focusBlur.intensity, 85);
  assert.match(previewBlur.style.backdropFilter, /^blur\(/);

  tunnelButton.click();
  const backToTunnel = sent[sent.length - 1];
  assert.equal(backToTunnel.payload.viewMode, "tunnel");
  assert.equal(backToTunnel.payload.darkness, 73, "tunnel darkness is remembered");
  assert.equal(backToTunnel.payload.softness, 31, "tunnel softness is remembered");
  assert.equal(backToTunnel.payload.focusBlur.intensity, 85, "Focus Blur appearance is remembered");
  assert.equal(previewBlur.style.display, "none");
  assert.equal(previewMask.style.display, "block");
  assert.equal(focusMarker.style.left, focusLeft);

  blurButton.click();
  const backToBlur = sent[sent.length - 1];
  assert.equal(backToBlur.payload.viewMode, "focus-blur");
  assert.equal(backToBlur.payload.focusBlur.intensity, 85);
  assert.equal(previewBlur.style.display, "block");
  assert.equal(focusMarker.style.left, focusLeft);

  // Reset defaults returns to Tunnel Vision style and default blur values.
  const resetButton = findElements(workspace, node => node.tagName === "BUTTON" && node.textContent === "Reset to defaults")[0];
  assert.ok(resetButton);
  resetButton.click();
  const resetSent = sent[sent.length - 1];
  assert.equal(resetSent.payload.viewMode, "tunnel");
  assert.deepEqual(plain(resetSent.payload.focusBlur), plain(S.focusBlurDefaults()));
  assert.equal(isHiddenInTree(blurIntensitySlider), true);

  // A previous response for the superseded request is ignored while a new one is pending.
  assert.ok(responseHandler);
  const statusNode = findClass(workspace, "ve-status")[0];
  assert.ok(statusNode);
  responseHandler({ from: "2", command: "tunnel-vision.set", requestId: "req-stale", status: "ok", result: plain(resetSent.payload) });
  assert.match(statusNode.textContent, /off|Preview ready/i);

  cleanup();
  assert.equal(env.clock.pending(), 0, "control cleanup removes preview frames and timers");
});

test("Tunnel Vision preview coalesces rapid pointer movement and detaches cursor listeners", () => {
  const env = createEnvironment();
  env.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  const context = vm.createContext({
    window: env.window, document: env.document, console: env.logger,
    setTimeout: env.clock.setTimeout, clearTimeout: env.clock.clearTimeout,
    requestAnimationFrame: env.clock.requestAnimationFrame, cancelAnimationFrame: env.clock.cancelAnimationFrame,
    performance: env.window.performance, Date, Math
  });
  loadSharedInBrowserContext(context, env);
  const S = env.window.PuppetClientVisualEffectsShared;
  let planCalls = 0;
  env.window.PuppetClientVisualEffectsShared = {
    ...S,
    tunnelVisionPlan(...args) { planCalls += 1; return S.tunnelVisionPlan(...args); }
  };
  vm.runInContext(uiSource, context, { filename: "Features/Visual-Effects-UI.js" });
  let registration = null;
  env.window.PuppetClientControlPanel = {
    registerControl(definition) { registration = definition; return () => {}; }
  };
  vm.runInContext(tunnelControlSource, context, { filename: "Features/Controls/Tunnel-Vision.js" });
  assert.ok(registration);

  const saved = plain({
    ...S.tunnelVisionDefaults(),
    enabled: false,
    mode: "cursor",
    sensitivity: 100,
    smoothing: 50,
    lag: 0,
    transitionMs: 0
  });
  const settings = { "2:state": saved };
  const selected = { id: "2", label: "Alice", bonded: true, metadata: {} };
  const controlContext = {
    getSelectedParticipant: () => ({ ...selected }),
    getParticipants: () => [{ ...selected }],
    sendCommand() { return "req-1"; },
    onResponse() { return () => {}; },
    onSelectionChange() { return () => {}; },
    onParticipantStatus() { return () => {}; },
    getSetting(key, fallback, participantId) {
      const value = settings[participantId + ":" + key];
      return value === undefined ? fallback : plain(value);
    },
    setSetting(key, value, participantId) { settings[participantId + ":" + key] = plain(value); return value; },
    getControlState() { return null; },
    getControlStatus() { return { status: "none", label: "Not set", enabled: false, revision: 0, applied: false, pending: false, error: null }; },
    getLibrary() { return null; },
    setLibrary() { return null; },
    setStatus() {}
  };
  const workspace = env.document.createElement("div");
  env.document.body.append(workspace);
  const cleanup = registration.mount(controlContext, workspace);
  assert.equal(typeof cleanup, "function");
  assert.equal(env.clock.pending(), 0, "a static cursor preview schedules no frames before pointer input");

  const hasClass = (node, cls) => String(node && node.className || "").split(/\s+/).includes(cls);
  const findClass = (rootNode, cls) => findElements(rootNode, node => hasClass(node, cls));
  const stage = findClass(workspace, "ve-preview-stage")[0];
  const focusMarker = findClass(workspace, "ve-preview-focus")[0];
  assert.ok(stage && focusMarker);
  assert.equal((stage.listeners.pointermove || []).length, 1, "cursor preview attaches pointermove");
  assert.equal((stage.listeners.pointerdown || []).length, 1, "cursor preview attaches pointerdown");
  planCalls = 0;

  for (let index = 0; index < 50; index += 1) {
    stage.dispatch("pointermove", { clientX: 80 + index * 2, clientY: 60 + index });
  }
  assert.equal(env.clock.rafs.size, 1, "50 pointer events schedule one coalesced pointer frame");
  assert.equal(planCalls, 0, "pointer events never compute the shared preview plan");
  assert.equal(focusMarker.style.left, "220px", "no layout work or marker update happens per event");

  env.clock.runRaf(env.clock.now());
  assert.equal(env.clock.rafs.size, 1, "the pointer frame schedules one preview render frame");
  assert.equal(planCalls, 0, "the pointer flush does not render the preview");
  let previewFrames = 0;
  let renderedFrames = 0;
  while (env.clock.rafs.size > 0 && previewFrames < 500) {
    previewFrames += 1;
    const beforePlan = planCalls;
    env.clock.advance(16);
    env.clock.runRaf(env.clock.now());
    const delta = planCalls - beforePlan;
    assert.ok(delta <= 1, "a preview frame computes the shared plan at most once");
    if (delta === 1) renderedFrames += 1;
  }
  // Last pointer: clientX = 80 + 49*2 = 178, clientY = 60 + 49 = 109.
  // Preview origin is left 20, top 30 => focus target (158, 79).
  assert.ok(renderedFrames > 1 && previewFrames < 500, "smoothed preview runs for a bounded number of rendered frames");
  assert.equal(planCalls, renderedFrames, "each rendered preview frame computes the shared plan exactly once");
  assert.equal(focusMarker.style.left, "158px");
  assert.equal(focusMarker.style.top, "79px");
  assert.equal(env.clock.rafs.size, 0, "smoothed cursor preview stops after the focus settles");

  // Switching away from cursor mode detaches preview pointer listeners.
  const modeButtons = findElements(workspace, node => node.tagName === "BUTTON" && hasClass(node, "ve-segment"));
  const fixedButton = modeButtons.find(node => node.textContent === "Fixed centre");
  assert.ok(fixedButton);
  fixedButton.click();
  assert.equal((stage.listeners.pointermove || []).length, 0, "leaving cursor mode removes pointermove");
  assert.equal((stage.listeners.pointerdown || []).length, 0, "leaving cursor mode removes pointerdown");
  env.clock.advance(40);
  env.clock.runRaf(env.clock.now());
  const fixedLeft = focusMarker.style.left;
  stage.dispatch("pointermove", { clientX: 400, clientY: 200 });
  assert.equal(env.clock.rafs.size, 0, "no preview pointer work runs outside cursor mode");
  assert.equal(focusMarker.style.left, fixedLeft);

  // Re-entering cursor mode reattaches listeners and cleanup removes them.
  const cursorButton = modeButtons.find(node => node.textContent === "Cursor following");
  assert.ok(cursorButton);
  cursorButton.click();
  assert.equal((stage.listeners.pointermove || []).length, 1);
  stage.dispatch("pointermove", { clientX: 300, clientY: 180 });
  assert.equal(env.clock.rafs.size, 1, "a pointer frame is pending before cleanup");
  cleanup();
  assert.equal(env.clock.pending(), 0, "cleanup cancels pending pointer/preview frames");
  assert.equal((stage.listeners.pointermove || []).length, 0, "cleanup removes pointermove");
  assert.equal((stage.listeners.pointerdown || []).length, 0, "cleanup removes pointerdown");
});

function loadSharedInBrowserContext(context, env) {
  vm.runInContext(sharedSource, context, { filename: "Features/Visual-Effects-Shared.js" });
  assert.ok(context.window.PuppetClientVisualEffectsShared || env.window.PuppetClientVisualEffectsShared);
  env.window.PuppetClientVisualEffectsShared = context.window.PuppetClientVisualEffectsShared;
}
