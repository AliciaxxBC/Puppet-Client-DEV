"use strict";

// Focused regression coverage for the Attention Spotlight feature.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const plain = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

const sharedSource = read("Features/Attention-Spotlight-Shared.js");
const uiSource = read("Features/Visual-Effects-UI.js");
const controlSource = read("Features/Controls/Attention-Spotlight.js");
const executorSource = read("Features/Executors/Attention-Spotlight.js");
const layersSource = read("Core/Layers.js");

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
    this.open = false;
    this.type = "";
    this.value = "";
    this.min = "";
    this.max = "";
    this.step = "";
    this.title = "";
    this.textContentValue = "";
    this.clientWidth = 440;
    this.clientHeight = 248;
  }
  get textContent() {
    if (!this.children.length) return this.textContentValue;
    return this.textContentValue + this.children.map(child => child.textContent || "").join("");
  }
  set textContent(value) {
    this.textContentValue = String(value === undefined || value === null ? "" : value);
    this.children = [];
  }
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
  removeChild(node) {
    const index = this.children.indexOf(node);
    if (index >= 0) this.children.splice(index, 1);
    if (node) node.parentNode = null;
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
    const left = Number(this.rectLeft) || 20;
    const top = Number(this.rectTop) || 30;
    return {
      left, top, right: left + this.clientWidth, bottom: top + this.clientHeight,
      width: this.clientWidth, height: this.clientHeight, x: left, y: top,
      toJSON() { return plain(this); }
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

function hasClass(node, name) {
  return String(node && node.className || "").split(/\s+/).includes(name);
}

function findByAriaLabel(start, label) {
  return findElements(start, node => node.getAttribute && node.getAttribute("aria-label") === label)[0] || null;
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

function createEnvironment(options = {}) {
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
    querySelector(selector) { return document.documentElement.querySelector(selector); },
    querySelectorAll(selector) { return document.documentElement.querySelectorAll(selector); },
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

  const clock = createClock();
  const listeners = {};
  const mediaListeners = {};
  const matchMediaResult = {
    matches: options.reducedMotion === true,
    addEventListener(type, handler) { (mediaListeners[type] ||= []).push(handler); },
    removeEventListener(type, handler) {
      if (mediaListeners[type]) mediaListeners[type] = mediaListeners[type].filter(item => item !== handler);
    },
    addListener() {}, removeListener() {}
  };
  const logger = { info() {}, warn() {}, error() {}, log() {} };
  const window = {
    document, console: logger,
    innerWidth: 1280, innerHeight: 800,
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
      const event = {
        type, target: window, currentTarget: window, defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; }, ...values
      };
      for (const handler of [...(listeners[type] || [])]) handler(event);
      return event;
    },
    matchMedia() { return matchMediaResult; },
    ResizeObserver: undefined
  };
  window.window = window;
  const context = vm.createContext({
    window, document, console: logger,
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    setInterval: clock.setInterval, clearInterval: clock.clearInterval,
    requestAnimationFrame: clock.requestAnimationFrame,
    cancelAnimationFrame: clock.cancelAnimationFrame,
    performance: window.performance, Date, Math
  });
  return { window, document, context, clock, listeners, logger, matchMediaResult, mediaListeners };
}

function loadShared(env) {
  vm.runInContext(sharedSource, env.context, { filename: "Features/Attention-Spotlight-Shared.js" });
  env.shared = env.window.PuppetClientAttentionSpotlightShared;
  assert.ok(env.shared, "shared model must load");
  return env.shared;
}

function loadExecutorEnv(moduleIds, options) {
  const env = createEnvironment(options);
  vm.runInContext(layersSource, env.context, { filename: "Core/Layers.js" });
  loadShared(env);
  const modules = new Map();
  env.window.PuppetClientPuppetFeatures = {
    registerModule(definition) { modules.set(definition.id, definition); return () => modules.delete(definition.id); },
    unregisterModule(id) { modules.delete(id); },
    getModules: () => [...modules.keys()]
  };
  vm.runInContext(executorSource, env.context, { filename: "Features/Executors/Attention-Spotlight.js" });
  env.modules = modules;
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
    assert.equal(typeof cleanup, "function");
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
  env.roots = () => findElements(env.document.documentElement, node => node.id === "pc-attention-spotlight-root");
  env.layers = () => {
    const rootNode = env.roots()[0];
    if (!rootNode) return null;
    return {
      root: rootNode,
      light: findElements(rootNode, node => node.id === "pc-attention-spotlight-light")[0] || null,
      shadow: findElements(rootNode, node => node.id === "pc-attention-spotlight-shadow")[0] || null
    };
  };
  for (const id of moduleIds || []) env.install(id);
  return env;
}

function loadControlEnv() {
  const env = createEnvironment();
  loadShared(env);
  vm.runInContext(uiSource, env.context, { filename: "Features/Visual-Effects-UI.js" });
  let registration = null;
  env.window.PuppetClientControlPanel = {
    registerControl(definition) { registration = definition; return () => {}; }
  };
  vm.runInContext(controlSource, env.context, { filename: "Features/Controls/Attention-Spotlight.js" });
  env.registration = registration;
  return env;
}

// ---------------------------------------------------------------------------
// Shared model and rendering plan
// ---------------------------------------------------------------------------

test("Attention Spotlight shared model validates defaults, sanitises and rejects invalid payloads", () => {
  const env = createEnvironment();
  const S = loadShared(env);
  assert.equal(Object.isFrozen(S), true);
  assert.deepEqual(plain(S.SPOTLIGHT_MODES), ["center", "fixed", "cursor"]);
  assert.deepEqual(plain(S.SPOTLIGHT_SHAPES), ["circle", "ellipse"]);

  const defaults = S.spotlightDefaults();
  assert.equal(defaults.enabled, false);
  assert.equal(defaults.mode, "center");
  assert.equal(defaults.shape, "circle");
  assert.equal(S.normaliseAttentionSpotlight(defaults).mode, "center");
  assert.equal(S.normaliseAttentionSpotlight(plain(defaults)).shape, "circle");

  const repaired = S.sanitiseAttentionSpotlight({
    enabled: "yes", mode: "spin", shape: "square",
    x: 999, y: -10, offsetX: -999, offsetY: 999,
    radius: 1, width: 999, height: 0,
    brightness: 999, darkness: -5, softness: 500, falloff: -1,
    tint: "#FFB3D5", tintEnabled: 1, tintOpacity: 900,
    sensitivity: 0, smoothing: 900, lag: -5,
    breathing: true, breathingDepth: 999, drift: "true",
    driftAmount: 999, driftSpeed: 0,
    brightnessVariation: 999, variationSpeed: 0, transitionMs: 5000
  });
  assert.equal(repaired.enabled, false);
  assert.equal(repaired.mode, "center");
  assert.equal(repaired.shape, "circle");
  assert.equal(repaired.x, 100);
  assert.equal(repaired.y, 0);
  assert.equal(repaired.offsetX, -50);
  assert.equal(repaired.offsetY, 50);
  assert.equal(repaired.radius, 5);
  assert.equal(repaired.width, 100);
  assert.equal(repaired.height, 10);
  assert.equal(repaired.brightness, 100);
  assert.equal(repaired.darkness, 0);
  assert.equal(repaired.softness, 100);
  assert.equal(repaired.falloff, 0);
  assert.equal(repaired.tint, "#ffb3d5");
  assert.equal(repaired.tintEnabled, false);
  assert.equal(repaired.tintOpacity, 100);
  assert.equal(repaired.sensitivity, 25);
  assert.equal(repaired.smoothing, 100);
  assert.equal(repaired.lag, 0);
  assert.equal(repaired.breathing, true);
  assert.equal(repaired.breathingDepth, 40);
  assert.equal(repaired.drift, false);
  assert.equal(repaired.driftAmount, 20);
  assert.equal(repaired.driftSpeed, 5);
  assert.equal(repaired.brightnessVariation, 100);
  assert.equal(repaired.variationSpeed, 5);
  assert.equal(repaired.transitionMs, 1000);

  assert.equal(S.normaliseAttentionSpotlight(null), null);
  assert.equal(S.normaliseAttentionSpotlight([]), null);
  assert.equal(S.normaliseAttentionSpotlight("bad"), null);
  assert.equal(S.normaliseAttentionSpotlight({ ...defaults, enabled: "true" }), null);
  assert.equal(S.normaliseAttentionSpotlight({ ...defaults, mode: "follow" }), null);
  assert.equal(S.normaliseAttentionSpotlight({ ...defaults, shape: "square" }), null);
  assert.equal(S.normaliseAttentionSpotlight({ ...defaults, tint: "pink" }), null);
  assert.equal(S.normaliseAttentionSpotlight({ ...defaults, breathing: "yes" }), null);
  assert.equal(S.normaliseAttentionSpotlight({ ...defaults, x: 101 }), null);
  assert.equal(S.normaliseAttentionSpotlight({ ...defaults, lag: 301 }), null);
  assert.equal(S.normaliseAttentionSpotlight({ ...defaults, transitionMs: 1001 }), null);
  assert.equal(S.normaliseAttentionSpotlight({ ...defaults, extra: true }), null);
  const missing = { ...defaults };
  delete missing.radius;
  assert.equal(S.normaliseAttentionSpotlight(missing), null);
});

test("Attention Spotlight plan covers positioning, appearance, motion and reduced motion", () => {
  const env = createEnvironment();
  const S = loadShared(env);
  const width = 1280, height = 800;
  const off = S.spotlightPlan(S.spotlightDefaults(), width, height, 0, null, { reducedMotion: false });
  assert.equal(off.active, false);
  assert.equal(off.light.visible, false);
  assert.equal(off.shadow.visible, false);
  assert.equal(off.light.style.display, "none");
  assert.equal(off.shadow.style.display, "none");
  assert.equal(off.light.style.pointerEvents, "none");
  assert.equal(off.shadow.style.pointerEvents, "none");
  assert.equal(off.light.style.maskImage, "none");
  assert.equal(off.shadow.style.backgroundImage, "none");

  const defaults = { ...S.spotlightDefaults(), enabled: true };
  const center = S.spotlightPlan(defaults, width, height, 0, null, { reducedMotion: false });
  assert.equal(center.active, true);
  assert.equal(center.mode, "center");
  assert.equal(center.light.visible, true);
  assert.equal(center.shadow.visible, true);
  assert.equal(center.light.style.display, "block");
  assert.equal(center.shadow.style.display, "block");
  assert.equal(center.light.style.position, "absolute");
  assert.equal(center.light.style.inset, "0");
  assert.equal(center.light.style.pointerEvents, "none");
  assert.match(center.light.style.backdropFilter, /^brightness\(/);
  assert.match(center.light.style.maskImage, /^radial-gradient\(circle /);
  assert.match(center.shadow.style.backgroundImage, /^radial-gradient\(circle /);
  assert.equal(center.outerStop, 100);
  assert.ok(Math.abs(center.focus.x - width / 2) < 0.01);
  assert.ok(Math.abs(center.focus.y - height / 2) < 0.01);
  assert.ok(center.radiusPx > 0);

  // Optional offset from centre and fixed position + offset.
  const offset = S.spotlightPlan({ ...defaults, offsetX: 10, offsetY: -10 }, width, height, 0, null, {});
  assert.ok(Math.abs(offset.focus.x - width * 0.6) < 0.01);
  assert.ok(Math.abs(offset.focus.y - height * 0.4) < 0.01);
  const fixed = S.spotlightPlan({ ...defaults, mode: "fixed", x: 20, y: 30 }, width, height, 0, null, {});
  assert.ok(Math.abs(fixed.focus.x - width * 0.2) < 0.01);
  assert.ok(Math.abs(fixed.focus.y - height * 0.3) < 0.01);
  const fixedOffset = S.spotlightPlan({ ...defaults, mode: "fixed", x: 20, y: 30, offsetX: 10, offsetY: -10 }, width, height, 0, null, {});
  assert.ok(Math.abs(fixedOffset.focus.x - width * 0.3) < 0.01);
  assert.ok(Math.abs(fixedOffset.focus.y - height * 0.2) < 0.01);
  assert.deepEqual(
    plain(S.spotlightFixedFocus({ ...defaults, mode: "fixed", x: 20, y: 30, offsetX: 10, offsetY: -10 }, width, height)),
    plain(fixedOffset.focus)
  );

  // Cursor mode uses the supplied local pointer target and respects sensitivity/clamping.
  const cursor = { ...defaults, mode: "cursor", sensitivity: 100 };
  assert.deepEqual(plain(S.spotlightCursorTarget(cursor, width, height, 300, 200)), plain({ x: 300, y: 200 }));
  const doubled = S.spotlightCursorTarget({ ...cursor, sensitivity: 200 }, width, height, 300, 200);
  assert.deepEqual(plain(doubled), plain({
    x: Math.max(0, width / 2 + (300 - width / 2) * 2),
    y: Math.max(0, height / 2 + (200 - height / 2) * 2)
  }));
  const clamped = S.spotlightCursorTarget(cursor, width, height, -500, 99999);
  assert.deepEqual(plain(clamped), plain({ x: 0, y: height }));
  const cursorPlan = S.spotlightPlan(cursor, width, height, 0, { x: 300, y: 200 }, {});
  assert.deepEqual(plain(cursorPlan.focus), plain({ x: 300, y: 200 }));
  assert.deepEqual(plain(S.spotlightPlan(cursor, width, height, 0, null, {}).focus), plain({ x: width / 2, y: height / 2 }));
  assert.equal(S.spotlightSmoothingAlpha(0, 16), 1);
  const slow = S.spotlightSmoothingAlpha(90, 16);
  const fast = S.spotlightSmoothingAlpha(10, 16);
  assert.ok(slow >= 0 && slow < fast && fast <= 1);
  assert.ok(S.spotlightSmoothingAlpha(50, 32) > S.spotlightSmoothingAlpha(50, 8));

  // Shape, geometry, brightness, darkness, softness, falloff and tint.
  const ellipse = S.spotlightPlan({ ...defaults, shape: "ellipse", width: 60, height: 40 }, width, height, 0, null, {});
  assert.match(ellipse.light.style.maskImage, /^radial-gradient\(ellipse /);
  assert.ok(Math.abs(ellipse.radiusX - width * 60 / 200) < 0.01);
  assert.ok(Math.abs(ellipse.radiusY - height * 40 / 200) < 0.01);
  assert.ok(S.spotlightPlan({ ...defaults, radius: 70 }, width, height, 0, null, {}).radiusPx >
    S.spotlightPlan({ ...defaults, radius: 20 }, width, height, 0, null, {}).radiusPx);
  const bright = S.spotlightPlan({ ...defaults, brightness: 90 }, width, height, 0, null, {});
  const dim = S.spotlightPlan({ ...defaults, brightness: 10 }, width, height, 0, null, {});
  assert.notEqual(bright.light.style.backdropFilter, dim.light.style.backdropFilter);
  const darkOff = S.spotlightPlan({ ...defaults, darkness: 0 }, width, height, 0, null, {});
  assert.equal(darkOff.shadow.visible, false);
  assert.equal(darkOff.shadow.style.display, "none");
  const brightOff = S.spotlightPlan({ ...defaults, brightness: 0 }, width, height, 0, null, {});
  assert.equal(brightOff.light.visible, false);
  const tintOnly = S.spotlightPlan({ ...defaults, brightness: 0, tintEnabled: true, tintOpacity: 80 }, width, height, 0, null, {});
  assert.equal(tintOnly.light.visible, true);
  assert.match(tintOnly.light.style.backgroundColor, /^rgba\(/);
  assert.equal(tintOnly.light.style.backdropFilter, "none");
  const soft = S.spotlightPlan({ ...defaults, softness: 90 }, width, height, 0, null, {});
  const hard = S.spotlightPlan({ ...defaults, softness: 0 }, width, height, 0, null, {});
  assert.ok(soft.innerStop < hard.innerStop, "softness widens the transition");
  assert.notEqual(soft.light.style.maskImage, hard.light.style.maskImage);
  const falloffHigh = S.spotlightPlan({ ...defaults, falloff: 100 }, width, height, 0, null, {});
  const falloffLow = S.spotlightPlan({ ...defaults, falloff: 0 }, width, height, 0, null, {});
  assert.notEqual(falloffHigh.midStop, falloffLow.midStop);
  assert.notEqual(falloffHigh.light.style.maskImage, falloffLow.light.style.maskImage);

  // Animation: breathing, drift and brightness variation; reduced motion freezes all.
  const breathing = { ...defaults, breathing: true, breathingDepth: 35, radius: 30 };
  const breathA = S.spotlightPlan(breathing, width, height, 0, null, { reducedMotion: false });
  const breathB = S.spotlightPlan(breathing, width, height, 1100, null, { reducedMotion: false });
  assert.equal(breathA.animated, true);
  assert.notEqual(breathA.radiusPx, breathB.radiusPx);
  const breathReducedA = S.spotlightPlan(breathing, width, height, 0, null, { reducedMotion: true });
  const breathReducedB = S.spotlightPlan(breathing, width, height, 1500, null, { reducedMotion: true });
  assert.equal(breathReducedA.animated, false);
  assert.equal(breathReducedA.radiusPx, breathReducedB.radiusPx);
  assert.equal(breathReducedA.light.style.maskImage, breathReducedB.light.style.maskImage);

  const drift = { ...defaults, drift: true, driftAmount: 8, driftSpeed: 60 };
  const driftA = S.spotlightPlan(drift, width, height, 0, null, { reducedMotion: false });
  const driftB = S.spotlightPlan(drift, width, height, 1600, null, { reducedMotion: false });
  assert.equal(driftA.animated, true);
  assert.notEqual(driftA.focus.x, driftB.focus.x);
  const driftReducedA = S.spotlightPlan(drift, width, height, 0, null, { reducedMotion: true });
  const driftReducedB = S.spotlightPlan(drift, width, height, 1600, null, { reducedMotion: true });
  assert.equal(driftReducedA.animated, false);
  assert.deepEqual(plain(driftReducedA.focus), plain(driftReducedB.focus));

  const variation = { ...defaults, brightnessVariation: 80, variationSpeed: 60 };
  const varA = S.spotlightPlan(variation, width, height, 0, null, { reducedMotion: false });
  const varB = S.spotlightPlan(variation, width, height, 1300, null, { reducedMotion: false });
  assert.equal(varA.animated, true);
  assert.notEqual(varA.light.style.backdropFilter, varB.light.style.backdropFilter);
  const varReducedA = S.spotlightPlan(variation, width, height, 0, null, { reducedMotion: true });
  const varReducedB = S.spotlightPlan(variation, width, height, 1300, null, { reducedMotion: true });
  assert.equal(varReducedA.animated, false);
  assert.equal(varReducedA.light.style.backdropFilter, varReducedB.light.style.backdropFilter);
});

// ---------------------------------------------------------------------------
// Puppet executor
// ---------------------------------------------------------------------------

test("Attention Spotlight executor renders, updates, follows the local pointer and cleans up", () => {
  const env = loadExecutorEnv(["attention-spotlight"]);
  const S = env.shared;
  assert.ok(env.commands.has("attention-spotlight.set"));
  assert.ok(env.commands.has("attention-spotlight.clear"));
  assert.ok(env.commands.has("attention-spotlight.get"));
  assert.equal(env.commands.get("attention-spotlight.set").metadata.controlId, "attention-spotlight");
  assert.equal(env.commands.get("attention-spotlight.set").metadata.action, "set");
  assert.equal(env.commands.get("attention-spotlight.clear").metadata.action, "clear");
  assert.equal(env.commands.get("attention-spotlight.get").metadata.action, "get");
  assert.ok(env.commands.get("attention-spotlight.set").metadata.defaultPayload);

  const base = S.spotlightDefaults();
  assert.equal(env.call("attention-spotlight.get").enabled, false);
  const disabled = env.call("attention-spotlight.set", plain({ ...base, enabled: false }));
  assert.equal(disabled.enabled, false);
  assert.equal(env.roots().length, 0);

  const set = overrides => env.call("attention-spotlight.set", plain({ ...base, ...overrides }));
  const enabled = set({ enabled: true, transitionMs: 0 });
  assert.equal(enabled.enabled, true);
  assert.equal(env.roots().length, 1);
  const first = env.layers();
  assert.equal(first.root.style.pointerEvents, "none");
  assert.equal(String(first.root.style.zIndex), String(env.window.PuppetClientLayers.SPOTLIGHT || 2147482900));
  assert.ok(first.light && first.shadow, "light and shadow layers mount");
  assert.equal(first.light.style.pointerEvents, "none");
  assert.equal(first.shadow.style.pointerEvents, "none");
  assert.match(first.light.style.backdropFilter, /^brightness\(/);
  const firstMask = first.light.style.maskImage;
  const firstShadow = first.shadow.style.backgroundImage;
  assert.match(firstMask, /^radial-gradient\(circle /);
  assert.match(firstShadow, /^radial-gradient\(circle /);
  assert.equal((env.listeners.pointermove || []).length, 0, "center mode never tracks the pointer");

  // Updates reuse the same root and layer nodes.
  const updated = set({
    enabled: true, mode: "fixed", x: 20, y: 30, offsetX: 10, shape: "ellipse",
    width: 60, height: 40, brightness: 80, darkness: 60, softness: 20, falloff: 80,
    tintEnabled: true, tint: "#ff88cc", transitionMs: 0
  });
  assert.equal(updated.mode, "fixed");
  assert.equal(env.roots().length, 1);
  const second = env.layers();
  assert.equal(second.root, first.root, "root is reused");
  assert.equal(second.light, first.light, "light layer is reused");
  assert.equal(second.shadow, first.shadow, "shadow layer is reused");
  assert.match(second.light.style.maskImage, /^radial-gradient\(ellipse /);
  assert.match(second.light.style.backgroundColor, /^rgba\(/);
  assert.notEqual(second.light.style.maskImage, firstMask);
  assert.notEqual(second.shadow.style.backgroundImage, firstShadow);

  // Cursor mode tracks the Puppet's local pointer passively, with optional lag.
  const cursor = set({ enabled: true, mode: "cursor", sensitivity: 100, smoothing: 0, lag: 0, transitionMs: 0 });
  assert.equal(cursor.mode, "cursor");
  assert.equal((env.listeners.pointermove || []).length, 1);
  assert.equal(env.roots().length, 1);
  const beforeMask = env.layers().light.style.maskImage;
  let prevented = false;
  env.window.dispatch("pointermove", {
    clientX: 200, clientY: 150,
    preventDefault() { prevented = true; }
  });
  assert.equal(prevented, false, "pointer handling never blocks game input");
  const afterMask = env.layers().light.style.maskImage;
  assert.notEqual(afterMask, beforeMask, "cursor movement changes the spotlight focus");

  set({ enabled: true, mode: "cursor", sensitivity: 100, smoothing: 100, lag: 120, transitionMs: 0 });
  const beforeLag = env.layers().light.style.maskImage;
  env.window.dispatch("pointermove", { clientX: 900, clientY: 600 });
  assert.equal(env.layers().light.style.maskImage, beforeLag, "lag holds the previous focus until the timer fires");
  env.clock.advance(150);
  for (let i = 0; i < 10; i += 1) {
    env.clock.advance(60);
    env.clock.runRaf(env.clock.now());
  }
  assert.notEqual(env.layers().light.style.maskImage, beforeLag, "lag timer applies the new focus");

  // Leaving cursor mode removes the pointer listener but keeps the effect.
  set({ enabled: true, mode: "center", transitionMs: 0 });
  assert.equal((env.listeners.pointermove || []).length, 0);
  assert.equal(env.roots().length, 1);

  // Invalid payloads fail closed and leave the live effect untouched.
  assert.throws(() => env.call("attention-spotlight.set", { ...base, enabled: true, radius: 900 }), /invalid|settings/i);
  assert.equal(env.roots().length, 1);

  // Exit fade, re-enable during fade and stale exit timer protection.
  set({ enabled: true, mode: "center", transitionMs: 300 });
  set({ enabled: false, transitionMs: 300 });
  assert.equal(env.roots().length, 1, "root stays during fade-out");
  assert.equal((env.listeners.resize || []).length, 0, "fade detaches resize listener");
  env.clock.advance(350);
  assert.equal(env.roots().length, 0, "fade timer removes the root");
  assert.equal(env.clock.pending(), 0);

  set({ enabled: true, mode: "center", transitionMs: 300 });
  assert.equal((env.listeners.resize || []).length, 1);
  assert.equal((env.document.listeners.visibilitychange || []).length, 1);
  set({ enabled: false, transitionMs: 300 });
  assert.equal((env.listeners.resize || []).length, 0);
  assert.equal((env.document.listeners.visibilitychange || []).length, 0);
  set({ enabled: true, mode: "center", transitionMs: 0 });
  assert.equal((env.listeners.resize || []).length, 1, "re-enable restores resize listener");
  assert.equal((env.document.listeners.visibilitychange || []).length, 1, "re-enable restores visibility listener");
  env.clock.advance(350);
  assert.equal(env.roots().length, 1, "stale exit timer cannot remove a re-enabled root");
  assert.equal(env.clock.pending(), 0, "re-enable clears the stale exit timer");

  // Animated modes schedule frames; clear and cleanup remove every resource.
  set({ enabled: true, breathing: true, drift: true, brightnessVariation: 60, transitionMs: 0 });
  assert.ok(env.clock.rafs.size > 0 || env.clock.pending() > 0, "animated spotlight schedules frames");
  env.clock.runRaf(env.clock.now());
  env.clock.advance(120);
  env.clock.runRaf(env.clock.now());
  env.call("attention-spotlight.clear", {});
  assert.equal(env.roots().length, 0);
  assert.equal(env.clock.pending(), 0, "clear cancels timers and animation frames");

  set({ enabled: true, mode: "cursor", smoothing: 60, transitionMs: 0 });
  env.window.dispatch("pointermove", { clientX: 400, clientY: 300 });
  env.cleanupAll();
  assert.equal((env.listeners.pointermove || []).length, 0, "cleanup removes pointer listeners");
  assert.equal((env.listeners.resize || []).length, 0, "cleanup removes resize listeners");
  assert.equal(env.roots().length, 0);
  assert.equal(env.clock.pending(), 0, "cleanup removes timers and animation frames");
  assert.equal(env.commands.size, 0, "cleanup unregisters every command");

  // Reconnect/re-install does not duplicate layers or listeners.
  env.install("attention-spotlight");
  assert.equal(env.roots().length, 0);
  set({ enabled: true, mode: "cursor", smoothing: 0, transitionMs: 0 });
  assert.equal(env.roots().length, 1);
  assert.equal((env.listeners.pointermove || []).length, 1, "re-install adds exactly one pointer listener");
  env.cleanupAll();
  assert.equal(env.roots().length, 0);
  assert.equal(env.clock.pending(), 0);
});

test("Attention Spotlight executor honors prefers-reduced-motion live changes", () => {
  const env = loadExecutorEnv(["attention-spotlight"], { reducedMotion: true });
  const S = env.shared;
  const payload = plain({
    ...S.spotlightDefaults(), enabled: true, breathing: true, drift: true,
    brightnessVariation: 80, transitionMs: 0
  });
  env.call("attention-spotlight.set", payload);
  assert.equal(env.roots().length, 1);
  assert.equal(env.clock.rafs.size, 0, "reduced motion does not start an animation loop");
  const stable = env.layers().light.style.maskImage;

  // Turning reduced motion off resumes animation.
  env.matchMediaResult.matches = false;
  for (const handler of [...(env.mediaListeners.change || [])]) handler({ matches: false });
  assert.ok(env.clock.rafs.size > 0 || env.clock.pending() > 0, "animation resumes when reduced motion turns off");
  env.clock.runRaf(env.clock.now());
  env.clock.advance(500);
  env.clock.runRaf(env.clock.now());
  assert.notEqual(env.layers().light.style.maskImage, stable, "frames update the spotlight when motion is allowed");
  env.cleanupAll();
  assert.equal(env.clock.pending(), 0);
});

// ---------------------------------------------------------------------------
// Control workspace
// ---------------------------------------------------------------------------

test("Attention Spotlight control keeps exact metadata, previews live, persists and ignores stale responses", () => {
  const env = loadControlEnv();
  const registration = env.registration;
  assert.ok(registration, "control must register");
  assert.equal(registration.id, "attention-spotlight");
  assert.equal(registration.title, "Attention Spotlight");
  assert.equal(registration.description, "Illuminate a focused region while the surrounding screen darkens.");
  assert.deepEqual(plain(registration.keywords), [
    "attention", "spotlight", "light", "illuminate", "focus",
    "cursor", "follow", "dark", "screen", "visual", "effect"
  ]);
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
    getControlStatus() {
      return { status: "none", label: "Not set", enabled: false, revision: 0, applied: false, pending: false, error: null };
    },
    getLibrary() { return null; },
    setLibrary() { return null; },
    setStatus() {}
  };

  const workspace = env.document.createElement("div");
  env.document.body.append(workspace);
  let cleanup;
  assert.doesNotThrow(() => { cleanup = registration.mount(controlContext, workspace); });
  assert.equal(typeof cleanup, "function");

  const root = findElements(workspace, node => hasClass(node, "pc-attention-spotlight-control"))[0];
  assert.ok(root, "workspace root is rendered");
  const stage = findElements(root, node => hasClass(node, "ve-preview-stage"))[0];
  assert.ok(stage, "preview stage is rendered");
  const previewLight = findElements(root, node => node.id === "pc-attention-spotlight-preview-light")[0];
  const previewShadow = findElements(root, node => node.id === "pc-attention-spotlight-preview-shadow")[0];
  assert.ok(previewLight && previewShadow, "preview layers are rendered");
  assert.equal(hasClass(previewLight, "ve-spotlight-light"), true);
  assert.equal(hasClass(previewShadow, "ve-spotlight-shadow"), true);
  assert.equal(previewLight.style.pointerEvents, "none");
  assert.equal(previewShadow.style.pointerEvents, "none");
  assert.equal(previewLight.style.display, "block", "preview demonstrates the configured effect while inactive");
  assert.match(previewLight.style.backdropFilter, /^brightness\(/);
  assert.match(previewShadow.style.backgroundImage, /^radial-gradient\(/);
  const focusNode = findElements(root, node => hasClass(node, "ve-preview-focus"))[0];
  assert.ok(focusNode, "preview focal marker is rendered");
  assert.equal(focusNode.style.left, "220px");

  const enableToggle = findByAriaLabel(root, "Enable Attention Spotlight");
  assert.ok(enableToggle, "activation toggle is rendered");
  enableToggle.checked = true;
  enableToggle.dispatch("change");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].command, "attention-spotlight.set");
  assert.equal(sent[0].payload.enabled, true);
  assert.equal(sent[0].participantId, "2");
  assert.equal(settings["2:state"].enabled, true);
  const statusNode = findElements(root, node => hasClass(node, "ve-status"))[0];
  assert.match(statusNode.textContent, /Applying Attention Spotlight/i);

  // Live slider input updates the preview; change sends and saves.
  const radiusRange = findByAriaLabel(root, "Spotlight radius percent");
  assert.ok(radiusRange, "radius slider is rendered");
  const beforeMask = previewLight.style.maskImage;
  radiusRange.value = "60";
  radiusRange.dispatch("input");
  assert.notEqual(previewLight.style.maskImage, beforeMask, "slider input updates the preview immediately");
  assert.equal(sent.length, 1, "slider input does not send until change");
  radiusRange.dispatch("change");
  assert.equal(sent.length, 2);
  assert.equal(sent[1].payload.radius, 60);
  assert.equal(settings["2:state"].radius, 60);
  const radiusNumber = findByAriaLabel(root, "Spotlight radius percent value");
  assert.equal(String(radiusNumber.value), "60");

  // Shape switch updates contextual controls, preview and sends.
  const ellipseButton = findElements(root, node => node.tagName === "BUTTON" && node.textContent === "Elliptical")[0];
  assert.ok(ellipseButton, "elliptical shape button is rendered");
  ellipseButton.click();
  assert.equal(sent.length, 3);
  assert.equal(sent[2].payload.shape, "ellipse");
  assert.match(previewLight.style.maskImage, /^radial-gradient\(ellipse /);
  const hiddenRadiusStack = findElements(root, node =>
    hasClass(node, "ve-stack") && node.style.display === "none" &&
    node.textContent.includes("Spotlight radius"));
  assert.ok(hiddenRadiusStack.length >= 1, "ellipse hides the circle-only radius slider");

  // Cursor mode preview follows local pointer movement without sending coordinates.
  const cursorButton = findElements(root, node => node.tagName === "BUTTON" && node.textContent === "Cursor following")[0];
  assert.ok(cursorButton, "cursor mode button is rendered");
  cursorButton.click();
  assert.equal(sent.length, 4);
  assert.equal(sent[3].payload.mode, "cursor");
  const focusBefore = focusNode.style.left;
  stage.dispatch("pointermove", { clientX: 120, clientY: 90 });
  for (let i = 0; i < 6; i += 1) {
    env.clock.advance(45);
    env.clock.runRaf(env.clock.now());
  }
  assert.notEqual(focusNode.style.left, focusBefore, "preview focal marker follows the local pointer");
  assert.equal(sent.length, 4, "pointer movement never sends commands");

  // Confirmed response applies; stale and unsolicited responses are ignored.
  const lastSentIndex = sent.length;
  responseHandler({
    from: "2", command: "attention-spotlight.set", requestId: "req-unsolicited",
    status: "ok", result: plain({ ...sent[lastSentIndex - 1].payload, enabled: false })
  });
  assert.match(statusNode.textContent, /Applying Attention Spotlight/i, "unsolicited response is ignored");
  responseHandler({
    from: "3", command: "attention-spotlight.set", requestId: "req-" + lastSentIndex,
    status: "ok", result: plain({ ...sent[lastSentIndex - 1].payload, enabled: false })
  });
  assert.match(statusNode.textContent, /Applying Attention Spotlight/i, "wrong-sender response is ignored");
  responseHandler({
    from: "2", command: "attention-spotlight.set", requestId: "req-" + lastSentIndex,
    status: "ok", result: plain(sent[lastSentIndex - 1].payload), controlRevision: 1
  });
  assert.match(statusNode.textContent, /Puppet confirmed: Attention Spotlight is active/i);
  assert.equal(settings["2:state"].mode, "cursor");

  // Unmount removes listeners, DOM and timers; remount restores saved settings.
  cleanup();
  assert.equal(workspace.children.length, 0, "cleanup removes the workspace DOM");
  assert.equal(responseHandler, null);
  assert.equal(selectionHandler, null);
  assert.equal(participantHandler, null);
  assert.equal(env.clock.pending(), 0, "cleanup leaves no timers or animation frames");
  assert.equal((env.listeners.resize || []).length, 0, "cleanup removes resize listener");
  assert.equal((env.document.listeners.visibilitychange || []).length, 0, "cleanup removes visibility listener");

  const workspace2 = env.document.createElement("div");
  env.document.body.append(workspace2);
  let cleanup2;
  assert.doesNotThrow(() => { cleanup2 = registration.mount(controlContext, workspace2); });
  const restoredToggle = findByAriaLabel(workspace2, "Enable Attention Spotlight");
  assert.equal(restoredToggle.checked, true, "saved enabled state is restored");
  const restoredRadius = findByAriaLabel(workspace2, "Spotlight radius percent");
  assert.equal(String(restoredRadius.value), "60", "saved radius is restored");
  cleanup2();
  assert.equal(env.clock.pending(), 0);
});
