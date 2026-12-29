"use strict";

// Real-handler integration tests for Tarot Cards ownership and timers.
// Unlike the focused Tarot lifecycle tests, this suite loads the real
// Blindness executor, the real Interface Control coordinator plus its three
// controllers and the real Sedate executor in the same VM as Tarot Cards,
// Puppet-Core, Control-State and Storage. It covers live Puppeteer adjustments
// made through the existing control commands while a Tarot timer is active.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const plain = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

const SEDATE_DEFAULT = Object.freeze({ blockSelfEscape: false, blockTyingOthers: false, blockCommunication: false });
const BLINDNESS_BASELINE = Object.freeze({
  blurEnabled: true, blackoutEnabled: false,
  blurCoverage: "room", blackoutCoverage: "room",
  blurStrength: 30, blackoutOpacity: 40
});
const INTERFACE_BASELINE = Object.freeze({
  blockLeaving: true, blockWardrobe: false,
  blockPlayerInteraction: false, blockSelf: false
});
const SEDATE_ADJUSTED = Object.freeze({
  blockSelfEscape: false, blockTyingOthers: true, blockCommunication: false
});
const INTERFACE_ADJUSTED = Object.freeze({
  blockLeaving: false, blockWardrobe: false,
  blockPlayerInteraction: true, blockSelf: false
});
const CARD_CONTROLS = Object.freeze([
  Object.freeze({
    controlId: "sedate",
    payload: Object.freeze({ blockSelfEscape: true, blockTyingOthers: true, blockCommunication: true }),
    severity: 3
  }),
  Object.freeze({
    controlId: "interface-control",
    payload: Object.freeze({ blockLeaving: false, blockWardrobe: true, blockPlayerInteraction: true, blockSelf: false }),
    severity: 3
  }),
  Object.freeze({
    controlId: "blindness",
    payload: Object.freeze({
      blurEnabled: true, blackoutEnabled: true,
      blurCoverage: "both", blackoutCoverage: "both",
      blurStrength: 72, blackoutOpacity: 64
    }),
    severity: 3
  })
]);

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
      contains: name => String(this.className || "").split(/\s+/).includes(name),
      toggle: (name, force) => {
        const has = this.classList.contains(name);
        const next = force === undefined ? !has : force === true;
        if (next) this.classList.add(name);
        else this.classList.remove(name);
        return next;
      }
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
  removeAttribute(name) { delete this.attributes[String(name)]; }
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
  focus() {
    if (this.ownerDocument && typeof this.ownerDocument === "object") {
      this.ownerDocument.activeElement = this;
    }
  }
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

