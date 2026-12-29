"use strict";

// Focused lifecycle/integration coverage for Tarot Cards using the real
// shared model, overlay, Tarot executor, Puppet-Core, Control-State and
// Storage in an isolated VM harness. Existing controls are represented by
// registered set/clear executors through the real command registry so the
// authoritative apply/restore pathway, revisions, history and rollback rules
// are exercised without needing live Bondage Club APIs.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const plain = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

const SEDATE_DEFAULT = { blockSelfEscape: false, blockTyingOthers: false, blockCommunication: false };
const INTERFACE_DEFAULT = { blockLeaving: false, blockWardrobe: false, blockPlayerInteraction: false, blockSelf: false };
const BLINDNESS_DEFAULT = {
  blurEnabled: false, blackoutEnabled: false,
  blurCoverage: "room", blackoutCoverage: "room",
  blurStrength: 50, blackoutOpacity: 100
};
const SIMPLE_DEFAULT = { enabled: false };

class FakeElement {
  constructor(tag, ownerDocument) {
    this.tagName = String(tag || "").toUpperCase();
    this.ownerDocument = ownerDocument || null;
    this.children = [];
    this.parentNode = null;
    this.attributes = Object.create(null);
    this.dataset = {};
    this.className = "";
    this.textContent = "";
    this.style = {};
    this.listeners = Object.create(null);
    this.disabled = false;
    this.type = "";
    this.hidden = false;
    this._id = "";
    this.classList = {
      add: name => {
        const parts = String(this.className || "").split(/\s+/).filter(Boolean);
        if (!parts.includes(name)) parts.push(name);
        this.className = parts.join(" ");
      },
      remove: name => {
        this.className = String(this.className || "").split(/\s+/).filter(part => part && part !== name).join(" ");
      },
      contains: name => String(this.className || "").split(/\s+/).includes(name)
    };
  }
  get id() { return this._id; }
  set id(value) { this._id = String(value); this.attributes.id = String(value); }
  setAttribute(name, value) {
    this.attributes[String(name)] = String(value);
    if (name === "id") this._id = String(value);
    if (name === "class") this.className = String(value);
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, String(name))
      ? this.attributes[String(name)] : null;
  }
  appendChild(node) {
    if (!node) return node;
    if (node.parentNode && node.parentNode !== this && typeof node.parentNode.removeChild === "function") {
      node.parentNode.removeChild(node);
    }
    if (node.parentNode === this) return node;
    node.parentNode = this;
    this.children.push(node);
    return node;
  }
  append(...nodes) { for (const node of nodes) this.appendChild(node); }
  removeChild(node) {
    const index = this.children.indexOf(node);
    if (index >= 0) this.children.splice(index, 1);
    if (node) node.parentNode = null;
    return node;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  addEventListener(type, handler) {
    if (typeof handler !== "function") return;
    (this.listeners[type] ||= []).push(handler);
  }
  removeEventListener(type, handler) {
    if (!this.listeners[type]) return;
    this.listeners[type] = this.listeners[type].filter(item => item !== handler);
  }
  focus() {}
}

function walk(node, visit) {
  if (!node) return;
  visit(node);
  for (const child of node.children || []) walk(child, visit);
}
function findAll(roots, predicate) {
  const found = [];
  for (const rootNode of roots) {
    walk(rootNode, node => { if (predicate(node)) found.push(node); });
  }
  return found;
}
function hasClass(node, name) {
  return String(node.className || "").split(/\s+/).includes(name);
}
function nodeText(node) {
  let text = "";
  walk(node, item => { if (item.textContent) text += String(item.textContent) + "\n"; });
  return text;
}

function createDocument() {
  const listeners = Object.create(null);
  const doc = {
    head: null, body: null, documentElement: null,
    createElement(tag) { return new FakeElement(tag, doc); },
    createElementNS(_ns, tag) { return new FakeElement(tag, doc); },
    getElementById(id) {
      return findAll([doc.head, doc.body], node => node.id === id)[0] || null;
    },
    addEventListener(type, handler) {
      if (typeof handler === "function") (listeners[type] ||= []).push(handler);
    },
    removeEventListener(type, handler) {
      if (!listeners[type]) return;
      listeners[type] = listeners[type].filter(item => item !== handler);
    },
    dispatch(type) {
      for (const handler of [...(listeners[type] || [])]) handler({ type });
    },
    listenerCount(type) { return (listeners[type] || []).length; }
  };
  doc.head = new FakeElement("head", doc);
  doc.body = new FakeElement("body", doc);
  doc.documentElement = new FakeElement("html", doc);
  return doc;
}

function createClock(startAt) {
  let now = startAt;
  let nextId = 1;
  const timers = new Map();
  const clock = {
    timers,
    get now() { return now; },
    setTimeout(fn, delay) {
      const id = nextId++;
      const wait = Number.isFinite(Number(delay)) && Number(delay) > 0 ? Number(delay) : 0;
      timers.set(id, { fn, at: now + wait, every: null });
      return id;
    },
    setInterval(fn, delay) {
      const id = nextId++;
      const every = Math.max(1, Number(delay) || 1);
      timers.set(id, { fn, at: now + every, every });
      return id;
    },
    clear(id) { timers.delete(id); },
    jump(ms) { now += Math.max(0, Number(ms) || 0); },
    pending() { return [...timers.values()].map(timer => ({ at: timer.at, every: timer.every })); }
  };
  return clock;
}

