"use strict";

// Performance-focused reliability coverage for the Position Controller
// optimisation: batched sender persistence, batched receiver persistence,
// response-before-presence packet ordering, rapid latest-intent delivery,
// idempotent replays, stale command rejection and lock intent handling.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const plain = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

async function flush(count = 12) {
  for (let i = 0; i < count; i += 1) await new Promise(resolve => setImmediate(resolve));
}

function createFakeTimers() {
  let now = 1_700_000_000_000;
  let sequence = 0;
  const scheduled = new Map();
  function setTimeoutFn(fn, ms, ...args) {
    const id = ++sequence;
    scheduled.set(id, { at: now + Math.max(0, Number(ms) || 0), fn: () => fn(...args) });
    return id;
  }
  function clearTimeoutFn(id) { scheduled.delete(id); }
  function advance(ms) {
    const target = now + ms;
    while (true) {
      const due = [...scheduled.entries()]
        .filter(([, timer]) => timer.at <= target)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      scheduled.delete(due[0]);
      now = due[1].at;
      due[1].fn();
    }
    now = target;
  }
  return { setTimeout: setTimeoutFn, clearTimeout: clearTimeoutFn, advance, count: () => scheduled.size };
}

// ---- Puppeteer side harness (real Storage + real Puppeteer-Core) ----------

function createPuppeteerEnv(options = {}) {
  const timers = createFakeTimers();
  const player = { MemberNumber: 1, ExtensionSettings: {} };
  let syncCalls = 0;
  const window = {
    console: silentConsole,
    Player: player,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    ServerPlayerExtensionSettingsSync() { syncCalls += 1; },
    PuppetClientAccountStore: null,
    PuppetBondSession: null
  };
  const context = vm.createContext({
    window, console: silentConsole, Date, Math,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout
  });
  for (const file of ["Core/Layers.js", "Core/Control-State.js", "Core/Storage.js", "Core/Puppeteer-Core.js"]) {
    vm.runInContext(read(file), context, { filename: file });
  }
  const store = window.PuppetClientStorage.create("1");
  const rel = store.getRelationshipRecord();
  rel.children = [{ memberNumber: "2", bondId: "bond:perf" }];
  store.saveRelationshipRecord(rel);
  // Pre-seed the existing last-controlled-peer preference so per-send write
  // counts measure only the control persistence path, not that separate pref.
  store.setLastControlledPeer("2");
  window.PuppetClientAccountStore = store;

  const sessionCalls = { queue: [], ack: [], cancel: [], queued: [], completed: [] };
  const journalIds = () => (store.getJournal() || [])
    .filter(entry => entry.kind === "control-set").map(entry => entry.id);
  const session = {
    queueControlCommand(input) {
      const id = "ctrl-" + input.requestId;
      store.appendJournal({
        id, kind: "control-set", peer: String(input.puppetId), createdAt: Date.now(),
        payload: { ...plain(input.packet), kind: "command", to: String(input.puppetId) }
      });
      sessionCalls.queue.push(input.requestId);
      return id;
    },
    acknowledgeControlCommand(requestId, peer) {
      sessionCalls.ack.push({ requestId, peer });
      const id = "ctrl-" + requestId;
      const exists = (store.getJournal() || []).some(entry => entry.id === id);
      return exists ? store.ackJournal(id) : false;
    },
    cancelControlCommand(requestId, peer) {
      sessionCalls.cancel.push({ requestId, peer });
      const id = "ctrl-" + requestId;
      const exists = (store.getJournal() || []).some(entry => entry.id === id);
      return exists ? store.ackJournal(id) : false;
    }
  };
  if (options.bundled !== false) {
    session.controlCommandQueued = (requestId, previousRequestId) => {
      sessionCalls.queued.push({ requestId, previousRequestId });
      return true;
    };
    session.controlCommandCompleted = requestId => {
      sessionCalls.completed.push({ requestId });
      return true;
    };
  }
  window.PuppetBondSession = session;

  let handler = null;
  const sent = [];
  const transportState = { online: true };
  const transport = {
    subscribe(fn) { handler = fn; return () => { if (handler === fn) handler = null; }; },
    send(packet) { sent.push(plain(packet)); return transportState.online; }
  };
  const puppeteer = window.PuppetClientPuppeteerCore.create({
    id: "1",
    ...(Number.isFinite(options.requestTimeoutMs) ? { requestTimeoutMs: options.requestTimeoutMs } : {})
  });
  const responses = [];
  puppeteer.onResponse(message => responses.push(plain(message)));
  puppeteer.setAuthorization(id => id === "2");
  // Minimal DOM surface for stop() cleanup after the window-less core is built.
  context.document = { getElementById: () => null, querySelector: () => null };
  puppeteer.attachTransport(transport);
  puppeteer.syncBondedParticipants([{ memberNumber: "2", name: "Puppet Two" }]);
  for (const packet of sent.filter(item => item.command === "controlState.get")) {
    assert.ok(handler, "transport subscriber must be attached");
    handler({
      protocol: "PUPPET/1", version: 1, kind: "response", from: "2", to: "1",
      requestId: packet.requestId, feature: "control-sync", command: "controlState.get",
      status: "ok", result: { controls: [] }
    });
  }
  responses.length = 0;
  sent.length = 0;

  function deliver(packet) {
    assert.ok(handler, "transport subscriber must be attached");
    handler({ protocol: "PUPPET/1", version: 1, ...packet });
  }
  function respond(requestId, fields = {}) {
    const request = sent.find(item => item.requestId === requestId);
    assert.ok(request, "request packet must exist: " + requestId);
    deliver({
      kind: "response", from: "2", to: "1", requestId,
      feature: request.feature || "", command: request.command,
      status: fields.status || "ok",
      result: fields.result === undefined ? {} : fields.result,
      error: fields.error || null,
      controlId: fields.controlId || request.controlId,
      controlRevision: fields.controlRevision === undefined
        ? request.controlRevision : fields.controlRevision,
      relationshipId: fields.relationshipId || "bond:perf"
    });
  }
  return {
    window, store, puppeteer, sent, responses, sessionCalls, transportState, timers,
    deliver, respond, journalIds,
    advance: ms => timers.advance(ms),
    syncCalls: () => syncCalls,
    resetCounts() { syncCalls = 0; sent.length = 0; responses.length = 0; },
    stop() { puppeteer.stop(); }
  };
}

