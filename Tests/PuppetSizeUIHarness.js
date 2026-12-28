"use strict";

// Minimal fake DOM + workspace loader for Puppet Size control panel tests.
// Mirrors the real PuppetClientControlPanel registration contract and the
// context API used by controls. It does not model CSS layout.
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
    if (typeof handler !== "function" && !(handler && typeof handler.handleEvent === "function")) return;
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
    for (const handler of [...(this.listeners[type] || [])]) {
      if (typeof handler === "function") handler.call(this, event);
      else if (handler && typeof handler.handleEvent === "function") handler.handleEvent(event);
    }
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
    walk(this, node => { if (node.matches(selector)) result.push(node); });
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
    assetName: "PuppetClient_Height_0",
    equipped: true,
    applied: true,
    wornAssetName: "PuppetClient_Height_0",
    wornAdjustmentCm: 0,
    hasForeignItem: false,
    assetsAvailable: true,
    assetsReason: null,
    supported: true,
    hookActive: true,
    applicationStatus: "applied"
  };
  return { ...base, ...overrides };
}

function loadWorkspace() {
  const document = new FakeDocument();
  const timers = createTimers();
  const registrations = [];
  const bus = { listeners: [], published: [] };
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
    window, console: silentConsole, document,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout,
    Date, Math, JSON, Object, Array, Number, String, Boolean, RegExp, Map, Set, Promise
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
    definition: registrations[0]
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
  return findData(rootNode, "data-pc-size-slider") || (() => {
    let found = null;
    walk(rootNode, node => {
      if (!found && node.tagName === "INPUT" && node.type === "range" &&
          node.getAttribute("aria-label") === "Puppet Size adjustment") found = node;
    });
    return found;
  })();
}

function tickNodes(rootNode) {
  return findAllData(rootNode, "data-pc-size-tick");
}

function activeTicks(rootNode) {
  return tickNodes(rootNode).filter(node =>
    node.classList.contains("is-active") || node.getAttribute("aria-pressed") === "true");
}

function lockNode(rootNode) {
  const marked = findData(rootNode, "data-pc-size-lock");
  if (marked && marked.tagName === "INPUT") return marked;
  if (marked) {
    const nested = marked.querySelector ? marked.querySelector("input") : null;
    if (nested) return nested;
  }
  let found = null;
  walk(rootNode, node => {
    if (!found && node.tagName === "INPUT" &&
        node.getAttribute("aria-label") === "Lock Them at That Height") found = node;
  });
  return found;
}

function valueNode(rootNode) { return findData(rootNode, "data-pc-size-value"); }
function statusNode(rootNode) {
  return findData(rootNode, "data-pc-size-status") || findByClass(rootNode, "ve-status");
}
function resetNode(rootNode) {
  return findData(rootNode, "data-pc-size-reset") || (() => {
    let found = null;
    walk(rootNode, node => {
      if (!found && node.tagName === "BUTTON" && /Reset/i.test(node.textContent || "")) found = node;
    });
    return found;
  })();
}

function isShown(node) {
  if (!node) return false;
  if (node.hidden === true) return false;
  if (node.getAttribute("aria-hidden") === "true") return false;
  if (node.style && node.style.display === "none") return false;
  return true;
}

function renderedText(rootNode) {
  const parts = [];
  const visit = node => {
    if (!node) return;
    if (node.nodeType === 3) { parts.push(node.nodeValue || ""); return; }
    if (node.nodeType !== 1) return;
    const tag = String(node.tagName || "").toUpperCase();
    if (tag === "STYLE" || tag === "SCRIPT") return;
    for (const child of node.childNodes) visit(child);
  };
  visit(rootNode);
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

function setChecked(input, checked) {
  assert.ok(input, "checkbox input must exist");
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

function lastSent(ctx) { return ctx.sent[ctx.sent.length - 1] || null; }
function sentByCommand(ctx, command) { return ctx.sent.filter(item => item.command === command); }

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

module.exports = {
  test, assert, loadWorkspace, makeContext, makeSnapshot, mount, plain, silentConsole,
  walk, findData, findAllData, findByClass, hasData, dataValue,
  sliderNode, tickNodes, activeTicks, lockNode, valueNode, statusNode, resetNode,
  isShown, renderedText, setChecked, setSlider, listenerCount,
  lastSent, sentByCommand, presencePeer, makeMiniApi
};
