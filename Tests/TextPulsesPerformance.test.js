"use strict";

// Responsiveness and DOM-work coverage for the Text Pulses control menu.
// Counts real DOM writes through the fake DOM and verifies that:
// - slider input events do not run full control sync or derived writes;
// - committed changes send/save once and unchanged commits send nothing;
// - pool edits reuse row nodes instead of rebuilding the full list;
// - programmatic loads, responses and mini sync still update every control;
// - shared visual-effect widgets skip unchanged DOM writes.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

const sharedSource = read("Features/Text-Pulses-Shared.js");
const controlSource = read("Features/Controls/Text-Pulses.js");
const uiSource = read("Features/Visual-Effects-UI.js");

const plain = value => JSON.parse(JSON.stringify(value));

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
    const target = now + ms;
    let guard = 0;
    while (guard < 10000) {
      guard += 1;
      let due = null;
      for (const [id, item] of timers) {
        if (item.at <= target && (!due || item.at < due[1].at)) due = [id, item];
      }
      if (!due) break;
      const [id, item] = due;
      timers.delete(id);
      now = item.at;
      item.fn();
    }
    now = target;
  }
  return { now: () => now, setTimeout: setTimeoutFn, clearTimeout: clearTimeoutFn, advance, timers };
}

class FakeElement {
  constructor(tag, document) {
    this.tagName = String(tag || "").toUpperCase();
    this.ownerDocument = document || null;
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this.dataset = {};
    this.style = { setProperty(name, value) { this[String(name)] = String(value); } };
    this.listeners = {};
    this._className = "";
    this._value = "";
    this._checked = false;
    this._disabled = false;
    this._textContentValue = "";
    this.id = "";
    this.hidden = false;
    this.type = "";
    this.min = "";
    this.max = "";
    this.step = "";
    this.title = "";
    this.rows = 0;
    this.placeholder = "";
    this.maxLength = 0;
    this.clientWidth = 0;
    this.clientHeight = 0;
  }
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
    if (!this.children.length) return this._textContentValue;
    return this._textContentValue + this.children.map(child => child.textContent || "").join("");
  }
  set textContent(value) {
    writes.textContent += 1;
    this._textContentValue = String(value === undefined || value === null ? "" : value);
    this.children = [];
  }
  set innerHTML(value) {
    writes.innerHTML += 1;
    this.children = [];
    this._textContentValue = String(value === undefined || value === null ? "" : value);
  }
  get innerHTML() { return this._textContentValue; }
  setAttribute(name, value) {
    writes.setAttribute += 1;
    this.attributes[String(name)] = String(value);
    if (name === "id") this.id = String(value);
    if (name === "class") this._className = String(value);
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, String(name))
      ? this.attributes[String(name)] : null;
  }
  hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, String(name)); }
  removeAttribute(name) { delete this.attributes[String(name)]; }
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
  contains(node) { return node === this || this.children.some(child => child.contains?.(node)); }
  getBoundingClientRect() {
    return { width: this.clientWidth, height: this.clientHeight, left: 0, top: 0, right: this.clientWidth, bottom: this.clientHeight };
  }
}

function walk(node, visit) {
  if (!node || typeof node !== "object") return;
  visit(node);
  for (const child of node.children || []) walk(child, visit);
}

function findAll(start, predicate) {
  const found = [];
  walk(start, node => { if (predicate(node)) found.push(node); });
  return found;
}

function hasClass(node, name) {
  return String(node && node.className || "").split(/\s+/).includes(name);
}

function findByClass(start, name) {
  return findAll(start, node => hasClass(node, name));
}

function findByLabel(start, label, type) {
  return findAll(start, node =>
    node.getAttribute && node.getAttribute("aria-label") === label &&
    (type === undefined || node.type === type)
  );
}

function findButton(start, text) {
  return findAll(start, node => node.tagName === "BUTTON" && node.textContent === text)[0] || null;
}

