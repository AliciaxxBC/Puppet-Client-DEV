"use strict";

// Focused interface and mini-control audit coverage for Perception:
// - catalogue, workspace and mini metadata expose only Clothing and Restraint
//   Perception (no obsolete Both option anywhere in Perception UI/state code);
// - workspace <-> mini shared-bus state sync, independence and simultaneous
//   activation, persistence, legacy both handling and mini-state safety;
// - blocked Leave Room / Wardrobe-Change Clothes / Kneel buttons remain
//   visually normal white locally (attributes, children, handlers, icon/text
//   layout and tooltips preserved) while real blocked/limited states and
//   Interface Control restrictions stay enforced, with immediate cleanup.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };
const plain = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));

function camelDataKey(name) {
  return String(name).replace(/^data-/, "").replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
}

function stripComments(source) {
  return String(source)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
}

// Minimal DOM node covering the APIs used by the Perception workspace,
// Visual-Effects-UI helpers and Interface Control marker styles.
class FakeNode {
  constructor(tag, doc) {
    this.nodeType = 1;
    this.tagName = String(tag || "").toUpperCase();
    this.ownerDocument = doc || null;
    this.parentNode = null;
    this.childNodes = [];
    this.attributes = new Map();
    this.dataset = {};
    this.listeners = new Map();
    this.style = {};
    this.className = "";
    this._text = "";
    this.id = "";
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.value = "";
    this.type = "";
    this.offsetWidth = 0;
    this.offsetHeight = 0;
    const self = this;
    this.classList = {
      contains(name) {
        return String(self.className || "").split(/\s+/).filter(Boolean).includes(String(name));
      },
      add(...names) {
        const set = new Set(String(self.className || "").split(/\s+/).filter(Boolean));
        for (const name of names) set.add(String(name));
        self.className = [...set].join(" ");
      },
      remove(...names) {
        const set = new Set(String(self.className || "").split(/\s+/).filter(Boolean));
        for (const name of names) set.delete(String(name));
        self.className = [...set].join(" ");
      }
    };
  }
  get children() { return this.childNodes.filter(node => node.nodeType === 1); }
  get textContent() {
    let text = this._text;
    for (const child of this.childNodes) text += child.textContent;
    return text;
  }
  set textContent(value) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    this._text = String(value == null ? "" : value);
  }
  setAttribute(name, value) {
    const key = String(name);
    const text = String(value);
    this.attributes.set(key, text);
    if (key === "id") this.id = text;
    if (key === "class") this.className = text;
    if (key.startsWith("data-")) this.dataset[camelDataKey(key)] = text;
  }
  getAttribute(name) {
    const key = String(name);
    if (key === "id") return this.id || null;
    if (key === "class") return this.className || null;
    if (this.attributes.has(key)) return this.attributes.get(key);
    if (key.startsWith("data-")) {
      const dataKey = camelDataKey(key);
      if (Object.prototype.hasOwnProperty.call(this.dataset, dataKey) && this.dataset[dataKey] !== undefined) {
        return String(this.dataset[dataKey]);
      }
    }
    return null;
  }
  hasAttribute(name) { return this.getAttribute(name) !== null; }
  removeAttribute(name) {
    const key = String(name);
    this.attributes.delete(key);
    if (key === "id") this.id = "";
    if (key === "class") this.className = "";
    if (key.startsWith("data-")) delete this.dataset[camelDataKey(key)];
  }
  appendChild(node) {
    if (!node) return node;
    if (typeof node === "string") {
      const text = new FakeNode("#text", this.ownerDocument);
      text.nodeType = 3;
      text._text = node;
      return this.appendChild(text);
    }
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
      this.appendChild(node);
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
    if (typeof handler !== "function") return;
    const list = this.listeners.get(type) || [];
    list.push(handler);
    this.listeners.set(type, list);
  }
  removeEventListener(type, handler) {
    const list = this.listeners.get(type) || [];
    this.listeners.set(type, list.filter(item => item !== handler));
  }
  emit(type, extra) {
    const event = {
      type, target: this, currentTarget: this, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      ...(extra || {})
    };
    for (const handler of [...(this.listeners.get(type) || [])]) handler.call(this, event);
    return event;
  }
  click() {
    if (this.disabled) return;
    this.emit("click");
  }
}

class FakeDocument {
  constructor() {
    this.documentElement = new FakeNode("html", this);
    this.head = new FakeNode("head", this);
    this.body = new FakeNode("body", this);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
  }
  createElement(tag) { return new FakeNode(tag, this); }
  createTextNode(text) {
    const node = new FakeNode("#text", this);
    node.nodeType = 3;
    node._text = String(text == null ? "" : text);
    return node;
  }
  getElementById(id) {
    const want = String(id);
    const visit = node => {
      if (node.nodeType !== 1) return null;
      if (node.id === want) return node;
      for (const child of node.children) {
        const found = visit(child);
        if (found) return found;
      }
      return null;
    };
    return visit(this.documentElement);
  }
}

