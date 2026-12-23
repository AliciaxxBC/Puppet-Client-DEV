"use strict";

// Focused performance regression coverage for Tunnel Vision cursor tracking
// (the cursor-following visual effect that replaced the removed Attention
// Spotlight). Verifies that rapid pointer movement is coalesced to the latest
// position with at most one scheduled frame, that the shared plan runs at most
// once per frame, that idle/hidden/reduced-motion states do no extra work, and
// that every timer/listener/frame is cleaned up.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const plain = value => JSON.parse(JSON.stringify(value));

const sharedSource = read("Features/Visual-Effects-Shared.js");
const tunnelSource = read("Features/Executors/Tunnel-Vision.js");

function makeStyle() {
  const store = Object.create(null);
  store.setProperty = function setProperty(name, value) { this[String(name)] = String(value); };
  store.getPropertyValue = function getPropertyValue(name) {
    return this[String(name)] === undefined ? "" : String(this[String(name)]);
  };
  const stats = { writes: 0 };
  const style = new Proxy(store, {
    set(target, prop, value) {
      if (typeof prop === "string") stats.writes += 1;
      target[prop] = value;
      return true;
    }
  });
  return { style, stats };
}

class FakeElement {
  constructor(tag, document) {
    this.tagName = String(tag || "").toUpperCase();
    this.ownerDocument = document || null;
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this.dataset = {};
    const made = makeStyle();
    this.style = made.style;
    this.styleStats = made.stats;
    this.listeners = {};
    this.className = "";
    this.id = "";
    this.hidden = false;
    this.disabled = false;
    this.type = "";
    this.value = "";
  }
  setAttribute(name, value) {
    this.attributes[String(name)] = String(value);
    if (name === "id") this.id = String(value);
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, String(name))
      ? this.attributes[String(name)] : null;
  }
  addEventListener(type, handler) {
    if (typeof handler === "function") (this.listeners[type] ||= []).push(handler);
  }
  removeEventListener(type, handler) {
    if (this.listeners[type]) this.listeners[type] = this.listeners[type].filter(item => item !== handler);
  }
  appendChild(node) {
    if (!node) return node;
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    this.children.push(node);
    return node;
  }
  append(...nodes) { for (const node of nodes) this.appendChild(node); }
  removeChild(node) {
    const index = this.children.indexOf(node);
    if (index >= 0) this.children.splice(index, 1);
    if (node) node.parentNode = null;
    return node;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
}

function walk(node, visit) {
  if (!node || typeof node !== "object") return;
  visit(node);
  for (const child of node.children || []) walk(child, visit);
}

function findById(document, id) {
  let found = null;
  walk(document.documentElement, node => { if (!found && node.id === id) found = node; });
  return found;
}

function createClock() {
  let now = 1000;
  let nextId = 0;
  const timers = new Map();
  const rafs = new Map();
  function setTimeoutFn(fn, delay) {
    const id = ++nextId;
    timers.set(id, { fn, at: now + Math.max(0, Number(delay) || 0) });
    return id;
  }
  function clearTimeoutFn(id) { timers.delete(id); }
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
      const due = [...timers.entries()].filter(([, item]) => item.at <= target)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, item] = due;
      timers.delete(id);
      now = item.at;
      item.fn();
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
    timers,
    rafs,
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimeoutFn,
    requestAnimationFrame: requestAnimationFrameFn,
    cancelAnimationFrame: cancelAnimationFrameFn,
    advance,
    runRaf,
    pending: () => timers.size + rafs.size
  };
}