function createEnvironment() {
  const document = {
    listeners: {},
    activeElement: null,
    head: null,
    body: null,
    documentElement: null,
    createElement(tag) { return new FakeElement(tag, document); },
    getElementById(id) {
      let found = null;
      walk(document.documentElement, node => { if (!found && node.id === id) found = node; });
      return found;
    },
    addEventListener(type, handler) { (document.listeners[type] ||= []).push(handler); },
    removeEventListener(type, handler) {
      if (document.listeners[type]) document.listeners[type] = document.listeners[type].filter(item => item !== handler);
    }
  };
  document.documentElement = new FakeElement("html", document);
  document.head = new FakeElement("head", document);
  document.body = new FakeElement("body", document);
  document.documentElement.append(document.head, document.body);

  const clock = createClock();
  const logger = { info() {}, warn() {}, error() {}, log() {} };
  const window = {
    window: null,
    document,
    console: logger,
    innerWidth: 1280,
    innerHeight: 720,
    performance: { now: () => clock.now() },
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    addEventListener() {},
    removeEventListener() {},
    matchMedia() { return { matches: false, addEventListener() {}, removeEventListener() {} }; }
  };
  window.window = window;
  const context = vm.createContext({
    window, document, console: logger,
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    Math, JSON, Object, Array, String, Number, Map, Set, Date, Boolean, RegExp, parseInt, parseFloat
  });
  return { window, document, context, clock, logger };
}

function makeControlEnv() {
  const env = createEnvironment();
  vm.runInContext(sharedSource, env.context, { filename: "Features/Text-Pulses-Shared.js" });
  env.S = env.window.PuppetClientTextPulsesShared;
  vm.runInContext(uiSource, env.context, { filename: "Features/Visual-Effects-UI.js" });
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
  vm.runInContext(controlSource, env.context, { filename: "Features/Controls/Text-Pulses.js" });
  env.registration = registration;
  return env;
}

function mountControl(env, options = {}) {
  const registration = env.registration;
  assert.ok(registration, "control must register with the control panel");
  const selected = options.selected || { id: "2", label: "Alice", bonded: true };
  const settings = options.settings ? { ...options.settings } : {};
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
    getControlState() { return options.controlState || null; },
    getControlStatus() { return null; },
    setStatus() {}
  };
  const workspace = env.document.createElement("div");
  env.document.body.append(workspace);
  const cleanup = registration.mount(context, workspace);
  assert.equal(typeof cleanup, "function", "mount must return a cleanup function");
  const rootNode = findByClass(workspace, "pc-text-pulses-control")[0];
  assert.ok(rootNode, "control root must render");
  const stage = findByClass(workspace, "pc-tp-preview-stage")[0];
  const statusNode = findByClass(workspace, "ve-status")[0];
  return {
    workspace, root: rootNode, stage, statusNode, context, settings, sent,
    handlers, cleanup, selected, setSettingCalls: () => setSettingCalls
  };
}

function miniHandler(env) {
  const entry = env.miniSubscriptions.find(item => item.id === "text-pulses");
  return entry ? entry.handler : null;
}

test("slider input events skip full control sync and derived writes; change sends once", () => {
  const env = makeControlEnv();
  const mount = mountControl(env);
  resetWrites();

  const range = findByLabel(mount.workspace, "Text size", "range")[0];
  assert.ok(range);
  range.value = "48";
  resetWrites();
  range.dispatch("input");
  assert.equal(mount.sent.length, 0, "slider input does not send");
  assert.equal(mount.setSettingCalls(), 0, "slider input does not save");
  assert.equal(writes.textContent, 0, "unrelated labels and summaries are not rewritten on input");
  assert.equal(writes.setAttribute, 0, "segmented aria-pressed buttons are not rewritten on input");
  assert.equal(writes.value, 1, "only the slider number readout is updated");

  resetWrites();
  range.dispatch("change");
  assert.equal(mount.sent.length, 1, "slider change sends exactly once");
  assert.equal(mount.sent[0].payload.appearance.fontSize, 48);
  assert.equal(mount.setSettingCalls(), 1, "slider change saves once");
  assert.equal(env.publishCalls, 1, "mini bus publishes once");
  assert.equal(writes.textContent <= 1, true, "only the status line can change on commit");
  assert.equal(writes.setAttribute, 0, "all other controls stay untouched on slider change");
  assert.equal(findByClass(mount.workspace, "pc-tp-interval-caption")[0].textContent, "Every 1 minute — time between pulses.");
  mount.cleanup();
});