test("puppeteer bundled persistence uses one verified write per send and per confirmation", () => {
  const env = createPuppeteerEnv();
  env.resetCounts();
  const requestId = env.puppeteer.sendCommand(
    "positionController.set", { upperPose: "Yoked", lockEnabled: false }, "2");
  assert.equal(env.syncCalls(), 1, "requested record and durable journal entry share one write");
  assert.equal(env.sessionCalls.queue.length, 0, "legacy queueControlCommand is not used on the bundled path");
  assert.equal(env.sessionCalls.ack.length, 0);
  assert.equal(env.sessionCalls.cancel.length, 0);
  assert.deepEqual(plain(env.sessionCalls.queued),
    [{ requestId, previousRequestId: null }]);
  const pending = env.store.getRequestedControl("2", "position-controller");
  assert.equal(pending.revision, 1);
  assert.equal(pending.status, "pending");
  assert.equal(pending.operationId, requestId);
  assert.equal(pending.payload.upperPose, "Yoked");
  assert.equal(pending.enabled, false);
  assert.deepEqual(plain(env.journalIds()), ["ctrl-" + requestId]);
  const journal = env.store.getJournal().find(entry => entry.id === "ctrl-" + requestId);
  assert.equal(journal.kind, "control-set");
  assert.equal(journal.peer, "2");
  assert.equal(journal.payload.kind, "command");
  assert.equal(journal.payload.command, "positionController.set");
  assert.equal(journal.payload.requestId, requestId);
  assert.equal(journal.payload.controlRevision, 1);
  assert.equal(env.sent.length, 1);
  assert.equal(env.sent[0].controlRevision, 1);
  assert.equal(env.sent[0].operationId, requestId);

  // A newer intent supersedes the queued request in the same single write.
  const second = env.puppeteer.sendCommand(
    "positionController.set", { upperPose: "OverTheHead", lockEnabled: false }, "2");
  assert.notEqual(second, requestId);
  assert.equal(env.syncCalls(), 2, "superseding request is still one write");
  assert.equal(env.sessionCalls.cancel.length, 0,
    "superseded journal entry is replaced atomically, not cancelled separately");
  assert.deepEqual(plain(env.sessionCalls.queued.at(-1)),
    { requestId: second, previousRequestId: requestId });
  assert.deepEqual(plain(env.journalIds()), ["ctrl-" + second],
    "only the newest request stays in the journal");
  assert.equal(env.store.getRequestedControl("2", "position-controller").revision, 2);
  assert.equal(env.store.getRequestedControl("2", "position-controller").payload.upperPose, "OverTheHead");

  // The late confirmation for the superseded request is ignored.
  env.respond(requestId, { result: { upperPose: "Yoked" }, controlRevision: 1 });
  assert.equal(env.syncCalls(), 2, "stale confirmation writes nothing");
  assert.equal(env.store.getRequestedControl("2", "position-controller").status, "pending");
  assert.equal(env.store.getRequestedControl("2", "position-controller").revision, 2);
  assert.equal(env.sessionCalls.ack.length, 0);

  // Confirmation commits journal ack, confirmed record and history in one write.
  env.respond(second, { result: { upperPose: "OverTheHead" }, controlRevision: 2 });
  assert.equal(env.syncCalls(), 3, "completion is one write instead of three");
  assert.equal(env.sessionCalls.ack.length, 0,
    "legacy acknowledgeControlCommand is not used on the bundled path");
  assert.deepEqual(plain(env.sessionCalls.completed), [{ requestId: second }]);
  const confirmed = env.store.getRequestedControl("2", "position-controller");
  assert.equal(confirmed.status, "confirmed");
  assert.equal(confirmed.revision, 2);
  assert.equal(confirmed.lastError, null);
  assert.equal(confirmed.applied, false, "unlocked pose request is confirmed but not marked applied");
  assert.deepEqual(plain(env.journalIds()), [], "journal entry is acknowledged");
  assert.equal(env.store.getControlHistory().some(entry =>
    entry.id === "ch-resp-" + second && entry.status === "confirmed" &&
    entry.operationId === second), true);
  const response = env.responses.find(message => message.requestId === second);
  assert.ok(response, "confirmation response is emitted");
  assert.equal(response.status, "ok");
  assert.equal(env.timers.count(), 0, "confirmation clears the request timeout timer");
  env.stop();
});

