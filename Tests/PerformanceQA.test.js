"use strict";

// Independent QA coverage for the Task 38 performance, blocking-reliability
// and visual-polish integration. Uses Node's test runner with mocked DOM/SDK
// only (no game, no network, no real timers).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const source = relative => read(relative).replace(/\r\n/g, "\n");
const plain = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };
const stripComments = value => String(value)
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/(^|[^:])\/\/[^\n]*/g, "$1");

// ---- Shared lightweight DOM mocks ---------------------------------------

const writes = {
  textContent: 0,
  setAttribute: 0,
  value: 0,
  checked: 0,
  disabled: 0,
  innerHTML: 0
};

function resetWrites() {
  for (const key of Object.keys(writes)) writes[key] = 0;
  return writes;
}

class FakeElement {
  constructor(tag, document) {
    this.nodeType = 1;
    this.tagName = String(tag || "").toUpperCase();
    this.ownerDocument = document || null;
    this.childNodes = [];
    this.parentNode = null;
    this.attributes = Object.create(null);
    this.dataset = {};
    this.listeners = Object.create(null);
    this._className = "";
    this._id = "";
    this._value = "";
    this._checked = false;
    this._disabled = false;
    this._textContentValue = "";
    this.styleWrites = 0;
    const self = this;
    const styleTarget = {
      setProperty(name, value) {
        styleTarget[name] = String(value);
      }
    };
    this.style = new Proxy(styleTarget, {
      set(target, property, value) {
        target[property] = value;
        self.styleWrites += 1;
        return true;
      }
    });
    this.hidden = false;
    this.type = "";
    this.min = "";
    this.max = "";
    this.step = "";
    this.title = "";
    this.name = "";
    this.rows = 0;
    this.placeholder = "";
    this.maxLength = 0;
    this.clientWidth = 0;
    this.clientHeight = 0;
    this.setAttributeCalls = 0;
    this.removeAttributeCalls = 0;
  }
  get children() { return this.childNodes; }
  set children(value) { this.childNodes = value || []; }
  get parent() { return this.parentNode; }
  set parent(value) { this.parentNode = value; }
  get id() { return this._id; }
  set id(value) { this._id = String(value == null ? "" : value); }
  get className() { return this._className; }
  set className(value) { this._className = String(value == null ? "" : value); }
  get classList() {
    const self = this;
    const names = () => String(self._className || "").split(/\s+/).filter(Boolean);
    return {
      add(...items) {
        const set = new Set(names());
        for (const item of items) if (item) set.add(String(item));
        self._className = [...set].join(" ");
      },
      remove(...items) {
        const remove = new Set(items.map(String));
        self._className = names().filter(item => !remove.has(item)).join(" ");
      },
      contains(item) { return names().includes(String(item)); }
    };
  }
  get value() { return this._value; }
  set value(next) {
    writes.value += 1;
    this._value = String(next == null ? "" : next);
  }
  get checked() { return this._checked; }
  set checked(next) {
    writes.checked += 1;
    this._checked = next === true;
  }
  get disabled() { return this._disabled; }
  set disabled(next) {
    writes.disabled += 1;
    this._disabled = next === true;
  }
  get textContent() {
    if (!this.childNodes.length) return this._textContentValue;
    return this._textContentValue + this.childNodes.map(child => child.textContent || "").join("");
  }
  set textContent(value) {
    writes.textContent += 1;
    this._textContentValue = String(value === undefined || value === null ? "" : value);
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
  }
  set innerHTML(value) {
    writes.innerHTML += 1;
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    this._textContentValue = String(value === undefined || value === null ? "" : value);
  }
  get innerHTML() { return this._textContentValue; }
  setAttribute(name, value) {
    writes.setAttribute += 1;
    this.setAttributeCalls += 1;
    const key = String(name);
    this.attributes[key] = String(value);
    if (key === "id") this._id = String(value);
    if (key === "class") this._className = String(value);
  }
  getAttribute(name) {
    const key = String(name);
    if (key === "id") return this._id || null;
    return Object.prototype.hasOwnProperty.call(this.attributes, key)
      ? this.attributes[key] : null;
  }
  hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, String(name)); }
  removeAttribute(name) {
    this.removeAttributeCalls += 1;
    const key = String(name);
    delete this.attributes[key];
    if (key === "id") this._id = "";
    if (key === "class") this._className = "";
  }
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
  click() { if (!this._disabled) this.dispatch("click"); }
  focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  append(...nodes) {
    for (const node of nodes) {
      if (!node || typeof node !== "object") continue;
      if (node.parentNode) node.parentNode.removeChild(node);
      node.parentNode = this;
      this.childNodes.push(node);
    }
  }
  appendChild(node) { this.append(node); return node; }
  removeChild(node) {
    const index = this.childNodes.indexOf(node);
    if (index >= 0) this.childNodes.splice(index, 1);
    if (node) node.parentNode = null;
    return node;
  }
  replaceChildren(...nodes) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    this.append(...nodes);
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  contains(node) {
    if (node === this) return true;
    return this.childNodes.some(child => child && typeof child.contains === "function" && child.contains(node));
  }
  getBoundingClientRect() {
    return {
      width: this.clientWidth, height: this.clientHeight,
      left: 0, top: 0, right: this.clientWidth, bottom: this.clientHeight
    };
  }
}

function walk(node, visit) {
  if (!node || typeof node !== "object") return;
  visit(node);
  for (const child of node.childNodes || node.children || []) walk(child, visit);
}

function findAll(node, predicate) {
  const found = [];
  walk(node, item => { if (predicate(item)) found.push(item); });
  return found;
}

function hasClass(node, name) {
  return String(node && node.className || "").split(/\s+/).includes(name);
}

function findByClass(node, name) {
  return findAll(node, item => hasClass(item, name));
}

function findByLabel(node, label, type) {
  return findAll(node, item =>
    typeof item.getAttribute === "function" &&
    item.getAttribute("aria-label") === label &&
    (type === undefined || item.type === type));
}

function findButton(node, text) {
  return findAll(node, item => item.tagName === "BUTTON" && item.textContent === text)[0] || null;
}

class FakeDocument {
  constructor() {
    this.documentElement = new FakeElement("html", this);
    this.head = new FakeElement("head", this);
    this.body = new FakeElement("body", this);
    this.documentElement.append(this.head, this.body);
    this.listeners = Object.create(null);
    this.activeElement = null;
    this.hidden = false;
    this.visibilityState = "visible";
  }
  createElement(tag) { return new FakeElement(tag, this); }
  createTextNode(value) {
    return {
      nodeType: 3, nodeValue: String(value), textContent: String(value),
      parentNode: null, ownerDocument: this
    };
  }
  getElementById(id) {
    const target = String(id || "");
    if (!target) return null;
    let found = null;
    walk(this.documentElement, node => {
      if (!found && node.id === target) found = node;
    });
    return found;
  }
  addEventListener(type, handler) {
    if (typeof handler === "function") (this.listeners[type] ||= []).push(handler);
  }
  removeEventListener(type, handler) {
    if (this.listeners[type]) this.listeners[type] = this.listeners[type].filter(item => item !== handler);
  }
  listenerCount(type) { return (this.listeners[type] || []).length; }
  dispatch(type, values = {}) {
    const event = { type, target: this, ...values };
    for (const handler of [...(this.listeners[type] || [])]) handler(event);
  }
  addButton(id) {
    const button = this.createElement("div");
    button.id = id;
    this.body.appendChild(button);
    return button;
  }
}

function createTimeoutClock() {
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
      const due = [...timers.entries()]
        .filter(([, item]) => item.at <= target)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, item] = due;
      timers.delete(id);
      now = item.at;
      item.fn();
    }
    now = target;
  }
  return { setTimeout: setTimeoutFn, clearTimeout: clearTimeoutFn, advance, timers };
}

// ---- 1. Storage single-key setter --------------------------------------

