"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Bond = require("../Core/Bond-Engine.js");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const sessionSource = read("Core/Session.js");
const storageSource = read("Core/Storage.js");
const controlStateSource = read("Core/Control-State.js");
const puppetCoreSource = read("Core/Puppet-Core.js");
const speechSource = read("Features/Speech-Rules.js");
const { optimiseBundle } = require("../scripts/optimise.js");

function plain(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function createClock(start) {
  const clock = { now: start };
  let timerId = 0;
  const timers = new Map();
  function setTimeoutFn(fn, delay) {
    const id = ++timerId;
    timers.set(id, { at: clock.now + Math.max(0, Number(delay) || 0), fn });
    return id;
  }
  function clearTimeoutFn(id) { timers.delete(id); }
  function advance(ms) {
    const target = clock.now + ms;
    let guard = 0;
    while (guard < 20000) {
      guard += 1;
      const due = [...timers.entries()]
        .filter(([, timer]) => timer.at <= target)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, timer] = due;
      timers.delete(id);
      clock.now = timer.at;
      timer.fn();
    }
    clock.now = target;
  }
  return { clock, setTimeoutFn, clearTimeoutFn, advance };
}

function createStorageEnv() {
  const timer = createClock(10_000);
  const player = { MemberNumber: 1, ExtensionSettings: {} };
  let syncCalls = 0;
  const window = {
    console,
    Player: player,
    localStorage: { getItem: () => null },
    setTimeout: timer.setTimeoutFn,
    clearTimeout: timer.clearTimeoutFn,
    addEventListener() {},
    removeEventListener() {},
    document: { hidden: false, addEventListener() {}, removeEventListener() {} },
    ServerPlayerExtensionSettingsSync() { syncCalls += 1; }
  };
  const context = vm.createContext({
    window, console, Date, Math,
    setTimeout: timer.setTimeoutFn, clearTimeout: timer.clearTimeoutFn
  });
  vm.runInContext(storageSource, context, { filename: "Core/Storage.js" });
  const store = window.PuppetClientStorage.create("1");
  return { window, player, store, timer, syncCalls: () => syncCalls };
}

function validPeerRecord(memberNumber) {
  return {
    schemaVersion: 1,
    memberNumber: String(memberNumber),
    revision: 0,
    parent: null,
    children: [],
    sealedPuppets: [],
    blocked: false,
    domBlocked: null,
    allowControlRestriction: false,
    restrictionPermissionRevision: 0,
    controlRestriction: null,
    restrictionRevision: 0,
    lastRestrictionOperationId: null,
    allowSafewordBlock: false,
    safewordBlockPermissionRevision: 0,
    safewordBlock: null,
    safewordBlockRevision: 0,
    lastSafewordBlockOperationId: null,
    allowRequests: true,
    blockedMembers: [],
    cooldowns: {},
    pendingTransactionId: null,
    pendingTransaction: null,
    pendingBond: null,
    settings: {}
  };
}

