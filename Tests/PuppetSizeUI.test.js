"use strict";

// Focused coverage for the Puppet Size Controls workspace and pinned mini:
// registration metadata, native/effective display, slider range/step and
// debounce, independent lock semantics, full -150..+80 cm range, reset, unknown
// native states, presence/responses/stale rejection, mini definition and
// lifecycle cleanup.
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
  description: "Adjust the Puppet's size through synchronized appearance height, independently of their normal height.",
  keywords: ["size", "height", "tall", "short", "shrink", "grow", "scale", "appearance", "synchronized", "lock", "height lock"]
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
  setPointerCapture(pointerId) {
    this._capturedPointers = this._capturedPointers || new Set();
    this._capturedPointers.add(String(pointerId));
    return true;
  }
  releasePointerCapture(pointerId) {
    if (this._capturedPointers) this._capturedPointers.delete(String(pointerId));
    return true;
  }
  hasPointerCapture(pointerId) {
    return !!(this._capturedPointers && this._capturedPointers.has(String(pointerId)));
  }
  getBoundingClientRect() {
    return this._rect || { left: 0, top: 0, right: 200, bottom: 20, width: 200, height: 20 };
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
    this._listeners = {};
    this.defaultView = null;
  }
  createElement(tag) { return new FakeElement(tag, this); }
  createTextNode(text) { return new FakeText(text, this); }
  getElementById(id) { return this.documentElement.querySelector("#" + id); }
  querySelector(selector) { return this.documentElement.querySelector(selector); }
  querySelectorAll(selector) { return this.documentElement.querySelectorAll(selector); }
  addEventListener(type, handler) {
    if (typeof handler !== "function" && !(handler && typeof handler.handleEvent === "function")) return;
    (this._listeners[type] || (this._listeners[type] = [])).push(handler);
  }
  removeEventListener(type, handler) {
    if (!this._listeners[type]) return;
    this._listeners[type] = this._listeners[type].filter(item => item !== handler);
  }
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
    assetName: "PuppetClient_Height_0",
    hookActive: false,
    supported: true,
    assetsAvailable: true,
    assetsReason: null,
    assetsMode: "puppet-client-assets",
    localItem: null,
    pending: false,
    applied: false,
    appliedRatio: 0.95,
    appliedAdjustmentCm: 0,
    appliedHeightCm: 165,
    synchronised: false,
    applicationStatus: "idle",
    lastApplicationError: null
  };
  const merged = { ...base, ...overrides };
  // A locked fixture describes a settled applied lock unless the test
  // explicitly overrides applied/pending fields.
  if (merged.lockEnabled === true && overrides.applied === undefined) {
    merged.applied = true;
    merged.appliedRatio = merged.effectiveRatio;
    merged.appliedAdjustmentCm = merged.effectiveAdjustmentCm;
    merged.appliedHeightCm = merged.effectiveHeightCm;
    merged.synchronised = true;
    merged.applicationStatus = "applied";
    if (overrides.localItem === undefined) merged.localItem = merged.assetName;
  }
  return merged;
}

