"use strict";

// Fake-DOM UI coverage for the Tarot Cards Puppeteer workspace and the
// independent Puppet card-selection overlay. Exercises real module sources
// with controlled timers, document listeners and storage/control contexts.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const flush = async (rounds = 8) => {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
};

class FakeElement {
  constructor(tag, ownerDocument, namespaceURI) {
    this.tagName = String(tag || "").toUpperCase();
    this.nodeName = this.tagName;
    this.ownerDocument = ownerDocument || null;
    this.namespaceURI = namespaceURI || null;
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this.dataset = {};
    this.className = "";
    this.id = "";
    this.hidden = false;
    this.disabled = false;
    this.value = "";
    this.type = "";
    this.min = "";
    this.max = "";
    this.step = "";
    this.htmlFor = "";
    this._text = "";
    this.listeners = {};
    this.style = {};
    this.focused = false;
    const el = this;
    this.classList = {
      add(...names) {
        const parts = String(el.className || "").split(/\s+/).filter(Boolean);
        for (const name of names) {
          if (name && !parts.includes(name)) parts.push(name);
        }
        el.className = parts.join(" ");
      },
      remove(...names) {
        const set = new Set(names);
        el.className = String(el.className || "").split(/\s+/).filter(part => part && !set.has(part)).join(" ");
      },
      contains(name) {
        return String(el.className || "").split(/\s+/).includes(name);
      }
    };
  }
  get textContent() {
    if (this.children.length) {
      return this.children.map(child => child.textContent).join("") + this._text;
    }
    return this._text;
  }
  set textContent(value) {
    this._text = value == null ? "" : String(value);
    for (const child of this.children) child.parentNode = null;
    this.children.length = 0;
  }
  setAttribute(name, value) {
    const key = String(name);
    const text = value == null ? "" : String(value);
    this.attributes[key] = text;
    if (key === "id") this.id = text;
    if (key === "class") this.className = text;
    if (key.startsWith("data-")) {
      const camel = key.slice(5).replace(/-([a-z])/g, (_, char) => char.toUpperCase());
      this.dataset[camel] = text;
    }
  }
  getAttribute(name) {
    const key = String(name);
    if (Object.prototype.hasOwnProperty.call(this.attributes, key)) return this.attributes[key];
    if (key === "id" && this.id) return this.id;
    if (key === "class" && this.className) return this.className;
    if (key === "disabled") return this.disabled ? "" : null;
    return null;
  }
  appendChild(node) {
    if (!node) return node;
    if (node.parentNode && typeof node.parentNode.removeChild === "function") {
      node.parentNode.removeChild(node);
    }
    node.parentNode = this;
    this.children.push(node);
    return node;
  }
  append(...nodes) {
    for (const node of nodes) {
      if (node && typeof node === "object") this.appendChild(node);
    }
  }
  removeChild(node) {
    const index = this.children.indexOf(node);
    if (index >= 0) this.children.splice(index, 1);
    if (node) node.parentNode = null;
    return node;
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null;
    this.children.length = 0;
    this._text = "";
    this.append(...nodes);
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  addEventListener(type, handler) {
    if (typeof handler !== "function") return;
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(handler);
  }
  removeEventListener(type, handler) {
    if (!this.listeners[type]) return;
    this.listeners[type] = this.listeners[type].filter(item => item !== handler);
  }
  dispatch(type, extra = {}) {
    const event = {
      type,
      target: this,
      currentTarget: this,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      ...extra
    };
    for (const handler of [...(this.listeners[type] || [])]) handler.call(this, event);
    return event;
  }
  click() {
    if (this.disabled) return;
    this.dispatch("click");
  }
  focus() {
    this.focused = true;
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }
}

function walk(node, visitor) {
  if (!node || typeof node !== "object") return;
  visitor(node);
  for (const child of node.children || []) walk(child, visitor);
}

function all(rootNode, predicate = () => true) {
  const found = [];
  walk(rootNode, node => { if (predicate(node)) found.push(node); });
  return found;
}

function byClass(rootNode, className) {
  return all(rootNode, node => String(node.className || "").split(/\s+/).includes(className));
}

function buttonByText(rootNode, text) {
  return all(rootNode, node => node.tagName === "BUTTON" && String(node.textContent || "").trim() === text)[0] || null;
}

function createDocument() {
  const doc = {
    activeElement: null,
    created: []
  };
  doc.documentElement = new FakeElement("html", doc);
  doc.head = new FakeElement("head", doc);
  doc.body = new FakeElement("body", doc);
  doc.createElement = tag => {
    const node = new FakeElement(tag, doc);
    doc.created.push(node);
    return node;
  };
  doc.createElementNS = (namespaceURI, tag) => {
    const node = new FakeElement(tag, doc, namespaceURI);
    doc.created.push(node);
    return node;
  };
  doc.getElementById = id => {
    let found = null;
    walk(doc.body, node => { if (!found && node.id === id) found = node; });
    if (!found) walk(doc.head, node => { if (!found && node.id === id) found = node; });
    return found;
  };
  doc.querySelector = () => null;
  doc.querySelectorAll = () => [];
  return doc;
}

function createScheduler(startAt = 1700000000000) {
  let now = startAt;
  let sequence = 1;
  const timers = new Map();
  function setTimer(fn, ms) {
    const id = sequence++;
    timers.set(id, { fn, at: now + Math.max(0, Number(ms) || 0), interval: null });
    return id;
  }
  function setTicker(fn, ms) {
    const id = sequence++;
    const interval = Math.max(1, Number(ms) || 1);
    timers.set(id, { fn, at: now + interval, interval });
    return id;
  }
  function clear(id) {
    timers.delete(id);
  }
  function advance(ms) {
    const target = now + Math.max(0, Number(ms) || 0);
    let steps = 0;
    while (true) {
      let chosen = null;
      for (const entry of timers) {
        if (entry[1].at <= target && (!chosen || entry[1].at < chosen[1].at)) chosen = entry;
      }
      if (!chosen) break;
      if (++steps > 20000) throw new Error("Timer loop exceeded guard");
      const [id, timer] = chosen;
      now = timer.at;
      if (timer.interval) timer.at = now + timer.interval;
      else timers.delete(id);
      timer.fn();
    }
    now = target;
  }
  return {
    get now() { return now; },
    setNow(value) { now = value; },
    setTimeout: setTimer,
    clearTimeout: clear,
    setInterval: setTicker,
    clearInterval: clear,
    advance,
    pendingIntervals() { return [...timers.entries()].filter(([, timer]) => timer.interval !== null); },
    pendingTimeouts() { return [...timers.entries()].filter(([, timer]) => timer.interval === null); },
    count() { return timers.size; }
  };
}

function makeOffer(shared, difficulty, cardCount, seed = 1, minMinutes = 5, maxMinutes = 120) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const result = shared.generateOffer({
      cardCount, difficulty, minMinutes, maxMinutes,
      rng: shared.createSeededRng(seed + attempt)
    });
    if (result.ok && result.offer && result.offer.cards.length === cardCount) return clone(result.offer);
  }
  throw new Error("Could not generate fixture offer for " + difficulty + "/" + cardCount);
}

