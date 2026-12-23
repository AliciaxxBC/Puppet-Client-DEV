"use strict";

// Coverage for the Perception workspace and Universal Pinned Mini Controls
// integration: exact catalogue metadata, two independent options (Clothing and
// Restraint Perception), held simultaneous activation, persistence, command
// transport, shared state with the mini window, optional-global guards,
// cleanup and real panel/manager integration.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };
const plain = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));

const sharedSource = read("Features/Perception-Shared.js");
const uiSource = read("Features/Visual-Effects-UI.js");
const controlSource = read("Features/Controls/Perception.js");

const EXPECTED_METADATA = {
  id: "perception",
  title: "Perception",
  description: "Hide clothing and restraint changes from the Puppet's own view.",
  keywords: ["perception", "clothing", "clothes", "restraint", "restraints", "bondage",
    "illusion", "appearance", "pose", "chat", "awareness", "hide", "not notice"]
};
const OPTION_COPY = {
  clothing: {
    title: "Cannot Notice Clothing Changes",
    description: "Your appearance stays the same on your screen when others change your clothes."
  },
  restraints: {
    title: "Cannot Notice Restraints",
    description: "New restraints remain hidden on your screen, including the pose changes they cause."
  }
};
const SMALL_KEYS = ["clothing", "restraints"];

function camelDataKey(name) {
  return String(name).replace(/^data-/, "").replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
}

class FakeText {
  constructor(value, doc) {
    this.nodeType = 3;
    this.ownerDocument = doc || null;
    this.parentNode = null;
    this._text = String(value == null ? "" : value);
  }
  get textContent() { return this._text; }
  set textContent(value) { this._text = String(value == null ? "" : value); }
}