test("puppeteer legacy persistence path remains intact for sessions without bundled methods", () => {
  const env = createPuppeteerEnv({ bundled: false });
  env.resetCounts();
  const requestId = env.puppeteer.sendCommand(
    "positionController.set", { upperPose: "Yoked", lockEnabled: false }, "2");
  assert.equal(env.sessionCalls.queue.length, 1, "legacy session queueControlCommand is used");
  assert.equal(env.sessionCalls.queued.length, 0);
  assert.equal(env.syncCalls(), 2, "legacy path saves requested record and journal separately");
  assert.deepEqual(plain(env.journalIds()), ["ctrl-" + requestId]);
  assert.equal(env.store.getRequestedControl("2", "position-controller").status, "pending");
  const beforeConfirm = env.syncCalls();
  env.respond(requestId, { result: { upperPose: "Yoked" }, controlRevision: 1 });
  assert.equal(env.syncCalls(), beforeConfirm + 3,
    "legacy confirmation acknowledges journal, saves record and appends history separately");
  assert.deepEqual(plain(env.sessionCalls.ack), [{ requestId, peer: "2" }]);
  assert.equal(env.sessionCalls.completed.length, 0);
  assert.equal(env.store.getRequestedControl("2", "position-controller").status, "confirmed");
  assert.deepEqual(plain(env.journalIds()), []);
  assert.equal(env.store.getControlHistory().some(entry =>
    entry.id === "ch-resp-" + requestId && entry.status === "confirmed"), true);
  env.stop();
});

test("puppeteer pending position commands time out honestly, still confirm late and cancel safely on disconnect", () => {
  const env = createPuppeteerEnv({ requestTimeoutMs: 1000 });
  env.resetCounts();
  const requestId = env.puppeteer.sendCommand(
    "positionController.set", { upperPose: "Yoked", lockEnabled: false }, "2");
  env.advance(1000);
  const timeout = env.responses.find(message =>
    message.requestId === requestId && message.status === "timeout");
  assert.ok(timeout, "timed-out persistent request reports timeout");
  assert.equal(timeout.controlId, "position-controller");
  assert.equal(timeout.controlRevision, 1);
  assert.equal(env.store.getRequestedControl("2", "position-controller").status, "pending",
    "timeout does not fake confirmation");
  assert.deepEqual(plain(env.journalIds()), ["ctrl-" + requestId],
    "journal entry stays queued for automatic retry");

  env.respond(requestId, { result: { upperPose: "Yoked" }, controlRevision: 1 });
  assert.equal(env.store.getRequestedControl("2", "position-controller").status, "confirmed",
    "late confirmation still reconciles the timed-out request");
  assert.deepEqual(plain(env.journalIds()), []);

  const cancelId = env.puppeteer.sendCommand(
    "positionController.set", { upperPose: "BackCuffs", lockEnabled: false }, "2");
  assert.deepEqual(plain(env.journalIds()), ["ctrl-" + cancelId]);
  const before = env.responses.length;
  assert.equal(env.puppeteer.cancelPendingForPeer("2", "RELATIONSHIP_ENDED"), true);
  const cancelled = env.responses.slice(before).find(message => message.requestId === cancelId);
  assert.ok(cancelled, "pending command is answered when the tether ends");
  assert.equal(cancelled.status, "error");
  assert.equal(cancelled.error.code, "RELATIONSHIP_ENDED");
  assert.equal(cancelled.controlId, "position-controller");
  assert.equal(cancelled.controlRevision, 2);
  assert.deepEqual(plain(env.journalIds()), [], "cancelled request is removed from the journal");
  assert.equal(env.sessionCalls.cancel.filter(item => item.requestId === cancelId).length, 1);
  assert.equal(env.timers.count(), 0, "no pending timers remain after confirmation and cancellation");
  env.stop();
});

