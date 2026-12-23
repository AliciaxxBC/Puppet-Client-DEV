"use strict";

// Focused coverage for the Interface Control workspace UI: catalogue metadata,
// the three restriction cards, contextual Also Block Self visibility, immediate
// state application, local persistence, response handling and cleanup.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

const sharedPath = path.join(root, "Features/Interface-Control-Shared.js");
const sharedSource = fs.existsSync(sharedPath)
  ? read("Features/Interface-Control-Shared.js")
  : null;
const uiSource = read("Features/Visual-Effects-UI.js");
const controlSource = read("Features/Controls/Interface-Control.js");

const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

const SHARED_STUB_SOURCE = `(() => {
  "use strict";
  const ROOT = window;
  const FIELDS = ["blockLeaving", "blockWardrobe", "blockPlayerInteraction", "blockSelf"];
  const isObject = value => !!value && typeof value === "object" && !Array.isArray(value);
  const defaults = () => ({ blockLeaving: false, blockWardrobe: false, blockPlayerInteraction: false, blockSelf: false });
  const sanitiseInterfaceControl = value => {
    const source = isObject(value) ? value : {};
    return {
      blockLeaving: source.blockLeaving === true,
      blockWardrobe: source.blockWardrobe === true,
      blockPlayerInteraction: source.blockPlayerInteraction === true,
      blockSelf: source.blockSelf === true
    };
  };
  const normaliseInterfaceControl = value => {
    if (!isObject(value)) return null;
    for (const field of FIELDS) {
      if (!Object.prototype.hasOwnProperty.call(value, field)) return null;
      if (typeof value[field] !== "boolean") return null;
    }
    return sanitiseInterfaceControl(value);
  };
  ROOT.PuppetClientInterfaceControlShared = Object.freeze({
    CONTROL_ID: "interface-control",
    FIELDS,
    defaults,
    sanitise: sanitiseInterfaceControl,
    sanitiseInterfaceControl,
    normalise: normaliseInterfaceControl,
    normaliseInterfaceControl,
    clone: value => value == null ? value : JSON.parse(JSON.stringify(value)),
    isActive: state => !!state && (state.blockLeaving === true || state.blockWardrobe === true || state.blockPlayerInteraction === true),
    isLeavingBlocked: state => !!state && state.blockLeaving === true,
    isWardrobeBlocked: state => !!state && state.blockWardrobe === true,
    isPlayerInteractionBlocked: (state, isSelf) => {
      if (!state || state.blockPlayerInteraction !== true) return false;
      if (isSelf === true) return state.blockSelf === true;
      return true;
    }
  });
})();`;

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
    this.style = {};
    this.className = "";
    this.listeners = {};
    this.id = "";
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.type = "";
    this.value = "";
    this.title = "";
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
  contains(node) {
    let current = node;
    while (current) {
      if (current === this) return true;
      current = current.parentNode || null;
    }
    return false;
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
  click() { return this.dispatch("click"); }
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

function loadWorkspace() {
  const document = new FakeDocument();
  const window = { console: silentConsole, document };
  window.window = window;
  const registrations = [];
  window.PuppetClientControlPanel = {
    registerControl(definition) {
      registrations.push(definition);
      return () => {};
    }
  };
  const context = vm.createContext({
    window,
    console: silentConsole,
    document,
    setTimeout,
    clearTimeout
  });
  const run = (source, filename) => vm.runInContext(source, context, { filename });
  run(sharedSource || SHARED_STUB_SOURCE, "Features/Interface-Control-Shared.js");
  run(uiSource, "Features/Visual-Effects-UI.js");
  run(controlSource, "Features/Controls/Interface-Control.js");
  return {
    window,
    document,
    registrations,
    shared: window.PuppetClientInterfaceControlShared
  };
}

function plain(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function makeContext(selected, options = {}) {
  const ctx = {
    selected: selected === undefined ? { id: "2", label: "Sub", bonded: true } : selected,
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
    sendCommand(command, payload, participantId) {
      const requestId = ctx.nextRequestId;
      ctx.nextRequestId += 1;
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
      if (per && Object.prototype.hasOwnProperty.call(per, key)) {
        return plain(per[key]);
      }
      return fallback;
    },
    setSetting(key, value, participantId) {
      if (!ctx.settings[participantId]) ctx.settings[participantId] = {};
      ctx.settings[participantId][key] = plain(value);
    },
    getControlStatus(controlId, participantId) {
      return ctx.statusInfo[participantId] || null;
    },
    getControlState(controlId, participantId) {
      return ctx.controlStates[participantId] || null;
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
  const cleanup = env.registrations[0].mount(ctx, workspace);
  return { workspace, cleanup };
}

function walk(node, visit) {
  if (!node || node.nodeType !== 1) return;
  visit(node);
  for (const child of node.childNodes) {
    if (child.nodeType === 1) walk(child, visit);
  }
}

function allByClass(rootNode, className) {
  const result = [];
  walk(rootNode, node => {
    if (node.classList.contains(className)) result.push(node);
  });
  return result;
}

function byAttribute(rootNode, name, value) {
  const result = [];
  walk(rootNode, node => {
    if (node.getAttribute(name) === value) result.push(node);
  });
  return result;
}

function cardFor(rootNode, key) {
  return byAttribute(rootNode, "data-interface-setting", key)[0] || null;
}

function toggleInput(rootNode, ariaLabel) {
  let found = null;
  walk(rootNode, node => {
    if (!found && node.tagName === "INPUT" && node.getAttribute("aria-label") === ariaLabel) {
      found = node;
    }
  });
  return found;
}

function pillIn(card) {
  if (!card) return null;
  const found = [];
  walk(card, node => {
    if (node.classList.contains("ic-state-pill")) found.push(node);
  });
  return found[0] || null;
}

function statusNode(rootNode) {
  const found = [];
  walk(rootNode, node => {
    if (node.classList.contains("ve-status")) found.push(node);
  });
  return found[0] || null;
}

function selfGroup(rootNode) {
  return byAttribute(rootNode, "data-interface-contextual", "blockSelf")[0] || null;
}

function setToggle(rootNode, label, checked) {
  const input = toggleInput(rootNode, label);
  assert.ok(input, "toggle exists: " + label);
  input.checked = checked;
  input.dispatch("change");
  return input;
}

const EXPECTED_METADATA = {
  id: "interface-control",
  title: "Interface Control",
  description: "Block the Puppet from leaving, opening the wardrobe or selecting players.",
  keywords: ["interface", "control", "block", "leaving", "exit", "door", "room", "wardrobe", "clothes", "player", "interaction", "select", "self"]
};

test("Interface Control registers exact catalogue metadata with the shared visual UI", () => {
  const env = loadWorkspace();
  assert.equal(env.registrations.length, 1, "one control registration");
  const definition = env.registrations[0];
  assert.equal(definition.id, EXPECTED_METADATA.id);
  assert.equal(definition.title, EXPECTED_METADATA.title);
  assert.equal(definition.description, EXPECTED_METADATA.description);
  assert.deepEqual([...definition.keywords], EXPECTED_METADATA.keywords);
  assert.equal(typeof definition.mount, "function");
  assert.ok(controlSource.includes("PuppetClientVisualEffectsUI"), "uses the shared visual-effects UI helper");
  assert.ok(controlSource.includes("PuppetClientInterfaceControlShared"), "uses the shared Interface Control model");
  assert.ok(controlSource.includes("ve-feature"), "keeps the shared workspace class");
  assert.ok(controlSource.includes("data-control-id"), "tags its root with the control id");
  for (const token of ["interface-control", "Interface Control", EXPECTED_METADATA.description]) {
    assert.ok(controlSource.includes(JSON.stringify(token)), "source keeps metadata token: " + token);
  }
  for (const keyword of EXPECTED_METADATA.keywords) {
    assert.ok(controlSource.includes(JSON.stringify(keyword)), "source keeps keyword: " + keyword);
  }
});

test("workspace renders three restriction cards and reveals Also Block Self only when Block Player Interaction is on", () => {
  const env = loadWorkspace();
  const ctx = makeContext({ id: "2", label: "Sub", bonded: true });
  const { workspace } = mount(env, ctx);
  const rootNode = workspace.children[0];
  assert.ok(rootNode, "workspace root mounted");
  assert.equal(rootNode.getAttribute("data-control-id"), "interface-control");
  assert.ok(rootNode.classList.contains("pc-interface-control"));
  assert.ok(rootNode.classList.contains("ve-feature"));

  const keys = ["blockLeaving", "blockWardrobe", "blockPlayerInteraction"];
  for (const key of keys) {
    const card = cardFor(rootNode, key);
    assert.ok(card, "card exists: " + key);
    assert.ok(pillIn(card), "card has state pill: " + key);
    assert.equal(pillIn(card).textContent, "Off");
  }
  assert.ok(cardFor(rootNode, "blockLeaving").textContent.includes("Block Leaving"));
  assert.ok(cardFor(rootNode, "blockWardrobe").textContent.includes("Block Wardrobe"));
  assert.ok(cardFor(rootNode, "blockPlayerInteraction").textContent.includes("Block Player Interaction"));
  assert.ok(rootNode.textContent.includes("The door button is highlighted in Puppet Client pink while blocked."));
  assert.ok(rootNode.textContent.includes("The wardrobe button is highlighted in Puppet Client pink while blocked."));

  const labels = ["Block Leaving", "Block Wardrobe", "Block Player Interaction", "Also Block Self"];
  for (const label of labels) {
    const input = toggleInput(rootNode, label);
    assert.ok(input, "toggle exists: " + label);
    assert.equal(input.type, "checkbox");
    assert.equal(input.checked, false, "default off: " + label);
    assert.equal(input.disabled, false, "enabled for a verified Puppet");
  }

  const group = selfGroup(rootNode);
  assert.ok(group, "Also Block Self group exists");
  assert.equal(group.hidden, true, "Also Block Self hidden by default");
  assert.equal(group.style.display, "none");
  assert.equal(group.getAttribute("aria-hidden"), "true");
  assert.ok(group.textContent.includes("Also block the Puppet's own character. When off, the Puppet can still select and use their own character."));

  setToggle(rootNode, "Block Player Interaction", true);
  assert.equal(selfGroup(rootNode).hidden, false, "Also Block Self visible when main restriction is on");
  assert.equal(selfGroup(rootNode).style.display, "");
  assert.equal(selfGroup(rootNode).getAttribute("aria-hidden"), "false");
  assert.equal(pillIn(cardFor(rootNode, "blockPlayerInteraction")).textContent, "Active");
  assert.ok(cardFor(rootNode, "blockPlayerInteraction").classList.contains("ic-card--active"));

  setToggle(rootNode, "Block Player Interaction", false);
  assert.equal(selfGroup(rootNode).hidden, true, "Also Block Self hides again when main restriction is off");
  assert.equal(pillIn(cardFor(rootNode, "blockPlayerInteraction")).textContent, "Off");
  assert.equal(cardFor(rootNode, "blockPlayerInteraction").classList.contains("ic-card--active"), false);
});

test("toggling each restriction updates state, saves locally and sends immediately", () => {
  const env = loadWorkspace();
  const ctx = makeContext({ id: "2", label: "Sub", bonded: true });
  const { workspace } = mount(env, ctx);
  const rootNode = workspace.children[0];
  const status = statusNode(rootNode);
  assert.ok(status);

  setToggle(rootNode, "Block Leaving", true);
  assert.equal(ctx.sent.length, 1);
  assert.deepEqual(ctx.sent[0], {
    command: "interface-control.set",
    payload: { blockLeaving: true, blockWardrobe: false, blockPlayerInteraction: false, blockSelf: false },
    participantId: "2",
    requestId: 1
  });
  assert.deepEqual(ctx.settings["2"].state, ctx.sent[0].payload);
  assert.equal(pillIn(cardFor(rootNode, "blockLeaving")).textContent, "Active");
  assert.ok(cardFor(rootNode, "blockLeaving").classList.contains("ic-card--active"));
  assert.equal(status.dataset.tone, "pending");

  setToggle(rootNode, "Block Wardrobe", true);
  assert.equal(ctx.sent.length, 2);
  assert.deepEqual(ctx.sent[1].payload, {
    blockLeaving: true, blockWardrobe: true, blockPlayerInteraction: false, blockSelf: false
  });
  assert.equal(pillIn(cardFor(rootNode, "blockWardrobe")).textContent, "Active");

  setToggle(rootNode, "Block Player Interaction", true);
  setToggle(rootNode, "Also Block Self", true);
  assert.equal(ctx.sent.length, 4, "Also Block Self applies immediately without toggling the main feature");
  assert.deepEqual(ctx.sent[3].payload, {
    blockLeaving: true, blockWardrobe: true, blockPlayerInteraction: true, blockSelf: true
  });
  assert.equal(pillIn(cardFor(rootNode, "blockPlayerInteraction")).textContent, "Active + Self");
  assert.ok(selfGroup(rootNode).classList.contains("ic-self-group--on"));

  setToggle(rootNode, "Block Player Interaction", false);
  assert.equal(ctx.sent.length, 5);
  const payload = ctx.sent[4].payload;
  assert.equal(payload.blockPlayerInteraction, false);
  assert.equal(env.shared.isPlayerInteractionBlocked(payload, true), false,
    "Also Block Self has no effect when Block Player Interaction is off");
  assert.equal(selfGroup(rootNode).hidden, true);
  assert.deepEqual(ctx.settings["2"].state, payload, "latest state is persisted");
});

test("workspace loads saved control state, falls back to settings and disables without a verified tether", () => {
  const env = loadWorkspace();

  const savedCtx = makeContext({ id: "2", label: "Sub", bonded: true }, {
    controlStates: {
      "2": {
        payload: { blockLeaving: true, blockWardrobe: false, blockPlayerInteraction: true, blockSelf: true },
        revision: 3
      }
    }
  });
  const saved = mount(env, savedCtx);
  const savedRoot = saved.workspace.children[0];
  assert.equal(toggleInput(savedRoot, "Block Leaving").checked, true);
  assert.equal(toggleInput(savedRoot, "Block Wardrobe").checked, false);
  assert.equal(toggleInput(savedRoot, "Block Player Interaction").checked, true);
  assert.equal(toggleInput(savedRoot, "Also Block Self").checked, true);
  assert.equal(selfGroup(savedRoot).hidden, false);
  assert.equal(pillIn(cardFor(savedRoot, "blockPlayerInteraction")).textContent, "Active + Self");
  assert.equal(pillIn(cardFor(savedRoot, "blockWardrobe")).textContent, "Off");
  assert.ok(savedRoot.textContent.includes("Selected Puppet: Sub · ID 2 · Connected"));

  const fallbackCtx = makeContext({ id: "4", label: "Other", bonded: true }, {
    settings: { "4": { state: { blockLeaving: false, blockWardrobe: true, blockPlayerInteraction: false, blockSelf: false } } }
  });
  const fallback = mount(env, fallbackCtx);
  const fallbackRoot = fallback.workspace.children[0];
  assert.equal(toggleInput(fallbackRoot, "Block Leaving").checked, false);
  assert.equal(toggleInput(fallbackRoot, "Block Wardrobe").checked, true);
  assert.equal(pillIn(cardFor(fallbackRoot, "blockWardrobe")).textContent, "Active");

  const emptyCtx = makeContext(null);
  const empty = mount(env, emptyCtx);
  const emptyRoot = empty.workspace.children[0];
  for (const label of ["Block Leaving", "Block Wardrobe", "Block Player Interaction", "Also Block Self"]) {
    assert.equal(toggleInput(emptyRoot, label).disabled, true, "disabled without a selected Puppet: " + label);
  }
  assert.ok(emptyRoot.textContent.includes("No Puppet selected"));
  assert.ok(statusNode(emptyRoot).textContent.includes("Choose a Puppet"));

  const unbondedCtx = makeContext({ id: "7", label: "Offline", bonded: false });
  const unbonded = mount(env, unbondedCtx);
  const unbondedRoot = unbonded.workspace.children[0];
  for (const label of ["Block Leaving", "Block Wardrobe", "Block Player Interaction", "Also Block Self"]) {
    assert.equal(toggleInput(unbondedRoot, label).disabled, true, "disabled without a verified tether: " + label);
  }
  assert.equal(statusNode(unbondedRoot).dataset.tone, "pending");
  assert.ok(statusNode(unbondedRoot).textContent.includes("not verified"));
});

test("responses update confirmation status and selection or connection changes refresh availability", () => {
  const env = loadWorkspace();
  const ctx = makeContext({ id: "2", label: "Sub", bonded: true }, {
    settings: { "9": { state: { blockLeaving: false, blockWardrobe: false, blockPlayerInteraction: true, blockSelf: false } } }
  });
  const { workspace } = mount(env, ctx);
  const rootNode = workspace.children[0];
  const status = statusNode(rootNode);

  setToggle(rootNode, "Block Leaving", true);
  const first = ctx.sent[0];
  ctx.respond({
    from: "3", command: "interface-control.set", requestId: first.requestId,
    status: "ok", result: first.payload
  });
  assert.equal(status.dataset.tone, "pending", "response from another peer is ignored");
  ctx.respond({
    from: "2", command: "interface-control.set", requestId: first.requestId,
    status: "ok", result: first.payload
  });
  assert.equal(status.dataset.tone, "neutral");
  assert.ok(status.textContent.includes("Puppet confirmed"));
  assert.ok(status.textContent.includes("active"));

  setToggle(rootNode, "Block Wardrobe", true);
  const second = ctx.sent[1];
  ctx.respond({ from: "2", command: "interface-control.set", requestId: second.requestId, status: "queued" });
  assert.equal(status.dataset.tone, "pending");
  assert.ok(status.textContent.includes("pending delivery"));

  setToggle(rootNode, "Block Wardrobe", false);
  const third = ctx.sent[2];
  ctx.respond({
    from: "2", command: "interface-control.set", requestId: third.requestId,
    status: "failed", error: { message: "Puppet rejected the command" }
  });
  assert.equal(status.dataset.tone, "error");
  assert.ok(status.textContent.includes("Could not apply Interface Control"));

  ctx.select({ id: "9", label: "Next", bonded: true });
  assert.equal(ctx.sent.length, 3, "selection change does not resend state");
  assert.equal(toggleInput(rootNode, "Block Leaving").checked, false);
  assert.equal(toggleInput(rootNode, "Block Player Interaction").checked, true);
  assert.ok(rootNode.textContent.includes("Selected Puppet: Next · ID 9 · Connected"));

  ctx.participantStatus({ id: "9", label: "Next", bonded: false });
  assert.equal(toggleInput(rootNode, "Block Leaving").disabled, true);
  assert.equal(status.dataset.tone, "pending");
  assert.ok(status.textContent.includes("not verified"));

  ctx.participantStatus({ id: "9", label: "Next", bonded: true });
  assert.equal(toggleInput(rootNode, "Block Leaving").disabled, false);
  assert.equal(status.dataset.tone, "neutral");
});

test("cleanup unsubscribes listeners, removes the workspace and ignores later input", () => {
  const env = loadWorkspace();
  const ctx = makeContext({ id: "2", label: "Sub", bonded: true });
  const { workspace, cleanup } = mount(env, ctx);
  const rootNode = workspace.children[0];
  assert.equal(ctx.responseListeners.length, 1);
  assert.equal(ctx.selectionListeners.length, 1);
  assert.equal(ctx.statusListeners.length, 1);
  assert.ok(rootNode.parentNode === workspace);

  setToggle(rootNode, "Block Leaving", true);
  assert.equal(ctx.sent.length, 1);
  const sentBeforeCleanup = ctx.sent.length;

  cleanup();
  assert.equal(workspace.children.length, 0, "workspace root removed");
  assert.equal(ctx.responseListeners.length, 0, "response listener removed");
  assert.equal(ctx.selectionListeners.length, 0, "selection listener removed");
  assert.equal(ctx.statusListeners.length, 0, "participant status listener removed");

  setToggle(rootNode, "Block Wardrobe", true);
  assert.equal(ctx.sent.length, sentBeforeCleanup, "destroyed workspace does not send commands");
  cleanup();
  assert.equal(workspace.children.length, 0, "cleanup is idempotent");
});
