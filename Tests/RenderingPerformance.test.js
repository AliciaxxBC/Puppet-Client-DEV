"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const sharedSource = fs.readFileSync(path.join(root, "Features/Text-Overlay-Shared.js"), "utf8");
const overlayControlSource = fs.readFileSync(path.join(root, "Features/Controls/Text-Overlay.js"), "utf8");
const popupSource = fs.readFileSync(path.join(root, "Features/Orgasm-Request-Popup.js"), "utf8");

class FakeElement {
  constructor(tag, documentRef) {
    this.tagName = String(tag).toUpperCase();
    this.ownerDocument = documentRef;
    this.children = [];
    this.parent = null;
    this.parentElement = null;
    this.attributes = {};
    this.listeners = {};
    this.className = "";
    this.id = "";
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.title = "";
    this.type = "";
    this.value = "";
    this.name = "";
    this.placeholder = "";
    this.maxLength = 0;
    this.min = "";
    this.max = "";
    this.step = "";
    this.textWrites = 0;
    this.replaceCount = 0;
    this.fragmentAppends = 0;
    this._text = "";
    this.dataset = {};
    this.classList = { add() {}, remove() {}, toggle() {} };
    const styleWrites = documentRef ? documentRef.styleWrites : { count: 0 };
    this.style = new Proxy({}, {
      set(target, key, value) {
        styleWrites.count += 1;
        target[key] = value;
        return true;
      }
    });
  }
  get textContent() { return this._text; }
  set textContent(value) {
    this._text = String(value);
    this.textWrites += 1;
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (name === "id") this.id = String(value);
  }
  getAttribute(name) { return this.attributes[name]; }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); }
  removeEventListener(type, handler) {
    const list = this.listeners[type];
    if (list) this.listeners[type] = list.filter(item => item !== handler);
  }
  dispatch(type, event = {}) {
    for (const handler of [...(this.listeners[type] || [])]) {
      handler({ target: this, preventDefault() {}, stopPropagation() {}, ...event });
    }
  }
  click() {
    if (this.disabled) return;
    this.dispatch("click");
  }
  append(...nodes) { for (const node of nodes) this.appendChild(node); }
  appendChild(node) {
    if (!node) return node;
    if (node.__isFragment) {
      this.fragmentAppends += 1;
      const items = [...node.children];
      node.children = [];
      for (const item of items) {
        if (item.parent) item.remove();
        item.parent = this;
        item.parentElement = this;
        this.children.push(item);
      }
      return node;
    }
    if (node.parent) node.remove();
    node.parent = this;
    node.parentElement = this;
    this.children.push(node);
    return node;
  }
  replaceChildren(...nodes) {
    this.replaceCount += 1;
    for (const child of [...this.children]) {
      child.parent = null;
      child.parentElement = null;
    }
    this.children = [];
    for (const node of nodes) this.appendChild(node);
  }
  remove() {
    if (!this.parent) return;
    this.parent.children = this.parent.children.filter(item => item !== this);
    this.parent = null;
    this.parentElement = null;
  }
  focus() {}
  get firstChild() { return this.children[0] || null; }
  get lastChild() { return this.children[this.children.length - 1] || null; }
}

function collect(node, output = []) {
  if (!node) return output;
  output.push(node);
  for (const child of node.children || []) collect(child, output);
  return output;
}

