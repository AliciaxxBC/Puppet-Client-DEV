"use strict";

// Focused performance, lazy-loading, cleanup and compatibility checks for the
// Tarot Cards feature. Static checks guard the bundle layout, purity of the
// shared model, absence of polling/animation loops and CSS-only presentation;
// light runtime checks cover timers at module load, overlay cleanup and
// generation throughput/payload size.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const config = require("../scripts/build-config.js");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

const SHARED_FILE = "Features/Tarot-Cards-Shared.js";
const OVERLAY_FILE = "Features/Tarot-Cards-Overlay.js";
const EXECUTOR_FILE = "Features/Executors/Tarot-Cards.js";
const WORKSPACE_FILE = "Features/Controls/Tarot-Cards.js";
const WORKSPACE_BUNDLE = "dist/Puppet-Client.control-tarot-cards.js";

const sharedSource = read(SHARED_FILE);
const overlaySource = read(OVERLAY_FILE);
const executorSource = read(EXECUTOR_FILE);
const workspaceSource = read(WORKSPACE_FILE);
const packageJson = JSON.parse(read("package.json"));

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

const clean = {
  shared: stripComments(sharedSource),
  overlay: stripComments(overlaySource),
  executor: stripComments(executorSource),
  workspace: stripComments(workspaceSource)
};

function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function loadShared() {
  const window = { console: silentConsole };
  window.window = window;
  const context = vm.createContext({ window, console: silentConsole });
  vm.runInContext(sharedSource, context, { filename: SHARED_FILE });
  assert.ok(window.PuppetClientTarotCardsShared, "shared model registered");
  return window.PuppetClientTarotCardsShared;
}

// ---------------------------------------------------------------------------
// 1. Bundle configuration and lazy loading
// ---------------------------------------------------------------------------

test("tarot-cards workspace stays in its own lazy optional control bundle", () => {
  assert.equal(config.CONTROL_BUNDLES["tarot-cards"], WORKSPACE_BUNDLE);
  assert.deepEqual([...config.BUNDLES[WORKSPACE_BUNDLE]], [WORKSPACE_FILE],
    "control bundle contains only the Tarot Cards workspace");
  assert.equal(config.OPTIONAL_BUNDLES.includes(WORKSPACE_BUNDLE), true,
    "Tarot Cards workspace bundle is optional");
  assert.equal(config.REQUIRED_BUNDLES.includes(WORKSPACE_BUNDLE), false,
    "Tarot Cards workspace bundle is not eager");
  assert.equal(config.ALLOWED_BUNDLES.includes(WORKSPACE_BUNDLE), true);
  assert.equal(config.REQUIRED_BUNDLES.includes(WORKSPACE_FILE), false);
  assert.equal(config.ALLOWED_BUNDLES.includes(WORKSPACE_FILE), false,
    "source paths are not bundle paths");

  const runtime2 = config.BUNDLES["dist/Puppet-Client.runtime-2.js"];
  assert.equal(runtime2.includes(WORKSPACE_FILE), false,
    "Tarot Cards workspace must not load in runtime-2");
  for (const required of config.REQUIRED_BUNDLES) {
    assert.equal(config.BUNDLES[required].includes(WORKSPACE_FILE), false,
      "Tarot Cards workspace must not be bundled into required " + required);
  }
  assert.doesNotThrow(() => config.validateBuildConfig());
});

test("runtime-2 loads shared model, overlay and executor in dependency order after Puppet Size", () => {
  const runtime2 = config.BUNDLES["dist/Puppet-Client.runtime-2.js"];
  const sharedIndex = runtime2.indexOf(SHARED_FILE);
  const overlayIndex = runtime2.indexOf(OVERLAY_FILE);
  const executorIndex = runtime2.indexOf(EXECUTOR_FILE);
  const puppetSizeIndex = runtime2.indexOf("Features/Executors/Puppet-Size.js");
  assert.ok(sharedIndex >= 0, "shared model loads with runtime-2");
  assert.ok(overlayIndex >= 0, "overlay loads with runtime-2");
  assert.ok(executorIndex >= 0, "executor loads with runtime-2");
  assert.ok(puppetSizeIndex >= 0, "Puppet Size executor is present");
  assert.ok(sharedIndex < overlayIndex, "shared model loads before overlay");
  assert.ok(overlayIndex < executorIndex, "overlay loads before executor");
  assert.ok(sharedIndex > puppetSizeIndex, "Tarot modules load after Puppet Size");
  assert.ok(overlayIndex > puppetSizeIndex, "overlay loads after Puppet Size");
  assert.ok(executorIndex > puppetSizeIndex, "executor loads after Puppet Size");
  assert.equal(new Set([SHARED_FILE, OVERLAY_FILE, EXECUTOR_FILE, WORKSPACE_FILE]
    .map(file => runtime2.indexOf(file)).filter(index => index >= 0)).size, 3,
    "only the workspace stays outside runtime-2");
});