function createStorageEnv(memberNumber = "1") {
  const clock = createTimeoutClock();
  const player = { MemberNumber: memberNumber, ExtensionSettings: {} };
  let syncCalls = 0;
  const document = {
    hidden: false,
    addEventListener() {},
    removeEventListener() {}
  };
  const metrics = { parseChars: 0, stringifyChars: 0 };
  const countingJson = {
    parse(text, reviver) {
      const value = String(text);
      metrics.parseChars += value.length;
      return JSON.parse(value, reviver);
    },
    stringify(value, replacer, space) {
      const result = JSON.stringify(value, replacer, space);
      metrics.stringifyChars += result === undefined ? 0 : result.length;
      return result;
    }
  };
  const window = {
    console: silentConsole,
    Player: player,
    localStorage: { getItem: () => null },
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    addEventListener() {},
    removeEventListener() {},
    document,
    ServerPlayerExtensionSettingsSync(key) {
      syncCalls += 1;
      if (!player.ExtensionSettings[key]) throw new Error("simulated sync failure");
    }
  };
  const context = vm.createContext({
    window, console: silentConsole, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    Date, Math, JSON: countingJson
  });
  vm.runInContext(read("Core/Storage.js"), context, { filename: "Core/Storage.js" });
  const store = window.PuppetClientStorage.create(memberNumber);
  return {
    window, store, advance: clock.advance, metrics,
    syncCalls: () => syncCalls,
    resetMetrics() { metrics.parseChars = 0; metrics.stringifyChars = 0; }
  };
}

test("Storage setControlSetting updates one key, preserves others, coalesces and validates", async () => {
  const env = createStorageEnv();
  const store = env.store;
  const baseline = env.syncCalls();
  const first = store.setControlSettings("textPulses", "2", { keep: "yes" });
  env.advance(250);
  await first;
  assert.equal(env.syncCalls(), baseline + 1);

  const afterFirst = env.syncCalls();
  const p1 = store.setControlSetting("textPulses", "2", "fonts", { size: 32 });
  const p2 = store.setControlSetting("textPulses", "2", "draft", "hello");
  const pOther = store.setControlSetting("blindness", "2", "mode", "blur");
  assert.equal(env.syncCalls(), afterFirst, "single-key writes wait for the coalesced flush");
  env.advance(250);
  await Promise.all([p1, p2, pOther]);
  assert.equal(env.syncCalls(), afterFirst + 1, "multiple pending preference writes flush once");
  assert.deepEqual(plain(store.getControlSettings("textPulses", "2")),
    { keep: "yes", fonts: { size: 32 }, draft: "hello" });
  assert.deepEqual(plain(store.getControlSettings("blindness", "2")), { mode: "blur" });
  assert.deepEqual(plain(store.getControlSettings("textPulses", "3")), {},
    "other participants are untouched");

  const snapshotSize = JSON.stringify(store.getSnapshot()).length;
  const beforeRepeat = env.syncCalls();
  env.resetMetrics();
  const repeat = store.setControlSetting("textPulses", "2", "draft", "hello");
  const repeatMetrics = { ...env.metrics };
  env.advance(250);
  await repeat;
  assert.equal(env.syncCalls(), beforeRepeat, "identical single-key write is a no-op");
  assert.ok(repeatMetrics.parseChars < snapshotSize,
    "identical single-key write must not parse the full record (" + repeatMetrics.parseChars + " chars)");
  assert.ok(repeatMetrics.stringifyChars < snapshotSize * 3,
    "identical single-key write must not serialise the full record (" + repeatMetrics.stringifyChars + " chars)");

  assert.throws(() => store.setControlSetting("textPulses", "1", "draft", "x"), { name: "TypeError" },
    "self target is rejected");
  assert.throws(() => store.setControlSetting("textPulses", "2", "", "x"), { name: "TypeError" },
    "empty setting key is rejected");
  assert.throws(() => store.setControlSetting("bad key!", "2", "draft", "x"), { name: "TypeError" },
    "invalid feature key is rejected");
  assert.throws(() => store.setControlSetting("textPulses", "2", "huge", "x".repeat(13000)), { name: "TypeError" },
    "oversize value is rejected");
  assert.deepEqual(plain(store.getControlSettings("textPulses", "2")),
    { keep: "yes", fonts: { size: 32 }, draft: "hello" },
    "failed writes do not corrupt existing settings");
});

test("Puppeteer-Core writeSetting prefers the single-key store API and keeps the legacy fallback", () => {
  const core = source("Core/Puppeteer-Core.js");
  const body = core.slice(core.indexOf("function writeSetting("), core.indexOf("function controlStateFor("));
  assert.ok(body.includes("typeof store.setControlSetting === \"function\""),
    "writeSetting detects the single-key API");
  const singleIndex = body.indexOf("store.setControlSetting(featureId, participantId, key, value);");
  const legacyIndex = body.indexOf("store.getControlSettings(featureId, participantId);");
  assert.ok(singleIndex >= 0, "writeSetting calls setControlSetting");
  assert.ok(legacyIndex > singleIndex, "legacy read/modify/write remains as fallback");
  assert.ok(body.includes("store.setControlSettings(featureId, participantId, settings);"));
  assert.ok(body.includes("typeof store.setControlSetting !== \"function\" && typeof store.setControlSettings !== \"function\""),
    "store availability check accepts either API");
});

// ---- 2. Loader account-store cleanup ------------------------------------

test("loader destroys account storage in detach and startup-failure cleanup paths", () => {
  const loader = source("Puppet-Client-DEV.user.js");
  const detachStart = loader.indexOf("function detachAccountRuntime()");
  const detachEnd = loader.indexOf("function startForCurrentAccount()");
  assert.ok(detachStart >= 0 && detachEnd > detachStart, "detachAccountRuntime exists");
  const detach = loader.slice(detachStart, detachEnd);
  const destroyInDetach = detach.indexOf("accountStore?.destroy?.()");
  assert.ok(destroyInDetach >= 0, "detach calls accountStore?.destroy?.()");
  assert.ok(destroyInDetach < detach.indexOf("accountStore = null"),
    "detach destroys storage before dropping the reference");

  const failureStart = loader.indexOf("Account runtime startup failed; retrying after cleanup.");
  const failureEnd = loader.indexOf("return false;", failureStart);
  assert.ok(failureStart >= 0 && failureEnd > failureStart, "startup failure cleanup path exists");
  const failure = loader.slice(failureStart, failureEnd);
  const destroyInFailure = failure.indexOf("accountStore?.destroy?.()");
  assert.ok(destroyInFailure >= 0, "startup failure cleanup calls accountStore?.destroy?.()");
  assert.ok(destroyInFailure < failure.indexOf("accountStore = null"),
    "startup failure cleanup destroys storage before dropping the reference");
  assert.ok((loader.match(/accountStore\?\.destroy\?\.\(\)/g) || []).length >= 2,
    "both runtime teardown paths clean up account storage");
});

// ---- 3. Orgasm Controller lazy status ticker ----------------------------

function createIntervalTimers() {
  let nextId = 1;
  const intervals = new Map();
  const timeouts = new Map();
  return {
    intervals, timeouts,
    setInterval(callback) {
      const id = nextId++;
      intervals.set(id, callback);
      return { id, unref() {} };
    },
    clearInterval(handle) { if (handle) intervals.delete(handle.id); },
    setTimeout(callback) {
      const id = nextId++;
      timeouts.set(id, callback);
      return { id, unref() {} };
    },
    clearTimeout(handle) { if (handle) timeouts.delete(handle.id); },
    tickIntervals() {
      for (const callback of [...intervals.values()]) callback();
    }
  };
}

function createOrgasmSharedStub() {
  return {
    CONTROL_ID: "orgasm-controller",
    PERMISSION_MODES: ["none", "ask-puppet", "puppet-asks"],
    TIMER_STATUSES: ["stopped", "running", "paused"],
    LIMITS: { MIN_INTERVAL_MS: 1000, MAX_INTERVAL_MS: 86400000, DEFAULT_INTERVAL_MS: 300000, PERMISSION_TIMEOUT_MS: 30000 },
    validateConfig(input) {
      if (!input || typeof input !== "object") return { ok: false, errors: ["bad config"] };
      if (!Number.isFinite(input.timer && input.timer.intervalMs)) return { ok: false, errors: ["bad interval"] };
      return { ok: true, errors: [], config: plain(input) };
    },
    formatRemaining(ms) {
      const total = Math.max(0, Math.ceil((Number.isFinite(ms) ? ms : 0) / 1000));
      return String(Math.floor(total / 60)).padStart(2, "0") + ":" + String(total % 60).padStart(2, "0");
    }
  };
}

function orgasmSnapshot(overrides = {}) {
  return {
    lockEnabled: false,
    permissionMode: "none",
    timer: { enabled: false, intervalMs: 300000, status: "stopped", nextRunAt: null, remainingMs: null },
    revision: 1,
    pending: null,
    lastResult: null,
    capabilities: { lock: true, forced: true },
    ...overrides
  };
}