function createEnv(options = {}) {
  const ownId = "1";
  const puppeteerId = "2";
  const clock = createClock(Number.isFinite(options.now) ? options.now : 1700000000000);
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...args) { if (args.length) super(...args); else super(clock.now); }
    static now() { return clock.now; }
  }
  const doc = createDocument();
  const player = { MemberNumber: Number(ownId), ExtensionSettings: {} };
  if (options.initial !== undefined) player.ExtensionSettings.PuppetClient = plain(options.initial);
  const logs = { warn: [], error: [] };
  const silentConsole = {
    info() {}, log() {},
    warn(...args) { logs.warn.push(args.map(String).join(" ")); },
    error(...args) { logs.error.push(args.map(String).join(" ")); }
  };
  const fakeSetTimeout = (fn, delay) => clock.setTimeout(fn, delay);
  const fakeSetInterval = (fn, delay) => clock.setInterval(fn, delay);
  const fakeClear = id => clock.clear(id);
  const window = {
    console: silentConsole,
    Player: player,
    document: doc,
    localStorage: { getItem: () => null },
    innerWidth: 1280,
    innerHeight: 720,
    PuppetClientAccountStore: null,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClear,
    setInterval: fakeSetInterval,
    clearInterval: fakeClear,
    ServerPlayerExtensionSettingsSync() {},
    addEventListener() {},
    removeEventListener() {}
  };
  window.window = window;
  const context = vm.createContext({
    window, console: silentConsole, document: doc,
    Date: FakeDate, Math, JSON, Object, Array, Number, String, Boolean, Set, Map, Promise, Error,
    setTimeout: fakeSetTimeout, clearTimeout: fakeClear,
    setInterval: fakeSetInterval, clearInterval: fakeClear
  });
  const load = relative => vm.runInContext(read(relative), context, { filename: relative });
  for (const file of ["Core/Control-State.js", "Core/Storage.js", "Core/Layers.js", "Core/Puppet-Core.js"]) load(file);

  const store = window.PuppetClientStorage.create(ownId);
  window.PuppetClientAccountStore = store;
  const Controls = window.PuppetClientControls;
  function setRelationship(memberNumber) {
    const rel = store.getRelationshipRecord();
    rel.parent = { memberNumber: String(memberNumber), bondId: "bond:tarot" };
    store.saveRelationshipRecord(rel);
  }
  const existingRel = store.getRelationshipRecord();
  if (!options.skipRelationship && !(existingRel && existingRel.parent && existingRel.parent.memberNumber)) {
    setRelationship(puppeteerId);
  }
  const relation = Controls.imposedRelationshipFor(store, puppeteerId, ownId);
  const relationshipId = relation.ok ? relation.relationshipId : "bond:tarot";

  let subscriber = null;
  const sent = [];
  const transport = {
    subscribe(fn) { subscriber = fn; return () => { if (subscriber === fn) subscriber = null; }; },
    send(packet) { sent.push(plain(packet)); return true; }
  };
  const puppet = window.PuppetClientPuppetCore.create({
    id: ownId,
    authorizePuppeteer: id => String(id) === puppeteerId &&
      (typeof options.isAuthorized === "function" ? options.isAuthorized() === true : true)
  });
  puppet.attachTransport(transport);

  const env = {
    window, doc, player, store, puppet, sent, logs, clock, relationshipId, Controls,
    calls: [], runtime: new Map(), failControlIds: new Set(), requestCounter: 0,
    sessionCounter: 0,
    set failControls(ids) { env.failControlIds = new Set(ids || []); },
    setRelationship,
    inject(fields) {
      assert.ok(subscriber, "transport must be attached");
      subscriber({
        protocol: "PUPPET/1", version: 1, kind: "command",
        to: ownId, sentAt: clock.now, ...fields
      });
    },
    flush(rounds = 8) {
      let chain = Promise.resolve();
      for (let i = 0; i < rounds; i += 1) chain = chain.then(() => undefined);
      return chain;
    },
    async waitFor(predicate, label = "condition", rounds = 500) {
      for (let i = 0; i < rounds; i += 1) {
        if (predicate()) return true;
        await Promise.resolve();
      }
      if (predicate()) return true;
      throw new Error("Timed out waiting for " + label);
    },
    async send(fields) {
      const requestId = fields.requestId || ("req-" + (++env.requestCounter));
      env.inject({ ...fields, requestId });
      await env.waitFor(() => sent.some(packet => packet.kind === "response" && packet.requestId === requestId),
        "response " + requestId + " (" + (fields.command || "") + ")");
      return sent.filter(packet => packet.kind === "response" && packet.requestId === requestId).pop();
    },
    async advance(ms) {
      const target = clock.now + Math.max(0, Number(ms) || 0);
      let guard = 0;
      while (guard++ < 20000) {
        let nextId = null;
        let nextTimer = null;
        for (const [id, timer] of clock.timers) {
          if (timer.at > target) continue;
          if (!nextTimer || timer.at < nextTimer.at || (timer.at === nextTimer.at && id < nextId)) {
            nextId = id; nextTimer = timer;
          }
        }
        if (!nextTimer) break;
        clock.jump(nextTimer.at - clock.now);
        if (nextTimer.every !== null) {
          const live = clock.timers.get(nextId);
          if (live) live.at = clock.now + live.every;
        } else {
          clock.timers.delete(nextId);
        }
        nextTimer.fn();
        await env.flush(8);
      }
      clock.jump(target - clock.now);
      await env.flush(12);
    },
    snapshot() { return plain(player.ExtensionSettings.PuppetClient); },
    overlayRoot() { return findAll([doc.body], node => hasClass(node, "pc-tarot-overlay"))[0] || null; },
    overlayCards() {
      return findAll([doc.body], node => hasClass(node, "pc-tarot-card"));
    },
    chip() { return doc.getElementById("pc-tarot-chip"); },
    chipText() {
      const node = doc.getElementById("pc-tarot-chip");
      if (!node) return "";
      return findAll([node], item => hasClass(item, "pc-tarot-chip__text")).map(item => item.textContent).join("");
    },
    overlayStyle() { return doc.getElementById("pc-tarot-overlay-style"); },
    click(node) {
      const event = {
        type: "click", target: node, currentTarget: node,
        preventDefault() {}, stopPropagation() {}
      };
      for (const handler of [...(node.listeners.click || [])]) handler.call(node, event);
    },
    async clickCard(indexOrId) {
      const buttons = env.overlayCards();
      const button = typeof indexOrId === "number"
        ? buttons[indexOrId]
        : buttons.find(item => item.getAttribute("data-card-id") === indexOrId);
      assert.ok(button, "card button exists for " + indexOrId);
      env.click(button);
      await env.flush(20);
    },
    tarotRecord() { return store.getImposedControl(puppeteerId, "tarot-cards"); },
    controlRecord(controlId) { return store.getImposedControl(puppeteerId, controlId); },
    seedControl(controlId, payload, enabled = true) {
      const existing = store.getImposedControl(puppeteerId, controlId);
      const record = Controls.createRecord({
        controlId, enabled,
        puppetAccountId: ownId, puppeteerAccountId: puppeteerId,
        relationshipId,
        revision: existing ? existing.revision + 1 : 1,
        updatedAt: clock.now, updatedBy: puppeteerId,
        source: "puppeteer", status: enabled ? "active" : "disabled",
        payload: plain(payload), applied: enabled, appliedAt: enabled ? clock.now : null,
        lastError: null, operationId: "seed-" + controlId + "-" + (existing ? existing.revision + 1 : 1)
      });
      return store.saveImposedControl(record);
    },
    nextSessionId() {
      return "tc-life-" + String(++env.sessionCounter).padStart(8, "0");
    },
    async sendOffer(offerOptions = {}) {
      const shared = window.PuppetClientTarotCardsShared;
      const minMinutes = offerOptions.minMinutes === undefined ? 1 : offerOptions.minMinutes;
      const maxMinutes = offerOptions.maxMinutes === undefined ? minMinutes : offerOptions.maxMinutes;
      const generated = shared.generateOffer({
        cardCount: offerOptions.cardCount || 2,
        difficulty: offerOptions.difficulty || "easy",
        minMinutes, maxMinutes,
        availableControls: offerOptions.availableControls,
        rng: shared.createSeededRng(offerOptions.seed || 101)
      });
      assert.equal(generated.ok, true, "generated offer must be valid: " + JSON.stringify(generated.errors));
      const sessionId = offerOptions.sessionId || env.nextSessionId();
      const payload = { phase: "offer", sessionId, ...generated.offer };
      const reply = await env.send({
        from: puppeteerId, command: "tarot-cards.set", feature: "tarot-cards", payload
      });
      return { sessionId, payload, offer: generated.offer, reply };
    },
    controlEntry(controlId) {
      const shared = window.PuppetClientTarotCardsShared;
      const generated = shared.generateOffer({
        cardCount: 2, difficulty: "easy", minMinutes: 1, maxMinutes: 1,
        availableControls: [controlId],
        rng: shared.createSeededRng(700 + shared.CONTROL_ORDER.indexOf(controlId))
      });
      assert.equal(generated.ok, true, "single-control generator must succeed for " + controlId);
      return plain(generated.offer.cards[0].controls[0]);
    },
    async sendCustomOffer(cardSpecs, offerOptions = {}) {
      const shared = window.PuppetClientTarotCardsShared;
      const cards = cardSpecs.map((spec, index) => ({
        id: "card-" + (index + 1),
        title: spec.title || ["The Lovers", "The Tower", "The Star"][index],
        durationMs: spec.durationMs || 60000,
        controls: spec.controls.map(controlId => env.controlEntry(controlId))
      }));
      const minutes = cards.map(card => card.durationMs / 60000);
      const sessionId = offerOptions.sessionId || env.nextSessionId();
      const payload = {
        phase: "offer", sessionId,
        difficulty: offerOptions.difficulty || "extreme",
        cardCount: cards.length,
        minMinutes: Math.min(...minutes),
        maxMinutes: Math.max(...minutes),
        cards
      };
      const checked = shared.validateCommandPayload(payload);
      assert.equal(checked.ok, true, "custom offer must validate: " + JSON.stringify(checked.errors));
      const reply = await env.send({
        from: puppeteerId, command: "tarot-cards.set", feature: "tarot-cards", payload
      });
      const offer = {
        difficulty: payload.difficulty, cardCount: payload.cardCount,
        minMinutes: payload.minMinutes, maxMinutes: payload.maxMinutes, cards: plain(cards)
      };
      return { sessionId, payload, offer, reply };
    },
    async manualSet(controlId, payload) {
      return env.send({
        from: puppeteerId, command: controlId + ".set", feature: controlId, payload: plain(payload)
      });
    },
    async endSession(sessionId) {
      return env.send({
        from: puppeteerId, command: "tarot-cards.set", feature: "tarot-cards",
        payload: { phase: "end", sessionId }
      });
    },
    stop() {
      for (const cleanup of env.cleanups) { try { cleanup?.(); } catch {} }
      try { puppet.stop(); } catch {}
    }
  };

  // Register stand-in executors for all nine supported controls through the
  // real Puppet command registry. Their payloads are still generated and
  // validated by the real Tarot shared model.
  const controlConfigs = {
    sedate: { defaultPayload: SEDATE_DEFAULT, clear: true },
    "speech-controls": { defaultPayload: { enabled: false, blockedWords: [], replacements: [] }, clear: true },
    words: { defaultPayload: { limit: 10 }, clear: true },
    "interface-control": { defaultPayload: INTERFACE_DEFAULT, clear: options.interfaceClear !== false },
    blindness: { defaultPayload: BLINDNESS_DEFAULT, clear: options.blindnessClear !== false },
    distortion: { defaultPayload: SIMPLE_DEFAULT, clear: true },
    "tunnel-vision": { defaultPayload: SIMPLE_DEFAULT, clear: true },
    "input-scrambler": { defaultPayload: SIMPLE_DEFAULT, clear: true },
    "chat-scrambler": { defaultPayload: SIMPLE_DEFAULT, clear: true }
  };
  const registerControl = (controlId, config) => {
    puppet.registerCommand(controlId + ".set", (payload, ctx) => {
      env.calls.push({
        controlId, action: "set", payload: plain(payload),
        isRestore: ctx.isRestore === true, requestId: ctx.requestId, revision: ctx.controlRevision
      });
      if (ctx.isRestore !== true && env.failControlIds.has(controlId)) {
        throw new Error("simulated failure for " + controlId);
      }
      if (controlId === "blindness" && options.blindnessExtra === true) {
        payload.timer = null;
        payload.timerState = null;
      }
      const stored = plain(payload);
      env.runtime.set(controlId, stored);
      return plain(payload);
    }, { controlId, action: "set", defaultPayload: plain(config.defaultPayload) });
    if (config.clear !== false) {
      puppet.registerCommand(controlId + ".clear", (_payload, ctx) => {
        env.calls.push({
          controlId, action: "clear", payload: {},
          isRestore: ctx.isRestore === true, requestId: ctx.requestId, revision: ctx.controlRevision
        });
        env.runtime.delete(controlId);
        return { cleared: true };
      }, { controlId, action: "clear" });
    }
  };
  for (const [controlId, config] of Object.entries(controlConfigs)) registerControl(controlId, config);

  window.PuppetClientPuppetFeatures = {
    modules: [],
    registerModule(definition) { this.modules.push(definition); }
  };
  for (const file of [
    "Features/Tarot-Cards-Shared.js",
    "Features/Tarot-Cards-Overlay.js",
    "Features/Executors/Tarot-Cards.js"
  ]) load(file);
  env.cleanups = window.PuppetClientPuppetFeatures.modules.map(module => module.register(puppet));
  return env;
}