function createDocument() {
  const listeners = Object.create(null);
  const doc = {
    listeners,
    head: null, body: null, documentElement: null,
    activeElement: null,
    hidden: false,
    visibilityState: "visible",
    createElement(tag) { return new FakeElement(tag, doc); },
    createElementNS(_ns, tag) { return new FakeElement(tag, doc); },
    getElementById(id) {
      return findAll([doc.documentElement, doc.head, doc.body], node => node.id === id)[0] || null;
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
  doc.documentElement = new FakeElement("html", doc);
  doc.head = new FakeElement("head", doc);
  doc.body = new FakeElement("body", doc);
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);
  for (const id of ["chat-room-menu-Exit", "chat-room-menu-Dress"]) {
    const button = new FakeElement("button", doc);
    button.id = id;
    doc.body.appendChild(button);
  }
  return doc;
}

function createClock(startAt) {
  let now = startAt;
  let nextId = 1;
  const timers = new Map();
  return {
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
}

function timerSignature(clock) {
  return clock.pending()
    .map(timer => ({ at: timer.at, every: timer.every }))
    .sort((left, right) => (left.at - right.at) || (Number(left.every) - Number(right.every)));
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
  const player = { MemberNumber: Number(ownId), Name: "Puppet", ExtensionSettings: {} };
  const logs = { warn: [], error: [], info: [] };
  const silentConsole = {
    info() {}, log() {},
    warn(...args) { logs.warn.push(args.map(String).join(" ")); },
    error(...args) { logs.error.push(args.map(String).join(" ")); }
  };
  const fakeSetTimeout = (fn, delay) => clock.setTimeout(fn, delay);
  const fakeSetInterval = (fn, delay) => clock.setInterval(fn, delay);
  const fakeClear = id => clock.clear(id);

  // Real Mod SDK hook registry for the Interface Control controllers and
  // Sedate. Registration order and removal mirror the game's hook API.
  const hooks = new Map();
  let hookSequence = 0;
  function hookFunction(name, priority, callback) {
    const entry = { callback, priority: Number(priority) || 0, id: ++hookSequence };
    const list = hooks.get(name) || [];
    list.push(entry);
    hooks.set(name, list);
    return () => {
      const active = hooks.get(name);
      if (!active) return;
      const index = active.indexOf(entry);
      if (index >= 0) active.splice(index, 1);
      if (!active.length) hooks.delete(name);
    };
  }
  function hookCount(name) { return (hooks.get(name) || []).length; }
  function totalActiveHooks() {
    let total = 0;
    for (const list of hooks.values()) total += list.length;
    return total;
  }
  function callHook(name, args) {
    const list = (hooks.get(name) || []).slice()
      .sort((left, right) => (right.priority - left.priority) || (left.id - right.id));
    const dispatch = index => {
      if (index >= list.length) return "NEXT_UNHANDLED";
      const entry = list[index];
      return entry.callback(args, () => dispatch(index + 1));
    };
    return list.length ? dispatch(0) : "NO_HOOK";
  }

  const winListeners = Object.create(null);
  const window = {
    console: silentConsole,
    Player: player,
    document: doc,
    localStorage: { getItem: () => null },
    innerWidth: 1280,
    innerHeight: 720,
    CurrentScreen: "ChatRoom",
    DialogMenuButton: [],
    DialogMenuMapping: { items: { clickStatusCallbacks: {} } },
    PuppetClientAccountStore: null,
    PuppetClientModSDK: { api: { hookFunction } },
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClear,
    setInterval: fakeSetInterval,
    clearInterval: fakeClear,
    ServerPlayerExtensionSettingsSync() {},
    ServerSend() {},
    queueMicrotask(fn) { Promise.resolve().then(fn); },
    addEventListener(type, handler) {
      if (typeof handler === "function") (winListeners[type] ||= []).push(handler);
    },
    removeEventListener(type, handler) {
      if (!winListeners[type]) return;
      winListeners[type] = winListeners[type].filter(item => item !== handler);
    },
    windowListenerCount(type) { return (winListeners[type] || []).length; }
  };
  window.window = window;
  const context = vm.createContext({
    window, console: silentConsole, document: doc,
    Date: FakeDate, Math, JSON, Object, Array, Number, String, Boolean, Set, Map, Promise, Error,
    TypeError, RangeError,
    setTimeout: fakeSetTimeout, clearTimeout: fakeClear,
    setInterval: fakeSetInterval, clearInterval: fakeClear,
    queueMicrotask: window.queueMicrotask
  });
  const load = relative => vm.runInContext(read(relative), context, { filename: relative });
  for (const file of [
    "Core/Control-State.js", "Core/Storage.js", "Core/Layers.js",
    "Features/Blindness-Timer.js", "Core/Puppet-Core.js"
  ]) load(file);

  const store = window.PuppetClientStorage.create(ownId);
  window.PuppetClientAccountStore = store;
  const Controls = window.PuppetClientControls;
  const relationship = store.getRelationshipRecord();
  relationship.parent = { memberNumber: puppeteerId, bondId: "bond:tarot-integration" };
  store.saveRelationshipRecord(relationship);
  const relation = Controls.imposedRelationshipFor(store, puppeteerId, ownId);
  assert.equal(relation.ok, true, "test relationship must be valid");
  const relationshipId = relation.relationshipId;

  let subscriber = null;
  const sent = [];
  const transport = {
    subscribe(fn) { subscriber = fn; return () => { if (subscriber === fn) subscriber = null; }; },
    send(packet) { sent.push(plain(packet)); return true; }
  };
  const puppet = window.PuppetClientPuppetCore.create({
    id: ownId,
    authorizePuppeteer: id => String(id) === puppeteerId
  });
  puppet.attachTransport(transport);

  window.PuppetClientPuppetFeatures = {
    modules: [],
    registerModule(definition) { this.modules.push(definition); }
  };
  for (const file of [
    "Features/Interface-Control-Shared.js",
    "Features/Interface-Control-Marker.js",
    "Features/Executors/Interface-Control-Leaving.js",
    "Features/Executors/Interface-Control-Wardrobe.js",
    "Features/Executors/Interface-Control-Interaction.js",
    "Features/Executors/Interface-Control.js",
    "Features/Executors/Sedate.js",
    "Features/Executors/Blindness.js",
    "Features/Tarot-Cards-Shared.js",
    "Features/Tarot-Cards-Overlay.js",
    "Features/Executors/Tarot-Cards.js"
  ]) load(file);

  let stopped = false;
  const env = {
    window, doc, player, store, puppet, sent, logs, clock, relationshipId, Controls,
    requestCounter: 0, sessionCounter: 0, cleanups: [],
    hookCount, totalActiveHooks, callHook,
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
    inject(fields) {
      assert.ok(subscriber, "transport must be attached");
      subscriber({
        protocol: "PUPPET/1", version: 1, kind: "command",
        to: ownId, sentAt: clock.now, ...fields
      });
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
    byId(id) { return doc.getElementById(id); },
    overlayRoot() { return findAll([doc.body], node => hasClass(node, "pc-tarot-overlay"))[0] || null; },
    overlayCards() { return findAll([doc.body], node => hasClass(node, "pc-tarot-card")); },
    chip() { return doc.getElementById("pc-tarot-chip"); },
    chipText() {
      const node = doc.getElementById("pc-tarot-chip");
      if (!node) return "";
      return findAll([node], item => hasClass(item, "pc-tarot-chip__text"))
        .map(item => item.textContent).join("");
    },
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
    lastPresence() { return sent.filter(packet => packet.kind === "presence").pop() || null; },
    nextSessionId() { return "tc-int-" + String(++env.sessionCounter).padStart(8, "0"); },
    async manualSet(controlId, payload) {
      return env.send({
        from: puppeteerId, command: controlId + ".set", feature: controlId, payload: plain(payload)
      });
    },
    async sendCardOffer(cardSpecs, difficulty = "extreme") {
      const cards = cardSpecs.map((spec, index) => ({
        id: "card-" + (index + 1),
        title: spec.title || ["The Tower", "The Star"][index] || "The Moon",
        durationMs: spec.durationMs || 60000,
        controls: spec.controls.map(entry => plain(entry))
      }));
      const minutes = cards.map(card => card.durationMs / 60000);
      const payload = {
        phase: "offer", sessionId: env.nextSessionId(), difficulty,
        cardCount: cards.length,
        minMinutes: Math.min(...minutes), maxMinutes: Math.max(...minutes),
        cards
      };
      const shared = window.PuppetClientTarotCardsShared;
      const checked = shared.validateCommandPayload(payload);
      assert.equal(checked.ok, true, "offer must validate: " + JSON.stringify(checked.errors));
      const reply = await env.send({
        from: puppeteerId, command: "tarot-cards.set", feature: "tarot-cards", payload
      });
      assert.equal(reply.status, "ok", JSON.stringify(reply.error));
      return { sessionId: payload.sessionId, reply, cards };
    },
    async endSession(sessionId) {
      return env.send({
        from: puppeteerId, command: "tarot-cards.set", feature: "tarot-cards",
        payload: { phase: "end", sessionId }
      });
    },
    stop() {
      if (stopped) return;
      stopped = true;
      for (const cleanup of env.cleanups) { try { cleanup?.(); } catch {} }
      try { puppet.stop(); } catch {}
    }
  };

  env.cleanups = window.PuppetClientPuppetFeatures.modules.map(module => module.register(puppet));
  return env;
}

function assertNoErrors(env) {
  assert.deepEqual(env.logs.error, [], "no executor errors were logged");
}

test("real Blindness, Interface Control and Sedate handlers keep the Tarot timer stable across a live adjustment and restore only untouched controls on early END", async () => {
  const env = createEnv();
  try {
    // Seed real-handler baselines through the normal Puppeteer command path.
    const baselineBlindReply = await env.manualSet("blindness", BLINDNESS_BASELINE);
    assert.equal(baselineBlindReply.status, "ok", JSON.stringify(baselineBlindReply.error));
    const baselineInterfaceReply = await env.manualSet("interface-control", INTERFACE_BASELINE);
    assert.equal(baselineInterfaceReply.status, "ok", JSON.stringify(baselineInterfaceReply.error));
    const baselineBlindRecord = plain(env.controlRecord("blindness"));
    const baselineInterfaceRecord = plain(env.controlRecord("interface-control"));
    assert.equal(baselineBlindRecord.enabled, true);
    assert.equal(baselineInterfaceRecord.enabled, true);
    assert.equal(env.byId("pc-blindness-blur").style.display, "block");
    assert.equal(env.byId("pc-blindness-blackout").style.display, "none");
    assert.ok(env.hookCount("ChatRoomCanLeave") > 0, "baseline Block Leaving installs the real Leaving hooks");
    assert.equal(env.byId("chat-room-menu-Exit").getAttribute("data-pc-interface-blocked"), "true");

    const { sessionId } = await env.sendCardOffer([
      { title: "The Tower", controls: CARD_CONTROLS },
      { title: "The Star", controls: CARD_CONTROLS }
    ]);
    await env.clickCard(0);
    await env.waitFor(() => env.tarotRecord()?.payload?.phase === "active", "active Tarot session");
    const active = plain(env.tarotRecord());
    const startedAt = active.payload.startedAt;
    const deadlineAt = active.payload.deadlineAt;
    assert.equal(active.enabled, true);
    assert.equal(startedAt, env.clock.now);
    assert.equal(deadlineAt, startedAt + 60000);

    // The real executors received and applied the exact displayed card payloads.
    const appliedById = new Map(active.payload.applied.map(entry => [entry.controlId, entry]));
    assert.deepEqual([...appliedById.keys()], ["sedate", "interface-control", "blindness"]);
    for (const entry of CARD_CONTROLS) {
      assert.deepEqual(appliedById.get(entry.controlId).payload, entry.payload);
    }

    const liveSedate = plain(env.controlRecord("sedate"));
    assert.equal(liveSedate.enabled, true);
    assert.deepEqual(liveSedate.payload, CARD_CONTROLS[0].payload);
    assert.equal(env.window.PuppetClientSedateIntegration.isCommunicationBlocked(), true);
    assert.equal(env.callHook("ChatRoomSendWhisper", ["hello"]), true,
      "the real Sedate hook blocks outgoing speech for the Tarot card");

    const liveInterface = plain(env.controlRecord("interface-control"));
    assert.equal(liveInterface.enabled, true);
    assert.deepEqual(liveInterface.payload, CARD_CONTROLS[1].payload);
    assert.equal(env.hookCount("ChatRoomCanLeave"), 0, "Block Leaving hooks are removed by the card");
    assert.ok(env.hookCount("Player.CanChangeClothesOn") > 0, "real Block Wardrobe hooks are installed");
    assert.ok(env.hookCount("ChatRoomFocusCharacter") > 0, "real Block Player Interaction hooks are installed");
    assert.equal(env.callHook("Player.CanChangeClothesOn", [env.player]), false);

    const liveBlindness = plain(env.controlRecord("blindness"));
    assert.equal(liveBlindness.enabled, true);
    assert.equal(liveBlindness.payload.blurStrength, 72);
    assert.equal(liveBlindness.payload.blackoutOpacity, 64);
    assert.equal(env.byId("pc-blindness-blur").style.display, "block");
    assert.equal(env.byId("pc-blindness-blackout").style.display, "block");

    // Let the overlay finish its applied transition and close. Only the single
    // Tarot ticker and the single expiry timeout may remain.
    await env.advance(1400);
    assert.equal(env.overlayRoot(), null);
    const timersBefore = timerSignature(env.clock);
    assert.equal(timersBefore.filter(timer => timer.every === 1000).length, 1);
    assert.equal(timersBefore.filter(timer => timer.every === null).length, 1);
    assert.equal(timersBefore.find(timer => timer.every === null).at, deadlineAt);

    // Adjust a Tarot-owned control through the existing feature command.
    const adjustReply = await env.manualSet("sedate", SEDATE_ADJUSTED);
    assert.equal(adjustReply.status, "ok", JSON.stringify(adjustReply.error));
    const adjustedSedate = plain(env.controlRecord("sedate"));
    assert.equal(adjustedSedate.enabled, true);
    assert.equal(adjustedSedate.revision, liveSedate.revision + 1);
    assert.deepEqual(adjustedSedate.payload, SEDATE_ADJUSTED);
    assert.equal(env.window.PuppetClientSedateIntegration.isCommunicationBlocked(), false);
    assert.equal(env.callHook("ChatRoomSendWhisper", ["hello"]), "NEXT_UNHANDLED",
      "unblocked speech falls through the real Sedate hook");
    assert.equal(env.callHook("DialogMenuMapping.items._ClickButton",
      [null, { IsPlayer: () => false, MemberNumber: 99 }, null, null]), false,
    "the adjusted Sedate still blocks tying others");

    // The Tarot session stays active with the same card, deadline and timers.
    const afterAdjust = plain(env.tarotRecord());
    assert.equal(afterAdjust.revision, active.revision, "manual adjustment does not rewrite the Tarot record");
    assert.equal(afterAdjust.payload.phase, "active");
    assert.equal(afterAdjust.payload.selectedCardId, active.payload.selectedCardId);
    assert.equal(afterAdjust.payload.startedAt, startedAt);
    assert.equal(afterAdjust.payload.deadlineAt, deadlineAt);
    assert.deepEqual(afterAdjust.payload.applied, active.payload.applied);
    assert.deepEqual(timerSignature(env.clock), timersBefore,
      "manual adjustment does not reset, replace or duplicate Tarot timers");
    await env.advance(10000);
    assert.equal(env.chipText(), "Tarot Cards — 00:49 remaining",
      "the countdown continues from the original activation time");
    assert.equal(env.clock.pending().filter(timer => timer.every === 1000).length, 1);

    // Early END: untouched controls restore through their real executors, the
    // adjusted control is skipped and stays under its newer Puppeteer state.
    const endReply = await env.endSession(sessionId);
    assert.equal(endReply.status, "ok", JSON.stringify(endReply.error));
    const summary = plain(endReply.result);
    assert.equal(summary.phase, "ended");
    assert.equal(summary.outcome, "ended");
    assert.deepEqual(summary.restored.slice().sort(), ["blindness", "interface-control"]);
    assert.deepEqual(summary.skipped, [{ controlId: "sedate", reason: "changed" }]);
    assert.deepEqual(summary.restoreFailures, []);

    const restoredBlindness = plain(env.controlRecord("blindness"));
    assert.equal(restoredBlindness.enabled, true);
    assert.equal(restoredBlindness.revision, baselineBlindRecord.revision + 2);
    assert.deepEqual(restoredBlindness.payload, baselineBlindRecord.payload,
      "the real blindness record is restored exactly to its baseline");
    assert.equal(env.byId("pc-blindness-blur").style.display, "block");
    assert.equal(env.byId("pc-blindness-blackout").style.display, "none");
    assert.equal(env.byId("pc-blindness-blur").style.width, "640px",
      "the real blindness executor re-rendered the restored room-wide blur");
    assert.equal(env.byId("pc-blindness-blur").style.left, "0px");

    const restoredInterface = plain(env.controlRecord("interface-control"));
    assert.equal(restoredInterface.enabled, true);
    assert.equal(restoredInterface.revision, baselineInterfaceRecord.revision + 2);
    assert.deepEqual(restoredInterface.payload, baselineInterfaceRecord.payload);
    assert.ok(env.hookCount("ChatRoomCanLeave") > 0, "baseline Leaving hooks return");
    assert.equal(env.hookCount("Player.CanChangeClothesOn"), 0, "card Wardrobe hooks are removed");
    assert.equal(env.hookCount("ChatRoomFocusCharacter"), 0, "card Interaction hooks are removed");
    assert.equal(env.callHook("ChatRoomCanLeave", []), false,
      "the restored Leaving baseline blocks again through the real hook");
    assert.equal(env.byId("chat-room-menu-Exit").getAttribute("data-pc-interface-blocked"), "true");
    assert.equal(env.byId("chat-room-menu-Dress").getAttribute("data-pc-interface-blocked"), null);

    const keptSedate = plain(env.controlRecord("sedate"));
    assert.equal(keptSedate.revision, adjustedSedate.revision, "newer Sedate adjustment is not overwritten");
    assert.equal(keptSedate.operationId, adjustedSedate.operationId);
    assert.deepEqual(keptSedate.payload, SEDATE_ADJUSTED);
    assert.equal(env.window.PuppetClientSedateIntegration.isCommunicationBlocked(), false);

    const terminal = plain(env.tarotRecord());
    assert.equal(terminal.enabled, false);
    assert.equal(terminal.status, "disabled");
    assert.equal(terminal.payload.phase, "ended");
    assert.ok(env.chipText().includes("1 adjusted kept"));
    assert.equal(env.clock.pending().every(timer => timer.every === null), true,
      "active countdown timers are stopped after early END");
    await env.advance(5001);
    assert.equal(env.chip(), null);
    assert.equal(env.clock.pending().length, 0);
    assertNoErrors(env);

    env.stop();
    assert.equal(env.totalActiveHooks(), 0, "executor cleanup removes every real hook");
  } finally {
    env.stop();
  }
});

test("natural expiry with real handlers restores untouched baselines, preserves a live-adjusted control and clears Tarot timers", async () => {
  const env = createEnv();
  try {
    const baselineReply = await env.manualSet("blindness", BLINDNESS_BASELINE);
    assert.equal(baselineReply.status, "ok", JSON.stringify(baselineReply.error));
    const baselineBlindRecord = plain(env.controlRecord("blindness"));
    assert.equal(env.controlRecord("sedate"), null, "Sedate starts without a baseline");
    assert.equal(env.controlRecord("interface-control"), null, "Interface Control starts without a baseline");

    const { sessionId } = await env.sendCardOffer([
      { title: "The Tower", controls: CARD_CONTROLS },
      { title: "The Star", controls: CARD_CONTROLS }
    ]);
    await env.clickCard(0);
    await env.waitFor(() => env.tarotRecord()?.payload?.phase === "active", "active Tarot session");
    const active = plain(env.tarotRecord());
    assert.equal(active.payload.startedAt, env.clock.now);
    const deadlineAt = active.payload.deadlineAt;
    assert.equal(deadlineAt, active.payload.startedAt + 60000);
    assert.equal(env.clock.timers.size >= 2, true);

    await env.advance(1400);
    assert.equal(env.overlayRoot(), null);
    const timersBefore = timerSignature(env.clock);
    assert.equal(timersBefore.filter(timer => timer.every === 1000).length, 1);
    assert.equal(timersBefore.find(timer => timer.every === null).at, deadlineAt);

    // Live adjustment through the normal Interface Control command.
    const adjustReply = await env.manualSet("interface-control", INTERFACE_ADJUSTED);
    assert.equal(adjustReply.status, "ok", JSON.stringify(adjustReply.error));
    const adjustedInterface = plain(env.controlRecord("interface-control"));
    assert.equal(adjustedInterface.enabled, true);
    assert.deepEqual(adjustedInterface.payload, INTERFACE_ADJUSTED);
    assert.equal(env.hookCount("ChatRoomCanLeave"), 0);
    assert.equal(env.hookCount("Player.CanChangeClothesOn"), 0);
    assert.ok(env.hookCount("ChatRoomFocusCharacter") > 0);
    assert.equal(env.callHook("ChatRoomFocusCharacter", [{ MemberNumber: 99, IsPlayer: () => false }]), undefined,
      "the adjusted real Interaction hooks block other characters");
    assert.equal(env.byId("chat-room-menu-Dress").getAttribute("data-pc-interface-blocked"), null);

    const afterAdjust = plain(env.tarotRecord());
    assert.equal(afterAdjust.revision, active.revision);
    assert.equal(afterAdjust.payload.phase, "active");
    assert.equal(afterAdjust.payload.startedAt, active.payload.startedAt);
    assert.equal(afterAdjust.payload.deadlineAt, deadlineAt);
    assert.deepEqual(timerSignature(env.clock), timersBefore,
      "live adjustment leaves the Tarot ticker and expiry deadline untouched");

    // Reach the original Tarot deadline without any early END.
    const remainingMs = deadlineAt - env.clock.now;
    assert.ok(remainingMs > 0);
    await env.advance(remainingMs);
    await env.waitFor(() => env.tarotRecord()?.payload?.phase === "expired", "natural Tarot expiry");
    const terminal = plain(env.tarotRecord());
    assert.equal(terminal.enabled, false);
    assert.equal(terminal.status, "disabled");
    assert.equal(terminal.payload.outcome, "expired");
    assert.equal(terminal.payload.sessionId, sessionId);
    assert.deepEqual(terminal.payload.restored.slice().sort(), ["blindness", "sedate"]);
    assert.deepEqual(terminal.payload.skipped, [{ controlId: "interface-control", reason: "changed" }]);
    assert.deepEqual(terminal.payload.restoreFailures, []);

    // Blindness was untouched and returns to its pre-existing real overlay.
    const restoredBlindness = plain(env.controlRecord("blindness"));
    assert.equal(restoredBlindness.enabled, true);
    assert.equal(restoredBlindness.revision, baselineBlindRecord.revision + 2);
    assert.deepEqual(restoredBlindness.payload, baselineBlindRecord.payload);
    assert.equal(env.byId("pc-blindness-blur").style.display, "block");
    assert.equal(env.byId("pc-blindness-blackout").style.display, "none");
    assert.equal(env.byId("pc-blindness-blur").style.width, "640px");

    // Sedate had no baseline and the real executor has no clear command, so
    // Tarot falls back to its real default (all restrictions off).
    const restoredSedate = plain(env.controlRecord("sedate"));
    assert.equal(restoredSedate.enabled, false);
    assert.equal(restoredSedate.status, "disabled");
    assert.equal(restoredSedate.revision, 2);
    assert.deepEqual(restoredSedate.payload, SEDATE_DEFAULT);
    assert.equal(env.window.PuppetClientSedateIntegration.isCommunicationBlocked(), false);
    assert.equal(env.callHook("ChatRoomSendWhisper", ["hello"]), "NEXT_UNHANDLED");
    assert.equal(env.callHook("DialogMenuMapping.items._ClickButton",
      [null, { IsPlayer: () => false, MemberNumber: 99 }, null, null]), "NEXT_UNHANDLED");

    // The adjusted Interface Control value is preserved with its real hooks.
    const keptInterface = plain(env.controlRecord("interface-control"));
    assert.equal(keptInterface.enabled, true);
    assert.equal(keptInterface.revision, adjustedInterface.revision);
    assert.equal(keptInterface.operationId, adjustedInterface.operationId);
    assert.deepEqual(keptInterface.payload, INTERFACE_ADJUSTED);
    assert.equal(env.hookCount("ChatRoomCanLeave"), 0);
    assert.equal(env.hookCount("Player.CanChangeClothesOn"), 0);
    assert.ok(env.hookCount("ChatRoomFocusCharacter") > 0);

    assert.equal(env.overlayRoot(), null);
    assert.ok(env.chipText().includes("Tarot Card expired"));
    assert.ok(env.chipText().includes("1 adjusted kept"));
    const presence = env.lastPresence();
    assert.equal(presence.metadata.tarotCards.phase, "expired");
    assert.equal(presence.metadata.tarotCards.sessionId, sessionId);
    assert.equal(env.clock.pending().filter(timer => timer.every !== null).length, 0,
      "no countdown interval survives natural expiry");
    await env.advance(5001);
    assert.equal(env.chip(), null);
    assert.equal(env.clock.pending().length, 0);
    assertNoErrors(env);

    env.stop();
    assert.equal(env.totalActiveHooks(), 0, "executor cleanup removes every real hook");
  } finally {
    env.stop();
  }
});
