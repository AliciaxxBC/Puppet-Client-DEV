"use strict";

// Manager coverage for pinned mini-windows: pin/unpin, multiple windows,
// idempotent re-pin, off-screen drag persistence, restore, lazy loading,
// suppression, shared state sync and cleanup.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const SOURCES = [
  ["Features/Mini-Controls-Shared.js", "Features/Mini-Controls-Shared.js"],
  ["Features/Mini-Controls-Drag.js", "Features/Mini-Controls-Drag.js"],
  ["Features/Mini-Controls-UI.js", "Features/Mini-Controls-UI.js"],
  ["Features/Mini-Controls.js", "Features/Mini-Controls.js"]
];
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

function createDom() {
  const doc = {
    head: null,
    body: null,
    activeElement: null,
    createElement(tag) { return new FakeElement(tag, doc); },
    createElementNS(ns, tag) { return new FakeElement(tag, doc, ns); },
    getElementById(id) {
      const find = node => {
        if (!node) return null;
        if (node.id === id) return node;
        for (const child of node.children || []) {
          const hit = find(child);
          if (hit) return hit;
        }
        return null;
      };
      return find(doc.head) || find(doc.body);
    }
  };
  doc.head = new FakeElement("head", doc);
  doc.body = new FakeElement("body", doc);
  return doc;
}

class FakeElement {
  constructor(tag, doc, ns) {
    this.tagName = String(tag).toUpperCase();
    this.namespaceURI = ns || null;
    this.ownerDocument = doc;
    this.children = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.listeners = new Map();
    this.style = { setProperty(name, value) { this[name] = value; } };
    this.dataset = {};
    this.id = "";
    this.className = "";
    this.textContent = "";
    this.hidden = false;
    this.disabled = false;
    this.value = "";
    this.checked = false;
    this.selectedIndex = -1;
    const self = this;
    this.classList = {
      add(...names) {
        const list = String(self.className || "").split(/\s+/).filter(Boolean);
        for (const name of names) if (!list.includes(name)) list.push(name);
        self.className = list.join(" ");
      },
      remove(...names) {
        const list = String(self.className || "").split(/\s+/).filter(Boolean).filter(name => !names.includes(name));
        self.className = list.join(" ");
      },
      contains(name) {
        return String(self.className || "").split(/\s+/).includes(name);
      },
      toggle(name, force) {
        const on = force === undefined ? !this.contains(name) : force === true;
        if (on) this.add(name); else this.remove(name);
        return on;
      }
    };
  }
  setAttribute(name, value) {
    this.attributes.set(String(name), String(value));
    if (name === "id") this.id = String(value);
    if (name === "class") this.className = String(value);
  }
  getAttribute(name) {
    return this.attributes.has(String(name)) ? this.attributes.get(String(name)) : null;
  }
  removeAttribute(name) { this.attributes.delete(String(name)); }
  addEventListener(type, fn) {
    const list = this.listeners.get(type) || [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type) || [];
    this.listeners.set(type, list.filter(item => item !== fn));
  }
  listenerCount(type) { return (this.listeners.get(type) || []).length; }
  emit(type, extra) {
    const event = {
      type,
      target: this,
      currentTarget: this,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      ...(extra || {})
    };
    for (const fn of [...(this.listeners.get(type) || [])]) fn(event);
    return event;
  }
  click() { this.emit("click"); }
  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
    this.emit("focusin");
  }
  blur() {
    if (this.ownerDocument && this.ownerDocument.activeElement === this) {
      this.ownerDocument.activeElement = null;
    }
    this.emit("blur");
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
    node.parentNode = null;
    return node;
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  closest(selector) {
    const tags = String(selector).split(",").map(part => part.trim().toLowerCase());
    let node = this;
    while (node) {
      if (tags.includes(String(node.tagName || "").toLowerCase())) return node;
      if (tags.includes("[data-pc-mini-no-drag]") && node.getAttribute("data-pc-mini-no-drag") !== null) return node;
      node = node.parentNode;
    }
    return null;
  }
}