test("burst edits update only affected burst UI and send once", () => {
  const env = makeControlEnv();
  const mount = mountControl(env);
  findButton(mount.workspace, "Burst").click();
  const sentAfterMode = mount.sent.length;
  assert.equal(mount.sent[sentAfterMode - 1].payload.mode, "burst");

  const gapRange = findByLabel(mount.workspace, "Delay between pulses in a burst", "range")[0];
  assert.ok(gapRange);
  gapRange.value = "800";
  resetWrites();
  gapRange.dispatch("input");
  assert.equal(mount.sent.length, sentAfterMode, "input does not send");
  assert.equal(writes.textContent, 1, "only the burst info line is rewritten on gap input");
  assert.equal(writes.setAttribute, 2, "only the two changed preset buttons update aria-pressed");
  assert.equal(mount.statusNode.textContent.includes("Delay"), false);

  resetWrites();
  gapRange.dispatch("change");
  assert.equal(mount.sent.length, sentAfterMode + 1, "change sends once");
  assert.equal(mount.sent[mount.sent.length - 1].payload.burst.gapMs, 800);
  assert.equal(mount.sent[mount.sent.length - 1].payload.burst.preset, "custom");
  assert.equal(writes.textContent <= 1, true, "only the status line changes on commit");
  assert.equal(writes.setAttribute, 0, "preset buttons are already in sync on change");
  const burstInfo = findByClass(mount.workspace, "pc-tp-burst-info")[0];
  assert.equal(burstInfo.textContent.includes("0.8 s (overlapping animations)"), true);

  // Burst count input only flips the preset; it does not rewrite derived text.
  const countRange = findByLabel(mount.workspace, "Pulses per burst", "range")[0];
  countRange.value = "4";
  resetWrites();
  countRange.dispatch("input");
  assert.equal(mount.sent.length, sentAfterMode + 1);
  assert.equal(writes.textContent, 0, "count input does not touch derived text");
  assert.equal(writes.setAttribute, 0, "preset is already custom");
  mount.cleanup();
});

test("unchanged values do not send, save or rewrite control state", () => {
  const env = makeControlEnv();
  const mount = mountControl(env);
  resetWrites();

  const range = findByLabel(mount.workspace, "Text size", "range")[0];
  range.value = "32";
  range.dispatch("input");
  range.dispatch("change");
  assert.equal(mount.sent.length, 0, "unchanged slider value sends nothing");
  assert.equal(mount.setSettingCalls(), 0, "unchanged slider value saves nothing");

  const enable = findByLabel(mount.workspace, "Enable Text Pulses", "checkbox")[0];
  enable.checked = false;
  enable.dispatch("change");
  assert.equal(mount.sent.length, 0, "unchanged toggle sends nothing");

  findButton(mount.workspace, "Single pulse").click();
  assert.equal(mount.sent.length, 0, "already active mode sends nothing");

  const firstCheck = findByClass(mount.workspace, "pc-tp-pool-check")[0];
  firstCheck.dispatch("change");
  assert.equal(mount.sent.length, 0, "unchanged pool checkbox sends nothing");

  const firstText = findByClass(mount.workspace, "pc-tp-pool-text")[0];
  firstText.value = "  Good pet.  ";
  firstText.dispatch("change");
  assert.equal(mount.sent.length, 0, "unchanged trimmed pool text sends nothing");
  assert.equal(firstText.value, "Good pet.", "trimmed text is shown without sending");

  firstText.value = "New text";
  firstText.dispatch("change");
  assert.equal(mount.sent.length, 1, "a real change sends exactly once");
  assert.equal(mount.sent[0].payload.pool[0].text, "New text");
  assert.equal(mount.setSettingCalls(), 1);
  mount.cleanup();
});