test("storage exposes clone-free scheduling views without changing journal or account data", () => {
  const env = createStorageEnv();
  const store = env.store;
  store.savePeerRecord("2", validPeerRecord("2"));
  store.savePeerRecord("3", validPeerRecord("3"));
  store.appendJournal({ id: "ev-1", kind: "release", peer: "2", createdAt: 5, payload: { kind: "release", puppet: "2" } });
  store.appendJournal({ id: "ev-2", kind: "dom-block", peer: "3", createdAt: 6, payload: { kind: "dom-block", puppet: "3", pad: "x".repeat(200) } });

  const ids = store.getAccountRecordIds();
  assert.deepEqual([...ids].sort(), ["1", "2", "3"], "clone-free id list includes own and valid peer records");
  ids.push("999");
  assert.deepEqual([...store.getAccountRecordIds()].sort(), ["1", "2", "3"], "returned id list is private");

  const schedule = store.getJournalSchedule();
  assert.deepEqual(plain(schedule), [
    { id: "ev-1", peer: "2" },
    { id: "ev-2", peer: "3" }
  ]);
  schedule[0].id = "mutated";
  schedule.length = 0;
  assert.deepEqual(plain(store.getJournalSchedule().map(entry => entry.id)), ["ev-1", "ev-2"], "schedule view cannot mutate the journal");
  assert.deepEqual(plain(store.getJournal().map(entry => entry.id)), ["ev-1", "ev-2"], "full journal stays intact");

  const peer = store.getPeerRecord("2");
  peer.revision = 99;
  assert.equal(store.getPeerRecord("2").revision, 0, "getters still return isolated clones");

  const before = env.syncCalls();
  const record = store.getRelationshipRecord();
  record.allowRequests = false;
  store.saveRelationshipRecord(record);
  assert.equal(env.syncCalls(), before + 1, "critical write still syncs once");
  assert.equal(store.getRelationshipRecord().allowRequests, false, "verified write persists the change");
  const snapshot = store.getSnapshot();
  snapshot.relationship.allowRequests = true;
  assert.equal(store.getRelationshipRecord().allowRequests, false, "confirmed snapshot remains isolated");
});

function createSessionEnv(options = {}) {
  const start = options.start || 1_000_000;
  const timer = createClock(start);
  const reads = {
    fullJournal: 0,
    fullRecords: 0,
    journalSchedule: 0,
    accountIds: 0
  };
  const records = new Map();
  for (const record of options.records || []) records.set(String(record.memberNumber), plain(record));
  const journal = [];
  const store = {
    memberNumber: "1",
    getAllRecords: () => { reads.fullRecords += 1; return [...records.values()].map(plain); },
    getAccountRecordIds: () => { reads.accountIds += 1; return [...records.keys()]; },
    getRelationshipRecord: () => plain(records.get("1")),
    getPeerRecord: id => plain(records.get(String(id)) || null),
    saveWorldRecords(own, peers) {
      records.set(String(own.memberNumber), plain(own));
      for (const peer of peers) records.set(String(peer.memberNumber), plain(peer));
      return true;
    },
    appendJournal(entry) { journal.push(plain(entry)); return true; },
    ackJournal() { return true; },
    getJournal: () => { reads.fullJournal += 1; return plain(journal); },
    getJournalSchedule: () => {
      reads.journalSchedule += 1;
      return journal.filter(entry => entry.peer).map(entry => ({ id: entry.id, peer: entry.peer }));
    },
    getLastControlledPeer: () => null,
    getJournalHealth: () => ({ count: journal.length, softLimit: 80, healthy: journal.length <= 80 })
  };
  const engineCalls = { snapshot: 0, expireTransactions: 0 };
  const engine = {
    ...Bond,
    snapshot(world, id) {
      engineCalls.snapshot += 1;
      return Bond.snapshot(world, id);
    },
    expireTransactions(world, now) {
      engineCalls.expireTransactions += 1;
      return Bond.expireTransactions(world, now);
    }
  };
  let handler = null;
  const sent = [];
  const transport = {
    subscribe(fn) { handler = fn; return () => { if (handler === fn) handler = null; }; },
    sendRoom(packet, target) { sent.push({ channel: "room", target: String(target), packet: plain(packet) }); return true; },
    sendBeep(packet, target) { sent.push({ channel: "beep", target: String(target), packet: plain(packet) }); return false; },
    close() {}
  };
  let roomCharacters = Array.isArray(options.roomCharacters) ? options.roomCharacters : [];
  let roomReads = 0;
  const window = {
    console,
    Player: { MemberNumber: 1 },
    PuppetBondEngine: engine,
    PuppetClientStorage: {},
    PuppetClientTransport: {},
    PuppetClientPuppeteer: {},
    document: { hidden: false, addEventListener() {}, removeEventListener() {} },
    addEventListener() {},
    removeEventListener() {},
    navigator: { onLine: true }
  };
  Object.defineProperty(window, "ChatRoomCharacter", {
    enumerable: true,
    configurable: true,
    get() { roomReads += 1; return roomCharacters; },
    set(value) { roomCharacters = value; }
  });
  const context = vm.createContext({
    window, console,
    setTimeout: timer.setTimeoutFn,
    clearTimeout: timer.clearTimeoutFn,
    Date: { now: () => timer.clock.now },
    Math
  });
  vm.runInContext(sessionSource, context, { filename: "Core/Session.js" });
  const session = window.PuppetClientSession.create({
    memberNumber: "1",
    store,
    transport,
    now: () => timer.clock.now,
    setTimeout: timer.setTimeoutFn,
    clearTimeout: timer.clearTimeoutFn
  });
  return { session, window, timer, store, reads, engineCalls, sent, journal, roomReads: () => roomReads };
}