function findAll(node, predicate, out = []) {
  if (!node) return out;
  if (predicate(node)) out.push(node);
  for (const child of node.children || []) findAll(child, predicate, out);
  return out;
}
function byClass(node, cls) {
  return findAll(node, el => String(el.className || "").split(/\s+/).includes(cls));
}
function hasClass(node, cls) {
  return String(node.className || "").split(/\s+/).includes(cls);
}

const DEMO_MINI = () => ({
  title: "Demo",
  width: 232,
  read(api) { return api.get("state", { enabled: false, count: 0 }); },
  apply(api, nextState) {
    const clean = { enabled: nextState.enabled === true, count: Math.max(0, Number(nextState.count) || 0) };
    api.set("state", clean);
    api.send("demo.set", clean);
  },
  controls: [
    { type: "toggle", key: "enabled", label: "Enabled" },
    { type: "number", key: "count", label: "Count", min: 0, max: 99, step: 1 }
  ]
});

function createManagerEnv(options = {}) {
  const document = createDom();
  const windowObj = {
    document,
    console: silentConsole,
    innerWidth: 1280,
    innerHeight: 720
  };
  windowObj.window = windowObj;
  const frames = [];
  windowObj.requestAnimationFrame = fn => {
    frames.push(fn);
    return frames.length;
  };
  windowObj.cancelAnimationFrame = id => {
    if (frames[id - 1]) frames[id - 1].cancelled = true;
    if (frames[id - 1]) frames[id - 1] = null;
  };

  let stored = options.pins ? JSON.parse(JSON.stringify(options.pins)) : {};
  let saves = 0;
  const store = {
    getMiniWindows() { return JSON.parse(JSON.stringify(stored)); },
    setMiniWindows(value) {
      saves += 1;
      stored = JSON.parse(JSON.stringify(value));
      return Promise.resolve();
    }
  };

  let peer = options.peer === undefined
    ? { id: "7", label: "Puppet", bonded: true, metadata: {} }
    : options.peer;
  const settings = new Map();
  const records = new Map();
  const sent = [];
  const openedFeatures = [];
  const responses = new Set();
  const selections = new Set();
  const statuses = new Set();
  let requestSeq = 0;
  const puppeteer = {
    getSelectedParticipant() { return peer ? JSON.parse(JSON.stringify(peer)) : null; },
    getControlSetting(controlId, key, fallback, participantId) {
      const record = records.get(controlId + ":" + participantId);
      const saved = settings.get(controlId + ":" + participantId) || {};
      if (record && key === "state") return JSON.parse(JSON.stringify(record.payload));
      return Object.prototype.hasOwnProperty.call(saved, key)
        ? JSON.parse(JSON.stringify(saved[key])) : fallback;
    },
    setControlSetting(controlId, key, value, participantId) {
      const k = controlId + ":" + participantId;
      const current = settings.get(k) || {};
      current[key] = JSON.parse(JSON.stringify(value));
      settings.set(k, current);
      return value;
    },
    getControlState(controlId, participantId) {
      const record = records.get(controlId + ":" + participantId);
      return record ? JSON.parse(JSON.stringify(record)) : null;
    },
    getControlStatus(controlId, participantId) {
      const record = records.get(controlId + ":" + participantId);
      return record ? { status: record.status || "confirmed", label: "Confirmed", enabled: record.enabled === true } : { status: "none" };
    },
    sendCommand(command, payload, participantId) {
      if (!peer || peer.bonded !== true) throw new Error("Tether is not verified.");
      const requestId = "r" + (++requestSeq);
      sent.push({ command, payload: JSON.parse(JSON.stringify(payload)), participantId, requestId });
      return requestId;
    },
    onResponse(fn) { responses.add(fn); return () => responses.delete(fn); },
    onSelectionChange(fn) { selections.add(fn); return () => selections.delete(fn); },
    onParticipantStatus(fn) { statuses.add(fn); return () => statuses.delete(fn); },
    openFeature(id) {
      openedFeatures.push(id);
      return options.openFeatureResult === undefined ? true : options.openFeatureResult;
    }
  };
  const panel = {
    opened: [],
    open(id) { this.opened.push(id); }
  };
  const loads = [];
  const runtime = {
    loadControl(bundleId) {
      loads.push(bundleId);
      if (typeof options.loadControl === "function") return options.loadControl(bundleId, windowObj.PuppetClientMiniControls);
      return Promise.resolve();
    },
    preloadControl() {}
  };

  windowObj.PuppetClientPuppeteer = puppeteer;
  windowObj.PuppetClientControlPanel = panel;
  windowObj.PuppetClientAccountStore = store;
  windowObj.PuppetClientRuntime = runtime;
  windowObj.PuppetClientLayers = { MINI_WINDOWS: 2147483330 };
  windowObj.PuppetClientControlCatalogue = options.catalogue || [];

  const context = vm.createContext({
    window: windowObj,
    document,
    console: silentConsole,
    innerWidth: 1280,
    innerHeight: 720,
    requestAnimationFrame: windowObj.requestAnimationFrame,
    cancelAnimationFrame: windowObj.cancelAnimationFrame
  });
  for (const [file, name] of SOURCES) {
    vm.runInContext(read(file), context, { filename: name });
  }
  const manager = windowObj.PuppetClientMiniControls;
  const shared = windowObj.PuppetClientMiniShared;

  return {
    window: windowObj,
    document,
    manager,
    shared,
    store,
    puppeteer,
    panel,
    runtime,
    settings,
    records,
    sent,
    loads,
    openedFeatures,
    frames,
    get stored() { return JSON.parse(JSON.stringify(stored)); },
    get saves() { return saves; },
    setStored(value) { stored = JSON.parse(JSON.stringify(value)); },
    setPeer(next) {
      peer = next;
      for (const fn of [...selections]) fn(next ? JSON.parse(JSON.stringify(next)) : null);
      for (const fn of [...statuses]) fn(next ? JSON.parse(JSON.stringify(next)) : null);
    },
    emitSelection(next) {
      peer = next;
      for (const fn of [...selections]) fn(next ? JSON.parse(JSON.stringify(next)) : null);
    },
    emitStatus(next) {
      peer = next;
      for (const fn of [...statuses]) fn(next ? JSON.parse(JSON.stringify(next)) : null);
    },
    emitResponse(message) {
      for (const fn of [...responses]) fn(message);
    },
    listenerCounts() {
      return { responses: responses.size, selections: selections.size, statuses: statuses.size };
    },
    flushFrames() {
      const pending = frames.splice(0);
      for (const fn of pending) if (fn && !fn.cancelled) fn();
    }
  };
}

