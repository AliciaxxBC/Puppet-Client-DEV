"use strict";

// Focused coverage for the Puppet Size Controls workspace and pinned mini:
// registration metadata, native/effective display, slider range/step and
// debounce, auto-lock semantics, reset, clamping/unknown native states,
// presence/responses/stale rejection, mini definition and lifecycle cleanup.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => {
  const full = path.join(root, relative);
  return fs.existsSync(full) ? fs.readFileSync(full, "utf8") : null;
};
const plain = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

const SHARED_FILE = "Features/Puppet-Size-Shared.js";
const UI_FILE = "Features/Visual-Effects-UI.js";
const CONTROL_FILE = "Features/Controls/Puppet-Size.js";

const EXPECTED_METADATA = {
  id: "puppet-size",
  title: "Puppet Size",
  description: "Adjust the Puppet's visual size independently of their normal height.",
  keywords: ["size", "height", "tall", "short", "shrink", "grow", "scale", "visual", "appearance", "lock", "height lock"]
};

function requireSource(relative) {
  const source = read(relative);
  assert.ok(source, "missing source file: " + relative);
  return source;
}

class FakeText {
  constructor(value, document) {
    this.nodeType = 3;
    this.nodeValue = String(value == null ? "" : value);
    this.ownerDocument = document || null;
    this.parentNode = null;
  }
  get textContent() { return this.nodeValue; }
  set textContent(value) { this.nodeValue = String(value == null ? "" : value); }
}