test("session idle maintenance uses lightweight metadata and skips full clones and world expiry clones", () => {
  const world = Bond.createWorld(["1", "2"]);
  const env = createSessionEnv({
    start: 1_000_000,
    records: [Bond.snapshot(world, "1"), Bond.snapshot(world, "2")]
  });
  // Measure only the idle phase, after session startup hydration.
  env.reads.fullJournal = 0;
  env.reads.fullRecords = 0;
  env.reads.journalSchedule = 0;
  env.reads.accountIds = 0;
  env.timer.advance(120_000);
  assert.equal(env.engineCalls.expireTransactions, 0, "no pure-engine world clone when no transaction is due");
  assert.equal(env.reads.fullJournal, 0, "idle maintenance does not deep-clone the journal");
  assert.equal(env.reads.fullRecords, 0, "idle maintenance does not deep-clone every peer record");
  assert.ok(env.reads.journalSchedule > 0, "lightweight journal schedule is used");
  assert.ok(env.reads.accountIds > 0, "lightweight peer id list is used");
  env.session.stop();
});

test("session maintenance still expires due transactions and notifies only active subscribers", () => {
  const start = 1_000_000;
  const world = Bond.createWorld(["1", "2"]);
  const env = createSessionEnv({
    start,
    records: [Bond.snapshot(world, "1"), Bond.snapshot(world, "2")],
    roomCharacters: [{ MemberNumber: 2, Name: "Peer" }]
  });
  const snapshotBefore = env.engineCalls.snapshot;
  env.session.setName("2", "Renamed Without Listener");
  assert.equal(env.engineCalls.snapshot, snapshotBefore, "notifyChange skips snapshot work when nobody listens");

  let notifications = 0;
  const unsubscribe = env.session.subscribeChanges(() => { notifications += 1; });
  const snapshotWithListener = env.engineCalls.snapshot;
  env.session.setName("2", "Renamed With Listener");
  assert.ok(env.engineCalls.snapshot > snapshotWithListener, "subscribers still receive fresh snapshots");
  assert.equal(notifications, 2, "initial snapshot plus one change");
  unsubscribe();

  const request = env.session.handleAction({ type: "request", targetMemberNumber: 2 });
  assert.equal(request.ok, true, request.message);
  assert.ok(env.session.getLocalRecord().pendingTransactionId, "request creates a pending transaction");
  const sentBefore = env.sent.length;
  env.timer.advance(Bond.REQUEST_TTL_MS + 1_000);
  assert.ok(env.engineCalls.expireTransactions >= 1, "expired transaction check still runs when a transaction is due");
  assert.ok(env.sent.slice(sentBefore).some(item => item.packet.kind === "cancel" &&
    item.packet.reason === "EXPIRED"), "expired request still sends a cancel packet");
  assert.equal(env.session.getLocalRecord().pendingTransactionId, null, "expired transaction is cleared");
  env.session.stop();
});

