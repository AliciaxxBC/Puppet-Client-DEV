"use strict";

// Focused lifecycle refinement tests for the Tarot Cards executor.
// Uses the real shared model, Control-State, Storage, Puppet-Core and Tarot
// executor in a Node VM with an overlay stub and controllable control
// executors. Covers permission changes during activation, presence after
// authorization revocation, concurrent END requests during restoration and a
// clear command arriving while a card is still being applied.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const plain = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

const SEDATE_DEFAULT = { blockSelfEscape: false, blockTyingOthers: false, blockCommunication: false };
const WORDS_DEFAULT = { limit: 10 };

function createClock(startAt) {
  let now = startAt;
  let nextId = 1;
  const timers = new Map();
  return {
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
    pending() { return [...timers.values()]; }
  };
}

function deferred() {
  let resolve = null;
  let reject = null;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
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

  const doc = {
    listeners: Object.create(null),
    addEventListener(type, handler) {
      if (typeof handler === "function") (this.listeners[type] ||= []).push(handler);
    },
    removeEventListener(type, handler) {
      if (!this.listeners[type]) return;
      this.listeners[type] = this.listeners[type].filter(item => item !== handler);
    },
    listenerCount(type) { return (this.listeners[type] || []).length; }
  };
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
    TypeError, RangeError,
    setTimeout: fakeSetTimeout, clearTimeout: fakeClear,
    setInterval: fakeSetInterval, clearInterval: fakeClear
  });
  const load = relative => vm.runInContext(read(relative), context, { filename: relative });
  for (const file of ["Core/Control-State.js", "Core/Storage.js", "Core/Puppet-Core.js"]) load(file);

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

  const auth = { value: options.authorized !== false };
  let subscriber = null;
  const sent = [];
  const transport = {
    subscribe(fn) { subscriber = fn; return () => { if (subscriber === fn) subscriber = null; }; },
    send(packet) { sent.push(plain(packet)); return true; }
  };
  const puppet = window.PuppetClientPuppetCore.create({
    id: ownId,
    authorizePuppeteer: id => String(id) === puppeteerId && auth.value === true
  });
  puppet.attachTransport(transport);

  const env = {
    window, doc, player, store, puppet, sent, logs, clock, relationshipId, Controls,
    calls: [], runtime: new Map(), requestCounter: 0, sessionCounter: 0,
    beforeApply: null,
    beforeRestore: null,
    setAuthorized(value) { auth.value = value === true; },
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
    beginCommand(fields) {
      const requestId = fields.requestId || ("req-" + (++env.requestCounter));
      env.inject({ ...fields, requestId });
      return requestId;
    },
    responseFor(requestId) {
      return sent.filter(packet => packet.kind === "response" && packet.requestId === requestId).pop() || null;
    },
    async send(fields) {
      const requestId = env.beginCommand(fields);
      await env.waitFor(() => !!env.responseFor(requestId), "response " + requestId);
      return env.responseFor(requestId);
    },
    tarotRecord() { return store.getImposedControl(puppeteerId, "tarot-cards"); },
    controlRecord(controlId) { return store.getImposedControl(puppeteerId, controlId); },
    lastPresence() { return sent.filter(packet => packet.kind === "presence").pop() || null; },
    nextSessionId() { return "tc-ref-" + String(++env.sessionCounter).padStart(8, "0"); },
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
    async sendOffer(controlId = "sedate", seed = 101) {
      const shared = window.PuppetClientTarotCardsShared;
      const generated = shared.generateOffer({
        cardCount: 2, difficulty: "easy", minMinutes: 1, maxMinutes: 1,
        availableControls: [controlId], rng: shared.createSeededRng(seed)
      });
      assert.equal(generated.ok, true, "offer must generate");
      const sessionId = env.nextSessionId();
      const payload = { phase: "offer", sessionId, ...generated.offer };
      const reply = await env.send({
        from: puppeteerId, command: "tarot-cards.set", feature: "tarot-cards", payload
      });
      assert.equal(reply.status, "ok", JSON.stringify(reply.error));
      return { sessionId, payload, offer: generated.offer, reply };
    },
    async sendCustomOffer(cardSpecs, difficulty = "extreme") {
      const shared = window.PuppetClientTarotCardsShared;
      const cards = cardSpecs.map((spec, index) => ({
        id: "card-" + (index + 1),
        title: spec.title || ["The Lovers", "The Tower"][index],
        durationMs: 60000,
        controls: spec.controls.map(id => env.controlEntry(id))
      }));
      const sessionId = env.nextSessionId();
      const payload = {
        phase: "offer", sessionId, difficulty, cardCount: cards.length,
        minMinutes: 1, maxMinutes: 1, cards
      };
      const checked = shared.validateCommandPayload(payload);
      assert.equal(checked.ok, true, "custom offer must validate: " + JSON.stringify(checked.errors));
      const reply = await env.send({
        from: puppeteerId, command: "tarot-cards.set", feature: "tarot-cards", payload
      });
      assert.equal(reply.status, "ok", JSON.stringify(reply.error));
      return { sessionId, payload, offer: { difficulty, cardCount: cards.length, minMinutes: 1, maxMinutes: 1, cards } };
    },
    startSelection(indexOrId = 0) {
      const ctrl = activeOverlay;
      assert.ok(ctrl && !ctrl.closed, "overlay is open");
      const cards = ctrl.options.overlay.cards;
      const card = typeof indexOrId === "number" ? cards[indexOrId] : cards.find(item => item.id === indexOrId);
      assert.ok(card, "card exists for selection");
      return ctrl.options.onSelect(card.id);
    },
    async clickCard(indexOrId = 0) {
      const result = await env.startSelection(indexOrId);
      await env.flush(20);
      return result;
    },
    overlay() { return activeOverlay; },
    stop() {
      for (const cleanup of env.cleanups || []) { try { cleanup?.(); } catch {} }
      try { puppet.stop(); } catch {}
    }
  };

  const controlSpecs = {
    sedate: { defaultPayload: SEDATE_DEFAULT },
    words: { defaultPayload: WORDS_DEFAULT }
  };
  for (const [controlId, spec] of Object.entries(controlSpecs)) {
    puppet.registerCommand(controlId + ".set", (payload, ctx) => {
      env.calls.push({
        controlId, action: "set", payload: plain(payload),
        isRestore: ctx.isRestore === true, requestId: ctx.requestId
      });
      const complete = () => { env.runtime.set(controlId, plain(payload)); return plain(payload); };
      const hook = ctx.isRestore === true ? env.beforeRestore : env.beforeApply;
      if (typeof hook === "function") {
        const gate = hook(controlId, ctx);
        if (gate && typeof gate.then === "function") return gate.then(complete);
      }
      return complete();
    }, { controlId, action: "set", defaultPayload: plain(spec.defaultPayload) });
    puppet.registerCommand(controlId + ".clear", (_payload, ctx) => {
      env.calls.push({
        controlId, action: "clear", payload: {},
        isRestore: ctx.isRestore === true, requestId: ctx.requestId
      });
      const complete = () => { env.runtime.delete(controlId); return { cleared: true }; };
      if (ctx.isRestore === true && typeof env.beforeRestore === "function") {
        const gate = env.beforeRestore(controlId, ctx);
        if (gate && typeof gate.then === "function") return gate.then(complete);
      }
      return complete();
    }, { controlId, action: "clear" });
  }

  load("Features/Tarot-Cards-Shared.js");
  let activeOverlay = null;
  window.PuppetClientTarotOverlay = {
    mount(mountOptions) {
      if (activeOverlay && !activeOverlay.closed) activeOverlay.close();
      const controller = {
        closed: false,
        expiredMessage: null,
        options: mountOptions,
        close() {
          if (controller.closed) return;
          controller.closed = true;
          if (activeOverlay === controller) activeOverlay = null;
          try { mountOptions.onClosed?.(); } catch {}
        },
        showExpired(message) {
          controller.expiredMessage = message == null ? "" : String(message);
          controller.close();
        }
      };
      activeOverlay = controller;
      return controller;
    }
  };
  window.PuppetClientPuppetFeatures = {
    modules: [],
    registerModule(definition) { this.modules.push(definition); }
  };
  load("Features/Executors/Tarot-Cards.js");
  env.cleanups = window.PuppetClientPuppetFeatures.modules.map(module => module.register(puppet));
  return env;
}