function loadWorkspace() {
  const document = new FakeDocument();
  const timers = createTimers();
  const registrations = [];
  const bus = { events: [], listeners: [], published: [] };
  const windowListeners = {};
  const window = {
    console: silentConsole,
    document,
    _listeners: windowListeners,
    addEventListener(type, handler) {
      if (typeof handler !== "function" && !(handler && typeof handler.handleEvent === "function")) return;
      (windowListeners[type] || (windowListeners[type] = [])).push(handler);
    },
    removeEventListener(type, handler) {
      if (!windowListeners[type]) return;
      windowListeners[type] = windowListeners[type].filter(item => item !== handler);
    },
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
  document.defaultView = window;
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
function effectiveStateNode(rootNode) {
  return findData(rootNode, "data-pc-size-effective-state");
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
function statusText(rootNode) {
  const node = statusNode(rootNode);
  return node ? node.textContent : renderedText(rootNode);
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

// Visible text without <style>/<script> payloads, so layout assertions inspect
// what the user reads rather than CSS selectors.
function renderedText(rootNode) {
  const parts = [];
  const visit = node => {
    if (!node) return;
    if (node.nodeType === 3) {
      parts.push(node.nodeValue || "");
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = String(node.tagName || "").toUpperCase();
    if (tag === "STYLE" || tag === "SCRIPT") return;
    for (const child of node.childNodes) visit(child);
  };
  visit(rootNode);
  return parts.join(" ").replace(/\s+/g, " ").trim();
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

function listenerList(target, type) {
  if (!target) return [];
  if (target._listeners) return target._listeners[type] || [];
  if (target.listeners) return target.listeners[type] || [];
  return [];
}

function listenerCount(target) {
  if (!target) return 0;
  const store = target._listeners || target.listeners || {};
  return Object.values(store).reduce((sum, list) => sum + list.length, 0);
}

function invokeListeners(target, type, event) {
  for (const handler of [...listenerList(target, type)]) {
    event.currentTarget = target;
    if (typeof handler === "function") handler.call(target, event);
    else if (handler && typeof handler.handleEvent === "function") handler.handleEvent(event);
  }
}

// Dispatches a DOM event through the target and then through ancestor-like
// document/window listeners. The fake workspace is detached, but pointer
// handlers in the real Controls panel can listen on document or window.
function dispatchEvent(env, target, type, values = {}, bubbles = true) {
  let propagationStopped = false;
  let immediateStopped = false;
  const event = {
    type,
    target,
    currentTarget: target,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { propagationStopped = true; },
    stopImmediatePropagation() { propagationStopped = true; immediateStopped = true; },
    ...values
  };
  const dispatchTo = node => {
    if (immediateStopped) return;
    const list = [...listenerList(node, type)];
    for (const handler of list) {
      if (immediateStopped) break;
      event.currentTarget = node;
      if (typeof handler === "function") handler.call(node, event);
      else if (handler && typeof handler.handleEvent === "function") handler.handleEvent(event);
    }
  };
  dispatchTo(target);
  if (!bubbles || propagationStopped) return event;
  let parent = target && target.parentNode;
  while (parent && !propagationStopped) {
    dispatchTo(parent);
    parent = parent.parentNode;
  }
  if (!propagationStopped) dispatchTo(env.document);
  if (!propagationStopped) dispatchTo(env.window);
  return event;
}

function pointerDown(env, slider, pointerId = 1) {
  const rect = slider.getBoundingClientRect();
  return dispatchEvent(env, slider, "pointerdown", {
    pointerId, pointerType: "mouse", isPrimary: true, button: 0, buttons: 1,
    clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2,
    pageX: rect.left + rect.width / 2, pageY: rect.top + rect.height / 2
  });
}

function pointerRelease(env, slider, type = "pointerup", pointerId = 1) {
  const rect = slider.getBoundingClientRect();
  const outside = type === "pointerup";
  return dispatchEvent(env, slider, type, {
    pointerId, pointerType: "mouse", isPrimary: true, button: 0, buttons: 0,
    clientX: outside ? rect.right + 600 : rect.left + rect.width / 2,
    clientY: outside ? rect.top - 600 : rect.top + rect.height / 2,
    pageX: outside ? rect.right + 600 : rect.left + rect.width / 2,
    pageY: outside ? rect.top - 600 : rect.top + rect.height / 2
  }, type !== "lostpointercapture");
}

function dragInput(slider, value) {
  slider.value = String(value);
  slider.dispatch("input");
}

function sliderXFor(slider, value, min = -150, max = 80) {
  const rect = slider.getBoundingClientRect();
  const ratio = (Number(value) - min) / (max - min);
  return rect.left + ratio * rect.width;
}

function dragPointer(env, slider, pointerId, value) {
  const x = sliderXFor(slider, value);
  const rect = slider.getBoundingClientRect();
  return dispatchEvent(env, slider, "pointermove", {
    pointerId, pointerType: "mouse", isPrimary: true, button: -1, buttons: 1,
    clientX: x, clientY: rect.top + rect.height / 2, pageX: x, pageY: rect.top + rect.height / 2
  });
}

function selectedValueText(rootNode) {
  const direct = valueNode(rootNode);
  if (direct) return direct.textContent;
  const slider = sliderNode(rootNode);
  if (!slider) return "";
  const label = slider.getAttribute("aria-valuetext");
  if (label) return label;
  return slider.value;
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
  assert.equal(range.max, 80);
  assert.equal(range.step, 10);
  assert.equal(typeof range.label, "string");
  assert.ok(range.label.length > 0);
  assert.equal(range.format(-150), "\u2212150 cm");
  assert.equal(range.format(-40), "\u221240 cm");
  assert.equal(range.format(0), "0 cm");
  assert.equal(range.format(10), "+10 cm");
  assert.equal(range.format(80), "+80 cm");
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
  assert.deepEqual(plain(mini.normalise({ adjustmentCm: 84, lockEnabled: true })), {
    adjustmentCm: 80, lockEnabled: true
  });
  assert.deepEqual(plain(mini.normalise({ adjustmentCm: -155, lockEnabled: false })), {
    adjustmentCm: -150, lockEnabled: false
  });
  assert.equal(mini.normalise({ adjustmentCm: -40, lockEnabled: true }).lockEnabled, true);
});

test("mini apply keeps lock independent from the slider, resets explicitly and validates input", () => {
  const env = loadWorkspace();
  const mini = env.definition.mini;

  const changeApi = makeMiniApi({ current: { adjustmentCm: -40, lockEnabled: false } });
  const changed = mini.apply(changeApi, { adjustmentCm: -80, lockEnabled: false });
  assert.deepEqual(plain(changed), { adjustmentCm: -80, lockEnabled: false },
    "moving the slider while unlocked leaves the lock off");
  assert.deepEqual(plain(changeApi.calls.set), [["state", { adjustmentCm: -80, lockEnabled: false }]]);
  assert.deepEqual(plain(changeApi.calls.send), [["puppetSize.set", { adjustmentCm: -80, lockEnabled: false }]]);

  const lockedApi = makeMiniApi({ current: { adjustmentCm: -40, lockEnabled: true } });
  const lockedChange = mini.apply(lockedApi, { adjustmentCm: -80, lockEnabled: true });
  assert.deepEqual(plain(lockedChange), { adjustmentCm: -80, lockEnabled: true },
    "moving the slider while locked leaves the lock on");
  assert.deepEqual(plain(lockedApi.calls.send), [["puppetSize.set", { adjustmentCm: -80, lockEnabled: true }]]);

  const zeroLockedApi = makeMiniApi({ current: { adjustmentCm: -40, lockEnabled: true } });
  const zeroLocked = mini.apply(zeroLockedApi, { adjustmentCm: 0, lockEnabled: true });
  assert.deepEqual(plain(zeroLocked), { adjustmentCm: 0, lockEnabled: true },
    "sliding to 0 cm while locked does not turn the lock off");

  const zeroUnlockedApi = makeMiniApi({ current: { adjustmentCm: 40, lockEnabled: false } });
  const zeroUnlocked = mini.apply(zeroUnlockedApi, { adjustmentCm: 0, lockEnabled: false });
  assert.deepEqual(plain(zeroUnlocked), { adjustmentCm: 0, lockEnabled: false },
    "sliding to 0 cm while unlocked does not turn the lock on");

  const toggleOnApi = makeMiniApi({ current: { adjustmentCm: -80, lockEnabled: false } });
  const toggledOn = mini.apply(toggleOnApi, { adjustmentCm: -80, lockEnabled: true });
  assert.deepEqual(plain(toggledOn), { adjustmentCm: -80, lockEnabled: true },
    "toggling the lock without moving the slider enables enforcement");
  assert.deepEqual(plain(toggleOnApi.calls.send), [["puppetSize.set", { adjustmentCm: -80, lockEnabled: true }]]);

  const toggleOffApi = makeMiniApi({ current: { adjustmentCm: -80, lockEnabled: true } });
  const toggledOff = mini.apply(toggleOffApi, { adjustmentCm: -80, lockEnabled: false });
  assert.deepEqual(plain(toggledOff), { adjustmentCm: -80, lockEnabled: false },
    "toggling the lock off retains the selected adjustment");
  assert.deepEqual(plain(toggleOffApi.calls.send), [["puppetSize.set", { adjustmentCm: -80, lockEnabled: false }]]);

  const invalidApi = makeMiniApi({ current: { adjustmentCm: 0, lockEnabled: false } });
  for (const invalid of [
    { adjustmentCm: 15, lockEnabled: true },
    { adjustmentCm: 85, lockEnabled: true },
    { adjustmentCm: -155, lockEnabled: true },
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
    adjustmentCm: -40, lockEnabled: true, targetRatio: 0.87, effectiveRatio: 0.87,
    effectiveAdjustmentCm: -40, effectiveHeightCm: 149, effectiveScale: 0.916, hookActive: true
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
  assert.equal(String(slider.max), "80");
  assert.equal(String(slider.step), "10");
  assert.equal(String(slider.value), "-40");
  assert.equal(slider.getAttribute("aria-label"), "Puppet Size adjustment");

  assert.match(selectedValueText(rootNode), /40/);
  assert.equal(nativeNode(rootNode).textContent, "165 cm");
  assert.match(effectiveNode(rootNode).textContent, /149 cm/);
  const lock = lockNode(rootNode);
  assert.ok(lock, "lock toggle exists");
  assert.equal(lock.getAttribute("aria-label"), "Lock Them at That Height");
  assert.equal(lock.checked, true);
  assert.equal(rootNode.textContent.includes("Lock Them at That Height"), true, "exact lock label is present");
  assert.equal(limitNode(rootNode) && isShown(limitNode(rootNode)), false, "limit notice is hidden when not clamped");
  assert.equal(sentByCommand(ctx, "puppetSize.get").length, 0,
    "presence metadata already supplies the snapshot, so no extra get is needed");
  assert.equal(ctx.sent.length, 0, "mounting does not send a command");
  assert.equal(ctx.responseListeners.length, 1);
  assert.equal(ctx.statusListeners.length, 1);
  assert.equal(ctx.selectionListeners.length, 1);
});

test("effective height distinguishes unlocked preview, pending preview, applied observed render and not-applied state", () => {
  const previewSnap = makeSnapshot({
    adjustmentCm: -40, lockEnabled: false, assetName: "PuppetClient_Height_M40",
    targetRatio: 0.87, effectiveRatio: 0.87, effectiveAdjustmentCm: -40,
    effectiveHeightCm: 149, effectiveScale: 0.916, hookActive: true
  });
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(previewSnap), {
    settings: { 2: { state: { adjustmentCm: -40, lockEnabled: false } } }
  });
  const preview = mount(env, ctx);
  const previewRoot = preview.workspace.children[0];
  assert.match(effectiveNode(previewRoot).textContent, /149 cm/);
  assert.equal(effectiveStateNode(previewRoot).textContent, "Preview (unlocked)",
    "unlocked value is visibly a preview, not the rendered height");
  assert.match(effectiveNode(previewRoot).title, /Preview only/i);
  assert.equal(isShown(limitNode(previewRoot)), false);
  preview.cleanup();

  // Observed appliedRatio differs from the selected preview: show the actual
  // rendered result and an explicit notice, not the optimistic preview.
  const mismatch = makeSnapshot({
    adjustmentCm: -40, lockEnabled: true, assetName: "PuppetClient_Height_M40",
    targetRatio: 0.87, effectiveRatio: 0.87, effectiveAdjustmentCm: -40,
    effectiveHeightCm: 149, effectiveScale: 0.916, hookActive: true,
    applied: true, appliedRatio: 0.92, appliedAdjustmentCm: -15, appliedHeightCm: 159,
    synchronised: true, applicationStatus: "applied"
  });
  const mismatchEnv = loadWorkspace();
  const mismatchCtx = makeContext(presencePeer(mismatch), {
    settings: { 2: { state: { adjustmentCm: -40, lockEnabled: true } } }
  });
  const mismatchView = mount(mismatchEnv, mismatchCtx);
  const mismatchRoot = mismatchView.workspace.children[0];
  assert.equal(effectiveNode(mismatchRoot).textContent, "159 cm",
    "applied display uses the observed rendered ratio, not the preview");
  assert.equal(effectiveStateNode(mismatchRoot).textContent, "Applied");
  assert.match(effectiveNode(mismatchRoot).title, /rendered BC height/i);
  assert.equal(isShown(limitNode(mismatchRoot)), true, "mismatch notice is visible");
  assert.ok(limitNode(mismatchRoot).textContent.includes("Applied height differs from preview"));
  assert.ok(limitNode(mismatchRoot).textContent.includes("\u221215 cm"));
  assert.ok(limitNode(mismatchRoot).textContent.includes("\u221240 cm"));
  mismatchView.cleanup();

  const notApplied = makeSnapshot({
    adjustmentCm: -40, lockEnabled: true, assetName: "PuppetClient_Height_M40",
    targetRatio: 0.87, effectiveRatio: 0.87, effectiveAdjustmentCm: -40,
    effectiveHeightCm: 149, effectiveScale: 0.916, hookActive: true,
    applied: false, appliedRatio: 0.95, appliedAdjustmentCm: 0, appliedHeightCm: 165,
    synchronised: false, applicationStatus: "error", lastApplicationError: "refresh failed"
  });
  const notAppliedEnv = loadWorkspace();
  const notAppliedCtx = makeContext(presencePeer(notApplied), {
    settings: { 2: { state: { adjustmentCm: -40, lockEnabled: true } } }
  });
  const notAppliedView = mount(notAppliedEnv, notAppliedCtx);
  const notAppliedRoot = notAppliedView.workspace.children[0];
  assert.equal(effectiveNode(notAppliedRoot).textContent, "165 cm",
    "locked but not applied shows the current rendered native height");
  assert.equal(effectiveStateNode(notAppliedRoot).textContent, "Not applied");
  assert.equal(isShown(limitNode(notAppliedRoot)), false);
  notAppliedView.cleanup();

  // Pending local change shows an applying preview until the confirmed applied
  // snapshot arrives, then switches to the observed applied state.
  const pendingEnv = loadWorkspace();
  const pendingCtx = makeContext(presencePeer(makeSnapshot()));
  const pending = mount(pendingEnv, pendingCtx);
  const pendingRoot = pending.workspace.children[0];
  setSlider(pendingRoot, -40, "change");
  setChecked(lockNode(pendingRoot), true);
  assert.equal(effectiveStateNode(pendingRoot).textContent, "Applying preview");
  assert.match(effectiveNode(pendingRoot).textContent, /149 cm/);
  const request = lastSent(pendingCtx);
  pendingCtx.respond({
    from: "2", command: "puppetSize.set", requestId: request.requestId,
    status: "ok", controlRevision: 1,
    result: makeSnapshot({
      adjustmentCm: -40, lockEnabled: true, assetName: "PuppetClient_Height_M40",
      targetRatio: 0.87, effectiveRatio: 0.87, effectiveAdjustmentCm: -40,
      effectiveHeightCm: 149, effectiveScale: 0.916, hookActive: true
    })
  });
  assert.equal(effectiveStateNode(pendingRoot).textContent, "Applied");
  assert.match(effectiveNode(pendingRoot).textContent, /149 cm/);
  pending.cleanup();
});

test("native height stays honest for unknown, approximate and ForceFullHeight snapshots", () => {
  const cases = [
    {
      name: "Puppet Size +40 cm at native 155 renders 171 cm without clamping",
      snapshot: makeSnapshot({
        adjustmentCm: 40, lockEnabled: true, nativeHeightCm: 155, nativeHeightRatio: 0.9,
        nativeHeightAsset: "H0900", baseRatio: 0.9, targetRatio: 0.98, effectiveRatio: 0.98,
        effectiveAdjustmentCm: 40, effectiveHeightCm: 171, effectiveScale: 1.089, clamped: false,
        hookActive: true
      }),
      state: { adjustmentCm: 40, lockEnabled: true },
      native: "155 cm",
      effective: /171 cm/,
      limitIncludes: null
    },
    {
      name: "Puppet Size +40 cm at native 165 renders 181 cm above ratio 1.0",
      snapshot: makeSnapshot({
        adjustmentCm: 40, lockEnabled: true, targetRatio: 1.03, effectiveRatio: 1.03,
        effectiveAdjustmentCm: 40, effectiveHeightCm: 181, effectiveScale: 1.084, clamped: false,
        hookActive: true
      }),
      state: { adjustmentCm: 40, lockEnabled: true },
      native: "165 cm",
      effective: /181 cm/,
      limitIncludes: null
    },
    {
      name: "Puppet Size -150 cm at native 165 renders 105 cm without clamping",
      snapshot: makeSnapshot({
        adjustmentCm: -150, lockEnabled: true, assetName: "PuppetClient_Height_M150",
        targetRatio: 0.65, effectiveRatio: 0.65, effectiveAdjustmentCm: -150,
        effectiveHeightCm: 105, effectiveScale: 0.684, clamped: false, hookActive: true
      }),
      state: { adjustmentCm: -150, lockEnabled: true },
      native: "165 cm",
      effective: /105 cm/,
      limitIncludes: null
    },
    {
      name: "Puppet Size +80 cm at native 165 renders 197 cm without clamping",
      snapshot: makeSnapshot({
        adjustmentCm: 80, lockEnabled: true, assetName: "PuppetClient_Height_P80",
        targetRatio: 1.11, effectiveRatio: 1.11, effectiveAdjustmentCm: 80,
        effectiveHeightCm: 197, effectiveScale: 1.168, clamped: false, hookActive: true
      }),
      state: { adjustmentCm: 80, lockEnabled: true },
      native: "165 cm",
      effective: /197 cm/,
      limitIncludes: null
    },
    {
      name: "synthetic visual limit clamps truthfully and explains the limit",
      snapshot: makeSnapshot({
        adjustmentCm: -150, lockEnabled: true, nativeHeightCm: null, nativeHeightRatio: 0.3,
        nativeHeightAsset: null, nativeHeightExact: false, baseRatio: 0.3, targetRatio: 0.15,
        effectiveRatio: 0.15, effectiveAdjustmentCm: -75, effectiveHeightCm: null,
        effectiveScale: 0.5, clamped: true, clampedAtMin: true, hookActive: true
      }),
      state: { adjustmentCm: -150, lockEnabled: true },
      native: /Not recognised/,
      effective: /50% of normal visual size/,
      limitIncludes: ["\u221275 cm", "\u2212150 cm", "Minimum render ratio 0.15 reached"]
    },
    {
      name: "unknown native height falls back to scale",
      snapshot: makeSnapshot({
        adjustmentCm: -40, lockEnabled: true, nativeHeightCm: null, nativeHeightRatio: 1,
        nativeHeightAsset: null, nativeHeightExact: false, baseRatio: 1, targetRatio: 0.92,
        effectiveRatio: 0.92, effectiveAdjustmentCm: -40, effectiveHeightCm: null,
        effectiveScale: 0.92, hookActive: true
      }),
      state: { adjustmentCm: -40, lockEnabled: true },
      native: /Not recognised/,
      effective: /92% of normal visual size/,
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
      effective: /163 cm|Normal height/i,
      limitIncludes: null
    },
    {
      name: "ForceFullHeight uses the forced baseline and reports the override",
      snapshot: makeSnapshot({
        adjustmentCm: -40, lockEnabled: true, nativeHeightCm: 155, nativeHeightRatio: 0.9,
        nativeHeightAsset: "H0900", forceFullHeight: true, baseRatio: 1, targetRatio: 0.92,
        effectiveRatio: 0.92, effectiveAdjustmentCm: -40, effectiveHeightCm: 159,
        effectiveScale: 0.92, hookActive: true
      }),
      state: { adjustmentCm: -40, lockEnabled: true },
      native: "155 cm",
      effective: /159 cm/,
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
    adjustmentCm: -40, lockEnabled: true, targetRatio: 0.87, effectiveRatio: 0.87,
    effectiveAdjustmentCm: -40, effectiveHeightCm: 149, effectiveScale: 0.916, hookActive: true
  });
  ctx.respond({
    from: "2", to: "1", command: "puppetSize.get", requestId: gets[0].requestId,
    status: "ok", result: snapshot
  });
  assert.equal(nativeNode(rootNode).textContent, "165 cm", "get response supplies the native height");
  assert.match(effectiveNode(rootNode).textContent, /149 cm/);

  const offlineEnv = loadWorkspace();
  const offlineCtx = makeContext({ id: "2", label: "Sub", bonded: false, metadata: {} });
  const offline = mount(offlineEnv, offlineCtx);
  const offlineRoot = offline.workspace.children[0];
  assert.equal(sliderNode(offlineRoot).disabled, true, "slider is disabled without a verified tether");
  assert.equal(lockNode(offlineRoot).disabled, true, "lock toggle is disabled without a verified tether");
  assert.equal(resetNode(offlineRoot).disabled, true, "reset is disabled without a verified tether");
  assert.equal(offlineCtx.sent.length, 0, "offline selection sends no get or set");
  offline.cleanup();
});

test("slider changes update intent immediately without changing lock, coalesce with bounded scheduling and flush on change", () => {
  const snapshot = makeSnapshot();
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(snapshot));
  const { workspace, cleanup } = mount(env, ctx);
  const rootNode = workspace.children[0];
  const slider = sliderNode(rootNode);
  const lock = lockNode(rootNode);
  assert.equal(ctx.sent.length, 0);
  assert.equal(lock.checked, false, "initial lock is off");

  dragInput(slider, "-100");
  assert.match(selectedValueText(rootNode), /100/, "selected adjustment updates immediately");
  assert.equal(String(slider.value), "-100");
  assert.equal(lock.checked, false, "moving the slider while unlocked must not enable the lock");
  assert.deepEqual(plain(ctx.settings[2].state), { adjustmentCm: -100, lockEnabled: false },
    "optimistic selection is saved locally with the unchanged lock state");
  assert.ok(env.bus.published.some(event =>
    event.controlId === "puppet-size" && event.peerId === "2" && event.source === "workspace" &&
    event.state.adjustmentCm === -100 && event.state.lockEnabled === false),
    "optimistic state is published to the mini bus without forcing lock on");
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 0, "slider input waits for the bounded debounce");
  assert.equal(env.timers.pending(), 1, "one debounce timer is active");

  env.timers.advance(50);
  dragInput(slider, "-73");
  assert.equal(String(slider.value), "-70", "input snaps to the nearest 10 cm step");
  assert.match(selectedValueText(rootNode), /70/);
  assert.equal(lock.checked, false, "snapping to a nonzero value keeps the lock off");
  assert.equal(env.timers.pending(), 1, "new input replaces the pending debounce timer");
  env.timers.advance(200);
  assert.equal(env.timers.pending(), 0, "debounce timer clears after firing");
  const sets = sentByCommand(ctx, "puppetSize.set");
  assert.equal(sets.length, 1, "rapid slider changes coalesce to one command");
  assert.deepEqual(sets[0].payload, { adjustmentCm: -70, lockEnabled: false });
  assert.equal(sets[0].participantId, "2");

  // A change event with the already-sent value must not send a duplicate.
  slider.value = "-70";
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
  assert.deepEqual(afterChange[1].payload, { adjustmentCm: -20, lockEnabled: false },
    "unlocked adjustment is sent without auto-enabling the lock");

  // Exact boundaries are accepted and reflected without touching the lock.
  setSlider(rootNode, -150, "input");
  assert.equal(String(slider.value), "-150");
  assert.equal(lock.checked, false);
  env.timers.advance(200);
  assert.deepEqual(lastSent(ctx).payload, { adjustmentCm: -150, lockEnabled: false });
  setSlider(rootNode, 80, "input");
  assert.equal(String(slider.value), "80");
  assert.equal(lock.checked, false);
  env.timers.advance(200);
  assert.deepEqual(lastSent(ctx).payload, { adjustmentCm: 80, lockEnabled: false });
  cleanup();

  // Locked dragging keeps the lock on, including when moving to zero.
  const lockedEnv = loadWorkspace();
  const lockedCtx = makeContext(presencePeer(makeSnapshot()),
    { settings: { 2: { state: { adjustmentCm: -40, lockEnabled: true } } } });
  const lockedMount = mount(lockedEnv, lockedCtx);
  const lockedRoot = lockedMount.workspace.children[0];
  const lockedSlider = sliderNode(lockedRoot);
  const lockedLock = lockNode(lockedRoot);
  assert.equal(lockedLock.checked, true);
  dragInput(lockedSlider, "-60");
  assert.equal(lockedLock.checked, true, "moving the slider while locked keeps the lock on");
  assert.match(effectiveNode(lockedRoot).textContent, /141 cm/,
    "locked effective height preview updates immediately during dragging");
  assert.equal(isShown(limitNode(lockedRoot)), false,
    "limit note stays hidden while the full range renders without clamping");
  lockedEnv.timers.advance(200);
  assert.deepEqual(lastSent(lockedCtx).payload, { adjustmentCm: -60, lockEnabled: true });
  dragInput(lockedSlider, "0");
  assert.equal(lockedLock.checked, true, "sliding to 0 while locked does not auto-unlock");
  lockedEnv.timers.advance(200);
  assert.deepEqual(lastSent(lockedCtx).payload, { adjustmentCm: 0, lockEnabled: true });
  lockedMount.cleanup();
});

test("slider offers all 24 values from -150 to +80 cm with truthful labels and effective heights", () => {
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(makeSnapshot()));
  const { workspace, cleanup } = mount(env, ctx);
  const rootNode = workspace.children[0];
  const values = [];
  for (let cm = -150; cm <= 80; cm += 10) values.push(cm);
  assert.equal(values.length, 24, "24 selectable values include zero");
  assert.equal(values[0], -150);
  assert.equal(values[values.length - 1], 80);
  for (const cm of values) {
    setSlider(rootNode, cm, "change");
    assert.equal(String(sliderNode(rootNode).value), String(cm));
    assert.equal(selectedValueText(rootNode), env.shared.formatAdjustment(cm));
    assert.equal(lockNode(rootNode).checked, false, "selection never enables the lock");
    assert.equal(nativeNode(rootNode).textContent, "165 cm");
    const expectedHeight = Math.round(165 + cm * 0.4) + " cm";
    assert.equal(effectiveNode(rootNode).textContent, expectedHeight,
      "effective height is truthful for " + cm + " cm");
    assert.deepEqual(lastSent(ctx).payload, { adjustmentCm: cm, lockEnabled: false });
    assert.equal(isShown(limitNode(rootNode)), false, "normal native heights never hit the visual clamp");
  }
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 24);
  cleanup();
});

test("workspace follows the simplified layout with only native height, effective height, slider, lock and Reset", () => {
  const snapshot = makeSnapshot({
    adjustmentCm: -40, lockEnabled: true, targetRatio: 0.87, effectiveRatio: 0.87,
    effectiveAdjustmentCm: -40, effectiveHeightCm: 149, effectiveScale: 0.916, hookActive: true
  });
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(snapshot), {
    settings: { 2: { state: { adjustmentCm: -40, lockEnabled: true } } }
  });
  const { workspace, cleanup } = mount(env, ctx);
  const rootNode = workspace.children[0];
  const text = renderedText(rootNode);

  assert.ok(nativeNode(rootNode), "native BC height is shown");
  assert.ok(effectiveNode(rootNode), "effective height is shown");
  assert.ok(sliderNode(rootNode), "adjustment slider is shown");
  assert.ok(lockNode(rootNode), "lock toggle is shown");
  assert.ok(resetNode(rootNode), "Reset is shown");
  assert.equal(nativeNode(rootNode).textContent, "165 cm");
  assert.match(effectiveNode(rootNode).textContent, /149 cm/);
  assert.equal(lockNode(rootNode).checked, true);
  assert.ok(text.includes("Lock Them at That Height"), "exact lock label is shown");

  assert.equal(findData(rootNode, "data-pc-size-requested"), null,
    "separate requested-change display is removed");
  assert.equal(findData(rootNode, "data-pc-size-target"), null,
    "selected-target line is not part of the simplified menu");
  assert.equal(findData(rootNode, "data-pc-size-effective-detail"), null,
    "second effective status line is not part of the simplified menu");
  assert.equal(statusText(rootNode).trim(), "",
    "footer does not repeat locked or preview status summaries");
  assert.doesNotMatch(text, /Requested change/i, "requested-change card copy is removed");
  assert.equal(findAllData(rootNode, "data-pc-size-step").length, 0,
    "precision step buttons are removed from the simplified menu");
  const buttons = [];
  walk(rootNode, node => { if (node.tagName === "BUTTON") buttons.push(node); });
  assert.equal(buttons.length, 1, "Reset is the only action button");
  assert.equal(buttons[0], resetNode(rootNode));
  assert.doesNotMatch(text, /Height comparison|Visual scale|Adjustments follow Bondage Club|fixed-position|unlocking returns/i,
    "old headings and the long explanatory block are removed");

  let longestParagraph = "";
  walk(rootNode, node => {
    if (!isShown(node)) return;
    if (node.tagName === "P" && node.textContent.length > longestParagraph.length) {
      longestParagraph = node.textContent;
    }
  });
  assert.ok(longestParagraph.length <= 200,
    "no large explanatory paragraph remains (longest: " + longestParagraph.length + " chars)");
  cleanup();
});

test("slider bounds are accepted, Reset returns to 0 and unlocks, and defaults disable Reset", () => {
  const snapshot = makeSnapshot();
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(snapshot), {
    settings: { 2: { state: { adjustmentCm: -40, lockEnabled: true } } }
  });
  const { workspace, cleanup } = mount(env, ctx);
  const rootNode = workspace.children[0];
  const slider = sliderNode(rootNode);
  const reset = resetNode(rootNode);
  assert.ok(reset, "reset button exists");
  assert.equal(reset.disabled, false);

  reset.click();
  assert.equal(String(slider.value), "0");
  assert.match(selectedValueText(rootNode), /(^|\s)0(\s|$)|0 cm/);
  assert.equal(lockNode(rootNode).checked, false, "reset turns the lock off");
  assert.equal(nativeNode(rootNode).textContent, "165 cm", "native height is unchanged by Reset");
  assert.deepEqual(plain(ctx.settings[2].state), { adjustmentCm: 0, lockEnabled: false });
  assert.deepEqual(lastSent(ctx).payload, { adjustmentCm: 0, lockEnabled: false });
  const countAfterReset = sentByCommand(ctx, "puppetSize.set").length;
  assert.equal(reset.disabled, true, "Reset is disabled once already at defaults");
  reset.click();
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, countAfterReset);

  setSlider(rootNode, -150, "change");
  assert.equal(String(slider.value), "-150", "minimum -150 cm is accepted");
  assert.equal(lockNode(rootNode).checked, false, "boundary change keeps the lock off");
  assert.deepEqual(lastSent(ctx).payload, { adjustmentCm: -150, lockEnabled: false });
  setSlider(rootNode, 80, "change");
  assert.equal(String(slider.value), "80", "maximum +80 cm is accepted");
  assert.equal(lockNode(rootNode).checked, false, "boundary change keeps the lock off");
  assert.deepEqual(lastSent(ctx).payload, { adjustmentCm: 80, lockEnabled: false });
  assert.equal(nativeNode(rootNode).textContent, "165 cm", "native height stays distinct from adjustments");
  cleanup();
});