test("speech rules keep exact normalisation, counts and counter semantics with the faster paths", () => {
  const sandbox = vm.createContext({ window: { console }, console, Intl });
  vm.runInContext(speechSource, sandbox, { filename: "Features/Speech-Rules.js" });
  const RULES = sandbox.window.PuppetClientSpeechRules;
  assert.equal(RULES.normaliseWord("Hello"), "hello");
  assert.equal(RULES.normaliseWord("F0rb1dd3n"), "forbidden");
  assert.equal(RULES.normaliseWord("Café"), "cafe");
  assert.equal(RULES.normaliseWord("don't"), "dont");
  assert.equal(RULES.normaliseWord("ß"), "ß");
  assert.equal(RULES.normaliseWord("i\u0307"), "i");

  const engine = RULES.createEngine({
    ...RULES.defaultConfig(),
    blockedWords: ["forbidden", "bad word"],
    replacements: [{ from: "hello", to: "hi" }],
    maxCharsPerWord: { enabled: true, value: 12 }
  });
  const outcome = engine.evaluate("Hello world, a f-o-r-b-i-d-d-e-n café!");
  assert.equal(outcome.ok, false);
  assert.equal(outcome.reason, "blocked-word");
  assert.equal(outcome.rule, "forbidden");
  assert.equal(outcome.output, "Hi world, a f-o-r-b-i-d-d-e-n café!");
  assert.equal(outcome.counts.words, RULES.countWords(outcome.output));
  assert.equal(outcome.counts.maxWordLength, RULES.maxWordLength(outcome.output));
  assert.deepEqual(plain(outcome.counts), { words: 5, maxWordLength: 5 });

  const every = RULES.createEngine({
    ...RULES.defaultConfig(),
    blockedWords: ["blocked"],
    replacements: [{ from: "word", to: "term", mode: "every", everyN: 2 }]
  });
  const first = every.evaluate("word word word");
  assert.equal(first.output, "word term word");
  const blocked = every.evaluate("blocked word");
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, "blocked-word");
  const saved = every.snapshotCounters();
  const afterBlocked = every.evaluate("word word");
  // Counter was 3 before the blocked message; the next (4th) occurrence is
  // replaced first. Without restoration it would be the second word instead.
  assert.equal(afterBlocked.output, "term word", "counter state is restored on blocked evaluation");
  every.restoreCounters(saved);
  assert.deepEqual([...every.snapshotCounters().entries()], [...saved.entries()]);
});

test("speech cluster normalisation keeps context-sensitive Unicode lowercasing (Greek sigma)", () => {
  const sandbox = vm.createContext({ window: { console }, console, Intl });
  vm.runInContext(speechSource, sandbox, { filename: "Features/Speech-Rules.js" });
  const RULES = sandbox.window.PuppetClientSpeechRules;
  const blockedFinalSigma = RULES.createEngine({
    ...RULES.defaultConfig(),
    blockedWords: ["ος"]
  });
  const blocked = blockedFinalSigma.evaluate("Ο Σ");
  assert.equal(blocked.ok, false, "spaced Greek tokens must re-form the blocked final-sigma word");
  assert.equal(blocked.reason, "blocked-word");

  const blockedMedialSigma = RULES.createEngine({
    ...RULES.defaultConfig(),
    blockedWords: ["οσ"]
  });
  assert.equal(blockedMedialSigma.evaluate("Ο Σ").ok, true, "joining token-level lowercase forms must not create a false medial-sigma match");

  const greekReplace = RULES.createEngine({
    ...RULES.defaultConfig(),
    replacements: [{ from: "ος", to: "X" }]
  });
  assert.equal(greekReplace.evaluate("Ο Σ").output.includes("X"), true, "context-sensitive cluster normalisation applies to replacements");
});