class FakeElement {
  constructor(tag, document) {
    this.nodeType = 1;
    this.tagName = String(tag || "").toUpperCase();
    this.ownerDocument = document || null;
    this.childNodes = [];
    this.parentNode = null;
    this.attributes = {};
    this.dataset = {};
    this.listeners = {};
    this.style = { setProperty(name, value) { this[name] = value; } };
    this.className = "";
    this.id = "";
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.type = "";
    this.value = "";
    this.title = "";
    this.min = "";
    this.max = "";
    this.step = "";
    this.htmlFor = "";
  }
  get classList() {
    const self = this;
    const names = () => String(self.className || "").split(/\s+/).filter(Boolean);
    return {
      contains: name => names().includes(String(name)),
      add(...items) {
        const set = new Set(names());
        for (const item of items) set.add(String(item));
        self.className = [...set].join(" ");
      },
      remove(...items) {
        const set = new Set(names());
        for (const item of items) set.delete(String(item));
        self.className = [...set].join(" ");
      }
    };
  }
  get children() { return this.childNodes.filter(node => node.nodeType === 1); }
  get textContent() { return this.childNodes.map(node => node.textContent).join(""); }
  set textContent(value) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    const text = value == null ? "" : String(value);
    if (text !== "") this.appendChild(new FakeText(text, this.ownerDocument));
  }
  setAttribute(name, value) {
    const key = String(name);
    const text = String(value);
    this.attributes[key] = text;
    if (key === "class") this.className = text;
    if (key === "id") this.id = text;
  }
  getAttribute(name) {
    const key = String(name);
    if (key === "class") return this.className || null;
    if (key === "id") return this.id || null;
    return Object.prototype.hasOwnProperty.call(this.attributes, key) ? this.attributes[key] : null;
  }
  hasAttribute(name) { return this.getAttribute(name) !== null; }
  appendChild(node) {
    if (!node) return node;
    if (node.parentNode && typeof node.parentNode.removeChild === "function") {
      node.parentNode.removeChild(node);
    }
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
  append(...nodes) {
    for (const node of nodes) {
      if (node === null || node === undefined || node === false) continue;
      this.appendChild(typeof node === "string" ? new FakeText(node, this.ownerDocument) : node);
    }
  }
  replaceChildren(...nodes) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    this.append(...nodes);
  }
  removeChild(node) {
    const index = this.childNodes.indexOf(node);
    if (index >= 0) this.childNodes.splice(index, 1);
    if (node) node.parentNode = null;
    return node;
  }
  remove() {
    if (this.parentNode && typeof this.parentNode.removeChild === "function") {
      this.parentNode.removeChild(this);
    }
  }
  addEventListener(type, handler) {
    if (typeof handler !== "function") return;
    (this.listeners[type] || (this.listeners[type] = [])).push(handler);
  }
  removeEventListener(type, handler) {
    if (!this.listeners[type]) return;
    this.listeners[type] = this.listeners[type].filter(item => item !== handler);
  }
  dispatch(type, values) {
    const event = {
      type,
      target: this,
      currentTarget: this,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      stopImmediatePropagation() {},
      ...(values || {})
    };
    for (const handler of [...(this.listeners[type] || [])]) handler.call(this, event);
    return event;
  }
  click() {
    if (this.disabled) return;
    this.dispatch("click");
  }
  focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  matches(selector) {
    const sel = String(selector || "").trim();
    if (!sel) return false;
    if (sel.startsWith(".")) return this.classList.contains(sel.slice(1));
    if (sel.startsWith("#")) return String(this.id) === sel.slice(1);
    return this.tagName === sel.toUpperCase();
  }
  querySelectorAll(selector) {
    const result = [];
    const visit = node => {
      for (const child of node.childNodes) {
        if (child.nodeType !== 1) continue;
        if (child.matches(selector)) result.push(child);
        visit(child);
      }
    };
    visit(this);
    return result;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

class FakeDocument {
  constructor() {
    this.documentElement = new FakeElement("html", this);
    this.head = new FakeElement("head", this);
    this.body = new FakeElement("body", this);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
    this.activeElement = null;
    this.visibilityState = "visible";
  }
  createElement(tag) { return new FakeElement(tag, this); }
  createTextNode(text) { return new FakeText(text, this); }
  getElementById(id) { return this.documentElement.querySelector("#" + id); }
  querySelector(selector) { return this.documentElement.querySelector(selector); }
  querySelectorAll(selector) { return this.documentElement.querySelectorAll(selector); }
  addEventListener() {}
  removeEventListener() {}
}

function createTimers() {
  let seq = 0;
  let now = 0;
  const due = new Map();
  return {
    setTimeout(fn, delay) {
      const id = ++seq;
      due.set(id, { at: now + Math.max(0, Number(delay) || 0), fn });
      return id;
    },
    clearTimeout(id) { due.delete(id); },
    advance(ms) {
      const target = now + Math.max(0, Number(ms) || 0);
      let guard = 0;
      while (guard++ < 100) {
        const next = [...due.entries()]
          .filter(([, item]) => item.at <= target)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        const [id, item] = next;
        due.delete(id);
        now = item.at;
        item.fn();
      }
      now = target;
    },
    pending: () => due.size
  };
}

function makeSnapshot(overrides = {}) {
  const base = {
    adjustmentCm: 0,
    lockEnabled: false,
    nativeHeightCm: 165,
    nativeHeightRatio: 0.95,
    nativeHeightAsset: "H0950",
    nativeHeightExact: true,
    forceFullHeight: false,
    baseRatio: 0.95,
    targetRatio: 0.95,
    effectiveRatio: 0.95,
    effectiveAdjustmentCm: 0,
    effectiveHeightCm: 165,
    effectiveScale: 1,
    clamped: false,
    clampedAtMax: false,
    clampedAtMin: false,
    hookActive: false,
    supported: true
  };
  return { ...base, ...overrides };
}

function loadWorkspace() {
  const document = new FakeDocument();
  const timers = createTimers();
  const registrations = [];
  const bus = { events: [], listeners: [], published: [] };
  const window = {
    console: silentConsole,
    document,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    PuppetClientControlPanel: {
      registerControl(definition) { registrations.push(definition); return () => {}; }
    },
    PuppetClientMiniShared: {
      publish(controlId, peerId, source, state) {
        const event = { controlId, peerId: String(peerId), source, state: plain(state) };
        bus.published.push(event);
        for (const listener of [...bus.listeners]) listener(event);
        return true;
      },
      subscribe(controlId, fn) {
        if (typeof fn !== "function") return () => {};
        bus.listeners.push(fn);
        return () => {
          const index = bus.listeners.indexOf(fn);
          if (index >= 0) bus.listeners.splice(index, 1);
        };
      }
    }
  };
  window.window = window;
  const context = vm.createContext({
    window, console: silentConsole, document, setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout, Date, Math, JSON, Object, Array, Number, String, Boolean,
    RegExp, Map, Set, Promise
  });
  const run = (source, filename) => vm.runInContext(source, context, { filename });
  run(requireSource(SHARED_FILE), SHARED_FILE);
  run(requireSource(UI_FILE), UI_FILE);
  run(requireSource(CONTROL_FILE), CONTROL_FILE);
  assert.equal(registrations.length, 1, "Puppet Size registers exactly one control");
  const shared = window.PuppetClientPuppetSizeShared;
  assert.ok(shared, "shared model is loaded for the workspace");
  return {
    window, context, document, timers, bus, registrations, shared,
    definition: registrations[0],
    emitBus(event) {
      const full = { controlId: "puppet-size", ...event };
      for (const listener of [...bus.listeners]) listener(full);
    }
  };
}

function makeContext(selected, options = {}) {
  const ctx = {
    selected: selected === undefined ? { id: "2", label: "Sub", bonded: true, metadata: {} } : selected,
    settings: options.settings || {},
    controlStates: options.controlStates || {},
    statusInfo: options.statusInfo || {},
    sent: [],
    responseListeners: [],
    selectionListeners: [],
    statusListeners: [],
    nextRequestId: 1,
    getSelectedParticipant() { return ctx.selected; },
    getParticipants() { return ctx.selected ? [ctx.selected] : []; },
    sendCommand(command, payload, participantId, featureId) {
      const requestId = ctx.nextRequestId;
      ctx.nextRequestId += 1;
      ctx.sent.push({
        command, payload: payload === undefined ? undefined : plain(payload),
        participantId: String(participantId), featureId: featureId || "", requestId
      });
      return requestId;
    },
    onResponse(fn) {
      ctx.responseListeners.push(fn);
      return () => {
        const index = ctx.responseListeners.indexOf(fn);
        if (index >= 0) ctx.responseListeners.splice(index, 1);
      };
    },
    onSelectionChange(fn) {
      ctx.selectionListeners.push(fn);
      return () => {
        const index = ctx.selectionListeners.indexOf(fn);
        if (index >= 0) ctx.selectionListeners.splice(index, 1);
      };
    },
    onParticipantStatus(fn) {
      ctx.statusListeners.push(fn);
      return () => {
        const index = ctx.statusListeners.indexOf(fn);
        if (index >= 0) ctx.statusListeners.splice(index, 1);
      };
    },
    getSetting(key, fallback, participantId) {
      const per = ctx.settings[String(participantId)];
      if (per && Object.prototype.hasOwnProperty.call(per, key)) return plain(per[key]);
      return fallback;
    },
    setSetting(key, value, participantId) {
      const id = String(participantId);
      if (!ctx.settings[id]) ctx.settings[id] = {};
      ctx.settings[id][key] = plain(value);
    },
    getControlState(controlId, participantId) {
      return ctx.controlStates[String(participantId)] || null;
    },
    getControlStatus(controlId, participantId) {
      return ctx.statusInfo[String(participantId)] || null;
    },
    select(participant) {
      ctx.selected = participant;
      for (const fn of [...ctx.selectionListeners]) fn(participant);
    },
    participantStatus(participant) {
      if (participant && ctx.selected && String(participant.id) === String(ctx.selected.id)) {
        ctx.selected = participant;
      }
      for (const fn of [...ctx.statusListeners]) fn(participant);
    },
    respond(message) {
      for (const fn of [...ctx.responseListeners]) fn(message);
    }
  };
  return ctx;
}

function mount(env, ctx) {
  const workspace = env.document.createElement("div");
  const cleanup = env.definition.mount(ctx, workspace);
  return { workspace, cleanup: typeof cleanup === "function" ? cleanup : () => {} };
}

function walk(node, visit) {
  if (!node || node.nodeType !== 1) return;
  visit(node);
  for (const child of node.childNodes) {
    if (child.nodeType === 1) walk(child, visit);
  }
}

const camel = name => String(name).replace(/^data-/, "").replace(/-([a-z])/g, (_, c) => c.toUpperCase());

function hasData(node, name) {
  if (!node) return false;
  if (node.getAttribute(name) !== null) return true;
  const key = camel(name);
  return Object.prototype.hasOwnProperty.call(node.dataset || {}, key);
}

function dataValue(node, name) {
  if (!node) return null;
  const attr = node.getAttribute(name);
  if (attr !== null) return attr;
  const key = camel(name);
  return node.dataset && Object.prototype.hasOwnProperty.call(node.dataset, key)
    ? String(node.dataset[key]) : null;
}

function findData(rootNode, name) {
  let found = null;
  walk(rootNode, node => {
    if (!found && hasData(node, name)) found = node;
  });
  return found;
}

function findAllData(rootNode, name) {
  const found = [];
  walk(rootNode, node => {
    if (hasData(node, name)) found.push(node);
  });
  return found;
}

function findByClass(rootNode, className) {
  let found = null;
  walk(rootNode, node => {
    if (!found && node.classList.contains(className)) found = node;
  });
  return found;
}

function sliderNode(rootNode) {
  return findData(rootNode, "data-pc-size-slider") ||
    (() => {
      let found = null;
      walk(rootNode, node => {
        if (!found && node.tagName === "INPUT" && node.type === "range" &&
            node.getAttribute("aria-label") === "Puppet Size adjustment") found = node;
      });
      return found;
    })();
}

function lockNode(rootNode) {
  return findData(rootNode, "data-pc-size-lock") ||
    (() => {
      let found = null;
      walk(rootNode, node => {
        if (!found && node.tagName === "INPUT" &&
            node.getAttribute("aria-label") === "Lock Them at That Height") found = node;
      });
      return found;
    })();
}

function valueNode(rootNode) {
  return findData(rootNode, "data-pc-size-value");
}
function nativeNode(rootNode) {
  return findData(rootNode, "data-pc-size-native");
}
function effectiveNode(rootNode) {
  return findData(rootNode, "data-pc-size-effective");
}
function limitNode(rootNode) {
  return findData(rootNode, "data-pc-size-limit");
}
function baselineNode(rootNode) {
  return findData(rootNode, "data-pc-size-baseline");
}
function targetNode(rootNode) {
  return findData(rootNode, "data-pc-size-target");
}
function statusNode(rootNode) {
  return findData(rootNode, "data-pc-size-status") || findByClass(rootNode, "ve-status");
}
function resetNode(rootNode) {
  return findData(rootNode, "data-pc-size-reset") ||
    (() => {
      let found = null;
      walk(rootNode, node => {
        if (!found && node.tagName === "BUTTON" && /Reset/i.test(node.textContent || "")) found = node;
      });
      return found;
    })();
}
function stepButton(rootNode, delta) {
  const direct = findAllData(rootNode, "data-pc-size-step").find(node => dataValue(node, "data-pc-size-step") === String(delta));
  if (direct) return direct;
  let found = null;
  const expected = delta > 0 ? "+10 cm" : "\u221210 cm";
  walk(rootNode, node => {
    if (!found && node.tagName === "BUTTON" && String(node.textContent || "").trim() === expected) found = node;
  });
  return found;
}
function isShown(node) {
  if (!node) return false;
  if (node.hidden === true) return false;
  if (node.getAttribute("aria-hidden") === "true") return false;
  if (node.style && node.style.display === "none") return false;
  return true;
}
function setChecked(input, checked) {
  input.checked = checked;
  input.dispatch("change");
}
function setSlider(rootNode, value, eventType = "input") {
  const slider = sliderNode(rootNode);
  assert.ok(slider, "slider must exist");
  slider.value = String(value);
  slider.dispatch(eventType);
  return slider;
}
function lastSent(ctx) {
  return ctx.sent[ctx.sent.length - 1] || null;
}
function sentByCommand(ctx, command) {
  return ctx.sent.filter(item => item.command === command);
}
function presencePeer(snapshot, extras = {}) {
  return {
    id: "2",
    label: "Sub",
    bonded: true,
    metadata: snapshot ? { puppetSize: plain(snapshot) } : {},
    ...extras
  };
}
function makeMiniApi(options = {}) {
  const state = options.current === undefined ? { adjustmentCm: 0, lockEnabled: false } : options.current;
  const calls = { set: [], send: [], apply: [] };
  const api = {
    calls,
    peerId: "2",
    bonded: true,
    getState() { return plain(state); },
    get(key, fallback) {
      if (key === "state") return options.saved === undefined ? plain(state) : plain(options.saved);
      return fallback;
    },
    getControlState() { return options.record === undefined ? null : plain(options.record); },
    set(key, value) { calls.set.push([key, plain(value)]); return true; },
    send(command, payload) { calls.send.push([command, plain(payload)]); return "req-" + calls.send.length; },
    apply(next) { calls.apply.push(plain(next)); }
  };
  return api;
}

test("Puppet Size registers exact catalogue metadata and a complete pinned mini definition", () => {
  const env = loadWorkspace();
  const definition = env.definition;
  assert.equal(definition.id, EXPECTED_METADATA.id);
  assert.equal(definition.title, EXPECTED_METADATA.title);
  assert.equal(definition.description, EXPECTED_METADATA.description);
  assert.deepEqual([...definition.keywords], EXPECTED_METADATA.keywords);
  assert.equal(typeof definition.mount, "function");
  const controlSource = requireSource(CONTROL_FILE);
  assert.ok(controlSource.includes("PC-PUPPET-SIZE") || controlSource.includes("Puppet Size"), "workspace identifies itself");
  assert.ok(controlSource.includes("pc-puppet-size") && controlSource.includes("ve-feature"), "workspace keeps shared visual classes");
  assert.ok(controlSource.includes("PuppetClientPuppetSizeShared"), "workspace uses the shared Puppet Size model");
  assert.ok(controlSource.includes("PuppetClientVisualEffectsUI"), "workspace reuses the shared UI helper");
  assert.ok(controlSource.includes("PuppetClientMiniShared"), "workspace integrates the mini state bus");

  const mini = definition.mini;
  assert.ok(mini && typeof mini === "object", "mini definition exists");
  assert.equal(mini.title, "Puppet Size");
  assert.equal(Number.isFinite(mini.width), true);
  assert.equal(typeof mini.read, "function");
  assert.equal(typeof mini.normalise, "function");
  assert.equal(typeof mini.apply, "function");
  assert.equal(Array.isArray(mini.controls), true);
  assert.equal(mini.controls.length, 3, "range, lock toggle and reset button");
  const range = mini.controls.find(item => item.type === "range");
  assert.ok(range, "mini range exists");
  assert.equal(range.key, "adjustmentCm");
  assert.equal(range.min, -150);
  assert.equal(range.max, 40);
  assert.equal(range.step, 10);
  assert.equal(typeof range.label, "string");
  assert.ok(range.label.length > 0);
  assert.equal(range.format(-40), "\u221240 cm");
  assert.equal(range.format(0), "0 cm");
  assert.equal(range.format(10), "+10 cm");
  const toggle = mini.controls.find(item => item.type === "toggle");
  assert.ok(toggle, "mini lock toggle exists");
  assert.equal(toggle.key, "lockEnabled");
  assert.equal(toggle.label, "Lock Them at That Height");
  const reset = mini.controls.find(item => item.type === "button");
  assert.ok(reset, "mini reset button exists");
  assert.equal(reset.label, "Reset to 0 cm");
  assert.equal(reset.variant, "ghost");
  assert.equal(typeof reset.onClick, "function");

  const api1 = makeMiniApi({ record: { payload: { adjustmentCm: -40, lockEnabled: true } } });
  assert.deepEqual(plain(mini.read(api1)), { adjustmentCm: -40, lockEnabled: true });
  const api2 = makeMiniApi({ saved: { adjustmentCm: -50, lockEnabled: true } });
  assert.deepEqual(plain(mini.read(api2)), { adjustmentCm: -50, lockEnabled: true },
    "mini read falls back to local state");
  const api3 = makeMiniApi({ record: null, saved: "bad" });
  assert.deepEqual(plain(mini.read(api3)), { adjustmentCm: 0, lockEnabled: false });
  assert.deepEqual(plain(mini.normalise({ adjustmentCm: -44, lockEnabled: true, extra: 1 })), {
    adjustmentCm: -40, lockEnabled: true
  });
  assert.equal(mini.normalise({ adjustmentCm: -40, lockEnabled: true }).lockEnabled, true);
});

test("mini apply auto-locks slider changes, allows unlocking, resets and validates input", () => {
  const env = loadWorkspace();
  const mini = env.definition.mini;

  const changeApi = makeMiniApi({ current: { adjustmentCm: -40, lockEnabled: true } });
  const changed = mini.apply(changeApi, { adjustmentCm: -80, lockEnabled: false });
  assert.deepEqual(plain(changed), { adjustmentCm: -80, lockEnabled: true },
    "moving the slider to a nonzero adjustment enables the lock");
  assert.deepEqual(plain(changeApi.calls.set), [["state", { adjustmentCm: -80, lockEnabled: true }]]);
  assert.deepEqual(plain(changeApi.calls.send), [["puppetSize.set", { adjustmentCm: -80, lockEnabled: true }]]);

  const toggleApi = makeMiniApi({ current: { adjustmentCm: -80, lockEnabled: true } });
  const unlocked = mini.apply(toggleApi, { adjustmentCm: -80, lockEnabled: false });
  assert.deepEqual(plain(unlocked), { adjustmentCm: -80, lockEnabled: false },
    "toggling the lock without moving the slider preserves its requested state");
  assert.deepEqual(plain(toggleApi.calls.send), [["puppetSize.set", { adjustmentCm: -80, lockEnabled: false }]]);

  const zeroApi = makeMiniApi({ current: { adjustmentCm: -40, lockEnabled: true } });
  const zero = mini.apply(zeroApi, { adjustmentCm: 0, lockEnabled: true });
  assert.deepEqual(plain(zero), { adjustmentCm: 0, lockEnabled: false },
    "sliding back to 0 cm turns the lock off");

  const invalidApi = makeMiniApi({ current: { adjustmentCm: 0, lockEnabled: false } });
  for (const invalid of [
    { adjustmentCm: 15, lockEnabled: true },
    { adjustmentCm: 50, lockEnabled: true },
    { adjustmentCm: -40, lockEnabled: "yes" },
    null
  ]) {
    assert.throws(() => mini.apply(invalidApi, invalid), /settings are invalid/);
  }
  assert.equal(invalidApi.calls.set.length, 0, "invalid mini input never persists or sends");
  assert.equal(invalidApi.calls.send.length, 0);

  const resetButtonApi = makeMiniApi();
  const reset = mini.controls.find(item => item.type === "button");
  reset.onClick(resetButtonApi);
  assert.deepEqual(plain(resetButtonApi.calls.apply), [{ adjustmentCm: 0, lockEnabled: false }]);

  const unchangedResetApi = makeMiniApi({ current: { adjustmentCm: 0, lockEnabled: false } });
  const unchangedReset = mini.apply(unchangedResetApi, { adjustmentCm: 0, lockEnabled: false });
  assert.deepEqual(plain(unchangedReset), { adjustmentCm: 0, lockEnabled: false });
  assert.equal(unchangedResetApi.calls.set.length, 0,
    "clicking Reset when already at defaults skips the local write");
  assert.equal(unchangedResetApi.calls.send.length, 0,
    "clicking Reset when already at defaults sends no command");

  const unchangedUnlockApi = makeMiniApi({ current: { adjustmentCm: -40, lockEnabled: false } });
  const unchangedUnlock = mini.apply(unchangedUnlockApi, { adjustmentCm: -40, lockEnabled: false });
  assert.deepEqual(plain(unchangedUnlock), { adjustmentCm: -40, lockEnabled: false });
  assert.equal(unchangedUnlockApi.calls.set.length, 0);
  assert.equal(unchangedUnlockApi.calls.send.length, 0,
    "an unchanged remembered unlocked adjustment sends no command");
});

test("workspace renders the adjustment, native height and effective height from the Puppet snapshot", () => {
  const snapshot = makeSnapshot({
    adjustmentCm: -40, lockEnabled: true, targetRatio: 0.75, effectiveRatio: 0.75,
    effectiveAdjustmentCm: -40, effectiveHeightCm: 125, effectiveScale: 0.789, hookActive: true
  });
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(snapshot), {
    settings: { 2: { state: { adjustmentCm: -40, lockEnabled: true } } }
  });
  const { workspace } = mount(env, ctx);
  const rootNode = workspace.children[0];
  assert.ok(rootNode, "workspace root is mounted");
  assert.equal(rootNode.getAttribute("data-control-id"), "puppet-size");
  assert.ok(rootNode.classList.contains("pc-feature"));
  assert.ok(rootNode.classList.contains("ve-feature"));
  assert.ok(rootNode.classList.contains("pc-puppet-size"));

  const slider = sliderNode(rootNode);
  assert.ok(slider, "slider exists");
  assert.equal(slider.tagName, "INPUT");
  assert.equal(slider.type, "range");
  assert.equal(String(slider.min), "-150");
  assert.equal(String(slider.max), "40");
  assert.equal(String(slider.step), "10");
  assert.equal(String(slider.value), "-40");
  assert.equal(slider.getAttribute("aria-label"), "Puppet Size adjustment");

  assert.equal(valueNode(rootNode).textContent, "\u221240 cm");
  assert.equal(nativeNode(rootNode).textContent, "165 cm");
  assert.match(effectiveNode(rootNode).textContent, /125 cm/);
  const lock = lockNode(rootNode);
  assert.ok(lock, "lock toggle exists");
  assert.equal(lock.getAttribute("aria-label"), "Lock Them at That Height");
  assert.equal(lock.checked, true);
  assert.equal(rootNode.textContent.includes("Lock Them at That Height"), true, "exact lock label is present");
  assert.equal(limitNode(rootNode) && isShown(limitNode(rootNode)), false, "limit notice is hidden when not clamped");
  assert.match(statusNode(rootNode).textContent, /Locked/i);
  assert.ok(targetNode(rootNode), "selected Puppet target summary exists");
  assert.ok(targetNode(rootNode).textContent.includes("Sub") || targetNode(rootNode).textContent.includes("2"));
  assert.equal(sentByCommand(ctx, "puppetSize.get").length, 0,
    "presence metadata already supplies the snapshot, so no extra get is needed");
  assert.equal(ctx.sent.length, 0, "mounting does not send a command");
  assert.equal(ctx.responseListeners.length, 1);
  assert.equal(ctx.statusListeners.length, 1);
  assert.equal(ctx.selectionListeners.length, 1);
  assert.ok(rootNode.textContent.includes("Bondage Club"), "footer explains the BC height convention");
});