test("pool edits reuse row nodes, keep values and avoid full list rebuilds", () => {
  const env = makeControlEnv();
  const mount = mountControl(env);
  const rowsBefore = findByClass(mount.workspace, "pc-tp-pool-row");
  assert.equal(rowsBefore.length, 3);
  resetWrites();

  const textarea = findByClass(mount.workspace, "pc-tp-pool-input")[0];
  textarea.value = "Hello\nWorld";
  findButton(mount.workspace, "Add entries").click();
  let rows = findByClass(mount.workspace, "pc-tp-pool-row");
  assert.equal(rows.length, 5);
  assert.equal(rows[0], rowsBefore[0], "existing row node reused");
  assert.equal(rows[1], rowsBefore[1], "existing row node reused");
  assert.equal(rows[2], rowsBefore[2], "existing row node reused");
  assert.equal(rows[3] !== rowsBefore[0] && rows[3] !== rowsBefore[1], true, "new row created for new entry");
  assert.equal(writes.innerHTML, 0, "pool list is never cleared through innerHTML");
  assert.equal(mount.sent[mount.sent.length - 1].payload.pool.length, 5);
  assert.equal(findByLabel(mount.workspace, "Entry 4 text")[0].value, "Hello");
  assert.equal(findByLabel(mount.workspace, "Enable entry 5")[0].checked, true);

  const secondText = findByClass(mount.workspace, "pc-tp-pool-text")[1];
  secondText.value = "Edited";
  secondText.dispatch("change");
  assert.equal(mount.sent[mount.sent.length - 1].payload.pool[1].text, "Edited");
  assert.equal(findByClass(mount.workspace, "pc-tp-pool-row")[1], rowsBefore[1], "text edit keeps row node");

  const firstCheck = findByClass(mount.workspace, "pc-tp-pool-check")[0];
  firstCheck.checked = false;
  firstCheck.dispatch("change");
  assert.equal(findByClass(mount.workspace, "pc-tp-pool-summary")[0].textContent, "4 of 5 entries enabled · 5 total");
  assert.equal(findByClass(mount.workspace, "pc-tp-pool-row")[0], rowsBefore[0], "toggle keeps row node");

  const removeFirst = findByClass(mount.workspace, "pc-tp-pool-remove")[0];
  removeFirst.click();
  rows = findByClass(mount.workspace, "pc-tp-pool-row");
  assert.equal(rows.length, 4);
  assert.equal(rows[0], rowsBefore[1], "remaining rows keep their nodes after removal");
  assert.equal(rows[1], rowsBefore[2]);
  assert.equal(rowsBefore[0].parentNode, null, "removed row leaves the DOM");
  assert.equal(mount.sent[mount.sent.length - 1].payload.pool.length, 4);
  assert.equal(findByClass(mount.workspace, "pc-tp-pool-text")[0].value, "Edited");
  assert.equal(findByLabel(mount.workspace, "Entry 1 text")[0].getAttribute("aria-label"), "Entry 1 text");

  findButton(mount.workspace, "Clear pool").click();
  assert.equal(findByClass(mount.workspace, "pc-tp-pool-row").length, 0);
  assert.equal(findByClass(mount.workspace, "pc-tp-pool-summary")[0].textContent, "0 of 0 entries enabled · 0 total");
  assert.equal(writes.innerHTML, 0);

  findButton(mount.workspace, "Restore examples").click();
  rows = findByClass(mount.workspace, "pc-tp-pool-row");
  assert.equal(rows.length, 3);
  assert.equal(findByClass(mount.workspace, "pc-tp-pool-summary")[0].textContent, "3 of 3 entries enabled · 3 total");
  assert.equal(writes.innerHTML, 0, "no innerHTML rebuild during any pool operation");
  mount.cleanup();
});