function windowsOf(env) {
  const layer = env.document.getElementById("pc-mini-layer");
  return layer ? layer.children : [];
}
function rootFor(env, id) {
  return windowsOf(env).find(root => root.dataset.control === id) || null;
}
function widgetInput(env, id, cls) {
  const root = rootFor(env, id);
  assert.ok(root, "window exists for " + id);
  const list = byClass(root, cls);
  assert.ok(list.length > 0, "widget exists: " + cls);
  return list[0];
}
function statusOf(env, id) {
  const root = rootFor(env, id);
  assert.ok(root);
  return byClass(root, "pc-mini-status")[0];
}

test("pin creates an independent synced window, re-pin is idempotent and status follows responses", () => {
  const env = createManagerEnv();
  env.manager.registerMini("demo", { title: "Demo", mini: DEMO_MINI() });
  assert.equal(env.manager.hasDefinition("demo"), true);
  assert.equal(env.manager.isPinned("demo"), false);
  const events = [];
  env.shared.subscribe("demo", event => events.push(event));

  assert.equal(env.manager.pin("demo"), true);
  assert.equal(env.manager.isPinned("demo"), true);
  assert.equal(windowsOf(env).length, 1);
  const root = rootFor(env, "demo");
  assert.equal(root.style.left, "24px");
  assert.equal(root.style.top, "24px");
  assert.equal(env.stored.demo.left, 24);
  assert.equal(env.stored.demo.top, 24);
  assert.equal(env.document.getElementById("pc-mini-layer").style.zIndex, "2147483330");
  assert.ok(env.document.getElementById("pc-mini-style"));

  const toggle = widgetInput(env, "demo", "pc-mini-toggle");
  const number = widgetInput(env, "demo", "pc-mini-number");
  toggle.checked = true;
  toggle.emit("change");
  assert.deepEqual(env.sent[0], {
    command: "demo.set", payload: { enabled: true, count: 0 }, participantId: "7", requestId: "r1"
  });
  assert.deepEqual(env.settings.get("demo:7").state, { enabled: true, count: 0 });
  assert.equal(events.some(event => event.source === "mini" && event.peerId === "7" &&
    event.state.enabled === true && event.state.count === 0), true,
  "mini apply publishes its state to workspace subscribers");

  // Workspace-to-mini updates refresh existing widgets without rebuilding the DOM.
  env.shared.publish("demo", "7", "workspace", { enabled: false, count: 5 });
  assert.equal(widgetInput(env, "demo", "pc-mini-toggle"), toggle, "widget node is reused");
  assert.equal(toggle.checked, false);
  assert.equal(number.value, "5");

  // A mini event is not echoed back into the mini itself.
  const beforeEventCount = events.length;
  env.shared.publish("demo", "7", "mini", { enabled: true, count: 9 });
  assert.equal(events.length, beforeEventCount + 1, "subscriber still receives the event");
  assert.equal(toggle.checked, false, "mini ignores source=mini sync events");

  // Re-pinning reuses the window, does not reset geometry or resend settings.
  const savesBefore = env.saves;
  const sendsBefore = env.sent.length;
  assert.equal(env.manager.pin("demo"), true);
  assert.equal(windowsOf(env).length, 1);
  assert.equal(rootFor(env, "demo"), root);
  assert.equal(root.style.left, "24px");
  assert.equal(env.sent.length, sendsBefore);
  assert.equal(env.saves, savesBefore);
  assert.equal(env.document.activeElement, root, "re-pin focuses the existing window");

  // Response status follows the last request for the selected peer.
  toggle.checked = true;
  toggle.emit("change");
  const status = statusOf(env, "demo");
  env.emitResponse({ from: "7", requestId: "r2", command: "demo.set", status: "ok" });
  assert.equal(status.textContent, "Applied.");
  assert.equal(status.hidden, false);
  toggle.checked = false;
  toggle.emit("change");
  env.emitResponse({ from: "7", requestId: "r3", command: "demo.set", status: "queued" });
  assert.equal(status.textContent, "Saved — pending delivery.");
  env.emitResponse({ from: "9", requestId: "r3", command: "demo.set", status: "error", error: { message: "wrong peer" } });
  assert.equal(status.textContent, "Saved — pending delivery.", "responses from other peers are ignored");
  env.emitResponse({ from: "7", requestId: "r3", command: "demo.set", status: "error", error: { message: "denied" } });
  assert.equal(status.textContent, "Not applied: denied");
});

