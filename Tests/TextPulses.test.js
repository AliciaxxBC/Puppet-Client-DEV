"use strict";

// Focused coverage for the Text Pulses shared model, Puppet executor and
// control workspace: pool editing, scheduling, burst sequences, safe central
// placement, local rendering/cleanup and the local preview.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

const sharedSource = read("Features/Text-Pulses-Shared.js");
const executorSource = read("Features/Executors/Text-Pulses.js");
const controlSource = read("Features/Controls/Text-Pulses.js");
const uiSource = read("Features/Visual-Effects-UI.js");

const plain = value => JSON.parse(JSON.stringify(value));

function seededMath(seed) {
  let state = (seed >>> 0) || 1;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const math = Object.create(Math);
  math.random = random;
  return math;
}

function createClock() {
  let now = 1000;
  let nextId = 0;
  const timers = new Map();
  function setTimeoutFn(fn, delay) {
    const id = ++nextId;
    timers.set(id, { fn, at: now + Math.max(0, Number(delay) || 0) });
    return id;
  }
  function clearTimeoutFn(id) { timers.delete(id); }
  function advance(ms) {
    const target = now + ms;
    let guard = 0;
    while (guard < 10000) {
      guard += 1;
      let due = null;
      for (const [id, item] of timers) {
        if (item.at <= target && (!due || item.at < due[1].at)) due = [id, item];
      }
      if (!due) break;
      const [id, item] = due;
      timers.delete(id);
      now = item.at;
      item.fn();
    }
    now = target;
  }
  return { now: () => now, setTimeout: setTimeoutFn, clearTimeout: clearTimeoutFn, advance, timers };
}

class FakeStyle {
  constructor() { this.props = {}; }
  setProperty(name, value) { this.props[String(name)] = String(value); this[String(name)] = String(value); }
  removeProperty(name) { const old = this.props[String(name)] || this[String(name)]; delete this.props[String(name)]; delete this[String(name)]; return old || ""; }
  getPropertyValue(name) { return this.props[String(name)] || this[String(name)] || ""; }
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
    this.rows = 0;
    this.placeholder = "";
    this.maxLength = 0;
    this.textContentValue = "";
    this.clientWidth = 0;
    this.clientHeight = 0;
  }
  get classList() {
    const self = this;
    const names = () => String(self.className || "").split(/\s+/).filter(Boolean);
    return {
      add(...items) {
        const set = new Set(names());
        for (const item of items) if (item) set.add(String(item));
        self.className = [...set].join(" ");
      },
      remove(...items) {
        const remove = new Set(items.map(String));
        self.className = names().filter(item => !remove.has(item)).join(" ");
      },
      contains(item) { return names().includes(String(item)); }
    };
  }
  get textContent() {
    if (!this.children.length) return this.textContentValue;
    return this.textContentValue + this.children.map(child => child.textContent || "").join("");
  }
  set textContent(value) {
    this.textContentValue = String(value === undefined || value === null ? "" : value);
    this.children = [];
  }
  set innerHTML(value) {
    this.children = [];
    this.textContentValue = String(value === undefined || value === null ? "" : value);
  }
  get innerHTML() { return this.textContentValue; }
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
      stopPropagation() {}, stopImmediatePropagation() {},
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
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  contains(node) { return node === this || this.children.some(child => child.contains?.(node)); }
  getBoundingClientRect() {
    return { width: this.clientWidth, height: this.clientHeight, left: 0, top: 0, right: this.clientWidth, bottom: this.clientHeight };
  }
}

function walk(node, visit) {
  if (!node || typeof node !== "object") return;
  visit(node);
  for (const child of node.children || []) walk(child, visit);
}

function findAll(start, predicate) {
  const found = [];
  walk(start, node => { if (predicate(node)) found.push(node); });
  return found;
}

function hasClass(node, name) {
  return String(node && node.className || "").split(/\s+/).includes(name);
}

function findByClass(start, name) {
  return findAll(start, node => hasClass(node, name));
}

function findByLabel(start, label, type) {
  return findAll(start, node =>
    node.getAttribute && node.getAttribute("aria-label") === label &&
    (type === undefined || node.type === type)
  );
}

function findButton(start, text) {
  return findAll(start, node => node.tagName === "BUTTON" && node.textContent === text)[0] || null;
}

function createEnvironment(options = {}) {
  const document = {
    listeners: {},
    activeElement: null,
    head: null,
    body: null,
    documentElement: null,
    createElement(tag) { return new FakeElement(tag, document); },
    getElementById(id) {
      let found = null;
      walk(document.documentElement, node => { if (!found && node.id === id) found = node; });
      return found;
    },
    addEventListener(type, handler) { (document.listeners[type] ||= []).push(handler); },
    removeEventListener(type, handler) {
      if (document.listeners[type]) document.listeners[type] = document.listeners[type].filter(item => item !== handler);
    },
    dispatch(type, values = {}) {
      const event = { type, target: document, currentTarget: document, ...values };
      for (const handler of [...(document.listeners[type] || [])]) handler(event);
      return event;
    }
  };
  document.documentElement = new FakeElement("html", document);
  document.head = new FakeElement("head", document);
  document.body = new FakeElement("body", document);
  document.documentElement.append(document.head, document.body);

  const clock = createClock();
  const windowListeners = {};
  const logger = { info() {}, warn() {}, error() {}, log() {} };
  const window = {
    window: null,
    document,
    console: logger,
    innerWidth: options.width || 1280,
    innerHeight: options.height || 720,
    performance: { now: () => clock.now() },
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    addEventListener(type, handler) { (windowListeners[type] ||= []).push(handler); },
    removeEventListener(type, handler) {
      if (windowListeners[type]) windowListeners[type] = windowListeners[type].filter(item => item !== handler);
    },
    matchMedia() { return { matches: false, addEventListener() {}, removeEventListener() {} }; }
  };
  window.window = window;

  const math = seededMath(options.seed || 12345);
  const context = vm.createContext({
    window, document, console: logger,
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    Math: math, JSON, Object, Array, String, Number, Map, Set, Date, Boolean
  });
  return { window, document, context, clock, logger };
}

function loadShared(env) {
  if (!env.window.PuppetClientTextPulsesShared) {
    vm.runInContext(sharedSource, env.context, { filename: "Features/Text-Pulses-Shared.js" });
  }
  env.S = env.window.PuppetClientTextPulsesShared;
  return env.S;
}

function makeExecutorEnv(options = {}) {
  const env = createEnvironment(options);
  env.window.PuppetClientLayers = { TEXT_PULSES: 2147483250 };
  loadShared(env);
  const modules = new Map();
  env.window.PuppetClientPuppetFeatures = {
    registerModule(definition) { modules.set(definition.id, definition); return () => modules.delete(definition.id); },
    unregisterModule(id) { modules.delete(id); }
  };
  env.modules = modules;
  vm.runInContext(executorSource, env.context, { filename: "Features/Executors/Text-Pulses.js" });
  return env;
}

function installExecutor(env) {
  const definition = env.modules.get("text-pulses");
  assert.ok(definition, "executor module must be registered");
  const commands = new Map();
  const puppet = {
    registerCommand(name, handler, metadata = {}) {
      commands.set(name, { handler, metadata });
      return () => { if (commands.get(name)?.handler === handler) commands.delete(name); };
    }
  };
  const cleanup = definition.register(puppet);
  return {
    commands,
    cleanup,
    call(name, payload) {
      const entry = commands.get(name);
      assert.ok(entry, "command must be registered: " + name);
      return entry.handler(payload);
    },
    has(name) { return commands.has(name); }
  };
}

function makeControlEnv(options = {}) {
  const env = createEnvironment(options);
  loadShared(env);
  vm.runInContext(uiSource, env.context, { filename: "Features/Visual-Effects-UI.js" });
  let registration = null;
  env.window.PuppetClientControlPanel = {
    registerControl(definition) { registration = definition; return () => {}; }
  };
  vm.runInContext(controlSource, env.context, { filename: "Features/Controls/Text-Pulses.js" });
  env.registration = registration;
  return env;
}