test("Lock Them at That Height is controlled only by its toggle and preserves the selected adjustment", () => {
  const snapshot = makeSnapshot();
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(snapshot), {
    settings: { 2: { state: { adjustmentCm: -40, lockEnabled: false } } }
  });
  const { workspace, cleanup } = mount(env, ctx);
  const rootNode = workspace.children[0];
  const slider = sliderNode(rootNode);
  const lock = lockNode(rootNode);
  assert.equal(String(slider.value), "-40", "unlocked saved adjustment is restored");
  assert.match(selectedValueText(rootNode), /40/);
  assert.equal(lock.checked, false);
  assert.match(effectiveNode(rootNode).textContent, /149 cm/i,
    "unlocked selection previews the clamped effective height");
  assert.equal(effectiveStateNode(rootNode).textContent, "Preview (unlocked)",
    "unlocked height is visibly marked as a preview, not a rendered result");
  assert.match(effectiveNode(rootNode).title, /Preview only/i);
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 0, "loading an unlocked saved target does not send");

  setChecked(lock, true);
  assert.equal(lock.checked, true);
  assert.match(effectiveNode(rootNode).textContent, /149 cm/);
  assert.deepEqual(lastSent(ctx).payload, { adjustmentCm: -40, lockEnabled: true });
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 1);

  setChecked(lock, false);
  assert.equal(lock.checked, false);
  assert.equal(String(slider.value), "-40", "adjustment stays selected while unlocked");
  assert.deepEqual(lastSent(ctx).payload, { adjustmentCm: -40, lockEnabled: false });
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 2);
  assert.equal(nativeNode(rootNode).textContent, "165 cm", "native height stays untouched by lock changes");

  // Locking at 0 cm is allowed when the user explicitly enables the toggle.
  setSlider(rootNode, 0, "change");
  assert.equal(lock.checked, false);
  assert.deepEqual(lastSent(ctx).payload, { adjustmentCm: 0, lockEnabled: false });
  setChecked(lock, true);
  assert.equal(lock.checked, true);
  assert.deepEqual(lastSent(ctx).payload, { adjustmentCm: 0, lockEnabled: true });
  assert.doesNotMatch(effectiveNode(rootNode).textContent, /NaN|undefined/i);

  // Moving the slider from a locked zero must keep the lock on and enforce the new value.
  dragInput(slider, "-40");
  assert.equal(lock.checked, true, "moving from a locked zero keeps the lock on");
  assert.match(effectiveNode(rootNode).textContent, /149 cm/);
  env.timers.advance(200);
  assert.deepEqual(lastSent(ctx).payload, { adjustmentCm: -40, lockEnabled: true });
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
  assert.deepEqual(first.payload, { adjustmentCm: -40, lockEnabled: false });

  // Presence must not overwrite a newer pending optimistic selection.
  const stalePresence = makeSnapshot({
    adjustmentCm: -80, lockEnabled: true, targetRatio: 0.79, effectiveRatio: 0.79,
    effectiveAdjustmentCm: -80, effectiveHeightCm: 133, effectiveScale: 0.832,
    clamped: false, hookActive: true
  });
  ctx.participantStatus(presencePeer(stalePresence));
  assert.match(selectedValueText(rootNode), /40/, "pending optimistic intent is preserved");
  assert.equal(String(sliderNode(rootNode).value), "-40");
  assert.equal(lockNode(rootNode).checked, false, "stale presence cannot change the lock state");

  // Superseded requestId is ignored.
  ctx.respond({
    from: "2", command: "puppetSize.set", requestId: "wrong-id",
    status: "ok", controlRevision: 1, result: stalePresence
  });
  assert.match(selectedValueText(rootNode), /40/);
  assert.notEqual(lastSent(ctx), null);

  const confirmedSnapshot = makeSnapshot({
    adjustmentCm: -40, lockEnabled: true, targetRatio: 0.87, effectiveRatio: 0.87,
    effectiveAdjustmentCm: -40, effectiveHeightCm: 149, effectiveScale: 0.916, hookActive: true
  });
  ctx.respond({
    from: "2", command: "puppetSize.set", requestId: first.requestId,
    status: "ok", controlRevision: 1, result: confirmedSnapshot
  });
  assert.match(effectiveNode(rootNode).textContent, /149 cm/);
  assert.equal(lockNode(rootNode).checked, true, "confirmation adopts the confirmed lock state");
  assert.doesNotMatch(statusText(rootNode), /Applying|pending/i);

  // No pending request: a fresh presence snapshot is adopted for consistency.
  ctx.participantStatus(presencePeer(makeSnapshot({
    adjustmentCm: -20, lockEnabled: false, targetRatio: 0.95, effectiveRatio: 0.95,
    effectiveAdjustmentCm: 0, effectiveHeightCm: 165, effectiveScale: 1, hookActive: false
  })));
  assert.match(selectedValueText(rootNode), /20/);
  assert.equal(String(sliderNode(rootNode).value), "-20");
  assert.equal(lockNode(rootNode).checked, false);
  assert.match(effectiveNode(rootNode).textContent, /157 cm/);

  // Error response reports failure and clears the pending state.
  setSlider(rootNode, -100, "change");
  const failed = lastSent(ctx);
  ctx.respond({
    from: "2", command: "puppetSize.set", requestId: failed.requestId,
    status: "error", error: { message: "locked by BC" }
  });
  assert.match(statusText(rootNode), /Could not apply Puppet Size/i);
  assert.ok(statusText(rootNode).includes("locked by BC"));
  assert.match(selectedValueText(rootNode), /20/,
    "failed command reverts the displayed adjustment to the last confirmed value");
  assert.equal(String(sliderNode(rootNode).value), "-20");
  assert.equal(lockNode(rootNode).checked, false, "failed apply does not leave the lock indicator wrong");
  assert.match(effectiveNode(rootNode).textContent, /157 cm/);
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
  assert.match(selectedValueText(revRoot), /60/);
  setChecked(lockNode(revRoot), false);
  const unlockReq = lastSent(revCtx);
  assert.deepEqual(unlockReq.payload, { adjustmentCm: -60, lockEnabled: false });
  revCtx.respond({
    from: "2", command: "puppetSize.set", requestId: unlockReq.requestId,
    status: "ok", controlRevision: 4,
    result: makeSnapshot({ adjustmentCm: 0, lockEnabled: false })
  });
  assert.match(selectedValueText(revRoot), /60/, "stale revision response is ignored");
  assert.equal(lockNode(revRoot).checked, false);
  assert.match(statusText(revRoot), /Applying|pending|Saved locally|waiting/i);
  revCtx.respond({
    from: "2", command: "puppetSize.set", requestId: unlockReq.requestId,
    status: "queued"
  });
  assert.match(statusText(revRoot), /waiting for Puppet|pending|saved locally/i);
  revMount.cleanup();
});