test("multiple windows coexist, stack independently and unpin without touching siblings", () => {
  const env = createManagerEnv();
  env.manager.registerMini("alpha", { title: "Alpha", mini: DEMO_MINI() });
  env.manager.registerMini("beta", {
    title: "Beta",
    mini: {
      controls: [{ type: "button", label: "Ping", onClick(api) { api.send("beta.ping", {}); } }],
      read() { return {}; },
      apply() {}
    }
  });
  assert.equal(env.manager.pin("alpha"), true);
  assert.equal(env.manager.pin("beta"), true);
  assert.equal(windowsOf(env).length, 2);
  const alpha = rootFor(env, "alpha");
  const beta = rootFor(env, "beta");
  assert.notEqual(alpha, beta);
  assert.equal(alpha.style.left, "24px");
  assert.equal(beta.style.left, "54px", "new windows cascade so both are visible");
  assert.equal(alpha.style.zIndex, "1");
  assert.equal(beta.style.zIndex, "2");

  env.manager.pin("alpha");
  assert.equal(Number(alpha.style.zIndex) > Number(beta.style.zIndex), true, "re-pin raises stacking order");
  assert.equal(env.document.activeElement, alpha);

  // A button widget sends its command directly.
  const ping = byClass(beta, "pc-mini-button")[0];
  ping.click();
  assert.equal(env.sent[env.sent.length - 1].command, "beta.ping");
  assert.equal(env.manager.unpin("alpha"), true);
  assert.equal(rootFor(env, "alpha"), null);
  assert.equal(rootFor(env, "beta"), beta);
  assert.deepEqual(Object.keys(env.stored), ["beta"]);
  assert.equal(env.manager.isPinned("alpha"), false);
  assert.equal(env.manager.isPinned("beta"), true);

  assert.equal(env.manager.unpin("beta"), true);
  assert.equal(windowsOf(env).length, 0);
  assert.equal(env.document.getElementById("pc-mini-layer"), null, "last unpin removes the layer");
  assert.equal(env.document.getElementById("pc-mini-style"), null, "last unpin removes the style");
  assert.deepEqual(env.listenerCounts(), { responses: 0, selections: 0, statuses: 0 });
  assert.deepEqual(env.stored, {});
});

