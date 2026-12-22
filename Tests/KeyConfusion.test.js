"use strict";

// Focused regression coverage for the standalone Key Confusion feature.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const plain = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

const inputSource = read("Features/Input-Hook-Shared.js");
const sharedSource = read("Features/Key-Confusion-Shared.js");
const executorSource = read("Features/Executors/Key-Confusion.js");
const controlSource = read("Features/Controls/Key-Confusion.js");
const uiSource = read("Features/Visual-Effects-UI.js");

class FakeStyle {
  setProperty(name, value) { this[String(name)] = String(value); }
  removeProperty(name) { const old = this[String(name)]; delete this[String(name)]; return old || ""; }
  getPropertyValue(name) { return this[String(name)] === undefined ? "" : String(this[String(name)]); }
}

function listenerOptions(options) {
  return typeof options === "boolean" ? options : !!(options && options.capture);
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
    for (const child of this.children) child.parentNode = null;
    this.children = [];
  }
  get firstChild() { return this.children[0] || null; }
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
  addEventListener(type, handler, options) {
    if (typeof handler !== "function") return;
    const capture = listenerOptions(options);
    const list = this.listeners[type] || (this.listeners[type] = []);
    if (!list.some(item => item.handler === handler && item.capture === capture)) {
      list.push({ handler, capture });
    }
  }
  removeEventListener(type, handler, options) {
    const capture = listenerOptions(options);
    if (!this.listeners[type]) return;
    this.listeners[type] = this.listeners[type].filter(item =>
      !(item.handler === handler && item.capture === capture));
  }
  _invoke(type, event, captureOnly) {
    const entries = [...(this.listeners[type] || [])];
    for (const entry of entries) {
      if (captureOnly !== undefined && entry.capture !== captureOnly) continue;
      if (event._stoppedImmediate) break;
      event.currentTarget = this;
      entry.handler.call(this, event);
    }
  }
  dispatch(type, values = {}) {
    const event = {
      type, target: this, currentTarget: this, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this._stopped = true; },
      stopImmediatePropagation() { this._stoppedImmediate = true; this._stopped = true; },
      ...values
    };
    if (!event.target) event.target = this;
    this._invoke(type, event);
    return event;
  }
  dispatchEvent(event) {
    if (!event || typeof event !== "object") return true;
    if (!event.target) event.target = this;
    const win = this.ownerDocument && this.ownerDocument.defaultView;
    if (win) {
      win._invoke(event.type, event, true);
      if (!event._stopped && !event._stoppedImmediate) {
        this._invoke(event.type, event, true);
        if (!event._stopped && !event._stoppedImmediate) this._invoke(event.type, event, false);
      }
      if (!event._stopped && !event._stoppedImmediate) win._invoke(event.type, event, false);
    } else {
      this._invoke(event.type, event);
    }
    return !(event.defaultPrevented === true);
  }
  click() {
    if (this.disabled) return;
    this.dispatch("click");
  }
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
  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this.append(...nodes);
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

function byClass(start, name) {
  return findElements(start, node => String(node.className || "").split(/\s+/).includes(name));
}

function byAria(start, label) {
  return findElements(start, node =>
    typeof node.getAttribute === "function" && node.getAttribute("aria-label") === label);
}

function byText(start, tag, text) {
  return findElements(start, node =>
    String(node.tagName || "").toUpperCase() === tag && node.textContent === text);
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
    now += ms;
    for (const [id, item] of [...timers.entries()]) {
      if (item.at <= now) {
        timers.delete(id);
        item.fn();
      }
    }
  }
  return { now: () => now, setTimeout: setTimeoutFn, clearTimeout: clearTimeoutFn, advance };
}

function createEnvironment() {
  const logger = { info() {}, warn() {}, error() {}, log() {} };
  const clock = createClock();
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
      if (document.listeners[type]) {
        document.listeners[type] = document.listeners[type].filter(item => item !== handler);
      }
    },
    dispatch(type, values = {}) {
      const event = { type, target: document, currentTarget: document, preventDefault() {}, ...values };
      for (const handler of [...(document.listeners[type] || [])]) handler(event);
      return event;
    }
  };
  document.documentElement = new FakeElement("html", document);
  document.head = new FakeElement("head", document);
  document.body = new FakeElement("body", document);
  document.documentElement.append(document.head, document.body);
  document.documentElement.parentNode = null;

  const window = {
    document, console: logger,
    innerWidth: 1280, innerHeight: 800,
    performance: { now: () => clock.now() },
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    listeners: {},
    addEventListener(type, handler, options) {
      if (typeof handler !== "function") return;
      const capture = listenerOptions(options);
      const list = window.listeners[type] || (window.listeners[type] = []);
      if (!list.some(item => item.handler === handler && item.capture === capture)) {
        list.push({ handler, capture });
      }
    },
    removeEventListener(type, handler, options) {
      const capture = listenerOptions(options);
      if (!window.listeners[type]) return;
      window.listeners[type] = window.listeners[type].filter(item =>
        !(item.handler === handler && item.capture === capture));
    },
    _invoke(type, event, captureOnly) {
      const entries = [...(window.listeners[type] || [])];
      for (const entry of entries) {
        if (captureOnly !== undefined && entry.capture !== captureOnly) continue;
        if (event._stoppedImmediate) break;
        event.currentTarget = window;
        entry.handler.call(window, event);
      }
    },
    dispatch(type, values = {}) {
      const event = {
        type, target: window, currentTarget: window, defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() { this._stopped = true; },
        stopImmediatePropagation() { this._stoppedImmediate = true; this._stopped = true; },
        ...values
      };
      if (!event.target) event.target = window;
      window._invoke(type, event, true);
      if (!event._stopped && !event._stoppedImmediate) window._invoke(type, event, false);
      return event;
    },
    listenerCount(type, capture) {
      return (window.listeners[type] || []).filter(item =>
        capture === undefined || item.capture === capture).length;
    }
  };
  window.window = window;
  document.defaultView = window;

  const context = vm.createContext({
    window, document, console: logger,
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    performance: window.performance, Date, Math
  });
  return { window, document, context, clock, logger };
}