test("failed set or unlock rolls back and failed records never reopen as applied", () => {
  const lockedSnapshot = makeSnapshot({
    adjustmentCm: -40, lockEnabled: true, targetRatio: 0.87, effectiveRatio: 0.87,
    effectiveAdjustmentCm: -40, effectiveHeightCm: 149, effectiveScale: 0.916, hookActive: true
  });
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(lockedSnapshot), {
    settings: { 2: { state: { adjustmentCm: -40, lockEnabled: true } } }
  });
  const mounted = mount(env, ctx);
  const rootNode = mounted.workspace.children[0];
  assert.match(selectedValueText(rootNode), /40/);
  assert.equal(lockNode(rootNode).checked, true);
  setChecked(lockNode(rootNode), false);
  const unlock = lastSent(ctx);
  assert.deepEqual(unlock.payload, { adjustmentCm: -40, lockEnabled: false });
  ctx.respond({
    from: "2", command: "puppetSize.set", requestId: unlock.requestId,
    status: "error", error: { message: "refresh failed" }
  });
  assert.match(selectedValueText(rootNode), /40/);
  assert.equal(lockNode(rootNode).checked, true, "failed unlock restores the confirmed lock state");
  assert.match(effectiveNode(rootNode).textContent, /149 cm/, "effective size returns to the confirmed target");
  assert.deepEqual(plain(ctx.settings[2].state), { adjustmentCm: -40, lockEnabled: true },
    "confirmed locked state is saved again after the failure");
  assert.match(statusText(rootNode), /refresh failed/i);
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
  assert.match(selectedValueText(reopenRoot), /40/,
    "failed record payload is ignored in favour of confirmed state");
  assert.equal(String(sliderNode(reopenRoot).value), "-40");
  assert.equal(lockNode(reopenRoot).checked, true);
  assert.match(effectiveNode(reopenRoot).textContent, /149 cm/);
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
  assert.match(nativeNode(rootNode).textContent, /Unavailable|Not available|Unknown/i);
  assert.match(effectiveNode(rootNode).textContent, /Not applied|Unavailable|Not available/i);
  assert.match(renderedText(rootNode), /unavailable|not available/i);
  assert.equal(sliderNode(rootNode).disabled, true, "size slider is disabled when BC controls are unavailable");
  assert.equal(lockNode(rootNode).disabled, true);
  assert.equal(resetNode(rootNode).disabled, true);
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
  assert.match(renderedText(getRoot), /Height controls unavailable|unavailable/i);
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
  assert.match(selectedValueText(rootNode), /70/, "mini changes sync into the workspace");
  assert.equal(String(sliderNode(rootNode).value), "-70");
  assert.deepEqual(plain(ctx.settings[2].state), { adjustmentCm: -70, lockEnabled: true },
    "mini changes persist locally");

  // Other peers' mini events are ignored.
  env.emitBus({ peerId: "3", source: "mini", state: { adjustmentCm: 10, lockEnabled: true } });
  assert.match(selectedValueText(rootNode), /70/);
  assert.equal(String(sliderNode(rootNode).value), "-70");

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
  assert.equal(String(sliderNode(secondRoot).value), "0");
  assert.equal(secondCtx.sent.length, 0, "cancelled debounce for the previous Puppet sends nothing");
  second.cleanup();
});