function walk(node, visit) {
  if (!node || node.nodeType !== 1) return;
  visit(node);
  for (const child of node.children) walk(child, visit);
}
function byClass(node, className) {
  const found = [];
  walk(node, item => { if (item.classList.contains(className)) found.push(item); });
  return found;
}
function byAttribute(node, name, value) {
  const found = [];
  walk(node, item => { if (item.getAttribute(name) === value) found.push(item); });
  return found;
}

function loadWorkspaceEnv() {
  const document = new FakeDocument();
  const windowObj = { console: silentConsole, document };
  windowObj.window = windowObj;
  const registrations = [];
  windowObj.PuppetClientControlPanel = {
    registerControl(definition) {
      registrations.push(definition);
      return () => {};
    }
  };
  const context = vm.createContext({
    window: windowObj, document, console: silentConsole, setTimeout, clearTimeout
  });
  for (const file of [
    "Features/Mini-Controls-Shared.js",
    "Features/Visual-Effects-UI.js",
    "Features/Perception-Shared.js",
    "Features/Controls/Perception.js"
  ]) {
    vm.runInContext(read(file), context, { filename: file });
  }
  assert.equal(registrations.length, 1, "Perception registers one control definition");
  return {
    window: windowObj, document, context, registrations,
    definition: registrations[0],
    shared: windowObj.PuppetClientMiniShared,
    SHARED: windowObj.PuppetClientPerceptionShared
  };
}

function makeWorkspaceContext(selected, options = {}) {
  const ctx = {
    selected,
    settings: options.settings || {},
    controlStates: options.controlStates || {},
    sent: [],
    responseListeners: [],
    selectionListeners: [],
    statusListeners: [],
    nextRequestId: 1,
    getSelectedParticipant() { return ctx.selected; },
    getParticipants() { return ctx.selected ? [ctx.selected] : []; },
    sendCommand(command, payload, participantId) {
      const requestId = ctx.nextRequestId++;
      ctx.sent.push({ command, payload: plain(payload), participantId, requestId });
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
      const per = ctx.settings[participantId];
      if (per && Object.prototype.hasOwnProperty.call(per, key)) return plain(per[key]);
      return fallback;
    },
    setSetting(key, value, participantId) {
      if (!ctx.settings[participantId]) ctx.settings[participantId] = {};
      ctx.settings[participantId][key] = plain(value);
    },
    getControlState(controlId, participantId) { return ctx.controlStates[participantId] || null; },
    getControlStatus() { return null; }
  };
  return ctx;
}

function mountWorkspace(env, ctx) {
  const workspace = env.document.createElement("div");
  const cleanup = env.definition.mount(ctx, workspace);
  return { workspace, cleanup, root: workspace.children[0] };
}

function toggleFor(rootNode, ariaLabel) {
  let found = null;
  walk(rootNode, node => {
    if (!found && node.tagName === "INPUT" && node.getAttribute("aria-label") === ariaLabel) found = node;
  });
  return found;
}