// ---- Puppet receiver harness (real Puppet-Core + Position executor) ------

class HarnessElement {
  constructor(tag, documentRef) {
    this.tagName = String(tag).toUpperCase();
    this.ownerDocument = documentRef || null;
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this.listeners = {};
    this.dataset = {};
    this.className = "";
    this.id = "";
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.textContent = "";
    this.title = "";
    this.type = "";
    this.value = "";
    this.src = "";
    this.style = {};
  }
  setAttribute(name, value) {
    this.attributes[String(name)] = String(value);
    if (name === "id") this.id = String(value);
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name)
      ? this.attributes[name] : null;
  }
  addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); }
  removeEventListener(type, handler) {
    const list = this.listeners[type];
    if (list) this.listeners[type] = list.filter(item => item !== handler);
  }
  append(...nodes) { for (const node of nodes) this.appendChild(node); }
  appendChild(node) {
    if (!node) return node;
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    this.children.push(node);
    return node;
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    for (const node of nodes) this.appendChild(node);
  }
  removeChild(node) {
    const index = this.children.indexOf(node);
    if (index >= 0) this.children.splice(index, 1);
    if (node) node.parentNode = null;
    return node;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  focus() {}
}

function makeHarnessDocument() {
  const document = {
    body: null, head: null, documentElement: null,
    createElement(tag) { return new HarnessElement(tag, document); },
    getElementById() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; }
  };
  document.body = new HarnessElement("body", document);
  document.head = new HarnessElement("head", document);
  document.documentElement = new HarnessElement("html", document);
  return document;
}