function restoreCallsFor(env, controlId, action) {
  return env.calls.filter(call => call.controlId === controlId &&
    call.action === action && call.isRestore === true);
}

test("revoking authorization just before selection persists failure without announcing to the unauthorized peer", async () => {
  const env = createEnv();
  try {
    const { sessionId } = await env.sendOffer("sedate", 301);
    assert.equal(env.tarotRecord().payload.phase, "awaiting-selection");
    const presenceCount = env.sent.filter(packet => packet.kind === "presence").length;
    env.setAuthorized(false);
    const result = await env.clickCard(0);
    assert.equal(result.ok, false);
    assert.equal(result.expired, true);
    assert.match(result.error, /no longer authorized/i);
    const record = env.tarotRecord();
    assert.equal(record.enabled, false);
    assert.equal(record.status, "disabled");
    assert.equal(record.payload.phase, "failed");
    assert.equal(record.payload.outcome, "failed");
    assert.equal(record.payload.sessionId, sessionId);
    assert.ok(record.payload.failures.some(item => item.controlId === "tarot-cards" && /authorized/i.test(item.message)));
    assert.equal(env.runtime.size, 0, "no card control is applied");
    assert.equal(env.overlay(), null, "overlay closes after unauthorized cancellation");
    assert.equal(env.calls.some(call => call.controlId === "sedate"), false);
    assert.equal(env.sent.filter(packet => packet.kind === "presence").length, presenceCount,
      "Core refuses presence announcements to an unauthorized peer");
  } finally {
    env.stop();
  }
});