function makeTextOverlayHarness() {
  const document = {
    styleWrites: { count: 0 },
    head: null,
    body: null,
    createElement(tag) { return new FakeElement(tag, document); },
    createDocumentFragment() {
      const fragment = new FakeElement("#fragment", document);
      fragment.__isFragment = true;
      return fragment;
    },
    getElementById(id) {
      return [...collect(document.head), ...collect(document.body)].find(node => node.id === id) || null;
    }
  };
  document.head = new FakeElement("head", document);
  document.body = new FakeElement("body", document);
  const workspace = new FakeElement("section", document);
  const sent = [];
  const library = { value: null };
  const windowListeners = {};
  let control = null;
  let responseHandler = null;
  let selectionHandler = null;
  let statusHandler = null;
  let selected = { id: "2", label: "Alice", bonded: true };
  let sequence = 0;
  const window = {
    console,
    document,
    addEventListener(type, handler) { (windowListeners[type] ||= []).push(handler); },
    removeEventListener(type, handler) {
      const list = windowListeners[type];
      if (list) windowListeners[type] = list.filter(item => item !== handler);
    },
    requestAnimationFrame() { return 1; },
    cancelAnimationFrame() {},
    PuppetClientControlPanel: {
      registerControl(definition) { control = definition; return () => { control = null; }; }
    }
  };
  const featureContext = {
    getSelectedParticipant: () => selected,
    getParticipants: () => (selected ? [selected] : []),
    sendCommand(command, payload, participantId) {
      sequence += 1;
      const requestId = "req-" + sequence;
      sent.push({ command, payload: JSON.parse(JSON.stringify(payload || {})), participantId: String(participantId), requestId });
      return requestId;
    },
    onResponse(handler) { responseHandler = handler; return () => { if (responseHandler === handler) responseHandler = null; }; },
    onSelectionChange(handler) { selectionHandler = handler; return () => { if (selectionHandler === handler) selectionHandler = null; }; },
    onParticipantStatus(handler) { statusHandler = handler; return () => { if (statusHandler === handler) statusHandler = null; }; },
    getSetting() { return null; },
    setSetting() {},
    getLibrary() { return library.value ? JSON.parse(JSON.stringify(library.value)) : null; },
    setLibrary(value) { library.value = JSON.parse(JSON.stringify(value)); return value; },
    setStatus() {}
  };
  const sandbox = vm.createContext({
    window, document, console,
    requestAnimationFrame: window.requestAnimationFrame,
    cancelAnimationFrame: window.cancelAnimationFrame,
    Date, Math, setTimeout, clearTimeout
  });
  vm.runInContext(sharedSource, sandbox, { filename: "Features/Text-Overlay-Shared.js" });
  vm.runInContext(overlayControlSource, sandbox, { filename: "Features/Controls/Text-Overlay.js" });
  assert.ok(control, "Text Overlay control must register");
  const cleanup = control.mount(featureContext, workspace);
  const all = () => collect(workspace);
  const find = predicate => all().find(predicate);
  const button = label => {
    const found = all().find(node => node.tagName === "BUTTON" && node.textContent === label);
    assert.ok(found, "button not found: " + label);
    return found;
  };
  const respond = result => {
    const last = sent[sent.length - 1];
    assert.ok(last, "a request must be pending");
    responseHandler({ from: "2", requestId: last.requestId, status: "ok", result });
  };
  return {
    document, workspace, sent, windowListeners, find, button, all, respond,
    responseHandler: () => responseHandler,
    selected: () => selected,
    cleanup,
    statusHandler: () => statusHandler
  };
}

function overlayPayload(overrides = {}) {
  return {
    enabled: true, text: "Batch message", color: "#ffffff", font: "system", fontSize: 4,
    position: "center", offsetX: 0, offsetY: 0, ...overrides
  };
}

function watermarkPayload(overrides = {}) {
  return {
    enabled: false, text: "PUPPET CLIENT TEST", color: "#ffffff", fontSize: 4, opacity: 12,
    angle: -30, spacingX: 35, spacingY: 18, weight: "bold", effect: "none", offsetX: 0, offsetY: 0,
    ...overrides
  };
}

test("Text Overlay batches lists with DocumentFragment and skips unchanged active-list rebuilds", () => {
  const env = makeTextOverlayHarness();
  const respondTo = (command, result) => {
    const item = env.sent.find(entry => entry.command === command);
    assert.ok(item, "expected request: " + command);
    env.responseHandler()({ from: "2", requestId: item.requestId, status: "ok", result });
  };
  respondTo("textOverlay.get", overlayPayload({ enabled: false, text: "" }));
  respondTo("textOverlay.watermark.get", watermarkPayload());
  env.sent.length = 0;

  const textarea = env.find(node => node.tagName === "TEXTAREA");
  textarea.value = "Batch message";
  textarea.dispatch("input");
  const nameInput = env.find(node => node.tagName === "INPUT" && node.getAttribute("aria-label") === "Saved overlay name");
  nameInput.value = "Greeting";
  env.button("Save new").click();
  const savedList = env.find(node => node.className === "lto-saved-list");
  assert.equal(savedList.children.length, 1);
  assert.ok(savedList.fragmentAppends >= 1, "saved rows are inserted as one DocumentFragment batch");

  env.button("Add message").click();
  const addRequest = env.sent[env.sent.length - 1];
  env.responseHandler()({ from: "2", requestId: addRequest.requestId, status: "ok", result: addRequest.payload });
  const activeList = env.find(node => node.className === "lto-active-list");
  assert.equal(activeList.children.length, 1);
  assert.ok(activeList.fragmentAppends >= 1, "active rows are inserted as one DocumentFragment batch");
  const rowBefore = activeList.children[0];
  const replacesBefore = activeList.replaceCount;
  const textWritesBefore = activeList.children[0].textWrites;
  const styleWritesBefore = env.document.styleWrites.count;

  // A queued/pending confirmation of the same state re-renders the control.
  // The active list key is unchanged, so rows and preview styles are reused.
  env.button("Apply").click();
  const applyRequest = env.sent[env.sent.length - 1];
  env.responseHandler()({ from: "2", requestId: applyRequest.requestId, status: "pending", result: null });
  assert.equal(activeList.children[0], rowBefore, "unchanged active list reuses the existing row node");
  assert.equal(activeList.replaceCount, replacesBefore, "unchanged active list is not rebuilt");
  assert.equal(activeList.children[0].textWrites, textWritesBefore, "reused row text is not rewritten");
  assert.equal(env.document.styleWrites.count, styleWritesBefore, "unchanged preview styles are not rewritten");

  env.cleanup();
  assert.equal((env.windowListeners.resize || []).length, 0, "cleanup removes the resize listener");
});