function createReceiverEnv() {
  const ownId = "1";
  const puppeteerId = "2";
  const document = makeHarnessDocument();
  const hooks = new Map();
  const modApi = {
    hookFunction(name, priority, callback) {
      const list = hooks.get(name) || [];
      const entry = { priority, callback };
      list.push(entry);
      hooks.set(name, list);
      return () => {
        const current = hooks.get(name) || [];
        const index = current.indexOf(entry);
        if (index >= 0) current.splice(index, 1);
      };
    }
  };
  function runHook(name, args, fallback) {
    const list = (hooks.get(name) || []).slice().sort((a, b) => b.priority - a.priority);
    let next = fallback;
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const callback = list[i].callback;
      const previous = next;
      next = currentArgs => callback(currentArgs, previous);
    }
    return next(args);
  }
  const player = {
    MemberNumber: Number(ownId),
    Name: "Puppet",
    Nickname: "Puppet",
    IsPlayer() { return true; },
    ActivePoseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
    PoseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
    get ActivePose() { return Object.values(this.ActivePoseMapping); },
    AllowedActivePoseMapping: {},
    get AllowedActivePose() {
      const result = [];
      for (const poses of Object.values(this.AllowedActivePoseMapping || {})) {
        if (Array.isArray(poses)) result.push(...poses);
      }
      return result;
    },
    ExtensionSettings: {}
  };
  const poseCalls = [];
  const syncCalls = [];
  const poseFemale3DCG = [
    { Name: "BaseUpper", Category: "BodyUpper", AllowMenu: true },
    { Name: "Yoked", Category: "BodyUpper", AllowMenu: true },
    { Name: "OverTheHead", Category: "BodyUpper", AllowMenu: true },
    { Name: "BackBoxTie", Category: "BodyUpper", AllowMenu: true },
    { Name: "BackCuffs", Category: "BodyUpper", AllowMenu: true },
    { Name: "BaseLower", Category: "BodyLower", AllowMenu: true },
    { Name: "LegsClosed", Category: "BodyLower", AllowMenu: true },
    { Name: "Kneel", Category: "BodyLower", AllowMenu: true },
    { Name: "KneelingSpread", Category: "BodyLower", AllowMenu: true },
    { Name: "AllFours", Category: "BodyFull", AllowMenuTransient: true }
  ];
  const poseRecord = Object.fromEntries(poseFemale3DCG.map(entry => [entry.Name, entry]));
  function effectivePoseMapping(active) {
    const result = {};
    const allowedMapping = player.AllowedActivePoseMapping || {};
    for (const [category, name] of Object.entries(active || {})) {
      const allowed = allowedMapping[category];
      if (!Array.isArray(allowed) || allowed.includes(name)) result[category] = name;
    }
    if (result.BodyFull) {
      delete result.BodyUpper;
      delete result.BodyLower;
    } else {
      if (!result.BodyUpper) result.BodyUpper = "BaseUpper";
      if (!result.BodyLower) result.BodyLower = "BaseLower";
    }
    return result;
  }
  let refreshForPose = () => {};
  const game = {
    PoseSetActive(character, poseName, forceChange = false) {
      poseCalls.push(poseName);
      if (character !== player) return;
      const before = { ...character.ActivePoseMapping };
      const record = poseName == null ? null : poseRecord[poseName];
      if (!record) {
        character.ActivePoseMapping = { BodyUpper: "BaseUpper", BodyLower: "BaseLower" };
      } else if (record.Category === "BodyFull" || forceChange) {
        character.ActivePoseMapping = { [record.Category]: record.Name };
      } else {
        const next = { ...character.ActivePoseMapping };
        for (const [category, name] of Object.entries(next)) {
          const entry = poseRecord[name];
          if (!entry || entry.AllowMenu !== true || entry.Category === "BodyFull") delete next[category];
        }
        next[record.Category] = record.Name;
        character.ActivePoseMapping = next;
      }
      if (character.ActivePoseMapping.BodyFull) {
        delete character.ActivePoseMapping.BodyUpper;
        delete character.ActivePoseMapping.BodyLower;
      } else {
        if (!character.ActivePoseMapping.BodyUpper) character.ActivePoseMapping.BodyUpper = "BaseUpper";
        if (!character.ActivePoseMapping.BodyLower) character.ActivePoseMapping.BodyLower = "BaseLower";
      }
      character.PoseMapping = effectivePoseMapping(character.ActivePoseMapping);
      if (JSON.stringify(before) !== JSON.stringify(character.ActivePoseMapping)) {
        refreshForPose(character, false);
      }
    },
    PoseAvailable(character, category, poseName) {
      const list = character && character.AllowedActivePoseMapping
        ? character.AllowedActivePoseMapping[category] : null;
      return !Array.isArray(list) || list.includes(poseName);
    },
    PoseCategoryAvailable(character, category) {
      if (!character) return false;
      const list = character.AllowedActivePoseMapping
        ? character.AllowedActivePoseMapping[category] : null;
      return !Array.isArray(list) || list.length > 0;
    },
    PoseCanChangeUnaidedStatus() { return 3; },
    ChatRoomOwnerPresenceRule() { return false; },
    CharacterRefresh(character) {
      if (character === player) character.PoseMapping = effectivePoseMapping(character.ActivePoseMapping);
    },
    CharacterLoadCanvas() {},
    ServerSend(type, payload) { syncCalls.push({ type, payload: plain(payload) }); }
  };
  let storageSyncCalls = 0;
  let failStorageSync = false;
  const window = {
    console: silentConsole,
    document,
    Player: player,
    Math, JSON, Object, Array, Number, String, Boolean, RegExp, Map, Set, Promise,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    CurrentScreen: "ChatRoom",
    ServerSend: (type, payload) => game.ServerSend(type, payload),
    ServerPlayerExtensionSettingsSync() {
      storageSyncCalls += 1;
      if (failStorageSync) throw new Error("simulated ExtensionSettings sync failure");
    },
    PoseFemale3DCG: poseFemale3DCG,
    PoseSetActive: (character, poseName, forceChange) => game.PoseSetActive(character, poseName, forceChange),
    PoseAvailable: (character, category, poseName) => game.PoseAvailable(character, category, poseName),
    PoseCategoryAvailable: (character, category) => game.PoseCategoryAvailable(character, category),
    PoseCanChangeUnaidedStatus: (character, poseName) => game.PoseCanChangeUnaidedStatus(character, poseName),
    ChatRoomOwnerPresenceRule: (rule, character) => game.ChatRoomOwnerPresenceRule(rule, character),
    CharacterRefresh: (character, push, refreshDialog) =>
      runHook("CharacterRefresh", [character, push, refreshDialog],
        () => game.CharacterRefresh(character, push)),
    CharacterLoadCanvas: character => game.CharacterLoadCanvas(character),
    DialogSelfMenuMapping: { Pose: { _ClickButton() {} } },
    ChatRoomToggleKneel() {},
    ChatRoomAttemptStandMinigameEnd() {},
    ChatRoomKneelStandAssist() {},
    PuppetClientModSDK: { api: modApi },
    setTimeout,
    clearTimeout
  };
  window.window = window;
  refreshForPose = (character, push) => window.CharacterRefresh(character, push, false);
  const context = vm.createContext({
    window, document, console: silentConsole, Date, Math, JSON, Object, Array, Number,
    String, Boolean, RegExp, Map, Set, Promise, setTimeout, clearTimeout
  });
  for (const file of [
    "Core/Layers.js", "Core/Compatibility.js", "Core/Control-State.js", "Core/Storage.js",
    "Core/Puppet-Core.js", "Core/Puppet-Features.js", "Features/Position-Controller-Shared.js",
    "Features/Position-Transition.js", "Features/Executors/Position-Controller.js"
  ]) {
    vm.runInContext(read(file), context, { filename: file });
  }
  const store = window.PuppetClientStorage.create(ownId);
  window.PuppetClientAccountStore = store;
  const rel = store.getRelationshipRecord();
  rel.parent = { memberNumber: puppeteerId, bondId: "bond:perf" };
  store.saveRelationshipRecord(rel);
  let subscriber = null;
  const sent = [];
  const puppet = window.PuppetClientPuppetCore.create({
    id: ownId,
    authorizePuppeteer: id => String(id) === puppeteerId
  });
  window.PuppetClientPuppet = puppet;
  puppet.attachTransport({
    subscribe(fn) { subscriber = fn; return () => { if (subscriber === fn) subscriber = null; }; },
    send(packet) { sent.push(plain(packet)); return true; }
  });
  const installed = window.PuppetClientPuppetFeatures.compose(puppet);
  const failed = [...installed].filter(result => !result.installed);
  assert.equal(failed.length, 0, "position executor must install: " + JSON.stringify(failed));

  function send(fields) {
    assert.ok(subscriber, "transport subscriber must be attached");
    const before = sent.length;
    subscriber({
      protocol: "PUPPET/1", version: 1, kind: "command",
      from: puppeteerId, to: ownId, feature: "position-controller",
      sentAt: Date.now(), ...fields
    });
    return before;
  }
  return {
    window, player, store, puppet, sent, poseCalls, syncCalls, runHook,
    send,
    async sendAndCollect(fields, flushCount = 12) {
      const before = send(fields);
      await flush(flushCount);
      return sent.slice(before);
    },
    historyIds() { return (store.getControlHistory() || []).map(entry => entry.id); },
    storageSyncs: () => storageSyncCalls,
    setFailStorageSync(value) { failStorageSync = value === true; },
    resetCounters() { storageSyncCalls = 0; sent.length = 0; poseCalls.length = 0; syncCalls.length = 0; },
    stop() {
      window.PuppetClientPuppetFeatures.stop();
      puppet.stop();
    }
  };
}