test("restoring an awaiting offer without authorization fails closed without mounting cards", async () => {
  const first = createEnv();
  let snapshot = null;
  let sessionId = null;
  try {
    const sent = await first.sendOffer("sedate", 303);
    sessionId = sent.sessionId;
    snapshot = plain(first.player.ExtensionSettings.PuppetClient);
  } finally {
    first.stop();
  }

  const restored = createEnv({ initial: snapshot, skipRelationship: true, authorized: false });
  try {
    await restored.puppet.restorePersistedCommands();
    const record = restored.tarotRecord();
    assert.equal(record.enabled, false);
    assert.equal(record.status, "disabled");
    assert.equal(record.payload.phase, "failed");
    assert.equal(record.payload.outcome, "failed");
    assert.equal(record.payload.sessionId, sessionId);
    assert.ok(record.payload.failures.some(item => item.controlId === "tarot-cards" && /authorized/i.test(item.message)));
    assert.equal(restored.runtime.size, 0);
    assert.equal(restored.overlay(), null, "no overlay is mounted for an unauthorized saved offer");
    assert.equal(restored.lastPresence(), null, "no presence is sent to an unauthorized peer");
    assert.equal(restored.clock.pending().length, 0, "no offer timer remains");
  } finally {
    restored.stop();
  }
});