test("dragging commits an off-screen position once and persists only on drag end", () => {
  const env = createManagerEnv();
  env.manager.registerMini("demo", { title: "Demo", mini: DEMO_MINI() });
  env.manager.pin("demo");
  const root = rootFor(env, "demo");
  const handle = byClass(root, "pc-mini-handle")[0];
  const savesBefore = env.saves;

  handle.emit("pointerdown", { button: 0, pointerId: 1, isPrimary: true, clientX: 0, clientY: 0, target: handle });
  handle.emit("pointermove", { pointerId: 1, clientX: -1000, clientY: -2000, target: handle });
  handle.emit("pointermove", { pointerId: 1, clientX: -1200, clientY: -2100, target: handle });
  env.flushFrames();
  assert.equal(root.style.transform, "translate3d(-1200px, -2100px, 0)");
  assert.equal(env.saves, savesBefore, "movement does not persist");
  assert.deepEqual(env.stored.demo, { left: 24, top: 24 });

  handle.emit("pointerup", { pointerId: 1, clientX: -1200, clientY: -2100, target: handle });
  assert.equal(root.style.left, "-1176px");
  assert.equal(root.style.top, "-2076px");
  assert.equal(root.style.transform, "");
  assert.equal(env.saves, savesBefore + 1, "drag end persists once");
  assert.deepEqual(env.stored.demo, { left: -1176, top: -2076 },
    "fully off-screen negative coordinates are saved without clamping");

  // Second drag starts from the committed coordinates.
  handle.emit("pointerdown", { button: 0, pointerId: 2, clientX: 10, clientY: 10, target: handle });
  handle.emit("pointermove", { pointerId: 2, clientX: 60, clientY: -40, target: handle });
  env.flushFrames();
  handle.emit("pointerup", { pointerId: 2, clientX: 60, clientY: -40, target: handle });
  assert.deepEqual(env.stored.demo, { left: -1126, top: -2126 });
  assert.equal(env.manager.getMiniIds().includes("demo"), true);
});