function createExecutorEnv(options = {}) {
  const doc = {
    visibilityState: "visible",
    listeners: {},
    createElement(tag) { return new FakeElement(tag, doc); },
    addEventListener(type, handler) { (doc.listeners[type] ||= []).push(handler); },
    removeEventListener(type, handler) {
      if (doc.listeners[type]) doc.listeners[type] = doc.listeners[type].filter(item => item !== handler);
    },
    dispatch(type, values = {}) {
      const event = { type, target: doc, ...values };
      for (const handler of [...(doc.listeners[type] || [])]) handler(event);
    }
  };
  doc.documentElement = new FakeElement("html", doc);
  doc.head = new FakeElement("head", doc);
  doc.body = new FakeElement("body", doc);
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);

  const clock = createClock();
  const windowListeners = {};
  const mediaListeners = {};
  const media = {
    matches: options.reducedMotion === true,
    addEventListener(type, handler) { (mediaListeners[type] ||= []).push(handler); },
    removeEventListener(type, handler) {
      if (mediaListeners[type]) mediaListeners[type] = mediaListeners[type].filter(item => item !== handler);
    }
  };
  const logger = { info() {}, warn() {}, error() {}, log() {} };
  const window = {
    document: doc,
    console: logger,
    innerWidth: 1280,
    innerHeight: 800,
    performance: { now: () => clock.now() },
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    requestAnimationFrame: clock.requestAnimationFrame,
    cancelAnimationFrame: clock.cancelAnimationFrame,
    addEventListener(type, handler, opts) { (windowListeners[type] ||= []).push({ handler, opts }); },
    removeEventListener(type, handler) {
      if (windowListeners[type]) {
        windowListeners[type] = windowListeners[type].filter(item => item.handler !== handler);
      }
    },
    dispatch(type, values = {}) {
      const event = { type, target: window, preventDefault() {}, ...values };
      for (const item of [...(windowListeners[type] || [])]) item.handler(event);
      return event;
    },
    matchMedia() { return media; }
  };
  window.window = window;
  const context = vm.createContext({
    window,
    document: doc,
    console: logger,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    requestAnimationFrame: clock.requestAnimationFrame,
    cancelAnimationFrame: clock.cancelAnimationFrame,
    performance: window.performance,
    Date,
    Math
  });

  vm.runInContext(sharedSource, context, { filename: "Features/Visual-Effects-Shared.js" });
  const shared = window.PuppetClientVisualEffectsShared;
  assert.ok(shared, "shared visual effects model loads");

  const counters = { plan: 0, target: 0, targetCoords: null };
  window.PuppetClientVisualEffectsShared = {
    ...shared,
    tunnelVisionPlan(...args) {
      counters.plan += 1;
      return shared.tunnelVisionPlan(...args);
    },
    tunnelVisionCursorTarget(...args) {
      counters.target += 1;
      counters.targetCoords = [args[3], args[4]];
      return shared.tunnelVisionCursorTarget(...args);
    }
  };

  const modules = new Map();
  window.PuppetClientPuppetFeatures = {
    registerModule(definition) { modules.set(definition.id, definition); return () => modules.delete(definition.id); },
    unregisterModule(id) { modules.delete(id); }
  };
  vm.runInContext(tunnelSource, context, { filename: "Features/Executors/Tunnel-Vision.js" });

  const commands = new Map();
  const puppet = {
    id: "1",
    registerCommand(name, handler, metadata = {}) {
      commands.set(name, { handler, metadata });
      return () => commands.delete(name);
    },
    setControlApplied() {}
  };
  let cleanup = null;
  const base = plain(shared.tunnelVisionDefaults());
  const env = {
    install() {
      const definition = modules.get("tunnel-vision");
      assert.ok(definition, "Tunnel Vision executor module is registered");
      cleanup = definition.register(puppet);
      assert.equal(typeof cleanup, "function");
      return cleanup;
    },
    cleanupAll() {
      if (cleanup) cleanup();
      cleanup = null;
    },
    window,
    document: doc,
    clock,
    shared,
    counters,
    commands,
    media,
    windowListeners,
    base,
    set(overrides = {}) {
      const entry = commands.get("tunnel-vision.set");
      assert.ok(entry, "tunnel-vision.set command is registered");
      return entry.handler(plain({ ...base, ...overrides }), { isRestore: false });
    },
    pointer(x, y) {
      return window.dispatch("pointermove", { clientX: x, clientY: y });
    },
    resetCounters() {
      counters.plan = 0;
      counters.target = 0;
      counters.targetCoords = null;
    },
    mask() { return findById(doc, "pc-ve-tunnel-mask"); },
    blur() { return findById(doc, "pc-ve-focus-blur"); },
    pointerListeners() { return windowListeners.pointermove || []; },
    setVisibility(state) {
      doc.visibilityState = state;
      doc.dispatch("visibilitychange");
    }
  };
  return env;
}

test("cursor tracking coalesces rapid pointer events into one frame and one plan call", () => {
  const env = createExecutorEnv();
  env.install();
  env.set({ enabled: true, mode: "cursor", sensitivity: 100, smoothing: 0, lag: 0, transitionMs: 0 });
  const mask = env.mask();
  assert.ok(mask);
  assert.equal(env.pointerListeners().length, 1, "cursor mode attaches one pointermove listener");
  assert.equal(env.pointerListeners()[0].opts && env.pointerListeners()[0].opts.passive, true,
    "pointer listener is passive");
  const before = mask.style.backgroundImage;

  env.resetCounters();
  for (let index = 0; index < 100; index += 1) {
    env.pointer(index + 1, index + 2);
  }
  assert.equal(env.counters.target, 0, "pointer events do not compute targets or plans");
  assert.equal(env.counters.plan, 0, "no plan work happens inside pointer events");
  assert.equal(env.clock.rafs.size, 1, "100 pointer events schedule exactly one animation frame");

  env.clock.runRaf(env.clock.now() + 16);
  assert.equal(env.counters.target, 1, "the latest pointer position is converted once");
  assert.deepEqual(env.counters.targetCoords, [100, 101], "the last pointer position wins");
  assert.equal(env.counters.plan, 1, "one shared plan computation renders the frame");
  assert.equal(env.clock.rafs.size, 0, "no loop remains after an unsmoothed cursor update");
  assert.notEqual(mask.style.backgroundImage, before);
  assert.match(mask.style.backgroundImage, /at 100\.00px 101\.00px/);
  env.cleanupAll();
  assert.equal(env.clock.pending(), 0);
});