function assertNoOverlay(env, label = "overlay") {
  assert.equal(env.overlayRoot(), null, label + " is removed");
  assert.equal(env.overlayStyle(), null, label + " style is removed");
}

function cardControlsById(card) {
  return card.controls.map(entry => entry.controlId).sort();
}

function setCalls(env, controlId) {
  return env.calls.filter(call => call.controlId === controlId && call.action === "set");
}

// ---------------------------------------------------------------------------

test("valid offers mount the independent overlay automatically for two and three cards", async () => {
  for (const cardCount of [2, 3]) {
    const env = createEnv();
    try {
      const difficulty = cardCount === 2 ? "medium" : "extreme";
      const { sessionId, offer, reply } = await env.sendOffer({
        cardCount, difficulty, minMinutes: 1, maxMinutes: 2,
        seed: 500 + cardCount
      });
      assert.equal(reply.status, "ok", JSON.stringify(reply.error));
      assert.equal(reply.result.phase, "awaiting-selection");
      assert.equal(reply.result.sessionId, sessionId);

      const rootNode = env.overlayRoot();
      assert.ok(rootNode, cardCount + "-card overlay is mounted directly in document.body");
      assert.equal(rootNode.parentNode, env.doc.body);
      assert.equal(rootNode.getAttribute("data-difficulty"), difficulty);
      assert.equal(rootNode.dataset.count, String(cardCount));
      assert.equal(rootNode.dataset.state, "open");
      assert.ok(env.overlayStyle(), "overlay style is mounted");
      const buttons = env.overlayCards();
      assert.equal(buttons.length, cardCount, "one selectable card per generated card");
      const shared = env.window.PuppetClientTarotCardsShared;
      const visibleText = nodeText(rootNode);
      offer.cards.forEach((card, index) => {
        assert.equal(buttons[index].getAttribute("data-card-id"), card.id);
        assert.equal(buttons[index].getAttribute("data-difficulty"), difficulty);
        const text = nodeText(buttons[index]);
        assert.ok(text.includes(card.title), "card title is visible: " + card.title);
        assert.ok(text.includes(shared.formatDuration(card.durationMs)), "card duration is visible");
        assert.ok(text.includes(shared.DIFFICULTY_LABELS[difficulty]), "difficulty is visible on the card");
        for (const entry of card.controls) {
          const description = shared.describeControl(entry.controlId, entry.payload);
          assert.ok(text.includes(description.title), "control title is visible: " + entry.controlId);
          for (const line of description.lines) {
            assert.ok(text.includes(line), "control setting is visible: " + line);
          }
        }
      });
      assert.ok(visibleText.includes("TAROT CARDS"));
      assert.ok(visibleText.includes(shared.DIFFICULTY_LABELS[difficulty]));

      const record = env.tarotRecord();
      assert.equal(record.enabled, true);
      assert.equal(record.status, "active");
      assert.equal(record.source, "puppeteer");
      assert.equal(record.puppeteerAccountId, "2");
      assert.equal(record.puppetAccountId, "1");
      assert.deepEqual(Object.keys(record.payload).sort(), [
        "cardCount", "cards", "createdAt", "difficulty", "maxMinutes", "minMinutes",
        "offerExpiresAt", "phase", "sessionId"
      ]);
      assert.equal(record.payload.phase, "awaiting-selection");
      assert.equal(record.payload.sessionId, sessionId);
      assert.deepEqual(plain(record.payload.cards), plain(offer.cards));
      assert.equal(record.payload.createdAt, env.clock.now);
      assert.equal(record.payload.offerExpiresAt, env.clock.now + shared.OFFER_TTL_MS);
      assert.equal(env.runtime.size, 0, "sending an offer never applies controls");

      const presence = env.sent.filter(packet => packet.kind === "presence").pop();
      assert.ok(presence, "presence is announced after the offer");
      assert.equal(presence.metadata.tarotCards.phase, "awaiting-selection");
      assert.equal(presence.metadata.tarotCards.sessionId, sessionId);
      env.stop();
    } catch (error) {
      env.stop();
      throw error;
    }
  }
});