function createWorkspaceEnvironment(options = {}) {
  const doc = createDocument();
  const scheduler = createScheduler(options.startAt);
  const state = {
    peer: options.peer === undefined
      ? { id: "2", label: "Puppet", bonded: true, metadata: {} }
      : options.peer,
    records: new Map(Object.entries(options.records || {})),
    settings: new Map(),
    sent: [],
    syncCalls: [],
    sequence: 0,
    selectionListeners: new Set(),
    responseListeners: new Set(),
    statusListeners: new Set()
  };
  const DateStub = { now: () => scheduler.now };
  const window = {
    console: silentConsole,
    document: doc,
    Date: DateStub,
    setTimeout: scheduler.setTimeout,
    clearTimeout: scheduler.clearTimeout,
    setInterval: scheduler.setInterval,
    clearInterval: scheduler.clearInterval
  };
  window.window = window;
  let registration = null;
  if (options.loadPanel !== false) {
    window.PuppetClientControlPanel = {
      registerControl(definition) { registration = definition; return () => {}; }
    };
  }
  if (options.controls !== false) {
    window.PuppetClientControls = {
      sync(peerId) { state.syncCalls.push(String(peerId)); return true; }
    };
  }
  const sandbox = {
    window,
    console: silentConsole,
    document: doc,
    Date: DateStub,
    setTimeout: scheduler.setTimeout,
    clearTimeout: scheduler.clearTimeout,
    setInterval: scheduler.setInterval,
    clearInterval: scheduler.clearInterval
  };
  const context = vm.createContext(sandbox);
  const load = relative => vm.runInContext(read(relative), context, { filename: relative });
  if (options.shared !== false) load("Features/Tarot-Cards-Shared.js");
  load("Features/Controls/Tarot-Cards.js");
  const contextApi = {
    getSelectedParticipant() { return state.peer; },
    getControlState(controlId) {
      const record = state.records.get(String(controlId));
      return record ? clone(record) : null;
    },
    getSetting(key, section, peerId) {
      const storageKey = String(peerId) + ":" + String(key);
      return state.settings.has(storageKey) ? clone(state.settings.get(storageKey)) : null;
    },
    setSetting(key, value, peerId) {
      state.settings.set(String(peerId) + ":" + String(key), clone(value));
      return value;
    },
    onSelectionChange(listener) {
      state.selectionListeners.add(listener);
      return () => state.selectionListeners.delete(listener);
    },
    onResponse(listener) {
      state.responseListeners.add(listener);
      return () => state.responseListeners.delete(listener);
    },
    onParticipantStatus(listener) {
      state.statusListeners.add(listener);
      return () => state.statusListeners.delete(listener);
    },
    sendCommand(command, payload, peerId) {
      const requestId = "req-" + (++state.sequence);
      state.sent.push({
        command,
        payload: clone(payload),
        peerId: String(peerId),
        requestId
      });
      return requestId;
    }
  };
  const workspaceEl = doc.createElement("div");
  let cleanup = () => {};
  const env = {
    doc, scheduler, state, window, sandbox, context, registration, contextApi, workspaceEl,
    shared: window.PuppetClientTarotCardsShared || null,
    mount() {
      if (registration) cleanup = registration.mount(contextApi, workspaceEl);
      return cleanup;
    },
    cleanup() {
      try { cleanup(); } catch {}
    },
    emitSelection(peer) {
      state.peer = peer;
      for (const listener of [...state.selectionListeners]) listener(peer);
    },
    emitResponse(message) {
      for (const listener of [...state.responseListeners]) listener(message);
    },
    emitStatus(peer) {
      state.peer = peer;
      for (const listener of [...state.statusListeners]) listener(peer);
    }
  };
  if (options.mount !== false) env.mount();
  return env;
}

function createOverlayEnvironment(startAt) {
  const doc = createDocument();
  const scheduler = createScheduler(startAt);
  const window = {
    console: silentConsole,
    document: doc,
    setTimeout: scheduler.setTimeout,
    clearTimeout: scheduler.clearTimeout,
    setInterval: scheduler.setInterval,
    clearInterval: scheduler.clearInterval
  };
  window.window = window;
  const sandbox = {
    window,
    console: silentConsole,
    document: doc,
    setTimeout: scheduler.setTimeout,
    clearTimeout: scheduler.clearTimeout,
    setInterval: scheduler.setInterval,
    clearInterval: scheduler.clearInterval
  };
  const context = vm.createContext(sandbox);
  const load = relative => vm.runInContext(read(relative), context, { filename: relative });
  load("Features/Tarot-Cards-Shared.js");
  load("Features/Tarot-Cards-Overlay.js");
  return {
    doc, scheduler, window, sandbox, context,
    shared: window.PuppetClientTarotCardsShared,
    overlay: window.PuppetClientTarotOverlay
  };
}

function statusTextOf(env) {
  return byClass(env.workspaceEl, "tarot-status")[0].textContent;
}

function previewValues(env) {
  const values = {};
  for (const cell of byClass(env.workspaceEl, "tarot-preview-cell")) {
    values[cell.children[0].textContent] = cell.children[1].textContent;
  }
  return values;
}

function activeFixture(shared, scheduler, offer, card, options = {}) {
  const startedAt = options.startedAt == null ? scheduler.now : options.startedAt;
  const deadlineAt = options.deadlineAt == null ? startedAt + card.durationMs : options.deadlineAt;
  const appliedControls = options.onlyControlId
    ? card.controls.filter(entry => entry.controlId === options.onlyControlId)
    : card.controls;
  const applied = appliedControls.map((entry, index) => ({
    controlId: entry.controlId,
    payload: clone(entry.payload),
    revision: 1,
    operationId: "tarot-test-op-" + (index + 1)
  }));
  const baselines = {};
  for (const entry of card.controls) {
    baselines[entry.controlId] = { existed: false, enabled: false, payload: null };
  }
  const payload = {
    phase: "active",
    sessionId: options.sessionId || "tc-active-ui-1234",
    difficulty: offer.difficulty,
    cardCount: offer.cardCount,
    minMinutes: offer.minMinutes,
    maxMinutes: offer.maxMinutes,
    selectedCardId: card.id,
    selectedCard: clone(card),
    startedAt,
    deadlineAt,
    durationMs: card.durationMs,
    applied,
    baselines,
    failures: options.failures ? clone(options.failures) : [],
    createdAt: startedAt - 1000,
    offerExpiresAt: startedAt - 1000 + shared.OFFER_TTL_MS
  };
  const validation = shared.validateActivePayload(payload);
  assert.equal(validation.ok, true, "active fixture must be valid: " + JSON.stringify(validation.errors));
  return {
    payload,
    record: {
      controlId: "tarot-cards",
      enabled: true,
      revision: 1,
      status: "confirmed",
      relationshipId: "rel-1",
      payload
    }
  };
}

function liveRecordFor(appliedEntry, overrides = {}) {
  return {
    controlId: appliedEntry.controlId,
    enabled: true,
    revision: appliedEntry.revision,
    operationId: appliedEntry.operationId,
    payload: clone(appliedEntry.payload),
    relationshipId: "rel-1",
    ...overrides
  };
}

function terminalSummary(shared, scheduler, outcome, overrides = {}) {
  return {
    phase: outcome,
    outcome,
    sessionId: "tc-terminal-1234",
    selectedCardId: "card-2",
    selectedTitle: "The Devil",
    difficulty: "medium",
    cardCount: 2,
    minMinutes: 5,
    maxMinutes: 120,
    durationMs: 1620000,
    startedAt: scheduler.now - 1620000,
    deadlineAt: scheduler.now,
    endedAt: scheduler.now,
    restored: ["blindness"],
    skipped: [],
    restoreFailures: [],
    failures: [],
    ...overrides
  };
}

test("workspace registers catalogue metadata and custom mini and fails soft without shared globals", () => {
  const env = createWorkspaceEnvironment({ mount: false });
  const definition = env.registration;
  assert.ok(definition, "workspace registers a control");
  assert.equal(definition.id, "tarot-cards");
  assert.equal(definition.title, "Tarot Cards");
  assert.equal(definition.description, "Send randomized Tarot Cards for the Puppet to choose from.");
  assert.deepEqual(Array.from(definition.keywords), [
    "tarot", "cards", "tarot cards", "draw", "choice", "random", "difficulty", "challenge", "duration"
  ]);
  assert.equal(typeof definition.mount, "function");
  assert.ok(definition.mini && typeof definition.mini === "object");
  assert.equal(definition.mini.title, "Tarot Cards");
  assert.equal(Number.isFinite(definition.mini.width), true);
  assert.equal(typeof definition.mini.custom, "function");

  const body = env.doc.createElement("div");
  const sent = [];
  let disposed = 0;
  const miniApi = {
    bonded: true,
    peerId: "2",
    get() { return null; },
    getControlState() { return null; },
    onResponse() { return () => { disposed += 1; }; },
    send(command, payload) { sent.push({ command, payload: clone(payload) }); }
  };
  const disposeMini = definition.mini.custom(miniApi, body);
  const miniSend = buttonByText(body, "SEND TAROT CARDS");
  assert.ok(miniSend, "mini exposes SEND TAROT CARDS");
  assert.equal(miniSend.disabled, false);
  miniSend.click();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].command, "tarot-cards.set");
  assert.equal(sent[0].payload.phase, "offer");
  assert.equal(env.shared.validateOfferPayload(sent[0].payload).ok, true);
  assert.equal(sent[0].payload.cardCount, 3);
  assert.equal(typeof disposeMini, "function");
  disposeMini();
  assert.equal(disposed, 1);

  const bare = createWorkspaceEnvironment({ shared: false, mount: false });
  assert.equal(bare.shared, null);
  assert.ok(bare.registration);
  const bareBody = bare.doc.createElement("div");
  const bareMiniApi = {
    bonded: true,
    peerId: "2",
    get() { return null; },
    getControlState() { return null; },
    onResponse() { return () => {}; },
    send() { throw new Error("must not send without generator"); }
  };
  assert.doesNotThrow(() => { bare.registration.mini.custom(bareMiniApi, bareBody); });
  const bareMiniSend = buttonByText(bareBody, "SEND TAROT CARDS");
  assert.ok(bareMiniSend);
  assert.equal(bareMiniSend.disabled, true);

  const bareMounted = createWorkspaceEnvironment({ shared: false });
  assert.match(statusTextOf(bareMounted), /generator is unavailable/);
  assert.equal(byClass(bareMounted.workspaceEl, "pc-tarot-send")[0].disabled, true);
  bareMounted.cleanup();
});