test("programmatic loads, responses and mini sync still update every control", () => {
  const env = makeControlEnv();
  const S = env.S;
  const mount = mountControl(env);
  resetWrites();
  assert.equal(typeof miniHandler(env), "function", "mini bus subscription registered");

  const custom = plain(S.textPulsesDefaults());
  custom.enabled = true;
  custom.mode = "burst";
  custom.interval = { value: 30, unit: "seconds" };
  custom.burst = { ...custom.burst, preset: "double", count: 2, gapMs: 700, overlap: true };
  custom.appearance = { ...custom.appearance, fontSize: 52, color: "#00ff88" };
  custom.pool = [
    { id: "x-1", text: "Alpha", enabled: true },
    { id: "x-2", text: "Beta", enabled: false }
  ];
  mount.settings["2:state"] = custom;
  mount.handlers.selection({ id: "2", label: "Alice", bonded: true });
  assert.equal(mount.sent.length, 0, "loading participant state does not send");
  assert.equal(findByLabel(mount.workspace, "Enable Text Pulses", "checkbox")[0].checked, true);
  assert.equal(findButton(mount.workspace, "Burst").getAttribute("aria-pressed"), "true");
  assert.equal(findByLabel(mount.workspace, "Text size", "range")[0].value, "52");
  assert.equal(findByLabel(mount.workspace, "Text colour", "color")[0].value, "#00ff88");
  assert.equal(findByClass(mount.workspace, "pc-tp-interval-value")[0].value, "30");
  assert.equal(findByClass(mount.workspace, "pc-tp-burst-info")[0].parentNode.parentNode.hidden, false);
  let rows = findByClass(mount.workspace, "pc-tp-pool-row");
  assert.equal(rows.length, 2);
  assert.equal(findByClass(mount.workspace, "pc-tp-pool-text")[0].value, "Alpha");
  assert.equal(findByClass(mount.workspace, "pc-tp-pool-text")[1].value, "Beta");
  assert.equal(findByClass(mount.workspace, "pc-tp-pool-check")[1].checked, false);
  assert.equal(findByClass(mount.workspace, "pc-tp-pool-summary")[0].textContent, "1 of 2 entries enabled · 2 total");

  // Mini window update applies the full state again without sending.
  const miniState = plain(S.textPulsesDefaults());
  miniState.enabled = true;
  miniState.mode = "burst";
  miniState.interval = { value: 5, unit: "seconds" };
  miniState.pool = [{ id: "m-1", text: "Mini", enabled: true }];
  miniHandler(env)({ source: "mini", peerId: "2", state: miniState });
  assert.equal(mount.sent.length, 0, "mini sync does not send back");
  assert.equal(env.publishCalls, 0, "mini sync does not re-publish");
  assert.equal(findButton(mount.workspace, "Burst").getAttribute("aria-pressed"), "true");
  assert.equal(findByClass(mount.workspace, "pc-tp-interval-value")[0].value, "5");
  rows = findByClass(mount.workspace, "pc-tp-pool-row");
  assert.equal(rows.length, 1);
  assert.equal(findByClass(mount.workspace, "pc-tp-pool-text")[0].value, "Mini");
  assert.equal(mount.statusNode.textContent, "Updated from pinned quick controls.");

  // Sovereign response result refreshes every control without an extra send.
  const toggle = findByLabel(mount.workspace, "Enable Text Pulses", "checkbox")[0];
  toggle.checked = false;
  toggle.dispatch("change");
  assert.equal(mount.sent.length, 1);
  const requestId = "req-" + mount.sent.length;
  const confirmed = plain(mount.sent[0].payload);
  confirmed.appearance.fontSize = 40;
  confirmed.pool = [{ id: "c-1", text: "Confirmed", enabled: true }];
  mount.handlers.response({
    from: "2", command: "text-pulses.set", status: "ok",
    requestId, controlRevision: 1, result: confirmed
  });
  assert.equal(mount.sent.length, 1, "response confirmation sends nothing");
  assert.equal(findByLabel(mount.workspace, "Text size", "range")[0].value, "40");
  assert.equal(findByClass(mount.workspace, "pc-tp-pool-text")[0].value, "Confirmed");
  assert.equal(findByClass(mount.workspace, "pc-tp-pool-row").length, 1);
  mount.cleanup();
});