test("native height stays honest for unknown, approximate and ForceFullHeight snapshots", () => {
  const cases = [
    {
      name: "clamped max at native 155",
      snapshot: makeSnapshot({
        adjustmentCm: 40, lockEnabled: true, nativeHeightCm: 155, nativeHeightRatio: 0.9,
        nativeHeightAsset: "H0900", baseRatio: 0.9, targetRatio: 1, effectiveRatio: 1,
        effectiveAdjustmentCm: 20, effectiveHeightCm: 175, effectiveScale: 1.111, clamped: true,
        clampedAtMax: true, hookActive: true
      }),
      state: { adjustmentCm: 40, lockEnabled: true },
      native: "155 cm",
      effective: /175 cm/,
      limitIncludes: ["175 cm", "20 cm", "40 cm"]
    },
    {
      name: "clamped max at native 165",
      snapshot: makeSnapshot({
        adjustmentCm: 40, lockEnabled: true, targetRatio: 1, effectiveRatio: 1,
        effectiveAdjustmentCm: 10, effectiveHeightCm: 175, effectiveScale: 1.053, clamped: true,
        clampedAtMax: true, hookActive: true
      }),
      state: { adjustmentCm: 40, lockEnabled: true },
      native: "165 cm",
      effective: /175 cm/,
      limitIncludes: ["175 cm", "10 cm", "40 cm"]
    },
    {
      name: "unknown native height falls back to scale",
      snapshot: makeSnapshot({
        adjustmentCm: -40, lockEnabled: true, nativeHeightCm: null, nativeHeightRatio: 1,
        nativeHeightAsset: null, nativeHeightExact: false, baseRatio: 1, targetRatio: 0.8,
        effectiveRatio: 0.8, effectiveAdjustmentCm: -40, effectiveHeightCm: null,
        effectiveScale: 0.8, hookActive: true
      }),
      state: { adjustmentCm: -40, lockEnabled: true },
      native: /Not recognised/,
      effective: /80% of normal visual size/,
      limitIncludes: null
    },
    {
      name: "unknown asset height is marked approximate",
      snapshot: makeSnapshot({
        adjustmentCm: 0, lockEnabled: false, nativeHeightCm: 163, nativeHeightRatio: 0.94,
        nativeHeightAsset: "CustomHeight", nativeHeightExact: false, baseRatio: 0.94,
        targetRatio: 0.94, effectiveRatio: 0.94, effectiveHeightCm: 163
      }),
      state: { adjustmentCm: 0, lockEnabled: false },
      native: /≈ 163 cm/,
      effective: /Normal height/i,
      limitIncludes: null
    },
    {
      name: "ForceFullHeight uses the forced baseline and reports the override",
      snapshot: makeSnapshot({
        adjustmentCm: -40, lockEnabled: true, nativeHeightCm: 155, nativeHeightRatio: 0.9,
        nativeHeightAsset: "H0900", forceFullHeight: true, baseRatio: 1, targetRatio: 0.8,
        effectiveRatio: 0.8, effectiveAdjustmentCm: -40, effectiveHeightCm: 135,
        effectiveScale: 0.8, hookActive: true
      }),
      state: { adjustmentCm: -40, lockEnabled: true },
      native: "155 cm",
      effective: /135 cm/,
      baselineExpected: true,
      limitIncludes: null
    }
  ];
  for (const item of cases) {
    const env = loadWorkspace();
    const ctx = makeContext(presencePeer(item.snapshot), {
      settings: { 2: { state: item.state } }
    });
    const { workspace, cleanup } = mount(env, ctx);
    const rootNode = workspace.children[0];
    if (item.native instanceof RegExp) {
      assert.match(nativeNode(rootNode).textContent, item.native, item.name + " native display");
    } else {
      assert.equal(nativeNode(rootNode).textContent, item.native, item.name + " native display");
    }
    if (item.effective instanceof RegExp) {
      assert.match(effectiveNode(rootNode).textContent, item.effective, item.name + " effective display");
    } else {
      assert.equal(effectiveNode(rootNode).textContent, item.effective, item.name + " effective display");
    }
    const limit = limitNode(rootNode);
    if (item.limitIncludes) {
      assert.ok(limit && isShown(limit), item.name + " shows the clamp notice");
      for (const expectedText of item.limitIncludes) {
        assert.ok(limit.textContent.includes(expectedText), item.name + " clamp notice mentions " + expectedText);
      }
    } else if (limit) {
      assert.equal(isShown(limit), false, item.name + " hides the clamp notice");
    }
    const baseline = baselineNode(rootNode);
    if (item.baselineExpected) {
      assert.ok(baseline && isShown(baseline), item.name + " shows the full-height note");
      assert.match(baseline.textContent, /full height/i);
    } else if (baseline) {
      assert.equal(isShown(baseline), false, item.name + " hides the full-height note");
    }
    cleanup();
  }
});