test("selecting one card applies the exact shown settings and starts duration at activation", async () => {
  const env = createEnv();
  try {
    const { sessionId, offer } = await env.sendOffer({
      cardCount: 3, difficulty: "extreme", minMinutes: 1, maxMinutes: 2,
      availableControls: ["sedate", "interface-control", "speech-controls", "words"],
      seed: 77
    });
    const card = offer.cards[0];
    await env.advance(5000);
    assert.equal(env.overlayCards().length, 3);
    assert.equal(env.runtime.size, 0, "time spent deciding does not apply anything");

    await env.clickCard(0);
    await env.waitFor(() => env.tarotRecord()?.payload?.phase === "active", "active record");
    const startedAt = env.clock.now;
    const record = env.tarotRecord();
    assert.equal(record.enabled, true);
    assert.equal(record.payload.phase, "active");
    assert.equal(record.payload.sessionId, sessionId);
    assert.equal(record.payload.selectedCardId, card.id);
    assert.deepEqual(plain(record.payload.selectedCard), plain(card));
    assert.equal(record.payload.durationMs, card.durationMs);
    assert.equal(record.payload.startedAt, startedAt, "duration starts when the card is activated");
    assert.equal(record.payload.deadlineAt, startedAt + card.durationMs);
    assert.deepEqual(record.payload.baselines, Object.fromEntries(
      card.controls.map(entry => [entry.controlId, { existed: false, enabled: false, payload: null }])
    ));
    assert.deepEqual(plain(record.payload.failures), []);

    const ordered = card.controls.slice().sort((left, right) => {
      const order = env.window.PuppetClientTarotCardsShared.CONTROL_ORDER;
      return order.indexOf(left.controlId) - order.indexOf(right.controlId);
    });
    assert.deepEqual(record.payload.applied.map(entry => entry.controlId), ordered.map(entry => entry.controlId));
    for (const entry of ordered) {
      const liveRecord = env.controlRecord(entry.controlId);
      assert.equal(liveRecord.enabled, true, entry.controlId + " is active");
      assert.equal(liveRecord.status, "active");
      assert.equal(liveRecord.revision, 1);
      assert.deepEqual(plain(liveRecord.payload), plain(entry.payload));
      assert.deepEqual(env.runtime.get(entry.controlId), plain(entry.payload), "executor applied exact payload");
      const applied = record.payload.applied.find(item => item.controlId === entry.controlId);
      assert.deepEqual(plain(applied.payload), plain(entry.payload));
      assert.equal(applied.revision, liveRecord.revision);
      assert.equal(applied.operationId, liveRecord.operationId);
      assert.match(applied.operationId, /^tarot-/);
      const call = setCalls(env, entry.controlId).pop();
      assert.deepEqual(call.payload, plain(entry.payload), "executor received the shown payload");
      assert.equal(call.isRestore, false);
      assert.equal(call.revision, liveRecord.revision);
    }
    assert.ok(record.payload.applied.every(entry => !entry.operationId.includes("-restore-")));

    const shared = env.window.PuppetClientTarotCardsShared;
    assert.ok(env.chip(), "active status chip is shown");
    assert.equal(env.chipText(), "Tarot Cards — " + shared.formatCountdown(card.durationMs) + " remaining");
    const activePresence = env.sent.filter(packet => packet.kind === "presence").pop();
    assert.equal(activePresence.metadata.tarotCards.phase, "active");
    assert.equal(activePresence.metadata.tarotCards.sessionId, sessionId);
    assert.equal(activePresence.metadata.tarotCards.selectedCardId, card.id);
    assert.equal(activePresence.metadata.tarotCards.selectedTitle, card.title);
    assert.equal(activePresence.metadata.tarotCards.deadlineAt, record.payload.deadlineAt);

    assert.ok(env.overlayRoot(), "selected card feedback is shown briefly");
    const selectedButton = env.overlayCards().find(item => item.getAttribute("data-card-id") === card.id);
    assert.equal(selectedButton.getAttribute("data-state"), "applied");
    await env.advance(env.window.PuppetClientTarotCardsShared.TRANSITION_CLOSE_MS);
    assertNoOverlay(env);
    assert.ok(env.chip(), "countdown remains after the selection overlay closes");
    const pending = env.clock.pending();
    assert.ok(pending.every(timer => timer.every === 1000 || timer.at <= record.payload.deadlineAt),
      "only the deadline timer and 1s countdown interval remain while active");
    env.stop();
  } catch (error) {
    env.stop();
    throw error;
  }
});

test("single selection prevents duplicate clicks and ignores later card clicks", async () => {
  const env = createEnv();
  try {
    const { offer } = await env.sendOffer({
      cardCount: 3, difficulty: "hard", minMinutes: 1, maxMinutes: 1,
      availableControls: ["sedate", "interface-control", "words"], seed: 21
    });
    const first = offer.cards[0];
    const buttons = env.overlayCards();
    env.click(buttons[0]);
    env.click(buttons[1]);
    env.click(buttons[2]);
    await env.waitFor(() => env.tarotRecord()?.payload?.phase === "active", "active record");
    const record = env.tarotRecord();
    assert.equal(record.payload.selectedCardId, first.id);
    assert.deepEqual(cardControlsById(record.payload.selectedCard), cardControlsById(first));
    assert.deepEqual(record.payload.applied.map(entry => entry.controlId).sort(), cardControlsById(first));
    assert.equal(env.runtime.size, first.controls.length);
    assert.deepEqual(env.logs.error, []);

    // Further clicks on the already-applied overlay are ignored.
    env.click(buttons[2]);
    env.click(buttons[0]);
    await env.flush(20);
    assert.equal(env.tarotRecord().revision, record.revision, "no second selection or state write occurs");
    assert.equal(env.runtime.size, first.controls.length);
    env.stop();
  } catch (error) {
    env.stop();
    throw error;
  }
});

test("stale selection on an expired offer is rejected and natural offer expiry persists a tombstone", async () => {
  // Selection attempted after the offer TTL elapsed but before timers run.
  const stale = createEnv();
  try {
    const { sessionId } = await stale.sendOffer({
      cardCount: 2, difficulty: "medium", minMinutes: 1, availableControls: ["sedate"], seed: 5
    });
    stale.clock.jump(stale.window.PuppetClientTarotCardsShared.OFFER_TTL_MS + 1);
    await stale.clickCard(0);
    await stale.waitFor(() => stale.tarotRecord()?.payload?.phase === "expired", "stale offer expired");
    const record = stale.tarotRecord();
    assert.equal(record.enabled, false);
    assert.equal(record.status, "disabled");
    assert.equal(record.payload.outcome, "expired");
    assert.equal(record.payload.sessionId, sessionId);
    assert.deepEqual(plain(record.payload.restored), []);
    assert.equal(stale.runtime.size, 0, "no card controls are applied");
    assertNoOverlay(stale, "stale selection overlay");
    assert.equal(stale.chipText().includes("remaining"), false);
    const stalePresence = stale.sent.filter(packet => packet.kind === "presence").pop();
    assert.equal(stalePresence.metadata.tarotCards.phase, "expired");
    assert.equal(stalePresence.metadata.tarotCards.outcome, "expired");
    await stale.advance(5000);
    assert.equal(stale.chip(), null);
    assert.equal(stale.clock.pending().length, 0);
    stale.stop();
  } catch (error) {
    stale.stop();
    throw error;
  }

  // Offer expiry driven by the real scheduled timer.
  const env = createEnv();
  try {
    const { sessionId } = await env.sendOffer({
      cardCount: 3, difficulty: "easy", minMinutes: 1, availableControls: ["sedate", "words"], seed: 9
    });
    await env.advance(env.window.PuppetClientTarotCardsShared.OFFER_TTL_MS);
    await env.waitFor(() => env.tarotRecord()?.payload?.phase === "expired", "offer timer expiry");
    const record = env.tarotRecord();
    assert.equal(record.enabled, false);
    assert.equal(record.payload.outcome, "expired");
    assert.equal(record.payload.sessionId, sessionId);
    assert.deepEqual(plain(record.payload.restored), []);
    assert.equal(env.runtime.size, 0);
    assertNoOverlay(env, "expired offer overlay");
    const presence = env.sent.filter(packet => packet.kind === "presence").pop();
    assert.equal(presence.metadata.tarotCards.phase, "expired");
    assert.equal(presence.metadata.tarotCards.outcome, "expired");
    assert.equal(env.chipText().includes("remaining"), false);
    await env.advance(5000);
    assert.equal(env.chip(), null, "expiry notice cleans up");
    assert.equal(env.clock.pending().length, 0, "no timers remain after expiry cleanup");
    env.stop();
  } catch (error) {
    env.stop();
    throw error;
  }
});