test("authorization revoked during a later control rolls back the card instead of activating a partial result", async () => {
  const env = createEnv();
  try {
    const { sessionId } = await env.sendCustomOffer([
      { controls: ["sedate", "words"] },
      { controls: ["sedate", "words"] }
    ]);
    env.beforeApply = (controlId, ctx) => {
      // Revoke after pre-checks passed for the second control. Its apply must
      // fail closed, and the executor must roll back the first control rather
      // than activating the partial card.
      if (ctx.isRestore !== true && controlId === "words") env.setAuthorized(false);
      return undefined;
    };
    const result = await env.clickCard(0);
    assert.equal(result.ok, false);
    assert.match(result.error, /no longer authorized/i);
    assert.ok(Array.isArray(result.failures) && result.failures.some(line => /authorized/i.test(line)));
    const record = env.tarotRecord();
    assert.equal(record.enabled, false);
    assert.equal(record.status, "disabled");
    assert.equal(record.payload.phase, "failed");
    assert.equal(record.payload.outcome, "failed");
    assert.equal(record.payload.sessionId, sessionId);
    assert.ok(record.payload.failures.some(item => item.controlId === "tarot-cards" && /authorized/i.test(item.message)));
    assert.ok(record.payload.failures.some(item => item.controlId === "words"));
    assert.deepEqual(plain(record.payload.restored), ["sedate"], "the already-applied control is rolled back");
    assert.equal(env.runtime.has("sedate"), false, "rolled back control is no longer active");
    assert.equal(env.runtime.has("words"), false, "revoked control is not active");
    assert.equal(env.controlRecord("sedate")?.enabled, false);
    assert.equal(env.controlRecord("words"), null, "revoked control is not persisted as active");
    assert.equal(env.calls.filter(call => call.controlId === "words" && call.action === "set" && !call.isRestore).length, 1);
    assert.equal(restoreCallsFor(env, "sedate", "clear").length, 1, "the earlier applied control is rolled back");
    assert.deepEqual(plain(record.payload.restoreFailures), []);
    assert.equal(env.calls.some(call => call.controlId === "sedate" && call.action === "set" && call.isRestore === false), true);
    const expiryTimers = env.clock.pending().filter(timer => timer.every === 1000);
    assert.equal(expiryTimers.length, 0, "no active countdown ticker is started");
  } finally {
    env.stop();
  }
});

test("a second END request waits for an in-progress END restoration and shares one restore pass", async () => {
  const env = createEnv();
  try {
    const { sessionId, offer } = await env.sendOffer("sedate", 311);
    const card = offer.cards[0];
    await env.clickCard(0);
    await env.waitFor(() => env.tarotRecord()?.payload?.phase === "active", "active record");
    const active = env.tarotRecord();
    assert.equal(active.payload.selectedCardId, card.id);

    const gate = deferred();
    env.beforeRestore = (controlId, ctx) => {
      if (ctx.isRestore === true && controlId === "sedate") return gate.promise;
      return undefined;
    };

    const firstRequestId = env.beginCommand({
      from: "2", command: "tarot-cards.set", feature: "tarot-cards",
      payload: { phase: "end", sessionId }
    });
    await env.waitFor(() => restoreCallsFor(env, "sedate", "clear").length === 1, "first restore starts");
    assert.equal(env.responseFor(firstRequestId), null, "first END is waiting for restoration");

    const secondRequestId = env.beginCommand({
      from: "2", command: "tarot-cards.set", feature: "tarot-cards",
      payload: { phase: "end", sessionId }
    });
    await env.flush(60);
    assert.equal(env.responseFor(secondRequestId), null,
      "second END must wait for the existing restoration instead of returning early");
    assert.equal(env.tarotRecord().payload.phase, "active", "no terminal tombstone is written before restoration completes");

    gate.resolve();
    await env.waitFor(() => !!env.responseFor(firstRequestId) && !!env.responseFor(secondRequestId),
      "both END responses");
    const firstReply = env.responseFor(firstRequestId);
    const secondReply = env.responseFor(secondRequestId);
    assert.equal(firstReply.status, "ok", JSON.stringify(firstReply.error));
    assert.equal(secondReply.status, "ok", JSON.stringify(secondReply.error));
    for (const reply of [firstReply, secondReply]) {
      assert.equal(reply.result.phase, "ended");
      assert.equal(reply.result.outcome, "ended");
      assert.equal(reply.result.sessionId, sessionId);
      assert.equal(reply.result.selectedCardId, card.id);
      assert.deepEqual(plain(reply.result.restored), ["sedate"]);
    }
    assert.equal(restoreCallsFor(env, "sedate", "clear").length, 1, "only one restore pass runs");
    assert.equal(env.runtime.has("sedate"), false);
    const record = env.tarotRecord();
    assert.equal(record.enabled, false);
    assert.equal(record.status, "disabled");
    assert.equal(record.payload.phase, "ended");
    assert.equal(record.payload.outcome, "ended");
    assert.equal(env.clock.pending().filter(timer => timer.every === 1000).length, 0);
    assert.equal(env.clock.pending().filter(timer => timer.every === null).length, 0);
  } finally {
    env.stop();
  }
});