test("catalogue, workspace and mini definitions expose exactly two options and no obsolete Both", () => {
  // Reference catalogue metadata is loaded from the real catalogue bundle.
  const catalogueWindow = { console: silentConsole };
  catalogueWindow.window = catalogueWindow;
  const catalogueContext = vm.createContext({ window: catalogueWindow, console: silentConsole });
  vm.runInContext(read("Core/Control-Catalogue.js"), catalogueContext, {
    filename: "Core/Control-Catalogue.js"
  });
  const catalogue = catalogueWindow.PuppetClientControlCatalogue;
  assert.ok(Array.isArray(catalogue), "control catalogue loaded");
  const entries = catalogue.filter(entry => entry.id === "perception");
  assert.equal(entries.length, 1, "exactly one Perception catalogue entry");
  const catalogueEntry = entries[0];

  const env = loadWorkspaceEnv();
  const definition = env.definition;
  assert.equal(catalogueEntry.id, definition.id);
  assert.equal(catalogueEntry.title, definition.title);
  assert.equal(catalogueEntry.description, definition.description);
  assert.deepEqual(plain(catalogueEntry.keywords), plain(definition.keywords),
    "catalogue keywords stay aligned with the Perception control registration");
  for (const value of [catalogueEntry.title, catalogueEntry.description,
    ...catalogueEntry.keywords, ...definition.keywords]) {
    assert.equal(/\bboth\b/i.test(String(value)), false, "no Both metadata in " + value);
  }

  const mini = definition.mini;
  assert.ok(mini && typeof mini === "object");
  assert.deepEqual(plain(mini.controls.map(control => control.key)), ["clothing", "restraints"]);
  assert.deepEqual(plain(mini.controls.map(control => control.label)),
    ["Clothing Changes", "Restraint Changes"]);
  assert.equal(mini.controls.some(control =>
    control.key === "both" || /\bboth\b/i.test(String(control.label))), false,
  "mini has no Both control");
  assert.equal(/\bboth\b/i.test(mini.title + " " + mini.controls.map(c => c.label).join(" ")), false,
    "mini labels contain no Both copy");
  assert.equal(typeof mini.read, "function");
  assert.equal(typeof mini.normalise, "function");
  assert.equal(typeof mini.apply, "function");

  // Whole-repo UI/state source audit: no obsolete Both literal in Perception
  // runtime files, catalogue, or shared mini/panel code (comments excluded).
  const auditFiles = [
    "Core/Control-Catalogue.js",
    "Features/Controls/Perception.js",
    "Features/Perception-Shared.js",
    "Features/Perception-Clothing.js",
    "Features/Perception-Restraint.js",
    "Features/Perception-Pose.js",
    "Features/Perception-Presentation.js",
    "Features/Perception-Buttons.js",
    "Features/Perception-Chat.js",
    "Features/Executors/Perception.js",
    "UI/Control-Panel.js",
    ...fs.readdirSync(path.join(root, "Features"))
      .filter(name => /^Mini-Controls.*\.js$/.test(name))
      .map(name => "Features/" + name)
  ];
  for (const file of auditFiles) {
    const code = stripComments(read(file));
    assert.equal(/["'`]Both["'`]/.test(code), false, file + " has no Both label literal");
    assert.equal(/["'`]both["'`]\s*:/.test(code), false, file + " has no both state key");
    if (file.includes("Perception") || file.includes("Control-Catalogue") || file.includes("Control-Panel")) {
      assert.equal(/["'`]both["'`]/i.test(code), false, file + " has no both option literal");
    }
  }
  // New Perception helper modules are also checked for UI Both labels.
  for (const name of fs.readdirSync(path.join(root, "Features")).filter(n => /^Perception-.*\.js$/.test(n))) {
    const code = stripComments(read("Features/" + name));
    assert.equal(/["'`]Both["'`]/.test(code), false, "Features/" + name + " has no Both label literal");
  }
  // Perception never owns mini pin/position storage or window creation; the
  // existing Mini Controls manager keeps saved positions and pinned state.
  const controlCode = stripComments(read("Features/Controls/Perception.js"));
  for (const pattern of [/miniWindows/i, /setMiniWindows/i, /getMiniWindows/i, /\.pin\s*\(/, /\.unpin\s*\(/]) {
    assert.equal(pattern.test(controlCode), false, "Perception control does not touch mini storage/windows: " + pattern);
  }

  // Mini state contract: legacy both is stripped and never overrides the two
  // individual preferences; only separate booleans are written/sent.
  const api = {
    record: null,
    state: null,
    sets: [],
    sends: [],
    getControlState() { return this.record; },
    get(key, fallback) { return this.state == null ? fallback : plain(this.state); },
    set(key, value) { this.sets.push([key, plain(value)]); this.state = plain(value); },
    send(command, payload) { this.sends.push([command, plain(payload)]); }
  };
  assert.deepEqual(plain(mini.read(api)), { clothing: false, restraints: false });
  api.record = { payload: { clothing: false, restraints: true, both: true } };
  assert.deepEqual(plain(mini.read(api)), { clothing: false, restraints: true },
    "legacy both cannot override individual control-state preferences");
  api.record = { payload: { both: true } };
  api.state = { clothing: true, restraints: false, both: true };
  assert.deepEqual(plain(mini.read(api)), { clothing: true, restraints: false },
    "malformed legacy record falls back to saved two-field state with both stripped");
  api.record = null;
  api.state = { both: true };
  assert.deepEqual(plain(mini.read(api)), { clothing: false, restraints: false },
    "Both-only saved state enables nothing");
  assert.deepEqual(plain(mini.normalise({ clothing: 1, restraints: true, both: true })),
    { clothing: false, restraints: true });
  assert.deepEqual(plain(mini.normalise({ clothing: true, restraints: true, both: false })),
    { clothing: true, restraints: true });
  const applied = mini.apply(api, { clothing: true, restraints: true, both: true });
  assert.deepEqual(plain(applied), { clothing: true, restraints: true },
    "mini.apply returns only the two independent fields");
  assert.deepEqual(plain(api.sets), [["state", { clothing: true, restraints: true }]]);
  assert.deepEqual(plain(api.sends), [["perception.set", { clothing: true, restraints: true }]]);
  assert.equal(JSON.stringify(api.sets).includes("both"), false);
  const sendsBefore = api.sends.length;
  assert.throws(() => mini.apply(api, { clothing: true, both: true }), /invalid/,
    "a legacy Both-only/partial payload is rejected");
  assert.equal(api.sends.length, sendsBefore, "invalid mini apply never sends");

  // Mounted workspace renders exactly two cards/toggles and no Both text or key.
  const ctx = makeWorkspaceContext({ id: "2", label: "Sub", bonded: true });
  const mounted = mountWorkspace(env, ctx);
  const settingsCards = [];
  walk(mounted.root, node => {
    const key = node.getAttribute("data-perception-setting");
    if (key !== null) settingsCards.push(key);
  });
  assert.deepEqual(settingsCards, ["clothing", "restraints"], "exactly two Perception settings");
  assert.equal(/\bBoth\b/.test(mounted.root.textContent), false, "workspace copy contains no Both");
  assert.equal(toggleFor(mounted.root, "Cannot Notice Clothing Changes") !== null, true);
  assert.equal(toggleFor(mounted.root, "Cannot Notice Restraints") !== null, true);
  assert.equal(byAttribute(mounted.root, "aria-label", "Both").length, 0);
  mounted.cleanup();
});

test("workspace and mini bus synchronise independent and simultaneous options and preserve persistence", () => {
  const env = loadWorkspaceEnv();
  const ctx = makeWorkspaceContext({ id: "2", label: "Sub", bonded: true });
  const mounted = mountWorkspace(env, ctx);
  const { root } = mounted;
  const clothingInput = () => toggleFor(root, "Cannot Notice Clothing Changes");
  const restraintInput = () => toggleFor(root, "Cannot Notice Restraints");
  assert.ok(clothingInput() && restraintInput());

  const miniEvents = [];
  const offMini = env.shared.subscribe("perception", event => {
    miniEvents.push(plain(event));
  });

  // Mini API surface mirrors the real control-state/setting path so the mini
  // descriptor reads and writes the same persisted Perception state.
  const miniApi = {
    getControlState() { return ctx.controlStates["2"] || null; },
    get(key, fallback) {
      const per = ctx.settings["2"];
      return per && Object.prototype.hasOwnProperty.call(per, key) ? plain(per[key]) : fallback;
    },
    set(key, value) {
      if (!ctx.settings["2"]) ctx.settings["2"] = {};
      ctx.settings["2"][key] = plain(value);
    },
    send(command, payload) {
      ctx.sent.push({ command, payload: plain(payload), participantId: "2", requestId: null });
    }
  };
  const mini = env.definition.mini;
  const miniControl = key => mini.controls.find(control => control.key === key);
  function applyMiniToggle(key, value) {
    const current = mini.read(miniApi);
    const next = mini.normalise(miniControl(key).set(current, value === true));
    const result = mini.apply(miniApi, next);
    env.shared.publish("perception", "2", "mini", result);
    return result;
  }

  // Workspace edit -> command + persistence + real mini bus event.
  clothingInput().checked = true;
  clothingInput().emit("change");
  let lastSent = ctx.sent[ctx.sent.length - 1];
  assert.equal(lastSent.command, "perception.set");
  assert.deepEqual(plain(lastSent.payload), { clothing: true, restraints: false });
  assert.deepEqual(plain(ctx.settings["2"].state), { clothing: true, restraints: false });
  assert.equal(Object.prototype.hasOwnProperty.call(ctx.settings["2"].state, "both"), false);
  assert.equal(miniEvents.length, 1);
  assert.deepEqual(miniEvents[0], {
    controlId: "perception", peerId: "2", source: "workspace",
    state: { clothing: true, restraints: false }
  });

  // Mini Restraint toggle enables the second option simultaneously; the mini
  // sends the real command and the workspace updates from the shared bus.
  const both = applyMiniToggle("restraints", true);
  assert.deepEqual(plain(both), { clothing: true, restraints: true });
  lastSent = ctx.sent[ctx.sent.length - 1];
  assert.equal(lastSent.command, "perception.set");
  assert.deepEqual(plain(lastSent.payload), { clothing: true, restraints: true });
  assert.deepEqual(plain(ctx.settings["2"].state), { clothing: true, restraints: true });
  assert.equal(clothingInput().checked, true);
  assert.equal(restraintInput().checked, true);
  assert.ok(byAttribute(root, "data-perception-setting", "clothing")[0]
    .classList.contains("pc-perception-card--active"));
  assert.ok(byAttribute(root, "data-perception-setting", "restraints")[0]
    .classList.contains("pc-perception-card--active"));
  const miniAfterBoth = mini.read(miniApi);
  assert.deepEqual(plain(miniAfterBoth), { clothing: true, restraints: true });

  // Mini Clothing off leaves Restraints on in both views.
  const restraintsOnly = applyMiniToggle("clothing", false);
  assert.deepEqual(plain(restraintsOnly), { clothing: false, restraints: true });
  assert.equal(clothingInput().checked, false);
  assert.equal(restraintInput().checked, true);
  assert.equal(byAttribute(root, "data-perception-setting", "clothing")[0]
    .classList.contains("pc-perception-card--active"), false);
  assert.equal(byAttribute(root, "data-perception-setting", "restraints")[0]
    .classList.contains("pc-perception-card--active"), true);
  assert.deepEqual(plain(ctx.settings["2"].state), { clothing: false, restraints: true });
  assert.equal(JSON.stringify(miniEvents.map(event => event.state)).includes("both"), false,
    "no mini bus state ever contains a both field");

  // Selection from another peer is ignored by the workspace even on the real bus.
  const beforeEventCount = miniEvents.length;
  env.shared.publish("perception", "9", "mini", { clothing: true, restraints: true });
  assert.equal(clothingInput().checked, false);
  assert.equal(restraintInput().checked, true);
  assert.equal(miniEvents.length, beforeEventCount + 1);

  // Remount/restore from saved state: no command is sent on load, and the
  // saved two-field preference is preserved independently of legacy Both data.
  mounted.cleanup();
  assert.equal(mounted.workspace.children.length, 0, "unmounted workspace removed its DOM");
  offMini();
  const restoredCtx = makeWorkspaceContext({ id: "2", label: "Sub", bonded: true }, {
    settings: { "2": { state: { clothing: false, restraints: true, both: true } } }
  });
  const restored = mountWorkspace(env, restoredCtx);
  assert.equal(toggleFor(restored.root, "Cannot Notice Clothing Changes").checked, false);
  assert.equal(toggleFor(restored.root, "Cannot Notice Restraints").checked, true);
  assert.equal(restoredCtx.sent.length, 0, "restoring saved state sends no command");
  restored.cleanup();

  const legacyRecordCtx = makeWorkspaceContext({ id: "3", label: "Legacy", bonded: true }, {
    controlStates: { "3": { payload: { clothing: false, restraints: false, both: true }, revision: 2 } }
  });
  const legacy = mountWorkspace(env, legacyRecordCtx);
  assert.equal(toggleFor(legacy.root, "Cannot Notice Clothing Changes").checked, false);
  assert.equal(toggleFor(legacy.root, "Cannot Notice Restraints").checked, false);
  assert.equal(/\bBoth\b/.test(legacy.root.textContent), false);
  legacy.cleanup();
});

function createButtonEnv() {
  const document = new FakeDocument();
  const hooks = (() => {
    const map = new Map();
    let nextId = 0;
    function hookFunction(name, priority, callback) {
      if (typeof name !== "string" || !name) throw new Error("Invalid hook name.");
      if (typeof priority !== "number") throw new Error("Invalid hook priority.");
      if (typeof callback !== "function") throw new Error("Invalid hook callback.");
      const entry = { id: ++nextId, priority, callback };
      const list = map.get(name) || [];
      list.push(entry);
      list.sort((a, b) => b.priority - a.priority || a.id - b.id);
      map.set(name, list);
      return () => {
        const current = map.get(name) || [];
        map.set(name, current.filter(item => item.id !== entry.id));
      };
    }
    function dispatch(name, args, original) {
      const list = (map.get(name) || []).slice();
      const run = (index, currentArgs) => {
        if (index >= list.length) return original(...currentArgs);
        const entry = list[index];
        return entry.callback(currentArgs, nextArgs => run(index + 1, nextArgs));
      };
      return run(0, args);
    }
    const count = name => (map.get(name) || []).length;
    return { hookFunction, dispatch, count };
  })();

  const menuState = { Exit: "Blocked", Dress: "Blocked", Kneel: "Blocked", Cut: "Blocked" };
  const text = {
    MenuExit: "Leave this chat room",
    MenuDress: "Dress your character",
    MenuKneel: "Kneel down / Stand up",
    MenuCut: "Cut messages"
  };
  const windowObj = {
    console: silentConsole,
    document,
    TextGet: key => text[key] || key
  };
  windowObj.window = windowObj;
  const context = vm.createContext({ window: windowObj, document, console: silentConsole });

  // Visual states keep their real BC state; Dress Blocked carries a
  // restriction reason tooltip that Perception must hide locally.
  const originalVisualState = menuId => {
    const state = menuState[menuId] || "Default";
    let hoverText = text["Menu" + menuId] || "";
    if (menuId === "Dress" && state === "Blocked") hoverText = "You are restrained";
    const result = { image: "Icons/Rectangle/" + menuId + ".png", state, hoverText };
    return freezeVisual ? Object.freeze(result) : result;
  };
  let freezeVisual = false;

  vm.runInContext(read("Features/Perception-Buttons.js"), context, {
    filename: "Features/Perception-Buttons.js"
  });
  const API = windowObj.PuppetClientPerceptionButtons;
  assert.ok(API, "buttons helper registered");

  // Create realistic menu buttons with existing classes, inline styles, icon
  // child and a pre-existing click listener that Perception must not touch.
  const actionClicks = { Exit: 0, Dress: 0, Kneel: 0, Cut: 0 };
  const listenerRefs = {};
  for (const name of ["Exit", "Dress", "Kneel", "Cut"]) {
    const button = new FakeNode("button", document);
    button.setAttribute("id", "chat-room-menu-" + name);
    button.setAttribute("name", name);
    button.className = "chat-room-menu-button menu-" + name.toLowerCase();
    button.style.width = "44px";
    button.style.height = "44px";
    button.setAttribute("aria-label", name);
    const icon = new FakeNode("span", document);
    icon.className = "menu-icon";
    icon.textContent = name;
    const label = new FakeNode("span", document);
    label.className = "menu-label";
    label.textContent = name;
    button.appendChild(icon);
    button.appendChild(label);
    const listener = () => { actionClicks[name] += 1; };
    button.addEventListener("click", listener);
    listenerRefs[name] = listener;
    document.body.appendChild(button);
  }

  windowObj.ChatRoomMenuButtonVisualState = (...args) =>
    hooks.dispatch("ChatRoomMenuButtonVisualState", args, originalVisualState);
  function syncTopMenu() {
    return hooks.dispatch("ChatRoomTopMenuSync", [], () => {
      for (const name of ["Exit", "Dress", "Kneel", "Cut"]) {
        const button = document.getElementById("chat-room-menu-" + name);
        if (!button) continue;
        const state = windowObj.ChatRoomMenuButtonVisualState(name);
        button.setAttribute("data-color", state.state);
        if (state.state === "Blocked") {
          button.setAttribute("aria-disabled", "true");
          button.disabled = true;
        } else {
          button.setAttribute("aria-disabled", "false");
          button.disabled = false;
        }
      }
      return "synced";
    });
  }
  windowObj.ChatRoomTopMenuSync = syncTopMenu;

  // Load the real Interface Control leaving/wardrobe executors and build
  // realistic blocked routes for Leave Room and Wardrobe/Change Clothes.
  for (const file of [
    "Features/Interface-Control-Shared.js",
    "Features/Interface-Control-Marker.js",
    "Features/Executors/Interface-Control-Leaving.js",
    "Features/Executors/Interface-Control-Wardrobe.js"
  ]) {
    vm.runInContext(read(file), context, { filename: file });
  }
  // Base game allows these actions; Interface Control / item restrictions are
  // what block them while Perception is active.
  let canLeave = true;
  let canChangeClothes = true;
  let kneelRestricted = true;
  let left = 0;
  let wardrobeOpened = 0;
  let kneelActions = 0;
  const own = { MemberNumber: 1001, IsPlayer() { return true; } };
  const other = { MemberNumber: 2002, IsPlayer() { return false; } };
  windowObj.Player = {
    ...own,
    CanChangeClothesOn(...args) {
      return hooks.dispatch("Player.CanChangeClothesOn", args,
        target => canChangeClothes && !!target);
    },
    CanChangeOwnClothes() { return this.CanChangeClothesOn(this); },
    IsKneeling() { return false; },
    IsStanding() { return true; }
  };
  windowObj.ChatRoomCanLeave = (...args) =>
    hooks.dispatch("ChatRoomCanLeave", args, () => canLeave);
  windowObj.ChatRoomAttemptLeave = (...args) =>
    hooks.dispatch("ChatRoomAttemptLeave", args, () => {
      if (!windowObj.ChatRoomCanLeave()) return false;
      left += 1;
      return true;
    });
  windowObj.ChatRoomOpenWardrobeScreen = (...args) =>
    hooks.dispatch("ChatRoomOpenWardrobeScreen", args, () => {
      if (windowObj.Player.CanChangeOwnClothes()) wardrobeOpened += 1;
    });
  windowObj.ChatRoomToggleKneel = (...args) =>
    hooks.dispatch("ChatRoomToggleKneel", args, () => {
      if (!kneelRestricted) kneelActions += 1;
    });
  windowObj.ChatRoomMenuPerformAction = (...args) =>
    hooks.dispatch("ChatRoomMenuPerformAction", args, action => {
      if (action === "Exit") windowObj.ChatRoomAttemptLeave();
      else if (action === "Dress") windowObj.ChatRoomOpenWardrobeScreen();
      else if (action === "Kneel") windowObj.ChatRoomToggleKneel();
    });

  const modApi = { hookFunction: hooks.hookFunction };
  const leaving = windowObj.PuppetClientInterfaceLeaving.create({ modApi });
  const wardrobe = windowObj.PuppetClientInterfaceWardrobe.create({ modApi });
  leaving.apply({ blockLeaving: true, blockWardrobe: false, blockPlayerInteraction: false, blockSelf: false });
  wardrobe.apply({ blockLeaving: true, blockWardrobe: true, blockPlayerInteraction: false, blockSelf: false });

  const controller = API.create({ modApi, root: windowObj });
  assert.equal(typeof controller.apply, "function");
  assert.equal(typeof controller.destroy, "function");

  return {
    window: windowObj, document, context, hooks, menuState, text, API,
    controller, syncTopMenu, actionClicks, listenerRefs,
    button(name) { return document.getElementById("chat-room-menu-" + name); },
    styleNode() { return document.getElementById(API.STYLE_ID); },
    setFreezeVisual(value) { freezeVisual = value === true; },
    setRestrictions(next) {
      if (!next) return;
      if (next.canLeave !== undefined) canLeave = next.canLeave === true;
      if (next.canChangeClothes !== undefined) canChangeClothes = next.canChangeClothes === true;
      if (next.kneelRestricted !== undefined) kneelRestricted = next.kneelRestricted === true;
    },
    getCounts() { return { left, wardrobeOpened, kneelActions }; },
    leaving, wardrobe
  };
}

test("blocked buttons stay visually white and preserve handlers, state, tooltips and real Interface Control restrictions", () => {
  const env = createButtonEnv();
  const { API } = env;
  env.syncTopMenu();
  assert.equal(env.button("Exit").getAttribute("data-color"), "Blocked");
  assert.equal(env.button("Dress").getAttribute("data-color"), "Blocked");
  assert.equal(env.button("Kneel").getAttribute("data-color"), "Blocked");
  assert.equal(env.button("Exit").getAttribute("data-pc-interface-blocked"), "true",
    "Interface Control marker exists before Perception");
  assert.equal(env.button("Dress").getAttribute("data-pc-interface-blocked"), "true",
    "Interface Control wardrobe marker exists before Perception");

  // Snapshot every non-Perception property that defines dimensions, layout,
  // icon/text children and handlers; Perception must preserve all of it.
  const snapshots = {};
  for (const name of ["Exit", "Dress", "Kneel", "Cut"]) {
    const button = env.button(name);
    const attrs = [...button.attributes.entries()].filter(([key]) => key !== API.NORMAL_ATTR);
    snapshots[name] = {
      attrs,
      className: button.className,
      style: JSON.stringify(button.style),
      children: button.children.slice(),
      childText: button.children.map(child => child.textContent),
      listener: button.listeners.get("click")?.[0]
    };
  }

  const hooksBefore = {
    visual: env.hooks.count("ChatRoomMenuButtonVisualState"),
    topMenu: env.hooks.count("ChatRoomTopMenuSync")
  };
  env.controller.apply(true);
  env.syncTopMenu();
  assert.equal(env.hooks.count("ChatRoomMenuButtonVisualState"), hooksBefore.visual + 1);
  assert.equal(env.hooks.count("ChatRoomTopMenuSync"), hooksBefore.topMenu + 1);

  for (const name of ["Exit", "Dress", "Kneel"]) {
    const button = env.button(name);
    assert.equal(button.getAttribute(API.NORMAL_ATTR), "true", name + " is tagged normal locally");
    assert.equal(button.getAttribute("data-color"), "Blocked", name + " real state preserved");
    assert.equal(button.disabled, true, name + " real disabled state still blocks");
    assert.equal(button.getAttribute("aria-disabled"), "true");
    const snap = snapshots[name];
    assert.deepEqual([...button.attributes.entries()].filter(([key]) => key !== API.NORMAL_ATTR),
      snap.attrs, name + " unrelated attributes preserved");
    assert.equal(button.className, snap.className, name + " classes preserved");
    assert.equal(JSON.stringify(button.style), snap.style, name + " inline style/dimensions preserved");
    assert.deepEqual(button.children, snap.children, name + " icon/text children preserved");
    assert.deepEqual(button.children.map(child => child.textContent), snap.childText);
    assert.equal(button.listeners.get("click").length, 1, name + " has no extra listener");
    assert.equal(button.listeners.get("click")[0], snap.listener, name + " original handler preserved");
  }
  assert.equal(env.button("Cut").getAttribute(API.NORMAL_ATTR), null, "unrelated Cut untouched");
  assert.equal(env.button("Cut").getAttribute("data-color"), "Blocked");

  // Scoped CSS restores the normal white surface/hover/focus but never changes
  // layout, dimensions, icons or text content.
  const css = env.styleNode().textContent;
  for (const id of API.BUTTON_IDS) {
    assert.ok(css.includes("body #" + id + '[data-pc-perception-normal="true"]'));
  }
  assert.ok(css.includes("--button-color:white !important"));
  assert.ok(css.includes("--disabled-color:white !important"));
  assert.ok(css.includes("--hover-color:#dedede !important"));
  assert.ok(css.includes("background-color:white !important"));
  assert.ok(css.includes("background-color:#dedede !important"));
  assert.ok(css.includes("box-shadow:none !important"));
  assert.equal(css.includes("chat-room-menu-Cut"), false);
  for (const forbidden of [
    /\bwidth\s*:/, /\bheight\s*:/, /\btop\s*:/, /\bleft\s*:/, /\bposition\s*:/,
    /\bdisplay\s*:/, /\bmargin\s*:/, /\bpadding\s*:/, /\bfont-[a-z]+\s*:/,
    /\bopacity\s*:/, /\bvisibility\s*:/, /\btransform\s*:/, /\bfilter\s*:/,
    /\bcontent\s*:/
  ]) {
    assert.equal(forbidden.test(css), false, "button CSS does not alter layout/icon/text via " + forbidden);
  }

  // Tooltips: Blocked Dress restriction reason is hidden locally; unrelated
  // buttons and real states are untouched. Frozen VisualState results use the
  // safe clone path instead of mutating shared/frozen game data.
  const dressVisual = env.window.ChatRoomMenuButtonVisualState("Dress");
  assert.equal(dressVisual.state, "Blocked");
  assert.equal(dressVisual.hoverText, "Dress your character");
  assert.equal(dressVisual.image, "Icons/Rectangle/Dress.png");
  assert.equal(env.window.ChatRoomMenuButtonVisualState("Exit").hoverText, "Leave this chat room");
  assert.equal(env.window.ChatRoomMenuButtonVisualState("Kneel").hoverText, "Kneel down / Stand up");
  assert.equal(env.window.ChatRoomMenuButtonVisualState("Cut").hoverText, "Cut messages");
  env.setFreezeVisual(true);
  const frozenDress = env.window.ChatRoomMenuButtonVisualState("Dress");
  assert.equal(frozenDress.state, "Blocked");
  assert.equal(frozenDress.hoverText, "Dress your character");
  assert.equal(frozenDress.image, "Icons/Rectangle/Dress.png");
  env.setFreezeVisual(false);

  // Real Interface Control restrictions remain fully enforced on all covered
  // actions while Perception keeps the buttons white locally.
  assert.equal(env.window.ChatRoomCanLeave(), false);
  env.window.ChatRoomAttemptLeave();
  env.window.ChatRoomMenuPerformAction("Exit");
  assert.equal(env.getCounts().left, 0, "Leave Room remains blocked");
  assert.equal(env.window.Player.CanChangeOwnClothes(), false);
  assert.equal(env.window.Player.CanChangeClothesOn({ MemberNumber: 1001 }), false);
  assert.equal(env.window.Player.CanChangeClothesOn({ MemberNumber: 2002 }), true,
    "other characters keep their wardrobe permission");
  env.window.ChatRoomMenuPerformAction("Dress");
  assert.equal(env.getCounts().wardrobeOpened, 0, "Wardrobe / Change Clothes remains blocked");
  env.window.ChatRoomToggleKneel();
  env.window.ChatRoomMenuPerformAction("Kneel");
  assert.equal(env.getCounts().kneelActions, 0, "Kneel restriction remains enforced");
  assert.equal(env.button("Exit").getAttribute("data-pc-interface-blocked"), "true",
    "Interface Control marker ownership preserved");
  assert.equal(env.button("Dress").getAttribute("data-pc-interface-blocked"), "true");

  // Limited Exit/Kneel stay normal white; only real Blocked/Limited states are
  // tagged, and unrelated Limited buttons are left alone.
  env.menuState.Exit = "Limited";
  env.menuState.Kneel = "Limited";
  env.menuState.Cut = "Limited";
  env.menuState.Dress = "Default";
  env.syncTopMenu();
  assert.equal(env.button("Exit").getAttribute(API.NORMAL_ATTR), "true");
  assert.equal(env.button("Kneel").getAttribute(API.NORMAL_ATTR), "true");
  assert.equal(env.button("Cut").getAttribute(API.NORMAL_ATTR), null);
  assert.equal(env.button("Dress").getAttribute(API.NORMAL_ATTR), null,
    "Default Dress is not tagged");
  assert.equal(env.button("Exit").getAttribute("data-color"), "Limited");
  assert.equal(env.button("Kneel").getAttribute("data-color"), "Limited");
  assert.equal(env.button("Exit").disabled, false);
  // A Limited Exit remains clickable; the original handler still runs once.
  const exitClicksBefore = env.actionClicks.Exit;
  env.button("Exit").click();
  assert.equal(env.actionClicks.Exit, exitClicksBefore + 1,
    "Perception does not replace or block the original button handler");
  assert.equal(env.button("Exit").listeners.get("click")[0], snapshots.Exit.listener);

  // Repeated apply/sync is idempotent and creates no duplicate hooks/style.
  env.controller.apply(true);
  env.syncTopMenu();
  assert.equal(env.hooks.count("ChatRoomMenuButtonVisualState"), hooksBefore.visual + 1);
  assert.equal(env.hooks.count("ChatRoomTopMenuSync"), hooksBefore.topMenu + 1);
  assert.equal(env.document.head.children.filter(child => child.id === API.STYLE_ID).length,
    env.document.getElementById(API.STYLE_ID) ? 1 : 0);

  // Disabling removes all local perception presentation immediately while
  // real blocked/limited states, markers and restrictions stay exactly as set.
  env.menuState.Exit = "Blocked";
  env.menuState.Kneel = "Blocked";
  env.menuState.Dress = "Blocked";
  env.syncTopMenu();
  env.controller.apply(false);
  assert.equal(env.hooks.count("ChatRoomMenuButtonVisualState"), hooksBefore.visual,
    "button visual-state hook removed");
  assert.equal(env.hooks.count("ChatRoomTopMenuSync"), hooksBefore.topMenu,
    "top-menu sync hook removed; Interface Control hooks remain");
  assert.equal(env.styleNode(), null, "style node removed");
  for (const name of ["Exit", "Dress", "Kneel"]) {
    const button = env.button(name);
    assert.equal(button.getAttribute(API.NORMAL_ATTR), null, name + " tag removed");
    assert.equal(button.getAttribute("data-color"), "Blocked", name + " real state restored");
    assert.equal(button.disabled, true);
    assert.equal(button.getAttribute("aria-disabled"), "true");
  }
  assert.equal(env.window.ChatRoomMenuButtonVisualState("Dress").hoverText, "You are restrained",
    "real blocked restriction tooltip returns immediately");
  assert.equal(env.button("Exit").getAttribute("data-pc-interface-blocked"), "true");
  assert.equal(env.button("Dress").getAttribute("data-pc-interface-blocked"), "true");
  assert.equal(env.window.ChatRoomCanLeave(), false);
  assert.equal(env.window.Player.CanChangeOwnClothes(), false);
  env.window.ChatRoomMenuPerformAction("Exit");
  env.window.ChatRoomMenuPerformAction("Dress");
  env.window.ChatRoomMenuPerformAction("Kneel");
  assert.equal(env.getCounts().left, 0);
  assert.equal(env.getCounts().wardrobeOpened, 0);
  assert.equal(env.getCounts().kneelActions, 0);

  // Destroy cleans up hooks/styles/tags completely; destroyed controller inert.
  env.controller.destroy();
  env.controller.apply(true);
  assert.equal(env.hooks.count("ChatRoomMenuButtonVisualState"), hooksBefore.visual);
  assert.equal(env.hooks.count("ChatRoomTopMenuSync"), hooksBefore.topMenu);
  assert.equal(env.styleNode(), null);
  for (const name of ["Exit", "Dress", "Kneel"]) {
    assert.equal(env.button(name).getAttribute(API.NORMAL_ATTR), null);
  }
  env.leaving.destroy();
  env.wardrobe.destroy();
});