test("workspace waits for unknown native data, requests one snapshot and disables offline controls", () => {
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(null), { settings: { 2: { state: { adjustmentCm: -40, lockEnabled: true } } } });
  const { workspace } = mount(env, ctx);
  const rootNode = workspace.children[0];
  assert.match(nativeNode(rootNode).textContent, /Waiting for Puppet/i);
  assert.match(effectiveNode(rootNode).textContent, /Waiting for Puppet/i);
  const gets = sentByCommand(ctx, "puppetSize.get");
  assert.equal(gets.length, 1, "one read-only snapshot request is sent when bonded and unknown");
  assert.equal(gets[0].payload && Object.keys(gets[0].payload).length, 0);
  assert.equal(gets[0].participantId, "2");

  ctx.participantStatus(presencePeer(null));
  assert.equal(sentByCommand(ctx, "puppetSize.get").length, 1,
    "repeated presence updates without a snapshot do not loop get requests");

  const snapshot = makeSnapshot({
    adjustmentCm: -40, lockEnabled: true, targetRatio: 0.75, effectiveRatio: 0.75,
    effectiveAdjustmentCm: -40, effectiveHeightCm: 125, effectiveScale: 0.789, hookActive: true
  });
  ctx.respond({
    from: "2", to: "1", command: "puppetSize.get", requestId: gets[0].requestId,
    status: "ok", result: snapshot
  });
  assert.equal(nativeNode(rootNode).textContent, "165 cm", "get response supplies the native height");
  assert.match(effectiveNode(rootNode).textContent, /125 cm/);

  const offlineEnv = loadWorkspace();
  const offlineCtx = makeContext({ id: "2", label: "Sub", bonded: false, metadata: {} });
  const offline = mount(offlineEnv, offlineCtx);
  const offlineRoot = offline.workspace.children[0];
  assert.equal(sliderNode(offlineRoot).disabled, true, "slider is disabled without a verified tether");
  assert.equal(lockNode(offlineRoot).disabled, true, "lock toggle is disabled without a verified tether");
  assert.equal(resetNode(offlineRoot).disabled, true, "reset is disabled without a verified tether");
  assert.equal(stepButton(offlineRoot, 10).disabled, true);
  assert.equal(stepButton(offlineRoot, -10).disabled, true);
  assert.equal(offlineCtx.sent.length, 0, "offline selection sends no get or set");
  assert.match(statusNode(offlineRoot).textContent, /tether is not verified/i);
  offline.cleanup();
});