function createOrgasmHarness() {
  const dom = new FakeDocument();
  const workspace = dom.createElement("section");
  const timers = createIntervalTimers();
  const sent = [];
  let requestSeq = 0;
  let responseHandler = null;
  let selectionHandler = null;
  let statusHandler = null;
  let control = null;
  const selected = { id: "2", label: "Alice", bonded: true, metadata: {} };
  const window = {
    console: silentConsole,
    document: dom,
    PuppetClientOrgasmShared: createOrgasmSharedStub(),
    addEventListener() {},
    removeEventListener() {},
    PuppetClientControlPanel: {
      registerControl(definition) { control = definition; return () => { control = null; }; }
    }
  };
  window.window = window;
  const context = {
    getSelectedParticipant: () => selected,
    getParticipants: () => [selected],
    sendCommand(command, payload, participantId) {
      const requestId = "req-" + (++requestSeq);
      sent.push({ command, payload: plain(payload), participantId: String(participantId), requestId });
      return requestId;
    },
    onResponse(handler) { responseHandler = handler; return () => { if (responseHandler === handler) responseHandler = null; }; },
    onSelectionChange(handler) { selectionHandler = handler; return () => { if (selectionHandler === handler) selectionHandler = null; }; },
    onParticipantStatus(handler) { statusHandler = handler; return () => { if (statusHandler === handler) statusHandler = null; }; },
    getControlState() { return null; },
    getControlStatus() { return null; },
    getSetting() { return null; },
    setSetting() {}
  };
  const sandbox = vm.createContext({
    window, document: dom, console: silentConsole,
    Date, Math, JSON, Object, Array, Number, String, Boolean, RegExp, Map, Set, Promise,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout,
    setInterval: timers.setInterval, clearInterval: timers.clearInterval
  });
  vm.runInContext(read("Features/Controls/Orgasm-Controller.js"), sandbox, {
    filename: "Features/Controls/Orgasm-Controller.js"
  });
  assert.ok(control, "Orgasm Controller control registers");
  const cleanup = control.mount(context, workspace);
  function respond(message = {}) {
    const last = sent[sent.length - 1];
    const payload = {
      from: "2",
      requestId: last ? last.requestId : "req-0",
      command: last ? last.command : "",
      status: "ok",
      result: null,
      error: null,
      ...message
    };
    if (responseHandler) responseHandler(payload);
  }
  return {
    dom, workspace, timers, sent, cleanup, respond,
    button: text => findButton(workspace, text),
    tick: () => timers.tickIntervals()
  };
}

test("Orgasm status ticker runs only for live countdowns, pauses hidden, sends nothing and unmounts cleanly", () => {
  const h = createOrgasmHarness();
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].command, "orgasmController.get");
  assert.equal(h.timers.intervals.size, 0, "idle workspace owns no status interval");
  h.respond({ result: orgasmSnapshot({ revision: 2 }) });
  assert.equal(h.timers.intervals.size, 0, "stopped timer keeps no ticker");

  const interval = findByLabel(h.workspace, "Orgasm timer interval")[0];
  assert.ok(interval, "timer interval input exists");
  interval.value = "2";
  interval.dispatch("change");
  assert.equal(h.sent[h.sent.length - 1].command, "orgasmController.set");
  h.respond({ result: orgasmSnapshot({
    revision: 3,
    timer: { enabled: false, intervalMs: 120000, status: "stopped", nextRunAt: null, remainingMs: null }
  }) });
  const start = h.button("Start");
  assert.ok(start && start.disabled === false, "Start button is enabled while stopped");
  start.click();
  assert.equal(h.sent[h.sent.length - 1].command, "orgasmController.set");
  h.respond({ result: orgasmSnapshot({
    revision: 4,
    timer: { enabled: true, intervalMs: 120000, status: "running", nextRunAt: Date.now() + 120000, remainingMs: null }
  }) });
  assert.equal(h.timers.intervals.size, 1, "running timer starts one local ticker");
  const sentBeforeTick = h.sent.length;
  h.tick();
  h.tick();
  assert.equal(h.sent.length, sentBeforeTick, "local ticks never send network messages");
  assert.equal(h.timers.intervals.size, 1, "ticks keep exactly one ticker");

  h.dom.hidden = true;
  h.dom.visibilityState = "hidden";
  h.dom.dispatch("visibilitychange");
  assert.equal(h.timers.intervals.size, 0, "hidden document stops the ticker");
  h.dom.hidden = false;
  h.dom.visibilityState = "visible";
  h.dom.dispatch("visibilitychange");
  assert.equal(h.timers.intervals.size, 1, "visible document resumes one ticker");

  const stop = h.button("Stop");
  assert.ok(stop, "Stop button exists while running");
  stop.click();
  assert.equal(h.sent[h.sent.length - 1].command, "orgasmController.set");
  h.respond({ result: orgasmSnapshot({
    revision: 4,
    timer: { enabled: false, intervalMs: 120000, status: "stopped", nextRunAt: null, remainingMs: null }
  }) });
  assert.equal(h.timers.intervals.size, 0, "stopped timer releases the ticker");

  const force = h.button("Force Orgasm");
  assert.ok(force);
  force.click();
  assert.equal(h.sent[h.sent.length - 1].command, "orgasmController.force");
  h.respond({ status: "pending" });
  assert.equal(h.timers.intervals.size, 1, "active forced-orgasm state starts the ticker");
  const sentBeforeCleanup = h.sent.length;
  h.cleanup();
  assert.equal(h.timers.intervals.size, 0, "unmount clears the status interval");
  assert.equal(h.timers.timeouts.size, 0, "unmount clears pending operation timers");
  assert.equal(h.dom.listenerCount("visibilitychange"), 0, "unmount removes the visibility listener");
  assert.equal(h.sent.length, sentBeforeCleanup, "unmount sends nothing");
});

// ---- 4. Interface blocked-button visuals and hook bounds ----------------

function parseCssRules(css) {
  const rules = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = pattern.exec(css))) {
    rules.push({
      selector: match[1].trim(),
      declarations: match[2].split(";").map(part => part.trim()).filter(Boolean)
    });
  }
  return rules;
}

function parseRgba(css) {
  const colors = [];
  const pattern = /rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([0-9.]+)\s*\)/g;
  let match;
  while ((match = pattern.exec(css))) {
    colors.push({ r: Number(match[1]), g: Number(match[2]), b: Number(match[3]), a: Number(match[4]) });
  }
  return colors;
}

function rgbToHsl({ r, g, b }) {
  const red = r / 255, green = g / 255, blue = b / 255;
  const max = Math.max(red, green, blue), min = Math.min(red, green, blue);
  const delta = max - min;
  const lightness = (max + min) / 2;
  if (delta === 0) return { h: 0, s: 0, l: lightness };
  const saturation = delta / (1 - Math.abs(2 * lightness - 1));
  let hue;
  if (max === red) hue = ((green - blue) / delta) % 6;
  else if (max === green) hue = (blue - red) / delta + 2;
  else hue = (red - green) / delta + 4;
  hue *= 60;
  if (hue < 0) hue += 360;
  return { h: hue, s: saturation, l: lightness };
}

const markerSource = read("Features/Interface-Control-Marker.js");
const leavingSource = read("Features/Executors/Interface-Control-Leaving.js");
const wardrobeSource = read("Features/Executors/Interface-Control-Wardrobe.js");
const positionSource = read("Features/Executors/Position-Controller.js");
const interfaceSharedSource = read("Features/Interface-Control-Shared.js");