function loadScript(env, source, filename) {
  vm.runInContext(source, env.context, { filename });
}

function loadSharedEnv() {
  const env = createEnvironment();
  loadScript(env, inputSource, "Features/Input-Hook-Shared.js");
  loadScript(env, sharedSource, "Features/Key-Confusion-Shared.js");
  env.INPUT = env.window.PuppetClientInputShared;
  env.S = env.window.PuppetClientKeyConfusionShared;
  return env;
}

function loadExecutorEnv() {
  const env = loadSharedEnv();
  const modules = new Map();
  env.window.PuppetClientPuppetFeatures = {
    registerModule(definition) { modules.set(definition.id, definition); return () => modules.delete(definition.id); },
    unregisterModule(id) { modules.delete(id); },
    getModules: () => [...modules.keys()]
  };
  loadScript(env, executorSource, "Features/Executors/Key-Confusion.js");
  assert.ok(modules.has("key-confusion"), "executor module registers");
  const commands = new Map();
  const puppet = {
    id: "1",
    registerCommand(name, handler, metadata = {}) {
      commands.set(name, { handler, metadata });
      return () => commands.delete(name);
    },
    setControlApplied() {}
  };
  env.modules = modules;
  env.commands = commands;
  env.install = () => {
    env.cleanup = modules.get("key-confusion").register(puppet);
    assert.equal(typeof env.cleanup, "function", "executor returns cleanup");
    return env.cleanup;
  };
  env.call = (name, payload) => {
    const entry = commands.get(name);
    assert.ok(entry, "missing command " + name);
    return entry.handler(payload, { isRestore: false });
  };
  env.gameArea = env.document.createElement("canvas");
  env.gameArea.id = "MainCanvas";
  env.document.body.append(env.gameArea);
  env.delivered = [];
  env.window.addEventListener("keydown", event => env.delivered.push({
    type: "keydown", code: event.code,
    synthetic: env.INPUT.isSyntheticEvent(event),
    repeat: event.repeat === true,
    prevented: event.defaultPrevented === true
  }), false);
  env.window.addEventListener("keyup", event => env.delivered.push({
    type: "keyup", code: event.code,
    synthetic: env.INPUT.isSyntheticEvent(event),
    repeat: event.repeat === true,
    prevented: event.defaultPrevented === true
  }), false);
  env.keyEvent = (type, code, extra = {}) => ({
    type, code, key: code, keyCode: Number(extra.keyCode) || 0,
    repeat: extra.repeat === true,
    ctrlKey: extra.ctrlKey === true,
    metaKey: extra.metaKey === true,
    altKey: extra.altKey === true,
    shiftKey: extra.shiftKey === true,
    isComposing: extra.isComposing === true,
    defaultPrevented: false,
    _stopped: false, _stoppedImmediate: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this._stopped = true; },
    stopImmediatePropagation() { this._stoppedImmediate = true; this._stopped = true; }
  });
  env.dispatchKey = (type, code, extra = {}, target = env.gameArea) => {
    const event = env.keyEvent(type, code, extra);
    target.dispatchEvent(event);
    return event;
  };
  env.enabledConfig = (overrides = {}) => plain({
    ...env.S.keyConfusionDefaults(),
    enabled: true,
    ...overrides
  });
  return env;
}

function loadControlEnv() {
  const env = loadSharedEnv();
  loadScript(env, uiSource, "Features/Visual-Effects-UI.js");
  const registration = { value: null };
  env.window.PuppetClientControlPanel = {
    registerControl(definition) { registration.value = definition; return () => {}; }
  };
  loadScript(env, controlSource, "Features/Controls/Key-Confusion.js");
  env.registration = registration.value;
  assert.ok(env.registration, "control registers");
  return env;
}

function mountControl(env) {
  const settings = {};
  const sent = [];
  let responseHandler = null;
  let selectionHandler = null;
  let participantHandler = null;
  let controlStateRecord = null;
  const selected = { id: "2", label: "Alice", bonded: true, metadata: {} };
  const context = {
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
    getControlState() { return controlStateRecord; },
    getControlStatus() {
      return { status: "none", label: "Not set", enabled: false, revision: 0, applied: false, pending: false, error: null };
    },
    getLibrary() { return null; },
    setLibrary() { return null; },
    setStatus() {}
  };
  const workspace = env.document.createElement("div");
  env.document.body.append(workspace);
  const cleanup = env.registration.mount(context, workspace);
  assert.equal(typeof cleanup, "function", "mount returns cleanup");
  return {
    context, workspace, cleanup, settings, sent,
    get responseHandler() { return responseHandler; },
    get selectionHandler() { return selectionHandler; },
    get participantHandler() { return participantHandler; },
    set controlStateRecord(value) { controlStateRecord = value; },
    selected
  };
}

// ---------------------------------------------------------------------------
// Shared model
// ---------------------------------------------------------------------------