test("smoothed cursor movement uses one plan per frame and stops when settled", () => {
  const env = createExecutorEnv();
  env.install();
  env.set({ enabled: true, mode: "cursor", sensitivity: 100, smoothing: 60, lag: 0, transitionMs: 0 });
  const mask = env.mask();
  env.resetCounters();

  for (let index = 0; index < 40; index += 1) {
    env.pointer(200 + index * 15, 150 + index * 10);
  }
  assert.equal(env.counters.plan, 0, "no plan work during the pointer burst");
  assert.equal(env.clock.rafs.size, 1, "the burst waits for one animation frame");

  let frames = 0;
  let lastX = 200 + 39 * 15;
  let lastY = 150 + 39 * 10;
  while (env.clock.rafs.size > 0 && frames < 600) {
    frames += 1;
    env.clock.advance(16);
    env.clock.runRaf(env.clock.now());
  }
  assert.ok(frames > 1 && frames < 600, "smoothing runs for a bounded number of frames");
  assert.equal(env.counters.plan, frames, "each rendered cursor frame plans exactly once");
  assert.equal(env.counters.target, 1, "the target is computed from one coalesced pointer update");
  assert.equal(env.clock.rafs.size, 0, "the animation loop stops when the focus settles");
  assert.equal(env.clock.timers.size, 0, "no timers leak while stopping the loop");
  const expected = env.shared.tunnelVisionPlan(
    plain({ ...env.base, enabled: true, mode: "cursor", sensitivity: 100, smoothing: 60, lag: 0, transitionMs: 0 }),
    1280, 800, 0, { x: lastX, y: lastY }, { reducedMotion: false }
  );
  assert.equal(mask.style.backgroundImage, expected.style.backgroundImage,
    "the settled focus matches the final pointer target");
  env.cleanupAll();
  assert.equal(env.clock.pending(), 0);
});

test("cursor lag keeps one throttled timer and applies the latest pointer position", () => {
  const env = createExecutorEnv();
  env.install();
  env.set({ enabled: true, mode: "cursor", sensitivity: 100, smoothing: 0, lag: 120, transitionMs: 0 });
  const mask = env.mask();
  env.resetCounters();

  for (let index = 0; index < 25; index += 1) {
    env.pointer(300 + index * 4, 200 + index * 3);
  }
  assert.equal(env.clock.timers.size, 1, "rapid movement keeps a single lag timer");
  assert.equal(env.clock.rafs.size, 0, "lag does not schedule frames per pointer event");
  assert.equal(env.counters.plan, 0);
  assert.equal(env.counters.target, 0);

  env.clock.advance(119);
  assert.equal(env.clock.timers.size, 1);
  assert.equal(env.clock.rafs.size, 0, "the lag timer has not fired early");
  env.clock.advance(1);
  assert.equal(env.clock.timers.size, 0, "lag timer clears after firing");
  assert.equal(env.clock.rafs.size, 1, "lag timer schedules one coalesced frame");
  env.clock.runRaf(env.clock.now() + 16);
  assert.equal(env.counters.target, 1);
  assert.deepEqual(env.counters.targetCoords, [300 + 24 * 4, 200 + 24 * 3]);
  assert.equal(env.counters.plan, 1);
  assert.match(mask.style.backgroundImage, /at 396\.00px 272\.00px/);
  env.cleanupAll();
  assert.equal(env.clock.pending(), 0);
});

test("hidden documents pause pointer work and resuming renders the latest pointer once", () => {
  const env = createExecutorEnv();
  env.install();
  env.set({ enabled: true, mode: "cursor", sensitivity: 100, smoothing: 0, lag: 0, transitionMs: 0 });
  const mask = env.mask();
  env.resetCounters();

  env.setVisibility("hidden");
  for (let index = 0; index < 20; index += 1) env.pointer(50 + index, 60 + index);
  assert.equal(env.clock.rafs.size, 0, "hidden documents schedule no cursor frames");
  assert.equal(env.counters.plan, 0);
  assert.equal(env.counters.target, 0);

  env.setVisibility("visible");
  assert.equal(env.counters.target, 1, "the latest pointer is applied on resume");
  assert.equal(env.counters.plan, 1, "resuming renders once");
  assert.equal(env.clock.rafs.size, 0, "no loop starts for an unsmoothed update");
  assert.match(mask.style.backgroundImage, /at 69\.00px 79\.00px/);
  env.cleanupAll();
});