test("restore restores exact off-screen positions, lazy loads aliases and falls back on failure", async () => {
  const env = createManagerEnv({
    pins: {
      "late": { left: -321, top: -45 },
      "text-overlay-watermark": { left: 500, top: -900 },
      "broken": { left: 10, top: 20 }
    },
    catalogue: [{ id: "broken", title: "Broken Feature", description: "Test" }],
    loadControl(bundleId, manager) {
      if (bundleId === "late") {
        manager.registerMini("late", {
          title: "Late",
          mini: { controls: [{ type: "toggle", key: "on", label: "On" }], read() { return { on: false }; }, apply() {} }
        });
        return Promise.resolve();
      }
      if (bundleId === "text-overlay") {
        manager.registerMini("text-overlay-watermark", {
          title: "Watermark",
          bundleId: "text-overlay",
          mini: { controls: [{ type: "toggle", key: "enabled", label: "Watermark" }], read() { return {}; }, apply() {} }
        });
        return Promise.resolve();
      }
      if (bundleId === "broken") return Promise.reject(new Error("network down"));
      return Promise.resolve();
    }
  });
  assert.equal(env.manager.handleRuntimeAttach(), true);
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(env.loads.slice(0, 3).sort(), ["broken", "late", "text-overlay"],
    "lazy restore loads real bundle ids and maps watermark to its bundle");
  const late = rootFor(env, "late");
  const watermark = rootFor(env, "text-overlay-watermark");
  const broken = rootFor(env, "broken");
  assert.ok(late);
  assert.ok(watermark);
  assert.ok(broken);
  assert.equal(late.style.left, "-321px");
  assert.equal(late.style.top, "-45px");
  assert.equal(watermark.style.left, "500px");
  assert.equal(watermark.style.top, "-900px");
  assert.equal(broken.getAttribute("aria-label"), "Broken Feature quick controls");
  const error = byClass(broken, "pc-mini-error")[0];
  assert.ok(error && /could not load/i.test(error.textContent));
  assert.ok(byClass(broken, "pc-mini-open")[0]);
  assert.ok(byClass(broken, "pc-mini-unpin")[0]);
  assert.equal(env.loads.filter(id => id === "broken").length, 1, "failed load does not retry in a loop");

  // Attach again is idempotent and does not duplicate windows or reload.
  const loadCount = env.loads.length;
  env.manager.handleRuntimeAttach();
  assert.equal(windowsOf(env).length, 3);
  assert.equal(env.loads.length, loadCount);

  // Open full controls maps the watermark window to the Text Overlay workspace.
  byClass(watermark, "pc-mini-open")[0].click();
  assert.deepEqual(env.openedFeatures, ["control"]);
  assert.deepEqual(env.panel.opened, ["text-overlay"]);

  // Unpin the failed window; its saved position and root are removed.
  byClass(broken, "pc-mini-unpin")[0].click();
  assert.equal(rootFor(env, "broken"), null);
  assert.equal(Object.prototype.hasOwnProperty.call(env.stored, "broken"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(env.stored, "late"), true);

  // Detach destroys live windows without erasing persisted pins.
  assert.equal(env.manager.handleRuntimeDetach(), true);
  assert.equal(windowsOf(env).length, 0);
  assert.equal(env.document.getElementById("pc-mini-layer"), null);
  assert.equal(env.document.getElementById("pc-mini-style"), null);
  assert.deepEqual(env.listenerCounts(), { responses: 0, selections: 0, statuses: 0 });
  assert.deepEqual(env.stored, {
    "late": { left: -321, top: -45 },
    "text-overlay-watermark": { left: 500, top: -900 }
  });
  assert.equal(env.manager.isPinned("late"), false, "live pins are cleared on detach");

  // Re-attach restores the persisted pins at their exact positions.
  env.manager.handleRuntimeAttach();
  const restoredLate = rootFor(env, "late");
  const restoredWatermark = rootFor(env, "text-overlay-watermark");
  assert.ok(restoredLate);
  assert.ok(restoredWatermark);
  assert.equal(restoredLate.style.left, "-321px");
  assert.equal(restoredWatermark.style.left, "500px");
  assert.equal(restoredWatermark.style.top, "-900px");
  assert.equal(env.manager.isPinned("late"), true);
});

test("peer states, disabled widgets, suppression and reconnect restoration", () => {
  const env = createManagerEnv({ peer: null });
  env.manager.registerMini("demo", { title: "Demo", mini: DEMO_MINI() });
  env.manager.pin("demo");
  const toggle = widgetInput(env, "demo", "pc-mini-toggle");
  const status = statusOf(env, "demo");
  assert.equal(status.textContent, "No Puppet selected");
  assert.equal(toggle.disabled, true);

  env.setPeer({ id: "7", label: "Puppet", bonded: false, metadata: {} });
  assert.equal(status.textContent, "Tether not verified");
  assert.equal(toggle.disabled, true);
  env.setPeer({ id: "7", label: "Puppet", bonded: true, metadata: {} });
  assert.equal(status.textContent, "");
  assert.equal(status.hidden, true);
  assert.equal(toggle.disabled, false);

  // While unbonded the manager refuses to send even if a change is dispatched.
  env.emitSelection({ id: "7", label: "Puppet", bonded: false, metadata: {} });
  toggle.checked = true;
  toggle.emit("change");
  assert.equal(env.sent.length, 0);
  assert.equal(status.textContent, "Tether not verified");

  env.setPeer({ id: "7", label: "Puppet", bonded: true, metadata: {} });
  const layer = env.document.getElementById("pc-mini-layer");
  env.manager.setSuppressed(true);
  assert.equal(layer.hidden, true);
  assert.equal(layer.style.display, "none");
  assert.equal(env.manager.isPinned("demo"), true, "suppression does not unpin");
  assert.equal(env.saves > 0, true);
  env.manager.setSuppressed(false);
  assert.equal(layer.hidden, false);
  assert.equal(layer.style.display, "");

  const root = rootFor(env, "demo");
  assert.ok(root);
  env.manager.handleRuntimeDetach();
  assert.equal(env.document.getElementById("pc-mini-layer"), null);
  assert.equal(env.manager.isPinned("demo"), false);
  assert.deepEqual(Object.keys(env.stored), ["demo"], "persisted pins survive detach");
  env.manager.handleRuntimeAttach();
  assert.ok(rootFor(env, "demo"), "reconnect restores the pinned window");
});

test("custom renderers publish state, receive workspace sync and clean up listeners", () => {
  const env = createManagerEnv();
  let cleanups = 0;
  let syncCalls = 0;
  let peerCalls = 0;
  let lastSyncState = null;
  env.manager.registerMini("custom", {
    title: "Custom",
    mini: {
      custom(api, host) {
        const button = env.document.createElement("button");
        button.className = "custom-action";
        button.textContent = "Set";
        button.addEventListener("click", () => {
          api.send("custom.set", { mode: "b" });
          api.publish({ mode: "b", peer: api.peerId });
        });
        host.appendChild(button);
        api.onSync(event => {
          syncCalls += 1;
          lastSyncState = event.state;
        });
        api.onPeerChange(() => { peerCalls += 1; });
        return () => { cleanups += 1; };
      }
    }
  });
  const events = [];
  env.shared.subscribe("custom", event => events.push(event));
  env.manager.pin("custom");
  const root = rootFor(env, "custom");
  const customButton = byClass(root, "custom-action")[0];
  assert.ok(customButton);
  customButton.click();
  assert.deepEqual(env.sent[env.sent.length - 1].payload, { mode: "b" });
  assert.equal(events.some(event => event.source === "mini" && event.state.mode === "b"), true);

  env.shared.publish("custom", "7", "workspace", { mode: "c" });
  assert.equal(syncCalls, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(lastSyncState)), { mode: "c" });

  // Participant metadata-only updates should refresh custom renderers (for
  // example capability or presence snapshots). This guards the peer listener.
  env.emitStatus({ id: "7", label: "Puppet", bonded: true, metadata: { capabilities: { lock: false } } });
  assert.equal(peerCalls > 0, true, "custom renderer sees participant presence changes");

  env.manager.unpin("custom");
  assert.equal(cleanups, 1);
  const before = syncCalls;
  env.shared.publish("custom", "7", "workspace", { mode: "d" });
  assert.equal(syncCalls, before, "unpin removes the sync listener");
});

test("mini runtime modules contain no timers, observers or global listeners", () => {
  for (const [file] of SOURCES) {
    const source = read(file);
    assert.equal(/\bsetTimeout\b|\bsetInterval\b/.test(source), false, file + " must not use timers");
    assert.equal(/\b(?:MutationObserver|ResizeObserver|IntersectionObserver)\b/.test(source), false, file + " must not use observers");
    assert.equal(/\b(?:document|window)\.addEventListener\b/.test(source), false, file + " must not add global listeners");
    assert.equal(/\binnerHTML\b/.test(source), false, file + " must not use innerHTML");
    assert.equal(/\beval\s*\(/.test(source), false, file + " must not use eval");
    assert.equal(source.includes("new Function"), false, file + " must not use new Function");
  }
});