test("Key Confusion shared model exposes defaults, presets and strict validation", () => {
  const { S, INPUT } = loadSharedEnv();
  assert.ok(S);
  assert.equal(Object.isFrozen(S), true);
  assert.deepEqual([...S.PRESET_NAMES], ["light", "reversed", "custom"]);
  assert.equal(S.PRESETS.light.label, "Light Confusion");
  assert.equal(S.PRESETS.reversed.label, "Reversed");
  assert.equal(S.PRESETS.custom.label, "Custom");

  const defaults = S.keyConfusionDefaults();
  assert.equal(defaults.enabled, false);
  assert.equal(defaults.preset, "light");
  assert.equal(defaults.mappings.length, 2);
  assert.deepEqual(plain(defaults.mappings.map(item => [item.from, item.to, item.enabled])), [
    ["ArrowLeft", "ArrowRight", true],
    ["ArrowRight", "ArrowLeft", true]
  ]);
  assert.equal(S.matchKeyConfusionPreset(defaults), "light");
  assert.equal(S.normaliseKeyConfusion(defaults).preset, "light");

  const reversed = S.applyKeyConfusionPreset("reversed");
  assert.equal(reversed.enabled, false);
  assert.equal(reversed.preset, "reversed");
  assert.equal(reversed.mappings.length, 4);
  assert.equal(S.matchKeyConfusionPreset({ ...reversed, enabled: true }), "reversed");
  assert.notEqual(S.normaliseKeyConfusion(reversed), null);
  const custom = S.applyKeyConfusionPreset("custom");
  assert.equal(custom.preset, "custom");
  assert.equal(custom.mappings.length, 0);
  assert.equal(S.matchKeyConfusionPreset(custom), "custom");

  // Lenient sanitising repairs stored data, drops duplicates/self-maps and clamps.
  const repaired = S.sanitiseKeyConfusion({
    enabled: "yes",
    preset: "unknown",
    mappings: [
      { id: "bad id!", from: "Left", to: "Right", enabled: true },
      { id: "dup", from: "ArrowLeft", to: "ArrowDown", enabled: true },
      { id: "self", from: "ArrowUp", to: "ArrowUp", enabled: true },
      { id: "unknown", from: "Shift", to: "ArrowDown", enabled: true },
      null
    ]
  });
  assert.equal(repaired.enabled, false);
  assert.equal(repaired.preset, "light");
  assert.equal(repaired.mappings.length, 1);
  assert.equal(repaired.mappings[0].from, "ArrowLeft");
  assert.equal(repaired.mappings[0].to, "ArrowRight");
  assert.match(repaired.mappings[0].id, /^[a-z0-9][a-z0-9-]*$/i);
  assert.equal(repaired.mappings[0].enabled, true);
  assert.equal(S.matchKeyConfusionPreset(custom), "custom");
  assert.equal(S.matchKeyConfusionPreset({
    enabled: false, preset: "custom",
    mappings: [{ id: "a", from: "KeyW", to: "ArrowUp", enabled: true }]
  }), "custom");
  assert.equal(S.sanitiseKeyConfusion({ mappings: [] }).enabled, false);
  assert.equal(S.sanitiseKeyConfusion({ mappings: [] }).preset, "light");

  // Strict normalising rejects malformed, duplicate and self mappings.
  assert.equal(S.normaliseKeyConfusion(null), null);
  assert.equal(S.normaliseKeyConfusion([]), null);
  assert.equal(S.normaliseKeyConfusion("bad"), null);
  assert.equal(S.normaliseKeyConfusion({ ...defaults, enabled: "true" }), null);
  assert.equal(S.normaliseKeyConfusion({ ...defaults, preset: "wild" }), null);
  assert.equal(S.normaliseKeyConfusion({ ...defaults, extra: true }), null);
  assert.equal(S.normaliseKeyConfusion({
    ...defaults,
    mappings: [{ id: "a", from: "ArrowLeft", to: "ArrowLeft", enabled: true }]
  }), null);
  assert.equal(S.normaliseKeyConfusion({
    ...defaults,
    mappings: [
      { id: "a", from: "ArrowLeft", to: "ArrowRight", enabled: true },
      { id: "b", from: "ArrowLeft", to: "ArrowDown", enabled: true }
    ]
  }), null, "duplicate original key is rejected");
  assert.equal(S.normaliseKeyConfusion({
    ...defaults,
    mappings: [
      { id: "a", from: "ArrowLeft", to: "ArrowRight", enabled: true },
      { id: "a", from: "ArrowUp", to: "ArrowDown", enabled: true }
    ]
  }), null, "duplicate mapping id is rejected");
  assert.equal(S.normaliseKeyConfusion({
    ...defaults,
    mappings: [{ id: "a", from: "ArrowLeft", to: "ArrowRight", enabled: "yes" }]
  }), null);
  assert.equal(S.normaliseKeyConfusion({
    ...defaults,
    mappings: [{ id: "bad id", from: "ArrowLeft", to: "ArrowRight", enabled: true }]
  }), null);
  assert.equal(S.normaliseKeyConfusion({
    ...defaults,
    mappings: [{ id: "a", from: "Shift", to: "ArrowRight", enabled: true }]
  }), null, "unsupported keys are rejected");
  const nine = [];
  for (const code of INPUT.SUPPORTED_KEY_CODES) {
    nine.push({ id: "m" + nine.length, from: code, to: "ArrowUp", enabled: true });
  }
  nine[0] = { id: "m0", from: "ArrowUp", to: "ArrowDown", enabled: true };
  nine.push({ id: "m9", from: "ArrowLeft", to: "ArrowRight", enabled: true });
  const tooMany = S.normaliseKeyConfusion({ enabled: true, preset: "custom", mappings: nine });
  assert.equal(tooMany, null, "more than eight mappings is rejected");
  assert.ok(JSON.stringify(S.normaliseKeyConfusion(reversed)).length < S.MAX_CONFIG_CHARS);

  // resolveCode handles enabled state, individual mapping off and aliases.
  assert.equal(S.resolveCode({ ...defaults, enabled: false }, "ArrowLeft"), null);
  assert.equal(S.resolveCode({ ...defaults, enabled: true }, "ArrowLeft"), "ArrowRight");
  assert.equal(S.resolveCode({ ...defaults, enabled: true }, "Left"), "ArrowRight");
  assert.equal(S.resolveCode({ ...defaults, enabled: true }, "ArrowUp"), null);
  const oneOff = { ...defaults, enabled: true, mappings: defaults.mappings.map((item, index) =>
    index === 0 ? { ...item, enabled: false } : item) };
  assert.equal(S.resolveCode(oneOff, "ArrowLeft"), null);
  assert.equal(S.resolveCode(oneOff, "ArrowRight"), "ArrowLeft");
});

// ---------------------------------------------------------------------------
// Puppet executor
// ---------------------------------------------------------------------------