test("shared visual-effects widgets skip unchanged DOM writes", () => {
  const env = makeControlEnv();
  const UI = env.UI;
  resetWrites();

  const slider = UI.slider({
    label: "Amount", value: 5, min: 0, max: 10, step: 1, decimals: 0, unit: "%"
  });
  resetWrites();
  slider.set(5);
  assert.equal(writes.value, 0, "setting the current slider value writes nothing");
  slider.set(7);
  assert.equal(writes.value, 2, "changed slider value paints range and number once");
  resetWrites();
  slider.set(7);
  assert.equal(writes.value, 0, "repeated same slider value writes nothing");
  slider.setDisabled(false);
  slider.setDisabled(false);
  assert.equal(writes.disabled, 0);
  slider.setDisabled(true);
  assert.equal(writes.disabled, 2);
  resetWrites();
  slider.setDisabled(true);
  assert.equal(writes.disabled, 0, "repeated same disabled state writes nothing");

  const segmented = UI.segmented({
    label: "Mode", options: [
      { value: "a", label: "A" }, { value: "b", label: "B" }
    ], value: "a"
  });
  resetWrites();
  segmented.set("a");
  assert.equal(writes.setAttribute, 0, "same segmented value writes no aria attributes");
  segmented.set("b");
  assert.equal(writes.setAttribute, 2, "changed segmented value updates both buttons once");
  resetWrites();
  segmented.set("b");
  assert.equal(writes.setAttribute, 0, "same segmented value writes nothing");
  segmented.setDisabled(false);
  segmented.setDisabled(false);
  assert.equal(writes.disabled, 0);
  segmented.setDisabled(true);
  assert.equal(writes.disabled, 2);
  resetWrites();
  segmented.setDisabled(true);
  assert.equal(writes.disabled, 0);

  const select = UI.select({
    label: "Weight", options: [{ value: "x", label: "X" }, { value: "y", label: "Y" }], value: "x"
  });
  resetWrites();
  select.set("x");
  assert.equal(writes.value, 0, "same select value writes nothing");
  select.set("y");
  assert.equal(writes.value, 1);
  resetWrites();
  select.set("y");
  assert.equal(writes.value, 0);

  const toggle = UI.toggle({ label: "On", checked: false });
  resetWrites();
  toggle.setDisabled(false);
  toggle.setDisabled(false);
  assert.equal(writes.disabled, 0);
  toggle.setDisabled(true);
  assert.equal(writes.disabled, 1);
  resetWrites();
  toggle.setDisabled(true);
  assert.equal(writes.disabled, 0);
});

test("preview interaction stays local and cleanup releases timers and subscriptions", () => {
  const env = makeControlEnv();
  const mount = mountControl(env);
  resetWrites();
  findButton(mount.workspace, "Sample pulse").click();
  assert.equal(mount.sent.length, 0, "preview sends nothing");
  assert.equal(mount.setSettingCalls(), 0, "preview saves nothing");
  assert.equal(writes.value, 0, "preview does not rewrite setting controls");
  assert.equal(findByClass(mount.stage, "pc-tp-preview-text").length, 1);
  assert.equal(env.clock.timers.size > 0, true, "preview timers are scheduled");

  mount.cleanup();
  assert.equal(env.clock.timers.size, 0, "preview timers cleared on cleanup");
  assert.equal(findByClass(env.document.documentElement, "pc-tp-preview-text").length, 0);
  assert.equal(mount.workspace.children.length, 0, "workspace root removed");
  assert.equal(env.miniSubscriptions.length, 0, "mini subscription released");

  // Reset when already at defaults does not send or save.
  const second = mountControl(env);
  resetWrites();
  findButton(second.workspace, "Reset to defaults").click();
  assert.equal(second.sent.length, 0, "reset at defaults sends nothing");
  assert.equal(second.setSettingCalls(), 0, "reset at defaults saves nothing");
  assert.equal(second.statusNode.textContent, "Default Text Pulses settings are already in use.");
  second.cleanup();
});