test("dist manifest integration follows build configuration when built", (t) => {
  const manifestPath = path.join(root, "dist/manifest.json");
  if (!fs.existsSync(manifestPath)) {
    t.diagnostic("dist/manifest.json is absent; build has not run");
    return;
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const paths = manifest.bundles.map(entry => entry.path);
  assert.equal(paths.every(bundlePath => config.ALLOWED_BUNDLES.includes(bundlePath)), true,
    "manifest may only list bundles from build-config");
  if (!paths.includes(WORKSPACE_BUNDLE)) {
    t.diagnostic("dist manifest is stale: built before the Tarot Cards control bundle (" +
      paths.length + " bundles, expected " + config.ALLOWED_BUNDLES.length + ")");
    return;
  }
  assert.deepEqual(paths, [...config.ALLOWED_BUNDLES],
    "manifest bundle order derives exactly from build-config");
  assert.doesNotThrow(() => config.validateManifest(manifest, packageJson.version));
  const entry = manifest.bundles.find(item => item.path === WORKSPACE_BUNDLE);
  const bytes = fs.readFileSync(path.join(root, WORKSPACE_BUNDLE));
  assert.equal(entry.bytes, bytes.length, "manifest Tarot bundle byte count");
  assert.equal(entry.sha256, sha256(bytes), "manifest Tarot bundle SHA-256");
  assert.equal(manifest.bundles.filter(item => item.path === WORKSPACE_BUNDLE).length, 1,
    "Tarot bundle is listed once in the manifest");
  const manifestText = JSON.stringify(manifest);
  assert.equal(manifestText.includes("Features/Controls/Tarot-Cards.js"), false,
    "manifest lists bundle paths, not source modules");
});

// ---------------------------------------------------------------------------
// 2. Shared model purity, no dependencies and static resource discipline
// ---------------------------------------------------------------------------

test("Tarot Cards adds no dependencies and source modules are dependency-free IIFEs", () => {
  assert.deepEqual(Object.keys(packageJson.dependencies || {}), [],
    "no runtime dependencies were added");
  assert.deepEqual(Object.keys(packageJson.devDependencies || {}), ["esbuild"],
    "devDependencies stay limited to the existing build tool");
  for (const [name, source] of [
    ["shared", sharedSource], ["overlay", overlaySource],
    ["executor", executorSource], ["workspace", workspaceSource]
  ]) {
    assert.equal(/^\s*(?:import|export)\s/m.test(source), false,
      name + " uses no ES module imports/exports");
    assert.equal(/\brequire\s*\(/.test(source), false, name + " uses no require calls");
    assert.equal(/\bfrom\s+["']/.test(source), false, name + " imports no packages");
  }
});

test("shared randomization model stays pure with no DOM, timers, network or dynamic code", () => {
  const source = clean.shared;
  for (const [label, pattern] of [
    ["document access", /\bdocument\b/],
    ["localStorage", /\blocalStorage\b/],
    ["timers", /\b(?:setTimeout|setInterval|clearTimeout|clearInterval|requestAnimationFrame|cancelAnimationFrame)\b/],
    ["observers", /\b(?:MutationObserver|ResizeObserver|IntersectionObserver)\b/],
    ["network", /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\b/],
    ["innerHTML", /\binnerHTML\b/],
    ["eval", /\beval\s*\(/],
    ["new Function", /\bnew\s+Function\b/],
    ["browser storage sync", /\b(?:ServerPlayerExtensionSettingsSync|ExtensionSettings)\b/]
  ]) {
    assert.equal(pattern.test(source), false, "shared model must not use " + label);
  }
  assert.equal(/\bwindow\./.test(source), false,
    "shared model only captures window to publish its global and never performs window work");
});

test("overlay presentation uses CSS-only vignette/transitions and no polling or loops", () => {
  const source = clean.overlay;
  assert.equal(/\bsetInterval\b/.test(source), false, "overlay uses no interval polling");
  assert.equal(/\brequestAnimationFrame\b/.test(source), false, "overlay uses no animation frame loop");
  assert.equal(/\b(?:MutationObserver|IntersectionObserver)\b/.test(source), false,
    "overlay uses no mutation or intersection observers");
  assert.ok(source.includes("typeof ROOT.ResizeObserver === \"function\""),
    "ResizeObserver is optional and feature-detected");
  assert.ok(source.includes("observer.observe(root)"), "the optional observer watches only the overlay root");
  assert.ok(source.includes("observer.disconnect()"), "the optional observer is disconnected on cleanup");
  assert.ok(source.includes("if (!resizeObserver) cleanups.push(addViewportListener(ROOT))"),
    "window resize is a fallback only when ResizeObserver is unavailable");
  assert.ok(source.includes("addEventListener(\"resize\", handler, { passive: true })"),
    "viewport resize listeners are passive");
  assert.ok(source.includes("removeEventListener(\"resize\", handler)"),
    "viewport resize listeners are removed by cleanup");
  assert.equal(/new\s+ResizeObserver\b/.test(source), false,
    "ResizeObserver is constructed through the feature-detected reference only");
  assert.equal(/\b(?:innerHTML|eval\s*\(|new\s+Function)\b/.test(source), false,
    "overlay uses no innerHTML or dynamic code");
  assert.equal(/\.animate\s*\(/.test(source), false, "overlay uses no Web Animations JS loop");
  assert.equal(/\bwhile\s*\(\s*true\s*\)/.test(source), false, "overlay has no infinite loops");

  assert.ok(overlaySource.includes(".pc-tarot-vignette"), "vignette styles exist");
  assert.ok(/radial-gradient\(/.test(overlaySource), "vignette uses CSS gradients");
  for (const difficulty of ["easy", "medium", "hard", "extreme"]) {
    assert.ok(overlaySource.includes(".pc-tarot-overlay[data-difficulty=\"" + difficulty + "\"] .pc-tarot-vignette"),
      difficulty + " has its own vignette intensity");
  }
  assert.ok(overlaySource.includes("transition:"), "cards use CSS transitions");
  assert.ok(overlaySource.includes("@keyframes pc-tarot-rise"), "entry animation is CSS keyframes");
  assert.equal((overlaySource.match(/@keyframes\s+[A-Za-z0-9_-]+/g) || []).length, 1,
    "only one brief entry animation is defined");
  assert.equal(/\binfinite\b/.test(clean.overlay), false,
    "overlay CSS has no unbounded continuous animations");
  assert.equal(/backdrop-filter/.test(overlaySource), false,
    "overlay avoids expensive backdrop blur filters");
  assert.equal(/will-change/.test(overlaySource), false,
    "overlay does not pin extra compositor layers");
  assert.equal(/animation:[^;}]*infinite/.test(overlaySource), false,
    "no animation repeats forever");
  assert.ok(overlaySource.includes("@media(prefers-reduced-motion:reduce)"),
    "reduced motion disables animations and transitions");

  assert.ok(source.includes("scheduleClose("), "auto-close uses a bounded timer");
  assert.ok(source.includes("clearTimer("), "overlay clears its auto-close timer");
  assert.ok(source.includes("removeEventListener"), "overlay removes card listeners");
  assert.ok(source.includes("detach(root)") && source.includes("detach(style)"),
    "overlay detaches DOM and style nodes on close");
});

test("overlay, executor and workspace avoid polling and dynamic DOM code; only the overlay observes its root", () => {
  for (const [name, source] of [
    ["overlay", clean.overlay], ["executor", clean.executor], ["workspace", clean.workspace]
  ]) {
    for (const [label, pattern] of [
      ["requestAnimationFrame", /\brequestAnimationFrame\b/],
      ["mutation/intersection observers", /\b(?:MutationObserver|IntersectionObserver)\b/],
      ["innerHTML", /\binnerHTML\b/],
      ["eval", /\beval\s*\(/],
      ["new Function", /\bnew\s+Function\b/],
      ["network APIs", /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\b/],
      ["localStorage", /\blocalStorage\b/],
      ["infinite loop", /\bwhile\s*\(\s*true\s*\)/]
    ]) {
      assert.equal(pattern.test(source), false, name + " must not use " + label);
    }
  }
  assert.equal(/\bResizeObserver\b/.test(clean.executor), false,
    "executor must not observe layout");
  assert.equal(/\bResizeObserver\b/.test(clean.workspace), false,
    "workspace must not observe layout");
  assert.equal(/\bResizeObserver\b/.test(clean.shared), false,
    "shared model must not observe layout");
  assert.equal(/\bROOT\.ResizeObserver\b/.test(clean.overlay), true,
    "overlay feature-detects ResizeObserver");
  assert.ok(clean.overlay.includes("cleanups.push(() => {"),
    "overlay registers observer cleanup in the shared cleanup list");

  assert.equal(/\bsetInterval\b/.test(clean.shared), false);
  assert.ok(clean.executor.includes("clearTicker(") && clean.executor.includes("clearTickTicker("),
    "executor clears its bounded active ticker");
  assert.ok(clean.executor.includes("function scheduleActiveTimers("));
  const executorSchedule = clean.executor.slice(clean.executor.indexOf("function scheduleActiveTimers("));
  assert.ok(executorSchedule.indexOf("clearExpiryTimer();") < executorSchedule.indexOf("setTimer("),
    "executor replaces its expiry timer instead of stacking timers");
  assert.ok(executorSchedule.indexOf("clearTickTicker();") < executorSchedule.indexOf("setTicker("),
    "executor replaces its ticker instead of stacking intervals");
  assert.ok(clean.executor.includes("clearExpiryTimer("), "executor clears its expiry timer");
  assert.ok(clean.executor.includes("clearAllTimers("), "executor has a full timer cleanup");
  assert.ok(clean.executor.includes("removeEventListener(\"visibilitychange\""),
    "executor removes its visibilitychange listener");
  assert.ok(clean.executor.includes("destroyChip("), "executor removes its status chip and style");

  assert.equal((clean.workspace.match(/\bsetIntervalFn\s*\(/g) || []).length, 1,
    "workspace creates its interval ticker in exactly one place");
  assert.ok(clean.workspace.includes("setIntervalFn(tick, 1000)"),
    "the only workspace interval is the one-second countdown ticker");
  assert.ok(clean.workspace.includes("countdownTimer === null"),
    "the workspace countdown ticker is single-instance");
  const startCountdown = clean.workspace.slice(clean.workspace.indexOf("function startCountdown("));
  assert.ok(startCountdown.indexOf("stopCountdown();") < startCountdown.indexOf("setIntervalFn(tick, 1000)"),
    "starting a countdown stops any previous ticker before scheduling");
  assert.ok(clean.workspace.includes("stopCountdown("), "workspace stops its countdown interval");
  assert.ok(clean.workspace.includes("clearIntervalFn("), "workspace clears the countdown interval handle");
  const disposeIndex = clean.workspace.indexOf("disposed = true");
  assert.ok(disposeIndex > 0 && clean.workspace.indexOf("stopCountdown()", disposeIndex) > disposeIndex,
    "workspace dispose stops the countdown ticker");
  assert.ok(clean.workspace.includes("offSelection") && clean.workspace.includes("offResponse") &&
    clean.workspace.includes("offStatus"), "workspace keeps unsubscribe handles");
  assert.ok(clean.workspace.includes("style.remove"), "workspace removes its scoped style on dispose");
});

// ---------------------------------------------------------------------------
// 3. Module-load safety and zero idle timers
// ---------------------------------------------------------------------------

function createCountingWindow(extras = {}) {
  const counts = { timeout: 0, interval: 0, raf: 0, observer: 0 };
  const window = {
    console: silentConsole,
    setTimeout(fn, ms) { counts.timeout += 1; return 1; },
    clearTimeout() {},
    setInterval(fn, ms) { counts.interval += 1; return 2; },
    clearInterval() {},
    requestAnimationFrame() { counts.raf += 1; return 3; },
    cancelAnimationFrame() {},
    MutationObserver: class { constructor() { counts.observer += 1; } observe() { counts.observer += 1; } disconnect() {} },
    ResizeObserver: class { constructor() { counts.observer += 1; } observe() { counts.observer += 1; } disconnect() {} },
    ...extras
  };
  window.window = window;
  return { window, counts };
}

test("loading Tarot modules and registering the executor schedules no idle timers or observers", () => {
  const { window, counts } = createCountingWindow();
  window.PuppetClientPuppetFeatures = { registerModule(definition) { window.__modules.push(definition); return () => {}; } };
  window.__modules = [];
  window.PuppetClientControlPanel = {
    registerControl(definition) { window.__control = definition; return () => {}; }
  };
  const context = vm.createContext({
    window, console: silentConsole,
    setTimeout: window.setTimeout, clearTimeout: window.clearTimeout,
    setInterval: window.setInterval, clearInterval: window.clearInterval,
    requestAnimationFrame: window.requestAnimationFrame,
    MutationObserver: window.MutationObserver, ResizeObserver: window.ResizeObserver
  });

  vm.runInContext(sharedSource, context, { filename: SHARED_FILE });
  assert.deepEqual(counts, { timeout: 0, interval: 0, raf: 0, observer: 0 }, "shared load schedules nothing");
  vm.runInContext(overlaySource, context, { filename: OVERLAY_FILE });
  assert.deepEqual(counts, { timeout: 0, interval: 0, raf: 0, observer: 0 }, "overlay load schedules nothing");
  vm.runInContext(executorSource, context, { filename: EXECUTOR_FILE });
  assert.deepEqual(counts, { timeout: 0, interval: 0, raf: 0, observer: 0 }, "executor load schedules nothing");
  vm.runInContext(workspaceSource, context, { filename: WORKSPACE_FILE });
  assert.deepEqual(counts, { timeout: 0, interval: 0, raf: 0, observer: 0 }, "workspace load schedules nothing");

  assert.equal(window.__modules.length, 1, "executor registers one composer module");
  assert.equal(window.__modules[0].id, "tarot-cards");
  assert.ok(window.__control && window.__control.id === "tarot-cards", "workspace registers its control");
  assert.equal(typeof window.__control.mount, "function");

  const unregistered = [];
  const puppet = {
    id: "1",
    registerCommand(name) {
      unregistered.push(name);
      return () => { unregistered.push("off:" + name); };
    },
    registerPresenceProvider() {
      unregistered.push("presence");
      return () => { unregistered.push("off:presence"); };
    },
    setControlApplied() {}
  };
  let dispose = null;
  assert.doesNotThrow(() => { dispose = window.__modules[0].register(puppet); });
  assert.equal(typeof dispose, "function", "executor returns a cleanup function");
  assert.deepEqual(counts, { timeout: 0, interval: 0, raf: 0, observer: 0 },
    "registering executor commands schedules no timers");
  assert.deepEqual(unregistered, ["tarot-cards.set", "tarot-cards.clear", "presence"]);
  assert.doesNotThrow(() => dispose());
  assert.deepEqual(unregistered, [
    "tarot-cards.set", "tarot-cards.clear", "presence",
    "off:tarot-cards.set", "off:tarot-cards.clear", "off:presence"
  ], "executor cleanup unregisters commands and presence");
  assert.deepEqual(counts, { timeout: 0, interval: 0, raf: 0, observer: 0 },
    "executor cleanup schedules no timers");

  // Workspace mount without a document fails soft and returns a cleanup function
  // without touching timers.
  const workspaceCleanup = window.__control.mount({}, {});
  assert.equal(typeof workspaceCleanup, "function");
  assert.doesNotThrow(() => workspaceCleanup());
  assert.deepEqual(counts, { timeout: 0, interval: 0, raf: 0, observer: 0 });
});

test("Tarot modules fail soft with minimal globals and no DOM", () => {
  const bare = () => {
    const window = { console: silentConsole };
    window.window = window;
    return { window, context: vm.createContext({ window, console: silentConsole }) };
  };

  const sharedEnv = bare();
  assert.doesNotThrow(() => vm.runInContext(sharedSource, sharedEnv.context, { filename: SHARED_FILE }));
  assert.ok(sharedEnv.window.PuppetClientTarotCardsShared);

  const overlayEnv = bare();
  assert.doesNotThrow(() => vm.runInContext(overlaySource, overlayEnv.context, { filename: OVERLAY_FILE }));
  assert.equal(typeof overlayEnv.window.PuppetClientTarotOverlay.mount, "function");
  assert.equal(overlayEnv.window.PuppetClientTarotOverlay.mount({ overlay: {} }), null,
    "overlay mount fails closed without a document");

  const executorEnv = bare();
  assert.doesNotThrow(() => vm.runInContext(executorSource, executorEnv.context, { filename: EXECUTOR_FILE }));

  const workspaceEnv = bare();
  let registered = null;
  workspaceEnv.window.PuppetClientControlPanel = {
    registerControl(definition) { registered = definition; return () => {}; }
  };
  assert.doesNotThrow(() => vm.runInContext(workspaceSource, workspaceEnv.context, { filename: WORKSPACE_FILE }));
  assert.ok(registered && registered.id === "tarot-cards");
  assert.equal(typeof registered.mount({}, {}), "function",
    "workspace mount without a document returns a safe no-op cleanup");
});

// ---------------------------------------------------------------------------
// 4. Overlay cleanup runtime check with fake DOM and fake timers
// ---------------------------------------------------------------------------

class FakeElement {
  constructor(tag, document) {
    this.tagName = String(tag || "").toUpperCase();
    this.ownerDocument = document || null;
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this.dataset = {};
    this.className = "";
    this.textContent = "";
    this.id = "";
    this.type = "";
    this.title = "";
    this.disabled = false;
    this.listeners = {};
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
    if (typeof handler !== "function") return;
    (this.listeners[type] ||= []).push(handler);
  }
  removeEventListener(type, handler) {
    if (!this.listeners[type]) return;
    this.listeners[type] = this.listeners[type].filter(item => item !== handler);
  }
  dispatch(type) {
    for (const handler of [...(this.listeners[type] || [])]) handler.call(this, { type, target: this });
  }
  appendChild(child) {
    if (!child) return child;
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  append(...children) {
    for (const child of children) this.appendChild(child);
  }
  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) this.children.splice(index, 1);
    if (child) child.parentNode = null;
    return child;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  focus() {}
  listenerCount() {
    let total = 0;
    for (const list of Object.values(this.listeners)) total += list.length;
    for (const child of this.children) total += child.listenerCount();
    return total;
  }
}

function createFakeDocument() {
  const doc = {
    listeners: 0,
    createElement(tag) { return new FakeElement(tag, doc); },
    createElementNS(ns, tag) { return new FakeElement(tag, doc); },
    getElementById(id) {
      const queue = [doc.head, doc.body];
      while (queue.length) {
        const node = queue.shift();
        if (node.id === id) return node;
        queue.push(...node.children);
      }
      return null;
    }
  };
  doc.head = new FakeElement("head", doc);
  doc.body = new FakeElement("body", doc);
  doc.documentElement = new FakeElement("html", doc);
  doc.addEventListener = () => { doc.listeners += 1; };
  doc.removeEventListener = () => { doc.listeners = Math.max(0, doc.listeners - 1); };
  return doc;
}

function createFakeTimers() {
  let now = 1000;
  let nextId = 0;
  const timers = new Map();
  function setTimeoutFn(fn, ms) {
    nextId += 1;
    timers.set(nextId, { fn, at: now + Math.max(0, Number(ms) || 0), interval: null });
    return nextId;
  }
  function setIntervalFn(fn, ms) {
    nextId += 1;
    const interval = Math.max(1, Number(ms) || 1);
    timers.set(nextId, { fn, at: now + interval, interval });
    return nextId;
  }
  function clear(id) { timers.delete(id); }
  function advance(ms) {
    const target = now + ms;
    let guard = 0;
    while (guard < 1000) {
      guard += 1;
      const due = [...timers.entries()]
        .filter(([, timer]) => timer.at <= target)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, timer] = due;
      if (timer.interval == null) timers.delete(id);
      else timer.at += timer.interval;
      now = timer.at;
      timer.fn();
    }
    now = target;
  }
  return {
    setTimeout: setTimeoutFn,
    clearTimeout: clear,
    setInterval: setIntervalFn,
    clearInterval: clear,
    advance,
    pending: () => timers.size,
    now: () => now
  };
}

function createEventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, handler, options) {
      if (typeof handler !== "function") return;
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push({ handler, options: options || null });
    },
    removeEventListener(type, handler) {
      const list = listeners.get(type);
      if (!list) return;
      listeners.set(type, list.filter(entry => entry.handler !== handler));
    },
    count(type) {
      return (listeners.get(type) || []).length;
    },
    allPassive(type) {
      const list = listeners.get(type) || [];
      return list.length > 0 && list.every(entry => !!(entry.options && entry.options.passive === true));
    },
    dispatch(type) {
      for (const entry of [...(listeners.get(type) || [])]) entry.handler({ type });
    }
  };
}

function loadOverlayEnv(options = {}) {
  const doc = createFakeDocument();
  const timers = createFakeTimers();
  const windowEvents = createEventTarget();
  const visualEvents = createEventTarget();
  const observers = [];
  const visualViewport = options.visualViewport ? {
    width: options.width || 1280,
    height: options.height || 720,
    addEventListener: (type, handler, listenerOptions) => visualEvents.addEventListener(type, handler, listenerOptions),
    removeEventListener: (type, handler) => visualEvents.removeEventListener(type, handler)
  } : null;

  class ResizeObserverStub {
    constructor(callback) {
      this.callback = callback;
      this.observed = [];
      this.disconnected = false;
      observers.push(this);
    }
    observe(node) { this.observed.push(node); }
    disconnect() { this.disconnected = true; }
    trigger() { if (!this.disconnected) this.callback([], this); }
  }

  const window = {
    console: silentConsole,
    document: doc,
    innerWidth: options.width || 1280,
    innerHeight: options.height || 720,
    visualViewport,
    addEventListener: (type, handler, listenerOptions) => windowEvents.addEventListener(type, handler, listenerOptions),
    removeEventListener: (type, handler) => windowEvents.removeEventListener(type, handler),
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  };
  if (options.resizeObserver !== false) window.ResizeObserver = ResizeObserverStub;
  window.window = window;
  const context = vm.createContext({
    window, console: silentConsole, document: doc,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout
  });
  vm.runInContext(sharedSource, context, { filename: SHARED_FILE });
  vm.runInContext(overlaySource, context, { filename: OVERLAY_FILE });
  return {
    window, doc, timers, observers, windowEvents, visualEvents,
    shared: window.PuppetClientTarotCardsShared,
    overlay: window.PuppetClientTarotOverlay
  };
}

function overlayOffer(shared, difficulty, cardCount) {
  const generated = shared.generateOffer({
    cardCount, difficulty, minMinutes: 5, maxMinutes: 120,
    rng: shared.createSeededRng(700 + difficulty.length + cardCount)
  });
  assert.equal(generated.ok, true, "generated overlay offer: " + JSON.stringify(generated.errors));
  return generated.offer;
}

test("overlay mounts without timers, closes cleanly and removes DOM, CSS and listeners", () => {
  const env = loadOverlayEnv();
  assert.equal(env.timers.pending(), 0, "module load creates no timers");
  const cards = overlayOffer(env.shared, "extreme", 3).cards;
  let closedCount = 0;
  const controller = env.overlay.mount({
    overlay: { difficulty: "extreme", cards },
    onSelect: async () => ({ ok: true }),
    onClosed: () => { closedCount += 1; }
  });
  assert.ok(controller, "overlay mounted");
  assert.equal(controller.isOpen(), true);
  assert.equal(controller.cards.length, 3, "all three cards rendered");
  assert.equal(env.doc.body.children.length, 1, "overlay host is attached to the document body");
  assert.equal(controller.element.dataset.difficulty, "extreme");
  assert.ok(env.doc.getElementById("pc-tarot-overlay-style"), "scoped CSS style is attached");
  assert.equal(env.timers.pending(), 0, "mounting alone schedules no timer");
  assert.equal(env.observers.length, 1, "one ResizeObserver is created for the open overlay");
  assert.deepEqual(env.observers[0].observed, [controller.element], "only the overlay root is observed");
  assert.equal(env.windowEvents.count("resize"), 0,
    "the window resize fallback is not added alongside ResizeObserver");
  assert.equal(env.visualEvents.count("resize"), 0, "no visualViewport listener without visualViewport");
  assert.equal(env.doc.body.listenerCount(), 4,
    "three card click listeners plus one grid keyboard listener");
  assert.equal(env.doc.listeners, 3,
    "document keydown, focusin and mousedown capture listeners guard the open modal");

  controller.close();
  assert.equal(controller.isOpen(), false);
  assert.equal(controller.close(), undefined, "close is idempotent");
  assert.equal(closedCount, 1, "onClosed fires once");
  assert.equal(env.doc.body.children.length, 0, "overlay root removed from body");
  assert.equal(env.doc.getElementById("pc-tarot-overlay-style"), null, "style node removed");
  assert.equal(env.doc.body.listenerCount(), 0, "all card and keyboard listeners removed");
  assert.equal(env.doc.listeners, 0, "document capture listeners removed on close");
  assert.equal(env.observers[0].disconnected, true, "ResizeObserver disconnects on close");
  assert.equal(env.observers.filter(observer => !observer.disconnected).length, 0);
  assert.equal(env.windowEvents.count("resize"), 0, "no window listener remains after close");
  assert.equal(env.timers.pending(), 0, "no timers remain after close");
});

test("overlay keeps at most one open ResizeObserver and closes a replaced overlay cleanly", () => {
  const env = loadOverlayEnv({ visualViewport: true });
  assert.equal(env.observers.length, 0, "module load creates no ResizeObserver");
  assert.equal(env.windowEvents.count("resize"), 0, "module load adds no window resize listener");
  assert.equal(env.visualEvents.count("resize"), 0, "module load adds no visualViewport listener");
  const cards = overlayOffer(env.shared, "hard", 3).cards;
  const first = env.overlay.mount({
    overlay: { difficulty: "hard", cards },
    onSelect: async () => ({ ok: true })
  });
  assert.equal(first.isOpen(), true);
  assert.equal(env.observers.length, 1, "one observer for the first open overlay");
  assert.deepEqual(env.observers[0].observed, [first.element]);
  assert.equal(env.windowEvents.count("resize"), 0,
    "ResizeObserver replaces the window resize fallback");
  assert.equal(env.visualEvents.count("resize"), 1,
    "one visualViewport resize listener covers browser chrome and zoom changes");
  assert.equal(env.visualEvents.allPassive("resize"), true, "visualViewport resize listener is passive");
  assert.equal(env.timers.pending(), 0, "opening an overlay schedules no timer");

  const second = env.overlay.mount({
    overlay: { difficulty: "hard", cards },
    onSelect: async () => ({ ok: true })
  });
  assert.equal(first.isOpen(), false, "mounting a new overlay closes the previous one");
  assert.equal(second.isOpen(), true);
  assert.equal(env.observers.length, 2, "each mount creates at most one observer");
  assert.equal(env.observers[0].disconnected, true, "the replaced overlay observer is disconnected");
  assert.equal(env.observers.filter(observer => !observer.disconnected).length, 1,
    "only the open overlay holds an active observer");
  assert.equal(env.visualEvents.count("resize"), 1,
    "the replaced overlay visualViewport listener is removed");
  assert.equal(env.doc.body.children.length, 1, "only the active overlay remains in the DOM");
  assert.equal(env.doc.head.children.length, 1, "only one scoped stylesheet remains");
  assert.equal(env.timers.pending(), 0);

  second.close();
  assert.equal(env.observers.every(observer => observer.disconnected), true,
    "all observers are disconnected after closing");
  assert.equal(env.visualEvents.count("resize"), 0, "visualViewport listener removed on close");
  assert.equal(env.windowEvents.count("resize"), 0);
  assert.equal(env.doc.body.children.length, 0);
  assert.equal(env.doc.head.children.length, 0, "scoped style node removed");
  assert.equal(env.doc.body.listenerCount(), 0, "all card and keyboard listeners removed");
  assert.equal(env.timers.pending(), 0);
});

test("overlay falls back to one passive window resize listener when ResizeObserver is unavailable", () => {
  const env = loadOverlayEnv({ resizeObserver: false, visualViewport: true });
  const cards = overlayOffer(env.shared, "medium", 2).cards;
  const controller = env.overlay.mount({
    overlay: { difficulty: "medium", cards },
    onSelect: async () => ({ ok: true })
  });
  assert.ok(controller, "overlay mounts without ResizeObserver");
  assert.equal(env.observers.length, 0);
  assert.equal(env.windowEvents.count("resize"), 1, "one window resize fallback listener");
  assert.equal(env.windowEvents.allPassive("resize"), true, "window resize fallback is passive");
  assert.equal(env.visualEvents.count("resize"), 1);
  assert.equal(env.visualEvents.allPassive("resize"), true, "visualViewport resize listener is passive");
  assert.equal(env.timers.pending(), 0, "layout monitoring schedules no timer");

  env.windowEvents.dispatch("resize");
  env.visualEvents.dispatch("resize");
  assert.equal(env.timers.pending(), 0, "resize handling schedules no timers or loops");
  assert.equal(env.observers.length, 0, "resize handling never constructs an observer late");

  controller.close();
  assert.equal(env.windowEvents.count("resize"), 0, "window resize fallback removed on close");
  assert.equal(env.visualEvents.count("resize"), 0, "visualViewport listener removed on close");
  assert.equal(env.doc.body.listenerCount(), 0);
  assert.equal(env.doc.body.children.length, 0);
  assert.equal(env.doc.head.children.length, 0);
  assert.equal(env.timers.pending(), 0);
});

test("overlay selection is single-shot, uses a bounded close timer and cleans up after transition", async () => {
  const env = loadOverlayEnv();
  const cards = overlayOffer(env.shared, "easy", 2).cards;
  let selectCalls = 0;
  let closedCount = 0;
  const controller = env.overlay.mount({
    overlay: { difficulty: "easy", cards },
    onSelect: async cardId => {
      selectCalls += 1;
      assert.equal(typeof cardId, "string");
      return { ok: true };
    },
    onClosed: () => { closedCount += 1; }
  });
  const first = controller.cards[0].element;
  const second = controller.cards[1].element;
  first.dispatch("click");
  first.dispatch("click");
  second.dispatch("click");
  await Promise.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(selectCalls, 1, "only one selection is accepted");
  assert.equal(first.disabled, true, "cards are disabled while applying");
  assert.equal(second.disabled, true);
  assert.equal(env.timers.pending(), 1, "one bounded auto-close timer scheduled after success");
  assert.equal(env.doc.body.children.length, 1, "overlay waits briefly for the transition");
  env.timers.advance(env.shared.TRANSITION_CLOSE_MS);
  assert.equal(env.timers.pending(), 0, "auto-close timer consumed");
  assert.equal(closedCount, 1);
  assert.equal(controller.isOpen(), false);
  assert.equal(env.doc.body.children.length, 0);
  assert.equal(env.doc.getElementById("pc-tarot-overlay-style"), null);
  assert.equal(env.doc.body.listenerCount(), 0);
});

test("overlay showExpired timer is cancelled when the overlay closes early", () => {
  const env = loadOverlayEnv();
  const cards = overlayOffer(env.shared, "medium", 2).cards;
  const controller = env.overlay.mount({
    overlay: { difficulty: "medium", cards },
    onSelect: async () => ({ ok: true }),
    onClosed() {}
  });
  controller.showExpired("This offer has expired.");
  assert.equal(env.timers.pending(), 1, "expired notice schedules one bounded close timer");
  controller.showExpired("again");
  assert.equal(env.timers.pending(), 1, "repeated expired notices do not stack timers");
  controller.close();
  assert.equal(env.timers.pending(), 0, "close clears the pending expired timer");
  assert.equal(env.doc.body.children.length, 0);
  assert.equal(env.doc.getElementById("pc-tarot-overlay-style"), null);
  assert.equal(env.doc.body.listenerCount(), 0);
});

// ---------------------------------------------------------------------------
// 5. Payload bounds and generation throughput
// ---------------------------------------------------------------------------

test("generated offer payloads stay within control-store limits and generate quickly", (t) => {
  const shared = loadShared();
  const difficulties = ["easy", "medium", "hard", "extreme"];
  const counts = [2, 3];
  const expectedRuns = 200;
  let runs = 0;
  let maxChars = 0;
  let minChars = Infinity;
  let valid = 0;
  const started = process.hrtime.bigint();
  for (let seed = 0; runs < expectedRuns; seed += 1) {
    const difficulty = difficulties[seed % difficulties.length];
    const cardCount = counts[Math.floor(seed / difficulties.length) % counts.length];
    const generated = shared.generateOffer({
      cardCount, difficulty, minMinutes: 1, maxMinutes: 720,
      rng: shared.createSeededRng(1000 + seed)
    });
    assert.equal(generated.ok, true, "offer generated for " + difficulty + "/" + cardCount + ": " + JSON.stringify(generated.errors));
    const payload = { phase: "offer", sessionId: "tc-perf-" + String(seed).padStart(8, "0"), ...generated.offer };
    const checked = shared.validateOfferPayload(payload);
    assert.equal(checked.ok, true, "generated offer validates: " + JSON.stringify(checked.errors));
    const size = JSON.stringify(payload).length;
    maxChars = Math.max(maxChars, size);
    minChars = Math.min(minChars, size);
    assert.ok(size + 1024 <= shared.MAX_PAYLOAD_CHARS,
      "offer payload plus persistence envelope fits the " + shared.MAX_PAYLOAD_CHARS + " char limit (got " + size + ")");
    valid += 1;
    runs += 1;
  }
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
  t.diagnostic("generated and validated " + valid + " offers; payload " + minChars + "-" + maxChars +
    " chars; elapsed " + elapsedMs.toFixed(1) + " ms");
  assert.equal(valid, expectedRuns);
  assert.ok(elapsedMs < 5000, "200 generated offers should complete well under 5s (took " + elapsedMs.toFixed(1) + "ms)");
});