test("slider changes are optimistic, debounced, coalesced and flush immediately on change", () => {
  const snapshot = makeSnapshot();
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(snapshot));
  const { workspace, cleanup } = mount(env, ctx);
  const rootNode = workspace.children[0];
  const slider = sliderNode(rootNode);
  assert.equal(ctx.sent.length, 0);

  slider.value = "-100";
  slider.dispatch("input");
  assert.equal(valueNode(rootNode).textContent, "\u2212100 cm", "value display updates immediately");
  assert.equal(String(slider.value), "-100");
  assert.equal(lockNode(rootNode).checked, true, "moving off 0 cm auto-enables the lock");
  assert.deepEqual(plain(ctx.settings[2].state), { adjustmentCm: -100, lockEnabled: true },
    "optimistic requested state is saved locally");
  assert.ok(env.bus.published.some(event =>
    event.controlId === "puppet-size" && event.peerId === "2" && event.source === "workspace" &&
    event.state.adjustmentCm === -100 && event.state.lockEnabled === true),
    "optimistic state is published to the mini bus");
  assert.equal(ctx.sent.length, 0, "slider input waits for the debounce window");
  assert.equal(env.timers.pending(), 1, "one debounce timer is active");

  env.timers.advance(50);
  slider.value = "-30";
  slider.dispatch("input");
  assert.equal(valueNode(rootNode).textContent, "\u221230 cm");
  assert.equal(env.timers.pending(), 1, "new input replaces the pending debounce timer");
  assert.match(effectiveNode(rootNode).textContent, /135 cm/,
    "effective height updates optimistically from the snapshot base");
  env.timers.advance(119);
  assert.equal(ctx.sent.length, 0, "debounce has not elapsed yet");
  env.timers.advance(1);
  assert.equal(env.timers.pending(), 0, "debounce timer clears after firing");
  const sets = sentByCommand(ctx, "puppetSize.set");
  assert.equal(sets.length, 1, "rapid slider changes coalesce to one command");
  assert.deepEqual(sets[0].payload, { adjustmentCm: -30, lockEnabled: true });
  assert.equal(sets[0].participantId, "2");

  // A change event with the already-sent value must not send a duplicate.
  slider.value = "-30";
  slider.dispatch("change");
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 1,
    "unchanged state does not send another command");

  // A real change event flushes immediately and cancels the pending debounce.
  slider.value = "-20";
  slider.dispatch("input");
  assert.equal(env.timers.pending(), 1);
  slider.value = "-20";
  slider.dispatch("change");
  assert.equal(env.timers.pending(), 0, "change cancels the pending timer");
  const afterChange = sentByCommand(ctx, "puppetSize.set");
  assert.equal(afterChange.length, 2, "change flushes immediately");
  assert.deepEqual(afterChange[1].payload, { adjustmentCm: -20, lockEnabled: true });

  // Exact boundaries are accepted and reflected.
  setSlider(rootNode, -150, "input");
  assert.equal(valueNode(rootNode).textContent, "\u2212150 cm");
  env.timers.advance(120);
  assert.deepEqual(lastSent(ctx).payload, { adjustmentCm: -150, lockEnabled: true });
  setSlider(rootNode, 40, "input");
  assert.equal(valueNode(rootNode).textContent, "+40 cm");
  env.timers.advance(120);
  assert.deepEqual(lastSent(ctx).payload, { adjustmentCm: 40, lockEnabled: true });
  cleanup();
});