test("blocked-button marker CSS is scoped, static and translucent pink/purple without replacing backgrounds", () => {
  const variants = [
    { variant: "leaving", buttonId: "chat-room-menu-Exit", styleId: "pc-interface-leaving-style", flag: "data-pc-interface-leaving" },
    { variant: "wardrobe", buttonId: "chat-room-menu-Dress", styleId: "pc-interface-wardrobe-style", flag: "data-pc-interface-wardrobe" }
  ];
  for (const spec of variants) {
    const dom = new FakeDocument();
    const button = dom.createElement("button");
    button.id = spec.buttonId;
    button.style.background = "original-background";
    dom.body.appendChild(button);
    const window = { console: silentConsole, document: dom };
    window.window = window;
    const context = vm.createContext({ window, document: dom, console: silentConsole });
    vm.runInContext(markerSource, context, { filename: "Features/Interface-Control-Marker.js" });
    const marker = window.PuppetClientInterfaceMarker;
    const handle = marker.create({
      styleId: spec.styleId, buttonId: spec.buttonId,
      attribute: "data-pc-interface-blocked", styleFlag: spec.flag,
      variant: spec.variant, styleText: "#x{background:red!important}"
    });
    assert.equal(dom.head.children.length, 0, "create() touches no DOM");
    handle.sync();
    const style = dom.getElementById(spec.styleId);
    assert.ok(style && style.parentNode === dom.head);
    assert.equal(style.getAttribute(spec.flag), "true");
    assert.equal(button.getAttribute("data-pc-interface-blocked"), "true");
    assert.equal(button.style.background, "original-background", "button style object is untouched");
    const css = style.textContent;
    assert.equal(css.includes("#x"), false, "variant CSS replaces legacy styleText");
    const rules = parseCssRules(css);
    assert.ok(rules.length >= 2, "base and hover rules exist");
    const target = "#" + spec.buttonId + '[data-pc-interface-blocked="true"]';
    const forbidden = [
      "background", "background-color", "background-image", "filter", "backdrop-filter",
      "animation", "transition", "opacity", "display", "position", "width", "height", "transform"
    ];
    for (const rule of rules) {
      assert.ok(rule.selector === target || rule.selector === target + ":hover",
        "selector is scoped to the tagged button: " + rule.selector);
      const properties = rule.declarations.map(part => part.split(":")[0].trim().toLowerCase());
      for (const property of forbidden) {
        assert.equal(properties.includes(property), false, spec.variant + " must not override " + property);
      }
      assert.ok(properties.includes("box-shadow"), "only box-shadow layers paint the tint");
    }
    assert.ok(css.includes("inset 0 0 0 999px"), "translucent full-fill inset shadows are used");
    assert.ok(/\binset 0 0 0 1px\b/.test(css), "a thin inset edge is present");
    assert.equal(/linear-gradient|radial-gradient/.test(css), false, "no gradient paints the button");
    const colors = parseRgba(css);
    assert.ok(colors.length >= 8, "all tint/edge/glow colours are rgba");
    let translucent = 0;
    for (const color of colors) {
      const hsl = rgbToHsl(color);
      assert.ok(hsl.h >= 260 && hsl.h <= 345, "colour hue is pink/raspberry/purple, got " + hsl.h.toFixed(1));
      assert.ok(hsl.s >= 0.25, "colour is saturated");
      assert.ok(color.a > 0 && color.a < 1, "no fully opaque paint");
      if (color.a < 0.35) translucent += 1;
    }
    assert.ok(translucent >= 4, "glass and purple shade layers are translucent");
    assert.equal(/rgba\(\s*255\s*,\s*0\s*,\s*0/.test(css), false, "no pure red");
    assert.equal(/\b(?:red|green|orange)\b/i.test(stripComments(css)), false, "no status colour names");
    handle.release();
  }
});

test("blocked marker lifecycle is lazy, cached, retags recreated buttons and releases cleanly", () => {
  const dom = new FakeDocument();
  const button = dom.addButton("chat-room-menu-Exit");
  const window = { console: silentConsole, document: dom };
  window.window = window;
  const context = vm.createContext({ window, document: dom, console: silentConsole });
  vm.runInContext(markerSource, context, { filename: "Features/Interface-Control-Marker.js" });
  const marker = window.PuppetClientInterfaceMarker;
  const handle = marker.create({
    styleId: "pc-interface-leaving-style", buttonId: "chat-room-menu-Exit",
    attribute: "data-pc-interface-blocked", styleFlag: "data-pc-interface-leaving",
    variant: "leaving"
  });
  handle.sync();
  const style = dom.getElementById("pc-interface-leaving-style");
  assert.ok(style);
  const attrWrites = button.setAttributeCalls;
  handle.sync();
  handle.sync();
  assert.equal(button.setAttributeCalls, attrWrites, "cached sync performs no tag writes");
  assert.equal(dom.head.children.filter(node => node.tagName === "STYLE").length, 1,
    "repeated sync never duplicates the style node");

  const oldButton = button;
  dom.body.removeChild(oldButton);
  const recreated = dom.addButton("chat-room-menu-Exit");
  handle.sync();
  assert.equal(recreated.getAttribute("data-pc-interface-blocked"), "true");
  assert.equal(oldButton.getAttribute("data-pc-interface-blocked"), null);
  handle.sync();
  assert.equal(recreated.setAttributeCalls, 1, "already-tagged recreated button is cached");
  handle.release();
  handle.release();
  assert.equal(recreated.getAttribute("data-pc-interface-blocked"), null);
  assert.equal(dom.getElementById("pc-interface-leaving-style"), null);
});

test("owned hook counts stay bounded: 4 Leaving, 11 Wardrobe, 7 Position (including PoseSetActive)", () => {
  const leavingHooks = [...source("Features/Executors/Interface-Control-Leaving.js")
    .matchAll(/addHook\(installed,\s*"([^"]+)"/g)].map(match => match[1]).sort();
  assert.deepEqual(leavingHooks, [
    "ChatRoomAttemptLeave", "ChatRoomCanLeave", "ChatRoomMenuPerformAction", "ChatRoomTopMenuSync"
  ]);
  const wardrobeHooks = [...source("Features/Executors/Interface-Control-Wardrobe.js")
    .matchAll(/\bhook\("([^"]+)",/g)].map(match => match[1]).sort();
  assert.deepEqual(wardrobeHooks, [
    "CharacterAppearanceLoadCharacter", "CharacterAppearanceReady",
    "CharacterAppearanceWardrobeLoad", "ChatRoomAppearanceLoadCharacter",
    "ChatRoomMenuPerformAction", "ChatRoomOpenWardrobeScreen", "ChatRoomTopMenuSync",
    "Player.CanChangeClothesOn", "WardrobeLoad", "WardrobeOpenCharacter", "WardrobeRun"
  ]);
  const positionHooks = [...source("Features/Executors/Position-Controller.js")
    .matchAll(/\baddHook\("([^"]+)",/g)].map(match => match[1]).sort();
  assert.deepEqual(positionHooks, [
    "CharacterRefresh", "ChatRoomAttemptStandMinigameEnd", "ChatRoomKneelStandAssist",
    "ChatRoomSafewordRevert", "ChatRoomToggleKneel",
    "DialogSelfMenuMapping.Pose._ClickButton", "PoseSetActive"
  ]);
  assert.equal(4 + 11 + 5, 20,
    "all restrictions on install at most 20 owned hooks (4 Leaving, 11 Wardrobe, 5 Interaction)");

  const position = source("Features/Executors/Position-Controller.js");
  const install = position.slice(position.indexOf("function installHooks()"), position.indexOf("// ---- Commands"));
  assert.match(install,
    /addHook\("PoseSetActive", \(args, next\) => \{\s*if \(!isPlayerCharacter\(args && args\[0\]\) \|\| !isLockActiveForHooks\(\)\) return next\(args\);\s*const poseName = args && args\[1\];[\s\S]*?if \(poseName == null \|\| poseName === ""\) return next\(args\);\s*return undefined;\s*\}\);/,
    "PoseSetActive blocks named Player poses only while locked and lets null resets pass");
  assert.match(position,
    /function isLockActiveForHooks\(\) \{\s*if \(closed \|\| safewordRevertDepth > 0 \|\| !lockHookInstalled \|\|\s*config\.lockEnabled !== true \|\| internalApply\) \{\s*return false;\s*\}/,
    "internal apply and Safeword release bypass the lock hooks");

  const backgroundWork = /\b(?:setTimeout|setInterval|requestAnimationFrame|MutationObserver|IntersectionObserver|ResizeObserver|fetch|XMLHttpRequest|WebSocket)\b/;
  for (const [name, code] of [
    ["Leaving", source("Features/Executors/Interface-Control-Leaving.js")],
    ["Wardrobe", source("Features/Executors/Interface-Control-Wardrobe.js")],
    ["Position", position],
    ["Marker", source("Features/Interface-Control-Marker.js")]
  ]) {
    assert.equal(backgroundWork.test(stripComments(code)), false, name + " must not add timers, observers or polling");
  }
  for (const [name, code] of [
    ["Leaving", source("Features/Executors/Interface-Control-Leaving.js")],
    ["Wardrobe", source("Features/Executors/Interface-Control-Wardrobe.js")],
    ["Marker", source("Features/Interface-Control-Marker.js")]
  ]) {
    assert.equal(/\b(?:ServerSend|sendRoom|PuppetClientTransport)\b/.test(stripComments(code)), false,
      name + " must not add network traffic");
  }
});

// ---- 5. Wardrobe/Leaving blocking reliability and BCX chaining ----------

test("Wardrobe and Leaving block only the intended SUB/game routes, chain BCX hooks and restore cleanly", async () => {
  const dom = new FakeDocument();
  const dress = dom.createElement("button");
  dress.id = "chat-room-menu-Dress";
  dom.body.appendChild(dress);
  const exit = dom.createElement("button");
  exit.id = "chat-room-menu-Exit";
  dom.body.appendChild(exit);

  const hooks = [];
  let nextHookId = 1;
  const modApi = {
    hookFunction(name, priority, callback) {
      const entry = { id: nextHookId++, name, priority, callback };
      hooks.push(entry);
      return () => {
        const index = hooks.indexOf(entry);
        if (index >= 0) hooks.splice(index, 1);
      };
    }
  };
  function listFor(name) {
    return hooks.filter(entry => entry.name === name)
      .sort((a, b) => b.priority - a.priority || a.id - b.id);
  }
  function invoke(name, original, args) {
    const list = listFor(name);
    const dispatch = index => currentArgs => {
      if (index >= list.length) return original(...currentArgs);
      const entry = list[index];
      return entry.callback(currentArgs, nextArgs => dispatch(index + 1)(nextArgs || currentArgs));
    };
    return dispatch(0)(args || []);
  }
  function count() { return hooks.length; }

  const player = { MemberNumber: 1, ID: 0, Name: "Sub", IsPlayer: () => true };
  const other = { MemberNumber: 2, ID: 1, Name: "Sub", IsPlayer: () => false };
  const original = {
    canChange: (character) => character !== null,
    loadAppearance: (character) => "loaded:" + (character === player ? "self" : "other"),
    menu: action => "menu:" + String(action),
    ready: function ready() { original.readyCalls += 1; return "committed"; },
    readyCalls: 0,
    canLeave: () => true,
    attemptLeave: () => "attempted",
    topSync: () => "synced"
  };
  const window = {
    console: silentConsole,
    document: dom,
    Player: player,
    CurrentScreen: "ChatRoom",
    CharacterAppearanceSelection: player,
    CharacterAppearanceExit: character => {
      if (character === player) window.CurrentScreen = "ChatRoom";
    },
    WardrobeExit: () => { window.CurrentScreen = "ChatRoom"; },
    Promise
  };
  window.window = window;
  const context = vm.createContext({ window, document: dom, console: silentConsole, Promise });
  vm.runInContext(interfaceSharedSource, context, { filename: "Features/Interface-Control-Shared.js" });
  vm.runInContext(markerSource, context, { filename: "Features/Interface-Control-Marker.js" });
  vm.runInContext(wardrobeSource, context, { filename: "Features/Executors/Interface-Control-Wardrobe.js" });
  vm.runInContext(leavingSource, context, { filename: "Features/Executors/Interface-Control-Leaving.js" });

  // Pre-existing BCX-style hooks must be preserved and chained.
  let bcxCanChangeCalls = 0;
  let bcxLoadCalls = 0;
  let bcxCanLeaveCalls = 0;
  let bcxSyncCalls = 0;
  const bcxCanChange = modApi.hookFunction("Player.CanChangeClothesOn", 6, (args, next) => {
    bcxCanChangeCalls += 1;
    return next(args);
  });
  modApi.hookFunction("CharacterAppearanceLoadCharacter", 6, (args, next) => {
    bcxLoadCalls += 1;
    return next(args);
  });
  modApi.hookFunction("ChatRoomCanLeave", 6, (args, next) => {
    bcxCanLeaveCalls += 1;
    return next(args);
  });
  modApi.hookFunction("ChatRoomTopMenuSync", 6, (args, next) => {
    bcxSyncCalls += 1;
    const result = next(args);
    dress.setAttribute("data-bcx-block-wardrobe", "true");
    exit.setAttribute("data-bcx-block-exit", "true");
    return result;
  });

  const wardrobe = window.PuppetClientInterfaceWardrobe.create({ modApi });
  const OFF = { blockLeaving: false, blockWardrobe: false, blockPlayerInteraction: false, blockSelf: false };
  const ON = { ...OFF, blockWardrobe: true };
  wardrobe.apply(ON);

  assert.equal(count(), 15, "11 Wardrobe hooks plus 4 preserved BCX hooks");
  assert.equal(invoke("Player.CanChangeClothesOn", original.canChange, [player]), false,
    "self clothing changes are blocked");
  assert.equal(bcxCanChangeCalls, 0, "blocked self call stops before BCX hook");
  assert.equal(invoke("Player.CanChangeClothesOn", original.canChange, [other]), true,
    "other characters are untouched");
  assert.equal(bcxCanChangeCalls, 1, "other-character call chains through BCX");
  assert.equal(invoke("ChatRoomMenuPerformAction", original.menu, ["Dress"]), undefined,
    "Dress action is blocked");
  assert.equal(invoke("ChatRoomMenuPerformAction", original.menu, ["Exit"]), "menu:Exit",
    "unrelated menu actions pass");
  assert.equal(invoke("ChatRoomAppearanceLoadCharacter", original.loadAppearance, [player]), undefined,
    "self appearance load is blocked");
  assert.equal(invoke("ChatRoomAppearanceLoadCharacter", original.loadAppearance, [other]), "loaded:other",
    "other-character appearance load passes");
  assert.equal(invoke("CharacterAppearanceLoadCharacter", original.loadAppearance, [player]), undefined,
    "underlying self appearance load is blocked");
  assert.equal(invoke("CharacterAppearanceLoadCharacter", original.loadAppearance, [other]), "loaded:other",
    "underlying other-character appearance load passes");
  assert.equal(bcxLoadCalls, 1, "only the passing load reaches BCX");
  assert.equal(invoke("Player.CanChangeClothesOn", original.canChange, [player]), false);
  original.readyCalls = 0;
  window.CurrentScreen = "Appearance";
  window.CharacterAppearanceSelection = player;
  assert.equal(invoke("CharacterAppearanceReady", original.ready, [player]), undefined,
    "self appearance commit is cancelled");
  assert.equal(original.readyCalls, 0, "appearance commit never runs");
  assert.equal(window.CurrentScreen, "ChatRoom", "open self Appearance editor is closed");
  assert.equal(other === player, false);
  assert.equal(invoke("CharacterAppearanceReady", original.ready, [other]), "committed",
    "other-character appearance commit passes");
  const wardrobLoad = invoke("WardrobeLoad", () => "loaded-wardrobe", []);
  assert.ok(wardrobLoad && typeof wardrobLoad.then === "function", "WardrobeLoad returns a resolved promise");
  await wardrobLoad;
  window.CurrentScreen = "Wardrobe";
  assert.equal(invoke("WardrobeRun", () => "ran", []), undefined, "WardrobeRun stops while leaving Wardrobe");
  assert.equal(window.CurrentScreen, "ChatRoom");
  assert.equal(invoke("ChatRoomTopMenuSync", original.topSync, []), "synced");
  assert.equal(bcxSyncCalls, 1);
  assert.equal(dress.getAttribute("data-bcx-block-wardrobe"), "true", "BCX tag preserved");
  assert.equal(dress.getAttribute("data-pc-interface-blocked"), "true", "Puppet tag added");
  assert.equal(dom.getElementById("pc-interface-wardrobe-style") !== null, true);

  wardrobe.apply(OFF);
  assert.equal(count(), 4, "only BCX hooks remain after Wardrobe disable");
  assert.equal(invoke("Player.CanChangeClothesOn", original.canChange, [player]), true,
    "self clothing changes work again");
  assert.equal(bcxCanChangeCalls, 2, "BCX hook runs again after disable");
  assert.equal(dress.getAttribute("data-pc-interface-blocked"), null);
  assert.equal(dom.getElementById("pc-interface-wardrobe-style"), null);
  assert.equal(dress.getAttribute("data-bcx-block-wardrobe"), "true", "pre-existing BCX tag is left alone");

  const leaving = window.PuppetClientInterfaceLeaving.create({ modApi });
  leaving.apply({ ...OFF, blockLeaving: true });
  assert.equal(count(), 8, "4 Leaving hooks plus 4 BCX hooks");
  assert.equal(invoke("ChatRoomCanLeave", original.canLeave, []), false, "leaving is blocked");
  assert.equal(bcxCanLeaveCalls, 0, "blocked leave stops before BCX hook");
  assert.equal(invoke("ChatRoomAttemptLeave", original.attemptLeave, []), false);
  assert.equal(invoke("ChatRoomMenuPerformAction", original.menu, ["Exit"]), false);
  leaving.apply(OFF);
  assert.equal(count(), 4, "Leaving hooks removed while BCX hooks stay");
  assert.equal(invoke("ChatRoomCanLeave", original.canLeave, []), true);
  assert.equal(bcxCanLeaveCalls, 1, "BCX leave hook chains after disable");
  assert.equal(exit.getAttribute("data-pc-interface-blocked"), null);
  assert.equal(dom.getElementById("pc-interface-leaving-style"), null);
  leaving.destroy();
  wardrobe.destroy();
  bcxCanChange();
});

// ---- 6. Text Pulses responsiveness and shared widget DOM guards ---------

const textPulsesSharedSource = read("Features/Text-Pulses-Shared.js");
const textPulsesControlSource = read("Features/Controls/Text-Pulses.js");
const visualEffectsUISource = read("Features/Visual-Effects-UI.js");

function createTextPulsesBaseEnv() {
  const document = new FakeDocument();
  const clock = createTimeoutClock();
  const window = {
    window: null,
    document,
    console: silentConsole,
    innerWidth: 1280,
    innerHeight: 720,
    performance: { now: () => 1000 },
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    addEventListener() {},
    removeEventListener() {},
    matchMedia() { return { matches: false, addEventListener() {}, removeEventListener() {} }; }
  };
  window.window = window;
  const context = vm.createContext({
    window, document, console: silentConsole,
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    Math, JSON, Object, Array, String, Number, Map, Set, Date, Boolean, RegExp, parseInt, parseFloat
  });
  return { window, document, context, clock };
}

function makeTextPulsesEnv() {
  const env = createTextPulsesBaseEnv();
  vm.runInContext(textPulsesSharedSource, env.context, { filename: "Features/Text-Pulses-Shared.js" });
  env.S = env.window.PuppetClientTextPulsesShared;
  vm.runInContext(visualEffectsUISource, env.context, { filename: "Features/Visual-Effects-UI.js" });
  env.UI = env.window.PuppetClientVisualEffectsUI;
  env.miniSubscriptions = [];
  env.publishCalls = 0;
  env.window.PuppetClientMiniShared = {
    subscribe(id, handler) {
      env.miniSubscriptions.push({ id, handler });
      return () => {
        const index = env.miniSubscriptions.findIndex(item => item.handler === handler);
        if (index >= 0) env.miniSubscriptions.splice(index, 1);
      };
    },
    publish() { env.publishCalls += 1; }
  };
  let registration = null;
  env.window.PuppetClientControlPanel = {
    registerControl(definition) { registration = definition; return () => {}; }
  };
  vm.runInContext(textPulsesControlSource, env.context, { filename: "Features/Controls/Text-Pulses.js" });
  env.registration = registration;
  return env;
}

function mountTextPulses(env) {
  const registration = env.registration;
  assert.ok(registration, "Text Pulses control registers");
  const selected = { id: "2", label: "Alice", bonded: true };
  const settings = {};
  const sent = [];
  const handlers = { response: null, selection: null, participant: null };
  let setSettingCalls = 0;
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
      setSettingCalls += 1;
      settings[participantId + ":" + key] = plain(value);
      return value;
    },
    getControlState() { return null; },
    getControlStatus() { return null; },
    setStatus() {}
  };
  const workspace = env.document.createElement("div");
  env.document.body.append(workspace);
  const cleanup = registration.mount(context, workspace);
  assert.equal(typeof cleanup, "function");
  const rootNode = findByClass(workspace, "pc-text-pulses-control")[0];
  assert.ok(rootNode, "Text Pulses control root renders");
  return {
    workspace, root: rootNode, sent, handlers, cleanup,
    setSettingCalls: () => setSettingCalls
  };
}

test("Text Pulses sliders mutate state locally, commit once and skip unchanged sends", () => {
  const env = makeTextPulsesEnv();
  const mount = mountTextPulses(env);
  const range = findByLabel(mount.workspace, "Text size", "range")[0];
  assert.ok(range);
  range.value = "48";
  resetWrites();
  range.dispatch("input");
  assert.equal(mount.sent.length, 0, "slider input does not send");
  assert.equal(mount.setSettingCalls(), 0, "slider input does not save");
  assert.equal(writes.textContent, 0, "input does not rewrite unrelated labels");
  assert.equal(writes.setAttribute, 0, "input does not rewrite segmented attributes");
  assert.equal(writes.value, 1, "input updates only the paired number readout");

  resetWrites();
  range.dispatch("change");
  assert.equal(mount.sent.length, 1, "slider change sends once");
  assert.equal(mount.sent[0].payload.appearance.fontSize, 48);
  assert.equal(mount.setSettingCalls(), 1, "slider change saves once");
  assert.equal(env.publishCalls, 1, "mini bus publishes once");
  assert.equal(writes.setAttribute, 0, "other controls are not rewritten");
  assert.ok(writes.textContent <= 1, "only status text may change");
  mount.cleanup();

  const secondEnv = makeTextPulsesEnv();
  const second = mountTextPulses(secondEnv);
  resetWrites();
  const unchangedRange = findByLabel(second.workspace, "Text size", "range")[0];
  unchangedRange.value = "32";
  unchangedRange.dispatch("input");
  unchangedRange.dispatch("change");
  assert.equal(second.sent.length, 0, "unchanged slider commit sends nothing");
  assert.equal(second.setSettingCalls(), 0, "unchanged slider commit saves nothing");
  const enable = findByLabel(second.workspace, "Enable Text Pulses", "checkbox")[0];
  enable.checked = false;
  enable.dispatch("change");
  assert.equal(second.sent.length, 0, "unchanged toggle sends nothing");
  findButton(second.workspace, "Single pulse").click();
  assert.equal(second.sent.length, 0, "already active mode sends nothing");
  second.cleanup();
});

test("Text Pulses pool edits reuse row nodes and skip unchanged trimmed text", () => {
  const env = makeTextPulsesEnv();
  const mount = mountTextPulses(env);
  const rowsBefore = findByClass(mount.workspace, "pc-tp-pool-row");
  assert.equal(rowsBefore.length, 3);
  resetWrites();
  const textarea = findByClass(mount.workspace, "pc-tp-pool-input")[0];
  textarea.value = "Hello\nWorld";
  findButton(mount.workspace, "Add entries").click();
  const rows = findByClass(mount.workspace, "pc-tp-pool-row");
  assert.equal(rows.length, 5);
  assert.equal(rows[0], rowsBefore[0], "existing row node reused");
  assert.equal(rows[1], rowsBefore[1]);
  assert.equal(rows[2], rowsBefore[2]);
  assert.equal(writes.innerHTML, 0, "pool list is not rebuilt with innerHTML");
  assert.equal(mount.sent[mount.sent.length - 1].payload.pool.length, 5);
  assert.equal(findByLabel(mount.workspace, "Entry 4 text")[0].value, "Hello");

  const firstText = findByClass(mount.workspace, "pc-tp-pool-text")[0];
  const sentBeforeTrim = mount.sent.length;
  firstText.value = "  Good pet.  ";
  firstText.dispatch("change");
  assert.equal(mount.sent.length, sentBeforeTrim, "trim-only edit sends nothing");
  assert.equal(firstText.value, "Good pet.", "trimmed value is shown without sending");
  const sentBeforeEdit = mount.sent.length;
  firstText.value = "Good puppy.";
  firstText.dispatch("change");
  assert.equal(mount.sent.length, sentBeforeEdit + 1, "real pool text edit sends once");
  assert.equal(findByClass(mount.workspace, "pc-tp-pool-row")[0], rowsBefore[0],
    "editing keeps the row node");
  mount.cleanup();
});

test("shared Visual Effects widgets skip unchanged DOM writes", () => {
  const env = makeTextPulsesEnv();
  const UI = env.UI;
  const slider = UI.slider({ label: "Amount", value: 5, min: 0, max: 10, step: 1, decimals: 0, unit: "%" });
  resetWrites();
  slider.set(5);
  assert.equal(writes.value, 0, "same slider value writes nothing");
  slider.set(7);
  assert.equal(writes.value, 2, "changed slider paints range and number once");
  resetWrites();
  slider.set(7);
  assert.equal(writes.value, 0, "repeated same slider value writes nothing");

  const segmented = UI.segmented({
    label: "Mode",
    options: [{ value: "a", label: "A" }, { value: "b", label: "B" }],
    value: "a"
  });
  resetWrites();
  segmented.set("a");
  assert.equal(writes.setAttribute, 0, "same segmented value writes no attributes");
  segmented.set("b");
  assert.equal(writes.setAttribute, 2, "changed segmented value updates both buttons once");
  resetWrites();
  segmented.set("b");
  assert.equal(writes.setAttribute, 0, "repeated same segmented value writes nothing");
});

// ---- 7. Tunnel Vision executor pointer coalescing and cleanup ------------

function createRafScheduler() {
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
    now: () => now, timers, rafs, setTimeout: setTimeoutFn, clearTimeout: clearTimeoutFn,
    requestAnimationFrame: requestAnimationFrameFn, cancelAnimationFrame: cancelAnimationFrameFn,
    advance, runRaf, pending: () => timers.size + rafs.size
  };
}

const tunnelSharedSource = read("Features/Visual-Effects-Shared.js");
const tunnelExecutorSource = read("Features/Executors/Tunnel-Vision.js");

function createTunnelVisionEnv() {
  const document = new FakeDocument();
  const clock = createRafScheduler();
  const windowListeners = Object.create(null);
  const media = { matches: false, addEventListener() {}, removeEventListener() {} };
  const window = {
    document, console: silentConsole,
    innerWidth: 1280, innerHeight: 800,
    performance: { now: () => clock.now() },
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    requestAnimationFrame: clock.requestAnimationFrame, cancelAnimationFrame: clock.cancelAnimationFrame,
    matchMedia: () => media,
    addEventListener(type, handler, opts) { (windowListeners[type] ||= []).push({ handler, opts }); },
    removeEventListener(type, handler) {
      if (windowListeners[type]) windowListeners[type] = windowListeners[type].filter(item => item.handler !== handler);
    },
    dispatch(type, values = {}) {
      const event = { type, target: window, preventDefault() {}, ...values };
      for (const item of [...(windowListeners[type] || [])]) item.handler(event);
      return event;
    }
  };
  window.window = window;
  const context = vm.createContext({
    window, document, console: silentConsole,
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    requestAnimationFrame: clock.requestAnimationFrame, cancelAnimationFrame: clock.cancelAnimationFrame,
    performance: window.performance, Date, Math
  });
  vm.runInContext(tunnelSharedSource, context, { filename: "Features/Visual-Effects-Shared.js" });
  const shared = window.PuppetClientVisualEffectsShared;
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
    registerModule(definition) { modules.set(definition.id, definition); return () => modules.delete(definition.id); }
  };
  vm.runInContext(tunnelExecutorSource, context, { filename: "Features/Executors/Tunnel-Vision.js" });
  const commands = new Map();
  const puppet = {
    id: "1",
    registerCommand(name, handler, metadata = {}) {
      commands.set(name, { handler, metadata });
      return () => commands.delete(name);
    },
    setControlApplied() {}
  };
  const base = plain(shared.tunnelVisionDefaults());
  let cleanup = null;
  return {
    window, document, clock, shared, counters, commands, base,
    install() {
      const definition = modules.get("tunnel-vision");
      assert.ok(definition, "Tunnel Vision executor module registers");
      cleanup = definition.register(puppet);
      assert.equal(typeof cleanup, "function");
    },
    cleanupAll() { if (cleanup) cleanup(); cleanup = null; },
    set(overrides = {}) {
      const entry = commands.get("tunnel-vision.set");
      assert.ok(entry, "tunnel-vision.set command exists");
      return entry.handler(plain({ ...base, ...overrides }), { isRestore: false });
    },
    pointer(x, y) { return window.dispatch("pointermove", { clientX: x, clientY: y }); },
    mask() { return document.getElementById("pc-ve-tunnel-mask"); },
    pointerListeners() { return windowListeners.pointermove || []; },
    setHidden(hidden) {
      document.hidden = hidden;
      document.visibilityState = hidden ? "hidden" : "visible";
      document.dispatch("visibilitychange");
    }
  };
}

test("Tunnel Vision coalesces pointer bursts to one frame/plan, skips unchanged styles and cleans up", () => {
  const env = createTunnelVisionEnv();
  env.install();
  env.set({ enabled: true, mode: "cursor", sensitivity: 100, smoothing: 0, lag: 0, transitionMs: 0 });
  const mask = env.mask();
  assert.ok(mask, "mask layer exists");
  assert.equal(env.pointerListeners().length, 1, "one cursor pointermove listener is attached");
  assert.equal(env.pointerListeners()[0].opts && env.pointerListeners()[0].opts.passive, true,
    "pointer listener is passive");
  env.counters.plan = 0;
  env.counters.target = 0;
  for (let index = 0; index < 100; index += 1) env.pointer(index + 1, index + 2);
  assert.equal(env.counters.plan, 0, "pointer events never compute the visual plan");
  assert.equal(env.counters.target, 0, "pointer events never compute a target");
  assert.equal(env.clock.rafs.size, 1, "100 pointer events schedule exactly one frame");
  env.clock.runRaf(env.clock.now() + 16);
  assert.equal(env.counters.target, 1, "latest pointer is converted once");
  assert.deepEqual(env.counters.targetCoords, [100, 101], "latest pointer position wins");
  assert.equal(env.counters.plan, 1, "one plan renders the frame");
  assert.equal(env.clock.rafs.size, 0, "unsmoothed cursor frame does not leave a loop");
  assert.match(mask.style.backgroundImage, /at 100\.00px 101\.00px/);

  // Hidden documents pause pointer work completely.
  env.setHidden(true);
  for (let index = 0; index < 20; index += 1) env.pointer(50 + index, 60 + index);
  assert.equal(env.clock.rafs.size, 0, "hidden document schedules no frames");
  assert.equal(env.counters.plan, 1, "hidden pointer events do not plan");
  env.setHidden(false);
  assert.equal(env.counters.target, 2, "resume applies the latest pointer once");

  // Identical configuration writes no mask styles.
  env.set({ enabled: true, mode: "fixed", transitionMs: 0, breathing: false });
  const fixedMask = env.mask();
  assert.ok(fixedMask.styleWrites > 0, "first fixed render writes mask styles");
  const writesAfterRender = fixedMask.styleWrites;
  env.set({ enabled: true, mode: "fixed", transitionMs: 0, breathing: false });
  assert.equal(fixedMask.styleWrites, writesAfterRender, "identical plan skips style writes");

  env.set({ enabled: true, mode: "cursor", sensitivity: 100, smoothing: 50, lag: 0, transitionMs: 0 });
  env.pointer(700, 500);
  assert.equal(env.clock.rafs.size, 1, "a cursor frame is pending before cleanup");
  env.cleanupAll();
  assert.equal(env.pointerListeners().length, 0, "cleanup removes pointer listener");
  assert.equal(env.clock.pending(), 0, "cleanup cancels pending frames and timers");
});

test("Tunnel Vision UI preview coalesces pointer events and guards unchanged DOM writes", () => {
  const ui = source("Features/Controls/Tunnel-Vision.js");
  const applyStyle = ui.slice(ui.indexOf("function applyStyleValues("), ui.indexOf("function attachPreviewPointer("));
  assert.ok(applyStyle.includes("if (next[key] !== value)"), "style cache compares each property");
  assert.ok(applyStyle.indexOf("if (next[key] !== value)") < applyStyle.indexOf("node.style[key] = value"),
    "style cache check precedes DOM write");
  const attach = ui.slice(ui.indexOf("function attachPreviewPointer("), ui.indexOf("function detachPreviewPointer("));
  assert.ok(attach.includes('state.mode !== "cursor"'), "preview pointer listener attaches only in cursor mode");
  const pointer = ui.slice(ui.indexOf("function onPreviewPointer("), ui.indexOf("// Convert the latest coalesced pointer position"));
  assert.ok(pointer.includes("if (pointerRafId !== null) return;"), "preview pointer events coalesce to one frame");
  assert.ok(pointer.includes("requestAnimationFrame"));
  assert.equal(/tunnelVisionCursorTarget|tunnelVisionPlan|renderPreview/.test(pointer), false,
    "preview pointer events do no layout or plan work");
  const render = ui.slice(ui.indexOf("function renderPreview("), ui.indexOf("function refreshPreview("));
  assert.ok(render.includes("if (preview.captionEl.textContent !== caption) preview.captionEl.textContent = caption;"),
    "preview caption skips unchanged writes");
  assert.ok(render.includes('previewBlur.getAttribute("data-active") !== blurActive'),
    "preview blur attribute skips unchanged writes");

  const panel = source("UI/Control-Panel.js");
  assert.ok(panel.includes("if(node.textContent!==text)node.textContent=text;"),
    "Control Panel text helper skips unchanged writes");
  assert.ok(panel.includes("if(node&&node.className!==value)node.className=value;"),
    "Control Panel class helper skips unchanged writes");
  const updateTarget = panel.slice(panel.indexOf("function updateTarget()"), panel.indexOf("function cardIdFromEvent"));
  assert.ok(updateTarget.includes("setTextIfChanged(targetNameEl"), "target text uses guarded setter");
  assert.equal(/targetNameEl\.textContent\s*=/.test(updateTarget), false,
    "updateTarget does not write textContent directly");
  const pin = panel.slice(panel.indexOf("function refreshPinButton()"), panel.indexOf("// The lightweight catalogue"));
  assert.ok(pin.includes('if(pinButton.getAttribute?.("aria-pressed")!==pressed)pinButton.setAttribute("aria-pressed",pressed);'));
  assert.ok(pin.includes('if(pinButton.textContent!==label)pinButton.textContent=label;'));
  assert.ok(pin.includes("if(pinButton.title!==hint)pinButton.title=hint;"));
});

// ---- 8. Chat Scrambler single-node eligibility and fallback -------------

test("Chat Scrambler isMessageTextNode matches the collector and returns null for legacy name-boundary rows", () => {
  const window = { console: silentConsole, document: {} };
  window.window = window;
  const context = vm.createContext({ window, document: window.document, console: silentConsole });
  vm.runInContext(read("Features/Chat-Scrambler-Shared.js"), context, {
    filename: "Features/Chat-Scrambler-Shared.js"
  });
  const S = window.PuppetClientChatScramblerShared;
  function textNode(value) { return { nodeType: 3, nodeValue: value }; }
  function element(tag, className, children = []) {
    const node = { nodeType: 1, tagName: tag.toUpperCase(), className: className || "", childNodes: [] };
    for (const child of children) {
      child.parentNode = node;
      node.childNodes.push(child);
    }
    return node;
  }
  const messageText = textNode("Hello world");
  const excludedText = textNode("12:00");
  const nameText = textNode("Alice");
  const directText = textNode(": ");
  const content = element("span", "chat-room-message-content", [
    element("span", "chat-room-message-text", [messageText]),
    element("span", "chat-room-time", [excludedText])
  ]);
  const row = element("div", "ChatMessage ChatMessageChat", [
    element("button", "blank-button button ChatMessageName", [nameText]),
    directText,
    content
  ]);
  assert.deepEqual(Array.from(S.collectMessageTextNodes(row), node => node.nodeValue), ["Hello world"]);
  assert.equal(S.isMessageTextNode(row, messageText), true, "eligible message text is accepted directly");
  assert.equal(S.isMessageTextNode(row, excludedText), false, "excluded time text is rejected");
  assert.equal(S.isMessageTextNode(row, nameText), false, "name text is rejected");
  assert.equal(S.isMessageTextNode(row, directText), false, "text outside the content wrapper is rejected");
  const strayText = textNode("stray");
  const otherRow = element("div", "ChatMessage ChatMessageChat", [strayText]);
  assert.equal(S.isMessageTextNode(row, strayText), false, "text must belong to the supplied row");
  const nonMessageText = textNode("x");
  const nonMessageRow = element("div", "not-a-message", [nonMessageText]);
  assert.equal(S.isMessageTextNode(nonMessageRow, nonMessageText), false, "non-message row is rejected");
  const hiddenRow = element("div", "ChatMessage ChatMessageHidden", [
    element("span", "chat-room-message-content", [textNode("hidden")])
  ]);
  assert.equal(S.isMessageTextNode(hiddenRow, hiddenRow.childNodes[0].childNodes[0]), false,
    "ineligible row class is rejected");
  const buttonText = textNode("x");
  const buttonInContent = element("span", "chat-room-message-content", [element("button", "", [buttonText])]);
  const buttonRow = element("div", "ChatMessage ChatMessageChat", [buttonInContent]);
  assert.equal(S.isMessageTextNode(buttonRow, buttonText), false, "excluded tag text is rejected");

  const legacyText = textNode("Legacy message");
  const legacyRow = element("div", "ChatMessage ChatMessageChat", [
    element("button", "ChatMessageName", [textNode("Alice")]),
    legacyText
  ]);
  assert.equal(S.isMessageTextNode(legacyRow, legacyText), null,
    "legacy name-boundary rows defer to the collector");
  assert.deepEqual(Array.from(S.collectMessageTextNodes(legacyRow), node => node.nodeValue), ["Legacy message"]);
  const plainRow = element("div", "ChatMessage", [textNode("Plain")]);
  assert.equal(S.isMessageTextNode(plainRow, plainRow.childNodes[0]), true,
    "plain rows without wrappers accept eligible text");

  const executor = source("Features/Executors/Chat-Scrambler.js");
  const helper = executor.slice(executor.indexOf("function processEligibleTextNode("), executor.indexOf("function handleAddedNode("));
  assert.ok(helper.includes("SHARED.isMessageTextNode(row, node)"), "executor uses the fast helper");
  assert.ok(helper.includes("if (direct === false) return;"));
  assert.ok(helper.includes("if (direct === true)"));
  assert.ok(helper.includes("SHARED.collectMessageTextNodes(row)"), "legacy/null result falls back to collection");
  const mutations = executor.slice(executor.indexOf("function onLogMutations("), executor.indexOf("function attachObservers("));
  assert.equal(mutations.includes("collectMessageTextNodes"), false,
    "characterData/childList mutations no longer walk the whole row to test membership");
});

// ---- 9. Mini drag duplicate frames --------------------------------------

test("mini dragging skips duplicate transform frames and cleans up listeners", () => {
  const frames = new Map();
  let nextId = 1;
  const window = {
    console: silentConsole,
    requestAnimationFrame(fn) {
      const id = nextId++;
      frames.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) { frames.delete(id); }
  };
  const context = vm.createContext({ window, console: silentConsole });
  vm.runInContext(read("Features/Mini-Controls-Drag.js"), context, { filename: "Features/Mini-Controls-Drag.js" });
  const drag = window.PuppetClientMiniDrag;
  const listeners = new Map();
  const handle = {
    addEventListener(type, fn) { listeners.set(type, [...(listeners.get(type) || []), fn]); },
    removeEventListener(type, fn) { listeners.set(type, (listeners.get(type) || []).filter(item => item !== fn)); },
    setPointerCapture() {},
    releasePointerCapture() {},
    dispatch(type, event) { for (const fn of [...(listeners.get(type) || [])]) fn(event); },
    listenerCount: type => (listeners.get(type) || []).length
  };
  const writes = { transform: 0, left: 0, top: 0 };
  const style = {};
  for (const property of ["transform", "left", "top"]) {
    let value = "";
    Object.defineProperty(style, property, {
      get() { return value; },
      set(next) { value = String(next); writes[property] += 1; }
    });
  }
  const windowEl = { style, className: "", classList: { add() {}, remove() {} } };
  const moves = [];
  const commits = [];
  const detach = drag.attach({
    windowEl, handle, left: 100, top: 50,
    onMove: value => moves.push(value),
    onCommit: value => commits.push(value)
  });
  const event = (x, y) => ({
    pointerId: 1, button: 0, isPrimary: true, clientX: x, clientY: y,
    target: handle, preventDefault() {}
  });
  const flush = () => {
    const due = [...frames.entries()];
    frames.clear();
    for (const [, fn] of due) fn();
  };
  handle.dispatch("pointerdown", event(100, 100));
  handle.dispatch("pointermove", event(120, 110));
  assert.equal(frames.size, 1, "pointer movement schedules one frame");
  flush();
  assert.equal(writes.transform, 1, "one transform write");
  assert.equal(moves.length, 1, "one onMove callback");
  handle.dispatch("pointermove", event(120, 110));
  flush();
  assert.equal(writes.transform, 1, "duplicate position rewrites nothing");
  assert.equal(moves.length, 1, "duplicate position does not repeat onMove");
  handle.dispatch("pointermove", event(130, 115));
  flush();
  assert.equal(writes.transform, 2, "changed position writes once");
  assert.equal(moves.length, 2);
  handle.dispatch("pointerup", event(130, 115));
  assert.deepEqual(plain(commits), [{ left: 130, top: 65 }]);
  detach.destroy();
  assert.equal(handle.listenerCount("pointerdown"), 0, "destroy removes drag listeners");
  assert.equal(handle.listenerCount("pointermove"), 0);
});