test("position set persists record and history in one write and sends the response before presence", async () => {
  const env = createReceiverEnv();
  env.resetCounters();
  const packets = await env.sendAndCollect({
    requestId: "perf-set-1", command: "positionController.set",
    controlRevision: 1, operationId: "op-perf-1",
    payload: { upperPose: "OverTheHead", lockEnabled: false }
  });
  const response = packets.find(packet => packet.kind === "response" && packet.requestId === "perf-set-1");
  assert.ok(response, "set must produce a response");
  assert.equal(response.status, "ok", JSON.stringify(response.error));
  assert.equal(response.result.upperPose, "OverTheHead");
  assert.equal(response.result.lowerPose, "BaseLower");
  assert.equal(response.result.fullPose, null);
  assert.equal(response.controlId, "position-controller");
  assert.equal(response.controlRevision, 1);
  const responseIndex = packets.indexOf(response);
  const presenceIndex = packets.findIndex(packet =>
    packet.kind === "presence" && packet.metadata && packet.metadata.positionController);
  assert.ok(presenceIndex >= 0, "presence announcement is sent");
  assert.ok(responseIndex < presenceIndex, "response packet is emitted before the presence snapshot");
  assert.equal(packets[presenceIndex].metadata.positionController.upperPose, "OverTheHead");
  assert.equal(packets[presenceIndex].metadata.positionController.revision, 1);

  assert.equal(env.storageSyncs(), 1, "imposed record and history entry share one verified write");
  const record = env.store.getImposedControl("2", "position-controller");
  assert.equal(record.revision, 1);
  assert.equal(record.payload.upperPose, "OverTheHead");
  assert.equal(record.operationId, "op-perf-1");
  assert.equal(env.historyIds().filter(id => id === "ch-perf-set-1").length, 1);
  assert.equal(env.player.PoseMapping.BodyUpper, "OverTheHead");
  assert.equal(env.player.PoseMapping.BodyLower, "BaseLower");
  const poseSyncs = env.syncCalls.filter(call => call.type === "ChatRoomCharacterPoseUpdate");
  assert.equal(poseSyncs.length, 1, "pose update synchronises once in the chat room");
  env.stop();
});