function mountControl(env, options = {}) {
  const registration = env.registration;
  assert.ok(registration, "control must register with the control panel");
  const selected = options.selected || { id: "2", label: "Alice", bonded: true };
  const settings = options.settings ? { ...options.settings } : {};
  const sent = [];
  const handlers = { response: null, selection: null, participant: null };
  const context = {
    getSelectedParticipant: () => ({ ...selected }),
    getParticipants: () => [{ ...selected }],
    sendCommand(command, payload, participantId) {
      sent.push({ command, payload: plain(payload), participantId });
      return "req-" + sent.length;
    },
    onResponse(handler) { handlers.response = handler; return () => { handlers.response = null; }; },
    onSelectionChange(handler) { handlers.selection = handler; return () => { handlers.selection = null; }; },
    onParticipantStatus(handler) { handlers.participant = handler; return () => { handlers.participant = null; }; },
    getSetting(key, fallback, participantId) {
      const value = settings[participantId + ":" + key];
      return value === undefined ? fallback : plain(value);
    },
    setSetting(key, value, participantId) {
      settings[participantId + ":" + key] = plain(value);
      return value;
    },
    getControlState() { return options.controlState || null; },
    getControlStatus() { return null; },
    setStatus() {}
  };
  const workspace = env.document.createElement("div");
  env.document.body.append(workspace);
  const cleanup = registration.mount(context, workspace);
  assert.equal(typeof cleanup, "function", "mount must return a cleanup function");
  const root = findByClass(workspace, "pc-text-pulses-control")[0];
  assert.ok(root, "control root must render");
  const stage = findByClass(workspace, "pc-tp-preview-stage")[0];
  if (stage) {
    stage.clientWidth = 420;
    stage.clientHeight = 220;
  }
  const statusNode = findByClass(workspace, "ve-status")[0];
  return { workspace, root, stage, statusNode, context, settings, sent, handlers, cleanup, selected };
}

function validConfig(S, overrides = {}) {
  const base = plain(S.textPulsesDefaults());
  const config = { ...base, ...overrides };
  config.pool = overrides.pool || base.pool;
  config.interval = overrides.interval || base.interval;
  config.burst = overrides.burst || base.burst;
  config.position = overrides.position || base.position;
  config.appearance = overrides.appearance || base.appearance;
  config.pulse = overrides.pulse || base.pulse;
  return config;
}

// ---------------------------------------------------------------------------
// Shared model
// ---------------------------------------------------------------------------

test("shared model defaults round-trip through strict normalisation and lenient sanitising", () => {
  const env = createEnvironment();
  const S = loadShared(env);
  const defaults = S.textPulsesDefaults();
  assert.equal(defaults.enabled, false);
  assert.equal(defaults.pool.length, 3);
  assert.equal(defaults.mode, "single");
  assert.deepEqual(plain(defaults.interval), { value: 1, unit: "minutes" });
  assert.deepEqual(plain(S.normaliseTextPulses(defaults)), plain(defaults));
  assert.deepEqual(plain(S.sanitiseTextPulses(defaults)), plain(defaults));
  assert.deepEqual(plain(S.sanitiseTextPulses(null)), plain(defaults));
  assert.ok(Object.isFrozen(S));

  const custom = validConfig(S, { enabled: true, mode: "burst" });
  custom.burst = { preset: "custom", count: 4, gapMs: 900, distinctEntries: false, newPosition: false, overlap: false };
  custom.pool = [];
  assert.ok(S.normaliseTextPulses(custom), "custom burst with empty pool is valid");
});

test("strict normalisation rejects invalid schemas and values", () => {
  const env = createEnvironment();
  const S = loadShared(env);
  const base = () => validConfig(S);
  const invalid = [
    null,
    "nope",
    { ...base(), extra: true },
    (() => { const c = base(); delete c.enabled; return c; })(),
    { ...base(), enabled: "yes" },
    { ...base(), allowRepeats: 1 },
    { ...base(), mode: "triple" },
    { ...base(), interval: { value: 1, unit: "hours" } },
    { ...base(), interval: { value: 0, unit: "seconds" } },
    { ...base(), interval: { value: 61, unit: "minutes" } },
    { ...base(), interval: { value: 1.5, unit: "seconds" } },
    { ...base(), burst: { ...base().burst, count: 0 } },
    { ...base(), burst: { ...base().burst, count: 9 } },
    { ...base(), burst: { ...base().burst, gapMs: 50 } },
    { ...base(), burst: { ...base().burst, preset: "triple", count: 4 } },
    { ...base(), burst: { ...base().burst, preset: "nope" } },
    { ...base(), position: { ...base().position, horizontalSpread: 101 } },
    { ...base(), position: { ...base().position, minEdge: 7 } },
    { ...base(), appearance: { ...base().appearance, fontSize: 13 } },
    { ...base(), appearance: { ...base().appearance, color: "pink" } },
    { ...base(), appearance: { ...base().appearance, opacity: 5 } },
    { ...base(), appearance: { ...base().appearance, weight: "black" } },
    { ...base(), appearance: { ...base().appearance, entrance: "spin" } },
    { ...base(), appearance: { ...base().appearance, exit: "explode" } },
    { ...base(), pulse: { ...base().pulse, color: "#12345" } },
    { ...base(), pulse: { ...base().pulse, intensity: 101 } },
    { ...base(), pulse: { ...base().pulse, size: 9 } },
    { ...base(), pulse: { ...base().pulse, durationMs: 100 } },
    { ...base(), pulse: { ...base().pulse, fadeSpeed: 0 } },
    { ...base(), pulse: { ...base().pulse, count: 6 } },
    { ...base(), pool: [{ id: "ex-1", text: "  padded  ", enabled: true }] },
    { ...base(), pool: [{ id: "ex-1", text: "line\nbreak", enabled: true }] },
    { ...base(), pool: [{ id: "ex-1", text: "x".repeat(121), enabled: true }] },
    { ...base(), pool: [{ id: "bad id!", text: "ok", enabled: true }] },
    { ...base(), pool: [{ id: "ex-1", text: "a", enabled: true }, { id: "ex-1", text: "b", enabled: true }] },
    { ...base(), pool: Array.from({ length: 31 }, (_, index) => ({ id: "p-" + index, text: "entry", enabled: true })) }
  ];
  for (const value of invalid) {
    assert.equal(S.normaliseTextPulses(value), null);
  }
});

test("lenient sanitising repairs stored data", () => {
  const env = createEnvironment();
  const S = loadShared(env);
  const repaired = S.sanitiseTextPulses({
    enabled: "yes",
    pool: [
      { id: "keep-1", text: "  Hello   world  ", enabled: false },
      { id: "keep-1", text: "Duplicate id", enabled: true },
      { id: "bad id!", text: "x".repeat(200), enabled: "true" },
      { id: "empty", text: "   ", enabled: true },
      null
    ],
    allowRepeats: "no",
    mode: "weird",
    interval: { value: 999, unit: "minutes" },
    burst: { preset: "triple", count: 99, gapMs: -5, distinctEntries: "x", newPosition: 0, overlap: false },
    position: { horizontalSpread: -3, verticalSpread: 999, centerBias: "x", minEdge: 1 },
    appearance: { fontSize: 2, color: "nope", opacity: 500, weight: "heavy", shadow: "yes", outline: 1, durationMs: 999999, entrance: "zoom", exit: "boom" },
    pulse: { color: "#ABCDEF", intensity: -4, size: 999, durationMs: 1, fadeSpeed: 999, count: 99 }
  });
  assert.equal(repaired.enabled, false);
  assert.equal(repaired.allowRepeats, true);
  assert.equal(repaired.mode, "single");
  assert.deepEqual(plain(repaired.interval), { value: 60, unit: "minutes" });
  assert.equal(repaired.pool.length, 3);
  assert.equal(repaired.pool[0].id, "keep-1");
  assert.equal(repaired.pool[0].text, "Hello world");
  assert.equal(repaired.pool[0].enabled, false);
  assert.equal(repaired.pool[1].id, "e-1");
  assert.equal(repaired.pool[1].text, "Duplicate id");
  assert.equal(repaired.pool[2].id, "e-2");
  assert.equal(repaired.pool[2].text.length, 120);
  assert.equal(new Set(repaired.pool.map(entry => entry.id)).size, 3);
  assert.equal(repaired.pool.every(entry => S.entryTextError(entry.text) === null), true);
  assert.deepEqual(plain(repaired.burst), {
    preset: "custom", count: 8, gapMs: 100, distinctEntries: true, newPosition: true, overlap: false
  });
  assert.deepEqual(plain(repaired.position), { horizontalSpread: 0, verticalSpread: 100, centerBias: 50, minEdge: 8 });
  assert.equal(repaired.appearance.fontSize, 14);
  assert.equal(repaired.appearance.color, "#ff4fa3");
  assert.equal(repaired.appearance.opacity, 100);
  assert.equal(repaired.appearance.weight, "bold");
  assert.equal(repaired.appearance.shadow, true);
  assert.equal(repaired.appearance.outline, false);
  assert.equal(repaired.appearance.durationMs, 10000);
  assert.equal(repaired.appearance.entrance, "pop");
  assert.equal(repaired.appearance.exit, "fade");
  assert.equal(repaired.pulse.color, "#abcdef");
  assert.equal(repaired.pulse.intensity, 10);
  assert.equal(repaired.pulse.size, 100);
  assert.equal(repaired.pulse.durationMs, 150);
  assert.equal(repaired.pulse.fadeSpeed, 100);
  assert.equal(repaired.pulse.count, 5);
  assert.ok(S.normaliseTextPulses(repaired), "sanitised state is valid for commands");
});