class FakeElement {
  constructor(tag, doc, ns) {
    this.nodeType = 1;
    this.tagName = String(tag || "").toUpperCase();
    this.namespaceURI = ns || null;
    this.ownerDocument = doc || null;
    this.childNodes = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.listeners = new Map();
    this.style = { setProperty(name, value) { this[name] = value; } };
    this.dataset = {};
    this._text = "";
    this.id = "";
    this.className = "";
    this.hidden = false;
    this.disabled = false;
    this.value = "";
    this.checked = false;
    this.selectedIndex = -1;
    this.type = "";
    this.title = "";
    this.placeholder = "";
    this.src = "";
    this.min = "";
    this.max = "";
    this.step = "";
    this.tabIndex = 0;
    this.offsetWidth = 0;
    this.offsetHeight = 0;
    const self = this;
    this.classList = {
      add(...names) {
        const set = new Set(String(self.className || "").split(/\s+/).filter(Boolean));
        for (const name of names) set.add(String(name));
        self.className = [...set].join(" ");
      },
      remove(...names) {
        const set = new Set(String(self.className || "").split(/\s+/).filter(Boolean));
        for (const name of names) set.delete(String(name));
        self.className = [...set].join(" ");
      },
      contains(name) {
        return String(self.className || "").split(/\s+/).includes(String(name));
      },
      toggle(name, force) {
        const on = force === undefined ? !this.contains(name) : force === true;
        if (on) this.add(name); else this.remove(name);
        return on;
      }
    };
  }
  get children() { return this.childNodes.filter(node => node.nodeType === 1); }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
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
    if (key === "class") return this.className || null;
    if (key === "id") return this.id || null;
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
    if (key === "class") this.className = "";
    if (key === "id") this.id = "";
    if (key.startsWith("data-")) delete this.dataset[camelDataKey(key)];
  }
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
  replaceChildren(...nodes) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    this._text = "";
    this.append(...nodes);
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
  listenerCount(type) { return (this.listeners.get(type) || []).length; }
  emit(type, extra) {
    const event = {
      type,
      target: this,
      currentTarget: this,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      stopImmediatePropagation() {},
      ...(extra || {})
    };
    for (const handler of [...(this.listeners.get(type) || [])]) handler.call(this, event);
    return event;
  }
  click() {
    if (this.disabled) return;
    this.emit("click");
  }
  focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  blur() { if (this.ownerDocument && this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = null; }
  matches(selector) {
    const parts = String(selector || "").split(",").map(part => part.trim()).filter(Boolean);
    return parts.some(part => {
      let rest = part;
      const tag = /^[A-Za-z][A-Za-z0-9-]*/.exec(rest);
      if (tag) {
        if (this.tagName !== tag[0].toUpperCase()) return false;
        rest = rest.slice(tag[0].length);
      }
      const tokenPattern = /#([A-Za-z0-9_-]+)|\.([A-Za-z0-9_-]+)|\[([^\]=]+)(?:=['"]?([^\]'"]*)['"]?)?\]/g;
      let match;
      let consumed = 0;
      while ((match = tokenPattern.exec(rest))) {
        consumed += match[0].length;
        if (match[1] && String(this.id) !== match[1]) return false;
        if (match[2] && !this.classList.contains(match[2])) return false;
        if (match[3]) {
          const value = this.getAttribute(match[3]);
          if (value === null) return false;
          if (match[4] !== undefined && value !== match[4]) return false;
        }
      }
      return consumed === rest.length;
    });
  }
  closest(selector) {
    let node = this;
    while (node && node.nodeType === 1) {
      if (node.matches(selector)) return node;
      node = node.parentNode;
    }
    return null;
  }
  querySelectorAll(selector) {
    const result = [];
    const visit = node => {
      for (const child of node.children) {
        if (child.matches(selector)) result.push(child);
        visit(child);
      }
    };
    visit(this);
    return result;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  contains(node) {
    let current = node;
    while (current) {
      if (current === this) return true;
      current = current.parentNode || null;
    }
    return false;
  }
  getBoundingClientRect() { return { left: 0, top: 0, width: 232, height: 120 }; }
  setPointerCapture() {}
  releasePointerCapture() {}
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
  createElementNS(ns, tag) { return new FakeElement(tag, this, ns); }
  createTextNode(text) { return new FakeText(text, this); }
  getElementById(id) {
    const find = node => {
      if (node.nodeType !== 1) return null;
      if (node.id === String(id)) return node;
      for (const child of node.children) {
        const hit = find(child);
        if (hit) return hit;
      }
      return null;
    };
    return find(this.documentElement);
  }
  querySelector(selector) { return this.documentElement.querySelector(selector); }
  querySelectorAll(selector) { return this.documentElement.querySelectorAll(selector); }
  addEventListener() {}
  removeEventListener() {}
}

function loadWorkspace(options = {}) {
  const document = new FakeDocument();
  const window = { console: silentConsole, document };
  window.window = window;
  const registrations = [];
  const publishes = [];
  const subscribers = [];
  if (options.miniBus !== false) {
    window.PuppetClientMiniShared = {
      publish(controlId, peerId, source, state) {
        publishes.push({ controlId, peerId, source, state: plain(state) });
      },
      subscribe(controlId, handler) {
        const entry = { controlId, handler };
        subscribers.push(entry);
        return () => {
          const index = subscribers.indexOf(entry);
          if (index >= 0) subscribers.splice(index, 1);
        };
      }
    };
  }
  if (options.miniControls !== false) {
    window.PuppetClientMiniControls = { registerMini() { return true; } };
  }
  if (options.controlPanel !== false) {
    window.PuppetClientControlPanel = {
      registerControl(definition) {
        registrations.push(definition);
        return () => {};
      }
    };
  }
  const context = vm.createContext({ window, console: silentConsole, document, setTimeout, clearTimeout });
  const run = (source, filename) => vm.runInContext(source, context, { filename });
  run(sharedSource, "Features/Perception-Shared.js");
  run(uiSource, "Features/Visual-Effects-UI.js");
  run(controlSource, "Features/Controls/Perception.js");
  return {
    window, document, context, registrations, publishes, subscribers,
    shared: window.PuppetClientPerceptionShared,
    emitMini(event) {
      for (const entry of [...subscribers]) {
        if (entry.controlId === "perception") entry.handler(event);
      }
    }
  };
}

function makeContext(selected, options = {}) {
  const ctx = {
    selected,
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
    onResponse(fn) { ctx.responseListeners.push(fn); return () => { const i = ctx.responseListeners.indexOf(fn); if (i >= 0) ctx.responseListeners.splice(i, 1); }; },
    onSelectionChange(fn) { ctx.selectionListeners.push(fn); return () => { const i = ctx.selectionListeners.indexOf(fn); if (i >= 0) ctx.selectionListeners.splice(i, 1); }; },
    onParticipantStatus(fn) { ctx.statusListeners.push(fn); return () => { const i = ctx.statusListeners.indexOf(fn); if (i >= 0) ctx.statusListeners.splice(i, 1); }; },
    getSetting(key, fallback, participantId) {
      const per = ctx.settings[participantId];
      if (per && Object.prototype.hasOwnProperty.call(per, key)) return plain(per[key]);
      return fallback;
    },
    setSetting(key, value, participantId) {
      if (!ctx.settings[participantId]) ctx.settings[participantId] = {};
      ctx.settings[participantId][key] = plain(value);
    },
    getControlStatus(controlId, participantId) { return ctx.statusInfo[participantId] || null; },
    getControlState(controlId, participantId) { return ctx.controlStates[participantId] || null; },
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
  return { workspace, cleanup, root: workspace.children[0] };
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
function cardFor(rootNode, key) { return byAttribute(rootNode, "data-perception-setting", key)[0] || null; }
function toggleInput(rootNode, ariaLabel) {
  let found = null;
  walk(rootNode, node => {
    if (!found && node.tagName === "INPUT" && node.getAttribute("aria-label") === ariaLabel) found = node;
  });
  return found;
}
function pillIn(card) {
  if (!card) return null;
  return byClass(card, "pc-perception-pill")[0] || null;
}
function statusNode(rootNode) { return byClass(rootNode, "ve-status")[0] || null; }
function setToggle(rootNode, label, checked) {
  const input = toggleInput(rootNode, label);
  assert.ok(input, "toggle exists: " + label);
  input.checked = checked;
  input.emit("change");
  return input;
}

test("Perception registers exact catalogue metadata and a compact two-toggle mini definition", () => {
  const env = loadWorkspace();
  assert.equal(env.registrations.length, 1, "one control registration");
  const definition = env.registrations[0];
  assert.equal(definition.id, EXPECTED_METADATA.id);
  assert.equal(definition.title, EXPECTED_METADATA.title);
  assert.equal(definition.description, EXPECTED_METADATA.description);
  assert.deepEqual(plain(definition.keywords), EXPECTED_METADATA.keywords);
  assert.equal(typeof definition.mount, "function");

  assert.ok(controlSource.includes("PuppetClientVisualEffectsUI"));
  assert.ok(controlSource.includes("PuppetClientPerceptionShared"));
  assert.ok(controlSource.includes("ve-feature"));
  assert.ok(controlSource.includes("data-control-id"));
  assert.ok(/\bmini\s*:/.test(controlSource), "contains mini definition");
  assert.ok(controlSource.includes("PuppetClientMiniShared"), "connects to shared mini state bus");
  assert.ok(controlSource.includes('"perception.set"'), "uses the real set command literal");
  assert.equal(/ROOT\.PuppetClientMini(?:Shared|Controls)\./.test(controlSource), false,
    "optional mini globals use optional chaining");
  for (const [key, metadata] of Object.entries(EXPECTED_METADATA)) {
    const values = Array.isArray(metadata) ? metadata : [metadata];
    for (const value of values) {
      if (key === "keywords" || key === "id" || key === "title" || key === "description") {
        assert.ok(controlSource.includes(JSON.stringify(value)), "source keeps catalogue value: " + value);
      }
    }
  }
  for (const copy of Object.values(OPTION_COPY)) {
    assert.ok(controlSource.includes(JSON.stringify(copy.title)), "source keeps option title: " + copy.title);
    assert.ok(controlSource.includes(JSON.stringify(copy.description)), "source keeps option description: " + copy.description);
  }
  const forbidden = [
    /\bsetInterval\s*\(/, /\bsetTimeout\s*\(/, /\brequestAnimationFrame\s*\(/,
    /\bMutationObserver\b/, /\bResizeObserver\b/, /\bfetch\s*\(/, /\bXMLHttpRequest\b/,
    /\bWebSocket\b/, /\binnerHTML\b/, /\beval\s*\(/, /\bnew\s+Function\s*\(/, /\blocalStorage\b/
  ];
  for (const pattern of forbidden) {
    assert.equal(pattern.test(controlSource), false, "workspace avoids " + pattern);
  }

  const mini = definition.mini;
  assert.ok(mini && typeof mini === "object");
  assert.equal(mini.title, "Perception");
  assert.equal(typeof mini.width, "number");
  assert.equal(typeof mini.read, "function");
  assert.equal(typeof mini.normalise, "function");
  assert.equal(typeof mini.apply, "function");
  assert.equal(Array.isArray(mini.controls), true);
  assert.deepEqual(plain(mini.controls.map(control => control.type)), ["toggle", "toggle"]);
  assert.deepEqual(plain(mini.controls.map(control => control.label)), ["Clothing Changes", "Restraint Changes"]);
  assert.deepEqual(plain(mini.controls.map(control => control.key)), ["clothing", "restraints"]);
  assert.equal(mini.controls.some(control => control.key === "both" || /\bboth\b/i.test(control.label)), false,
    "obsolete Both control is absent from the mini window");
  assert.equal(/\bboth\b/i.test(controlSource), false,
    "obsolete Both UI/copy references are removed from the workspace source");

  // Read/apply/normalise share the exact two-field state.
  const api = {
    record: null,
    state: null,
    sets: [],
    sends: [],
    getControlState() { return this.record; },
    get(key, fallback) { return this.state == null ? fallback : this.state; },
    set(key, value) { this.sets.push([key, plain(value)]); this.state = plain(value); },
    send(command, payload) { this.sends.push([command, plain(payload)]); }
  };
  assert.deepEqual(plain(mini.read(api)), { clothing: false, restraints: false });
  api.record = { payload: { clothing: true, restraints: false, both: true } };
  assert.deepEqual(plain(mini.read(api)), { clothing: true, restraints: false });
  api.record = { payload: { clothing: true } };
  api.state = { restraints: true };
  assert.deepEqual(plain(mini.read(api)), { clothing: false, restraints: true });
  api.record = null;
  api.state = null;
  assert.deepEqual(plain(mini.read(api)), { clothing: false, restraints: false });
  assert.deepEqual(plain(mini.normalise({ clothing: 1, restraints: true, both: true })), {
    clothing: false, restraints: true
  });

  const input = { clothing: true, restraints: true };
  const applied = mini.apply(api, input);
  assert.deepEqual(plain(api.sets), [["state", { clothing: true, restraints: true }]]);
  assert.deepEqual(plain(api.sends), [["perception.set", { clothing: true, restraints: true }]]);
  assert.deepEqual(plain(applied), { clothing: true, restraints: true });
  assert.notEqual(applied, input, "apply returns a clone");
  assert.throws(() => mini.apply(api, { clothing: true }), /invalid/);
  assert.throws(() => mini.apply(api, null), /invalid/);
  assert.equal(api.sends.length, 1, "invalid input is never sent");

  // Descriptor get/set semantics preserve two independent options that can be
  // enabled together.
  const [clothingControl, restraintControl] = mini.controls;
  const off = { clothing: false, restraints: false };
  assert.equal(clothingControl.get(off), false);
  assert.equal(restraintControl.get(off), false);
  let state = clothingControl.set(off, true);
  assert.deepEqual(plain(state), { clothing: true, restraints: false });
  assert.equal(restraintControl.get(state), false, "Restraint Perception stays independent");
  state = restraintControl.set(state, true);
  assert.deepEqual(plain(state), { clothing: true, restraints: true },
    "both individual options can be enabled simultaneously");
  assert.equal(clothingControl.get(state), true);
  assert.equal(restraintControl.get(state), true);
  state = clothingControl.set(state, false);
  assert.deepEqual(plain(state), { clothing: false, restraints: true });
  assert.equal(restraintControl.get(state), true, "the other option is untouched");
  assert.equal(Object.prototype.hasOwnProperty.call(state, "both"), false,
    "Both is never stored as a state field");
  for (const key of SMALL_KEYS) assert.equal(typeof state[key], "boolean");
  assert.deepEqual(plain(mini.normalise({ clothing: false, restraints: true, both: true })), {
    clothing: false, restraints: true
  }, "legacy Both never overrides individual preferences");
});

test("workspace renders the two options with exact labels, descriptions and initial state", () => {
  const env = loadWorkspace();
  const ctx = makeContext({ id: "2", label: "Sub", bonded: true });
  const { workspace, cleanup, root } = mount(env, ctx);
  assert.ok(root, "workspace root mounted");
  assert.equal(root.getAttribute("data-control-id"), "perception");
  assert.ok(root.classList.contains("pc-perception"));
  assert.ok(root.classList.contains("ve-feature"));
  assert.equal(byClass(root, "pc-perception-card").length, 2, "two option cards");
  assert.equal(cardFor(root, "both"), null, "obsolete Both card is absent");
  assert.equal(/\bBoth\b/.test(root.textContent), false, "no Both UI copy remains");

  for (const key of ["clothing", "restraints"]) {
    const card = cardFor(root, key);
    assert.ok(card, "card exists: " + key);
    assert.ok(card.textContent.includes(OPTION_COPY[key].title), "card title: " + key);
    assert.ok(card.textContent.includes(OPTION_COPY[key].description), "card description: " + key);
    const pill = pillIn(card);
    assert.ok(pill, "state pill exists: " + key);
    assert.equal(pill.textContent, "Off");
    assert.equal(pill.getAttribute("data-control-state"), "off");
    assert.equal(card.classList.contains("pc-perception-card--active"), false);
  }
  for (const key of ["clothing", "restraints"]) {
    const input = toggleInput(root, OPTION_COPY[key].title);
    assert.ok(input, "toggle exists: " + key);
    assert.equal(input.type, "checkbox");
    assert.equal(input.checked, false);
    assert.equal(input.disabled, false);
  }
  const status = statusNode(root);
  assert.ok(status);
  assert.equal(status.dataset.tone, "neutral");
  assert.ok(status.textContent.includes("All perception options are off."));
  assert.ok(root.textContent.includes("Selected Puppet: Sub · ID 2 · Connected"));

  // No selection / unverified tether disable controls and explain why.
  const empty = makeContext(null);
  const emptyMount = mount(env, empty);
  for (const copy of Object.values(OPTION_COPY)) {
    assert.equal(toggleInput(emptyMount.root, copy.title).disabled, true);
  }
  assert.ok(emptyMount.root.textContent.includes("No Puppet selected"));
  assert.ok(statusNode(emptyMount.root).textContent.includes("Choose a Puppet"));

  const unbonded = makeContext({ id: "7", label: "Offline", bonded: false });
  const unbondedMount = mount(env, unbonded);
  for (const copy of Object.values(OPTION_COPY)) {
    assert.equal(toggleInput(unbondedMount.root, copy.title).disabled, true);
  }
  assert.equal(statusNode(unbondedMount.root).dataset.tone, "pending");
  assert.ok(statusNode(unbondedMount.root).textContent.includes("not verified"));

  cleanup();
  emptyMount.cleanup();
  unbondedMount.cleanup();
});

test("workspace toggles preserve independence, persist locally, publish to the mini bus and send perception.set", () => {
  const env = loadWorkspace();
  const ctx = makeContext({ id: "2", label: "Sub", bonded: true });
  const { workspace, cleanup, root } = mount(env, ctx);
  const status = statusNode(root);

  // Clothing on.
  setToggle(root, OPTION_COPY.clothing.title, true);
  assert.equal(ctx.sent.length, 1);
  assert.deepEqual(ctx.sent[0], {
    command: "perception.set",
    payload: { clothing: true, restraints: false },
    participantId: "2",
    requestId: 1
  });
  assert.deepEqual(plain(ctx.settings["2"].state), { clothing: true, restraints: false });
  assert.deepEqual(env.publishes.at(-1), {
    controlId: "perception", peerId: "2", source: "workspace",
    state: { clothing: true, restraints: false }
  });
  assert.equal(pillIn(cardFor(root, "clothing")).textContent, "On");
  assert.equal(pillIn(cardFor(root, "clothing")).getAttribute("data-control-state"), "on");
  assert.ok(cardFor(root, "clothing").classList.contains("pc-perception-card--active"));
  assert.equal(toggleInput(root, OPTION_COPY.restraints.title).checked, false);
  assert.equal(pillIn(cardFor(root, "restraints")).textContent, "Off");
  assert.equal(status.dataset.tone, "pending");
  assert.ok(status.textContent.includes("Applying Perception"));

  // Wrong peer ignored; matching ok confirms.
  ctx.respond({
    from: "9", command: "perception.set", requestId: 1,
    status: "ok", result: { clothing: true, restraints: false }
  });
  assert.equal(status.dataset.tone, "pending", "response from another peer ignored");
  ctx.respond({
    from: "2", command: "perception.set", requestId: 1,
    status: "ok", result: { clothing: true, restraints: false }
  });
  assert.equal(status.dataset.tone, "neutral");
  assert.ok(status.textContent.includes("Puppet confirmed: Perception is active."));

  // Restraints on: both independent options are enabled simultaneously.
  setToggle(root, OPTION_COPY.restraints.title, true);
  assert.equal(ctx.sent.length, 2);
  assert.deepEqual(ctx.sent[1].payload, { clothing: true, restraints: true });
  assert.equal(toggleInput(root, OPTION_COPY.clothing.title).checked, true);
  assert.equal(toggleInput(root, OPTION_COPY.restraints.title).checked, true);
  assert.equal(pillIn(cardFor(root, "clothing")).textContent, "On");
  assert.equal(pillIn(cardFor(root, "restraints")).textContent, "On");
  assert.ok(cardFor(root, "clothing").classList.contains("pc-perception-card--active"));
  assert.ok(cardFor(root, "restraints").classList.contains("pc-perception-card--active"));
  assert.deepEqual(env.publishes.at(-1).state, { clothing: true, restraints: true });
  ctx.respond({ from: "2", command: "perception.set", requestId: 2, status: "queued" });
  assert.equal(status.dataset.tone, "pending");
  assert.ok(status.textContent.includes("pending delivery"));

  // Turning Clothing off leaves Restraints on.
  setToggle(root, OPTION_COPY.clothing.title, false);
  assert.equal(ctx.sent.length, 3);
  assert.deepEqual(ctx.sent[2].payload, { clothing: false, restraints: true });
  assert.equal(toggleInput(root, OPTION_COPY.clothing.title).checked, false);
  assert.equal(toggleInput(root, OPTION_COPY.restraints.title).checked, true);
  assert.equal(pillIn(cardFor(root, "clothing")).textContent, "Off");
  assert.equal(pillIn(cardFor(root, "restraints")).textContent, "On");
  assert.equal(cardFor(root, "clothing").classList.contains("pc-perception-card--active"), false);
  assert.equal(cardFor(root, "restraints").classList.contains("pc-perception-card--active"), true);
  assert.deepEqual(plain(ctx.settings["2"].state), { clothing: false, restraints: true });
  ctx.respond({
    from: "2", command: "perception.set", requestId: 3,
    status: "failed", error: { message: "Puppet rejected the command" }
  });
  assert.equal(status.dataset.tone, "error");
  assert.ok(status.textContent.includes("Could not apply Perception: Puppet rejected the command"));

  // Turning Clothing back on while Restraints stays on enables both together.
  setToggle(root, OPTION_COPY.clothing.title, true);
  assert.equal(ctx.sent.length, 4);
  assert.deepEqual(ctx.sent[3].payload, { clothing: true, restraints: true });
  assert.equal(toggleInput(root, OPTION_COPY.clothing.title).checked, true);
  assert.equal(toggleInput(root, OPTION_COPY.restraints.title).checked, true);
  for (const key of ["clothing", "restraints"]) {
    assert.equal(pillIn(cardFor(root, key)).textContent, "On");
  }
  ctx.respond({
    from: "2", command: "perception.set", requestId: 4,
    status: "ok", result: { clothing: true, restraints: true }
  });
  assert.equal(status.dataset.tone, "neutral");

  // Turning both independent options off sends all-off state.
  setToggle(root, OPTION_COPY.restraints.title, false);
  setToggle(root, OPTION_COPY.clothing.title, false);
  assert.equal(ctx.sent.length, 6);
  assert.deepEqual(ctx.sent[5].payload, { clothing: false, restraints: false });
  assert.deepEqual(env.publishes.at(-1).state, { clothing: false, restraints: false });
  for (const key of ["clothing", "restraints"]) {
    assert.equal(toggleInput(root, OPTION_COPY[key].title).checked, false);
    assert.equal(pillIn(cardFor(root, key)).textContent, "Off");
  }
  assert.ok(status.textContent.includes("Turning all Perception options off"));
  ctx.respond({ from: "2", command: "perception.set", requestId: 6, status: "timeout" });
  assert.equal(status.dataset.tone, "pending");
  assert.ok(status.textContent.includes("no confirmation yet"));

  cleanup();
});

test("workspace loads saved state, mirrors mini events, guards optional globals and cleans up", () => {
  const env = loadWorkspace();
  const ctx = makeContext({ id: "2", label: "Sub", bonded: true }, {
    controlStates: { "2": { payload: { clothing: true, restraints: true }, revision: 2 } },
    settings: { "3": { state: { clothing: false, restraints: true } } }
  });
  const { workspace, cleanup, root } = mount(env, ctx);
  for (const copy of Object.values(OPTION_COPY)) {
    assert.equal(toggleInput(root, copy.title).checked, true, "saved control state loaded: " + copy.title);
  }
  assert.equal(cardFor(root, "both"), null, "saved legacy data does not create a Both control");
  assert.equal(env.subscribers.length, 1, "workspace subscribed to the mini bus");
  assert.equal(env.subscribers[0].controlId, "perception");

  // Mini-originated change updates the workspace controls.
  env.emitMini({
    controlId: "perception", peerId: "2", source: "mini",
    state: { clothing: true, restraints: false }
  });
  assert.equal(toggleInput(root, OPTION_COPY.clothing.title).checked, true);
  assert.equal(toggleInput(root, OPTION_COPY.restraints.title).checked, false);
  assert.equal(pillIn(cardFor(root, "restraints")).textContent, "Off");
  assert.ok(statusNode(root).textContent.includes("Perception is enabled in your saved settings."));

  // Events from the workspace itself, another peer or malformed payloads are ignored.
  env.emitMini({ controlId: "perception", peerId: "2", source: "workspace", state: { clothing: false, restraints: false } });
  assert.equal(toggleInput(root, OPTION_COPY.clothing.title).checked, true);
  env.emitMini({ controlId: "perception", peerId: "9", source: "mini", state: { clothing: false, restraints: false } });
  assert.equal(toggleInput(root, OPTION_COPY.clothing.title).checked, true);
  env.emitMini({ controlId: "perception", peerId: "2", source: "mini", state: { clothing: true } });
  assert.equal(toggleInput(root, OPTION_COPY.restraints.title).checked, false);

  // Selection change loads that Puppet's saved fallback setting without sending.
  ctx.select({ id: "3", label: "Alt", bonded: true });
  assert.equal(ctx.sent.length, 0);
  assert.equal(toggleInput(root, OPTION_COPY.clothing.title).checked, false);
  assert.equal(toggleInput(root, OPTION_COPY.restraints.title).checked, true);
  assert.ok(root.textContent.includes("Selected Puppet: Alt · ID 3 · Connected"));

  // Tether status changes disable/enable the toggles.
  ctx.participantStatus({ id: "3", label: "Alt", bonded: false });
  for (const copy of Object.values(OPTION_COPY)) {
    assert.equal(toggleInput(root, copy.title).disabled, true);
  }
  assert.ok(statusNode(root).textContent.includes("not verified"));
  ctx.participantStatus({ id: "3", label: "Alt", bonded: true });
  for (const copy of Object.values(OPTION_COPY)) {
    assert.equal(toggleInput(root, copy.title).disabled, false);
  }

  // Cleanup removes DOM and listeners and ignores later input.
  const sentBefore = ctx.sent.length;
  cleanup();
  assert.equal(workspace.children.length, 0, "workspace root removed");
  assert.equal(ctx.responseListeners.length, 0);
  assert.equal(ctx.selectionListeners.length, 0);
  assert.equal(ctx.statusListeners.length, 0);
  assert.equal(env.subscribers.length, 0, "mini subscription removed");
  setToggle(root, OPTION_COPY.clothing.title, true);
  assert.equal(ctx.sent.length, sentBefore, "destroyed workspace ignores input");
  cleanup();
  assert.equal(workspace.children.length, 0, "cleanup is idempotent");

  // Optional mini globals may be absent; workspace still registers and works.
  const guarded = loadWorkspace({ miniBus: false, miniControls: false });
  const guardedCtx = makeContext({ id: "2", label: "Sub", bonded: true });
  const guardedMount = mount(guarded, guardedCtx);
  setToggle(guardedMount.root, OPTION_COPY.restraints.title, true);
  assert.equal(guardedCtx.sent.length, 1);
  assert.deepEqual(guardedCtx.sent[0].payload, { clothing: false, restraints: true });
  assert.deepEqual(plain(guardedCtx.settings["2"].state), { clothing: false, restraints: true });
  guardedMount.cleanup();
});

function createPanelEnv() {
  const document = new FakeDocument();
  const windowObj = {
    document,
    console: silentConsole,
    innerWidth: 1280,
    innerHeight: 720
  };
  windowObj.window = windowObj;
  windowObj.addEventListener = () => {};
  windowObj.removeEventListener = () => {};
  windowObj.requestAnimationFrame = fn => { if (typeof fn === "function") fn(); return 1; };
  windowObj.cancelAnimationFrame = () => {};

  let stored = {};
  let saves = 0;
  const store = {
    getMiniWindows() { return JSON.parse(JSON.stringify(stored)); },
    setMiniWindows(value) {
      saves += 1;
      stored = JSON.parse(JSON.stringify(value));
      return Promise.resolve();
    }
  };
  let peer = { id: "7", label: "Puppet", bonded: true, metadata: {} };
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
    const saved = plain(settings.get(settingKey(controlId, participantId)) || {});
    const record = records.get(settingKey(controlId, participantId));
    if (record) {
      saved.state = plain(record.payload);
      saved.controlStatus = record.status;
    }
    return saved;
  };
  const puppeteer = {
    getSelectedParticipant() { return peer ? plain(peer) : null; },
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
      current[key] = plain(value);
      settings.set(k, current);
      return value;
    },
    getControlState(controlId, participantId) {
      const pid = participantId != null ? String(participantId) : (peer ? String(peer.id) : null);
      const record = records.get(settingKey(controlId, pid));
      return record ? plain(record) : null;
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
      sent.push({ command, payload: plain(payload), participantId: participantId != null ? String(participantId) : null, requestId });
      return requestId;
    },
    onResponse(fn) { responses.add(fn); return () => responses.delete(fn); },
    onSelectionChange(fn) { selections.add(fn); return () => selections.delete(fn); },
    onParticipantStatus(fn) { statuses.add(fn); return () => statuses.delete(fn); },
    registerFeature(def) { features.push(def); return () => {}; },
    openFeature(id) { return true; }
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
  assert.ok(manager && panel && shared, "mini manager and control panel loaded");

  const apiRef = {
    getSelectedParticipant() { return peer ? plain(peer) : null; },
    getParticipants() { return peer ? [plain(peer)] : []; },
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
  const feature = features.find(item => item.id === "control");
  assert.ok(feature, "Control Panel registered its feature");
  const panelWorkspace = new FakeElement("section", document);
  document.body.appendChild(panelWorkspace);
  const unmountPanel = feature.mount(apiRef, panelWorkspace);

  return {
    window: windowObj, document, context, manager, shared, panel, puppeteer, store,
    apiRef, panelWorkspace, settings, records, sent, unmountPanel,
    get stored() { return plain(stored); },
    get saves() { return saves; },
    runFile(relative) { vm.runInContext(read(relative), context, { filename: relative }); },
    setPeer(next) {
      peer = next;
      for (const fn of [...selections]) fn(peer ? plain(peer) : null);
    }
  };
}

function miniLayerRoots(env) {
  const layer = env.document.getElementById("pc-mini-layer");
  return layer ? layer.children : [];
}
function miniRootFor(env, id) {
  return miniLayerRoots(env).find(node => node.dataset && node.dataset.control === id) || null;
}

test("workspace and real Universal Pinned Mini Controls share Perception state end to end", () => {
  const env = createPanelEnv();
  env.runFile("Features/Visual-Effects-Shared.js");
  env.runFile("Features/Visual-Effects-UI.js");
  env.runFile("Features/Perception-Shared.js");
  env.runFile("Features/Controls/Perception.js");

  assert.ok(env.panel.getMiniDefinition("perception"), "Perception mini registered through Control Panel");
  env.panel.open("perception");
  const workspace = env.panelWorkspace;
  const clothingInput = () => byAttribute(workspace, "aria-label", OPTION_COPY.clothing.title)[0] || null;
  const restraintInput = () => byAttribute(workspace, "aria-label", OPTION_COPY.restraints.title)[0] || null;
  assert.ok(clothingInput() && restraintInput(), "workspace mounted with two toggles");
  assert.equal(byAttribute(workspace, "aria-label", "Both").length, 0, "Both toggle is absent from workspace");

  // Pin once, reuse the same window instead of duplicating.
  env.manager.pin("perception");
  const root = miniRootFor(env, "perception");
  assert.ok(root, "pinned mini window exists");
  assert.ok(env.stored.perception, "pin position persisted through the shared mini storage");
  assert.equal(byClass(root, "pc-mini-toggle").length, 2, "mini offers two direct toggles");
  for (const label of ["Clothing Changes", "Restraint Changes"]) {
    assert.ok(root.textContent.includes(label), "mini label present: " + label);
  }
  assert.equal(/\bBoth\b/.test(root.textContent), false, "mini window does not show Both");
  env.manager.pin("perception");
  assert.equal(miniLayerRoots(env).length, 1, "re-pinning reuses the existing window");
  assert.equal(miniRootFor(env, "perception"), root);

  // Workspace edit reaches the mini immediately and sends the real command.
  const workspaceClothing = clothingInput();
  workspaceClothing.checked = true;
  workspaceClothing.emit("change");
  let lastSent = env.sent[env.sent.length - 1];
  assert.equal(lastSent.command, "perception.set");
  assert.deepEqual(plain(lastSent.payload), { clothing: true, restraints: false });
  assert.deepEqual(plain(env.settings.get("perception:7").state), { clothing: true, restraints: false });
  let miniToggles = byClass(root, "pc-mini-toggle");
  assert.deepEqual(miniToggles.map(input => input.checked), [true, false],
    "mini reflects workspace edits immediately");

  // Mini Restraint toggle enables the second option and updates the workspace.
  miniToggles[1].checked = true;
  miniToggles[1].emit("change");
  lastSent = env.sent[env.sent.length - 1];
  assert.equal(lastSent.command, "perception.set");
  assert.deepEqual(plain(lastSent.payload), { clothing: true, restraints: true });
  assert.equal(clothingInput().checked, true);
  assert.equal(restraintInput().checked, true);
  assert.deepEqual(plain(env.settings.get("perception:7").state), { clothing: true, restraints: true });

  // Mini Clothing toggle off keeps Restraints on in both views.
  miniToggles[0].checked = false;
  miniToggles[0].emit("change");
  lastSent = env.sent[env.sent.length - 1];
  assert.deepEqual(plain(lastSent.payload), { clothing: false, restraints: true });
  assert.equal(clothingInput().checked, false);
  assert.equal(restraintInput().checked, true);
  miniToggles = byClass(root, "pc-mini-toggle");
  assert.deepEqual(miniToggles.map(input => input.checked), [false, true]);

  // Open-full-workspace and unpin use the existing mini actions.
  const openButton = byClass(root, "pc-mini-open")[0];
  assert.ok(openButton, "open full workspace action exists");
  openButton.click();
  assert.ok(byClass(env.panelWorkspace, "pc-perception").length >= 1, "open full workspace shows Perception");
  const unpinButton = byClass(root, "pc-mini-unpin")[0];
  assert.ok(unpinButton, "unpin action exists");
  unpinButton.click();
  assert.equal(env.manager.isPinned("perception"), false);
  assert.equal(miniRootFor(env, "perception"), null);

  // Pin again, then close the main control panel by changing selection. The
  // mini remains available and still drives the selected Puppet's command.
  env.manager.pin("perception");
  const reopened = miniRootFor(env, "perception");
  assert.ok(reopened);
  env.setPeer({ id: "8", label: "Next", bonded: true, metadata: {} });
  assert.ok(miniRootFor(env, "perception"), "mini remains pinned when the main panel closes");
  const reopenedToggles = byClass(reopened, "pc-mini-toggle");
  reopenedToggles[1].checked = true;
  reopenedToggles[1].emit("change");
  lastSent = env.sent[env.sent.length - 1];
  assert.equal(lastSent.command, "perception.set");
  assert.equal(lastSent.participantId, "8");
  assert.deepEqual(plain(lastSent.payload), { clothing: false, restraints: true });
  assert.deepEqual(plain(env.settings.get("perception:8").state), { clothing: false, restraints: true });
  assert.ok(env.saves > 0, "mini pin persistence writes through the account store adapter");

  env.unmountPanel();
});