test("Key Confusion executor remaps keys, mirrors keyup, repeats and prevents loops", () => {
  const env = loadExecutorEnv();
  env.install();
  assert.ok(env.commands.has("key-confusion.set"));
  assert.ok(env.commands.has("key-confusion.clear"));
  assert.ok(env.commands.has("key-confusion.get"));
  assert.equal(env.commands.get("key-confusion.set").metadata.controlId, "key-confusion");
  assert.equal(env.commands.get("key-confusion.set").metadata.action, "set");
  assert.equal(env.commands.get("key-confusion.clear").metadata.action, "clear");
  assert.equal(env.commands.get("key-confusion.get").metadata.action, "get");
  assert.ok(env.commands.get("key-confusion.set").metadata.defaultPayload);

  // Disabled config never installs listeners.
  env.call("key-confusion.set", plain({ ...env.S.keyConfusionDefaults(), enabled: false }));
  assert.equal(env.window.listenerCount("keydown", true), 0);

  const set = env.call("key-confusion.set", env.enabledConfig());
  assert.equal(set.enabled, true);
  assert.equal(env.window.listenerCount("keydown", true), 1);
  assert.equal(env.window.listenerCount("keyup", true), 1);
  assert.equal(env.document.listeners.visibilitychange.length, 1);

  // Mapped keydown: original blocked, synthetic target key delivered.
  const down = env.dispatchKey("keydown", "ArrowLeft");
  assert.equal(down.defaultPrevented, true, "original mapped keydown is cancelled");
  let last = env.delivered.pop();
  assert.deepEqual(last, {
    type: "keydown", code: "ArrowRight", synthetic: true, repeat: false, prevented: false
  });
  assert.equal(env.delivered.length, 0, "game sees only the replacement event");

  // Auto-repeat is forwarded as a repeat event without duplicating held state.
  const repeatDown = env.dispatchKey("keydown", "ArrowLeft", { repeat: true });
  assert.equal(repeatDown.defaultPrevented, true);
  last = env.delivered.pop();
  assert.equal(last.type, "keydown");
  assert.equal(last.code, "ArrowRight");
  assert.equal(last.synthetic, true);
  assert.equal(last.repeat, true);

  // Keyup mirrors the replacement, even though the physical key name differs.
  const up = env.dispatchKey("keyup", "ArrowLeft");
  assert.equal(up.defaultPrevented, true);
  last = env.delivered.pop();
  assert.deepEqual(last, {
    type: "keyup", code: "ArrowRight", synthetic: true, repeat: false, prevented: false
  });
  assert.equal(env.delivered.length, 0, "one synthetic keyup is emitted");

  // A stray repeat without a held replacement passes through and cannot stick a key.
  env.delivered.length = 0;
  const strayRepeat = env.dispatchKey("keydown", "ArrowLeft", { repeat: true });
  assert.equal(strayRepeat.defaultPrevented, false, "unmatched repeat passes through");
  assert.equal(env.delivered.length, 1);
  assert.equal(env.delivered[0].code, "ArrowLeft");
  assert.equal(env.delivered[0].synthetic, false);

  // Loop prevention: reversed mapping must not chain replacements.
  const reversedPayload = plain({ ...env.S.applyKeyConfusionPreset("reversed"), enabled: true });
  const reversed = env.call("key-confusion.set", reversedPayload);
  assert.equal(reversed.preset, "reversed");
  env.window.dispatch("blur", {}); // release any held state
  env.delivered.length = 0;
  env.dispatchKey("keydown", "ArrowLeft");
  assert.equal(env.delivered.length, 1, "A->B->A mappings never loop");
  assert.equal(env.delivered[0].code, "ArrowRight");
  env.dispatchKey("keyup", "ArrowLeft");
  assert.equal(env.delivered[env.delivered.length - 1].code, "ArrowRight");
  assert.equal(env.delivered[env.delivered.length - 1].type, "keyup");

  // Unmapped WASD keys pass through untouched; a custom WASD mapping works.
  env.delivered.length = 0;
  const unmappedW = env.dispatchKey("keydown", "KeyW");
  assert.equal(unmappedW.defaultPrevented, false, "unmapped key passes through");
  assert.equal(env.delivered[0].code, "KeyW");
  assert.equal(env.delivered[0].synthetic, false);
  env.dispatchKey("keyup", "KeyW");
  env.call("key-confusion.set", plain({
    enabled: true, preset: "custom",
    mappings: [{ id: "w-1", from: "KeyW", to: "ArrowUp", enabled: true }]
  }));
  env.delivered.length = 0;
  const wDown = env.dispatchKey("keydown", "KeyW");
  assert.equal(wDown.defaultPrevented, true);
  assert.equal(env.delivered[0].code, "ArrowUp");
  assert.equal(env.delivered[0].synthetic, true);
  env.dispatchKey("keyup", "KeyW");
  assert.equal(env.delivered[env.delivered.length - 1].type, "keyup");
  assert.equal(env.delivered[env.delivered.length - 1].code, "ArrowUp");

  // Invalid payloads fail closed and leave listeners and state unchanged.
  assert.throws(() => env.call("key-confusion.set", { enabled: true }), /Key Confusion|invalid/i);
  assert.equal(env.window.listenerCount("keydown", true), 1);

  // Clear removes listeners and state.
  const cleared = env.call("key-confusion.clear", {});
  assert.equal(cleared.enabled, false);
  assert.equal(env.window.listenerCount("keydown", true), 0);
  assert.equal(env.window.listenerCount("keyup", true), 0);
  assert.equal(env.document.listeners.visibilitychange.length, 0);

  env.cleanup();
  assert.equal(env.commands.size, 0);
  assert.equal(env.window.listenerCount("keydown", true), 0);
  assert.equal(env.window.listenerCount("keyup", true), 0);
});