test("pool helpers parse lines, create unique entries and exclude disabled entries", () => {
  const env = createEnvironment();
  const S = loadShared(env);
  assert.deepEqual(plain(S.parsePoolLines("  Hello \r\n\n World \n\t\n")), ["Hello", "World"]);
  assert.deepEqual(plain(S.parsePoolLines("")), []);
  assert.deepEqual(plain(S.parsePoolLines(null)), []);
  assert.deepEqual(plain(S.parsePoolLines(42)), []);

  const entry = S.createPoolEntry("  New entry  ", ["e-1", "e-2"]);
  assert.deepEqual(plain(entry), { id: "e-3", text: "New entry", enabled: true });
  assert.equal(S.createPoolEntry("   ", []), null);
  assert.equal(S.createPoolEntry("x".repeat(150), []).text.length, 120);
  assert.equal(S.entryTextError(""), "Entry text cannot be empty.");
  assert.match(S.entryTextError("a\nb"), /line breaks/);
  assert.match(S.entryTextError("x".repeat(121)), /120 characters/);
  assert.equal(S.entryTextError("Fine entry."), null);

  const pool = [
    { id: "a", text: "Alpha", enabled: false },
    { id: "b", text: "Bravo", enabled: true },
    { id: "c", text: "Charlie", enabled: true }
  ];
  for (let index = 0; index < 20; index += 1) {
    const picked = S.pickEntry(pool, { rng: () => index / 20 });
    assert.equal(picked.enabled, true);
    assert.notEqual(picked.id, "a", "disabled entries are never picked");
  }
  assert.equal(S.pickEntry([{ id: "a", text: "Alpha", enabled: false }], {}), null);
  assert.equal(S.pickEntry([], {}), null);

  // Avoid consecutive repeats when alternatives exist.
  const seen = new Set();
  for (let index = 0; index < 40; index += 1) {
    const picked = S.pickEntry(pool, { lastId: "b", allowRepeats: false, rng: () => (index % 10) / 10 });
    assert.notEqual(picked.id, "b");
    seen.add(picked.id);
  }
  assert.deepEqual([...seen].sort(), ["c"]);
  const single = S.pickEntry([{ id: "only", text: "Only", enabled: true }], { lastId: "only", allowRepeats: false, rng: () => 0.5 });
  assert.equal(single.id, "only");

  // Repeats allowed keeps the previous entry eligible.
  const repeated = S.pickEntry(
    [{ id: "x", text: "X", enabled: true }, { id: "y", text: "Y", enabled: true }],
    { lastId: "x", allowRepeats: true, rng: () => 0 }
  );
  assert.equal(repeated.id, "x");

  // Burst exclusion falls back to the enabled pool when every entry was used.
  const excluded = S.pickEntry(pool, { excludeIds: new Set(["b", "c"]), rng: () => 0.5 });
  assert.ok(excluded && (excluded.id === "b" || excluded.id === "c"), "exclusion fallback stays enabled");
});

test("interval formatting, milliseconds and burst presets are consistent", () => {
  const env = createEnvironment();
  const S = loadShared(env);
  assert.equal(S.formatInterval({ value: 10, unit: "seconds" }), "Every 10 seconds");
  assert.equal(S.formatInterval({ value: 1, unit: "seconds" }), "Every 1 second");
  assert.equal(S.formatInterval({ value: 1, unit: "minutes" }), "Every 1 minute");
  assert.equal(S.formatInterval({ value: 3, unit: "minutes" }), "Every 3 minutes");
  assert.equal(S.intervalMs({ value: 10, unit: "seconds" }), 10000);
  assert.equal(S.intervalMs({ value: 3, unit: "minutes" }), 180000);

  const defaults = S.textPulsesDefaults();
  const double = S.applyBurstPreset("double", defaults.burst);
  assert.deepEqual(plain(double), { preset: "double", count: 2, gapMs: 700, distinctEntries: true, newPosition: true, overlap: true });
  const triple = S.applyBurstPreset("triple", double);
  assert.equal(triple.preset, "triple");
  assert.equal(triple.count, 3);
  assert.equal(triple.gapMs, 500);
  const rapid = S.applyBurstPreset("rapid", triple);
  assert.equal(rapid.preset, "rapid");
  assert.equal(rapid.count, 5);
  assert.equal(rapid.gapMs, 150);
  const custom = S.applyBurstPreset("custom", rapid);
  assert.deepEqual(plain(custom), { ...plain(rapid), preset: "custom" });

  const mismatch = S.sanitiseTextPulses({ ...plain(defaults), burst: { ...plain(defaults.burst), preset: "triple", count: 4 } });
  assert.equal(mismatch.burst.preset, "custom");
  const autoMatched = S.sanitiseTextPulses({ ...plain(defaults), burst: { ...plain(defaults.burst), preset: "unknown" } });
  assert.equal(autoMatched.burst.preset, "triple");
  assert.equal(S.matchBurstPreset(2, 700, true), "double");
  assert.equal(S.matchBurstPreset(3, 500, false), "custom");
});

test("placement stays inside the safe central region and respects spread and bias", () => {
  const env = createEnvironment();
  const S = loadShared(env);
  const viewports = [[320, 240], [800, 600], [1280, 720], [1920, 1080], [360, 740]];
  const spreadConfigs = [
    { horizontalSpread: 0, verticalSpread: 0, centerBias: 0, minEdge: 32 },
    { horizontalSpread: 100, verticalSpread: 100, centerBias: 0, minEdge: 32 },
    { horizontalSpread: 60, verticalSpread: 45, centerBias: 50, minEdge: 32 },
    { horizontalSpread: 100, verticalSpread: 100, centerBias: 100, minEdge: 8 },
    { horizontalSpread: 30, verticalSpread: 80, centerBias: 75, minEdge: 120 }
  ];
  for (const [width, height] of viewports) {
    for (const config of spreadConfigs) {
      const edge = Math.min(config.minEdge, Math.min(width, height) / 4);
      const boxes = [
        { width: 120, height: 40 },
        { width: Math.floor(width * 0.8), height: 80 },
        { width: width * 3, height: height * 2 }
      ];
      for (const box of boxes) {
        const math = seededMath(width * 31 + height * 7 + config.minEdge);
        const rng = () => math.random();
        for (let sample = 0; sample < 40; sample += 1) {
          const position = S.computePosition({ width, height }, box, config, rng);
          const boxWidth = Math.min(box.width, Math.max(0, width - 2 * edge));
          const boxHeight = Math.min(box.height, Math.max(0, height - 2 * edge));
          assert.ok(Number.isInteger(position.x) && Number.isInteger(position.y), "integer coordinates");
          assert.ok(position.x >= edge - 1 && position.x <= width - edge - boxWidth + 1,
            "x inside safe region: " + JSON.stringify({ width, height, config, box, position }));
          assert.ok(position.y >= edge - 1 && position.y <= height - edge - boxHeight + 1,
            "y inside safe region: " + JSON.stringify({ width, height, config, box, position }));
        }
      }
    }
  }

  // Zero spread places text exactly at the centre.
  const centred = S.computePosition({ width: 1280, height: 720 }, { width: 200, height: 50 },
    { horizontalSpread: 0, verticalSpread: 0, centerBias: 0, minEdge: 32 }, seededMath(7).random);
  assert.deepEqual(plain(centred), { x: Math.round((1280 - 200) / 2), y: Math.round((720 - 50) / 2) });

  // Strong centre bias clusters placements closer to the centre on average.
  const spreadCfg = { horizontalSpread: 100, verticalSpread: 100, centerBias: 0, minEdge: 32 };
  const biasCfg = { ...spreadCfg, centerBias: 100 };
  const box = { width: 100, height: 40 };
  const run = config => {
    const math = seededMath(99);
    let total = 0;
    for (let index = 0; index < 200; index += 1) {
      const pos = S.computePosition({ width: 1280, height: 720 }, box, config, () => math.random());
      total += Math.abs(pos.x - (1280 - box.width) / 2);
    }
    return total / 200;
  };
  assert.ok(run(biasCfg) < run(spreadCfg), "bias pulls placements toward the centre");

  assert.equal(S.maxTextWidth({ width: 1280, height: 720 }, { minEdge: 32 }), 1216);
  assert.equal(S.maxTextWidth({ width: 100, height: 80 }, { minEdge: 120 }), 80);
  assert.equal(S.hexToRgba("#ff2d8d", 0.5), "rgba(255, 45, 141, 0.5)");
  assert.equal(S.hexToRgba("nope", 0.5), "rgba(0, 0, 0, 0)");
  assert.equal(S.pulsePeakOpacity(65), 0.65);
  assert.equal(S.pulsePeakOpacity(1), 0.1);
  assert.equal(S.pulseFadeOffset(100), 0);
  assert.equal(S.pulseFadeOffset(10), 0.9);
});