test("puppet command routing cache returns first registration and invalidates on register and unregister", async () => {
  const window = { console };
  const context = vm.createContext({ window, console, Date, Math });
  vm.runInContext(controlStateSource, context, { filename: "Core/Control-State.js" });
  vm.runInContext(puppetCoreSource, context, { filename: "Core/Puppet-Core.js" });
  const puppet = window.PuppetClientPuppetCore.create({ id: "1" });
  const calls = [];
  puppet.registerCommand("demo.first.clear", () => { calls.push("first-clear"); }, { controlId: "demo", action: "clear" });
  puppet.registerCommand("demo.second.clear", () => { calls.push("second-clear"); }, { controlId: "demo", action: "clear" });
  const removeSet = puppet.registerCommand("demo.set", () => { calls.push("set"); }, { controlId: "demo", action: "set" });

  const firstReset = await puppet.resetControlsForRoleSwap({ previousPuppeteerId: "2" });
  assert.deepEqual(plain(firstReset.reset), ["demo"]);
  assert.deepEqual(calls, ["first-clear"], "cached index keeps first registered command for a control action");

  calls.length = 0;
  removeSet();
  const removeOther = puppet.registerCommand("other.clear", () => { calls.push("other-clear"); }, { controlId: "other", action: "clear" });
  const secondReset = await puppet.resetControlsForRoleSwap({ previousPuppeteerId: "2" });
  assert.deepEqual([...secondReset.reset].sort(), ["demo", "other"], "new control appears after cache invalidation");
  assert.deepEqual(calls.sort(), ["first-clear", "other-clear"]);
  removeOther();
  puppet.stop();
});

test("visual effects shared rendering stays pure and their control workspaces stay lazy", () => {
  const config = require("../scripts/build-config.js");
  for (const id of ["distortion", "tunnel-vision"]) {
    const bundlePath = config.CONTROL_BUNDLES[id];
    assert.ok(bundlePath, "missing control bundle: " + id);
    assert.equal(config.OPTIONAL_BUNDLES.includes(bundlePath), true, id + " control bundle must remain optional");
    assert.equal(config.REQUIRED_BUNDLES.includes(bundlePath), false, id + " control bundle must not load at startup");
    assert.ok(config.BUNDLES[bundlePath].some(file => file.startsWith("Features/Controls/")));
  }
  const runtime2 = config.BUNDLES["dist/Puppet-Client.runtime-2.js"];
  assert.ok(runtime2.includes("Features/Visual-Effects-UI.js"), "shared visual UI helper loads once with runtime-2");
  const shared = read("Features/Visual-Effects-Shared.js");
  assert.equal(/\bdocument\b/.test(shared), false, "shared visual model must stay free of DOM work");
  assert.equal(/\beval\s*\(/.test(shared), false);
  assert.equal(shared.includes("new Function"), false);
  assert.ok(runtime2.indexOf("Features/Visual-Effects-Shared.js") < runtime2.indexOf("Features/Executors/Distortion.js"));
  assert.ok(runtime2.indexOf("Features/Visual-Effects-Shared.js") < runtime2.indexOf("Features/Executors/Tunnel-Vision.js"));
});

test("bundle optimiser minifies without changing module behaviour", async () => {
  const source = [
    "/* first module */",
    "(() => { \"use strict\"; globalThis.__pcPerfOne = (value) => value + 1; })();",
    "\n/* second module */",
    "(() => { \"use strict\"; globalThis.__pcPerfTwo = (value) => globalThis.__pcPerfOne(value) * 2; })();"
  ].join("\n");
  const minified = await optimiseBundle(source, { sourcefile: "test.js" });
  assert.ok(minified.length < source.length, "minified output is smaller");
  assert.equal(minified.includes("first module"), false, "comments are removed");
  const sandbox = { globalThis: {} };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(minified, sandbox, { filename: "test.min.js" });
  assert.equal(sandbox.__pcPerfTwo(4), 10, "module globals and order are preserved");
  await assert.rejects(() => optimiseBundle(""), /empty output/i);
  await assert.rejects(() => optimiseBundle(123), /source string/i);
});