test("step buttons, bounds and Reset cover precision and return to normal height", () => {
  const snapshot = makeSnapshot();
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(snapshot), {
    settings: { 2: { state: { adjustmentCm: -40, lockEnabled: true } } }
  });
  const { workspace, cleanup } = mount(env, ctx);
  const rootNode = workspace.children[0];

  const plus = stepButton(rootNode, 10);
  const minus = stepButton(rootNode, -10);
  assert.ok(plus && minus, "both step buttons exist");

  plus.click();
  assert.equal(valueNode(rootNode).textContent, "\u221230 cm");
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 1, "step applies immediately");
  assert.deepEqual(lastSent(ctx).payload, { adjustmentCm: -30, lockEnabled: true });

  minus.click();
  minus.click();
  assert.equal(valueNode(rootNode).textContent, "\u221250 cm");
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 3);
  assert.deepEqual(lastSent(ctx).payload, { adjustmentCm: -50, lockEnabled: true });

  const reset = resetNode(rootNode);
  assert.ok(reset, "reset button exists");
  reset.click();
  assert.equal(valueNode(rootNode).textContent, "0 cm");
  assert.equal(String(sliderNode(rootNode).value), "0");
  assert.equal(lockNode(rootNode).checked, false, "reset turns the lock off");
  assert.match(effectiveNode(rootNode).textContent, /Normal height/i);
  assert.deepEqual(plain(ctx.settings[2].state), { adjustmentCm: 0, lockEnabled: false });
  assert.deepEqual(lastSent(ctx).payload, { adjustmentCm: 0, lockEnabled: false });
  const countAfterReset = sentByCommand(ctx, "puppetSize.set").length;
  assert.equal(reset.disabled, true, "Reset is disabled once already at defaults");
  reset.click();
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, countAfterReset);

  plus.click();
  assert.equal(valueNode(rootNode).textContent, "+10 cm");
  assert.equal(lockNode(rootNode).checked, true, "stepping to a nonzero size enables the lock");
  assert.deepEqual(lastSent(ctx).payload, { adjustmentCm: 10, lockEnabled: true });
  cleanup();

  const minEnv = loadWorkspace();
  const minCtx = makeContext(presencePeer(snapshot), {
    settings: { 2: { state: { adjustmentCm: -150, lockEnabled: true } } }
  });
  const minMount = mount(minEnv, minCtx);
  const minRoot = minMount.workspace.children[0];
  assert.equal(stepButton(minRoot, -10).disabled, true, "cannot step below -150 cm");
  assert.equal(stepButton(minRoot, 10).disabled, false);
  setSlider(minRoot, 40, "change");
  assert.equal(stepButton(minRoot, 10).disabled, true, "cannot step above +40 cm");
  assert.equal(stepButton(minRoot, -10).disabled, false);
  minMount.cleanup();
});

test("Lock Them at That Height toggles enforcement, preserves remembered adjustment and never blocks native height", () => {
  const snapshot = makeSnapshot();
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(snapshot), {
    settings: { 2: { state: { adjustmentCm: -40, lockEnabled: false } } }
  });
  const { workspace, cleanup } = mount(env, ctx);
  const rootNode = workspace.children[0];
  const lock = lockNode(rootNode);
  assert.equal(valueNode(rootNode).textContent, "\u221240 cm", "unlocked requested adjustment is still shown");
  assert.equal(lock.checked, false);
  assert.match(effectiveNode(rootNode).textContent, /Normal height/i,
    "unlocked means the Puppet's normal height is displayed");
  assert.match(statusNode(rootNode).textContent, /Unlocked/i);
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 0, "loading an unlocked saved target does not send");

  setChecked(lock, true);
  assert.match(effectiveNode(rootNode).textContent, /125 cm/);
  assert.deepEqual(lastSent(ctx).payload, { adjustmentCm: -40, lockEnabled: true });
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 1);
  assert.match(statusNode(rootNode).textContent, /Locked/i);

  setChecked(lock, false);
  assert.match(effectiveNode(rootNode).textContent, /Normal height/i);
  assert.equal(valueNode(rootNode).textContent, "\u221240 cm", "adjustment stays remembered while unlocked");
  assert.deepEqual(lastSent(ctx).payload, { adjustmentCm: -40, lockEnabled: false });
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 2);
  assert.match(statusNode(rootNode).textContent, /Unlocked/i);

  // Locking at 0 cm is allowed but shows normal height and does not clamp.
  setSlider(rootNode, 0, "change");
  assert.equal(lock.checked, false);
  setChecked(lock, true);
  assert.deepEqual(lastSent(ctx).payload, { adjustmentCm: 0, lockEnabled: true });
  assert.match(effectiveNode(rootNode).textContent, /Normal height/i);
  cleanup();
});

