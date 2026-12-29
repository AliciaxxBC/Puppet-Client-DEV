"use strict";

// Focused UX coverage for the Tarot Cards Puppeteer workspace: progressive
// disclosure, session-first priority, accessibility metadata, responsive CSS,
// focus preservation and cleanup. Runs the real module source with fake DOM.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

class FakeElement {
  constructor(tag, ownerDocument) {
    this.tagName = String(tag || "").toUpperCase();
    this.nodeName = this.tagName;
    this.ownerDocument = ownerDocument || null;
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
    const el = this;
    this.classList = {
      add(...names) {
        const parts = String(el.className || "").split(/\s+/).filter(Boolean);
        for (const name of names) if (name && !parts.includes(name)) parts.push(name);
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
    if (this.children.length) return this.children.map(child => child.textContent).join("") + this._text;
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
  insertBefore(node, reference) {
    if (!node) return node;
    if (node.parentNode && typeof node.parentNode.removeChild === "function") {
      node.parentNode.removeChild(node);
    }
    const index = reference ? this.children.indexOf(reference) : -1;
    node.parentNode = this;
    if (index < 0) this.children.push(node);
    else this.children.splice(index, 0, node);
    return node;
  }
  append(...nodes) {
    for (const node of nodes) if (node && typeof node === "object") this.appendChild(node);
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

function byId(env, id) {
  return all(env.workspaceEl, node => node.id === id)[0] || null;
}

function createDocument() {
  const doc = { activeElement: null };
  doc.documentElement = new FakeElement("html", doc);
  doc.head = new FakeElement("head", doc);
  doc.body = new FakeElement("body", doc);
  doc.createElement = tag => new FakeElement(tag, doc);
  doc.createElementNS = (namespaceURI, tag) => new FakeElement(tag, doc);
  doc.getElementById = id => {
    let found = null;
    walk(doc.body, node => { if (!found && node.id === id) found = node; });
    if (!found) walk(doc.head, node => { if (!found && node.id === id) found = node; });
    return found;
  };
  return doc;
}

function createScheduler(startAt = 1700000000000) {
  let now = startAt;
  let sequence = 1;
  const timers = new Map();
  return {
    get now() { return now; },
    setTimeout(fn, ms) {
      const id = sequence++;
      timers.set(id, { fn, at: now + Math.max(0, Number(ms) || 0), interval: null });
      return id;
    },
    setInterval(fn, ms) {
      const id = sequence++;
      const interval = Math.max(1, Number(ms) || 1);
      timers.set(id, { fn, at: now + interval, interval });
      return id;
    },
    clear(id) { timers.delete(id); },
    advance(ms) {
      const target = now + Math.max(0, Number(ms) || 0);
      for (;;) {
        let chosen = null;
        for (const entry of timers) {
          if (entry[1].at <= target && (!chosen || entry[1].at < chosen[1].at)) chosen = entry;
        }
        if (!chosen) break;
        const [id, timer] = chosen;
        now = timer.at;
        if (timer.interval) timer.at = now + timer.interval;
        else timers.delete(id);
        timer.fn();
      }
      now = target;
    },
    pendingIntervals() { return [...timers.entries()].filter(([, timer]) => timer.interval !== null); },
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
  throw new Error("Could not generate fixture offer");
}

function activeFixture(shared, scheduler, offer, card, options = {}) {
  const startedAt = scheduler.now;
  const deadlineAt = startedAt + card.durationMs;
  const appliedControls = options.onlyControlId
    ? card.controls.filter(entry => entry.controlId === options.onlyControlId)
    : card.controls;
  const applied = appliedControls.map((entry, index) => ({
    controlId: entry.controlId,
    payload: clone(entry.payload),
    revision: 1,
    operationId: "tarot-ux-op-" + (index + 1)
  }));
  const baselines = {};
  for (const entry of card.controls) {
    baselines[entry.controlId] = { existed: false, enabled: false, payload: null };
  }
  const payload = {
    phase: "active",
    sessionId: "tc-ux-active-1234",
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
    failures: [],
    createdAt: startedAt - 1000,
    offerExpiresAt: startedAt - 1000 + shared.OFFER_TTL_MS
  };
  const validation = shared.validateActivePayload(payload);
  assert.equal(validation.ok, true, "active fixture must validate: " + JSON.stringify(validation.errors));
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

function awaitingFixture(shared, scheduler, offer, sessionId = "tc-ux-await-1234") {
  return {
    phase: "awaiting-selection",
    sessionId,
    difficulty: offer.difficulty,
    cardCount: offer.cardCount,
    minMinutes: offer.minMinutes,
    maxMinutes: offer.maxMinutes,
    cards: offer.cards,
    createdAt: scheduler.now,
    offerExpiresAt: scheduler.now + shared.OFFER_TTL_MS
  };
}

function terminalFixture(scheduler) {
  return {
    phase: "ended",
    outcome: "ended",
    sessionId: "tc-ux-terminal-1234",
    selectedCardId: "card-1",
    selectedTitle: "The Star",
    difficulty: "medium",
    cardCount: 2,
    minMinutes: 5,
    maxMinutes: 120,
    durationMs: 600000,
    startedAt: scheduler.now - 600000,
    deadlineAt: scheduler.now,
    endedAt: scheduler.now,
    restored: ["blindness"],
    skipped: [],
    restoreFailures: [],
    failures: []
  };
}

function createWorkspaceEnvironment() {
  const doc = createDocument();
  const scheduler = createScheduler();
  const state = {
    peer: { id: "2", label: "Puppet", bonded: true, metadata: {} },
    records: new Map(),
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
    clearTimeout: scheduler.clear,
    setInterval: scheduler.setInterval,
    clearInterval: scheduler.clear
  };
  window.window = window;
  let registration = null;
  window.PuppetClientControlPanel = {
    registerControl(definition) { registration = definition; return () => {}; }
  };
  window.PuppetClientControls = {
    sync(peerId) { state.syncCalls.push(String(peerId)); return true; }
  };
  const sandbox = {
    window, console: silentConsole, document: doc, Date: DateStub,
    setTimeout: scheduler.setTimeout, clearTimeout: scheduler.clear,
    setInterval: scheduler.setInterval, clearInterval: scheduler.clear
  };
  const context = vm.createContext(sandbox);
  const load = relative => vm.runInContext(read(relative), context, { filename: relative });
  load("Features/Tarot-Cards-Shared.js");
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
      state.sent.push({ command, payload: clone(payload), peerId: String(peerId), requestId });
      return requestId;
    }
  };
  const workspaceEl = doc.createElement("div");
  let cleanup = () => {};
  const env = {
    doc, scheduler, state, window, registration, contextApi, workspaceEl,
    shared: window.PuppetClientTarotCardsShared,
    mount() {
      cleanup = registration.mount(contextApi, workspaceEl);
      return cleanup;
    },
    cleanup() { cleanup(); },
    emitResponse(message) {
      for (const listener of [...state.responseListeners]) listener(message);
    },
    emitSelection(peer) {
      state.peer = peer;
      for (const listener of [...state.selectionListeners]) listener(peer);
    }
  };
  env.mount();
  return env;
}

function previewValues(env) {
  const values = {};
  for (const cell of byClass(env.workspaceEl, "tarot-preview-cell")) {
    values[cell.children[0].textContent] = cell.children[1].textContent;
  }
  return values;
}

function statusTextOf(env) {
  return byClass(env.workspaceEl, "tarot-status")[0].textContent;
}

function shellOf(env) {
  return byClass(env.workspaceEl, "pc-tarot")[0];
}

function configCardOf(env) {
  return byClass(env.workspaceEl, "tarot-config-details")[0].parentNode;
}

function sessionCardOf(env) {
  return byClass(env.workspaceEl, "pc-tarot-session")[0];
}

test("idle workspace shows the draw first with an accessible summary, groups and action order", () => {
  const env = createWorkspaceEnvironment();
  const configCard = configCardOf(env);
  const sessionCard = sessionCardOf(env);
  const details = byClass(env.workspaceEl, "tarot-config-details")[0];
  const toggle = byClass(env.workspaceEl, "tarot-config-toggle")[0];
  const shell = shellOf(env);

  assert.equal(details.hidden, false, "draw settings start expanded");
  assert.equal(configCard.getAttribute("data-config-state"), "expanded");
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.equal(toggle.getAttribute("aria-controls"), details.id);
  assert.equal(toggle.textContent, "Hide draw settings");
  assert.equal(shell.children.indexOf(configCard) < shell.children.indexOf(sessionCard), true,
    "idle draw configuration comes before the hidden session card");
  assert.equal(sessionCard.hidden, true);

  const summary = byClass(env.workspaceEl, "tarot-config-summary")[0];
  assert.equal(summary.textContent,
    "3 cards · Medium · " + env.shared.formatRange(5, 120));

  const preview = previewValues(env);
  assert.equal(preview.Participant, "Puppet · ID 2");
  assert.equal(preview.Cards, "Three Cards (3)");
  assert.equal(preview.Difficulty, "Medium");
  assert.equal(preview["Duration Range"], env.shared.formatRange(5, 120));

  const fieldOrder = details.children.map(child => child.className);
  assert.deepEqual(fieldOrder, [
    "tarot-field", "tarot-field", "tarot-field", "tarot-preview", "tarot-actions"
  ], "fields lead into the preview and primary action");
  const actions = byClass(details, "tarot-actions")[0];
  assert.equal(byClass(actions, "pc-tarot-send")[0].textContent, "SEND TAROT CARDS");
  assert.equal(actions.parentNode, details);
  assert.equal(byClass(env.workspaceEl, "tarot-status")[0].parentNode, configCard,
    "status stays visible outside the collapsible settings");

  const groups = details.children.filter(child => child.getAttribute("role") === "group");
  assert.equal(groups.length, 3);
  for (const [group, labelId, labelText] of [
    [groups[0], "pc-tarot-count-label", "Card Count"],
    [groups[1], "pc-tarot-difficulty-label", "Difficulty"],
    [groups[2], "pc-tarot-duration-label", "Duration Range"]
  ]) {
    assert.equal(group.getAttribute("aria-labelledby"), labelId);
    assert.equal(  byId(env, labelId).textContent, labelText);
  }

  const minInput =   byId(env, "pc-tarot-min-minutes");
  const maxInput =   byId(env, "pc-tarot-max-minutes");
  for (const input of [minInput, maxInput]) {
    assert.equal(input.getAttribute("aria-describedby"), "pc-tarot-duration-hint pc-tarot-duration-error");
    assert.equal(input.getAttribute("aria-invalid"), "false");
  }
  assert.ok(  byId(env, "pc-tarot-duration-hint"));
  assert.ok(  byId(env, "pc-tarot-duration-error"));
  assert.equal(byClass(env.workspaceEl, "tarot-status")[0].getAttribute("role"), "status");
  assert.equal(byClass(env.workspaceEl, "tarot-status")[0].getAttribute("aria-live"), "polite");
  assert.match(byClass(env.workspaceEl, "pc-feature-desc")[0].textContent, /Puppet picks one card/);

  const css = env.workspaceEl.children[0].textContent;
  for (const pattern of [
    /\.tarot-config-bar\{/,
    /\.tarot-config-details\{/,
    /\.tarot-config-details\[hidden\]\{display:none\}/,
    /@media\(max-width:460px\)\{[^}]*flex:1 1 100%/,
    /@media\(max-width:420px\)/,
    /@media\(max-width:350px\)\{[^}]*\.tarot-duration-row\{grid-template-columns:minmax\(0,1fr\)/,
    /@media\(prefers-reduced-motion:reduce\)/
  ]) assert.match(css, pattern);
  env.cleanup();
});

test("duration validation updates summary, error and aria-invalid without rebuilding inputs", () => {
  const env = createWorkspaceEnvironment();
  const details = byClass(env.workspaceEl, "tarot-config-details")[0];
  const minInput =   byId(env, "pc-tarot-min-minutes");
  const maxInput =   byId(env, "pc-tarot-max-minutes");
  const send = byClass(env.workspaceEl, "pc-tarot-send")[0];
  const error = byClass(env.workspaceEl, "tarot-error")[0];
  const summary = byClass(env.workspaceEl, "tarot-config-summary")[0];

  minInput.focus();
  assert.equal(env.doc.activeElement, minInput);
  minInput.value = "90";
  maxInput.value = "30";
  maxInput.focus();
  maxInput.dispatch("input");

  assert.equal(error.hidden, false);
  assert.match(error.textContent, /Minimum duration cannot be longer than maximum duration/);
  assert.equal(minInput.getAttribute("aria-invalid"), "true");
  assert.equal(maxInput.getAttribute("aria-invalid"), "true");
  assert.match(summary.textContent, /^3 cards · Medium · Invalid duration$/);
  assert.equal(previewValues(env)["Duration Range"], "—");
  assert.equal(send.disabled, true);
  assert.equal(env.doc.activeElement, maxInput, "typing validation keeps input focus");
  assert.equal(byClass(env.workspaceEl, "tarot-config-details")[0], details);
  assert.equal(  byId(env, "pc-tarot-min-minutes"), minInput, "inputs are not rebuilt");
  assert.equal(details.hidden, false, "idle validation does not collapse settings");

  minInput.value = "30";
  maxInput.value = "90";
  maxInput.dispatch("input");
  assert.equal(error.hidden, true);
  assert.equal(minInput.getAttribute("aria-invalid"), "false");
  assert.equal(maxInput.getAttribute("aria-invalid"), "false");
  assert.equal(summary.textContent, "3 cards · Medium · " + env.shared.formatRange(30, 90));
  assert.equal(previewValues(env)["Duration Range"], env.shared.formatRange(30, 90));
  assert.equal(send.disabled, false);
  assert.deepEqual(clone(env.state.settings.get("2:config")), {
    cardCount: 3, difficulty: "medium", minMinutes: 30, maxMinutes: 90
  });
  env.cleanup();
});

test("live sessions move first and collapse settings, while manual disclosure keeps inputs and focus", () => {
  const env = createWorkspaceEnvironment();
  const details = byClass(env.workspaceEl, "tarot-config-details")[0];
  const toggle = byClass(env.workspaceEl, "tarot-config-toggle")[0];
  const minInput =   byId(env, "pc-tarot-min-minutes");
  const maxInput =   byId(env, "pc-tarot-max-minutes");
  const send = byClass(env.workspaceEl, "pc-tarot-send")[0];
  const summary = byClass(env.workspaceEl, "tarot-config-summary")[0];
  const offer = makeOffer(env.shared, "hard", 2, 3, 10, 60);
  const awaiting = awaitingFixture(env.shared, env.scheduler, offer);

  minInput.focus();
  assert.equal(env.doc.activeElement, minInput);
  env.state.records.set("tarot-cards", {
    controlId: "tarot-cards", enabled: true, revision: 1, status: "confirmed", payload: awaiting
  });
  env.emitResponse({ from: "2", command: "words.set", status: "ok" });

  const shell = shellOf(env);
  const configCard = configCardOf(env);
  const sessionCard = sessionCardOf(env);
  assert.equal(sessionCard.hidden, false);
  assert.equal(shell.children.indexOf(sessionCard) < shell.children.indexOf(configCard), true,
    "awaiting session is placed before the draw form");
  assert.equal(details.hidden, true, "live session collapses the draw form");
  assert.equal(configCard.getAttribute("data-config-state"), "collapsed");
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(toggle.textContent, "Edit draw settings");
  assert.equal(env.doc.activeElement, toggle, "focus moves to a visible control when settings auto-collapse");
  assert.equal(summary.textContent, "3 cards · Medium · " + env.shared.formatRange(5, 120));
  assert.equal(statusTextOf(env), "Tarot Cards sent — waiting for the Puppet to choose a card.");

  toggle.focus();
  toggle.click();
  assert.equal(details.hidden, false);
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.equal(toggle.textContent, "Hide draw settings");
  assert.equal(  byId(env, "pc-tarot-min-minutes"), minInput);
  assert.equal(env.doc.activeElement, toggle);

  minInput.focus();
  minInput.value = "15";
  maxInput.value = "45";
  maxInput.focus();
  maxInput.dispatch("input");
  assert.equal(details.hidden, false, "a manual expand survives an ordinary refresh");
  assert.equal(env.doc.activeElement, maxInput);
  assert.equal(  byId(env, "pc-tarot-min-minutes"), minInput);
  assert.equal(summary.textContent, "3 cards · Medium · " + env.shared.formatRange(15, 45));
  assert.equal(send.disabled, true, "SEND stays disabled while a session is live");
  assert.match(statusTextOf(env), /waiting for the Puppet/);

  env.state.records.delete("tarot-cards");
  env.emitResponse({ from: "2", command: "words.set", status: "ok" });
  assert.equal(sessionCard.hidden, true);
  assert.equal(details.hidden, false, "idle state expands draw settings again");
  assert.equal(shell.children.indexOf(configCard) < shell.children.indexOf(sessionCard), true);
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  env.cleanup();
});

test("terminal outcome leads with settings open and a new send collapses them while keeping inputs", () => {
  const env = createWorkspaceEnvironment();
  env.state.records.set("tarot-cards", {
    controlId: "tarot-cards", enabled: false, revision: 2, status: "disabled",
    payload: terminalFixture(env.scheduler)
  });
  env.emitResponse({ from: "2", command: "words.set", status: "ok" });

  const shell = shellOf(env);
  const configCard = configCardOf(env);
  const sessionCard = sessionCardOf(env);
  const details = byClass(env.workspaceEl, "tarot-config-details")[0];
  const toggle = byClass(env.workspaceEl, "tarot-config-toggle")[0];
  const send = byClass(env.workspaceEl, "pc-tarot-send")[0];
  const minInput =   byId(env, "pc-tarot-min-minutes");

  assert.equal(sessionCard.hidden, false);
  assert.equal(byClass(sessionCard, "pc-feature-title")[0].textContent, "Tarot Card Ended");
  assert.equal(byClass(sessionCard, "pc-pill")[0].textContent, "Ended");
  assert.equal(shell.children.indexOf(sessionCard) < shell.children.indexOf(configCard), true);
  assert.equal(details.hidden, false, "settings stay expanded after an outcome for the next draw");
  assert.equal(toggle.getAttribute("aria-expanded"), "true");

  send.focus();
  send.click();
  assert.equal(env.state.sent.length, 1);
  assert.equal(env.state.sent[0].command, "tarot-cards.set");
  assert.equal(env.state.sent[0].payload.phase, "offer");
  assert.equal(env.state.sent[0].payload.cardCount, 3);
  assert.equal(env.state.sent[0].payload.difficulty, "medium");
  assert.equal(env.shared.validateOfferPayload(env.state.sent[0].payload).ok, true);
  assert.equal(statusTextOf(env), "Sending Tarot Cards…");
  assert.equal(details.hidden, false, "the prior outcome stays visible until the new offer is accepted");
  assert.equal(byId(env, "pc-tarot-min-minutes"), minInput);

  const sent = env.state.sent[0];
  const awaiting = awaitingFixture(env.shared, env.scheduler, {
    difficulty: sent.payload.difficulty,
    cardCount: sent.payload.cardCount,
    minMinutes: sent.payload.minMinutes,
    maxMinutes: sent.payload.maxMinutes,
    cards: sent.payload.cards
  }, sent.payload.sessionId);
  env.state.records.set("tarot-cards", {
    controlId: "tarot-cards", enabled: true, revision: 3, status: "confirmed", payload: awaiting
  });
  env.emitResponse({
    from: "2", command: "tarot-cards.set", requestId: sent.requestId,
    status: "ok", result: { ok: true, phase: "awaiting-selection" }
  });
  assert.equal(details.hidden, true, "accepted offer enters the live state and collapses settings");
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(env.doc.activeElement, toggle, "focus leaves the hidden send button");
  assert.equal(byId(env, "pc-tarot-min-minutes"), minInput);
  assert.equal(shell.children.indexOf(sessionCard) < shell.children.indexOf(configCard), true);
  assert.equal(statusTextOf(env), "Tarot Cards sent — waiting for the Puppet to choose.");
  env.cleanup();
});

test("active refresh preserves END focus and a single countdown interval while adjustments update", () => {
  const env = createWorkspaceEnvironment();
  const offer = makeOffer(env.shared, "medium", 2, 1);
  const card = offer.cards.find(entry => entry.controls.some(control => control.controlId === "blindness"));
  assert.ok(card, "fixture card with Blindness exists");
  const fixture = activeFixture(env.shared, env.scheduler, offer, card, { onlyControlId: "blindness" });
  const appliedEntry = fixture.payload.applied[0];
  const liveRecord = {
    controlId: "blindness",
    enabled: true,
    revision: appliedEntry.revision,
    operationId: appliedEntry.operationId,
    payload: clone(appliedEntry.payload),
    relationshipId: "rel-1"
  };
  env.state.records.set("tarot-cards", fixture.record);
  env.state.records.set("blindness", liveRecord);
  env.emitResponse({ from: "2", command: "words.set", status: "ok" });

  const details = byClass(env.workspaceEl, "tarot-config-details")[0];
  assert.equal(details.hidden, true);
  assert.equal(sessionCardOf(env).hidden, false);
  assert.equal(env.scheduler.pendingIntervals().length, 1);
  let endButton = buttonByText(sessionCardOf(env), "END TAROT CARD");
  assert.ok(endButton);
  endButton.focus();
  assert.equal(env.doc.activeElement, endButton);
  const initialCountdown = byClass(sessionCardOf(env), "tarot-countdown")[0].textContent;

  env.state.records.set("blindness", {
    ...liveRecord,
    revision: appliedEntry.revision + 1,
    payload: { ...clone(appliedEntry.payload), blurStrength: 77 }
  });
  env.emitResponse({ from: "2", command: "blindness.set", status: "ok" });

  let rebuiltEnd = buttonByText(sessionCardOf(env), "END TAROT CARD");
  assert.ok(rebuiltEnd);
  assert.notEqual(rebuiltEnd, endButton, "active view refreshes its live adjusted row");
  assert.equal(env.doc.activeElement, rebuiltEnd, "keyboard focus returns to END after refresh");
  assert.equal(rebuiltEnd.getAttribute("data-tarot-focus"), "end");
  assert.equal(details.hidden, true, "ordinary refresh keeps live settings collapsed");
  assert.equal(env.scheduler.pendingIntervals().length, 1, "adjustment does not duplicate the countdown interval");
  const countdown = byClass(sessionCardOf(env), "tarot-countdown")[0].textContent;
  assert.equal(countdown, initialCountdown);
  const tag = byClass(sessionCardOf(env), "tarot-tag")[0];
  assert.equal(tag.textContent, "Adjusted");

  rebuiltEnd.click();
  assert.equal(env.state.sent.length, 1);
  assert.deepEqual(env.state.sent[0].payload, {
    phase: "end", sessionId: fixture.payload.sessionId
  });
  assert.equal(env.doc.activeElement.id, "pc-tarot-session-title",
    "when END becomes disabled, focus moves to the visible session heading");
  rebuiltEnd = buttonByText(sessionCardOf(env), "END TAROT CARD");
  assert.equal(rebuiltEnd.disabled, true);
  assert.equal(statusTextOf(env), "Ending Tarot Card…");

  env.cleanup();
  assert.equal(env.scheduler.count(), 0, "active countdown clears on cleanup");
  assert.equal(env.workspaceEl.children.length, 1, "scoped style removed on cleanup");
  assert.equal(env.state.selectionListeners.size, 0);
  assert.equal(env.state.responseListeners.size, 0);
  assert.equal(env.state.statusListeners.size, 0);
  assert.doesNotThrow(() => env.cleanup());
});

test("manual disclosure choice survives unrelated refreshes and leaves no extra listeners or timers", () => {
  const env = createWorkspaceEnvironment();
  const offer = makeOffer(env.shared, "easy", 2, 4, 5, 30);
  env.state.records.set("tarot-cards", {
    controlId: "tarot-cards", enabled: true, revision: 1, status: "confirmed",
    payload: awaitingFixture(env.shared, env.scheduler, offer)
  });
  env.emitResponse({ from: "2", command: "blindness.set", status: "ok" });
  const details = byClass(env.workspaceEl, "tarot-config-details")[0];
  const toggle = byClass(env.workspaceEl, "tarot-config-toggle")[0];
  const minInput =   byId(env, "pc-tarot-min-minutes");
  assert.equal(details.hidden, true);

  toggle.click();
  assert.equal(details.hidden, false);
  minInput.focus();
  env.emitResponse({ from: "2", command: "blindness.set", status: "ok" });
  assert.equal(details.hidden, false, "manual expand is preserved");
  assert.equal(env.doc.activeElement, minInput, "focus inside draw settings survives refresh");
  assert.equal(  byId(env, "pc-tarot-min-minutes"), minInput);
  assert.equal(env.scheduler.count(), 0, "awaiting view without countdown schedules no timers");

  env.cleanup();
  assert.equal(env.workspaceEl.children.length, 1);
  assert.equal(env.state.selectionListeners.size, 0);
  assert.equal(env.state.responseListeners.size, 0);
  assert.equal(env.state.statusListeners.size, 0);
  assert.equal(env.scheduler.count(), 0);
});