test("workspace config UI validates ranges, previews selections, sends the exact offer and refuses unbonded targets", () => {
  const env = createWorkspaceEnvironment({ peer: null, mount: false });
  env.mount();
  const sendButton = () => byClass(env.workspaceEl, "pc-tarot-send")[0];
  const configDetails = () => byClass(env.workspaceEl, "tarot-config-details")[0];
  const configToggle = () => byClass(env.workspaceEl, "tarot-config-toggle")[0];
  const configSummary = () => byClass(env.workspaceEl, "tarot-config-summary")[0];
  const defaultSummary = "3 cards · Medium · " + env.shared.formatRange(5, 120);
  assert.ok(configDetails() && configToggle() && configSummary());
  assert.equal(configDetails().hidden, false, "idle configuration is expanded first");
  assert.equal(configDetails().id, "pc-tarot-config-details");
  assert.equal(configToggle().textContent, "Hide draw settings");
  assert.equal(configToggle().getAttribute("aria-expanded"), "true");
  assert.equal(configToggle().getAttribute("aria-controls"), "pc-tarot-config-details");
  assert.equal(configSummary().textContent, defaultSummary);
  assert.deepEqual(
    all(env.workspaceEl, node => node.getAttribute("role") === "group")
      .map(node => node.getAttribute("aria-labelledby")),
    ["pc-tarot-count-label", "pc-tarot-difficulty-label", "pc-tarot-duration-label"],
    "related draw options are grouped and labelled"
  );
  assert.equal(buttonByText(env.workspaceEl, "Three Cards").getAttribute("aria-pressed"), "true");
  assert.equal(buttonByText(env.workspaceEl, "Two Cards").getAttribute("aria-pressed"), "false");
  assert.equal(byClass(env.workspaceEl, "tarot-diff").find(button => button.dataset.difficulty === "medium")
    .getAttribute("aria-pressed"), "true");
  const minInputNode = byClass(env.workspaceEl, "pc-input").find(node => node.id === "pc-tarot-min-minutes");
  configToggle().click();
  assert.equal(configDetails().hidden, true, "settings can be collapsed to a compact summary");
  assert.equal(configToggle().textContent, "Edit draw settings");
  assert.equal(configToggle().getAttribute("aria-expanded"), "false");
  assert.equal(configSummary().textContent, defaultSummary, "summary stays visible while settings are collapsed");
  configToggle().click();
  assert.equal(configDetails().hidden, false);
  assert.equal(configToggle().textContent, "Hide draw settings");
  assert.equal(byClass(env.workspaceEl, "pc-input").find(node => node.id === "pc-tarot-min-minutes"), minInputNode,
    "disclosure keeps the same controls instead of rebuilding them");
  assert.equal(sendButton().textContent, "SEND TAROT CARDS");
  assert.equal(sendButton().disabled, true);
  assert.match(statusTextOf(env), /Choose a Puppet/);
  assert.equal(previewValues(env).Participant, "No Puppet selected");

  env.emitSelection({ id: "2", label: "Puppet", bonded: false, metadata: {} });
  assert.equal(sendButton().disabled, true);
  assert.match(statusTextOf(env), /tether is not verified/);
  sendButton().click();
  assert.equal(env.state.sent.length, 0, "unbonded target must not receive an offer");

  env.emitSelection({ id: "2", label: "Puppet", bonded: true, metadata: {} });
  assert.equal(sendButton().disabled, false);
  let preview = previewValues(env);
  assert.equal(preview.Participant, "Puppet · ID 2");
  assert.equal(preview.Cards, "Three Cards (3)");
  assert.equal(preview.Difficulty, "Medium");
  assert.equal(preview["Duration Range"], env.shared.formatRange(5, 120));

  buttonByText(env.workspaceEl, "Two Cards").click();
  const difficultyButtons = byClass(env.workspaceEl, "tarot-diff");
  assert.deepEqual(difficultyButtons.map(button => button.dataset.difficulty), ["easy", "medium", "hard", "extreme"]);
  const hard = difficultyButtons.find(button => button.dataset.difficulty === "hard");
  hard.click();
  assert.equal(hard.getAttribute("aria-pressed"), "true");

  const inputs = byClass(env.workspaceEl, "pc-input");
  const minInput = inputs.find(node => node.id === "pc-tarot-min-minutes");
  const maxInput = inputs.find(node => node.id === "pc-tarot-max-minutes");
  assert.ok(minInput && maxInput);
  minInput.value = "90";
  maxInput.value = "30";
  maxInput.dispatch("input");
  const error = byClass(env.workspaceEl, "tarot-error")[0];
  assert.equal(error.hidden, false);
  assert.equal(error.id, "pc-tarot-duration-error");
  assert.equal(error.getAttribute("aria-live"), "polite");
  assert.match(error.textContent, /Minimum duration cannot be longer than maximum duration/);
  assert.equal(minInput.getAttribute("aria-describedby"), "pc-tarot-duration-hint pc-tarot-duration-error");
  assert.equal(maxInput.getAttribute("aria-describedby"), "pc-tarot-duration-hint pc-tarot-duration-error");
  assert.equal(minInput.getAttribute("aria-invalid"), "true");
  assert.equal(maxInput.getAttribute("aria-invalid"), "true");
  assert.equal(configSummary().textContent, "2 cards · Hard · Invalid duration");
  assert.equal(previewValues(env)["Duration Range"], "—");
  assert.equal(sendButton().disabled, true);

  minInput.value = "30";
  maxInput.value = "90";
  maxInput.dispatch("input");
  assert.equal(error.hidden, true);
  assert.equal(minInput.getAttribute("aria-invalid"), "false");
  assert.equal(maxInput.getAttribute("aria-invalid"), "false");
  assert.equal(configSummary().textContent, "2 cards · Hard · " + env.shared.formatRange(30, 90));
  preview = previewValues(env);
  assert.equal(preview.Cards, "Two Cards (2)");
  assert.equal(preview.Difficulty, "Hard");
  assert.equal(preview["Duration Range"], env.shared.formatRange(30, 90));
  assert.deepEqual(env.state.settings.get("2:config"), {
    cardCount: 2, difficulty: "hard", minMinutes: 30, maxMinutes: 90
  });

  sendButton().click();
  assert.equal(env.state.sent.length, 1);
  const sent = env.state.sent[0];
  assert.equal(sent.command, "tarot-cards.set");
  assert.equal(sent.peerId, "2");
  assert.deepEqual(Object.keys(sent.payload).sort(), [
    "cardCount", "cards", "difficulty", "maxMinutes", "minMinutes", "phase", "sessionId"
  ]);
  assert.equal(sent.payload.phase, "offer");
  assert.equal(sent.payload.difficulty, "hard");
  assert.equal(sent.payload.cardCount, 2);
  assert.equal(sent.payload.minMinutes, 30);
  assert.equal(sent.payload.maxMinutes, 90);
  assert.equal(env.shared.validateOfferPayload(sent.payload).ok, true);
  assert.equal(sent.payload.cards.length, 2);
  for (const card of sent.payload.cards) {
    assert.ok(card.durationMs >= 30 * 60000 && card.durationMs <= 90 * 60000);
    assert.equal(card.durationMs % 60000, 0);
  }
  assert.equal(statusTextOf(env), "Sending Tarot Cards…");
  assert.equal(sendButton().disabled, true);
  sendButton().click();
  assert.equal(env.state.sent.length, 1, "duplicate click while sending must be ignored");

  env.emitResponse({
    from: "2", command: "tarot-cards.set", requestId: sent.requestId,
    status: "ok", result: { ok: true, phase: "awaiting-selection" }
  });
  assert.equal(statusTextOf(env), "Tarot Cards sent — waiting for the Puppet to choose.");
  assert.equal(sendButton().disabled, false);
  env.cleanup();
});