test("position set rolls back on persistence failure without advancing the stored revision", async () => {
  const env = createReceiverEnv();
  env.resetCounters();
  const first = await env.sendAndCollect({
    requestId: "perf-fail-1", command: "positionController.set",
    controlRevision: 1, operationId: "op-fail-1",
    payload: { upperPose: "Yoked", lockEnabled: false }
  });
  assert.equal(first.find(packet => packet.requestId === "perf-fail-1").status, "ok");
  assert.equal(env.player.PoseMapping.BodyUpper, "Yoked");

  env.setFailStorageSync(true);
  const packets = await env.sendAndCollect({
    requestId: "perf-fail-2", command: "positionController.set",
    controlRevision: 2, operationId: "op-fail-2",
    payload: { upperPose: "BackCuffs", lockEnabled: false }
  });
  env.setFailStorageSync(false);
  const response = packets.find(packet => packet.kind === "response" && packet.requestId === "perf-fail-2");
  assert.ok(response, "failed persistence must produce a response");
  assert.equal(response.status, "error");
  assert.equal(response.error.code, "PERSISTENCE_FAILED");
  assert.match(response.error.message, /rolled back/i);
  assert.equal(env.player.PoseMapping.BodyUpper, "Yoked", "runtime pose is rolled back after failed persistence");
  const record = env.store.getImposedControl("2", "position-controller");
  assert.equal(record.revision, 1, "failed write leaves the previous revision stored");
  assert.equal(record.payload.upperPose, "Yoked");
  assert.equal(env.historyIds().includes("ch-perf-fail-2"), false);
  assert.equal(packets.some(packet => packet.kind === "presence" && packet.metadata &&
    packet.metadata.positionController && packet.metadata.positionController.revision === 2), false,
  "failed persistence never advertises an unconfirmed revision");
  env.stop();
});

test("rapid position commands reach the final intent, apply each transition once and reject stale or replayed work safely", async () => {
  const env = createReceiverEnv();
  env.resetCounters();
  const poses = ["Yoked", "OverTheHead", "BackBoxTie", "BackCuffs", "OverTheHead"];
  const before = env.sent.length;
  const syncBefore = env.storageSyncs();
  poses.forEach((pose, index) => {
    env.send({
      requestId: "perf-rapid-" + (index + 1), command: "positionController.set",
      controlRevision: index + 1, operationId: "op-rapid-" + (index + 1),
      payload: { upperPose: pose, lockEnabled: false }
    });
  });
  await flush(24);
  const packets = env.sent.slice(before);
  const responses = packets.filter(packet => packet.kind === "response");
  assert.equal(responses.length, 5, "every rapid command gets a response");
  poses.forEach((pose, index) => {
    const response = responses.find(packet => packet.requestId === "perf-rapid-" + (index + 1));
    assert.ok(response, "response for rapid command " + (index + 1));
    assert.equal(response.status, "ok", JSON.stringify(response.error));
    assert.equal(response.controlRevision, index + 1);
    assert.equal(response.result.upperPose, pose);
    assert.equal(response.result.lowerPose, "BaseLower");
  });
  assert.equal(env.player.PoseMapping.BodyUpper, "OverTheHead", "final authoritative pose is the last intent");
  assert.equal(env.player.PoseMapping.BodyLower, "BaseLower");
  const finalRecord = env.store.getImposedControl("2", "position-controller");
  assert.equal(finalRecord.revision, 5);
  assert.equal(finalRecord.payload.upperPose, "OverTheHead");
  const presence = packets.filter(packet => packet.kind === "presence" &&
    packet.metadata && packet.metadata.positionController).at(-1);
  assert.ok(presence, "presence snapshots are announced");
  assert.equal(presence.metadata.positionController.upperPose, "OverTheHead");
  assert.equal(presence.metadata.positionController.revision, 5);
  assert.equal(env.storageSyncs() - syncBefore, 5,
    "each rapid command writes only its own bundled record and history");
  assert.equal(env.poseCalls.filter(name => name === "Yoked").length, 1);
  assert.equal(env.poseCalls.filter(name => name === "OverTheHead").length, 2,
    "two intentional moves to OverTheHead execute twice, once each");
  assert.equal(env.poseCalls.filter(name => name === "BackBoxTie").length, 1);
  assert.equal(env.poseCalls.filter(name => name === "BackCuffs").length, 1);

  // Re-sending the already active pose is accepted without a second application.
  const repeatPackets = await env.sendAndCollect({
    requestId: "perf-repeat", command: "positionController.set",
    controlRevision: 6, operationId: "op-repeat",
    payload: { upperPose: "OverTheHead", lockEnabled: false }
  });
  const repeat = repeatPackets.find(packet => packet.requestId === "perf-repeat");
  assert.equal(repeat.status, "ok", JSON.stringify(repeat.error));
  assert.equal(env.poseCalls.filter(name => name === "OverTheHead").length, 2,
    "already active pose is not applied a second time");
  assert.equal(env.store.getImposedControl("2", "position-controller").revision, 6);

  // An idempotent replay of the same operation writes nothing and applies nothing.
  const syncBeforeReplay = env.storageSyncs();
  const replayPackets = await env.sendAndCollect({
    requestId: "perf-replay", command: "positionController.set",
    controlRevision: 6, operationId: "op-repeat",
    payload: { upperPose: "OverTheHead", lockEnabled: false }
  });
  const replay = replayPackets.find(packet => packet.requestId === "perf-replay");
  assert.equal(replay.status, "ok");
  assert.equal(replay.duplicate, true, "idempotent replay is answered from the stored record");
  assert.equal(env.storageSyncs(), syncBeforeReplay, "idempotent replay performs no storage write");
  assert.equal(env.poseCalls.filter(name => name === "OverTheHead").length, 2);

  // A delayed older revision cannot overwrite the newer authoritative pose.
  const stalePackets = await env.sendAndCollect({
    requestId: "perf-stale", command: "positionController.set",
    controlRevision: 3, operationId: "op-stale",
    payload: { upperPose: "Yoked", lockEnabled: false }
  });
  const stale = stalePackets.find(packet => packet.requestId === "perf-stale");
  assert.ok(stale);
  assert.equal(stale.status, "error");
  assert.equal(stale.error.code, "STALE_CONTROL_REVISION");
  assert.equal(env.player.PoseMapping.BodyUpper, "OverTheHead");
  assert.equal(env.store.getImposedControl("2", "position-controller").revision, 6);
  assert.equal(stalePackets.some(packet => packet.kind === "presence"), false,
    "rejected stale command announces no presence overwrite");
  env.stop();
});