test("pointer drag snaps to 10 cm, previews effective height immediately, coalesces direction changes and finalizes on pointerup outside", () => {
  const snapshot = makeSnapshot({
    adjustmentCm: -40, lockEnabled: true, targetRatio: 0.87, effectiveRatio: 0.87,
    effectiveAdjustmentCm: -40, effectiveHeightCm: 149, effectiveScale: 0.916, hookActive: true
  });
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(snapshot), {
    settings: { 2: { state: { adjustmentCm: -40, lockEnabled: true } } }
  });
  const { workspace, cleanup } = mount(env, ctx);
  const rootNode = workspace.children[0];
  const slider = sliderNode(rootNode);
  const lock = lockNode(rootNode);
  assert.equal(String(slider.value), "-40");
  assert.equal(lock.checked, true);

  pointerDown(env, slider, 7);
  assert.equal(slider.hasPointerCapture(7), true, "pointer capture keeps the drag attached to the thumb");
  dragPointer(env, slider, 7, -60);
  assert.equal(String(slider.value), "-60", "pointer drag tracks and snaps to a 10 cm increment");
  assert.match(selectedValueText(rootNode), /60/, "selected value updates synchronously during drag");
  assert.match(effectiveNode(rootNode).textContent, /141 cm/,
    "effective height preview updates immediately while locked");
  assert.equal(lock.checked, true, "drag never changes the lock state");
  assert.equal(env.timers.pending(), 1, "one bounded timer is scheduled during a drag");
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 0, "intermediate drag values are not sent");

  const rapidValues = [-130, -80, -120, 20, -150, 40, -70];
  for (const target of rapidValues) {
    dragPointer(env, slider, 7, target);
    const value = Number(slider.value);
    assert.equal(Number.isInteger(value / 10), true,
      "every rapid pointer move snaps to 10 cm (got " + slider.value + ")");
    assert.equal(value, target, "pointer movement tracks the requested position");
    assert.equal(lock.checked, true, "rapid direction changes never change the lock");
    assert.ok(env.timers.pending() <= 1, "scheduling stays bounded during rapid changes");
    assert.equal(sentByCommand(ctx, "puppetSize.set").length, 0,
      "no appearance update is sent before the drag finishes");
  }
  // A value in the full range shows the effective preview moving immediately
  // and keeps the limit note hidden.
  dragPointer(env, slider, 7, 20);
  assert.equal(String(slider.value), "20");
  assert.match(effectiveNode(rootNode).textContent, /173 cm/,
    "drag preview updates immediately (0.95 + 0.04 = 0.99 -> 173 cm)");
  assert.equal(isShown(limitNode(rootNode)), false, "limit note hides for in-range values");
  // Raw input values from non-pointer sources (for example assistive input)
  // must also snap exactly to the nearest 10 cm step.
  dragInput(slider, "-72");
  assert.equal(String(slider.value), "-70", "final direction wins and snaps to -70 cm");
  assert.match(selectedValueText(rootNode), /70/);
  assert.match(effectiveNode(rootNode).textContent, /137 cm/,
    "effective preview matches the final dragged value (-70 cm at native 165)");
  assert.equal(env.timers.pending(), 1);
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 0);

  pointerRelease(env, slider, "pointerup", 7);
  assert.equal(slider.hasPointerCapture(7), false, "pointer capture is released when the drag ends");
  assert.equal(env.timers.pending(), 0, "pointerup outside the slider finishes the interaction");
  const sets = sentByCommand(ctx, "puppetSize.set");
  assert.equal(sets.length, 1, "the final release value is applied once");
  assert.deepEqual(sets[0].payload, { adjustmentCm: -70, lockEnabled: true });
  assert.equal(String(slider.value), "-70");
  assert.equal(lock.checked, true);
  assert.match(effectiveNode(rootNode).textContent, /137 cm/);

  slider.value = "-70";
  slider.dispatch("change");
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 1,
    "a trailing change for the already-sent value sends no duplicate");
  env.timers.advance(500);
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 1, "no delayed duplicate is sent");
  cleanup();
});

