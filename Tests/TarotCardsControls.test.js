"use strict";

// Real-executor integration coverage for Tarot Cards.
// Verifies generated card payloads are accepted by the nine real control
// executors through the real Puppet-Core.applyControlLocally path, and that
// real handlers accept restore/clear/default baseline shapes.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };
const plain = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

const CONTROL_SOURCES = Object.freeze({
  sedate: {
    scripts: ["Features/Executors/Sedate.js"],
    moduleIds: ["sedate"]
  },
  "speech-controls": {
    scripts: ["Features/Speech-Rules.js", "Features/Executors/Speech-Controls.js"],
    moduleIds: ["speech-controls"]
  },
  words: {
    scripts: ["Features/Executors/Sedate.js", "Features/Executors/Words.js"],
    moduleIds: ["sedate", "words"]
  },
  "interface-control": {
    scripts: ["Features/Interface-Control-Shared.js", "Features/Executors/Interface-Control.js"],
    moduleIds: ["interface-control"],
    interfaceStubs: true
  },
  blindness: {
    scripts: ["Features/Executors/Blindness.js"],
    moduleIds: ["blindness"]
  },
  distortion: {
    scripts: ["Features/Visual-Effects-Shared.js", "Features/Executors/Distortion.js"],
    moduleIds: ["distortion"]
  },
  "tunnel-vision": {
    scripts: ["Features/Visual-Effects-Shared.js", "Features/Executors/Tunnel-Vision.js"],
    moduleIds: ["tunnel-vision"]
  },
  "input-scrambler": {
    scripts: ["Features/Input-Scrambler-Shared.js", "Features/Executors/Input-Scrambler.js"],
    moduleIds: ["input-scrambler"]
  },
  "chat-scrambler": {
    scripts: ["Features/Chat-Scrambler-Shared.js", "Features/Executors/Chat-Scrambler.js"],
    moduleIds: ["chat-scrambler"]
  }
});

const ALL_CONTROLS = Object.freeze(Object.keys(CONTROL_SOURCES));

// ---------------------------------------------------------------------------
// Minimal DOM / browser / timer harness
// ---------------------------------------------------------------------------

class FakeStyle {
  setProperty(name, value) { this[String(name)] = String(value); }
  removeProperty(name) { const old = this[String(name)]; delete this[String(name)]; return old || ""; }
  getPropertyValue(name) { return this[String(name)] === undefined ? "" : String(this[String(name)]); }
}