test("ending restores a disabled existing baseline to disabled instead of re-enabling its stale payload", async () => {
  const env = createEnv();
  try {
    const stalePayload = { blockSelfEscape: true, blockTyingOthers: true, blockCommunication: true };
    const seeded = env.Controls.createRecord({
      controlId: "sedate", enabled: false,
      puppetAccountId: "1", puppeteerAccountId: "2", relationshipId: env.relationshipId,
      revision: 1, updatedAt: env.clock.now, updatedBy: "2", source: "puppeteer",
      status: "disabled", payload: plain(stalePayload), applied: false, appliedAt: null,
      lastError: null, operationId: "seed-disabled-sedate"
    });
    env.store.saveImposedControl(seeded);
    assert.equal(env.controlRecord("sedate").enabled, false);

    const { sessionId, offer } = await env.sendOffer("sedate", 317);
    await env.clickCard(0);
    await env.waitFor(() => env.tarotRecord()?.payload?.phase === "active", "active record");
    assert.equal(env.controlRecord("sedate").enabled, true, "card applies its setting over the disabled baseline");

    const reply = await env.send({
      from: "2", command: "tarot-cards.set", feature: "tarot-cards",
      payload: { phase: "end", sessionId }
    });
    assert.equal(reply.status, "ok", JSON.stringify(reply.error));
    assert.equal(reply.result.outcome, "ended");
    assert.equal(offer.cards[0].controls[0].controlId, "sedate");
    const sedateAfter = env.controlRecord("sedate");
    assert.ok(sedateAfter, "restored control record remains present");
    assert.equal(sedateAfter.enabled, false, "pre-existing disabled baseline is not re-enabled");
    assert.equal(sedateAfter.status, "disabled");
    assert.equal(env.runtime.has("sedate"), false, "restored runtime control is absent");
    assert.equal(restoreCallsFor(env, "sedate", "clear").length, 1);
    assert.equal(env.calls.some(call => call.controlId === "sedate" && call.action === "set" && call.isRestore === true), false,
      "the residual payload of the disabled baseline is never replayed");
  } finally {
    env.stop();
  }
});