test("responses ignore stale or superseded replies, apply confirmations and surface errors", () => {
  const baseSnapshot = makeSnapshot();
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(baseSnapshot));
  const { workspace, cleanup } = mount(env, ctx);
  const rootNode = workspace.children[0];

  setSlider(rootNode, -40, "change");
  const first = sentByCommand(ctx, "puppetSize.set")[0];
  assert.ok(first);
  assert.deepEqual(first.payload, { adjustmentCm: -40, lockEnabled: true });

  // Presence must not overwrite a newer pending optimistic selection.
  const stalePresence = makeSnapshot({
    adjustmentCm: -80, lockEnabled: true, targetRatio: 0.55, effectiveRatio: 0.55,
    effectiveAdjustmentCm: -80, effectiveHeightCm: 85, effectiveScale: 0.579, hookActive: true
  });
  ctx.participantStatus(presencePeer(stalePresence));
  assert.equal(valueNode(rootNode).textContent, "\u221240 cm", "pending optimistic intent is preserved");
  assert.equal(String(sliderNode(rootNode).value), "-40");

  // Superseded requestId is ignored.
  ctx.respond({
    from: "2", command: "puppetSize.set", requestId: "wrong-id",
    status: "ok", controlRevision: 1, result: stalePresence
  });
  assert.equal(valueNode(rootNode).textContent, "\u221240 cm");
  assert.notEqual(lastSent(ctx), null);

  const confirmedSnapshot = makeSnapshot({
    adjustmentCm: -40, lockEnabled: true, targetRatio: 0.75, effectiveRatio: 0.75,
    effectiveAdjustmentCm: -40, effectiveHeightCm: 125, effectiveScale: 0.789, hookActive: true
  });
  ctx.respond({
    from: "2", command: "puppetSize.set", requestId: first.requestId,
    status: "ok", controlRevision: 1, result: confirmedSnapshot
  });
  assert.match(effectiveNode(rootNode).textContent, /125 cm/);
  assert.doesNotMatch(statusNode(rootNode).textContent, /Applying|pending/i);

  // No pending request: a fresh presence snapshot is adopted for consistency.
  ctx.participantStatus(presencePeer(makeSnapshot({
    adjustmentCm: -20, lockEnabled: false, targetRatio: 0.95, effectiveRatio: 0.95,
    effectiveAdjustmentCm: 0, effectiveHeightCm: 165, effectiveScale: 1, hookActive: false
  })));
  assert.equal(valueNode(rootNode).textContent, "\u221220 cm");
  assert.equal(String(sliderNode(rootNode).value), "-20");
  assert.equal(lockNode(rootNode).checked, false);
  assert.match(effectiveNode(rootNode).textContent, /Normal height/i);

  // Error response reports failure and clears the pending state.
  setSlider(rootNode, -100, "change");
  const failed = lastSent(ctx);
  ctx.respond({
    from: "2", command: "puppetSize.set", requestId: failed.requestId,
    status: "error", error: { message: "locked by BC" }
  });
  assert.match(statusNode(rootNode).textContent, /Could not apply Puppet Size/i);
  assert.ok(statusNode(rootNode).textContent.includes("locked by BC"));
  assert.equal(valueNode(rootNode).textContent, "\u221220 cm",
    "failed command reverts the displayed adjustment to the last confirmed value");
  assert.equal(String(sliderNode(rootNode).value), "-20");
  assert.equal(lockNode(rootNode).checked, false, "failed unlock/apply does not leave the lock indicator wrong");
  assert.match(effectiveNode(rootNode).textContent, /Normal height/i);
  assert.deepEqual(plain(ctx.settings[2].state), { adjustmentCm: -20, lockEnabled: false },
    "failed target is replaced by the confirmed state locally");
  cleanup();

  // Older control revisions cannot overwrite a newer known record.
  const revEnv = loadWorkspace();
  const revCtx = makeContext(presencePeer(baseSnapshot), {
    controlStates: {
      2: {
        controlId: "puppet-size", status: "confirmed", revision: 10,
        payload: { adjustmentCm: -60, lockEnabled: true }
      }
    }
  });
  const revMount = mount(revEnv, revCtx);
  const revRoot = revMount.workspace.children[0];
  assert.equal(valueNode(revRoot).textContent, "\u221260 cm");
  setChecked(lockNode(revRoot), false);
  const unlockReq = lastSent(revCtx);
  assert.deepEqual(unlockReq.payload, { adjustmentCm: -60, lockEnabled: false });
  revCtx.respond({
    from: "2", command: "puppetSize.set", requestId: unlockReq.requestId,
    status: "ok", controlRevision: 4,
    result: makeSnapshot({ adjustmentCm: 0, lockEnabled: false })
  });
  assert.equal(valueNode(revRoot).textContent, "\u221260 cm", "stale revision response is ignored");
  assert.equal(lockNode(revRoot).checked, false);
  assert.match(statusNode(revRoot).textContent, /Applying|pending/i);
  revCtx.respond({
    from: "2", command: "puppetSize.set", requestId: unlockReq.requestId,
    status: "queued"
  });
  assert.match(statusNode(revRoot).textContent, /waiting for Puppet|pending|saved locally/i);
  revMount.cleanup();
});

test("failed set or unlock rolls back and failed records never reopen as applied", () => {
  const lockedSnapshot = makeSnapshot({
    adjustmentCm: -40, lockEnabled: true, targetRatio: 0.75, effectiveRatio: 0.75,
    effectiveAdjustmentCm: -40, effectiveHeightCm: 125, effectiveScale: 0.789, hookActive: true
  });
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(lockedSnapshot), {
    settings: { 2: { state: { adjustmentCm: -40, lockEnabled: true } } }
  });
  const mounted = mount(env, ctx);
  const rootNode = mounted.workspace.children[0];
  assert.equal(valueNode(rootNode).textContent, "\u221240 cm");
  assert.equal(lockNode(rootNode).checked, true);
  setChecked(lockNode(rootNode), false);
  const unlock = lastSent(ctx);
  assert.deepEqual(unlock.payload, { adjustmentCm: -40, lockEnabled: false });
  ctx.respond({
    from: "2", command: "puppetSize.set", requestId: unlock.requestId,
    status: "error", error: { message: "refresh failed" }
  });
  assert.equal(valueNode(rootNode).textContent, "\u221240 cm");
  assert.equal(lockNode(rootNode).checked, true, "failed unlock restores the confirmed lock state");
  assert.match(effectiveNode(rootNode).textContent, /125 cm/, "effective size returns to the confirmed target");
  assert.deepEqual(plain(ctx.settings[2].state), { adjustmentCm: -40, lockEnabled: true },
    "confirmed locked state is saved again after the failure");
  assert.match(statusNode(rootNode).textContent, /refresh failed/i);
  mounted.cleanup();

  // Reopening with a failed requested record must not show the failed payload as applied.
  const reopenEnv = loadWorkspace();
  const reopenCtx = makeContext(presencePeer(lockedSnapshot), {
    settings: { 2: { state: { adjustmentCm: -40, lockEnabled: true } } },
    controlStates: {
      2: {
        controlId: "puppet-size", status: "failed", revision: 7,
        payload: { adjustmentCm: -80, lockEnabled: true }, lastError: "refresh failed"
      }
    }
  });
  const reopened = mount(reopenEnv, reopenCtx);
  const reopenRoot = reopened.workspace.children[0];
  assert.equal(valueNode(reopenRoot).textContent, "\u221240 cm",
    "failed record payload is ignored in favour of confirmed state");
  assert.equal(lockNode(reopenRoot).checked, true);
  assert.match(effectiveNode(reopenRoot).textContent, /125 cm/);
  reopened.cleanup();
});