function makePopupHarness() {
  const documentListeners = {};
  const document = {
    hidden: false,
    activeElement: null,
    head: null,
    body: null,
    createElement(tag) { return new FakeElement(tag, document); },
    getElementById(id) {
      return [...collect(document.head), ...collect(document.body)].find(node => node.id === id) || null;
    },
    addEventListener(type, handler) { (documentListeners[type] ||= []).push(handler); },
    removeEventListener(type, handler) {
      const list = documentListeners[type];
      if (list) documentListeners[type] = list.filter(item => item !== handler);
    }
  };
  document.head = new FakeElement("head", document);
  document.body = new FakeElement("body", document);
  const clock = { now: 1_000_000 };
  const intervals = new Map();
  let intervalId = 0;
  let statusHandler = null;
  const timers = {
    setInterval(callback) {
      intervalId += 1;
      intervals.set(intervalId, callback);
      return { id: intervalId, unref() {} };
    },
    clearInterval(handle) { if (handle) intervals.delete(handle.id); },
    setTimeout(callback) {
      intervalId += 1;
      intervals.set(intervalId, callback);
      return { id: intervalId, unref() {} };
    },
    clearTimeout(handle) { if (handle) intervals.delete(handle.id); },
    tick() { for (const callback of [...intervals.values()]) callback(); }
  };
  const participants = [];
  const puppeteer = {
    getParticipants: () => participants.map(item => ({ ...item, metadata: { ...(item.metadata || {}) } })),
    sendCommand() { return "pup-1"; },
    onParticipantStatus(handler) { statusHandler = handler; return () => { if (statusHandler === handler) statusHandler = null; }; },
    onResponse() { return () => {}; },
    onSelectionChange() { return () => {}; }
  };
  const window = {
    console,
    document,
    Math,
    JSON,
    Object,
    Array,
    Number,
    String,
    Boolean,
    RegExp,
    Map,
    Set,
    Promise,
    PuppetClientLayers: { POPUP: 2147483400 },
    PuppetClientPuppeteer: puppeteer,
    addEventListener() {},
    removeEventListener() {}
  };
  const sandbox = vm.createContext({
    window, document, console,
    Date: { now: () => clock.now },
    Math, JSON, Object, Array, Number, String, Boolean, RegExp, Map, Set, Promise,
    queueMicrotask: fn => fn(),
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    setInterval: timers.setInterval,
    clearInterval: timers.clearInterval
  });
  vm.runInContext(popupSource, sandbox, { filename: "Features/Orgasm-Request-Popup.js" });
  const emitStatus = peer => {
    const index = participants.findIndex(item => String(item.id) === String(peer.id));
    if (index >= 0) participants[index] = peer;
    else participants.push(peer);
    if (statusHandler) statusHandler(peer);
  };
  const popup = () => document.getElementById("pc-orgasm-popup");
  const countdown = () => collect(popup()).find(node => String(node.className || "").includes("oc-popup-countdown"));
  return { window, document, clock, timers, documentListeners, emitStatus, popup, countdown };
}

test("Orgasm permission popup skips countdown renders while hidden and cleans up visibility listener", () => {
  const env = makePopupHarness();
  env.emitStatus({
    id: "2",
    label: "Alice",
    bonded: true,
    metadata: {
      orgasmController: {
        pending: {
          requestId: "req-hidden-1",
          status: "awaiting-puppeteer",
          expiresAt: env.clock.now + 25_000,
          source: "manual"
        }
      }
    }
  });
  assert.equal(env.popup().hidden, false);
  assert.equal(env.countdown().textContent, "Expires in 00:25");
  assert.equal((env.documentListeners.visibilitychange || []).length, 1);

  env.document.hidden = true;
  env.clock.now += 3_000;
  env.timers.tick();
  assert.equal(env.countdown().textContent, "Expires in 00:25", "hidden ticker does not rewrite the countdown");

  env.document.hidden = false;
  for (const handler of [...(env.documentListeners.visibilitychange || [])]) handler({});
  assert.equal(env.countdown().textContent, "Expires in 00:22", "visible return refreshes the countdown");

  env.window.PuppetClientOrgasmPopup.stop();
  assert.equal((env.documentListeners.visibilitychange || []).length, 0, "stop removes the visibility listener");
  assert.equal(env.popup(), null);
});