test("unauthorized Puppeteer, wrong session ids and changed relationships are rejected safely", async () => {
  const env = createEnv();
  try {
    const shared = env.window.PuppetClientTarotCardsShared;
    const generated = shared.generateOffer({
      cardCount: 2, difficulty: "easy", minMinutes: 1, maxMinutes: 1,
      availableControls: ["sedate"], rng: shared.createSeededRng(31)
    });
    const unauthorizedSession = env.nextSessionId();
    env.inject({
      from: "3", requestId: "req-unauth", command: "tarot-cards.set", feature: "tarot-cards",
      payload: { phase: "offer", sessionId: unauthorizedSession, ...generated.offer }
    });
    await env.flush(30);
    assert.equal(env.sent.some(packet => packet.requestId === "req-unauth"), false,
      "unauthorized commands are dropped without a response");
    assert.equal(env.tarotRecord(), null);
    assertNoOverlay(env, "unauthorized offer overlay");

    const { sessionId, offer } = await env.sendOffer({
      cardCount: 2, difficulty: "easy", minMinutes: 1, maxMinutes: 1,
      availableControls: ["sedate"], seed: 33
    });
    const wrongEnd = await env.endSession("tc-wrong-session-999");
    assert.equal(wrongEnd.status, "error");
    assert.ok(wrongEnd.error && wrongEnd.error.message);
    assert.equal(env.tarotRecord().payload.phase, "awaiting-selection");
    assert.ok(env.overlayRoot(), "wrong session id does not close the real offer");

    // A relationship change after the offer is validated must fail closed when
    // the Puppet tries to activate a card.
    env.setRelationship("3");
    await env.clickCard(0);
    await env.waitFor(() => env.tarotRecord()?.payload?.phase === "failed", "failed application");
    const record = env.tarotRecord();
    assert.equal(record.enabled, false);
    assert.equal(record.payload.outcome, "failed");
    assert.equal(record.payload.sessionId, sessionId);
    assert.deepEqual(plain(record.payload.restored), []);
    assert.equal(record.payload.failures.length, offer.cards[0].controls.length);
    assert.ok(record.payload.failures.every(item => item.controlId && item.message));
    assert.equal(env.runtime.size, 0, "no controls are applied after the tether changes");
    assert.equal(env.controlRecord("sedate"), null);
    assert.equal(env.sent.some(packet => packet.kind === "response" && packet.status === "ok" &&
      packet.command === "tarot-cards.set" && packet.result && packet.result.phase === "active"), false);
    env.stop();
  } catch (error) {
    env.stop();
    throw error;
  }
});

test("authorization revoked between offer and selection blocks activation and cancels the offer", async () => {
  let authorized = true;
  const env = createEnv({ isAuthorized: () => authorized });
  try {
    const { sessionId, offer } = await env.sendOffer({
      cardCount: 2, difficulty: "easy", minMinutes: 1, maxMinutes: 1,
      availableControls: ["sedate", "words"], seed: 35
    });
    assert.ok(env.overlayRoot(), "offer overlay is presented while authorized");
    authorized = false;
    await env.clickCard(0);
    await env.waitFor(() => env.tarotRecord()?.payload?.phase === "failed", "unauthorized cancellation");
    const record = env.tarotRecord();
    assert.equal(record.enabled, false);
    assert.equal(record.status, "disabled");
    assert.equal(record.payload.outcome, "failed");
    assert.equal(record.payload.sessionId, sessionId);
    assert.deepEqual(plain(record.payload.restored), []);
    assert.ok(record.payload.failures.some(item => item.controlId === "tarot-cards" && /authorized/i.test(item.message)));
    assert.equal(env.runtime.size, 0, "no controls are applied after authorization is revoked");
    assert.equal(env.controlRecord("sedate"), null);
    assert.equal(env.controlRecord("words"), null);
    assert.equal(env.calls.some(call => call.controlId === offer.cards[0].controls[0].controlId), false,
      "the chosen card executor is never invoked");
    assertNoOverlay(env, "unauthorized offer overlay");
    assert.equal(env.sent.some(packet => packet.kind === "response" && packet.status === "ok" &&
      packet.command === "tarot-cards.set" && packet.result && packet.result.phase === "active"), false);
    env.stop();
  } catch (error) {
    env.stop();
    throw error;
  }
});

test("early END restores owned baselines, preserves unrelated controls and skips newer adjustments", async () => {
  const env = createEnv();
  try {
    const baselineSedate = { blockSelfEscape: true, blockTyingOthers: false, blockCommunication: false };
    env.seedControl("sedate", baselineSedate, true);
    env.seedControl("luck", { enabled: true, luck: 42 }, true);
    const luckBefore = plain(env.controlRecord("luck"));

    const { sessionId, offer } = await env.sendCustomOffer([
      { controls: ["sedate", "interface-control"] },
      { controls: ["sedate", "interface-control"] }
    ]);
    const card = offer.cards[0];
    assert.deepEqual(cardControlsById(card), ["interface-control", "sedate"]);
    await env.clickCard(0);
    await env.waitFor(() => env.tarotRecord()?.payload?.phase === "active", "active record");
    const active = env.tarotRecord();
    assert.equal(active.payload.startedAt, env.clock.now);
    const activeDeadline = active.payload.deadlineAt;

    // Live adjustment through the normal control command pathway.
    const manualInterface = {
      blockLeaving: true, blockWardrobe: true, blockPlayerInteraction: false, blockSelf: false
    };
    const manualReply = await env.manualSet("interface-control", manualInterface);
    assert.equal(manualReply.status, "ok", JSON.stringify(manualReply.error));
    const adjustedRecord = env.controlRecord("interface-control");
    assert.equal(adjustedRecord.enabled, true);
    assert.deepEqual(plain(adjustedRecord.payload), manualInterface);
    assert.equal(adjustedRecord.revision, 2);
    assert.equal(env.tarotRecord().payload.deadlineAt, activeDeadline,
      "manual adjustment does not restart or alter the card timer");
    assert.equal(env.tarotRecord().payload.startedAt, active.payload.startedAt);
    assert.equal(env.tarotRecord().payload.selectedCardId, card.id);

    await env.advance(15000);
    assert.ok(env.chipText().includes("remaining"));

    const reply = await env.endSession(sessionId);
    assert.equal(reply.status, "ok", JSON.stringify(reply.error));
    const summary = reply.result;
    assert.equal(summary.phase, "ended");
    assert.equal(summary.outcome, "ended");
    assert.equal(summary.sessionId, sessionId);
    assert.equal(summary.selectedCardId, card.id);
    assert.equal(summary.selectedTitle, card.title);
    assert.deepEqual(plain(summary.restored), ["sedate"]);
    assert.deepEqual(plain(summary.skipped), [{ controlId: "interface-control", reason: "changed" }]);
    assert.deepEqual(plain(summary.restoreFailures), []);
    assert.ok(summary.endedAt >= summary.startedAt);

    const sedateAfter = env.controlRecord("sedate");
    assert.equal(sedateAfter.enabled, true);
    assert.equal(sedateAfter.status, "active");
    assert.deepEqual(plain(sedateAfter.payload), baselineSedate, "pre-existing baseline is restored exactly");
    assert.equal(sedateAfter.revision, 3);
    assert.deepEqual(env.runtime.get("sedate"), baselineSedate);
    const restoreCall = setCalls(env, "sedate").pop();
    assert.equal(restoreCall.isRestore, true);
    assert.deepEqual(restoreCall.payload, baselineSedate);

    const interfaceAfter = env.controlRecord("interface-control");
    assert.equal(interfaceAfter.revision, adjustedRecord.revision, "newer adjustment is not overwritten");
    assert.equal(interfaceAfter.operationId, adjustedRecord.operationId);
    assert.deepEqual(plain(interfaceAfter.payload), manualInterface);
    assert.deepEqual(env.runtime.get("interface-control"), manualInterface);

    const luckAfter = env.controlRecord("luck");
    assert.deepEqual(plain(luckAfter), luckBefore, "unrelated controls are untouched");
    assert.equal(env.calls.some(call => call.controlId === "luck"), false);

    const terminal = env.tarotRecord();
    assert.equal(terminal.enabled, false);
    assert.equal(terminal.status, "disabled");
    assert.equal(terminal.payload.phase, "ended");
    assert.deepEqual(plain(terminal.payload.skipped), [{ controlId: "interface-control", reason: "changed" }]);
    assert.equal(env.runtime.has("sedate") && env.runtime.get("sedate").blockTyingOthers, false);
    assertNoOverlay(env);
    assert.equal(env.chipText().includes("remaining"), false);
    assert.ok(env.chipText().includes("1 adjusted kept"), "terminal notice reports the skipped adjustment");
    assert.equal(env.clock.pending().every(timer => timer.every === null), true, "active tickers are stopped");

    const presence = env.sent.filter(packet => packet.kind === "presence").pop();
    assert.equal(presence.metadata.tarotCards.phase, "ended");
    assert.equal(presence.metadata.tarotCards.skippedCount, 1);
    assert.equal(presence.metadata.tarotCards.restoredCount, 1);

    // Duplicate END after terminal state is idempotent: no further restore/revision churn.
    const sedateSetCalls = setCalls(env, "sedate").length;
    const tarotRevision = terminal.revision;
    const duplicate = await env.endSession(sessionId);
    assert.equal(duplicate.status, "ok", JSON.stringify(duplicate.error));
    assert.equal(duplicate.result.phase, "ended");
    assert.equal(duplicate.result.outcome, "ended");
    assert.equal(setCalls(env, "sedate").length, sedateSetCalls, "duplicate END does not restore again");
    assert.equal(env.controlRecord("interface-control").revision, adjustedRecord.revision);
    assert.ok(env.tarotRecord().revision > tarotRevision, "terminal END records a tombstone revision");
    assert.equal(env.tarotRecord().enabled, false);
    await env.advance(5001);
    assert.equal(env.chip(), null);
    assert.equal(env.clock.pending().length, 0);
    env.stop();
  } catch (error) {
    env.stop();
    throw error;
  }
});