test("replayed offers for the same awaiting session keep the revision current without remounting or restarting expiry", async () => {
  const env = createEnv();
  try {
    const sent = await env.sendOffer("sedate", 319);
    const offerPayload = { phase: "offer", sessionId: sent.sessionId, ...plain(sent.offer) };
    const before = env.tarotRecord();
    const overlayBefore = env.overlay();
    const timersBefore = env.clock.pending().length;
    assert.equal(before.payload.phase, "awaiting-selection");

    const replay = await env.send({
      from: "2", command: "tarot-cards.set", feature: "tarot-cards", payload: plain(offerPayload)
    });
    assert.equal(replay.status, "ok", JSON.stringify(replay.error));
    assert.equal(replay.result.phase, "awaiting-selection");
    const after = env.tarotRecord();
    assert.equal(after.enabled, true);
    assert.equal(after.revision, before.revision + 1, "the stored record advances once for the replay");
    assert.equal(after.payload.phase, "awaiting-selection");
    assert.equal(after.payload.offerExpiresAt, before.payload.offerExpiresAt, "offer expiry is not extended by a replay");
    assert.equal(after.payload.createdAt, before.payload.createdAt);
    assert.equal(env.overlay(), overlayBefore, "the same overlay stays mounted");
    assert.equal(env.clock.pending().length, timersBefore, "no duplicate offer timer is scheduled");

    const shared = env.window.PuppetClientTarotCardsShared;
    const altered = {
      phase: "offer",
      sessionId: sent.sessionId,
      ...plain(sent.offer),
      difficulty: sent.offer.difficulty === "extreme" ? "hard" : "extreme",
      cards: plain(sent.offer.cards).map((card, index) => ({
        ...card,
        title: index === 0 ? "The Tower" : card.title
      }))
    };
    assert.equal(shared.validateCommandPayload(altered).ok, true, "altered replay fixture must be a valid offer");
    const alteredReplay = await env.send({
      from: "2", command: "tarot-cards.set", feature: "tarot-cards", payload: plain(altered)
    });
    assert.equal(alteredReplay.status, "ok", JSON.stringify(alteredReplay.error));
    const afterAltered = env.tarotRecord();
    assert.equal(afterAltered.revision, after.revision + 1, "altered replay advances only the revision");
    assert.equal(afterAltered.payload.difficulty, before.payload.difficulty,
      "altered difficulty for the same session is ignored");
    assert.deepEqual(plain(afterAltered.payload.cards), plain(before.payload.cards),
      "altered cards for the same session never replace the displayed offer");
    assert.equal(afterAltered.payload.offerExpiresAt, before.payload.offerExpiresAt);
    assert.equal(env.overlay(), overlayBefore, "the original overlay remains mounted");
    assert.equal(env.clock.pending().length, timersBefore);

    const selection = await env.clickCard(0);
    assert.equal(selection.ok, true, JSON.stringify(selection));
    const active = env.tarotRecord();
    assert.equal(active.enabled, true);
    assert.equal(active.payload.phase, "active", "selection still works after an awaiting replay");
    assert.equal(active.payload.sessionId, sent.sessionId);
    assert.equal(active.payload.startedAt, env.clock.now);
    assert.equal(active.payload.selectedCard.title, before.payload.cards[0].title,
      "selection uses the original canonical card");
  } finally {
    env.stop();
  }
});

test("replayed offers for an active or terminal session never revive or overwrite the session state", async () => {
  const env = createEnv();
  try {
    const sent = await env.sendOffer("sedate", 321);
    const offerPayload = { phase: "offer", sessionId: sent.sessionId, ...plain(sent.offer) };
    await env.clickCard(0);
    await env.waitFor(() => env.tarotRecord()?.payload?.phase === "active", "active record");
    const activeBefore = env.tarotRecord();
    const timersBefore = env.clock.pending().filter(timer => timer.every === 1000).length;

    const activeReplay = await env.send({
      from: "2", command: "tarot-cards.set", feature: "tarot-cards", payload: plain(offerPayload)
    });
    assert.equal(activeReplay.status, "ok", JSON.stringify(activeReplay.error));
    assert.equal(activeReplay.result.phase, "active");
    const activeAfter = env.tarotRecord();
    assert.equal(activeAfter.enabled, true);
    assert.equal(activeAfter.revision, activeBefore.revision + 1);
    assert.equal(activeAfter.payload.phase, "active");
    assert.deepEqual(plain(activeAfter.payload), plain(activeBefore.payload),
      "the active payload, baselines and deadline are preserved");
    assert.equal(env.clock.pending().filter(timer => timer.every === 1000).length, timersBefore,
      "the active ticker is not duplicated");
    assert.equal(env.runtime.has("sedate"), true, "active controls remain applied");

    const ended = await env.send({
      from: "2", command: "tarot-cards.set", feature: "tarot-cards",
      payload: { phase: "end", sessionId: sent.sessionId }
    });
    assert.equal(ended.status, "ok", JSON.stringify(ended.error));
    const terminalBefore = env.tarotRecord();
    assert.equal(terminalBefore.enabled, false);
    assert.equal(terminalBefore.payload.phase, "ended");

    const terminalReplay = await env.send({
      from: "2", command: "tarot-cards.set", feature: "tarot-cards", payload: plain(offerPayload)
    });
    assert.equal(terminalReplay.status, "ok", JSON.stringify(terminalReplay.error));
    assert.equal(terminalReplay.result.phase, "ended");
    assert.equal(terminalReplay.result.outcome, "ended");
    const terminalAfter = env.tarotRecord();
    assert.equal(terminalAfter.enabled, false, "a replayed offer never re-enables a finished session");
    assert.equal(terminalAfter.status, "disabled");
    assert.equal(terminalAfter.revision, terminalBefore.revision + 1);
    assert.equal(terminalAfter.payload.phase, "ended");
    assert.equal(terminalAfter.payload.outcome, "ended");
    assert.equal(terminalAfter.payload.sessionId, sent.sessionId);
    assert.equal(env.overlay(), null, "no card overlay is reopened by a terminal replay");
    assert.equal(env.runtime.has("sedate"), false);
    assert.ok(terminalAfter.revision > activeAfter.revision);

    const next = await env.sendOffer("sedate", 323);
    assert.equal(next.reply.status, "ok", JSON.stringify(next.reply.error));
    assert.notEqual(next.sessionId, sent.sessionId);
    assert.equal(env.overlay().options.overlay.cards.length, 2, "a new session still opens normally");
  } finally {
    env.stop();
  }
});