test("lock intent carried in rapid pose commands locks the final pose and unlocking restores manual control", async () => {
  const env = createReceiverEnv();
  env.resetCounters();
  const before = env.sent.length;
  env.send({
    requestId: "perf-lock-1", command: "positionController.set",
    controlRevision: 1, operationId: "op-lock-1", payload: { lockEnabled: true }
  });
  env.send({
    requestId: "perf-lock-2", command: "positionController.set",
    controlRevision: 2, operationId: "op-lock-2",
    payload: { upperPose: "Yoked", lockEnabled: true }
  });
  env.send({
    requestId: "perf-lock-3", command: "positionController.set",
    controlRevision: 3, operationId: "op-lock-3",
    payload: { lowerPose: "Kneel", lockEnabled: true }
  });
  await flush(20);
  const packets = env.sent.slice(before);
  const response = id => packets.find(packet => packet.kind === "response" && packet.requestId === id);
  const lockOnly = response("perf-lock-1");
  assert.equal(lockOnly.status, "ok", JSON.stringify(lockOnly.error));
  assert.equal(lockOnly.result.upperPose, "BaseUpper");
  assert.equal(lockOnly.result.lowerPose, "BaseLower");
  assert.equal(lockOnly.result.lockEnabled, true);
  assert.equal(lockOnly.result.lockState, "active");
  const upper = response("perf-lock-2");
  assert.equal(upper.status, "ok", JSON.stringify(upper.error));
  assert.equal(upper.result.upperPose, "Yoked");
  assert.equal(upper.result.lowerPose, "BaseLower");
  assert.equal(upper.result.lockEnabled, true);
  const lower = response("perf-lock-3");
  assert.equal(lower.status, "ok", JSON.stringify(lower.error));
  assert.equal(lower.result.upperPose, "Yoked");
  assert.equal(lower.result.lowerPose, "Kneel");
  assert.equal(lower.result.lockEnabled, true);
  assert.equal(lower.result.lockState, "active");
  assert.equal(env.player.PoseMapping.BodyUpper, "Yoked");
  assert.equal(env.player.PoseMapping.BodyLower, "Kneel");
  const stored = env.store.getImposedControl("2", "position-controller");
  assert.equal(stored.revision, 3);
  assert.equal(stored.payload.lockEnabled, true);
  assert.equal(stored.enabled, true);

  let blockedFallback = 0;
  env.runHook("DialogSelfMenuMapping.Pose._ClickButton",
    [{}, env.player, { Category: "BodyUpper", Name: "BackCuffs" }],
    () => { blockedFallback += 1; });
  assert.equal(blockedFallback, 0, "manual pose selection is blocked while locked");

  const unlockPackets = await env.sendAndCollect({
    requestId: "perf-lock-4", command: "positionController.set",
    controlRevision: 4, operationId: "op-lock-4", payload: { lockEnabled: false }
  });
  const unlock = unlockPackets.find(packet => packet.requestId === "perf-lock-4");
  assert.equal(unlock.status, "ok", JSON.stringify(unlock.error));
  assert.equal(unlock.result.lockEnabled, false);
  assert.equal(unlock.result.lockState, "disabled");
  assert.equal(unlock.result.upperPose, "Yoked");
  assert.equal(unlock.result.lowerPose, "Kneel");
  const afterUnlock = env.store.getImposedControl("2", "position-controller");
  assert.equal(afterUnlock.revision, 4);
  assert.equal(afterUnlock.payload.lockEnabled, false);
  assert.equal(afterUnlock.enabled, false);

  let releasedFallback = 0;
  env.runHook("DialogSelfMenuMapping.Pose._ClickButton",
    [{}, env.player, { Category: "BodyUpper", Name: "BackCuffs" }],
    () => { releasedFallback += 1; });
  assert.equal(releasedFallback, 1, "manual pose selection works again after unlocking");
  env.stop();
});
