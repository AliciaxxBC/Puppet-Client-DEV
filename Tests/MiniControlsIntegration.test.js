"use strict";

// Integration coverage for Pinned Mini Controls with the real Control Panel,
// real shared/manager/UI modules and real feature workspaces.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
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
  replaceChildren(...nodes) {
    for (const child of [...this.children]) this.removeChild(child);
    for (const node of nodes) this.appendChild(node);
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
function buttonsByText(node, text) {
  return findAll(node, el => el.tagName === "BUTTON" && String(el.textContent || "").includes(text));
}

function createPanelEnv(options = {}) {
  const document = createDom();
  const windowObj = {
    document,
    console: silentConsole,
    innerWidth: 1280,
    innerHeight: 720
  };
  windowObj.window = windowObj;
  windowObj.addEventListener = () => {};
  windowObj.removeEventListener = () => {};
  windowObj.requestAnimationFrame = fn => { const id = 1; if (typeof fn === "function") fn(); return id; };
  windowObj.cancelAnimationFrame = () => {};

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
  const responses = new Set();
  const selections = new Set();
  const statuses = new Set();
  const features = [];
  let requestSeq = 0;

  const settingKey = (controlId, participantId) => String(controlId) + ":" + String(participantId);
  const readSettings = (controlId, participantId) => {
    const saved = JSON.parse(JSON.stringify(settings.get(settingKey(controlId, participantId)) || {}));
    const record = records.get(settingKey(controlId, participantId));
    if (record) {
      saved.state = JSON.parse(JSON.stringify(record.payload));
      saved.controlStatus = record.status;
    }
    return saved;
  };

  const puppeteer = {
    getSelectedParticipant() { return peer ? JSON.parse(JSON.stringify(peer)) : null; },
    getControlSetting(controlId, key, fallback, participantId) {
      const pid = participantId != null ? String(participantId) : (peer ? String(peer.id) : null);
      if (!pid) return fallback;
      const data = readSettings(controlId, pid);
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : fallback;
    },
    setControlSetting(controlId, key, value, participantId) {
      const pid = participantId != null ? String(participantId) : (peer ? String(peer.id) : null);
      if (!pid) throw new Error("Select a participant before saving control settings.");
      const k = settingKey(controlId, pid);
      const current = settings.get(k) || {};
      current[key] = JSON.parse(JSON.stringify(value));
      settings.set(k, current);
      return value;
    },
    getControlState(controlId, participantId) {
      const pid = participantId != null ? String(participantId) : (peer ? String(peer.id) : null);
      const record = records.get(settingKey(controlId, pid));
      return record ? JSON.parse(JSON.stringify(record)) : null;
    },
    getControlStatus(controlId, participantId) {
      const pid = participantId != null ? String(participantId) : (peer ? String(peer.id) : null);
      const record = records.get(settingKey(controlId, pid));
      return record
        ? { status: record.status || "confirmed", label: "Confirmed", enabled: record.enabled === true, revision: record.revision || 0, applied: true, error: null }
        : { status: "none", label: "Not set", enabled: false, revision: 0, applied: false, error: null };
    },
    sendCommand(command, payload, participantId) {
      if (!peer || peer.bonded !== true) throw new Error("Tether is not verified.");
      const requestId = "r" + (++requestSeq);
      sent.push({ command, payload: JSON.parse(JSON.stringify(payload)), participantId: participantId != null ? String(participantId) : null, requestId });
      return requestId;
    },
    onResponse(fn) { responses.add(fn); return () => responses.delete(fn); },
    onSelectionChange(fn) { selections.add(fn); return () => selections.delete(fn); },
    onParticipantStatus(fn) { statuses.add(fn); return () => statuses.delete(fn); },
    registerFeature(def) {
      features.push(def);
      return () => {};
    },
    openFeature(id) {
      return options.openFeatureResult === undefined ? true : options.openFeatureResult;
    }
  };
  const runtime = {
    loadControl() { return Promise.resolve(); },
    preloadControl() {}
  };
  windowObj.PuppetClientPuppeteer = puppeteer;
  windowObj.PuppetClientAccountStore = store;
  windowObj.PuppetClientRuntime = runtime;
  windowObj.PuppetClientLayers = { MINI_WINDOWS: 2147483330 };
  windowObj.PuppetClientControlCatalogue = [];
  windowObj.PuppetClientCompat = { setFeatureStatus() {} };
  windowObj.PuppetClientHealth = { logSummary() {} };

  const context = vm.createContext({
    window: windowObj,
    document,
    console: silentConsole,
    innerWidth: 1280,
    innerHeight: 720,
    requestAnimationFrame: windowObj.requestAnimationFrame,
    cancelAnimationFrame: windowObj.cancelAnimationFrame,
    setTimeout,
    clearTimeout
  });
  for (const file of [
    "Features/Mini-Controls-Shared.js",
    "Features/Mini-Controls-Drag.js",
    "Features/Mini-Controls-UI.js",
    "Features/Mini-Controls.js",
    "UI/Control-Panel.js"
  ]) {
    vm.runInContext(read(file), context, { filename: file });
  }
  const manager = windowObj.PuppetClientMiniControls;
  const shared = windowObj.PuppetClientMiniShared;
  const panel = windowObj.PuppetClientControlPanel;
  assert.ok(manager && panel, "mini manager and control panel loaded");

  const apiRef = {
    getSelectedParticipant() { return peer ? JSON.parse(JSON.stringify(peer)) : null; },
    getParticipants() { return peer ? [JSON.parse(JSON.stringify(peer))] : []; },
    sendCommand(command, payload, participantId) {
      return puppeteer.sendCommand(command, payload, participantId != null ? participantId : (peer && peer.id));
    },
    getControlSetting(controlId, key, fallback, participantId) {
      return puppeteer.getControlSetting(controlId, key, fallback, participantId);
    },
    setControlSetting(controlId, key, value, participantId) {
      return puppeteer.setControlSetting(controlId, key, value, participantId);
    },
    getControlState(controlId, participantId) { return puppeteer.getControlState(controlId, participantId); },
    getControlStatus(controlId, participantId) { return puppeteer.getControlStatus(controlId, participantId); },
    getSetting(key, fallback, participantId) {
      return puppeteer.getControlSetting("control", key, fallback, participantId);
    },
    setSetting(key, value, participantId) {
      return puppeteer.setControlSetting("control", key, value, participantId);
    },
    getLibrary() { return { items: [] }; },
    setLibrary(value) { return value; },
    onResponse(fn) { return puppeteer.onResponse(fn); },
    onSelectionChange(fn) { return puppeteer.onSelectionChange(fn); },
    onParticipantStatus(fn) { return puppeteer.onParticipantStatus(fn); },
    setStatus() {}
  };

  // The Control Panel registers its own feature; mount it into a workspace.
  const feature = features.find(item => item.id === "control");
  assert.ok(feature, "Control Panel registered the control feature");
  const panelWorkspace = new FakeElement("section", document);
  document.body.appendChild(panelWorkspace);
  const unmountPanel = feature.mount(apiRef, panelWorkspace);

  return {
    window: windowObj,
    document,
    context,
    manager,
    shared,
    panel,
    puppeteer,
    store,
    apiRef,
    panelWorkspace,
    settings,
    records,
    sent,
    get stored() { return JSON.parse(JSON.stringify(stored)); },
    get saves() { return saves; },
    unmountPanel,
    runFile(relative) {
      vm.runInContext(read(relative), context, { filename: relative });
    },
    emitResponse(message) {
      for (const fn of [...responses]) fn(message);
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
function pinButtonOf(env) {
  const list = byClass(env.panelWorkspace, "pc-control-pin");
  assert.equal(list.length, 1, "one pin button exists in the detail header");
  return list[0];
}

test("Control Panel pin button pins, reuses and unpins; setSetting publishes workspace state", () => {
  const env = createPanelEnv();
  let cleanupCount = 0;
  let demoContext = null;
  env.panel.registerControl({
    id: "demo",
    title: "Demo",
    description: "Demo control",
    keywords: ["demo"],
    mini: {
      title: "Demo",
      read(api) { return api.get("state", { enabled: false }); },
      apply(api, nextState) {
        api.set("state", nextState);
        api.send("demo.set", nextState);
      },
      controls: [{ type: "toggle", key: "enabled", label: "Enabled" }]
    },
    mount(context, host) {
      demoContext = context;
      const label = env.document.createElement("p");
      label.className = "demo-mount";
      label.textContent = "Mounted demo";
      host.appendChild(label);
      return () => { cleanupCount += 1; };
    }
  });
  assert.equal(env.manager.hasDefinition("demo"), true, "registerControl forwards the mini definition");
  assert.equal(env.manager.isPinned("demo"), false);

  env.panel.open("demo");
  const pinButton = pinButtonOf(env);
  assert.equal(pinButton.hidden, false, "pin button is visible for a control with a mini");
  assert.equal(pinButton.getAttribute("aria-pressed"), "false");
  assert.equal(pinButton.textContent, "Pin quick controls");
  assert.ok(byClass(env.panelWorkspace, "demo-mount").length === 1);

  pinButton.click();
  assert.equal(env.manager.isPinned("demo"), true);
  assert.equal(windowsOf(env).length, 1);
  assert.equal(pinButton.getAttribute("aria-pressed"), "true");
  assert.equal(pinButton.textContent, "Pinned");
  assert.ok(env.stored.demo);
  const firstWindow = rootFor(env, "demo");
  assert.ok(firstWindow);

  // Clicking again brings the existing window forward without duplication.
  pinButton.click();
  assert.equal(windowsOf(env).length, 1);
  assert.equal(rootFor(env, "demo"), firstWindow);
  assert.equal(pinButton.getAttribute("aria-pressed"), "true");

  // setSetting publishes state and confirmedState; other keys stay local.
  const events = [];
  env.shared.subscribe("demo", event => events.push(event));
  demoContext.setSetting("state", { enabled: true }, "7");
  assert.equal(events.length, 1);
  assert.equal(events[0].source, "workspace");
  assert.equal(events[0].peerId, "7");
  assert.deepEqual(JSON.parse(JSON.stringify(events[0].state)), { enabled: true });
  demoContext.setSetting("confirmedState", { enabled: false }, "7");
  assert.equal(events.length, 2);
  assert.equal(events[1].state.enabled, false);
  demoContext.setSetting("draft", { note: 1 }, "7");
  assert.equal(events.length, 2, "unrelated settings keys are not broadcast");
  assert.equal(demoContext.publishControlChange({ enabled: true, source: "explicit" }, "7"), true);
  assert.equal(events.length, 3);
  assert.equal(events[2].state.source, "explicit");

  // Mini toggle drives the real settings/command path.
  const toggle = widgetInput(env, "demo", "pc-mini-toggle");
  toggle.checked = true;
  toggle.emit("change");
  assert.deepEqual(env.sent[env.sent.length - 1].command, "demo.set");
  assert.equal(env.settings.get("demo:7").state.enabled, true);

  // Unpin from the mini window updates the pin button and cleans up the mount.
  byClass(firstWindow, "pc-mini-unpin")[0].click();
  assert.equal(env.manager.isPinned("demo"), false);
  assert.equal(rootFor(env, "demo"), null);
  assert.equal(pinButton.getAttribute("aria-pressed"), "false");
  assert.equal(pinButton.textContent, "Pin quick controls");

  env.panel.stop();
  assert.equal(cleanupCount, 1, "panel stop cleans up the open control workspace");
});

test("real Luck and Interface Control minis share state with workspaces and send real commands", () => {
  const env = createPanelEnv();
  env.runFile("Features/Controls/Luck.js");
  assert.ok(env.panel.getMiniDefinition("luck"), "Luck mini is registered through the panel");
  env.panel.open("luck");
  const workspace = env.panelWorkspace;

  // Workspace edit publishes state; the mini reflects it.
  env.manager.pin("luck");
  const workspaceToggle = byClass(workspace, "pc-toggle")[0];
  const workspaceNumber = byClass(workspace, "pc-luck-input")[0];
  assert.ok(workspaceToggle && workspaceNumber);
  workspaceToggle.checked = true;
  workspaceToggle.emit("change");
  assert.deepEqual(env.sent[env.sent.length - 1].payload, { enabled: true, luck: 0 });
  let miniToggle = widgetInput(env, "luck", "pc-mini-toggle");
  const miniNumber = widgetInput(env, "luck", "pc-mini-number");
  assert.equal(miniToggle.checked, true, "workspace change reaches the pinned mini");
  assert.equal(miniNumber.value, "0");

  workspaceNumber.value = "25";
  workspaceNumber.emit("change");
  assert.deepEqual(JSON.parse(JSON.stringify(env.sent[env.sent.length - 1].payload)), { enabled: true, luck: 25 });
  assert.equal(miniNumber.value, "25", "workspace number change reaches the mini");

  // Mini change applies through the real luck.set command and updates the workspace.
  miniToggle.checked = false;
  miniToggle.emit("change");
  assert.deepEqual(JSON.parse(JSON.stringify(env.sent[env.sent.length - 1].payload)), { enabled: false, luck: 25 });
  assert.equal(env.settings.get("luck:7").state.enabled, false);
  assert.equal(workspaceToggle.checked, false, "mini change reaches the full workspace");
  assert.equal(workspaceNumber.value, "25");

  // Interface Control mini uses the shared sanitizer, full payload and `when` rule.
  env.runFile("Features/Visual-Effects-Shared.js");
  env.runFile("Features/Visual-Effects-UI.js");
  env.runFile("Features/Input-Scrambler-Shared.js");
  env.runFile("Features/Chat-Scrambler-Shared.js");
  env.runFile("Features/Text-Pulses-Shared.js");
  env.runFile("Features/Interface-Control-Shared.js");
  env.runFile("Features/Controls/Interface-Control.js");
  assert.ok(env.panel.getMiniDefinition("interface-control"));
  env.manager.pin("interface-control");
  const ifaceRoot = rootFor(env, "interface-control");
  let ifaceToggles = byClass(ifaceRoot, "pc-mini-toggle");
  assert.equal(ifaceToggles.length, 4);
  assert.equal(ifaceToggles[3].checked, false);
  assert.equal(findAll(ifaceRoot, el => String(el.className || "").includes("pc-mini-toggle-row")).length, 4);
  const selfRow = findAll(ifaceRoot, el => String(el.className || "").split(/\s+/).includes("pc-mini-toggle-row"))[3];
  assert.equal(selfRow.hidden, true, "Also Block Self is hidden until interaction blocking is on");
  ifaceToggles[2].checked = true;
  ifaceToggles[2].emit("change");
  const interfacePayload = env.sent[env.sent.length - 1];
  assert.equal(interfacePayload.command, "interface-control.set");
  assert.deepEqual(JSON.parse(JSON.stringify(interfacePayload.payload)), {
    blockLeaving: false, blockWardrobe: false, blockPlayerInteraction: true, blockSelf: false
  });
  const selfRowAfter = findAll(ifaceRoot, el => String(el.className || "").split(/\s+/).includes("pc-mini-toggle-row"))[3];
  assert.equal(selfRowAfter.hidden, false, "Also Block Self appears when interaction blocking is enabled");
  ifaceToggles = byClass(ifaceRoot, "pc-mini-toggle");
  ifaceToggles[3].checked = true;
  ifaceToggles[3].emit("change");
  assert.deepEqual(JSON.parse(JSON.stringify(env.sent[env.sent.length - 1].payload)), {
    blockLeaving: false, blockWardrobe: false, blockPlayerInteraction: true, blockSelf: true
  });
});

test("Blindness mini preserves an active timer and sends timer null when both visuals are off", () => {
  const env = createPanelEnv();
  const timer = { enabled: true, id: "timer-1", durationMs: 60000, preset: "classic", style: { blur: true } };
  env.records.set("blindness:7", {
    controlId: "blindness",
    enabled: true,
    status: "confirmed",
    revision: 4,
    payload: {
      blurEnabled: true,
      blackoutEnabled: true,
      blurCoverage: "both",
      blackoutCoverage: "both",
      blurStrength: 40,
      blackoutOpacity: 80,
      timer,
      timerState: { status: "active", timerId: "timer-1" }
    }
  });
  env.runFile("Features/Controls/Blindness.js");
  assert.ok(env.panel.getMiniDefinition("blindness"));
  env.manager.pin("blindness");
  const root = rootFor(env, "blindness");
  const toggles = byClass(root, "pc-mini-toggle");
  assert.equal(toggles.length, 2);
  assert.equal(toggles[0].checked, true);
  assert.equal(toggles[1].checked, true);

  // Turning off blur while blackout stays on keeps the active timer config.
  toggles[0].checked = false;
  toggles[0].emit("change");
  let last = env.sent[env.sent.length - 1];
  assert.equal(last.command, "blindness.set");
  assert.equal(last.payload.blurEnabled, false);
  assert.equal(last.payload.blackoutEnabled, true);
  assert.deepEqual(JSON.parse(JSON.stringify(last.payload.timer)), timer,
    "active timer is preserved when a visual effect remains enabled");
  assert.equal(last.payload.timerState, undefined,
    "visual payload never sends timerState");
  const saved = env.settings.get("blindness:7").state;
  assert.equal("timer" in saved, false, "saved visual state excludes timer");
  assert.equal("timerState" in saved, false);

  // Turning off the final visual effect cancels the timer.
  toggles[1].checked = false;
  toggles[1].emit("change");
  last = env.sent[env.sent.length - 1];
  assert.equal(last.payload.blurEnabled, false);
  assert.equal(last.payload.blackoutEnabled, false);
  assert.equal(last.payload.timer, null, "all visual effects off sends timer null");
});

test("Words and Type minis persist drafts, send real commands and publish state", () => {
  const env = createPanelEnv();
  env.runFile("Features/Controls/Words.js");
  env.runFile("Features/Controls/Type.js");
  assert.ok(env.panel.getMiniDefinition("words"));
  assert.ok(env.panel.getMiniDefinition("type"));

  const events = [];
  env.shared.subscribe("words", event => events.push(event));

  env.manager.pin("words");
  const wordsRoot = rootFor(env, "words");
  const limitInput = widgetInput(env, "words", "pc-mini-number");
  limitInput.value = "25";
  limitInput.emit("change");
  assert.deepEqual(JSON.parse(JSON.stringify(env.settings.get("words:7").draft)), { limit: 25 });
  assert.equal(events.some(event => event.source === "mini" && event.state.limit === 25), true);
  buttonsByText(wordsRoot, "Set allowance")[0].click();
  let last = env.sent[env.sent.length - 1];
  assert.equal(last.command, "words.set");
  assert.deepEqual(JSON.parse(JSON.stringify(last.payload)), { limit: 25 });
  buttonsByText(wordsRoot, "Clear counter")[0].click();
  last = env.sent[env.sent.length - 1];
  assert.equal(last.command, "words.clear");
  assert.deepEqual(JSON.parse(JSON.stringify(last.payload)), {});

  env.manager.pin("type");
  const typeRoot = rootFor(env, "type");
  const textInput = widgetInput(env, "type", "pc-mini-text");
  const repeats = widgetInput(env, "type", "pc-mini-number");
  textInput.value = "  Hello   there  ";
  textInput.emit("change");
  assert.equal(env.settings.get("type:7").draft.text, "  Hello   there  ");
  repeats.value = "3";
  repeats.emit("change");
  assert.equal(env.settings.get("type:7").draft.repetitions, 3);
  const typeToggles = byClass(typeRoot, "pc-mini-toggle");
  assert.equal(typeToggles.length, 2);
  typeToggles[0].checked = true;
  typeToggles[0].emit("change");
  assert.equal(env.settings.get("type:7").draft.blackout, true);
  buttonsByText(typeRoot, "Send task")[0].click();
  last = env.sent[env.sent.length - 1];
  assert.equal(last.command, "type.set");
  assert.deepEqual(JSON.parse(JSON.stringify(last.payload)), {
    text: "Hello there", repetitions: 3, blackout: true, strict: false
  });
  buttonsByText(typeRoot, "Clear task")[0].click();
  last = env.sent[env.sent.length - 1];
  assert.equal(last.command, "type.clear");
});

test("Text Overlay custom window and independent Watermark window register and operate", () => {
  const env = createPanelEnv();
  env.runFile("Features/Text-Overlay-Shared.js");
  env.runFile("Features/Controls/Text-Overlay.js");
  assert.ok(env.panel.getMiniDefinition("text-overlay"));
  assert.equal(typeof env.panel.getMiniDefinition("text-overlay").custom, "function");
  assert.equal(env.manager.hasDefinition("text-overlay-watermark"), true,
    "Watermark mini registers at module scope for lazy restoration");

  env.manager.pin("text-overlay");
  const overlayRoot = rootFor(env, "text-overlay");
  assert.ok(overlayRoot, "Text Overlay custom mini window is created");
  assert.equal(widgetInput(env, "text-overlay", "pc-mini-toggle").disabled, true);
  const overlayStatus = byClass(overlayRoot, "pc-mini-status")[0];
  assert.match(overlayStatus.textContent, /full workspace/i);

  // The mini sends a one-shot read; the reply clears the setup notice and enables controls.
  const SHARED = env.window.PuppetClientTextOverlayShared;
  const overlayGet = env.sent.find(item => item.command === "textOverlay.get");
  assert.ok(overlayGet, "Text Overlay mini performs a one-shot state read");
  const overlayState = SHARED.buildOverlayState([{ id: "m1", enabled: true, text: "Hello" }]);
  assert.equal(overlayState.overlays.length, 1);
  env.emitResponse({ from: "7", requestId: overlayGet.requestId, command: "textOverlay.get", status: "ok", result: overlayState });
  const loadedToggle = widgetInput(env, "text-overlay", "pc-mini-toggle");
  assert.equal(loadedToggle.disabled, false, "state read enables the message toggle");
  assert.equal(loadedToggle.checked, true);
  assert.equal(overlayStatus.textContent, "", "setup notice clears when overlays are known");
  loadedToggle.checked = false;
  loadedToggle.emit("change");
  assert.equal(env.sent[env.sent.length - 1].command, "textOverlay.set");
  env.emitResponse({ from: "7", requestId: env.sent[env.sent.length - 1].requestId, command: "textOverlay.set", status: "ok", result: { ...overlayState, overlays: overlayState.overlays.map(item => ({ ...item, enabled: false })) } });

  const watermark = SHARED.sanitiseWatermark({
    ...SHARED.watermarkDefaults(),
    enabled: true,
    text: "Puppet",
    opacity: 25,
    angle: 30
  });
  env.records.set("text-overlay-watermark:7", {
    controlId: "text-overlay-watermark",
    enabled: true,
    status: "confirmed",
    revision: 1,
    payload: watermark
  });
  env.manager.pin("text-overlay-watermark");
  const watermarkRoot = rootFor(env, "text-overlay-watermark");
  assert.ok(watermarkRoot);
  assert.equal(windowsOf(env).length, 2, "Messages and Watermark use separate windows");
  const toggle = widgetInput(env, "text-overlay-watermark", "pc-mini-toggle");
  const ranges = byClass(watermarkRoot, "pc-mini-range");
  assert.equal(ranges.length, 2, "opacity and angle quick sliders are present");
  assert.equal(toggle.checked, true);
  assert.equal(ranges[0].value, "25");
  assert.equal(ranges[1].value, "30");

  const events = [];
  env.shared.subscribe("text-overlay-watermark", event => events.push(event));
  toggle.checked = false;
  toggle.emit("change");
  const sent = env.sent[env.sent.length - 1];
  assert.equal(sent.command, "textOverlay.watermark.set");
  assert.equal(sent.payload.enabled, false);
  assert.equal(sent.payload.text, "Puppet");
  assert.equal(sent.payload.opacity, 25);
  const draft = env.settings.get("text-overlay-watermark:7").state;
  assert.equal(draft.enabled, false);

  // Simulate the Puppet confirmation updating the record and response.
  env.records.get("text-overlay-watermark:7").payload = sent.payload;
  const status = byClass(watermarkRoot, "pc-mini-status")[0];
  env.emitResponse({ from: "7", requestId: sent.requestId, command: "textOverlay.watermark.set", status: "ok" });
  assert.equal(status.textContent, "Applied.");
  assert.equal(events.some(event => event.source === "mini" && event.peerId === "7" && event.state.enabled === false), true,
    "confirmed watermark change publishes to workspace subscribers");
});

test("Watermark mini reads fresh Puppet state once when no local record exists", () => {
  const env = createPanelEnv();
  env.runFile("Features/Text-Overlay-Shared.js");
  env.runFile("Features/Controls/Text-Overlay.js");
  env.manager.pin("text-overlay-watermark");
  const root = rootFor(env, "text-overlay-watermark");
  assert.ok(root);
  const get = env.sent.find(item => item.command === "textOverlay.watermark.get");
  assert.ok(get, "Watermark mini performs a one-shot state read");
  const status = byClass(root, "pc-mini-status")[0];
  const toggle = widgetInput(env, "text-overlay-watermark", "pc-mini-toggle");
  assert.equal(toggle.disabled, true, "controls wait for the first state read");
  const SHARED = env.window.PuppetClientTextOverlayShared;
  const remote = SHARED.sanitiseWatermark({
    ...SHARED.watermarkDefaults(), enabled: true, text: "Puppet", opacity: 40, angle: -20
  });
  env.emitResponse({ from: "7", requestId: get.requestId, command: "textOverlay.watermark.get", status: "ok", result: remote });
  const ranges = byClass(root, "pc-mini-range");
  assert.equal(toggle.disabled, false, "state read enables the Watermark toggle");
  assert.equal(toggle.checked, true);
  assert.equal(ranges[0].value, "40");
  assert.equal(ranges[1].value, "-20");
  assert.equal(status.textContent, "", "read reply leaves no stale loading or setup notice");
  assert.equal(env.sent.filter(item => item.command === "textOverlay.watermark.get").length, 1,
    "the read is one-shot, not polled");
});

test("Orgasm Controller custom mini reads state once, clears loading status and sends config", () => {
  const env = createPanelEnv();
  env.runFile("Features/Orgasm-Controller-Shared.js");
  env.runFile("Features/Controls/Orgasm-Controller.js");
  assert.ok(env.panel.getMiniDefinition("orgasm-controller"));
  env.manager.pin("orgasm-controller");
  const root = rootFor(env, "orgasm-controller");
  assert.ok(root);
  const get = env.sent.find(item => item.command === "orgasmController.get");
  assert.ok(get, "Orgasm mini performs a one-shot get");
  const status = byClass(root, "pc-mini-status")[0];
  assert.match(status.textContent, /Loading Puppet state/);
  const toggles = byClass(root, "pc-mini-toggle");
  assert.equal(toggles.length, 2);
  assert.equal(toggles[0].disabled, true, "controls wait for confirmed state");
  env.emitResponse({
    from: "7", requestId: get.requestId, command: "orgasmController.get", status: "ok",
    result: { lockEnabled: true, permissionMode: "ask-puppet", timer: { enabled: false, intervalMs: 60000, status: "stopped" } }
  });
  assert.equal(status.textContent, "", "loading status clears after a successful get");
  assert.equal(toggles[0].checked, true);
  assert.equal(toggles[0].disabled, false);
  assert.equal(env.sent.filter(item => item.command === "orgasmController.get").length, 1, "get is not repeated");
  toggles[0].checked = false;
  toggles[0].emit("change");
  const sent = env.sent[env.sent.length - 1];
  assert.equal(sent.command, "orgasmController.set");
  assert.equal(sent.payload.lockEnabled, false);
  assert.equal(sent.payload.permissionMode, "ask-puppet");
  env.emitResponse({ from: "7", requestId: sent.requestId, command: "orgasmController.set", status: "ok", result: sent.payload });
  assert.equal(status.textContent, "Applied.");
});

test("Position Controller custom mini reads state once and sends lock changes", () => {
  const env = createPanelEnv();
  env.runFile("Features/Position-Controller-Shared.js");
  env.runFile("Features/Position-Icons.js");
  env.runFile("Features/Controls/Position-Controller.js");
  assert.ok(env.panel.getMiniDefinition("position-controller"));
  env.manager.pin("position-controller");
  const root = rootFor(env, "position-controller");
  assert.ok(root);
  const get = env.sent.find(item => item.command === "positionController.get");
  assert.ok(get, "Position mini performs a one-shot get");
  const lock = widgetInput(env, "position-controller", "pc-mini-toggle");
  assert.equal(lock.disabled, true, "lock waits for confirmed state");
  env.emitResponse({
    from: "7", requestId: get.requestId, command: "positionController.get", status: "ok",
    result: {
      controlId: "position-controller", upperPose: "Yoked", lowerPose: "Kneel", fullPose: null,
      lockEnabled: false, revision: 2,
      capabilities: { ready: true, poseApi: true, availabilityApi: true, categoryApi: true, lockEnforcement: true }
    }
  });
  assert.equal(lock.disabled, false, "state read enables position controls");
  assert.equal(lock.checked, false);
  assert.equal(env.sent.filter(item => item.command === "positionController.get").length, 1, "get is not repeated");
  lock.checked = true;
  lock.emit("change");
  const sent = env.sent[env.sent.length - 1];
  assert.equal(sent.command, "positionController.set");
  assert.deepEqual(JSON.parse(JSON.stringify(sent.payload)), { lockEnabled: true });
  env.emitResponse({ from: "7", requestId: sent.requestId, command: "positionController.set", status: "ok", result: { ...sent.payload } });
  const status = byClass(root, "pc-mini-status")[0];
  assert.equal(status.textContent, "Applied.");
});