test("Key Confusion executor releases held keys on mapping change, disable, blur and cleanup", () => {
  const env = loadExecutorEnv();
  env.install();
  env.call("key-confusion.set", env.enabledConfig());

  // Mapping changes while a key is held release the old replacement first.
  env.dispatchKey("keydown", "ArrowLeft");
  env.delivered.length = 0;
  const changed = env.S.keyConfusionDefaults();
  changed.enabled = true;
  changed.preset = "custom";
  changed.mappings = [{ id: "m1", from: "ArrowLeft", to: "ArrowUp", enabled: true }];
  env.call("key-confusion.set", plain(changed));
  let events = env.delivered.filter(item => item.code === "ArrowRight" && item.type === "keyup");
  assert.equal(events.length, 1, "old replacement keyup releases ArrowRight");
  assert.equal(events[0].synthetic, true);
  assert.equal(env.window.listenerCount("keydown", true), 1, "listeners remain for the new mapping");
  env.delivered.length = 0;

  // The old physical keyup is no longer intercepted; a new keydown uses the new target.
  const staleUp = env.dispatchKey("keyup", "ArrowLeft");
  assert.equal(staleUp.defaultPrevented, false, "old physical keyup passes through after release");
  env.delivered.length = 0;
  env.dispatchKey("keydown", "ArrowLeft");
  assert.equal(env.delivered[0].code, "ArrowUp");
  env.delivered.length = 0;

  // Disabling while held releases the replacement immediately and detaches listeners.
  const disabledConfig = plain({ ...env.S.keyConfusionDefaults(), enabled: false });
  env.call("key-confusion.set", disabledConfig);
  events = env.delivered.filter(item => item.code === "ArrowUp" && item.type === "keyup");
  assert.equal(events.length, 1, "disable releases the held replacement key");
  assert.equal(env.window.listenerCount("keydown", true), 0);
  assert.equal(env.window.listenerCount("keyup", true), 0);
  env.delivered.length = 0;
  const freeUp = env.dispatchKey("keyup", "ArrowLeft");
  assert.equal(freeUp.defaultPrevented, false);

  // Re-enable, hold, then window blur releases the key.
  env.call("key-confusion.set", env.enabledConfig());
  env.delivered.length = 0;
  env.dispatchKey("keydown", "ArrowLeft");
  assert.equal(env.delivered[0].code, "ArrowRight");
  env.delivered.length = 0;
  env.window.dispatch("blur", {});
  assert.equal(env.delivered.length, 1);
  assert.equal(env.delivered[0].type, "keyup");
  assert.equal(env.delivered[0].code, "ArrowRight");
  env.delivered.length = 0;

  // Visibility hidden and pagehide also release held keys.
  env.dispatchKey("keydown", "ArrowLeft");
  env.delivered.length = 0;
  env.document.visibilityState = "hidden";
  env.document.hidden = true;
  env.document.dispatch("visibilitychange");
  assert.equal(env.delivered.length, 1);
  assert.equal(env.delivered[0].type, "keyup");
  env.document.visibilityState = "visible";
  env.document.hidden = false;
  env.document.dispatch("visibilitychange");
  env.delivered.length = 0;
  env.dispatchKey("keydown", "ArrowLeft");
  env.delivered.length = 0;
  env.window.dispatch("pagehide", {});
  assert.equal(env.delivered.filter(item => item.type === "keyup" && item.code === "ArrowRight").length, 1);

  // Cleanup while held releases the key and removes every listener/command.
  env.delivered.length = 0;
  env.dispatchKey("keydown", "ArrowLeft");
  env.delivered.length = 0;
  env.cleanup();
  assert.equal(env.delivered.filter(item => item.type === "keyup" && item.code === "ArrowRight").length, 1);
  assert.equal(env.window.listenerCount("keydown", true), 0);
  assert.equal(env.window.listenerCount("keyup", true), 0);
  assert.equal(env.window.listenerCount("blur", false), 0);
  assert.equal(env.window.listenerCount("pagehide", false), 0);
  assert.equal(env.window.listenerCount("offline", false), 0);
  assert.equal(env.document.listeners.visibilitychange.length, 0);

  // Reconnect/re-install does not duplicate listeners or commands.
  env.install();
  env.call("key-confusion.set", env.enabledConfig());
  assert.equal(env.window.listenerCount("keydown", true), 1);
  assert.equal(env.window.listenerCount("keyup", true), 1);
  env.delivered.length = 0;
  env.dispatchKey("keydown", "ArrowLeft");
  assert.equal(env.delivered.length, 1);
  assert.equal(env.delivered[0].code, "ArrowRight");
  env.cleanup();
});

test("Key Confusion releases synthetic key-up on the original keydown target after focus moves", () => {
  const env = loadExecutorEnv();
  env.install();
  env.call("key-confusion.set", env.enabledConfig());
  const chat = env.document.createElement("input");
  chat.id = "InputChat";
  env.document.body.append(chat);
  const targets = [];
  env.window.addEventListener("keydown", event => targets.push(event.target), false);
  env.window.addEventListener("keyup", event => targets.push(event.target), false);

  env.delivered.length = 0;
  targets.length = 0;
  const down = env.dispatchKey("keydown", "ArrowLeft", {}, env.gameArea);
  assert.equal(down.defaultPrevented, true);
  assert.equal(env.delivered.length, 1);
  assert.equal(env.delivered[0].type, "keydown");
  assert.equal(env.delivered[0].code, "ArrowRight");
  assert.deepEqual(targets, [env.gameArea]);

  // Focus moves to chat while the physical key is still held. The physical
  // keyup is still intercepted and releases the replacement at its original target.
  env.delivered.length = 0;
  targets.length = 0;
  const up = env.dispatchKey("keyup", "ArrowLeft", {}, chat);
  assert.equal(up.defaultPrevented, true, "held physical keyup intercepted even on chat");
  assert.equal(env.delivered.length, 1);
  assert.equal(env.delivered[0].type, "keyup");
  assert.equal(env.delivered[0].code, "ArrowRight");
  assert.equal(env.delivered[0].synthetic, true);
  assert.deepEqual(targets, [env.gameArea], "synthetic keyup returns to original keydown target");
  env.cleanup();
});