test("workspace awaiting view lists sent cards and sends cancel through the end command", () => {
  const env = createWorkspaceEnvironment({ mount: false });
  const offer = makeOffer(env.shared, "hard", 2, 3, 10, 60);
  const sessionId = "tc-await-12345678";
  const awaiting = {
    phase: "awaiting-selection",
    sessionId,
    difficulty: offer.difficulty,
    cardCount: offer.cardCount,
    minMinutes: offer.minMinutes,
    maxMinutes: offer.maxMinutes,
    cards: offer.cards,
    createdAt: env.scheduler.now,
    offerExpiresAt: env.scheduler.now + env.shared.OFFER_TTL_MS
  };
  env.state.records.set("tarot-cards", {
    controlId: "tarot-cards", enabled: true, revision: 1, status: "confirmed", payload: awaiting
  });
  env.mount();

  const session = byClass(env.workspaceEl, "pc-tarot-session")[0];
  assert.equal(session.hidden, false);
  assert.equal(byClass(session, "pc-feature-title")[0].textContent, "Awaiting Selection");
  assert.equal(byClass(session, "pc-pill")[0].textContent, "Waiting");
  assert.equal(statusTextOf(env), "Tarot Cards sent — waiting for the Puppet to choose a card.");
  const awaitingShell = byClass(env.workspaceEl, "pc-tarot")[0];
  const awaitingDetails = byClass(env.workspaceEl, "tarot-config-details")[0];
  const awaitingConfigCard = awaitingDetails.parentNode;
  const awaitingToggle = byClass(env.workspaceEl, "tarot-config-toggle")[0];
  assert.ok(awaitingShell.children.indexOf(session) < awaitingShell.children.indexOf(awaitingConfigCard),
    "a live session leads the workspace");
  assert.equal(awaitingDetails.hidden, true, "live session collapses draw settings");
  assert.equal(awaitingToggle.textContent, "Edit draw settings");
  assert.equal(awaitingToggle.getAttribute("aria-expanded"), "false");
  awaitingToggle.click();
  assert.equal(awaitingDetails.hidden, false, "settings can be reopened during a session");
  assert.ok(awaitingShell.children.indexOf(session) < awaitingShell.children.indexOf(awaitingConfigCard),
    "reopening settings keeps the session first");
  awaitingToggle.click();
  assert.equal(awaitingDetails.hidden, true);
  const sentItems = byClass(session, "tarot-sent-item");
  assert.equal(sentItems.length, 2);
  for (let index = 0; index < 2; index += 1) {
    const text = sentItems[index].textContent;
    assert.ok(text.includes(offer.cards[index].title));
    assert.ok(text.includes(env.shared.formatDuration(offer.cards[index].durationMs)));
  }
  assert.ok(session.textContent.includes("2 cards · hard · " + env.shared.formatRange(10, 60)));

  const cancel = buttonByText(session, "CANCEL OFFER");
  assert.ok(cancel);
  cancel.click();
  assert.equal(env.state.sent.length, 1);
  assert.equal(env.state.sent[0].command, "tarot-cards.set");
  assert.deepEqual(env.state.sent[0].payload, { phase: "end", sessionId });
  assert.equal(env.state.sent[0].peerId, "2");
  assert.equal(statusTextOf(env), "Cancelling offer…");
  assert.equal(buttonByText(byClass(env.workspaceEl, "pc-tarot-session")[0], "CANCEL OFFER").disabled, true);
  env.emitResponse({
    from: "2", command: "tarot-cards.set", requestId: env.state.sent[0].requestId,
    status: "ok", result: { phase: "cancelled", outcome: "cancelled", sessionId }
  });
  assert.equal(statusTextOf(env), "Tarot Card cancelled.");
  env.cleanup();
});

test("terminal summaries render ended, expired and failed outcomes with restore details", () => {
  for (const [outcome, title, pill, status] of [
    ["ended", "Tarot Card Ended", "Ended", "Tarot Card ended."],
    ["expired", "Tarot Card Expired", "Expired", "Tarot Card expired. Owned settings were restored."],
    ["failed", "Tarot Card Failed", "Failed", "Tarot Card failed."]
  ]) {
    const env = createWorkspaceEnvironment({ mount: false });
    const summary = terminalSummary(env.shared, env.scheduler, outcome, {
      restored: outcome === "ended" ? ["blindness"] : [],
      skipped: outcome === "ended" ? [{ controlId: "sedate", reason: "changed" }] : [],
      restoreFailures: outcome === "ended" ? [{ controlId: "interface-control", message: "No restore path." }] : [],
      failures: outcome === "failed" ? [{ controlId: "speech-controls", message: "Executor unavailable." }] : []
    });
    env.state.records.set("tarot-cards", {
      controlId: "tarot-cards", enabled: false, revision: 2, status: "disabled", payload: summary
    });
    env.mount();
    const session = byClass(env.workspaceEl, "pc-tarot-session")[0];
    assert.equal(session.hidden, false);
    assert.equal(byClass(session, "pc-feature-title")[0].textContent, title);
    assert.equal(byClass(session, "pc-pill")[0].textContent, pill);
    assert.equal(statusTextOf(env), status);
    const terminalDetails = byClass(env.workspaceEl, "tarot-config-details")[0];
    const terminalShell = byClass(env.workspaceEl, "pc-tarot")[0];
    assert.ok(terminalShell.children.indexOf(session) < terminalShell.children.indexOf(terminalDetails.parentNode),
      "terminal outcome leads the workspace");
    assert.equal(terminalDetails.hidden, false, "terminal outcome leaves settings open for a new draw");
    assert.equal(byClass(env.workspaceEl, "tarot-config-toggle")[0].textContent, "Hide draw settings");
    const text = session.textContent;
    assert.ok(text.includes("Selected card: The Devil"));
    assert.ok(text.includes("Card duration: 27 minutes"));
    if (outcome === "ended") {
      for (const expected of [
        "Restored: Blindness",
        "Kept Newer Changes",
        "Sedate — changed after activation; left untouched",
        "Could Not Restore",
        "Interface Control — No restore path."
      ]) {
        assert.ok(text.includes(expected), "ended summary shows: " + expected);
      }
    }
    if (outcome === "failed") {
      assert.ok(text.includes("Not Applied"));
      assert.ok(text.includes("Speech Controls — Executor unavailable."));
    }
    env.cleanup();
  }

  const presenceEnv = createWorkspaceEnvironment({
    mount: false,
    peer: {
      id: "2", label: "Puppet", bonded: true,
      metadata: {
        tarotCards: {
          phase: "expired", outcome: "expired", sessionId: "tc-presence-1234", revision: 4,
          selectedCardId: "card-1", selectedTitle: "The Star", durationMs: 600000,
          startedAt: 1000, deadlineAt: 601000, endedAt: 602000,
          restoredCount: 1, skippedCount: 1, restoreFailureCount: 0
        }
      }
    }
  });
  presenceEnv.mount();
  const presenceSession = byClass(presenceEnv.workspaceEl, "pc-tarot-session")[0];
  assert.equal(presenceSession.hidden, false);
  assert.equal(byClass(presenceSession, "pc-feature-title")[0].textContent, "Tarot Card Expired");
  assert.ok(presenceSession.textContent.includes("Selected card: The Star"));
  assert.ok(presenceSession.textContent.includes("Full results synchronise from the Puppet when available."));
  assert.equal(statusTextOf(presenceEnv), "Tarot Card expired. Owned settings were restored.");
  presenceEnv.cleanup();
});