test("ending untouched controls clears absent baselines and falls back to set defaults", async () => {
  const env = createEnv({ interfaceClear: false });
  try {
    const { sessionId, offer } = await env.sendCustomOffer([
      { controls: ["sedate", "interface-control"] },
      { controls: ["sedate", "interface-control"] }
    ]);
    const card = offer.cards[0];
    await env.clickCard(0);
    await env.waitFor(() => env.tarotRecord()?.payload?.phase === "active", "active record");
    assert.ok(env.runtime.has("sedate") && env.runtime.has("interface-control"));

    const reply = await env.endSession(sessionId);
    assert.equal(reply.status, "ok", JSON.stringify(reply.error));
    const summary = reply.result;
    assert.deepEqual(plain(summary.restored).sort(), ["interface-control", "sedate"]);
    assert.deepEqual(plain(summary.skipped), []);
    assert.deepEqual(plain(summary.restoreFailures), []);
    assert.deepEqual(plain(summary.failures), []);
    assert.equal(card.controls.length, 2);

    const sedate = env.controlRecord("sedate");
    assert.equal(sedate.enabled, false);
    assert.equal(sedate.revision, 2);
    assert.equal(env.runtime.has("sedate"), false, "absent baseline with clear command is cleared");
    const interfaceRecord = env.controlRecord("interface-control");
    assert.equal(interfaceRecord.enabled, false);
    assert.equal(interfaceRecord.revision, 2);
    assert.deepEqual(plain(interfaceRecord.payload), INTERFACE_DEFAULT,
      "absent baseline without clear falls back to the executor default payload");
    assert.deepEqual(env.runtime.get("interface-control"), INTERFACE_DEFAULT);
    const fallbackCall = setCalls(env, "interface-control").pop();
    assert.equal(fallbackCall.isRestore, true);
    assert.deepEqual(fallbackCall.payload, INTERFACE_DEFAULT);
    assert.equal(env.tarotRecord().enabled, false);
    assert.equal(env.overlayRoot(), null);
    assert.equal(env.chip(), null);
    assert.equal(env.clock.pending().length, 0);
    env.stop();
  } catch (error) {
    env.stop();
    throw error;
  }
});

test("natural expiry at the deadline restores baselines, announces expiry and cleans timers", async () => {
  const env = createEnv({ blindnessExtra: true });
  try {
    const { sessionId, offer } = await env.sendOffer({
      cardCount: 2, difficulty: "easy", minMinutes: 1, maxMinutes: 1,
      availableControls: ["blindness"], seed: 71
    });
    const card = offer.cards[0];
    assert.equal(card.durationMs, 60000);
    await env.clickCard(0);
    await env.waitFor(() => env.tarotRecord()?.payload?.phase === "active", "active record");
    const active = env.tarotRecord();
    assert.equal(active.payload.startedAt, env.clock.now);
    assert.equal(active.payload.deadlineAt, env.clock.now + 60000);
    const liveBlindness = env.controlRecord("blindness");
    assert.equal(liveBlindness.enabled, true);
    assert.equal(liveBlindness.payload.timer, null, "existing executor added extra handler fields");
    assert.deepEqual(plain(active.payload.applied[0].payload), plain(card.controls[0].payload),
      "Tarot keeps the exact shown payload separate from executor extras");
    assert.equal(env.chipText(), "Tarot Cards — 01:00 remaining");
    await env.advance(1400);
    assertNoOverlay(env);

    await env.advance(28600);
    assert.equal(env.chipText(), "Tarot Cards — 00:30 remaining");
    assert.equal(env.tarotRecord().payload.phase, "active");

    await env.advance(29999);
    assert.equal(env.tarotRecord().payload.phase, "active", "still active one millisecond before the deadline");
    await env.advance(1);
    await env.waitFor(() => env.tarotRecord()?.payload?.phase === "expired", "natural expiry");
    const expired = env.tarotRecord();
    assert.equal(expired.enabled, false);
    assert.equal(expired.status, "disabled");
    assert.equal(expired.payload.outcome, "expired");
    assert.equal(expired.payload.sessionId, sessionId);
    assert.deepEqual(plain(expired.payload.restored), ["blindness"],
      "executor-added payload fields do not block restoration");
    assert.deepEqual(plain(expired.payload.skipped), []);
    assert.deepEqual(plain(expired.payload.restoreFailures), []);
    const blindnessAfter = env.controlRecord("blindness");
    assert.equal(blindnessAfter.enabled, false);
    assert.equal(blindnessAfter.revision, 2);
    assert.equal(env.runtime.has("blindness"), false);
    assert.equal(env.chipText().includes("remaining"), false);
    const presence = env.sent.filter(packet => packet.kind === "presence").pop();
    assert.equal(presence.metadata.tarotCards.phase, "expired");
    assert.equal(presence.metadata.tarotCards.outcome, "expired");
    assert.equal(presence.metadata.tarotCards.sessionId, sessionId);
    assert.ok(presence.metadata.tarotCards.endedAt >= expired.payload.deadlineAt);

    await env.advance(5000);
    assert.equal(env.chip(), null);
    assert.equal(env.clock.pending().length, 0, "expiry cleanup leaves no timers");
    env.stop();
  } catch (error) {
    env.stop();
    throw error;
  }
});