test("unsupported Puppet snapshot reports unavailability and disables controls", () => {
  const unsupported = makeSnapshot({
    supported: false, nativeHeightCm: null, nativeHeightRatio: 1, baseRatio: 1,
    targetRatio: 1, effectiveRatio: 1, effectiveHeightCm: null, effectiveScale: 1
  });
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(unsupported));
  const mounted = mount(env, ctx);
  const rootNode = mounted.workspace.children[0];
  assert.equal(nativeNode(rootNode).textContent, "Unavailable");
  assert.equal(effectiveNode(rootNode).textContent, "Not applied");
  assert.equal(sliderNode(rootNode).disabled, true, "size slider is disabled when BC controls are unavailable");
  assert.equal(lockNode(rootNode).disabled, true);
  assert.equal(resetNode(rootNode).disabled, true);
  assert.match(statusNode(rootNode).textContent, /unavailable/i);
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 0);
  mounted.cleanup();

  // A get response with an explicit unsupported/error status reports the failure and clears the request.
  const getEnv = loadWorkspace();
  const getCtx = makeContext(presencePeer(null));
  const getMounted = mount(getEnv, getCtx);
  const getRoot = getMounted.workspace.children[0];
  const gets = sentByCommand(getCtx, "puppetSize.get");
  assert.equal(gets.length, 1);
  getCtx.respond({
    from: "2", to: "1", command: "puppetSize.get", requestId: gets[0].requestId,
    status: "unsupported", error: { message: "Height controls unavailable" }
  });
  assert.match(statusNode(getRoot).textContent, /Height controls unavailable/i);
  getMounted.cleanup();
});

test("mini workspace state bus events update the open workspace and lifecycle cleanup removes everything", () => {
  const snapshot = makeSnapshot();
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(snapshot), {
    settings: { 2: { state: { adjustmentCm: -40, lockEnabled: true } } }
  });
  const { workspace, cleanup } = mount(env, ctx);
  const rootNode = workspace.children[0];

  env.emitBus({ peerId: "2", source: "mini", state: { adjustmentCm: -70, lockEnabled: true } });
  assert.equal(valueNode(rootNode).textContent, "\u221270 cm", "mini changes sync into the workspace");
  assert.equal(String(sliderNode(rootNode).value), "-70");
  assert.deepEqual(plain(ctx.settings[2].state), { adjustmentCm: -70, lockEnabled: true },
    "mini changes persist locally");

  // Other peers' mini events are ignored.
  env.emitBus({ peerId: "3", source: "mini", state: { adjustmentCm: 10, lockEnabled: true } });
  assert.equal(valueNode(rootNode).textContent, "\u221270 cm");

  // Pending debounce timer and listeners are cleaned up on unmount.
  const slider = sliderNode(rootNode);
  slider.value = "-10";
  slider.dispatch("input");
  assert.equal(env.timers.pending(), 1);
  cleanup();
  assert.equal(env.timers.pending(), 0, "cleanup clears the debounce timer");
  assert.equal(ctx.responseListeners.length, 0, "response listener removed");
  assert.equal(ctx.selectionListeners.length, 0, "selection listener removed");
  assert.equal(ctx.statusListeners.length, 0, "participant listener removed");
  assert.equal(env.bus.listeners.length, 0, "mini bus listener removed");
  assert.equal(workspace.children.includes(rootNode), false, "workspace DOM is removed");
  assert.equal(rootNode.parentNode, null);
  const sentAfterCleanup = ctx.sent.length;
  slider.value = "-20";
  slider.dispatch("input");
  slider.dispatch("change");
  env.timers.advance(200);
  assert.equal(ctx.sent.length, sentAfterCleanup, "slider events after cleanup send nothing");
  assert.doesNotThrow(() => cleanup(), "cleanup is idempotent");

  // Re-selecting a new Puppet resets pending state and loads that Puppet's target.
  const secondEnv = loadWorkspace();
  const secondCtx = makeContext(presencePeer(snapshot), {
    settings: { 2: { state: { adjustmentCm: -40, lockEnabled: true } } }
  });
  const second = mount(secondEnv, secondCtx);
  const secondRoot = second.workspace.children[0];
  setSlider(secondRoot, -80, "input");
  secondEnv.timers.advance(50);
  secondCtx.select({ id: "3", label: "Other", bonded: true, metadata: { puppetSize: makeSnapshot() } });
  assert.equal(secondEnv.timers.pending(), 0, "selection change clears pending debounce");
  assert.equal(valueNode(secondRoot).textContent, "0 cm");
  assert.equal(secondCtx.sent.length, 0, "cancelled debounce for the previous Puppet sends nothing");
  second.cleanup();
});

test("workspace and CSS preserve the Puppet Client design tokens without green/orange/red status colours", () => {
  const source = requireSource(CONTROL_FILE);
  assert.ok(source.includes("var(--pc-"), "uses shared Puppet Client design tokens");
  assert.ok(source.includes("--pc-accent"), "keeps the raspberry/pink accent token");
  assert.ok(source.includes("prefers-reduced-motion"), "respects reduced motion");
  assert.ok(source.includes("forced-colors"), "supports forced colours");
  assert.ok(/@media\s*\(max-width:\s*(?:600|480|560|520)px\)/.test(source), "includes responsive breakpoints");
  assert.equal(/#(?:00ff00|00ff|008000|ffa500|ff8c00|ff0000|ff4500|ffc0cb)\b/i.test(source), false,
    "does not introduce generic green/orange/red palette colours");
  assert.equal(/\b(?:setInterval|requestAnimationFrame|MutationObserver)\b/.test(source), false,
    "no polling, animation loop or DOM observer in the workspace");
  assert.equal(/\b(?:eval|new Function)\s*\(/.test(source), false);
  assert.equal(source.includes("innerHTML"), false);
});