test("reduced motion snaps once per frame without starting an animation loop", () => {
  const env = createExecutorEnv({ reducedMotion: true });
  env.install();
  env.set({ enabled: true, mode: "cursor", sensitivity: 100, smoothing: 80, lag: 0, transitionMs: 0 });
  env.resetCounters();
  for (let index = 0; index < 30; index += 1) env.pointer(400 + index, 300 + index);
  assert.equal(env.clock.rafs.size, 1);
  assert.equal(env.counters.plan, 0);
  env.clock.runRaf(env.clock.now() + 16);
  assert.equal(env.counters.target, 1);
  assert.equal(env.counters.plan, 1);
  assert.equal(env.clock.rafs.size, 0, "reduced motion never keeps a loop alive");
  assert.equal(env.clock.timers.size, 0);
  env.cleanupAll();
  assert.equal(env.clock.pending(), 0);
});

test("identical style renders skip unchanged style writes", () => {
  const env = createExecutorEnv();
  env.install();
  const config = { enabled: true, mode: "fixed", transitionMs: 0, breathing: false };
  env.set(config);
  const mask = env.mask();
  assert.ok(mask.styleStats.writes > 0, "the first render writes the mask style");
  const before = mask.style.backgroundImage;
  mask.styleStats.writes = 0;
  env.set(config);
  assert.equal(mask.styleStats.writes, 0, "an identical plan writes no mask style properties");
  assert.equal(mask.style.backgroundImage, before);
  env.cleanupAll();
});

test("cleanup removes pointer listeners, pending frames and lag timers", () => {
  const env = createExecutorEnv();
  env.install();
  env.set({ enabled: true, mode: "cursor", sensitivity: 100, smoothing: 50, lag: 0, transitionMs: 0 });
  env.pointer(700, 500);
  assert.equal(env.clock.rafs.size, 1, "a pointer frame is pending before cleanup");
  env.cleanupAll();
  assert.equal(env.pointerListeners().length, 0, "cleanup removes the pointer listener");
  assert.equal(env.clock.pending(), 0, "cleanup cancels pending frames");

  env.install();
  env.set({ enabled: true, mode: "cursor", sensitivity: 100, smoothing: 50, lag: 250, transitionMs: 0 });
  env.pointer(700, 500);
  assert.equal(env.clock.timers.size, 1, "a lag timer is pending before cleanup");
  env.cleanupAll();
  assert.equal(env.clock.pending(), 0, "cleanup clears the lag timer");
});

test("Tunnel Vision cursor tracking keeps the cursor hot path small and event-driven", () => {
  assert.equal(/\bsetInterval\s*\(/.test(tunnelSource), false, "no polling interval");
  assert.equal(/\bMutationObserver\b/.test(tunnelSource), false, "no mutation observer");
  assert.equal(/\bplanNeedsLoop\b/.test(tunnelSource), false, "no duplicate plan probe remains");
  assert.equal(/\bpendingCursor\b/.test(tunnelSource), false, "no per-event target object remains");
  const pointerHandler = tunnelSource.slice(
    tunnelSource.indexOf("function onPointerMove(event)"),
    tunnelSource.indexOf("function applyPointerTarget()")
  );
  assert.ok(pointerHandler.length > 0);
  assert.equal(/tunnelVisionPlan/.test(pointerHandler), false,
    "pointer events never compute the shared visual plan");
  assert.equal(/tunnelVisionCursorTarget/.test(pointerHandler), false,
    "pointer events never compute the cursor target");
  assert.equal(/viewport\s*\(/.test(pointerHandler), false,
    "pointer events do not allocate viewport objects");
});

test("pointer tracking leaves no pending work after clear and repeated toggles", () => {
  const env = createExecutorEnv();
  env.install();
  for (let round = 0; round < 3; round += 1) {
    env.set({ enabled: true, mode: "cursor", sensitivity: 100, smoothing: 40, lag: 0, transitionMs: 0 });
    env.pointer(100 + round * 50, 200 + round * 40);
    env.clock.advance(16);
    env.clock.runRaf(env.clock.now());
    assert.ok(env.clock.rafs.size <= 1);
    env.commands.get("tunnel-vision.clear").handler({}, { isRestore: false });
    assert.equal(env.clock.pending(), 0, "clear cancels every cursor frame and timer");
    assert.equal(env.pointerListeners().length, 0, "clear detaches the pointer listener");
  }
  env.cleanupAll();
  assert.equal(env.commands.size, 0);
});