test("Key Confusion releases held keys on offline/disconnect and removes its offline listener", () => {
  const env = loadExecutorEnv();
  env.install();
  env.call("key-confusion.set", env.enabledConfig());
  assert.equal(env.window.listenerCount("offline", false), 1);

  env.dispatchKey("keydown", "ArrowLeft");
  env.delivered.length = 0;
  env.window.navigator = { onLine: false };
  env.window.dispatch("offline", {});
  assert.equal(env.delivered.length, 1, "offline releases held replacement");
  assert.equal(env.delivered[0].type, "keyup");
  assert.equal(env.delivered[0].code, "ArrowRight");

  // While offline new keys pass through unmodified.
  env.delivered.length = 0;
  const offlineDown = env.dispatchKey("keydown", "ArrowLeft");
  assert.equal(offlineDown.defaultPrevented, false);
  assert.equal(env.delivered[0].code, "ArrowLeft");
  assert.equal(env.delivered[0].synthetic, false);

  // Reconnect resumes mapping without duplicate listeners.
  env.window.navigator = { onLine: true };
  env.delivered.length = 0;
  env.dispatchKey("keydown", "ArrowLeft");
  assert.equal(env.delivered[0].code, "ArrowRight");
  env.dispatchKey("keyup", "ArrowLeft");
  assert.equal(env.window.listenerCount("keydown", true), 1);
  env.cleanup();
  assert.equal(env.window.listenerCount("offline", false), 0);
});

test("Key Confusion executor leaves chat, form fields, PC panels, safety keys and shortcuts untouched", () => {
  const env = loadExecutorEnv();
  env.install();
  env.call("key-confusion.set", env.enabledConfig());

  // Ordinary typing in the chat input keeps the physical key and is never cancelled.
  const chat = env.document.createElement("input");
  chat.id = "InputChat";
  env.document.body.append(chat);
  env.delivered.length = 0;
  const chatEvent = env.dispatchKey("keydown", "ArrowLeft", {}, chat);
  assert.equal(chatEvent.defaultPrevented, false);
  assert.equal(env.delivered.length, 1);
  assert.equal(env.delivered[0].code, "ArrowLeft");
  assert.equal(env.delivered[0].synthetic, false);
  assert.equal(env.delivered[0].prevented, false);

  // Any editable form field (textarea, contenteditable) is untouched.
  const area = env.document.createElement("textarea");
  env.document.body.append(area);
  env.delivered.length = 0;
  const areaEvent = env.dispatchKey("keydown", "ArrowLeft", {}, area);
  assert.equal(areaEvent.defaultPrevented, false);
  assert.equal(env.delivered[0].code, "ArrowLeft");
  const editable = env.document.createElement("div");
  editable.setAttribute("contenteditable", "true");
  env.document.body.append(editable);
  env.delivered.length = 0;
  const editEvent = env.dispatchKey("keydown", "ArrowLeft", {}, editable);
  assert.equal(editEvent.defaultPrevented, false);
  assert.equal(env.delivered[0].code, "ArrowLeft");

  // Puppet Client panel controls and their descendants are never remapped.
  const panel = env.document.createElement("div");
  panel.id = "pc-puppeteer";
  const panelChild = env.document.createElement("button");
  panel.append(panelChild);
  env.document.body.append(panel);
  env.delivered.length = 0;
  const panelEvent = env.dispatchKey("keydown", "ArrowLeft", {}, panelChild);
  assert.equal(panelEvent.defaultPrevented, false);
  assert.equal(env.delivered.length, 1);
  assert.equal(env.delivered[0].code, "ArrowLeft");

  // Interactive HTML and ARIA widgets keep their normal keyboard navigation.
  const button = env.document.createElement("button");
  env.document.body.append(button);
  env.delivered.length = 0;
  const buttonEvent = env.dispatchKey("keydown", "ArrowLeft", {}, button);
  assert.equal(buttonEvent.defaultPrevented, false, "buttons are untouched");
  assert.equal(env.delivered[0].code, "ArrowLeft");
  assert.equal(env.delivered[0].synthetic, false);
  const tab = env.document.createElement("div");
  tab.setAttribute("role", "tab");
  env.document.body.append(tab);
  env.delivered.length = 0;
  const tabEvent = env.dispatchKey("keydown", "ArrowLeft", {}, tab);
  assert.equal(tabEvent.defaultPrevented, false, "ARIA tab widgets are untouched");
  assert.equal(env.delivered[0].code, "ArrowLeft");
  assert.equal(env.delivered[0].synthetic, false);

  // Safety keys and shortcuts always pass through.
  for (const [code, extra] of [
    ["Escape", {}],
    ["Enter", {}],
    ["Tab", {}],
    ["F5", {}],
    ["F12", {}]
  ]) {
    env.delivered.length = 0;
    const event = env.dispatchKey("keydown", code, extra);
    assert.equal(event.defaultPrevented, false, code + " must pass through");
    assert.equal(env.delivered.length, 1);
    assert.equal(env.delivered[0].code, code);
    assert.equal(env.delivered[0].synthetic, false);
  }
  for (const modifier of ["ctrlKey", "metaKey", "altKey"]) {
    env.delivered.length = 0;
    const event = env.dispatchKey("keydown", "ArrowLeft", { [modifier]: true });
    assert.equal(event.defaultPrevented, false, modifier + " shortcut must pass through");
    assert.equal(env.delivered[0].code, "ArrowLeft");
    assert.equal(env.delivered[0].synthetic, false);
  }
  for (const extra of [{ isComposing: true }, { keyCode: 229 }]) {
    env.delivered.length = 0;
    const event = env.dispatchKey("keydown", "ArrowLeft", extra);
    assert.equal(event.defaultPrevented, false, "IME composition must pass through");
    assert.equal(env.delivered[0].code, "ArrowLeft");
  }

  // Unsupported keys pass through untouched.
  env.delivered.length = 0;
  const letter = env.dispatchKey("keydown", "KeyQ");
  assert.equal(letter.defaultPrevented, false);
  assert.equal(env.delivered[0].code, "KeyQ");
  assert.equal(env.delivered[0].synthetic, false);

  // Synthetic events created by the shared helper are ignored (no loop).
  env.delivered.length = 0;
  const synthetic = env.INPUT.createKeyboardEvent("keydown", "ArrowLeft", {});
  assert.equal(env.INPUT.isSyntheticEvent(synthetic), true);
  env.gameArea.dispatchEvent(synthetic);
  assert.equal(synthetic.defaultPrevented, false, "synthetic input is not intercepted again");
  const syntheticSeen = env.delivered.filter(item => item.code === "ArrowLeft");
  assert.equal(syntheticSeen.length, 1, "synthetic event passes to the game once without extra replacements");
  assert.equal(syntheticSeen[0].synthetic, true);
  assert.equal(env.delivered.some(item => item.code === "ArrowRight"), false);

  env.cleanup();
});