class FakeElement {
  constructor(tag, document) {
    this.tagName = String(tag || "").toUpperCase();
    this.nodeType = 1;
    this.ownerDocument = document || null;
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this.dataset = {};
    this.style = new FakeStyle();
    this.listeners = {};
    this.className = "";
    this.id = "";
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.type = "";
    this.value = "";
    this.maxLength = 2500;
    this.clientWidth = 440;
    this.clientHeight = 248;
    this.naturalWidth = 0;
    this.naturalHeight = 0;
    this._textContent = "";
    this._innerHTML = "";
  }
  get childNodes() { return this.children; }
  get firstChild() { return this.children[0] || null; }
  get lastChild() { return this.children[this.children.length - 1] || null; }
  get textContent() {
    if (!this.children.length) return this._textContent;
    return this._textContent + this.children.map(child => child.textContent || "").join("");
  }
  set textContent(value) {
    this._textContent = String(value === undefined || value === null ? "" : value);
    this.children = [];
  }
  get innerHTML() { return this._innerHTML; }
  set innerHTML(value) {
    this._innerHTML = String(value === undefined || value === null ? "" : value);
    this.children = [];
  }
  setAttribute(name, value) {
    this.attributes[String(name)] = String(value);
    if (name === "id") this.id = String(value);
    if (name === "class") this.className = String(value);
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
  append(...nodes) {
    for (const node of nodes) {
      if (!node || typeof node !== "object") continue;
      if (node.parentNode) node.parentNode.removeChild(node);
      node.parentNode = this;
      this.children.push(node);
    }
  }
  appendChild(node) { this.append(node); return node; }
  prepend(...nodes) {
    for (const node of [...nodes].reverse()) {
      if (!node) continue;
      if (node.parentNode) node.parentNode.removeChild(node);
      node.parentNode = this;
      this.children.unshift(node);
    }
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this.append(...nodes);
  }
  removeChild(node) {
    const index = this.children.indexOf(node);
    if (index >= 0) this.children.splice(index, 1);
    if (node) node.parentNode = null;
    return node;
  }
  insertBefore(node, reference) {
    if (!reference || !this.children.includes(reference)) return this.appendChild(node);
    if (node.parentNode) node.parentNode.removeChild(node);
    const index = this.children.indexOf(reference);
    node.parentNode = this;
    this.children.splice(index, 0, node);
    return node;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  contains(node) {
    if (node === this) return true;
    return this.children.some(child => child.contains?.(node));
  }
  matches(selector) {
    const value = String(selector || "").trim();
    if (!value) return false;
    if (value.startsWith("#")) return this.id === value.slice(1);
    if (value.startsWith(".")) return String(this.className || "").split(/\s+/).includes(value.slice(1));
    if (/^[a-z0-9-]+$/i.test(value)) return this.tagName === value.toUpperCase();
    return false;
  }
  querySelectorAll(selector) {
    const found = [];
    const walk = node => {
      for (const child of node.children || []) {
        if (child.matches?.(selector)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  closest(selector) {
    let node = this;
    while (node) {
      if (node.matches?.(selector)) return node;
      node = node.parentNode;
    }
    return null;
  }
  getBoundingClientRect() {
    return {
      left: 0, top: 0, right: this.clientWidth, bottom: this.clientHeight,
      width: this.clientWidth, height: this.clientHeight
    };
  }
}

function makeDocument() {
  const doc = {
    hidden: false,
    visibilityState: "visible",
    activeElement: null,
    listeners: {},
    createElement(tag) { return new FakeElement(tag, doc); },
    createElementNS(_ns, tag) { return new FakeElement(tag, doc); },
    createTextNode(text) {
      const node = new FakeElement("#text", doc);
      node.nodeType = 3;
      node.nodeValue = String(text);
      return node;
    },
    addEventListener(type, handler) {
      if (typeof handler !== "function") return;
      (doc.listeners[type] ||= []).push(handler);
    },
    removeEventListener(type, handler) {
      if (doc.listeners[type]) doc.listeners[type] = doc.listeners[type].filter(item => item !== handler);
    }
  };
  doc.documentElement = new FakeElement("html", doc);
  doc.head = new FakeElement("head", doc);
  doc.body = new FakeElement("body", doc);
  doc.documentElement.append(doc.head, doc.body);
  const canvas = new FakeElement("canvas", doc);
  canvas.id = "MainCanvas";
  doc.body.append(canvas);
  const chatLog = new FakeElement("div", doc);
  chatLog.id = "TextAreaChatLog";
  chatLog.className = "scroll-box";
  doc.body.append(chatLog);
  const input = new FakeElement("textarea", doc);
  input.id = "InputChat";
  input.value = "";
  doc.body.append(input);
  function find(rootNode, id) {
    if (rootNode.id === id) return rootNode;
    for (const child of rootNode.children || []) {
      const hit = find(child, id);
      if (hit) return hit;
    }
    return null;
  }
  doc.getElementById = id => find(doc.documentElement, String(id));
  doc.querySelector = selector => doc.documentElement.querySelector(selector);
  doc.querySelectorAll = selector => doc.documentElement.querySelectorAll(selector);
  return doc;
}

class FakeMutationObserver {
  constructor(callback) { this.callback = callback; this.target = null; this.options = null; }
  observe(target, options) { this.target = target; this.options = options || {}; }
  disconnect() { this.target = null; }
}

function createTimerFakes() {
  let sequence = 0;
  const timeouts = new Map();
  const intervals = new Map();
  const frames = new Map();
  return {
    setTimeout(fn, ms) { const id = ++sequence; timeouts.set(id, { fn, ms }); return id; },
    clearTimeout(id) { timeouts.delete(id); },
    setInterval(fn, ms) { const id = ++sequence; intervals.set(id, { fn, ms }); return id; },
    clearInterval(id) { intervals.delete(id); },
    requestAnimationFrame(fn) { const id = ++sequence; frames.set(id, fn); return id; },
    cancelAnimationFrame(id) { frames.delete(id); },
    counts: () => ({ timeouts: timeouts.size, intervals: intervals.size, frames: frames.size })
  };
}

// ---------------------------------------------------------------------------
// Real executor environment
// ---------------------------------------------------------------------------

function createRealEnv(controlIds) {
  const ids = Array.isArray(controlIds) ? controlIds : [controlIds];
  const doc = makeDocument();
  const timers = createTimerFakes();
  const hooks = new Map();
  let hookSequence = 0;
  const modApi = {
    hookFunction(name, priority, callback) {
      const id = ++hookSequence;
      const list = hooks.get(name) || [];
      list.push({ id, priority, callback });
      hooks.set(name, list);
      return () => {
        hooks.set(name, (hooks.get(name) || []).filter(item => item.id !== id));
      };
    }
  };
  const media = {
    matches: false,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}
  };
  const player = { MemberNumber: 1, Name: "Puppet", Nickname: "Puppet", ExtensionSettings: {} };
  const windowListeners = {};
  const window = {
    window: null,
    console: silentConsole,
    document: doc,
    documentElement: doc.documentElement,
    Player: player,
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 1,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    performance: { now: () => 1000 },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    setInterval: timers.setInterval,
    clearInterval: timers.clearInterval,
    requestAnimationFrame: timers.requestAnimationFrame,
    cancelAnimationFrame: timers.cancelAnimationFrame,
    MutationObserver: FakeMutationObserver,
    matchMedia: () => media,
    getComputedStyle: () => ({ transitionDuration: "0s" }),
    addEventListener(type, handler) {
      if (typeof handler === "function") (windowListeners[type] ||= []).push(handler);
    },
    removeEventListener(type, handler) {
      if (windowListeners[type]) windowListeners[type] = windowListeners[type].filter(item => item !== handler);
    },
    ServerPlayerExtensionSettingsSync() {},
    ServerSend() {},
    queueMicrotask,
    CharacterNickname: () => "Puppet",
    ChatRoomCharacter: [{ MemberNumber: 1, Name: "Puppet" }],
    DialogMenuButton: [],
    DialogMenuMapping: {
      items: {
        clickStatusCallbacks: {},
        _ClickButton() {},
        eventListeners: { _ClickDisabledButton() {} }
      }
    },
    PuppetClientModSDK: { api: modApi },
    PuppetClientLayers: null,
    PuppetClientAccountStore: null
  };
  window.window = window;
  const context = vm.createContext({
    window, console: silentConsole, document: doc,
    Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Map, Set, WeakMap, WeakSet,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout,
    setInterval: timers.setInterval, clearInterval: timers.clearInterval,
    requestAnimationFrame: timers.requestAnimationFrame,
    cancelAnimationFrame: timers.cancelAnimationFrame,
    MutationObserver: FakeMutationObserver,
    performance: window.performance,
    queueMicrotask
  });

  const capturedModules = new Map();
  window.PuppetClientPuppetFeatures = {
    registerModule(definition) {
      if (definition && typeof definition.id === "string") capturedModules.set(definition.id, definition);
      return () => capturedModules.delete(definition && definition.id);
    }
  };
  const needsInterface = ids.includes("interface-control");
  const interfaceApplyLog = [];
  const interfaceDestroyLog = [];
  if (needsInterface) {
    for (const name of ["PuppetClientInterfaceLeaving", "PuppetClientInterfaceWardrobe", "PuppetClientInterfaceInteraction"]) {
      window[name] = Object.freeze({
        create() {
          return {
            apply(state) { interfaceApplyLog.push({ name, state: plain(state) }); },
            destroy() { interfaceDestroyLog.push(name); }
          };
        }
      });
    }
  }

  for (const file of [
    "Core/Layers.js",
    "Core/Control-State.js",
    "Core/Storage.js",
    "Core/Puppet-Core.js"
  ]) {
    vm.runInContext(read(file), context, { filename: file });
  }
  const seenScripts = new Set();
  const moduleOrder = [];
  for (const controlId of ids) {
    const definition = CONTROL_SOURCES[controlId];
    assert.ok(definition, "unknown control id " + controlId);
    for (const script of definition.scripts) {
      if (seenScripts.has(script)) continue;
      seenScripts.add(script);
      vm.runInContext(read(script), context, { filename: script });
    }
    for (const moduleId of definition.moduleIds) {
      if (!moduleOrder.includes(moduleId)) moduleOrder.push(moduleId);
    }
  }

  const store = window.PuppetClientStorage.create("1");
  window.PuppetClientAccountStore = store;
  const rel = store.getRelationshipRecord();
  rel.parent = { memberNumber: "2", bondId: "bond:tarot-real" };
  store.saveRelationshipRecord(rel);

  const puppet = window.PuppetClientPuppetCore.create({
    id: "1",
    authorizePuppeteer: id => String(id) === "2"
  });
  window.PuppetClientPuppet = puppet;
  puppet.attachTransport({
    subscribe() { return () => {}; },
    send() { return true; }
  });

  const cleanups = [];
  for (const moduleId of moduleOrder) {
    const definition = capturedModules.get(moduleId);
    assert.ok(definition, "executor module registered: " + moduleId);
    const cleanup = definition.register(puppet);
    assert.equal(typeof cleanup, "function", "executor returns cleanup: " + moduleId);
    cleanups.push(cleanup);
  }

  let yielded = 0;
  return {
    window, document: doc, context, puppet, store, hooks,
    interfaceApplyLog, interfaceDestroyLog,
    timerCounts: timers.counts,
    async apply(controlId, action, payload, options = {}) {
      yielded += 1;
      return await puppet.applyControlLocally({
        controlId,
        action,
        payload,
        puppeteerId: "2",
        operationId: (options.operationId || ("tarot-real-" + controlId + "-" + yielded)).slice(0, 200),
        requestId: (options.requestId || ("tarot-real-req-" + controlId + "-" + yielded)).slice(0, 200),
        isRestore: options.isRestore === true
      });
    },
    stop() {
      for (const cleanup of cleanups.reverse()) {
        try { cleanup(); } catch {}
      }
      try { puppet.stop(); } catch {}
    }
  };
}

// ---------------------------------------------------------------------------
// Shared model corpus
// ---------------------------------------------------------------------------

function loadSharedModel() {
  const window = { console: silentConsole };
  window.window = window;
  const context = vm.createContext({ window, console: silentConsole, Date, Math, JSON });
  vm.runInContext(read("Features/Tarot-Cards-Shared.js"), context, { filename: "Features/Tarot-Cards-Shared.js" });
  assert.ok(window.PuppetClientTarotCardsShared, "Tarot shared model loads");
  return window.PuppetClientTarotCardsShared;
}

const SHARED = loadSharedModel();

function buildCorpus() {
  const byControl = new Map(ALL_CONTROLS.map(id => [id, []]));
  const coverage = new Map(ALL_CONTROLS.map(id => [id, new Set()]));
  let generatedCards = 0;
  for (const difficulty of SHARED.DIFFICULTIES) {
    for (let seed = 1; seed <= 14; seed++) {
      const generated = SHARED.generateOffer({
        cardCount: 3,
        difficulty,
        minMinutes: 5,
        maxMinutes: 180,
        rng: SHARED.createSeededRng(seed * 7919 + difficulty.length * 131)
      });
      assert.equal(generated.ok, true, "offer generation succeeds: " + JSON.stringify({ difficulty, seed, errors: generated.errors }));
      for (const card of generated.offer.cards) {
        generatedCards += 1;
        for (const entry of card.controls) {
          assert.ok(byControl.has(entry.controlId), "generated control is supported: " + entry.controlId);
          byControl.get(entry.controlId).push({
            difficulty, seed, cardId: card.id, payload: plain(entry.payload), severity: entry.severity
          });
          coverage.get(entry.controlId).add(difficulty);
        }
      }
    }
  }
  return { byControl, coverage, generatedCards };
}

const CORPUS = buildCorpus();

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test("generated offer corpus reaches all nine supported controls across all four difficulties", () => {
  assert.equal(CORPUS.generatedCards, 4 * 14 * 3, "sizable deterministic corpus");
  for (const controlId of ALL_CONTROLS) {
    const entries = CORPUS.byControl.get(controlId);
    assert.ok(entries.length > 0, "generated at least one payload for " + controlId);
    const difficulties = CORPUS.coverage.get(controlId);
    for (const difficulty of SHARED.DIFFICULTIES) {
      assert.equal(difficulties.has(difficulty), true,
        "control " + controlId + " is reached at difficulty " + difficulty);
    }
  }
});

for (const controlId of ALL_CONTROLS) {
  test("real " + controlId + " handler accepts every generated Tarot payload via applyControlLocally", async () => {
    const env = createRealEnv(controlId);
    try {
      const entries = CORPUS.byControl.get(controlId);
      assert.ok(entries.length > 0, "payload corpus exists for " + controlId);
      const failures = [];
      let previousRevision = 0;
      for (let index = 0; index < entries.length; index++) {
        const item = entries[index];
        const operationId = "tarot-real-" + controlId + "-" + index;
        const result = await env.apply(controlId, "set", item.payload, { operationId });
        if (!result || result.ok !== true) {
          failures.push({
            difficulty: item.difficulty, seed: item.seed, severity: item.severity,
            payload: item.payload, error: result && result.error
          });
          continue;
        }
        assert.equal(result.controlId, controlId);
        assert.equal(result.command, controlId + ".set");
        assert.equal(result.record.revision, previousRevision + 1, "revision increments for " + controlId);
        assert.equal(result.record.enabled, true, "generated active payload enables " + controlId);
        assert.equal(SHARED.payloadMatchesApplied(item.payload, result.record.payload), true,
          "persisted payload matches applied payload (handler extras allowed) for " + controlId);
        if (controlId === "blindness") {
          assert.equal(result.record.payload.timer, null, "non-timed Blindness stores timer:null");
          assert.equal(result.record.payload.timerState, null, "non-timed Blindness stores timerState:null");
        } else {
          assert.deepEqual(plain(result.record.payload), item.payload, "persisted payload matches applied payload for " + controlId);
        }
        const stored = env.store.getImposedControl("2", controlId);
        assert.ok(stored, "record persisted in store for " + controlId);
        assert.equal(stored.revision, result.record.revision);
        assert.equal(stored.operationId, operationId);
        previousRevision = result.record.revision;
      }
      assert.deepEqual(failures, [],
        "real handler rejected generated " + controlId + " payloads: " + JSON.stringify(failures.slice(0, 3)));
    } finally {
      env.stop();
    }
  });
}

test("real handlers accept Tarot restore baselines: existing baseline set, clear and default payload", async () => {
  for (const controlId of ALL_CONTROLS) {
    const env = createRealEnv(controlId);
    try {
      const generated = await env.apply(controlId, "set", CORPUS.byControl.get(controlId)[0].payload);
      assert.equal(generated.ok, true, "generated payload applies first for " + controlId + ": " + JSON.stringify(generated.error));

      const info = env.puppet.getControlInfo(controlId);
      assert.ok(info && info.hasSet, "real executor exposes set info for " + controlId);
      // Words registers no defaultPayload (its restore path is always set-baseline or clear).
      const baselinePayload = info.defaultPayload && typeof info.defaultPayload === "object"
        ? plain(info.defaultPayload)
        : (controlId === "words" ? { limit: 50 } : null);
      assert.ok(baselinePayload && typeof baselinePayload === "object",
        "real executor exposes or accepts a baseline payload for " + controlId);

      // Restore path 1: existing baseline (set with the real default/baseline payload shape).
      const restoredSet = await env.apply(controlId, "set", baselinePayload, { isRestore: true });
      assert.equal(restoredSet.ok, true,
        "real handler accepts default/baseline set payload for " + controlId + ": " + JSON.stringify(restoredSet.error));
      assert.equal(restoredSet.record.revision, generated.record.revision + 1);
      if (controlId === "blindness") {
        assert.equal(SHARED.payloadMatchesApplied(baselinePayload, restoredSet.record.payload), true);
      } else {
        assert.deepEqual(plain(restoredSet.record.payload), baselinePayload);
      }

      // Restore path 2: clear where the real executor provides a clear command.
      if (info.hasClear) {
        const cleared = await env.apply(controlId, "clear", {}, { isRestore: true });
        assert.equal(cleared.ok, true,
          "real handler accepts clear restore for " + controlId + ": " + JSON.stringify(cleared.error));
        assert.equal(cleared.record.enabled, false);
        assert.deepEqual(plain(cleared.record.payload), {});
      }
    } finally {
      env.stop();
    }
  }
});

test("real Sedate + Interface Control + Words orchestration applies and restores through applyControlLocally", async () => {
  const env = createRealEnv(["sedate", "words", "interface-control"]);
  try {
    const baselineSedate = { blockSelfEscape: true, blockTyingOthers: false, blockCommunication: false };
    const cardSedate = { blockSelfEscape: false, blockTyingOthers: true, blockCommunication: true };
    const cardInterface = { blockLeaving: true, blockWardrobe: true, blockPlayerInteraction: false, blockSelf: false };
    const cardWords = { limit: 12 };

    const baseline = await env.apply("sedate", "set", baselineSedate, { operationId: "tarot-orch-baseline-sedate" });
    assert.equal(baseline.ok, true, JSON.stringify(baseline.error));

    const appliedSedate = await env.apply("sedate", "set", cardSedate, { operationId: "tarot-orch-apply-sedate" });
    const appliedInterface = await env.apply("interface-control", "set", cardInterface, { operationId: "tarot-orch-apply-interface" });
    const appliedWords = await env.apply("words", "set", cardWords, { operationId: "tarot-orch-apply-words" });
    for (const result of [appliedSedate, appliedInterface, appliedWords]) {
      assert.equal(result.ok, true, "orchestration apply succeeds: " + JSON.stringify(result.error));
      assert.equal(result.record.enabled, true);
    }
    assert.deepEqual(plain(env.store.getImposedControl("2", "sedate").payload), cardSedate);
    assert.deepEqual(plain(env.store.getImposedControl("2", "interface-control").payload), cardInterface);
    assert.deepEqual(plain(env.store.getImposedControl("2", "words").payload), cardWords);

    const interfaceStates = env.interfaceApplyLog.filter(item => item.name === "PuppetClientInterfaceLeaving");
    assert.ok(interfaceStates.some(item => item.state.blockLeaving === true && item.state.blockWardrobe === true),
      "real Interface Control coordinator applied the card restriction state");
    assert.equal(env.window.PuppetClientWordsCounter != null, true, "real Words executor installed its counter");
    assert.ok(env.window.PuppetClientSedateIntegration, "real Sedate integration is present");

    // Restore: existing Sedate baseline, clear new Interface Control / Words.
    const restoredSedate = await env.apply("sedate", "set", baselineSedate, { operationId: "tarot-orch-restore-sedate", isRestore: true });
    const restoredInterface = await env.apply("interface-control", "clear", {}, { operationId: "tarot-orch-restore-interface", isRestore: true });
    const restoredWords = await env.apply("words", "clear", {}, { operationId: "tarot-orch-restore-words", isRestore: true });
    for (const result of [restoredSedate, restoredInterface, restoredWords]) {
      assert.equal(result.ok, true, "orchestration restore succeeds: " + JSON.stringify(result.error));
    }
    assert.deepEqual(plain(env.store.getImposedControl("2", "sedate").payload), baselineSedate);
    assert.equal(env.store.getImposedControl("2", "interface-control").enabled, false);
    assert.equal(env.store.getImposedControl("2", "words").enabled, false);
    assert.equal(env.store.getImposedControl("2", "sedate").enabled, true, "existing active Sedate baseline stays active");
    const lastInterfaceState = env.interfaceApplyLog.filter(item => item.name === "PuppetClientInterfaceLeaving").at(-1);
    assert.deepEqual(lastInterfaceState.state, {
      blockLeaving: false, blockWardrobe: false, blockPlayerInteraction: false, blockSelf: false
    }, "real Interface Control coordinator cleared restrictions");
  } finally {
    env.stop();
  }
});