test("pointercancel and lostpointercapture finish the drag cleanly and apply the final value once", () => {
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(makeSnapshot()));
  const { workspace, cleanup } = mount(env, ctx);
  const rootNode = workspace.children[0];
  const slider = sliderNode(rootNode);
  const lock = lockNode(rootNode);

  pointerDown(env, slider, 2);
  dragInput(slider, "-30");
  assert.equal(env.timers.pending(), 1);
  pointerRelease(env, slider, "pointercancel", 2);
  assert.equal(env.timers.pending(), 0, "pointercancel clears the pending timer");
  let sets = sentByCommand(ctx, "puppetSize.set");
  assert.equal(sets.length, 1, "pointercancel applies the latest intent once");
  assert.deepEqual(sets[0].payload, { adjustmentCm: -30, lockEnabled: false });
  assert.equal(lock.checked, false);

  // A further change after cancellation must not schedule more work for the old drag.
  slider.dispatch("change");
  env.timers.advance(500);
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 1, "cancelled drag leaves no delayed duplicate");

  pointerDown(env, slider, 3);
  dragInput(slider, "20");
  assert.equal(env.timers.pending(), 1);
  pointerRelease(env, slider, "lostpointercapture", 3);
  assert.equal(env.timers.pending(), 0, "lostpointercapture finishes the interaction");
  sets = sentByCommand(ctx, "puppetSize.set");
  assert.equal(sets.length, 2, "lostpointercapture applies the latest intent once");
  assert.deepEqual(sets[1].payload, { adjustmentCm: 20, lockEnabled: false });
  assert.equal(lock.checked, false, "recovery from lost capture does not touch the lock");
  env.timers.advance(500);
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 2);
  cleanup();
});

test("closing the control mid-drag cancels timers, removes global listeners and sends nothing later", () => {
  const env = loadWorkspace();
  const baseDocListeners = listenerCount(env.document);
  const baseWinListeners = listenerCount(env.window);
  const ctx = makeContext(presencePeer(makeSnapshot()));
  const { workspace, cleanup } = mount(env, ctx);
  const rootNode = workspace.children[0];
  const slider = sliderNode(rootNode);

  pointerDown(env, slider, 5);
  dragInput(slider, "-60");
  assert.equal(env.timers.pending(), 1, "drag schedules bounded work");
  cleanup();
  assert.equal(env.timers.pending(), 0, "cleanup cancels the drag timer");
  assert.equal(listenerCount(env.document), baseDocListeners, "document pointer listeners are removed");
  assert.equal(listenerCount(env.window), baseWinListeners, "window pointer listeners are removed");
  assert.equal(listenerCount(slider), 0, "slider listeners are removed when the control closes");
  assert.deepEqual(plain(ctx.settings[2].state), { adjustmentCm: -60, lockEnabled: false },
    "the selected intent is saved locally when the menu closes mid-drag");
  const sentAfterClose = ctx.sent.length;
  pointerRelease(env, slider, "pointerup", 5);
  slider.dispatch("change");
  env.timers.advance(500);
  assert.equal(ctx.sent.length, sentAfterClose, "late pointer or change events after close send nothing");
});

test("toggling the lock during a drag keeps the drag alive and the final released value uses the new lock state", () => {
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(makeSnapshot()));
  const { workspace, cleanup } = mount(env, ctx);
  const rootNode = workspace.children[0];
  const slider = sliderNode(rootNode);
  const lock = lockNode(rootNode);

  pointerDown(env, slider, 4);
  dragInput(slider, "-40");
  assert.equal(env.timers.pending(), 1);
  assert.equal(lock.checked, false);
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 0);

  setChecked(lock, true);
  assert.equal(lock.checked, true);
  assert.equal(env.timers.pending(), 0, "toggling the lock cancels pending drag debounce, then applies");
  let sets = sentByCommand(ctx, "puppetSize.set");
  assert.equal(sets.length, 1);
  assert.deepEqual(sets[0].payload, { adjustmentCm: -40, lockEnabled: true });

  dragInput(slider, "-60");
  assert.equal(lock.checked, true, "continuing the drag keeps the new lock state");
  assert.match(effectiveNode(rootNode).textContent, /141 cm/);
  assert.equal(env.timers.pending(), 1);
  pointerRelease(env, slider, "pointerup", 4);
  sets = sentByCommand(ctx, "puppetSize.set");
  assert.equal(sets.length, 2);
  assert.deepEqual(sets[1].payload, { adjustmentCm: -60, lockEnabled: true });

  pointerDown(env, slider, 6);
  dragInput(slider, "-80");
  assert.equal(lock.checked, true);
  setChecked(lock, false);
  assert.equal(lock.checked, false);
  sets = sentByCommand(ctx, "puppetSize.set");
  assert.equal(sets.length, 3);
  assert.deepEqual(sets[2].payload, { adjustmentCm: -80, lockEnabled: false });
  dragInput(slider, "-90");
  assert.equal(lock.checked, false, "dragging after unlocking keeps the lock off");
  pointerRelease(env, slider, "pointerup", 6);
  sets = sentByCommand(ctx, "puppetSize.set");
  assert.equal(sets.length, 4);
  assert.deepEqual(sets[3].payload, { adjustmentCm: -90, lockEnabled: false });
  assert.equal(String(slider.value), "-90");
  cleanup();
});