// ---------------------------------------------------------------------------
// Control workspace
// ---------------------------------------------------------------------------

test("Key Confusion control mounts, edits mappings, previews, persists, sends and ignores stale responses", () => {
  const env = loadControlEnv();
  const registration = env.registration;
  assert.equal(registration.id, "key-confusion");
  assert.equal(registration.title, "Key Confusion");
  assert.equal(registration.description, "Redirect supported movement keys to different actions.");
  assert.deepEqual(plain(registration.keywords), [
    "key", "keys", "keyboard", "confusion", "remap", "mapping", "swap",
    "movement", "arrows", "input", "controls"
  ]);
  assert.equal(typeof registration.mount, "function");

  const mounted = mountControl(env);
  const { workspace, sent, settings } = mounted;
  assert.equal(sent.length, 0, "mounting does not send commands");
  const enableToggle = byAria(workspace, "Enable Key Confusion")[0];
  assert.ok(enableToggle, "activation toggle is present");
  assert.equal(enableToggle.checked, false);
  assert.equal(byClass(workspace, "ve-kc-mapping-row").length, 2, "Light Confusion mappings load by default");

  // Enable sends a normalised payload.
  enableToggle.checked = true;
  enableToggle.dispatch("change");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].command, "key-confusion.set");
  assert.equal(sent[0].participantId, "2");
  assert.equal(sent[0].payload.enabled, true);
  assert.equal(sent[0].payload.preset, "light");
  assert.equal(sent[0].payload.mappings.length, 2);
  assert.equal(settings["2:state"].enabled, true, "state is saved locally");

  // Response guard: wrong sender, wrong request id and unsolicited responses are ignored.
  const statusNode = byClass(workspace, "ve-status")[0];
  assert.ok(statusNode);
  assert.match(statusNode.textContent, /Applying|pending|Turning/i);
  mounted.responseHandler({
    from: "999", command: "key-confusion.set", requestId: "req-1",
    status: "ok", result: plain({ ...sent[0].payload, enabled: false })
  });
  assert.equal(enableToggle.checked, true, "wrong sender cannot change local state");
  mounted.responseHandler({
    from: "2", command: "key-confusion.set", requestId: "req-unknown",
    status: "ok", result: plain({ ...sent[0].payload, enabled: false })
  });
  assert.equal(enableToggle.checked, true, "wrong request id cannot change local state");
  mounted.responseHandler({
    from: "2", command: "key-confusion.set", requestId: "req-1",
    status: "ok", result: plain(sent[0].payload)
  });
  assert.match(statusNode.textContent, /confirmed.*active/i);
  mounted.responseHandler({
    from: "2", command: "key-confusion.set", requestId: "req-unsolicited",
    status: "ok", result: plain({ ...sent[0].payload, enabled: false })
  });
  assert.equal(enableToggle.checked, true, "unsolicited response cannot turn Key Confusion off");
  assert.match(statusNode.textContent, /confirmed.*active/i);

  // Add form: duplicate original and self-mapping are rejected with clear feedback.
  const originalSelect = byAria(workspace, "Original key")[0];
  const replacementSelect = byAria(workspace, "Replacement key")[0];
  assert.ok(originalSelect && replacementSelect);
  const conflictNode = byClass(workspace, "ve-kc-conflict")[0];
  assert.ok(conflictNode);
  assert.equal(conflictNode.hidden, true);
  const addButton = () => byText(workspace, "BUTTON", "Add mapping")[0];
  assert.ok(addButton());

  originalSelect.value = "ArrowLeft";
  replacementSelect.value = "ArrowDown";
  addButton().click();
  assert.equal(conflictNode.hidden, false, "duplicate original shows conflict feedback");
  assert.match(conflictNode.textContent, /already has a mapping/i);
  assert.equal(sent.length, 1, "conflicting mapping is not saved or sent");
  assert.equal(byClass(workspace, "ve-kc-mapping-row").length, 2);

  originalSelect.value = "ArrowUp";
  replacementSelect.value = "ArrowUp";
  addButton().click();
  assert.equal(conflictNode.hidden, false, "self mapping shows conflict feedback");
  assert.match(conflictNode.textContent, /different actions|itself/i);
  assert.equal(sent.length, 1);

  // Valid add updates the list, marks Custom and sends.
  originalSelect.value = "ArrowUp";
  replacementSelect.value = "ArrowDown";
  addButton().click();
  assert.equal(conflictNode.hidden, true);
  assert.equal(byClass(workspace, "ve-kc-mapping-row").length, 3);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].payload.preset, "custom");
  assert.ok(sent[1].payload.mappings.some(item => item.from === "ArrowUp" && item.to === "ArrowDown"));
  const customButton = byClass(workspace, "ve-segment").find(button => button.textContent === "Custom");
  assert.equal(customButton.getAttribute("aria-pressed"), "true");

  // Individual mapping enable toggle persists and marks Custom.
  const addedRow = byClass(workspace, "ve-kc-mapping-row")[2];
  const rowToggle = findElements(addedRow, node => String(node.tagName) === "INPUT" && node.type === "checkbox")[0];
  assert.ok(rowToggle);
  rowToggle.checked = false;
  rowToggle.dispatch("change");
  assert.equal(sent.length, 3);
  assert.equal(sent[2].payload.mappings.find(item => item.from === "ArrowUp").enabled, false);
  assert.equal(sent[2].payload.preset, "custom");

  // Edit loads a mapping into the form and saves changes without duplicates.
  const firstRow = byClass(workspace, "ve-kc-mapping-row")[0];
  const editButton = byText(firstRow, "BUTTON", "Edit")[0];
  assert.ok(editButton);
  editButton.click();
  assert.equal(originalSelect.value, "ArrowLeft");
  assert.equal(replacementSelect.value, "ArrowRight");
  const saveButton = () => byText(workspace, "BUTTON", "Save changes")[0];
  assert.ok(saveButton(), "form switches to Save changes while editing");
  replacementSelect.value = "ArrowUp";
  saveButton().click();
  assert.equal(conflictNode.hidden, true);
  assert.equal(sent.length, 4);
  assert.ok(sent[3].payload.mappings.some(item =>
    item.from === "ArrowLeft" && item.to === "ArrowUp" && item.enabled === true));
  assert.equal(byText(workspace, "BUTTON", "Add mapping").length, 1, "form returns to add mode");

  // Presets configure real mappings and keep the enabled state.
  const reversedButton = byClass(workspace, "ve-segment").find(button => button.textContent === "Reversed");
  assert.ok(reversedButton);
  reversedButton.click();
  assert.equal(sent.length, 5);
  assert.equal(sent[4].payload.preset, "reversed");
  assert.equal(sent[4].payload.enabled, true, "enabled state is preserved across presets");
  assert.equal(sent[4].payload.mappings.length, 4);
  assert.equal(byClass(workspace, "ve-kc-mapping-row").length, 4);
  const customPreset = byClass(workspace, "ve-segment").find(button => button.textContent === "Custom");
  customPreset.click();
  assert.equal(sent.length, 6);
  assert.equal(sent[5].payload.preset, "custom");
  assert.equal(sent[5].payload.mappings.length, 4, "Custom keeps the current mapping list");

  // Interactive preview shows the mapping and never executes a game action.
  const previewBox = byClass(workspace, "ve-kc-preview")[0];
  const resultNode = byClass(workspace, "ve-kc-preview-result")[0];
  assert.ok(previewBox && resultNode);
  const beforePreviewSends = sent.length;
  const previewLeft = byAria(workspace, "Preview Left arrow")[0];
  assert.ok(previewLeft);
  previewLeft.click();
  assert.match(resultNode.textContent, /Left arrow/);
  assert.match(resultNode.textContent, /Right arrow/);
  assert.match(resultNode.textContent, /Mapped to Right arrow/);
  const previewEvent = previewBox.dispatch("keydown", {
    code: "ArrowLeft", key: "ArrowLeft", ctrlKey: false, metaKey: false, altKey: false
  });
  assert.equal(previewEvent.defaultPrevented, true, "preview key handling stays local");
  assert.match(resultNode.textContent, /Right arrow/);
  assert.equal(sent.length, beforePreviewSends, "preview does not send Puppet commands");

  // Preview reflects a disabled individual mapping as unchanged.
  const addedRowAfter = byClass(workspace, "ve-kc-mapping-row").find(row => row.textContent.includes("Up arrow"));
  assert.ok(addedRowAfter);
  const addedToggle = findElements(addedRowAfter, node => String(node.tagName) === "INPUT" && node.type === "checkbox")[0];
  addedToggle.checked = false;
  addedToggle.dispatch("change");
  assert.equal(conflictNode.hidden, true);
  const beforeDisabledPreview = sent.length;
  previewBox.dispatch("keydown", {
    code: "ArrowUp", key: "ArrowUp", ctrlKey: false, metaKey: false, altKey: false
  });
  assert.match(resultNode.textContent, /Up arrow/);
  assert.match(resultNode.textContent, /turned off|stays unchanged/i);
  assert.equal(sent.length, beforeDisabledPreview);

  // Remove deletes the mapping row and sends the new list.
  const rowForRemoval = byClass(workspace, "ve-kc-mapping-row")[0];
  const removeButton = byText(rowForRemoval, "BUTTON", "Remove")[0];
  assert.ok(removeButton);
  removeButton.click();
  assert.equal(byClass(workspace, "ve-kc-mapping-row").length, 3);
  assert.equal(sent[sent.length - 1].payload.preset, "custom");
  assert.equal(sent[sent.length - 1].payload.mappings.length, 3);

  // A newer stored revision rejects a late response.
  const freshSends = sent.length;
  const lastPayload = sent[sent.length - 1].payload;
  mounted.controlStateRecord = { revision: 10 };
  const pendingReq = "req-" + freshSends;
  mounted.responseHandler({
    from: "2", command: "key-confusion.set", requestId: pendingReq,
    status: "ok", result: lastPayload, controlRevision: 3
  });
  assert.doesNotMatch(statusNode.textContent, /confirmed/i, "stale revision response is ignored");
  mounted.controlStateRecord = null;
  mounted.responseHandler({
    from: "2", command: "key-confusion.set", requestId: pendingReq,
    status: "ok", result: lastPayload, controlRevision: 11
  });
  assert.match(statusNode.textContent, /confirmed/i);

  // Unbonded Puppet disables editing controls but leaves the local preview usable.
  mounted.selectionHandler({ id: "2", label: "Alice", bonded: false, metadata: {} });
  assert.equal(enableToggle.disabled, true);
  assert.equal(byText(workspace, "BUTTON", "Add mapping")[0].disabled, true);
  assert.equal(previewLeft.disabled, false, "preview remains a local demonstration");

  // Reset returns defaults and sends while bonded; verify after restoring bond.
  mounted.selectionHandler({ id: "2", label: "Alice", bonded: true, metadata: {} });
  const resetButton = byText(workspace, "BUTTON", "Reset to defaults")[0];
  assert.ok(resetButton);
  const beforeReset = sent.length;
  resetButton.click();
  assert.equal(sent.length, beforeReset + 1);
  assert.equal(sent[sent.length - 1].payload.preset, "light");
  assert.equal(sent[sent.length - 1].payload.enabled, false);
  assert.equal(sent[sent.length - 1].payload.mappings.length, 2);

  // Unmount removes subscriptions, listeners and DOM.
  assert.ok(mounted.responseHandler);
  assert.ok(mounted.selectionHandler);
  mounted.cleanup();
  assert.equal(workspace.children.length, 0, "cleanup removes the control workspace DOM");
  assert.equal(mounted.responseHandler, null, "response subscription is removed");
  assert.equal(mounted.selectionHandler, null, "selection subscription is removed");
  assert.equal(mounted.participantHandler, null, "participant subscription is removed");
  const afterCleanup = sent.length;
  previewBox.dispatch("keydown", { code: "ArrowLeft" });
  assert.equal(sent.length, afterCleanup, "destroyed preview does not act");
});