// ---------------------------------------------------------------------------
// Executor
// ---------------------------------------------------------------------------

test("executor registers commands and schedules single events locally on the Puppet", () => {
  const env = makeExecutorEnv();
  const S = env.S;
  const puppet = installExecutor(env);
  assert.ok(puppet.has("text-pulses.set"));
  assert.ok(puppet.has("text-pulses.clear"));
  assert.ok(puppet.has("text-pulses.get"));
  assert.equal(puppet.commands.get("text-pulses.set").metadata.controlId, "text-pulses");
  assert.equal(puppet.commands.get("text-pulses.set").metadata.action, "set");
  assert.ok(S.normaliseTextPulses(puppet.commands.get("text-pulses.set").metadata.defaultPayload), "default payload is valid");
  assert.deepEqual(plain(puppet.call("text-pulses.get")), plain(S.textPulsesDefaults()));

  assert.throws(() => puppet.call("text-pulses.set", { enabled: true }), /settings are invalid/);

  const config = validConfig(S, {
    enabled: true,
    interval: { value: 10, unit: "seconds" },
    pool: [{ id: "one", text: "Hello there", enabled: true }]
  });
  const result = puppet.call("text-pulses.set", config);
  assert.equal(result.enabled, true);
  assert.equal(env.clock.timers.size, 1, "one local schedule timer");

  env.clock.advance(9999);
  assert.equal(findByClass(env.document.documentElement, "pc-tp-text").length, 0);
  env.clock.advance(1);
  const layer = env.document.getElementById("pc-text-pulses-layer");
  assert.ok(layer, "layer exists after the first event");
  assert.equal(layer.style.zIndex, "2147483250");
  assert.equal(layer.getAttribute("aria-hidden"), "true");
  assert.ok(env.document.getElementById("pc-text-pulses-style"), "style tag injected once");
  assert.match(env.document.getElementById("pc-text-pulses-style").textContent, /\.pc-tp-text\{/);

  const texts = findByClass(layer, "pc-tp-text");
  assert.equal(texts.length, 1);
  assert.equal(texts[0].textContent, "Hello there");
  assert.equal(texts[0].style.fontSize, "32px");
  assert.equal(texts[0].style.color, "#ff4fa3");
  assert.equal(texts[0].style.fontWeight, "800");
  assert.equal(texts[0].style.maxWidth, "1216px");
  assert.ok(Number.parseInt(texts[0].style.left, 10) >= 32);
  assert.ok(hasClass(texts[0], "pc-tp-in-pop"), "entrance animation class applied");
  const pulses = findByClass(layer, "pc-tp-pulse");
  assert.equal(pulses.length, 2, "pulse ring count from config");
  assert.equal(pulses[0].style.width, String(Math.round(720 * 0.55)) + "px");
  assert.equal(pulses[0].style.background.includes("rgba(255, 45, 141, 0.65)"), true);
  assert.equal(pulses[0].style.animation.includes("pcTpPulse 900ms ease-out 0ms forwards"), true);

  env.clock.advance(2200);
  assert.equal(hasClass(texts[0], "pc-tp-out-fade"), true, "exit animation class applied");
  assert.equal(findByClass(layer, "pc-tp-pulse").length, 0, "pulse rings cleaned up after their duration");
  env.clock.advance(300);
  assert.equal(findByClass(layer, "pc-tp-text").length, 0, "text cleaned up after exit animation");
  assert.equal(env.clock.timers.size, 1, "next event remains scheduled");

  // The next single event fires after the configured interval from the first.
  env.clock.advance(7500);
  assert.equal(findByClass(layer, "pc-tp-text").length, 1);
  assert.equal(findByClass(layer, "pc-tp-text")[0].textContent, "Hello there");
  puppet.cleanup();
});

test("executor supports second and minute intervals, skips disabled entries and handles an empty pool", () => {
  const env = makeExecutorEnv();
  const S = env.S;
  const puppet = installExecutor(env);

  // Seconds
  puppet.call("text-pulses.set", validConfig(S, {
    enabled: true,
    interval: { value: 1, unit: "seconds" },
    pool: [
      { id: "off-1", text: "Hidden one", enabled: false },
      { id: "on-1", text: "Visible one", enabled: true },
      { id: "off-2", text: "Hidden two", enabled: false }
    ]
  }));
  env.clock.advance(1000);
  assert.equal(findByClass(env.document.documentElement, "pc-tp-text")[0].textContent, "Visible one");
  for (let index = 0; index < 4; index += 1) {
    env.clock.advance(1000);
    const active = findByClass(env.document.documentElement, "pc-tp-text");
    assert.ok(active.length >= 1);
    for (const node of active) assert.equal(node.textContent, "Visible one");
  }

  // Minutes
  puppet.call("text-pulses.set", validConfig(S, {
    enabled: true,
    interval: { value: 3, unit: "minutes" },
    pool: [{ id: "only", text: "Every three minutes", enabled: true }]
  }));
  env.clock.advance(179999);
  assert.equal(findByClass(env.document.documentElement, "pc-tp-text").length, 0);
  env.clock.advance(1);
  assert.equal(findByClass(env.document.documentElement, "pc-tp-text")[0].textContent, "Every three minutes");

  // Empty pool stays graceful and does not accumulate timers.
  puppet.call("text-pulses.set", validConfig(S, {
    enabled: true,
    interval: { value: 1, unit: "seconds" },
    pool: []
  }));
  env.clock.advance(10000);
  assert.equal(findByClass(env.document.documentElement, "pc-tp-text").length, 0);
  assert.equal(env.clock.timers.size, 1, "only one next-event timer remains");

  // Disabled-only pool also produces no text.
  puppet.call("text-pulses.set", validConfig(S, {
    enabled: true,
    interval: { value: 1, unit: "seconds" },
    pool: [{ id: "off", text: "Never shown", enabled: false }]
  }));
  env.clock.advance(5000);
  assert.equal(findByClass(env.document.documentElement, "pc-tp-text").length, 0);
  puppet.cleanup();
});

test("executor burst mode fires distinct entries with independent pulse delays and returns to the burst interval", () => {
  const env = makeExecutorEnv({ seed: 4242 });
  const S = env.S;
  const puppet = installExecutor(env);
  const pool = [
    { id: "a", text: "AAAA", enabled: true },
    { id: "b", text: "BBBB", enabled: true },
    { id: "c", text: "CCCC", enabled: true }
  ];
  puppet.call("text-pulses.set", validConfig(S, {
    enabled: true,
    mode: "burst",
    interval: { value: 5, unit: "seconds" },
    burst: { preset: "triple", count: 3, gapMs: 500, distinctEntries: true, newPosition: true, overlap: true },
    appearance: { ...plain(S.textPulsesDefaults().appearance), durationMs: 400, entrance: "none", exit: "fade" },
    pool
  }));
  env.clock.advance(5000);
  assert.equal(findByClass(env.document.documentElement, "pc-tp-text").length, 1);
  const seen = new Set(findByClass(env.document.documentElement, "pc-tp-text").map(node => node.textContent));
  assert.equal(findByClass(env.document.documentElement, "pc-tp-pulse").length, 2, "each event adds its own pulse rings");
  env.clock.advance(499);
  assert.equal(findByClass(env.document.documentElement, "pc-tp-text").length, 1, "second pulse waits for the gap");
  env.clock.advance(1);
  assert.equal(findByClass(env.document.documentElement, "pc-tp-text").length, 2);
  assert.equal(findByClass(env.document.documentElement, "pc-tp-pulse").length, 4, "pulse rings are independent per event");
  for (const node of findByClass(env.document.documentElement, "pc-tp-text")) seen.add(node.textContent);
  env.clock.advance(500);
  const burstTexts = findByClass(env.document.documentElement, "pc-tp-text");
  assert.equal(burstTexts.length, 2, "second and third pulses remain active after the first exits");
  for (const node of burstTexts) seen.add(node.textContent);
  assert.deepEqual([...seen].sort(), ["AAAA", "BBBB", "CCCC"], "distinct entries per burst");

  // Next burst starts one interval after the last pulse of this burst (t = 7000 + 5000).
  env.clock.advance(4999);
  assert.equal(findByClass(env.document.documentElement, "pc-tp-text").length, 0, "previous burst cleaned up");
  env.clock.advance(1);
  assert.equal(findByClass(env.document.documentElement, "pc-tp-text").length, 1, "next burst starts");
  puppet.cleanup();
});

test("executor burst newPosition false reuses the first position and overlap false queues animations", () => {
  const env = makeExecutorEnv({ seed: 77 });
  const S = env.S;
  const puppet = installExecutor(env);
  const pool = [
    { id: "a", text: "AAAA", enabled: true },
    { id: "b", text: "BBBB", enabled: true }
  ];
  const appearance = { ...plain(S.textPulsesDefaults().appearance), durationMs: 1000, entrance: "none", exit: "none" };
  puppet.call("text-pulses.set", validConfig(S, {
    enabled: true,
    mode: "burst",
    interval: { value: 2, unit: "seconds" },
    burst: { preset: "custom", count: 3, gapMs: 300, distinctEntries: false, newPosition: false, overlap: true },
    appearance,
    position: { horizontalSpread: 100, verticalSpread: 100, centerBias: 0, minEdge: 32 },
    pool
  }));
  env.clock.advance(2000);
  env.clock.advance(300);
  env.clock.advance(300);
  const nodes = findByClass(env.document.documentElement, "pc-tp-text");
  assert.equal(nodes.length, 3);
  assert.equal(new Set(nodes.map(node => node.style.left + ":" + node.style.top)).size, 1, "same position reused when newPosition is off");

  // Queue mode: gap 200 ms plus the full display duration and exit time between pulses.
  puppet.call("text-pulses.set", validConfig(S, {
    enabled: true,
    mode: "burst",
    interval: { value: 2, unit: "seconds" },
    burst: { preset: "custom", count: 2, gapMs: 200, distinctEntries: true, newPosition: true, overlap: false },
    appearance: { ...appearance, durationMs: 600, exit: "fade" },
    pool
  }));
  env.clock.advance(2000);
  assert.equal(findByClass(env.document.documentElement, "pc-tp-text").length, 1, "first queued pulse fires");
  env.clock.advance(1099);
  assert.equal(findByClass(env.document.documentElement, "pc-tp-text").length, 0, "second pulse waits for the first animation to finish");
  env.clock.advance(1);
  assert.equal(findByClass(env.document.documentElement, "pc-tp-text").length, 1, "second queued pulse fires after gap + display + exit");
  puppet.cleanup();
});

test("executor reschedules on config updates, disables cleanly and never duplicates layers or schedules", () => {
  const env = makeExecutorEnv();
  const S = env.S;
  const puppet = installExecutor(env);
  const base = validConfig(S, {
    enabled: true,
    interval: { value: 10, unit: "seconds" },
    pool: [{ id: "one", text: "Tick", enabled: true }]
  });

  puppet.call("text-pulses.set", base);
  env.clock.advance(3000);
  // Re-send an identical config while waiting: still one layer and one timer.
  puppet.call("text-pulses.set", base);
  puppet.call("text-pulses.set", base);
  env.clock.advance(4000);
  assert.equal(env.clock.timers.size, 1, "no duplicate schedules after repeated updates");
  assert.equal(findByClass(env.document.documentElement, "pc-tp-text").length, 0);

  // Updating the interval restarts the wait from the update.
  puppet.call("text-pulses.set", { ...base, interval: { value: 30, unit: "seconds" } });
  env.clock.advance(29000);
  assert.equal(findByClass(env.document.documentElement, "pc-tp-text").length, 0, "old interval was cancelled");
  env.clock.advance(1000);
  assert.equal(findByClass(env.document.documentElement, "pc-tp-text").length, 1, "new interval fires");
  assert.equal(env.document.getElementById("pc-text-pulses-layer") !== null, true);
  assert.equal(env.document.documentElement.children.filter(node => node.id === "pc-text-pulses-layer").length <= 1, true);

  // Disable cancels active nodes and pending timers immediately.
  puppet.call("text-pulses.set", { ...base, enabled: false });
  assert.equal(findByClass(env.document.documentElement, "pc-tp-text").length, 0);
  assert.equal(env.document.getElementById("pc-text-pulses-layer"), null, "layer removed on disable");
  assert.equal(env.clock.timers.size, 0, "pending timers cancelled on disable");
  env.clock.advance(100000);
  assert.equal(findByClass(env.document.documentElement, "pc-tp-text").length, 0);

  // Re-enable creates exactly one layer again and a single schedule.
  puppet.call("text-pulses.set", base);
  assert.equal(env.document.documentElement.children.filter(node => node.id === "pc-text-pulses-layer").length, 1);
  assert.equal(env.clock.timers.size, 1);
  env.clock.advance(10000);
  assert.equal(findByClass(env.document.documentElement, "pc-tp-text").length, 1);

  // Clear resets to defaults, removes the layer and cancels everything.
  const cleared = puppet.call("text-pulses.clear");
  assert.deepEqual(plain(cleared), plain(S.textPulsesDefaults()));
  assert.equal(env.document.getElementById("pc-text-pulses-layer"), null);
  assert.equal(env.clock.timers.size, 0);
  assert.deepEqual(plain(puppet.call("text-pulses.get")), plain(S.textPulsesDefaults()));

  // Cleanup unregisters commands and removes injected DOM.
  puppet.call("text-pulses.set", base);
  env.clock.advance(10000);
  puppet.cleanup();
  assert.equal(puppet.has("text-pulses.set"), false);
  assert.equal(puppet.has("text-pulses.clear"), false);
  assert.equal(puppet.has("text-pulses.get"), false);
  assert.equal(env.document.getElementById("pc-text-pulses-layer"), null);
  assert.equal(env.document.getElementById("pc-text-pulses-style"), null);
  assert.equal(env.clock.timers.size, 0);
  assert.throws(() => puppet.call("text-pulses.get"), /unavailable|not registered|command/i);
});

test("executor text appearance options apply shadow, outline, weight, opacity and animations", () => {
  const env = makeExecutorEnv();
  const S = env.S;
  const puppet = installExecutor(env);
  puppet.call("text-pulses.set", validConfig(S, {
    enabled: true,
    interval: { value: 10, unit: "seconds" },
    pool: [{ id: "one", text: "Long sentence that should wrap inside the safe area without leaving the screen edges at all", enabled: true }],
    appearance: {
      fontSize: 44, color: "#12ab34", opacity: 70, weight: "semibold", shadow: false, outline: true,
      durationMs: 800, entrance: "slide", exit: "shrink"
    },
    position: { horizontalSpread: 100, verticalSpread: 100, centerBias: 0, minEdge: 40 },
    pulse: { color: "#00ccff", intensity: 90, size: 40, durationMs: 400, fadeSpeed: 90, count: 3 }
  }));
  env.clock.advance(10000);
  const text = findByClass(env.document.documentElement, "pc-tp-text")[0];
  assert.equal(text.style.fontSize, "44px");
  assert.equal(text.style.color, "#12ab34");
  assert.equal(text.style.fontWeight, "600");
  assert.equal(text.style.opacity, "0.7");
  assert.equal(text.style.textShadow, "none");
  assert.equal(text.style.getPropertyValue("-webkit-text-stroke"), "1px rgba(8, 4, 12, 0.92)");
  assert.equal(hasClass(text, "pc-tp-in-slide"), true);
  assert.equal(text.style.maxWidth, String(1280 - 80) + "px");
  const pulses = findByClass(env.document.documentElement, "pc-tp-pulse");
  assert.equal(pulses.length, 3);
  assert.equal(pulses[1].style.animation.includes("70ms forwards"), true);
  assert.equal(pulses[0].style.background.includes("rgba(0, 204, 255, 0.9)"), true);
  env.clock.advance(800);
  assert.equal(hasClass(text, "pc-tp-out-shrink"), true);
  env.clock.advance(300);
  assert.equal(findByClass(env.document.documentElement, "pc-tp-text").length, 0);
  puppet.cleanup();
});

// ---------------------------------------------------------------------------
// Control workspace
// ---------------------------------------------------------------------------

test("control registers exact catalogue metadata and mounts the full workspace", () => {
  const env = makeControlEnv();
  const S = env.S;
  const registration = env.registration;
  assert.equal(registration.id, "text-pulses");
  assert.equal(registration.title, "Text Pulses");
  assert.equal(registration.description, "Show random words and coloured pulses around the middle of the Puppet's screen.");
  assert.deepEqual(plain(registration.keywords), ["text", "pulses", "pulse", "words", "sentences", "burst", "overlay", "screen", "colour", "color", "random", "timer"]);
  assert.equal(typeof registration.mount, "function");

  const mount = mountControl(env);
  assert.equal(findByClass(mount.workspace, "pc-text-pulses-control").length, 1);
  assert.equal(findByClass(mount.workspace, "ve-card").length >= 7, true, "all workspace sections render");
  assert.equal(findByClass(mount.workspace, "pc-tp-pool-row").length, 3, "default example entries");
  assert.equal(findByClass(mount.workspace, "pc-tp-pool-summary")[0].textContent, "3 of 3 entries enabled · 3 total");
  assert.equal(findByClass(mount.workspace, "pc-tp-interval-caption")[0].textContent, "Every 1 minute — time between pulses.");
  const burstCard = findByClass(mount.workspace, "pc-tp-burst-info")[0].parentNode.parentNode;
  assert.equal(burstCard.hidden, true, "burst settings hidden in single mode");
  assert.equal(mount.statusNode.textContent, "Ready to configure Text Pulses.");

  const toggle = findByClass(mount.workspace, "ve-toggle")[0];
  toggle.checked = true;
  toggle.dispatch("change");
  assert.equal(mount.sent.length, 1);
  assert.equal(mount.sent[0].command, "text-pulses.set");
  assert.equal(mount.sent[0].participantId, "2");
  assert.equal(mount.sent[0].payload.enabled, true);
  assert.ok(S.normaliseTextPulses(mount.sent[0].payload), "control sends valid settings");
  assert.equal(mount.settings["2:state"].enabled, true, "settings saved locally");

  // Response confirmation updates the status.
  mount.handlers.response({
    from: "2", command: "text-pulses.set", status: "ok",
    requestId: "req-1", controlRevision: 1, result: mount.sent[0].payload
  });
  assert.equal(mount.statusNode.textContent, "Text Pulses active on Puppet.");

  // Selection without a verified tether locks controls.
  mount.handlers.selection({ id: "2", label: "Alice", bonded: false });
  const ranges = findAll(mount.workspace, node => node.tagName === "INPUT" && node.type === "range");
  assert.ok(ranges.length > 10);
  assert.equal(ranges.every(node => node.disabled === true), true, "controls lock when the tether is not verified");
  assert.equal(findByClass(mount.workspace, "ve-toggle")[0].disabled, true);
  assert.match(mount.statusNode.textContent, /tether not verified/i);
  const sentBefore = mount.sent.length;
  const previewButton = findButton(mount.workspace, "Sample pulse");
  assert.equal(previewButton.disabled, false, "local preview buttons stay usable without a verified tether");
  previewButton.click();
  assert.equal(mount.sent.length, sentBefore, "locked settings send nothing from preview");
  assert.equal(findByClass(mount.stage, "pc-tp-preview-text").length, 1, "preview still works while settings are locked");
  mount.cleanup();
  assert.equal(mount.workspace.children.length, 0, "cleanup removes the workspace root");
});

test("control mode, interval and burst controls send validated settings and stay independent", () => {
  const env = makeControlEnv();
  const S = env.S;
  const mount = mountControl(env);
  const last = () => mount.sent[mount.sent.length - 1].payload;

  findButton(mount.workspace, "Burst").click();
  assert.equal(last().mode, "burst");
  assert.equal(findByClass(mount.workspace, "pc-tp-interval-caption")[0].textContent, "Every 1 minute — time between bursts.");
  const burstInfo = findByClass(mount.workspace, "pc-tp-burst-info")[0];
  assert.equal(burstInfo.textContent, "Time between bursts: Every 1 minute. Time between pulses inside a burst: 0.5 s (overlapping animations).");
  assert.equal(burstInfo.parentNode.parentNode.hidden, false, "burst settings visible in burst mode");
  assert.equal(burstInfo.parentNode.parentNode.style.display, "");

  // Burst presets change real burst values.
  findButton(mount.workspace, "Double").click();
  assert.deepEqual(plain(last().burst), { preset: "double", count: 2, gapMs: 700, distinctEntries: true, newPosition: true, overlap: true });
  findButton(mount.workspace, "Rapid Burst").click();
  assert.deepEqual(plain(last().burst), { preset: "rapid", count: 5, gapMs: 150, distinctEntries: true, newPosition: true, overlap: true });
  assert.equal(burstInfo.textContent.includes("0.15 s (overlapping animations)"), true);

  // Editing a burst value switches the preset to Custom Burst.
  const countRange = findByLabel(mount.workspace, "Pulses per burst", "range")[0];
  countRange.value = "4";
  countRange.dispatch("input");
  countRange.dispatch("change");
  assert.equal(last().burst.preset, "custom");
  assert.equal(last().burst.count, 4);
  assert.equal(last().burst.gapMs, 150, "gap stays independent of the burst count");

  const gapRange = findByLabel(mount.workspace, "Delay between pulses in a burst", "range")[0];
  gapRange.value = "1200";
  gapRange.dispatch("input");
  gapRange.dispatch("change");
  assert.equal(last().burst.gapMs, 1200);
  assert.equal(last().burst.count, 4);

  // Overlap toggle and queue wording.
  const overlapToggle = findByLabel(mount.workspace, "Overlap pulse animations", "checkbox")[0];
  overlapToggle.checked = false;
  overlapToggle.dispatch("change");
  assert.equal(last().burst.overlap, false);
  assert.equal(last().burst.preset, "custom", "mismatched preset falls back to custom");
  assert.equal(burstInfo.textContent.includes("queued animations"), true);

  // Interval quick presets and unit conversion.
  findButton(mount.workspace, "3 min").click();
  assert.deepEqual(plain(last().interval), { value: 3, unit: "minutes" });
  assert.equal(findByClass(mount.workspace, "pc-tp-interval-caption")[0].textContent, "Every 3 minutes — time between bursts.");
  assert.equal(burstInfo.textContent.startsWith("Time between bursts: Every 3 minutes."), true);

  findButton(mount.workspace, "Seconds").click();
  assert.deepEqual(plain(last().interval), { value: 180, unit: "seconds" });
  const intervalInput = findByClass(mount.workspace, "pc-tp-interval-value")[0];
  assert.equal(intervalInput.value, "180");
  intervalInput.value = "45";
  intervalInput.dispatch("change");
  assert.deepEqual(plain(last().interval), { value: 45, unit: "seconds" });

  intervalInput.value = "0";
  intervalInput.dispatch("change");
  assert.match(mount.statusNode.textContent, /whole number from 1 to 600 seconds/);
  assert.deepEqual(plain(last().interval), { value: 45, unit: "seconds" }, "invalid interval is rejected without sending");

  const repeatsToggle = findByLabel(mount.workspace, "Allow repeated entries", "checkbox")[0];
  repeatsToggle.checked = false;
  repeatsToggle.dispatch("change");
  assert.equal(last().allowRepeats, false);
  assert.ok(S.normaliseTextPulses(last()), "allowRepeats change sends valid settings");

  findButton(mount.workspace, "Single pulse").click();
  assert.equal(last().mode, "single");
  assert.equal(burstInfo.parentNode.parentNode.hidden, true, "burst settings hide again in single mode");
  mount.cleanup();
});

test("control appearance, position and pulse controls update settings and preview styling", () => {
  const env = makeControlEnv();
  const mount = mountControl(env);
  const last = () => mount.sent[mount.sent.length - 1].payload;

  const setSlider = (label, value) => {
    const range = findByLabel(mount.workspace, label, "range")[0];
    assert.ok(range, "slider exists: " + label);
    range.value = String(value);
    range.dispatch("input");
    range.dispatch("change");
  };
  setSlider("Text size", 48);
  assert.equal(last().appearance.fontSize, 48);
  setSlider("Text opacity", 60);
  assert.equal(last().appearance.opacity, 60);
  setSlider("Display duration", 3500);
  assert.equal(last().appearance.durationMs, 3500);
  setSlider("Horizontal spread", 80);
  assert.equal(last().position.horizontalSpread, 80);
  setSlider("Vertical spread", 70);
  assert.equal(last().position.verticalSpread, 70);
  setSlider("Central placement bias", 90);
  assert.equal(last().position.centerBias, 90);
  setSlider("Minimum edge distance", 50);
  assert.equal(last().position.minEdge, 50);
  setSlider("Pulse intensity", 85);
  assert.equal(last().pulse.intensity, 85);
  setSlider("Pulse size or spread", 75);
  assert.equal(last().pulse.size, 75);
  setSlider("Pulse duration", 1200);
  assert.equal(last().pulse.durationMs, 1200);
  setSlider("Fade-out speed", 30);
  assert.equal(last().pulse.fadeSpeed, 30);
  setSlider("Pulses per event", 4);
  assert.equal(last().pulse.count, 4);

  const colorInput = findByLabel(mount.workspace, "Text colour", "color")[0];
  colorInput.value = "#22ddaa";
  colorInput.dispatch("input");
  colorInput.dispatch("change");
  assert.equal(last().appearance.color, "#22ddaa");
  assert.equal(colorInput.parentNode.children[0].children[1].textContent, "#22DDAA");
  const pulseColor = findByLabel(mount.workspace, "Pulse colour", "color")[0];
  pulseColor.value = "#aa33ff";
  pulseColor.dispatch("change");
  assert.equal(last().pulse.color, "#aa33ff");

  const weight = findByLabel(mount.workspace, "Text weight")[0];
  weight.value = "semibold";
  weight.dispatch("change");
  assert.equal(last().appearance.weight, "semibold");
  const entrance = findByLabel(mount.workspace, "Entrance animation")[0];
  entrance.value = "slide";
  entrance.dispatch("change");
  assert.equal(last().appearance.entrance, "slide");
  const exit = findByLabel(mount.workspace, "Exit animation")[0];
  exit.value = "shrink";
  exit.dispatch("change");
  assert.equal(last().appearance.exit, "shrink");

  const shadow = findByLabel(mount.workspace, "Text shadow", "checkbox")[0];
  shadow.checked = false;
  shadow.dispatch("change");
  assert.equal(last().appearance.shadow, false);
  const outline = findByLabel(mount.workspace, "Text outline", "checkbox")[0];
  outline.checked = true;
  outline.dispatch("change");
  assert.equal(last().appearance.outline, true);

  // The local preview reflects the new styling.
  findButton(mount.workspace, "Sample pulse").click();
  const text = findByClass(mount.stage, "pc-tp-preview-text")[0];
  assert.ok(text, "preview text rendered");
  assert.equal(text.style.fontSize, "48px");
  assert.equal(text.style.color, "#22ddaa");
  assert.equal(text.style.fontWeight, "600");
  assert.equal(text.style.opacity, "0.6");
  assert.equal(text.style.textShadow, "none");
  assert.equal(text.style.getPropertyValue("-webkit-text-stroke"), "1px rgba(8, 4, 12, 0.92)");
  assert.equal(hasClass(text, "pc-tp-pv-in-slide"), true);
  const pulses = findByClass(mount.stage, "pc-tp-preview-pulse");
  assert.equal(pulses.length, 4);
  assert.equal(pulses[0].style.background.includes("rgba(170, 51, 255, 0.85)"), true);
  mount.cleanup();
});

test("control pool editor adds lines, validates entries, toggles, edits, removes, clears and restores", () => {
  const env = makeControlEnv();
  const S = env.S;
  const mount = mountControl(env);
  const last = () => mount.sent[mount.sent.length - 1].payload;
  const textarea = findByClass(mount.workspace, "pc-tp-pool-input")[0];

  textarea.value = "Hello\n\nWorld\r\nThird";
  findButton(mount.workspace, "Add entries").click();
  assert.equal(findByClass(mount.workspace, "pc-tp-pool-row").length, 6);
  assert.deepEqual(last().pool.map(entry => entry.text), ["Good pet.", "Obey.", "You belong to me.", "Hello", "World", "Third"]);
  assert.equal(last().pool.every(entry => S.POOL_ID.test(entry.id)), true);
  assert.equal(new Set(last().pool.map(entry => entry.id)).size, 6, "entry ids are unique");
  assert.equal(textarea.value, "", "textarea clears after import");
  assert.ok(S.normaliseTextPulses(last()));

  // Empty import is rejected.
  const sentBefore = mount.sent.length;
  textarea.value = "\n \n";
  findButton(mount.workspace, "Add entries").click();
  assert.equal(mount.sent.length, sentBefore);
  assert.equal(mount.statusNode.textContent, "Type at least one entry, one per line.");
  assert.equal(mount.statusNode.dataset.tone, "error");

  // Over-long line is rejected.
  textarea.value = "x".repeat(S.LIMITS.MAX_ENTRY_CHARS + 1);
  findButton(mount.workspace, "Add entries").click();
  assert.equal(mount.sent.length, sentBefore);
  assert.match(mount.statusNode.textContent, /at most 120 characters/);

  // Toggle one entry off.
  const firstCheck = findByClass(mount.workspace, "pc-tp-pool-check")[0];
  firstCheck.checked = false;
  firstCheck.dispatch("change");
  assert.equal(last().pool[0].enabled, false);
  assert.equal(findByClass(mount.workspace, "pc-tp-pool-summary")[0].textContent, "5 of 6 entries enabled · 6 total");

  // Edit an entry.
  const secondText = findByClass(mount.workspace, "pc-tp-pool-text")[1];
  secondText.value = "  Edited text  ";
  secondText.dispatch("change");
  assert.equal(last().pool[1].text, "Edited text");

  // Invalid edit is rejected and reverted.
  const sentBeforeEdit = mount.sent.length;
  secondText.value = "   ";
  secondText.dispatch("change");
  assert.equal(mount.sent.length, sentBeforeEdit);
  assert.equal(secondText.value, "Edited text");
  assert.equal(mount.statusNode.textContent, "Entry text cannot be empty.");

  // Remove one entry.
  findByClass(mount.workspace, "pc-tp-pool-remove")[0].click();
  assert.equal(last().pool.length, 5);
  assert.equal(last().pool.some(entry => entry.text === "Good pet."), false);
  assert.equal(findByClass(mount.workspace, "pc-tp-pool-row").length, 5);

  // Clear the pool.
  findButton(mount.workspace, "Clear pool").click();
  assert.equal(last().pool.length, 0);
  assert.equal(findByClass(mount.workspace, "pc-tp-pool-row").length, 0);
  assert.equal(findByClass(mount.workspace, "pc-tp-pool-summary")[0].textContent, "0 of 0 entries enabled · 0 total");
  assert.ok(S.normaliseTextPulses(last()), "empty pool is valid");

  // Restore examples.
  findButton(mount.workspace, "Restore examples").click();
  assert.deepEqual(last().pool, plain(S.examplePool()));
  assert.equal(findByClass(mount.workspace, "pc-tp-pool-row").length, 3);

  // Pool limit: 31 lines are capped at 30 entries with a clear message.
  findButton(mount.workspace, "Clear pool").click();
  const lines = Array.from({ length: 31 }, (_, index) => "Entry " + (index + 1));
  textarea.value = lines.join("\n");
  findButton(mount.workspace, "Add entries").click();
  assert.equal(last().pool.length, S.LIMITS.MAX_POOL_ENTRIES);
  assert.equal(findByClass(mount.workspace, "pc-tp-pool-row").length, 30);
  assert.match(mount.statusNode.textContent, /Added 30 entries to the pool\. The pool limit is 30, so extra lines were skipped\./);
  assert.ok(S.normaliseTextPulses(last()));
  mount.cleanup();
});

test("control preview demonstrates sample and triple burst locally without sending commands", () => {
  const env = makeControlEnv({ seed: 2024 });
  const mount = mountControl(env);
  const sentBefore = mount.sent.length;
  const caption = findByClass(mount.workspace, "pc-tp-preview-caption")[0];
  const stage = mount.stage;

  findButton(mount.workspace, "Sample pulse").click();
  assert.equal(mount.sent.length, sentBefore, "preview never sends commands");
  assert.match(caption.textContent, /^Preview: “.+”\. Preview only/);
  let texts = findByClass(stage, "pc-tp-preview-text");
  assert.equal(texts.length, 1);
  assert.equal(findByClass(stage, "pc-tp-preview-pulse").length, 2);
  assert.equal(texts[0].style.fontSize, "32px");
  assert.equal(texts[0].style.color, "#ff4fa3");
  assert.ok(Number.parseInt(texts[0].style.left, 10) >= 32);
  assert.ok(Number.parseInt(texts[0].style.top, 10) >= 32);

  // Preview animations clean up themselves.
  env.clock.advance(2200);
  assert.equal(hasClass(texts[0], "pc-tp-pv-out-fade"), true);
  env.clock.advance(320);
  assert.equal(findByClass(stage, "pc-tp-preview-text").length, 0, "preview text cleaned up");
  env.clock.advance(1200);
  assert.equal(findByClass(stage, "pc-tp-preview-pulse").length, 0, "preview pulses cleaned up");

  // Triple burst fires three distinct entries 450 ms apart.
  findButton(mount.workspace, "Triple burst").click();
  assert.equal(findByClass(stage, "pc-tp-preview-text").length, 1);
  env.clock.advance(450);
  assert.equal(findByClass(stage, "pc-tp-preview-text").length, 2);
  env.clock.advance(450);
  texts = findByClass(stage, "pc-tp-preview-text");
  assert.equal(texts.length, 3);
  assert.deepEqual([...new Set(texts.map(node => node.textContent))].sort(), ["Good pet.", "Obey.", "You belong to me."]);
  assert.match(caption.textContent, /pulse 3 of 3/);
  env.clock.advance(5000);
  assert.equal(findByClass(stage, "pc-tp-preview-text").length, 0);
  assert.equal(findByClass(stage, "pc-tp-preview-pulse").length, 0);

  // Burst preview uses the configured burst count and gap.
  findButton(mount.workspace, "Burst").click();
  findButton(mount.workspace, "Rapid Burst").click();
  const sentAfterConfig = mount.sent.length;
  findButton(mount.workspace, "Burst preview").click();
  assert.equal(mount.sent.length, sentAfterConfig, "burst preview sends nothing");
  env.clock.advance(100);
  let created = 1;
  for (let step = 0; step < 4; step += 1) {
    env.clock.advance(150);
    created += 1;
  }
  assert.equal(caption.textContent.includes("pulse 5 of 5"), true, "configured burst count previewed");
  env.clock.advance(5000);
  assert.equal(findByClass(stage, "pc-tp-preview-text").length, 0);

  // Disabled entries are excluded from preview selection.
  const checks = findByClass(mount.workspace, "pc-tp-pool-check");
  checks[0].checked = false;
  checks[0].dispatch("change");
  checks[1].checked = false;
  checks[1].dispatch("change");
  findButton(mount.workspace, "Sample pulse").click();
  texts = findByClass(stage, "pc-tp-preview-text");
  assert.equal(texts.length, 1);
  assert.equal(texts[0].textContent, "You belong to me.");
  env.clock.advance(5000);

  // Empty enabled pool is handled gracefully.
  checks[2].checked = false;
  checks[2].dispatch("change");
  findButton(mount.workspace, "Sample pulse").click();
  assert.equal(caption.textContent, "Add at least one enabled entry to preview text pulses.");
  assert.equal(findByClass(stage, "pc-tp-preview-text").length, 0);

  // Cleanup removes pending preview timers and nodes.
  checks[2].checked = true;
  checks[2].dispatch("change");
  findButton(mount.workspace, "Sample pulse").click();
  assert.equal(findByClass(stage, "pc-tp-preview-text").length, 1);
  mount.cleanup();
  assert.equal(env.clock.timers.size, 0, "preview timers cleared on unmount");
  assert.equal(findByClass(env.document.documentElement, "pc-tp-preview-text").length, 0);
});

test("control reset restores defaults, reloads saved state and sends the reset", () => {
  const env = makeControlEnv();
  const S = env.S;
  const mount = mountControl(env);
  const last = () => mount.sent[mount.sent.length - 1].payload;

  findByClass(mount.workspace, "ve-toggle")[0].checked = true;
  findByClass(mount.workspace, "ve-toggle")[0].dispatch("change");
  findButton(mount.workspace, "Burst").click();
  findButton(mount.workspace, "10 s").click();
  const textarea = findByClass(mount.workspace, "pc-tp-pool-input")[0];
  textarea.value = "Custom line";
  findButton(mount.workspace, "Add entries").click();
  assert.equal(last().enabled, true);
  assert.equal(last().mode, "burst");
  assert.deepEqual(plain(last().interval), { value: 10, unit: "seconds" });
  assert.equal(last().pool.length, 4);

  findButton(mount.workspace, "Reset to defaults").click();
  const reset = last();
  assert.deepEqual(plain(reset), plain(S.textPulsesDefaults()));
  assert.ok(S.normaliseTextPulses(reset));
  assert.equal(findByClass(mount.workspace, "pc-tp-pool-row").length, 3);
  assert.equal(findByClass(mount.workspace, "pc-tp-interval-caption")[0].textContent, "Every 1 minute — time between pulses.");
  assert.equal(findByClass(mount.workspace, "pc-tp-burst-info")[0].parentNode.parentNode.hidden, true);
  assert.equal(findByClass(mount.workspace, "ve-toggle")[0].checked, false);

  // Saved local state is restored when the control mounts again.
  mount.cleanup();
  const savedBurst = {
    ...plain(S.textPulsesDefaults()),
    enabled: true,
    mode: "burst",
    interval: { value: 3, unit: "minutes" }
  };
  const second = mountControl(env, { settings: { "2:state": savedBurst } });
  assert.equal(second.sent.length, 0, "mounting alone sends nothing");
  assert.equal(findByClass(second.workspace, "ve-toggle")[0].checked, true, "saved enabled state restored");
  assert.equal(findByClass(second.workspace, "pc-tp-interval-caption")[0].textContent, "Every 3 minutes — time between bursts.");
  assert.equal(findByClass(second.workspace, "pc-tp-burst-info")[0].parentNode.parentNode.hidden, false);
  assert.equal(findByLabel(second.workspace, "Delay between pulses in a burst", "range")[0].value, "500");
  second.cleanup();

  // An authoritative control-state payload takes precedence over local settings.
  const authoritative = {
    ...plain(S.textPulsesDefaults()),
    enabled: true,
    appearance: { ...plain(S.textPulsesDefaults().appearance), color: "#00ff88", fontSize: 52 }
  };
  const third = mountControl(env, {
    settings: { "2:state": plain(S.textPulsesDefaults()) },
    controlState: { enabled: true, status: "active", revision: 2, payload: authoritative }
  });
  assert.equal(findByClass(third.workspace, "ve-toggle")[0].checked, true);
  assert.equal(findByLabel(third.workspace, "Text size", "range")[0].value, "52");
  assert.equal(findByLabel(third.workspace, "Text colour", "color")[0].value, "#00ff88");
  third.cleanup();
});