test("partial application failures keep successful controls and zero-applied cards roll back", async () => {
  const partial = createEnv();
  try {
    partial.failControls = ["interface-control"];
    const { sessionId, offer } = await partial.sendCustomOffer([
      { controls: ["sedate", "interface-control"] },
      { controls: ["sedate", "interface-control"] }
    ]);
    const card = offer.cards[0];
    await partial.clickCard(0);
    await partial.waitFor(() => partial.tarotRecord()?.payload?.phase === "active", "active partial card");
    const record = partial.tarotRecord();
    assert.equal(record.payload.selectedCardId, card.id);
    assert.deepEqual(record.payload.applied.map(entry => entry.controlId), ["sedate"]);
    assert.equal(record.payload.failures.length, 1);
    assert.equal(record.payload.failures[0].controlId, "interface-control");
    assert.ok(record.payload.failures[0].message.includes("simulated failure"));
    assert.equal(partial.runtime.has("sedate"), true);
    assert.equal(partial.runtime.has("interface-control"), false);
    assert.equal(partial.controlRecord("interface-control"), null, "failed control is not persisted");
    assert.equal(partial.controlRecord("sedate").enabled, true);
    assert.equal(partial.chipText().includes("remaining"), true);
    const statusText = nodeText(partial.overlayCards()[0]);
    assert.ok(statusText.includes("1 issue"), "overlay reports partial application");

    const endReply = await partial.endSession(sessionId);
    assert.equal(endReply.status, "ok", JSON.stringify(endReply.error));
    assert.deepEqual(plain(endReply.result.restored), ["sedate"]);
    assert.equal(endReply.result.failures.length, 1);
    assert.equal(partial.runtime.has("sedate"), false);
    assert.equal(partial.controlRecord("sedate").enabled, false);
    assert.equal(partial.controlRecord("interface-control"), null);
    partial.stop();
  } catch (error) {
    partial.stop();
    throw error;
  }

  const rollback = createEnv();
  try {
    rollback.failControls = ["sedate", "interface-control"];
    const { offer, sessionId } = await rollback.sendCustomOffer([
      { controls: ["sedate", "interface-control"] },
      { controls: ["sedate", "interface-control"] }
    ]);
    await rollback.clickCard(0);
    await rollback.waitFor(() => rollback.tarotRecord()?.payload?.phase === "failed", "failed card");
    const record = rollback.tarotRecord();
    assert.equal(record.enabled, false);
    assert.equal(record.status, "disabled");
    assert.equal(record.payload.outcome, "failed");
    assert.equal(record.payload.sessionId, sessionId);
    assert.equal(offer.cards[0].controls.length, 2);
    assert.equal(Object.prototype.hasOwnProperty.call(record.payload, "applied"), false);
    assert.equal(record.payload.failures.length, 2);
    assert.deepEqual(plain(record.payload.restored), []);
    assert.equal(rollback.runtime.size, 0);
    assert.equal(rollback.controlRecord("sedate"), null);
    assert.equal(rollback.controlRecord("interface-control"), null);
    assert.equal(rollback.chipText().includes("remaining"), false);
    assert.ok(rollback.chipText().includes("failed"), "failure notice is shown");
    assert.ok(rollback.overlayRoot(), "failure feedback is shown briefly");
    await rollback.advance(2600);
    assertNoOverlay(rollback);
    await rollback.advance(2000);
    assert.equal(rollback.chip(), null);
    assert.equal(rollback.clock.pending().length, 0);
    rollback.stop();
  } catch (error) {
    rollback.stop();
    throw error;
  }
});

test("reconnect restores an active unexpired session without replaying the card and expires on schedule", async () => {
  const first = createEnv();
  let snapshot = null;
  let deadline = null;
  let activeRevision = null;
  let card = null;
  try {
    const offer = await first.sendOffer({
      cardCount: 2, difficulty: "easy", minMinutes: 1, maxMinutes: 1,
      availableControls: ["sedate"], seed: 91
    });
    card = offer.offer.cards[0];
    await first.clickCard(0);
    await first.waitFor(() => first.tarotRecord()?.payload?.phase === "active", "active record");
    const record = first.tarotRecord();
    deadline = record.payload.deadlineAt;
    activeRevision = record.revision;
    snapshot = first.snapshot();
    first.stop();
  } catch (error) {
    first.stop();
    throw error;
  }

  const second = createEnv({ initial: snapshot, now: first.clock.now + 10000, skipRelationship: true });
  try {
    const restored = await second.puppet.restorePersistedCommands();
    assert.ok(restored.includes("tarot-cards"), "tarot orchestrator record is restored");
    const record = second.tarotRecord();
    assert.equal(record.enabled, true);
    assert.equal(record.payload.phase, "active");
    assert.equal(record.revision, activeRevision, "reconnect does not rewrite the active card");
    assert.equal(record.payload.deadlineAt, deadline);
    assert.equal(second.runtime.has("sedate"), true);
    const sedateCalls = setCalls(second, "sedate");
    assert.equal(sedateCalls.length, 1, "underlying control is restored once by Puppet-Core");
    assert.equal(sedateCalls[0].isRestore, true);
    assert.deepEqual(sedateCalls[0].payload, plain(card.controls[0].payload));
    assert.equal(second.calls.some(call => /-apply-/.test(call.requestId || "")),
      false, "Tarot does not reapply controls during restore");
    assertNoOverlay(second, "restored active overlay");
    assert.equal(second.chipText(), "Tarot Cards — 00:50 remaining");
    assert.equal(second.clock.pending().some(timer => timer.every === 1000), true);

    await second.advance(49999);
    assert.equal(second.tarotRecord().payload.phase, "active");
    await second.advance(1);
    await second.waitFor(() => second.tarotRecord()?.payload?.phase === "expired", "restored expiry");
    const expired = second.tarotRecord();
    assert.equal(expired.enabled, false);
    assert.equal(expired.payload.outcome, "expired");
    assert.deepEqual(plain(expired.payload.restored), ["sedate"]);
    assert.equal(second.runtime.has("sedate"), false);
    assert.equal(second.controlRecord("sedate").enabled, false);
    assert.equal(second.chipText().includes("remaining"), false);
    second.stop();
  } catch (error) {
    second.stop();
    throw error;
  }
});

test("reconnect re-presents an unexpired offer overlay and accepts one selection", async () => {
  const first = createEnv();
  let snapshot = null;
  let sessionId = null;
  let offer = null;
  let difficulty = null;
  try {
    const sent = await first.sendOffer({
      cardCount: 3, difficulty: "hard", minMinutes: 1, maxMinutes: 2,
      availableControls: ["sedate", "interface-control", "words"], seed: 95
    });
    sessionId = sent.sessionId;
    offer = sent.offer;
    difficulty = sent.offer.difficulty;
    snapshot = first.snapshot();
    first.stop();
  } catch (error) {
    first.stop();
    throw error;
  }

  const second = createEnv({ initial: snapshot, now: first.clock.now + 2000, skipRelationship: true });
  try {
    const restored = await second.puppet.restorePersistedCommands();
    assert.ok(restored.includes("tarot-cards"));
    const rootNode = second.overlayRoot();
    assert.ok(rootNode, "unexpired offer overlay is presented again after reconnect");
    assert.equal(rootNode.getAttribute("data-difficulty"), difficulty);
    assert.equal(second.overlayCards().length, 3);
    assert.equal(second.tarotRecord().payload.phase, "awaiting-selection");
    assert.equal(second.tarotRecord().payload.sessionId, sessionId);
    assert.equal(second.clock.pending().length, 1, "only the offer expiry timer is scheduled");

    await second.clickCard(0);
    await second.waitFor(() => second.tarotRecord()?.payload?.phase === "active", "selection after reconnect");
    const active = second.tarotRecord();
    assert.equal(active.payload.selectedCardId, offer.cards[0].id);
    assert.equal(active.payload.startedAt, second.clock.now);
    assert.equal(active.payload.durationMs, offer.cards[0].durationMs);
    assert.equal(active.payload.deadlineAt, second.clock.now + offer.cards[0].durationMs);
    assert.deepEqual(active.payload.applied.map(entry => entry.controlId).sort(),
      offer.cards[0].controls.map(entry => entry.controlId).sort());
    for (const entry of offer.cards[0].controls) {
      assert.deepEqual(plain(second.controlRecord(entry.controlId).payload), plain(entry.payload));
    }
    second.stop();
  } catch (error) {
    second.stop();
    throw error;
  }
});