test("active workspace view shows the countdown, live adjusted markers, failures and END TAROT CARD", () => {
  const env = createWorkspaceEnvironment({ mount: false });
  const offer = makeOffer(env.shared, "medium", 2, 1);
  const card = offer.cards.find(entry => entry.controls.some(control => control.controlId === "blindness"));
  assert.ok(card, "fixture card with Blindness exists");
  const fixture = activeFixture(env.shared, env.scheduler, offer, card, {
    onlyControlId: "blindness",
    failures: [{ controlId: "speech-controls", message: "Speech executor unavailable." }]
  });
  const appliedEntry = fixture.payload.applied[0];
  assert.equal(appliedEntry.controlId, "blindness");
  const baselineLive = liveRecordFor(appliedEntry);
  env.state.records.set("tarot-cards", fixture.record);
  env.state.records.set("blindness", baselineLive);
  env.mount();

  const findSession = () => byClass(env.workspaceEl, "pc-tarot-session")[0];
  let session = findSession();
  assert.equal(session.hidden, false);
  assert.equal(byClass(session, "pc-feature-title")[0].textContent, "Active Tarot Card");
  assert.equal(byClass(session, "pc-pill")[0].textContent, "Active");
  assert.equal(statusTextOf(env), "Tarot Card active. Adjust applied controls in their own menus; the timer keeps running.");
  const expectedMeta = "Difficulty: Medium · Original duration: " + env.shared.formatDuration(card.durationMs);
  assert.ok(session.textContent.includes(card.title));
  assert.ok(session.textContent.includes(expectedMeta));
  assert.ok(session.textContent.includes("Not Applied"));
  assert.ok(session.textContent.includes("Speech Controls — Speech executor unavailable."));

  let countdown = byClass(session, "tarot-countdown")[0];
  assert.ok(countdown);
  assert.equal(countdown.getAttribute("role"), "timer");
  assert.equal(countdown.getAttribute("aria-label"), "Remaining Tarot Card time");
  const expectedCountdown = () => "Tarot Cards — " + env.shared.formatCountdown(fixture.payload.deadlineAt - env.scheduler.now) + " remaining";
  assert.equal(countdown.textContent, expectedCountdown());
  assert.equal(env.scheduler.pendingIntervals().length, 1);

  env.scheduler.advance(61000);
  countdown = byClass(findSession(), "tarot-countdown")[0];
  assert.equal(countdown.textContent, expectedCountdown());
  assert.equal(env.scheduler.pendingIntervals().length, 1);

  let item = byClass(findSession(), "tarot-applied-item")[0];
  assert.ok(item);
  assert.equal(byClass(item, "tarot-tag")[0].textContent, "Active");
  assert.ok(item.textContent.includes("Blindness"));
  assert.ok(item.textContent.includes("Blur 60% (room)"));
  assert.ok(item.textContent.includes("Blackout 38% (room)"));

  env.state.records.set("blindness", liveRecordFor(appliedEntry, {
    revision: appliedEntry.revision + 1,
    payload: { ...clone(appliedEntry.payload), blurStrength: 77 }
  }));
  env.emitResponse({ from: "2", command: "blindness.set", status: "ok" });
  item = byClass(findSession(), "tarot-applied-item")[0];
  let tag = byClass(item, "tarot-tag")[0];
  assert.equal(tag.textContent, "Adjusted");
  assert.equal(tag.classList.contains("tarot-tag--adjusted"), true);
  const adjustedLines = byClass(item, "tarot-line-adjusted");
  assert.ok(adjustedLines.length >= 1);
  assert.ok(adjustedLines.some(line => line.textContent === "Blur 77% (room)"));
  assert.ok(item.textContent.includes("Blur 60% (room)"), "original shown settings remain visible");
  assert.equal(env.scheduler.pendingIntervals().length, 1, "adjustment must not restart or duplicate the countdown timer");
  assert.equal(byClass(findSession(), "tarot-countdown")[0].textContent, expectedCountdown());
  assert.ok(byClass(env.workspaceEl, "tarot-status")[0].parentNode);

  env.state.records.set("blindness", liveRecordFor(appliedEntry, {
    enabled: false,
    revision: appliedEntry.revision + 2
  }));
  env.emitResponse({ from: "2", command: "blindness.set", status: "ok" });
  item = byClass(findSession(), "tarot-applied-item")[0];
  tag = byClass(item, "tarot-tag")[0];
  assert.equal(tag.textContent, "Adjusted");
  assert.ok(byClass(item, "tarot-line-adjusted").some(line => line.textContent === "Turned off in its control menu."));

  env.state.records.set("blindness", baselineLive);
  env.emitResponse({ from: "2", command: "blindness.set", status: "ok" });
  item = byClass(findSession(), "tarot-applied-item")[0];
  tag = byClass(item, "tarot-tag")[0];
  assert.equal(tag.textContent, "Active");
  assert.equal(byClass(item, "tarot-line-adjusted").length, 0);
  assert.equal(byClass(findSession(), "pc-tarot-session")[0].hidden, false);

  const endButton = buttonByText(findSession(), "END TAROT CARD");
  assert.ok(endButton);
  endButton.click();
  assert.equal(env.state.sent.length, 1);
  assert.equal(env.state.sent[0].command, "tarot-cards.set");
  assert.deepEqual(env.state.sent[0].payload, { phase: "end", sessionId: fixture.payload.sessionId });
  assert.equal(env.state.sent[0].peerId, "2");
  assert.equal(statusTextOf(env), "Ending Tarot Card…");
  assert.equal(buttonByText(findSession(), "END TAROT CARD").disabled, true);

  const summary = terminalSummary(env.shared, env.scheduler, "ended", {
    sessionId: fixture.payload.sessionId,
    selectedTitle: card.title,
    durationMs: card.durationMs,
    restored: ["blindness"]
  });
  env.emitResponse({
    from: "2", command: "tarot-cards.set", requestId: env.state.sent[0].requestId,
    status: "ok", result: summary
  });
  assert.equal(statusTextOf(env), "Tarot Card ended.");
  assert.equal(buttonByText(findSession(), "END TAROT CARD").disabled, false);
  assert.ok(env.state.syncCalls.includes("2"));

  env.state.records.set("tarot-cards", {
    controlId: "tarot-cards", enabled: false, revision: 2, status: "disabled", payload: summary
  });
  env.emitResponse({ from: "2", command: "words.set", status: "ok" });
  session = findSession();
  assert.equal(byClass(session, "pc-feature-title")[0].textContent, "Tarot Card Ended");
  assert.ok(session.textContent.includes("Selected card: " + card.title));
  assert.ok(session.textContent.includes("Restored: Blindness"));
  assert.equal(env.scheduler.pendingIntervals().length, 0);
  env.cleanup();
});

test("workspace countdown expiry requests sync and dispose clears timers, listeners and injected style", () => {
  const env = createWorkspaceEnvironment({ mount: false });
  const offer = makeOffer(env.shared, "easy", 3, 4);
  const card = offer.cards.find(entry => entry.controls.some(control => control.controlId === "blindness"));
  assert.ok(card);
  const fixture = activeFixture(env.shared, env.scheduler, offer, card, { onlyControlId: "blindness" });
  env.state.records.set("tarot-cards", fixture.record);
  env.state.records.set("blindness", liveRecordFor(fixture.payload.applied[0]));
  env.mount();
  let countdown = byClass(env.workspaceEl, "tarot-countdown")[0];
  assert.equal(countdown.textContent, "Tarot Cards — " + env.shared.formatCountdown(card.durationMs) + " remaining");
  assert.equal(env.scheduler.pendingIntervals().length, 1);

  env.scheduler.advance(card.durationMs);
  countdown = byClass(env.workspaceEl, "tarot-countdown")[0];
  assert.equal(countdown.textContent, "Tarot Cards — time expired — confirming…");
  assert.equal(env.scheduler.pendingIntervals().length, 0);
  assert.ok(env.state.syncCalls.includes("2"), "expiry tick requests a control synchronise");
  env.cleanup();

  const second = createWorkspaceEnvironment({ mount: false });
  const offer2 = makeOffer(second.shared, "medium", 2, 1);
  const card2 = offer2.cards.find(entry => entry.controls.some(control => control.controlId === "blindness"));
  const fixture2 = activeFixture(second.shared, second.scheduler, offer2, card2, { onlyControlId: "blindness" });
  second.state.records.set("tarot-cards", fixture2.record);
  second.state.records.set("blindness", liveRecordFor(fixture2.payload.applied[0]));
  second.mount();
  assert.equal(second.scheduler.pendingIntervals().length, 1);
  const styleNode = second.workspaceEl.children.find(child => child.tagName === "STYLE");
  assert.ok(styleNode, "workspace injects scoped style");
  assert.equal(second.workspaceEl.children.length, 2);
  assert.equal(second.state.selectionListeners.size, 1);
  assert.equal(second.state.responseListeners.size, 1);
  assert.equal(second.state.statusListeners.size, 1);

  second.cleanup();
  assert.equal(styleNode.parentNode, null, "style removed on dispose");
  assert.equal(second.workspaceEl.children.length, 1);
  assert.equal(second.scheduler.count(), 0, "all timers cleared on dispose");
  assert.equal(second.state.selectionListeners.size, 0);
  assert.equal(second.state.responseListeners.size, 0);
  assert.equal(second.state.statusListeners.size, 0);
  assert.doesNotThrow(() => second.cleanup());
  assert.doesNotThrow(() => second.emitSelection({ id: "2", label: "Puppet", bonded: true, metadata: {} }));
  second.cleanup();
});