test("Reset while locked and mid-drag clears pending work, returns to 0 and unlocks", () => {
  const snapshot = makeSnapshot({
    adjustmentCm: -80, lockEnabled: true, targetRatio: 0.79, effectiveRatio: 0.79,
    effectiveAdjustmentCm: -80, effectiveHeightCm: 133, effectiveScale: 0.832,
    clamped: false, hookActive: true
  });
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(snapshot), {
    settings: { 2: { state: { adjustmentCm: -80, lockEnabled: true } } }
  });
  const { workspace, cleanup } = mount(env, ctx);
  const rootNode = workspace.children[0];
  const slider = sliderNode(rootNode);
  const lock = lockNode(rootNode);
  const reset = resetNode(rootNode);

  pointerDown(env, slider, 9);
  dragInput(slider, "-120");
  assert.equal(env.timers.pending(), 1);
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 0);
  reset.click();
  assert.equal(String(slider.value), "0", "Reset moves the slider to 0 cm");
  assert.equal(lock.checked, false, "Reset turns the lock off");
  assert.equal(env.timers.pending(), 0, "Reset cancels pending drag work");
  let sets = sentByCommand(ctx, "puppetSize.set");
  assert.equal(sets.length, 1);
  assert.deepEqual(sets[0].payload, { adjustmentCm: 0, lockEnabled: false });
  assert.deepEqual(plain(ctx.settings[2].state), { adjustmentCm: 0, lockEnabled: false });
  pointerRelease(env, slider, "pointerup", 9);
  slider.dispatch("change");
  env.timers.advance(500);
  sets = sentByCommand(ctx, "puppetSize.set");
  assert.equal(sets.length, 1, "the stale drag cannot reapply its old value after Reset");
  assert.equal(String(slider.value), "0");
  assert.equal(lock.checked, false);
  cleanup();
});

test("an authoritative presence snapshot with real state overrides stale saved defaults", () => {
  const snapshot = makeSnapshot({
    adjustmentCm: -40, lockEnabled: true, targetRatio: 0.87, effectiveRatio: 0.87,
    effectiveAdjustmentCm: -40, effectiveHeightCm: 149, effectiveScale: 0.916, hookActive: true
  });
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(snapshot), {
    settings: { 2: { state: { adjustmentCm: 0, lockEnabled: false } } }
  });
  const { workspace, cleanup } = mount(env, ctx);
  const rootNode = workspace.children[0];
  assert.equal(String(sliderNode(rootNode).value), "-40", "presence selection wins over stale local defaults");
  assert.equal(lockNode(rootNode).checked, true, "presence lock state wins over stale local defaults");
  assert.match(effectiveNode(rootNode).textContent, /149 cm/);
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 0, "opening sends no update");
  cleanup();
});

test("reopening the control restores the saved adjustment and lock without sending", () => {
  const savedState = { adjustmentCm: -110, lockEnabled: true };
  const snapshot = makeSnapshot({
    adjustmentCm: -110, lockEnabled: true, assetName: "PuppetClient_Height_M110",
    targetRatio: 0.73, effectiveRatio: 0.73, effectiveAdjustmentCm: -110,
    effectiveHeightCm: 121, effectiveScale: 0.768, clamped: false, hookActive: true
  });

  const env1 = loadWorkspace();
  const ctx1 = makeContext(presencePeer(snapshot), { settings: { 2: { state: savedState } } });
  const first = mount(env1, ctx1);
  const firstRoot = first.workspace.children[0];
  assert.equal(String(sliderNode(firstRoot).value), "-110");
  assert.equal(lockNode(firstRoot).checked, true);
  assert.equal(nativeNode(firstRoot).textContent, "165 cm");
  assert.match(effectiveNode(firstRoot).textContent, /121 cm/);
  assert.equal(sentByCommand(ctx1, "puppetSize.set").length, 0, "opening a saved locked state does not send");
  first.cleanup();

  const env2 = loadWorkspace();
  const ctx2 = makeContext(presencePeer(snapshot), { settings: { 2: { state: savedState } } });
  const second = mount(env2, ctx2);
  const secondRoot = second.workspace.children[0];
  assert.equal(String(sliderNode(secondRoot).value), "-110", "reopen restores the selected adjustment");
  assert.equal(lockNode(secondRoot).checked, true, "reopen restores the lock state");
  assert.match(selectedValueText(secondRoot), /110/);
  assert.match(effectiveNode(secondRoot).textContent, /121 cm/);
  assert.equal(env2.timers.pending(), 0, "reopen schedules no timer");
  assert.equal(ctx2.sent.length, 0, "reopen sends no command");
  second.cleanup();
});

test("delayed stale response cannot overwrite a newer selection during or after release", () => {
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(makeSnapshot()));
  const { workspace, cleanup } = mount(env, ctx);
  const rootNode = workspace.children[0];
  const slider = sliderNode(rootNode);
  const lock = lockNode(rootNode);

  pointerDown(env, slider, 1);
  dragInput(slider, "-100");
  pointerRelease(env, slider, "pointerup", 1);
  const first = lastSent(ctx);
  assert.deepEqual(first.payload, { adjustmentCm: -100, lockEnabled: false });

  pointerDown(env, slider, 2);
  dragInput(slider, "-20");
  pointerRelease(env, slider, "pointerup", 2);
  const second = lastSent(ctx);
  assert.notEqual(first.requestId, second.requestId, "the newer release gets a new request");
  assert.deepEqual(second.payload, { adjustmentCm: -20, lockEnabled: false });

  // The older response arrives last and must not roll the thumb or values back.
  ctx.respond({
    from: "2", command: "puppetSize.set", requestId: first.requestId, status: "ok",
    result: makeSnapshot({ adjustmentCm: -100, lockEnabled: false })
  });
  assert.equal(String(slider.value), "-20", "stale response leaves the newest selection in place");
  assert.match(selectedValueText(rootNode), /20/);
  assert.equal(lock.checked, false);
  assert.deepEqual(plain(ctx.settings[2].state), { adjustmentCm: -20, lockEnabled: false });

  ctx.respond({
    from: "2", command: "puppetSize.set", requestId: second.requestId, status: "ok",
    result: makeSnapshot({ adjustmentCm: -20, lockEnabled: false })
  });
  assert.equal(String(slider.value), "-20");
  assert.match(selectedValueText(rootNode), /20/);
  assert.equal(lock.checked, false);
  assert.deepEqual(plain(ctx.settings[2].state), { adjustmentCm: -20, lockEnabled: false });
  env.timers.advance(500);
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 2, "no extra update is sent after confirmation");
  cleanup();
});

test("Reset stays available when height assets are unavailable to clean up a recognized selection", () => {
  const unavailable = makeSnapshot({
    supported: false, assetsAvailable: false,
    assetsReason: "Puppet Size height assets could not be registered.",
    assetsMode: null, adjustmentCm: -40, lockEnabled: true,
    assetName: "PuppetClient_Height_M40", localItem: "PuppetClient_Height_M40",
    applied: false, applicationStatus: "unavailable"
  });
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(unavailable), {
    settings: { 2: { state: { adjustmentCm: -40, lockEnabled: true } } }
  });
  const { workspace, cleanup } = mount(env, ctx);
  const rootNode = workspace.children[0];
  assert.equal(sliderNode(rootNode).disabled, true, "slider stays disabled while unavailable");
  assert.equal(lockNode(rootNode).disabled, true, "lock stays disabled while unavailable");
  assert.equal(resetNode(rootNode).disabled, false, "Reset remains available to remove a recognized PC item");
  resetNode(rootNode).click();
  assert.deepEqual(lastSent(ctx).payload, { adjustmentCm: 0, lockEnabled: false },
    "Reset sends defaults through the cleanup path even while assets are unavailable");
  assert.deepEqual(plain(ctx.settings[2].state), { adjustmentCm: 0, lockEnabled: false });
  assert.equal(String(sliderNode(rootNode).value), "0");
  assert.equal(lockNode(rootNode).checked, false);
  assert.equal(resetNode(rootNode).disabled, true, "Reset disables after the cleanup request is sent");
  cleanup();
});