test("offline expiry and expired restored offers persist disabled summaries without applying controls", async () => {
  // Active card expiring while offline.
  const first = createEnv();
  let snapshot = null;
  let card = null;
  let sessionId = null;
  try {
    const sent = await first.sendOffer({
      cardCount: 2, difficulty: "easy", minMinutes: 1, maxMinutes: 1,
      availableControls: ["sedate"], seed: 105
    });
    card = sent.offer.cards[0];
    sessionId = sent.sessionId;
    await first.clickCard(0);
    await first.waitFor(() => first.tarotRecord()?.payload?.phase === "active", "active record");
    snapshot = first.snapshot();
    first.stop();
  } catch (error) {
    first.stop();
    throw error;
  }

  const offline = createEnv({ initial: snapshot, now: first.clock.now + 61000, skipRelationship: true });
  try {
    await offline.puppet.restorePersistedCommands();
    const record = offline.tarotRecord();
    assert.equal(record.enabled, false);
    assert.equal(record.status, "disabled");
    assert.equal(record.payload.phase, "expired");
    assert.equal(record.payload.outcome, "expired");
    assert.equal(record.payload.sessionId, sessionId);
    assert.equal(record.payload.selectedCardId, card.id);
    assert.deepEqual(plain(record.payload.restored), ["sedate"]);
    assert.deepEqual(plain(record.payload.skipped), []);
    assert.deepEqual(plain(record.payload.restoreFailures), []);
    assert.equal(offline.runtime.has("sedate"), false);
    assert.equal(offline.controlRecord("sedate").enabled, false);
    assert.equal(offline.controlRecord("sedate").revision, 2);
    assertNoOverlay(offline);
    assert.equal(offline.chipText().includes("remaining"), false);
    await offline.advance(5000);
    assert.equal(offline.chip(), null);
    assert.equal(offline.clock.pending().length, 0);
    offline.stop();
  } catch (error) {
    offline.stop();
    throw error;
  }

  // Offer that expired while offline.
  const offered = createEnv();
  let offerSnapshot = null;
  try {
    const sent = await offered.sendOffer({
      cardCount: 2, difficulty: "medium", minMinutes: 1,
      availableControls: ["sedate", "words"], seed: 107
    });
    sessionId = sent.sessionId;
    offerSnapshot = offered.snapshot();
    offered.stop();
  } catch (error) {
    offered.stop();
    throw error;
  }

  const expiredOffer = createEnv({
    initial: offerSnapshot,
    now: offered.clock.now + offered.window.PuppetClientTarotCardsShared.OFFER_TTL_MS + 1,
    skipRelationship: true
  });
  try {
    await expiredOffer.puppet.restorePersistedCommands();
    const record = expiredOffer.tarotRecord();
    assert.equal(record.enabled, false);
    assert.equal(record.status, "disabled");
    assert.equal(record.payload.phase, "expired");
    assert.equal(record.payload.outcome, "expired");
    assert.equal(record.payload.sessionId, sessionId);
    assert.deepEqual(plain(record.payload.restored), []);
    assert.deepEqual(plain(record.payload.skipped), []);
    assertNoOverlay(expiredOffer);
    assert.equal(expiredOffer.chip(), null);
    assert.equal(expiredOffer.runtime.size, 0);
    assert.equal(expiredOffer.clock.pending().length, 0);
    expiredOffer.stop();
  } catch (error) {
    expiredOffer.stop();
    throw error;
  }
});

test("corrupt persisted Tarot state fails closed during restore", async () => {
  const first = createEnv();
  let snapshot = null;
  try {
    const record = first.Controls.createRecord({
      controlId: "tarot-cards",
      enabled: true,
      puppetAccountId: "1",
      puppeteerAccountId: "2",
      relationshipId: first.relationshipId,
      revision: 1,
      updatedAt: first.clock.now,
      updatedBy: "2",
      source: "puppeteer",
      status: "active",
      payload: { phase: "active", sessionId: "tc-corrupt-0001" },
      applied: true,
      appliedAt: first.clock.now,
      lastError: null,
      operationId: "corrupt-op-1"
    });
    first.store.saveImposedControl(record);
    snapshot = first.snapshot();
    first.stop();
  } catch (error) {
    first.stop();
    throw error;
  }

  const restored = createEnv({ initial: snapshot, skipRelationship: true });
  try {
    await restored.puppet.restorePersistedCommands();
    const record = restored.tarotRecord();
    assert.equal(record.enabled, false);
    assert.equal(record.status, "disabled");
    assert.equal(record.revision, 2);
    assert.equal(record.payload.phase, "failed");
    assert.equal(record.payload.outcome, "failed");
    assert.equal(record.payload.sessionId, "tc-invalid-00000000");
    assert.equal(record.payload.failures.length, 1);
    assert.equal(record.payload.failures[0].controlId, "tarot-cards");
    assert.ok(record.payload.failures[0].message.includes("invalid"));
    assert.deepEqual(plain(record.payload.restored), []);
    assertNoOverlay(restored);
    assert.equal(restored.chip(), null);
    assert.equal(restored.runtime.size, 0);
    restored.stop();
  } catch (error) {
    restored.stop();
    throw error;
  }
});

test("release reset clear-restore aborts the active session without restoring owned baselines", async () => {
  const env = createEnv();
  try {
    const docListenersBefore = env.doc.listenerCount("visibilitychange");
    const baselineSedate = { blockSelfEscape: true, blockTyingOthers: false, blockCommunication: true };
    env.seedControl("sedate", baselineSedate, true);
    const { offer } = await env.sendOffer({
      cardCount: 2, difficulty: "easy", minMinutes: 1,
      availableControls: ["sedate"], seed: 123
    });
    const card = offer.cards[0];
    await env.clickCard(0);
    await env.waitFor(() => env.tarotRecord()?.payload?.phase === "active", "active record");
    await env.advance(1400);
    assertNoOverlay(env);
    assert.ok(env.chipText().includes("remaining"));
    assert.equal(setCalls(env, "sedate").length, 1);

    const changed = await env.puppet.resetPuppetControls("2");
    assert.equal(changed, true);
    assert.equal(setCalls(env, "sedate").length, 1, "release reset does not restore the old baseline");
    assert.deepEqual(setCalls(env, "sedate")[0].payload, plain(card.controls[0].payload));
    assert.equal(env.runtime.size, 0);
    assertNoOverlay(env, "release reset overlay");
    assert.equal(env.chip(), null);
    assert.equal(env.clock.pending().length, 0);
    assert.equal(env.doc.listenerCount("visibilitychange"), docListenersBefore,
      "Tarot visibility listener is removed on release reset");
    env.stop();
  } catch (error) {
    env.stop();
    throw error;
  }
});

test("role-swap clear with isRestore:true aborts the session without restoring owned baselines", async () => {
  const env = createEnv();
  try {
    const docListenersBefore = env.doc.listenerCount("visibilitychange");
    const baselineSedate = { blockSelfEscape: true, blockTyingOthers: true, blockCommunication: false };
    env.seedControl("sedate", baselineSedate, true);
    const { offer } = await env.sendOffer({
      cardCount: 2, difficulty: "easy", minMinutes: 1,
      availableControls: ["sedate"], seed: 121
    });
    const card = offer.cards[0];
    await env.clickCard(0);
    await env.waitFor(() => env.tarotRecord()?.payload?.phase === "active", "active record");
    await env.advance(1400);
    assertNoOverlay(env);
    assert.ok(env.chipText().includes("remaining"));
    assert.equal(env.doc.listenerCount("visibilitychange"), docListenersBefore + 1,
      "active session adds its visibility listener");
    assert.equal(setCalls(env, "sedate").length, 1);
    assert.deepEqual(setCalls(env, "sedate")[0].payload, plain(card.controls[0].payload));

    const result = await env.puppet.resetControlsForRoleSwap({
      previousPuppeteerId: "2", transactionId: "tx-tarot-1", reason: "role-swap"
    });
    assert.equal(result.ok, true, JSON.stringify(result.failed));
    assert.equal(result.persisted, true);
    assert.equal(setCalls(env, "sedate").length, 1, "no baseline restore set call is made");
    assert.deepEqual(setCalls(env, "sedate")[0].payload, plain(card.controls[0].payload),
      "the only set call remains the original card application");
    assert.equal(env.calls.some(call => call.isRestore === true && call.controlId === "sedate" && call.action === "set"),
      false, "Tarot clear-restore never replays the previous sedate baseline");
    assert.equal(env.runtime.size, 0);
    const tarot = env.tarotRecord();
    assert.equal(tarot.enabled, false);
    assert.equal(tarot.status, "disabled");
    assert.deepEqual(plain(tarot.payload), {}, "role swap writes its own clear tombstone");
    const sedate = env.controlRecord("sedate");
    assert.equal(sedate.enabled, false);
    assert.deepEqual(plain(sedate.payload), {});
    assertNoOverlay(env);
    assert.equal(env.chip(), null);
    assert.equal(env.clock.pending().length, 0);
    assert.equal(env.doc.listenerCount("visibilitychange"), docListenersBefore,
      "Tarot visibility listener is removed (Storage keepalive listener remains)");
    env.stop();
  } catch (error) {
    env.stop();
    throw error;
  }
});