test("overlay mounts centrally with full card content for two and three cards and replaces any previous overlay", () => {
  const env = createOverlayEnvironment();
  const offer = makeOffer(env.shared, "hard", 2, 2);
  let closedFirst = 0;
  const first = env.overlay.mount({
    overlay: { difficulty: "hard", cards: offer.cards },
    onSelect: async () => ({ ok: true }),
    onClosed() { closedFirst += 1; }
  });
  assert.ok(first);
  assert.equal(first.isOpen(), true);
  assert.equal(first.cards.length, 2);
  assert.equal(first.getSelectedCardId(), null);
  assert.equal(env.scheduler.count(), 0);

  const styles = env.doc.head.children.filter(child => child.tagName === "STYLE");
  assert.equal(styles.length, 1);
  assert.equal(styles[0].id, "pc-tarot-overlay-style");
  const css = styles[0].textContent;
  assert.match(css, /\.pc-tarot-overlay\{position:fixed;inset:0;z-index:2147483000;display:flex;[^}]*width:100%;height:100vh;height:100dvh;max-height:100dvh;[^}]*overflow:hidden/);
  assert.match(css, /env\(safe-area-inset-top\)/);
  assert.match(css, /\.pc-tarot-overlay\{[^}]*background:radial-gradient\(ellipse at 50% 46%,rgba\(8,3,16,\.38\) 0%/,
    "backdrop scrim keeps the header readable over the game screen");
  assert.match(css, /\.pc-tarot-vignette\{position:absolute;inset:0;pointer-events:none;background:radial-gradient/);
  assert.match(css, /\.pc-tarot-overlay__stage\{position:relative;display:grid;grid-template-columns:minmax\(0,1fr\);grid-template-rows:auto minmax\(0,1fr\);[^}]*height:100%;max-height:920px;[^}]*overflow:hidden;pointer-events:auto/);
  assert.match(css, /\.pc-tarot-overlay__cards\[data-layout="row"\]\{display:flex;flex-direction:row;align-items:stretch;justify-content:center;align-self:center;height:auto;max-height:100%\}/);
  assert.match(css, /\.pc-tarot-overlay__cards\[data-layout="row"\] \.pc-tarot-card\{flex:1 1 0;width:auto;min-width:0;max-width:430px;max-height:100%\}/);
  assert.match(css, /\.pc-tarot-overlay__cards\[data-layout="two-one"\]\{grid-template-columns:repeat\(2,minmax\(0,420px\)\);grid-template-rows:repeat\(2,minmax\(210px,1fr\)\)/);
  assert.match(css, /\.pc-tarot-overlay__cards\[data-layout="stack"\]\{display:flex;flex-direction:column;align-items:center;justify-content:flex-start[^}]*overflow-y:auto/);
  assert.match(css, /\.pc-tarot-overlay\[data-compact="true"\] \.pc-tarot-overlay__stage\{gap:8px;padding:8px 10px\}/);
  assert.match(css, /\.pc-tarot-card\{[^}]*max-height:100%;min-height:0/);
  assert.match(css, /\.pc-tarot-card__settings\{[^}]*flex:1 1 auto;min-height:0;overflow-x:hidden;overflow-y:auto/);
  assert.match(css, /\.pc-tarot-card__footer\{[^}]*flex:0 0 auto/);
  assert.match(css, /\.pc-tarot-card:focus-visible\{outline:2px solid #ff77b8;outline-offset:-4px\}/);
  assert.doesNotMatch(css, /@media\(max-width:(?:1060|880)px\)/, "fixed desktop breakpoints are replaced by viewport-driven layouts");
  assert.match(css, /@media\(max-width:420px\)/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)/);
  assert.doesNotMatch(css, /animation:[^;}]*infinite/);

  const root = byClass(env.doc.body, "pc-tarot-overlay")[0];
  assert.ok(root, "overlay mounts directly under the document body");
  assert.equal(root.parentNode, env.doc.body);
  assert.equal(root.getAttribute("role"), "dialog");
  assert.equal(root.getAttribute("aria-modal"), "true");
  assert.equal(root.getAttribute("aria-label"), "Tarot Cards — choose one of 2 cards");
  assert.equal(root.getAttribute("data-difficulty"), "hard");
  assert.equal(root.dataset.count, "2");
  assert.equal(root.getAttribute("data-state"), "open");
  assert.equal(root.getAttribute("data-layout"), "row");
  assert.equal(root.getAttribute("data-compact"), "false");
  const vignette = byClass(root, "pc-tarot-vignette")[0];
  assert.ok(vignette);
  assert.equal(vignette.getAttribute("aria-hidden"), "true");
  assert.equal(byClass(root, "pc-tarot-overlay__stage").length, 1);
  const stage = byClass(root, "pc-tarot-overlay__stage")[0];
  const header = byClass(root, "pc-tarot-overlay__header")[0];
  assert.ok(stage && header);
  assert.equal(stage.children.includes(header), true);
  const rootText = root.textContent;
  for (const expected of ["TAROT CARDS", "Choose your fate", "Hard", "Choose one card. Your choice is final."]) {
    assert.ok(rootText.includes(expected), "header shows " + expected);
  }

  const grid = byClass(root, "pc-tarot-overlay__cards")[0];
  assert.ok(grid);
  assert.equal(grid.getAttribute("data-count"), "2");
  assert.equal(grid.getAttribute("data-layout"), "row");
  assert.equal(grid.getAttribute("data-compact"), "false");
  assert.equal(grid.getAttribute("role"), "group");
  assert.equal(grid.getAttribute("aria-label"), "2 Tarot Cards");
  assert.ok(stage.children.indexOf(grid) > stage.children.indexOf(header), "card stage follows the header");
  const cards = byClass(root, "pc-tarot-card");
  assert.equal(cards.length, 2);
  assert.equal(env.doc.activeElement, cards[0], "mounting moves focus to the first card");
  for (let index = 0; index < cards.length; index += 1) {
    const card = offer.cards[index];
    const button = cards[index];
    const durationText = env.shared.formatDuration(card.durationMs);
    assert.equal(button.tagName, "BUTTON");
    assert.equal(button.type, "button");
    assert.equal(button.disabled, false);
    assert.equal(button.getAttribute("data-card-id"), card.id);
    assert.equal(button.getAttribute("data-difficulty"), "hard");
    assert.equal(button.getAttribute("title"), null, "important content must not be tooltip-only");
    assert.equal(button.getAttribute("aria-label"),
      card.title + " — Hard, " + durationText + ". Choose this card.");
    assert.equal(button.getAttribute("data-state"), "idle");
    const settingsId = button.getAttribute("aria-describedby");
    assert.equal(settingsId, "pc-tarot-card-details-" + (index + 1));
    const settingsPane = byClass(button, "pc-tarot-card__settings")[0];
    const status = byClass(button, "pc-tarot-card__status")[0];
    const footer = byClass(button, "pc-tarot-card__footer")[0];
    assert.ok(settingsPane && status && footer);
    assert.equal(settingsPane.id, settingsId, "aria-describedby points to the scrollable settings pane");
    assert.equal(button.children.includes(settingsPane), true);
    assert.equal(button.children.includes(status), true);
    assert.equal(button.children.includes(footer), true);
    assert.equal(settingsPane.children.includes(footer), false, "selection action sits outside the scroll area");
    assert.equal(settingsPane.children.includes(status), false, "status sits outside the scroll area");
    assert.ok(button.children.indexOf(footer) > button.children.indexOf(settingsPane));
    assert.ok(button.children.indexOf(footer) > button.children.indexOf(status));
    assert.equal(byClass(footer, "pc-tarot-card__footer-label")[0].textContent, "Choose this card");
    assert.equal(byClass(footer, "pc-tarot-card__footer-icon")[0].textContent, "→");
    const buttonText = button.textContent;
    const expectedVisible = [
      card.title, durationText, "Duration",
      String(card.controls.length) + " setting" + (card.controls.length === 1 ? "" : "s"),
      "Hard difficulty",
      "Peak: " + env.shared.SEVERITY_LABELS[env.shared.cardSeverity(card)],
      "Arcana " + (index === 0 ? "I" : "II") + " of II"
    ];
    for (const expected of expectedVisible) {
      assert.ok(buttonText.includes(expected), "card " + index + " visibly shows " + expected);
    }
    const settingTitles = byClass(button, "pc-tarot-card__setting-title").map(node => node.textContent);
    const lineNodes = byClass(button, "pc-tarot-card__line").map(node => node.textContent);
    const settingNodes = byClass(button, "pc-tarot-card__setting");
    assert.equal(settingNodes.length, card.controls.length, "card renders exactly the offered settings");
    assert.deepEqual(byClass(button, "pc-tarot-card__meta-pill").map(node => node.textContent), [
      "Hard difficulty",
      card.controls.length + " setting" + (card.controls.length === 1 ? "" : "s"),
      "Peak: " + env.shared.SEVERITY_LABELS[env.shared.cardSeverity(card)]
    ]);
    for (let controlIndex = 0; controlIndex < card.controls.length; controlIndex += 1) {
      const control = card.controls[controlIndex];
      const info = env.shared.describeControl(control.controlId, control.payload);
      const setting = settingNodes[controlIndex];
      assert.deepEqual(byClass(setting, "pc-tarot-card__setting-title").map(node => node.textContent), [info.title]);
      assert.deepEqual(byClass(setting, "pc-tarot-card__line").map(node => node.textContent), Array.from(info.lines));
      assert.equal(byClass(setting, "pc-tarot-card__severity")[0].textContent,
        env.shared.SEVERITY_LABELS[control.severity || 1]);
      assert.equal(setting.getAttribute("data-severity"), String(control.severity || 1));
      assert.ok(settingTitles.includes(info.title), "visibly shows setting title " + info.title);
      for (const line of info.lines) {
        assert.ok(lineNodes.includes(line), "visibly shows setting line " + line);
        assert.ok(buttonText.includes(line));
      }
    }
  }

  const gameFocusAnchor = env.doc.createElement("button");
  gameFocusAnchor.className = "game-focus-anchor";
  env.doc.body.appendChild(gameFocusAnchor);
  gameFocusAnchor.focus();
  assert.equal(env.doc.activeElement, gameFocusAnchor);

  const offerThree = makeOffer(env.shared, "easy", 3, 3);
  let closedSecond = 0;
  const second = env.overlay.mount({
    overlay: { difficulty: "easy", cards: offerThree.cards },
    onSelect: async () => ({ ok: true }),
    onClosed() { closedSecond += 1; }
  });
  assert.ok(second);
  assert.equal(first.isOpen(), false);
  assert.equal(closedFirst, 1);
  assert.equal(root.parentNode, null);
  assert.equal(env.doc.head.children.filter(child => child.tagName === "STYLE").length, 1);
  assert.equal(env.doc.body.children.length, 2, "game focus anchor plus the replacement overlay");
  const rootTwo = byClass(env.doc.body, "pc-tarot-overlay")[0];
  assert.notEqual(rootTwo, root);
  assert.equal(rootTwo.getAttribute("data-difficulty"), "easy");
  assert.equal(rootTwo.dataset.count, "3");
  assert.equal(rootTwo.getAttribute("data-layout"), "row");
  assert.equal(rootTwo.getAttribute("data-compact"), "false");
  const gridTwo = byClass(rootTwo, "pc-tarot-overlay__cards")[0];
  assert.equal(gridTwo.getAttribute("aria-label"), "3 Tarot Cards");
  assert.equal(gridTwo.getAttribute("data-layout"), "row");
  const buttonsThree = byClass(rootTwo, "pc-tarot-card");
  assert.equal(buttonsThree.length, 3);
  assert.ok(buttonsThree[2].textContent.includes("Arcana III of III"));
  assert.equal(second.cards.length, 3);
  assert.equal(env.doc.activeElement, buttonsThree[0], "replacement overlay moves focus to its first card");

  buttonsThree[2].focus();
  const forwardTab = gridTwo.dispatch("keydown", { key: "Tab", target: buttonsThree[2] });
  assert.equal(forwardTab.defaultPrevented, true);
  assert.equal(env.doc.activeElement, buttonsThree[0], "Tab wraps from the last card to the first");
  const backwardTab = gridTwo.dispatch("keydown", { key: "Tab", target: buttonsThree[0], shiftKey: true });
  assert.equal(backwardTab.defaultPrevented, true);
  assert.equal(env.doc.activeElement, buttonsThree[2], "Shift+Tab wraps from the first card to the last");

  second.close();
  assert.equal(closedSecond, 1);
  assert.equal(env.doc.head.children.length, 0);
  assert.equal(env.doc.body.children.length, 1, "only the game focus anchor remains");
  assert.equal(env.doc.activeElement, gameFocusAnchor, "closing restores the previous game focus");
  assert.ok(buttonsThree.every(button => (button.listeners.click || []).length === 0));
  gameFocusAnchor.remove();
  assert.equal(env.doc.body.children.length, 0);
  assert.equal(env.overlay.mount({ overlay: { difficulty: "easy", cards: [] } }), null);
  assert.equal(env.doc.body.children.length, 0);
});

test("overlay difficulty styling, vignette strength and extreme horn ornament are distinct", () => {
  const env = createOverlayEnvironment();
  const order = ["easy", "medium", "hard", "extreme"];
  let combinedCss = "";
  for (const difficulty of order) {
    const offer = makeOffer(env.shared, difficulty, 2, 4);
    let closed = 0;
    const controller = env.overlay.mount({
      overlay: { difficulty, cards: offer.cards },
      onSelect: async () => ({ ok: true }),
      onClosed() { closed += 1; }
    });
    assert.ok(controller, "mounts for " + difficulty);
    const root = byClass(env.doc.body, "pc-tarot-overlay")[0];
    assert.equal(root.getAttribute("data-difficulty"), difficulty);
    assert.equal(root.dataset.difficulty, difficulty);
    const buttons = byClass(root, "pc-tarot-card");
    assert.equal(buttons.length, 2);
    for (const button of buttons) {
      assert.equal(button.getAttribute("data-difficulty"), difficulty);
      assert.equal(byClass(button, "pc-tarot-card__corner").length, 4);
    }
    assert.equal(byClass(root, "pc-tarot-overlay__badge")[0].textContent, env.shared.DIFFICULTY_LABELS[difficulty]);
    const css = env.doc.head.children.find(child => child.tagName === "STYLE").textContent;
    combinedCss += css;
    assert.ok(css.includes(".pc-tarot-overlay[data-difficulty=\"" + difficulty + "\"] .pc-tarot-vignette{"));
    assert.ok(css.includes(".pc-tarot-card[data-difficulty=\"" + difficulty + "\"]{"));
    assert.ok(css.includes(".pc-tarot-card[data-difficulty=\"" + difficulty + "\"] .pc-tarot-card__crest{"));

    const svg = all(buttons[0], node => node.tagName === "SVG")[0];
    assert.ok(svg, "crest SVG rendered for " + difficulty);
    const paths = svg.children.filter(node => node.tagName === "PATH");
    const pathData = paths.map(node => node.getAttribute("d") || "");
    if (difficulty === "extreme") {
      assert.ok(paths.length >= 8, "extreme crest has elaborated ornament paths");
      assert.ok(pathData.some(d => d.includes("M 26 54 C 6 42")), "extreme crest has left horn");
      assert.ok(pathData.some(d => d.includes("M 134 54 C 154 42")), "extreme crest has right horn");
      assert.ok(byClass(svg, "tc-crest-core").length >= 1);
      assert.match(css, /\.pc-tarot-card\[data-difficulty="extreme"\]\{[^}]*border:2px solid rgba\(255,79,150,\.88\)/);
      assert.ok(css.includes(".pc-tarot-card[data-difficulty=\"extreme\"] .pc-tarot-card__corner{width:26px;height:26px;opacity:1"));
    } else {
      assert.equal(pathData.some(d => d.includes("C 6 42") || d.includes("C 154 42")), false,
        difficulty + " crest must not have extreme horns");
    }
    if (difficulty === "easy") {
      assert.ok(css.includes(".pc-tarot-card[data-difficulty=\"easy\"] .pc-tarot-card__corner{display:none}"));
    }
    controller.close();
    assert.equal(closed, 1);
    assert.equal(env.doc.body.children.length, 0);
    assert.equal(env.doc.head.children.length, 0);
  }
  assert.match(combinedCss, /\[data-difficulty="easy"\] \.pc-tarot-vignette\{[^}]*rgba\(4,1,10,\.58\)/);
  assert.match(combinedCss, /\[data-difficulty="medium"\] \.pc-tarot-vignette\{[^}]*rgba\(4,1,10,\.74\)/);
  assert.match(combinedCss, /\[data-difficulty="hard"\] \.pc-tarot-vignette\{[^}]*rgba\(3,0,8,\.88\)/);
  assert.match(combinedCss, /\[data-difficulty="extreme"\] \.pc-tarot-vignette\{[^}]*rgba\(2,0,5,\.95\)/);
  assert.match(combinedCss, /\[data-difficulty="extreme"\] \.pc-tarot-card__crest\{[^}]*drop-shadow\(0 0 11px rgba\(255,79,150,\.85\)\)/);
});

test("overlay enforces single selection, blocks duplicate clicks, reports partial issues and cleans up after transition", async () => {
  const env = createOverlayEnvironment();
  const offer = makeOffer(env.shared, "medium", 2, 7);
  let resolveChoice = null;
  const choices = [];
  let closed = 0;
  const controller = env.overlay.mount({
    overlay: { difficulty: "medium", cards: offer.cards },
    onSelect(cardId) {
      choices.push(cardId);
      return new Promise(resolve => { resolveChoice = resolve; });
    },
    onClosed() { closed += 1; }
  });
  const root = byClass(env.doc.body, "pc-tarot-overlay")[0];
  const buttons = byClass(root, "pc-tarot-card");
  const first = buttons[0];
  const second = buttons[1];
  first.click();
  assert.equal(root.getAttribute("data-state"), "selecting");
  assert.equal(first.getAttribute("data-state"), "applying");
  assert.equal(first.classList.contains("is-selected"), true);
  assert.equal(second.getAttribute("data-state"), "idle");
  assert.equal(second.classList.contains("is-dismissed"), true);
  assert.equal(second.getAttribute("aria-hidden"), "true");
  assert.equal(first.disabled, true);
  assert.equal(second.disabled, true);
  assert.equal(controller.getSelectedCardId(), offer.cards[0].id);
  const firstStatus = byClass(first, "pc-tarot-card__status")[0];
  assert.equal(firstStatus.getAttribute("data-visible"), "true");
  assert.equal(byClass(first, "pc-tarot-card__status-text")[0].textContent, "Applying…");

  await flush();
  assert.deepEqual(choices, [offer.cards[0].id]);
  first.dispatch("click");
  second.dispatch("click");
  await flush();
  assert.deepEqual(choices, [offer.cards[0].id], "duplicate selection clicks are rejected");

  resolveChoice({ ok: true, failures: ["Blindness — store unavailable", "Words — x"] });
  await flush();
  assert.equal(root.getAttribute("data-state"), "applied");
  assert.equal(first.getAttribute("data-state"), "applied");
  assert.equal(firstStatus.getAttribute("data-tone"), "success");
  assert.equal(byClass(first, "pc-tarot-card__status-text")[0].textContent, "Applied with 2 issues");
  assert.deepEqual(byClass(first, "pc-tarot-card__issue").map(node => node.textContent), [
    "Not applied: Blindness — store unavailable",
    "Not applied: Words — x"
  ]);
  first.dispatch("click");
  second.dispatch("click");
  assert.deepEqual(choices, [offer.cards[0].id], "finished overlay ignores further clicks");
  assert.equal(env.scheduler.count(), 1);
  env.scheduler.advance(1399);
  assert.equal(controller.isOpen(), true);
  env.scheduler.advance(1);
  assert.equal(controller.isOpen(), false);
  assert.equal(closed, 1);
  assert.equal(root.parentNode, null);
  assert.equal(env.doc.head.children.length, 0);
  assert.equal(env.doc.body.children.length, 0);
  assert.equal(env.scheduler.count(), 0);
  for (const button of buttons) assert.equal((button.listeners.click || []).length, 0);
});

test("overlay handles failed and expired selections, showExpired and explicit close cleanup", async () => {
  const env = createOverlayEnvironment();
  const offer = makeOffer(env.shared, "hard", 2, 9);
  let closed = 0;
  const failed = env.overlay.mount({
    overlay: { difficulty: "hard", cards: offer.cards },
    onSelect: async () => { throw new Error("Store unavailable"); },
    onClosed() { closed += 1; }
  });
  const rootOne = byClass(env.doc.body, "pc-tarot-overlay")[0];
  const buttonsOne = byClass(rootOne, "pc-tarot-card");
  buttonsOne[0].click();
  await flush();
  assert.equal(rootOne.getAttribute("data-state"), "failed");
  assert.equal(buttonsOne[0].getAttribute("data-state"), "failed");
  const failedStatus = byClass(buttonsOne[0], "pc-tarot-card__status")[0];
  assert.equal(failedStatus.getAttribute("data-visible"), "true");
  assert.equal(failedStatus.getAttribute("data-tone"), "failed");
  assert.equal(byClass(buttonsOne[0], "pc-tarot-card__status-text")[0].textContent, "Could not apply: Store unavailable");
  assert.equal(buttonsOne[0].disabled, true);
  assert.equal(buttonsOne[1].disabled, true);
  assert.equal(byClass(rootOne, "pc-tarot-card").length, 2, "cards stay in the DOM until the failure notice closes");
  assert.equal(rootOne.parentNode, env.doc.body);
  // UI gap observed: on failure the other cards are dismissed and disabled,
  // so the Puppet cannot retry a different card; the overlay auto-closes.
  assert.equal(buttonsOne[1].classList.contains("is-dismissed"), true);
  assert.equal(env.scheduler.count(), 1);
  env.scheduler.advance(2600);
  assert.equal(closed, 1);
  assert.equal(failed.isOpen(), false);
  assert.equal(env.doc.body.children.length, 0);
  assert.equal(env.doc.head.children.length, 0);

  let closedExpired = 0;
  const expired = env.overlay.mount({
    overlay: { difficulty: "hard", cards: offer.cards },
    onSelect: async () => ({ ok: false, expired: true }),
    onClosed() { closedExpired += 1; }
  });
  const rootTwo = byClass(env.doc.body, "pc-tarot-overlay")[0];
  const buttonsTwo = byClass(rootTwo, "pc-tarot-card");
  buttonsTwo[1].click();
  await flush();
  assert.equal(rootTwo.getAttribute("data-state"), "expired");
  assert.equal(buttonsTwo[1].getAttribute("data-state"), "expired");
  assert.equal(byClass(buttonsTwo[1], "pc-tarot-card__status-text")[0].textContent, "This offer has expired.");
  assert.equal(env.scheduler.count(), 1);
  env.scheduler.advance(1200);
  assert.equal(closedExpired, 1);
  assert.equal(expired.isOpen(), false);
  assert.equal(env.doc.body.children.length, 0);
  assert.equal(env.doc.head.children.length, 0);

  let closedShown = 0;
  const shown = env.overlay.mount({
    overlay: { difficulty: "easy", cards: makeOffer(env.shared, "easy", 2, 5).cards },
    onSelect: async () => ({ ok: true }),
    onClosed() { closedShown += 1; }
  });
  const rootThree = byClass(env.doc.body, "pc-tarot-overlay")[0];
  const buttonsThree = byClass(rootThree, "pc-tarot-card");
  shown.showExpired("Offer timed out");
  shown.showExpired("Offer timed out");
  assert.equal(rootThree.getAttribute("data-state"), "expired");
  assert.ok(buttonsThree.every(button => button.disabled));
  assert.ok(buttonsThree.every(button => button.classList.contains("is-dismissed")));
  const note = byClass(rootThree, "pc-tarot-overlay__note")[0];
  assert.equal(note.getAttribute("data-visible"), "true");
  assert.equal(note.textContent, "Offer timed out");
  env.scheduler.advance(1200);
  assert.equal(closedShown, 1);
  assert.equal(shown.isOpen(), false);
  assert.equal(env.scheduler.count(), 0);

  let closedExplicit = 0;
  const explicit = env.overlay.mount({
    overlay: { difficulty: "extreme", cards: makeOffer(env.shared, "extreme", 3, 6).cards },
    onSelect: async () => ({ ok: true }),
    onClosed() { closedExplicit += 1; }
  });
  const rootFour = byClass(env.doc.body, "pc-tarot-overlay")[0];
  const buttonsFour = byClass(rootFour, "pc-tarot-card");
  assert.equal(buttonsFour.length, 3);
  assert.ok(buttonsFour.every(button => (button.listeners.click || []).length === 1));
  explicit.close();
  explicit.close();
  assert.equal(closedExplicit, 1);
  assert.equal(explicit.isOpen(), false);
  assert.equal(env.doc.head.children.length, 0);
  assert.equal(env.doc.body.children.length, 0);
  assert.equal(env.scheduler.count(), 0);
  assert.ok(buttonsFour.every(button => (button.listeners.click || []).length === 0));
});

test("overlay exposed modal dialog semantics and shows zero-applied failure details", async () => {
  const env = createOverlayEnvironment();
  const offer = makeOffer(env.shared, "medium", 2, 13);
  let closed = 0;
  const controller = env.overlay.mount({
    overlay: { difficulty: "medium", cards: offer.cards },
    onSelect: async () => ({
      ok: false,
      error: "No settings could be applied.",
      failures: ["Sedate — executor unavailable", "Words — store unavailable"]
    }),
    onClosed() { closed += 1; }
  });
  const root = byClass(env.doc.body, "pc-tarot-overlay")[0];
  assert.equal(root.getAttribute("role"), "dialog");
  assert.equal(root.getAttribute("aria-modal"), "true");
  assert.equal(root.getAttribute("aria-label"), "Tarot Cards — choose one of 2 cards");
  const css = env.doc.head.children.map(node => node.textContent || "").join("\n");
  assert.match(css, /\.pc-tarot-overlay\{[^}]*pointer-events:auto/);
  const first = byClass(root, "pc-tarot-card")[0];
  first.click();
  await flush();
  assert.equal(root.getAttribute("data-state"), "failed");
  assert.equal(byClass(first, "pc-tarot-card__status-text")[0].textContent,
    "Could not apply: No settings could be applied.");
  assert.deepEqual(byClass(first, "pc-tarot-card__issue").map(node => node.textContent), [
    "Not applied: Sedate — executor unavailable",
    "Not applied: Words — store unavailable"
  ]);
  env.scheduler.advance(2600);
  assert.equal(closed, 1);
  assert.equal(controller.isOpen(), false);
  assert.equal(env.doc.body.children.length, 0);
  assert.equal(env.doc.head.children.length, 0);
});

test("newer presence session overrides a stale terminal record in the workspace", () => {
  const shared = createOverlayEnvironment().shared;
  const staleSummary = terminalSummary(shared, { now: 1000 }, "ended", {
    sessionId: "tc-old-00000001", selectedTitle: "The Tower"
  });
  const env = createWorkspaceEnvironment({
    mount: false,
    startAt: 1000,
    records: {
      "tarot-cards": {
        controlId: "tarot-cards", enabled: false, revision: 4, status: "disabled", payload: staleSummary
      }
    },
    peer: {
      id: "2", label: "Puppet", bonded: true,
      metadata: {
        tarotCards: {
          phase: "active", sessionId: "tc-new-00000002", revision: 5,
          selectedCardId: "card-1", selectedTitle: "The Sun",
          difficulty: "hard", cardCount: 2, startedAt: 1000,
          deadlineAt: 1000 + 600000, durationMs: 600000
        }
      }
    }
  });
  env.mount();
  assert.equal(statusTextOf(env), "Card selected — synchronising the active card…");
  const session = byClass(env.workspaceEl, "pc-tarot-session")[0];
  assert.equal(byClass(session, "pc-feature-title")[0].textContent === "Tarot Card Ended", false,
    "stale terminal record must not hide the newer presence session");
  env.cleanup();
});