test("missing or incompatible height assets show a concise unavailable state and disable the controls", () => {
  const unavailable = makeSnapshot({
    supported: false,
    assetsAvailable: false,
    assetsReason: "Puppet Size height assets could not be registered.",
    assetsMode: null,
    applicationStatus: "unavailable"
  });
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(unavailable));
  const { workspace, cleanup } = mount(env, ctx);
  const rootNode = workspace.children[0];
  assert.equal(sliderNode(rootNode).disabled, true, "slider is disabled while height assets are unavailable");
  assert.equal(lockNode(rootNode).disabled, true, "lock is disabled while height assets are unavailable");
  assert.equal(resetNode(rootNode).disabled, true, "Reset is disabled while height assets are unavailable");
  assert.match(renderedText(rootNode), /Puppet Size height assets could not be registered|unavailable/i,
    "a concise asset unavailable state is shown");
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 0, "unavailable state never sends an update");
  assert.equal(sentByCommand(ctx, "puppetSize.get").length, 1,
    "one bounded recovery probe allows late asset registration to become visible without tight retry");
  cleanup();
});

test("keyboard interaction changes the slider in 10 cm steps, keeps lock independent and flushes on keyup", () => {
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(makeSnapshot()));
  const { workspace, cleanup } = mount(env, ctx);
  const rootNode = workspace.children[0];
  const slider = sliderNode(rootNode);
  const lock = lockNode(rootNode);
  const press = key => {
    const down = dispatchEvent(env, slider, "keydown", { key, code: key, bubbles: true });
    dispatchEvent(env, slider, "keyup", { key, code: key, bubbles: true });
    return down;
  };

  press("ArrowRight");
  assert.equal(String(slider.value), "10", "ArrowRight increments by 10 cm");
  assert.equal(lock.checked, false, "keyboard selection keeps the lock off");
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 1);
  assert.deepEqual(lastSent(ctx).payload, { adjustmentCm: 10, lockEnabled: false });

  press("End");
  assert.equal(String(slider.value), "80", "End jumps to +80 cm");
  assert.equal(lock.checked, false);
  assert.deepEqual(lastSent(ctx).payload, { adjustmentCm: 80, lockEnabled: false });

  press("Home");
  assert.equal(String(slider.value), "-150", "Home jumps to -150 cm");
  assert.equal(lock.checked, false);
  assert.deepEqual(lastSent(ctx).payload, { adjustmentCm: -150, lockEnabled: false });

  press("PageUp");
  assert.equal(String(slider.value), "-100", "PageUp steps by 50 cm");
  press("ArrowLeft");
  assert.equal(String(slider.value), "-110", "ArrowLeft decrements by 10 cm");
  assert.equal(lock.checked, false);
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 5);
  cleanup();
});

test("touch pointer drag tracks the thumb, releases outside and sends the final snapped value once", () => {
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(makeSnapshot()));
  const { workspace, cleanup } = mount(env, ctx);
  const rootNode = workspace.children[0];
  const slider = sliderNode(rootNode);
  const lock = lockNode(rootNode);
  const rect = slider.getBoundingClientRect();
  dispatchEvent(env, slider, "pointerdown", {
    pointerId: 11, pointerType: "touch", isPrimary: true, button: 0, buttons: 1,
    clientX: sliderXFor(slider, 0), clientY: rect.top + rect.height / 2
  });
  assert.equal(slider.hasPointerCapture(11), true);
  dispatchEvent(env, slider, "pointermove", {
    pointerId: 11, pointerType: "touch", isPrimary: true, button: -1, buttons: 1,
    clientX: sliderXFor(slider, -30), clientY: rect.top + rect.height / 2
  });
  assert.equal(String(slider.value), "-30", "touch drag tracks to -30 cm");
  assert.match(effectiveNode(rootNode).textContent, /153 cm/,
    "unlocked effective preview updates during touch drag (0.95 - 0.06 = 0.89 -> 153 cm)");
  assert.equal(lock.checked, false);
  assert.equal(env.timers.pending(), 1);

  pointerRelease(env, slider, "pointerup", 11);
  assert.equal(slider.hasPointerCapture(11), false);
  assert.equal(env.timers.pending(), 0);
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 1);
  assert.deepEqual(lastSent(ctx).payload, { adjustmentCm: -30, lockEnabled: false });
  assert.equal(lock.checked, false);
  cleanup();
});

test("a stale response arriving during an active drag cannot reset the thumb or preview", () => {
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(makeSnapshot()));
  const { workspace, cleanup } = mount(env, ctx);
  const rootNode = workspace.children[0];
  const slider = sliderNode(rootNode);
  const lock = lockNode(rootNode);

  setSlider(rootNode, -100, "change");
  const first = lastSent(ctx);
  assert.deepEqual(first.payload, { adjustmentCm: -100, lockEnabled: false });
  pointerDown(env, slider, 9);
  dragInput(slider, "-20");
  assert.equal(String(slider.value), "-20");
  assert.equal(env.timers.pending(), 1);

  ctx.respond({
    from: "2", command: "puppetSize.set", requestId: first.requestId, status: "ok",
    result: makeSnapshot({ adjustmentCm: -100, lockEnabled: false })
  });
  assert.equal(String(slider.value), "-20", "older response cannot snap the thumb back during drag");
  assert.match(selectedValueText(rootNode), /20/);
  assert.equal(lock.checked, false);
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 1,
    "the active drag still waits for release before sending a new update");

  pointerRelease(env, slider, "pointerup", 9);
  assert.equal(env.timers.pending(), 0);
  const sets = sentByCommand(ctx, "puppetSize.set");
  assert.equal(sets.length, 2);
  assert.deepEqual(sets[1].payload, { adjustmentCm: -20, lockEnabled: false });
  ctx.respond({
    from: "2", command: "puppetSize.set", requestId: sets[1].requestId, status: "ok",
    result: makeSnapshot({ adjustmentCm: -20, lockEnabled: false })
  });
  assert.equal(String(slider.value), "-20");
  assert.equal(lock.checked, false);
  cleanup();
});

test("changing the selected Puppet during a drag cancels the old drag and its pending update", () => {
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(makeSnapshot()), {
    settings: {
      2: { state: { adjustmentCm: -40, lockEnabled: true } },
      3: { state: { adjustmentCm: 20, lockEnabled: true } }
    }
  });
  const { workspace, cleanup } = mount(env, ctx);
  const rootNode = workspace.children[0];
  const slider = sliderNode(rootNode);
  pointerDown(env, slider, 8);
  dragInput(slider, "-50");
  assert.equal(env.timers.pending(), 1);
  assert.equal(slider.hasPointerCapture(8), true);

  ctx.select({
    id: "3", label: "Other", bonded: true,
    metadata: { puppetSize: makeSnapshot({ adjustmentCm: 20, lockEnabled: true }) }
  });
  assert.equal(env.timers.pending(), 0, "selection change cancels the old drag timer");
  assert.equal(slider.hasPointerCapture(8), false, "selection change releases pointer capture");
  assert.equal(String(slider.value), "20", "new Puppet's saved selection is loaded");
  assert.equal(lockNode(rootNode).checked, true);
  assert.equal(ctx.sent.length, 0, "cancelled drag for the previous Puppet sends nothing");
  pointerRelease(env, slider, "pointerup", 8);
  slider.dispatch("change");
  env.timers.advance(500);
  assert.equal(ctx.sent.length, 0, "late events from the old drag cannot send for the new Puppet");
  assert.equal(String(slider.value), "20");
  cleanup();
});

test("Reset while a change request is pending supersedes the older result cleanly", () => {
  const lockedSnapshot = makeSnapshot({
    adjustmentCm: -80, lockEnabled: true, targetRatio: 0.79, effectiveRatio: 0.79,
    effectiveAdjustmentCm: -80, effectiveHeightCm: 133, effectiveScale: 0.832,
    clamped: false, hookActive: true
  });
  const env = loadWorkspace();
  const ctx = makeContext(presencePeer(lockedSnapshot), {
    settings: { 2: { state: { adjustmentCm: -80, lockEnabled: true } } }
  });
  const { workspace, cleanup } = mount(env, ctx);
  const rootNode = workspace.children[0];
  setSlider(rootNode, -100, "change");
  const older = lastSent(ctx);
  assert.deepEqual(older.payload, { adjustmentCm: -100, lockEnabled: true });
  resetNode(rootNode).click();
  const newer = lastSent(ctx);
  assert.notEqual(newer.requestId, older.requestId, "Reset sends a newer request");
  assert.deepEqual(newer.payload, { adjustmentCm: 0, lockEnabled: false });

  ctx.respond({
    from: "2", command: "puppetSize.set", requestId: older.requestId,
    status: "error", error: { message: "older failure" }
  });
  assert.equal(String(sliderNode(rootNode).value), "0", "older failure cannot overwrite Reset");
  assert.equal(lockNode(rootNode).checked, false);
  assert.deepEqual(plain(ctx.settings[2].state), { adjustmentCm: 0, lockEnabled: false });

  ctx.respond({
    from: "2", command: "puppetSize.set", requestId: newer.requestId, status: "ok",
    result: makeSnapshot({ adjustmentCm: 0, lockEnabled: false })
  });
  assert.equal(String(sliderNode(rootNode).value), "0");
  assert.equal(lockNode(rootNode).checked, false);
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 2);
  cleanup();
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