test("a normal clear during async card application waits, rolls back applied settings and never activates", async () => {
  const env = createEnv();
  try {
    const { sessionId } = await env.sendOffer("sedate", 313);
    const gate = deferred();
    env.beforeApply = (controlId, ctx) => {
      if (ctx.isRestore !== true && controlId === "sedate") return gate.promise;
      return undefined;
    };
    const selection = env.startSelection(0);
    await env.waitFor(() => env.calls.some(call => call.controlId === "sedate" && call.action === "set" && !call.isRestore),
      "card application starts");
    assert.equal(env.tarotRecord().payload.phase, "awaiting-selection");

    const clearRequestId = env.beginCommand({
      from: "2", command: "tarot-cards.clear", feature: "tarot-cards", payload: {}
    });
    await env.flush(30);
    assert.equal(env.responseFor(clearRequestId), null, "clear waits for the in-flight application to stop");
    gate.resolve();
    const selectionResult = await selection;
    await env.waitFor(() => !!env.responseFor(clearRequestId), "clear response");
    assert.equal(selectionResult.ok, false);
    assert.match(selectionResult.error, /cancelled|reset/i);
    const clearReply = env.responseFor(clearRequestId);
    assert.equal(clearReply.status, "ok", JSON.stringify(clearReply.error));
    assert.equal(clearReply.result.phase, "cancelled");
    assert.equal(clearReply.result.outcome, "cancelled");
    assert.equal(clearReply.result.sessionId, sessionId);
    assert.deepEqual(plain(clearReply.result.restored), ["sedate"]);
    const record = env.tarotRecord();
    assert.equal(record.enabled, false);
    assert.equal(record.status, "disabled");
    assert.deepEqual(plain(record.payload), {}, "a clear command persists the standard empty disabled tombstone");
    const presence = env.lastPresence();
    assert.ok(presence, "cancellation presence is announced");
    assert.equal(presence.metadata.tarotCards.phase, "cancelled");
    assert.equal(presence.metadata.tarotCards.outcome, "cancelled");
    assert.equal(presence.metadata.tarotCards.sessionId, sessionId);
    assert.equal(env.runtime.has("sedate"), false, "the just-applied setting is rolled back");
    assert.equal(env.controlRecord("sedate")?.enabled, false);
    assert.equal(restoreCallsFor(env, "sedate", "clear").length, 1);
    assert.equal(env.calls.filter(call => call.controlId === "sedate" && call.action === "set" && !call.isRestore).length, 1);
    assert.equal(env.overlay(), null);
    assert.equal(env.clock.pending().filter(timer => timer.every === 1000).length, 0);
  } finally {
    env.stop();
  }
});
