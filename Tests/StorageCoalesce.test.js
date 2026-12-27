"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const storageSource = fs.readFileSync(path.join(root, "Core/Storage.js"), "utf8");

function plain(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function createEnv(memberNumber = "1") {
  const clock = { now: 100_000 };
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
    while (true) {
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

  const player = { MemberNumber: memberNumber, ExtensionSettings: {} };
  let syncCalls = 0;
  let failuresRemaining = 0;
  let corruptRead = false;
  const windowListeners = new Map();
  const documentListeners = new Map();
  function addListener(map, type, fn) {
    map.set(type, [...(map.get(type) || []), fn]);
  }
  function emit(map, type) {
    for (const fn of [...(map.get(type) || [])]) fn({ type });
  }
  const document = {
    hidden: false,
    addEventListener(type, fn) { addListener(documentListeners, type, fn); },
    removeEventListener() {}
  };
  const window = {
    console,
    Player: player,
    localStorage: { getItem: () => null },
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimeoutFn,
    addEventListener(type, fn) { addListener(windowListeners, type, fn); },
    removeEventListener() {},
    document,
    ServerPlayerExtensionSettingsSync(key) {
      syncCalls += 1;
      if (failuresRemaining > 0) {
        failuresRemaining -= 1;
        throw new Error("simulated network failure");
      }
      if (corruptRead) {
        window.Player.ExtensionSettings[key] = { corrupted: true };
      }
    }
  };
  const context = vm.createContext({
    window,
    console,
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimeoutFn,
    Date,
    Math
  });
  vm.runInContext(storageSource, context, { filename: "Core/Storage.js" });
  const store = window.PuppetClientStorage.create(memberNumber);
  return {
    window, player, store, advance,
    syncCalls: () => syncCalls,
    setFailures: value => { failuresRemaining = value; },
    setCorruptRead: value => { corruptRead = value; },
    emitDocument: type => emit(documentListeners, type),
    emitWindow: type => emit(windowListeners, type)
  };
}

test("rapid harmless preference updates coalesce into one verified write and expose latest local state", async () => {
  const env = createEnv();
  const baseline = env.syncCalls();
  const promises = [];
  let resolved = false;
  for (let index = 0; index < 100; index += 1) {
    const promise = env.store.setControlSettings("blindness", "2", {
      step: index,
      mode: index % 2 ? "black" : "blur"
    });
    promises.push(promise.then(value => { resolved = true; return value; }));
  }
  assert.equal(env.syncCalls(), baseline, "no server sync runs during the rapid burst");
  assert.equal(resolved, false, "save confirmation is pending until the write is verified");
  assert.deepEqual(plain(env.store.getControlSettings("blindness", "2")), {
    step: 99, mode: "black"
  }, "local readers see the latest desired preference immediately");
  assert.equal(plain(env.player.ExtensionSettings.PuppetClient).controlSettings?.blindness?.["2"], undefined,
    "server snapshot is not reported as saved before sync");

  env.advance(249);
  assert.equal(env.syncCalls(), baseline);
  env.advance(1);
  assert.equal(env.syncCalls(), baseline + 1, "the whole burst is persisted in one write");
  const results = await Promise.all(promises);
  assert.ok(results.every(value => value === true));
  assert.equal(resolved, true);
  const persisted = plain(env.player.ExtensionSettings.PuppetClient);
  assert.deepEqual(persisted.controlSettings.blindness["2"], { step: 99, mode: "black" });

  // Identical repeat writes do not trigger another synchronisation.
  const afterBurst = env.syncCalls();
  const repeat = env.store.setControlSettings("blindness", "2", { step: 99, mode: "black" });
  await repeat;
  env.advance(1000);
  assert.equal(env.syncCalls(), afterBurst);
});

test("critical writes flush pending preferences immediately and cancel the coalesce timer", async () => {
  const env = createEnv();
  const baseline = env.syncCalls();
  const preference = env.store.setControlSettings("blindness", "2", { mode: "blur" });
  const position = env.store.setPanelPositions({ panel: { left: 10, top: 20 } });
  assert.equal(env.syncCalls(), baseline);
  env.store.appendJournal({
    id: "ev-critical-1", kind: "release", peer: "2", createdAt: 5,
    payload: { kind: "release", puppet: "2" }
  });
  assert.equal(env.syncCalls(), baseline + 1, "critical journal write is immediate");
  await Promise.all([preference, position]);
  const persisted = plain(env.player.ExtensionSettings.PuppetClient);
  assert.deepEqual(persisted.controlSettings.blindness["2"], { mode: "blur" });
  assert.deepEqual(persisted.panelPositions, { panel: { left: 10, top: 20 } });
  assert.equal(persisted.journal.length, 1, "pending preferences and the critical write share one verified snapshot");
  env.advance(1000);
  assert.equal(env.syncCalls(), baseline + 1, "the cancelled preference timer does not write again");
});

test("failed coalesced write rejects confirmation, rolls back, and allows later writes", async () => {
  const env = createEnv();
  const baseline = env.syncCalls();
  const confirmed = plain(env.store.getSnapshot());
  env.setFailures(3);
  const failed = env.store.setControlSettings("blindness", "2", { mode: "black" });
  env.advance(250);
  await assert.rejects(failed, /Could not synchronise Puppet Client account data/);
  assert.equal(env.syncCalls(), baseline + 3, "bounded retries are still used");
  assert.deepEqual(plain(env.store.getSnapshot()), confirmed, "in-memory state rolls back after failure");
  assert.deepEqual(plain(env.player.ExtensionSettings.PuppetClient), confirmed,
    "persisted snapshot remains at the last confirmed state");

  env.setFailures(0);
  const retry = env.store.setControlSettings("blindness", "2", { mode: "blur" });
  env.advance(250);
  await retry;
  assert.deepEqual(plain(env.player.ExtensionSettings.PuppetClient).controlSettings.blindness["2"], { mode: "blur" });
});

test("interrupted read-back verification rolls back and a later critical write still succeeds", async () => {
  const env = createEnv();
  const confirmed = plain(env.player.ExtensionSettings.PuppetClient);
  env.setCorruptRead(true);
  const failed = env.store.setPanelPositions({ bubble: { left: 30, top: 40 } });
  env.advance(250);
  await assert.rejects(failed, /Could not synchronise Puppet Client account data/);
  assert.deepEqual(plain(env.player.ExtensionSettings.PuppetClient), confirmed,
    "corrupted read-back is rolled back to the confirmed ExtensionSettings snapshot");
  env.setCorruptRead(false);
  env.store.appendJournal({
    id: "ev-after-corrupt", kind: "safeword", peer: "2", createdAt: 6, payload: {}
  });
  assert.equal(plain(env.player.ExtensionSettings.PuppetClient).journal.length, 1,
    "critical journal persistence is not blocked after a failed preference write");
});

test("failed critical write during pending preference rejects both and preserves prior confirmed state", async () => {
  const env = createEnv();
  const confirmed = plain(env.store.getSnapshot());
  const preference = env.store.setControlSettings("blindness", "2", { mode: "black" });
  env.setFailures(3);
  assert.throws(() => env.store.appendJournal({
    id: "ev-failed-critical", kind: "release", peer: "2", createdAt: 7, payload: {}
  }), /Could not synchronise Puppet Client account data/);
  await assert.rejects(preference, /Could not synchronise Puppet Client account data/);
  assert.deepEqual(plain(env.store.getSnapshot()), confirmed);
  assert.deepEqual(plain(env.player.ExtensionSettings.PuppetClient), confirmed);
  env.setFailures(0);
  env.store.appendJournal({
    id: "ev-recovered", kind: "release", peer: "2", createdAt: 8, payload: {}
  });
  assert.deepEqual(plain(env.player.ExtensionSettings.PuppetClient).journal.map(item => item.id), ["ev-recovered"]);
});

test("hiding or leaving the page flushes pending preferences without waiting for the timer", async () => {
  const env = createEnv();
  const baseline = env.syncCalls();
  const hiddenFlush = env.store.setControlSettings("blindness", "2", { mode: "blur" });
  env.window.document.hidden = true;
  env.emitDocument("visibilitychange");
  assert.equal(env.syncCalls(), baseline + 1);
  await hiddenFlush;
  assert.deepEqual(plain(env.player.ExtensionSettings.PuppetClient).controlSettings.blindness["2"], { mode: "blur" });

  const pageHideFlush = env.store.setPanelPositions({ panel: { left: 1, top: 2 } });
  assert.equal(env.syncCalls(), baseline + 1);
  env.emitWindow("pagehide");
  assert.equal(env.syncCalls(), baseline + 2);
  await pageHideFlush;
  assert.deepEqual(plain(env.player.ExtensionSettings.PuppetClient).panelPositions, { panel: { left: 1, top: 2 } });
});

test("coalesced preferences stay isolated per account and journal acknowledgements remain immediate", async () => {
  const first = createEnv("1");
  const second = createEnv("2");
  const firstPromise = first.store.setControlSettings("blindness", "2", { mode: "black" });
  const secondPromise = second.store.setControlSettings("blindness", "1", { mode: "blur" });
  first.advance(250);
  assert.deepEqual(plain(first.player.ExtensionSettings.PuppetClient).controlSettings.blindness["2"], { mode: "black" });
  assert.equal(plain(second.player.ExtensionSettings.PuppetClient).controlSettings.blindness, undefined,
    "another account's pending write is untouched");
  second.advance(250);
  await Promise.all([firstPromise, secondPromise]);

  const env = createEnv("1");
  env.store.appendJournal({ id: "ev-ack", kind: "release", peer: "2", createdAt: 9, payload: {} });
  const baseline = env.syncCalls();
  assert.equal(env.store.ackJournal("ev-ack"), true);
  assert.equal(env.syncCalls(), baseline + 1, "journal acknowledgement is immediate");
  assert.equal(env.store.ackJournal("ev-ack"), false);
  assert.equal(env.syncCalls(), baseline + 1, "duplicate acknowledgement does not rewrite storage");
});

function bundledControlRecord(overrides = {}) {
  return {
    schemaVersion: 1,
    controlId: "position-controller",
    enabled: false,
    puppetAccountId: "2",
    puppeteerAccountId: "1",
    relationshipId: "bond:batch",
    revision: 1,
    updatedAt: 1000,
    updatedBy: "1",
    source: "puppeteer",
    status: "pending",
    payload: { upperPose: "Yoked" },
    applied: false,
    appliedAt: null,
    lastError: null,
    operationId: "op-1",
    ...overrides
  };
}

function bundledHistoryEntry(overrides = {}) {
  return {
    id: "ch-resp-op-1",
    ts: 1001,
    controlId: "position-controller",
    puppet: "2",
    puppeteer: "1",
    relationshipId: "bond:batch",
    revision: 1,
    enabled: false,
    action: "set",
    status: "confirmed",
    operationId: "op-1",
    ...overrides
  };
}

function bundledJournalEntry(requestId) {
  return {
    id: "ctrl-" + requestId,
    kind: "control-set",
    peer: "2",
    createdAt: 1000,
    payload: {
      kind: "command", to: "2", requestId,
      command: "positionController.set", payload: { upperPose: "Yoked" }
    }
  };
}

test("bundled requested control and journal write commits in one verified sync and replaces a superseded entry", () => {
  const env = createEnv("1");
  const baseline = env.syncCalls();
  env.store.saveRequestedControlWithJournal(
    bundledControlRecord({ revision: 1, operationId: "op-1" }),
    bundledJournalEntry("op-1")
  );
  assert.equal(env.syncCalls(), baseline + 1,
    "pending requested record and journal entry share one verified write");
  assert.equal(env.store.getRequestedControl("2", "position-controller").revision, 1);
  assert.deepEqual(plain(env.store.getJournal().map(item => item.id)), ["ctrl-op-1"]);

  env.store.saveRequestedControlWithJournal(
    bundledControlRecord({ revision: 2, operationId: "op-2", payload: { upperPose: "OverTheHead" } }),
    bundledJournalEntry("op-2"),
    "ctrl-op-1"
  );
  assert.equal(env.syncCalls(), baseline + 2, "supersede and queue are still one verified write");
  assert.equal(env.store.getRequestedControl("2", "position-controller").revision, 2);
  assert.deepEqual(plain(env.store.getJournal().map(item => item.id)), ["ctrl-op-2"]);
  assert.equal(plain(env.store.getSnapshot()).journalAcked.includes("ctrl-op-1"), true,
    "the replaced journal id is remembered as acknowledged");

  // A stale revision fails closed without touching the journal or storage.
  const syncBeforeStale = env.syncCalls();
  assert.throws(() => env.store.saveRequestedControlWithJournal(
    bundledControlRecord({ revision: 1, operationId: "op-stale" }),
    bundledJournalEntry("op-stale")
  ), error => error.code === "STALE_CONTROL_REVISION");
  assert.equal(env.syncCalls(), syncBeforeStale, "stale bundle writes nothing");
  assert.deepEqual(plain(env.store.getJournal().map(item => item.id)), ["ctrl-op-2"]);
  assert.equal(env.store.getRequestedControl("2", "position-controller").revision, 2);

  // A failed server sync rolls the whole bundle back.
  env.setFailures(3);
  assert.throws(() => env.store.saveRequestedControlWithJournal(
    bundledControlRecord({ revision: 3, operationId: "op-3", payload: { upperPose: "Kneel" } }),
    bundledJournalEntry("op-3"),
    "ctrl-op-2"
  ), /Could not synchronise Puppet Client account data/);
  assert.equal(env.syncCalls(), syncBeforeStale + 3, "bounded retries are still used");
  env.setFailures(0);
  assert.equal(env.store.getRequestedControl("2", "position-controller").revision, 2,
    "failed bundle leaves the previous requested record");
  assert.deepEqual(plain(env.store.getJournal().map(item => item.id)), ["ctrl-op-2"],
    "failed bundle leaves the previous journal entry");
});

test("bundled completion acknowledges the journal, confirms the request and records history in one verified write", () => {
  const env = createEnv("1");
  env.store.saveRequestedControlWithJournal(
    bundledControlRecord({ revision: 1, operationId: "op-1" }),
    bundledJournalEntry("op-1")
  );
  const baseline = env.syncCalls();
  const confirmed = bundledControlRecord({ revision: 1, operationId: "op-1", status: "confirmed" });
  const history = bundledHistoryEntry();
  const result = env.store.completeRequestedControl("op-1", "2", confirmed, history);
  assert.deepEqual(plain(result), { journalAcked: true, recordSaved: true, historySaved: true });
  assert.equal(env.syncCalls(), baseline + 1, "all three effects share exactly one verified write");
  assert.equal(env.store.getRequestedControl("2", "position-controller").status, "confirmed");
  assert.equal(env.store.getRequestedControl("2", "position-controller").applied, false);
  assert.deepEqual(plain(env.store.getJournal()), []);
  assert.equal(plain(env.store.getSnapshot()).journalAcked.includes("ctrl-op-1"), true);
  assert.equal(env.store.getControlHistory().some(entry =>
    entry.id === "ch-resp-op-1" && entry.status === "confirmed"), true);

  // Replaying the identical confirmation is idempotent and writes nothing.
  const replay = env.store.completeRequestedControl("op-1", "2", confirmed, history);
  assert.equal(env.syncCalls(), baseline + 1, "identical replay does not rewrite storage");
  assert.equal(replay.journalAcked, false);
  assert.equal(replay.historySaved, false);

  // A failed sync rolls back the journal ack, confirmation and history together.
  env.store.saveRequestedControlWithJournal(
    bundledControlRecord({ revision: 2, operationId: "op-2", payload: { upperPose: "Kneel" } }),
    bundledJournalEntry("op-2"),
    "ctrl-op-1"
  );
  const beforeFailure = env.syncCalls();
  env.setFailures(3);
  assert.throws(() => env.store.completeRequestedControl(
    "op-2", "2",
    bundledControlRecord({ revision: 2, operationId: "op-2", payload: { upperPose: "Kneel" }, status: "confirmed" }),
    bundledHistoryEntry({ id: "ch-resp-op-2", revision: 2, operationId: "op-2" })
  ), /Could not synchronise Puppet Client account data/);
  assert.equal(env.syncCalls(), beforeFailure + 3);
  env.setFailures(0);
  assert.deepEqual(plain(env.store.getJournal().map(item => item.id)), ["ctrl-op-2"],
    "failed confirmation restores the unacknowledged journal entry");
  assert.equal(env.store.getRequestedControl("2", "position-controller").status, "pending");
  assert.equal(env.store.getControlHistory().some(entry => entry.id === "ch-resp-op-2"), false,
    "failed confirmation appends no history");
});

test("bundled imposed control and history write commits in one verified sync and enforces revision safety", () => {
  const env = createEnv("2");
  const baseline = env.syncCalls();
  const record = bundledControlRecord({
    puppetAccountId: "2", puppeteerAccountId: "1", updatedBy: "1",
    revision: 1, operationId: "op-1", status: "disabled"
  });
  const saved = env.store.saveImposedControlWithHistory(
    record,
    bundledHistoryEntry({ id: "ch-op-1", status: "disabled" })
  );
  assert.equal(env.syncCalls(), baseline + 1, "imposed record and history share one verified write");
  assert.equal(saved.revision, 1);
  assert.equal(env.store.getImposedControl("1", "position-controller").revision, 1);
  assert.equal(env.store.getControlHistory().some(entry => entry.id === "ch-op-1"), true);

  const syncBeforeConflict = env.syncCalls();
  assert.throws(() => env.store.saveImposedControlWithHistory(
    { ...record, payload: { upperPose: "Kneel" } },
    bundledHistoryEntry({ id: "ch-op-conflict", revision: 1, operationId: "op-1" })
  ), error => error.code === "CONTROL_REVISION_CONFLICT");
  assert.equal(env.syncCalls(), syncBeforeConflict, "same-revision conflict writes nothing");
  assert.deepEqual(plain(env.store.getImposedControl("1", "position-controller").payload), { upperPose: "Yoked" });
  assert.equal(env.store.getControlHistory().some(entry => entry.id === "ch-op-conflict"), false);

  assert.throws(() => env.store.saveImposedControlWithHistory(
    { ...record, revision: 0, payload: { upperPose: "Kneel" } },
    bundledHistoryEntry({ id: "ch-op-stale", revision: 0, operationId: "op-stale" })
  ), error => error.code === "STALE_CONTROL_REVISION");

  env.setFailures(3);
  assert.throws(() => env.store.saveImposedControlWithHistory(
    { ...record, revision: 2, payload: { upperPose: "Kneel" }, operationId: "op-2" },
    bundledHistoryEntry({ id: "ch-op-2", revision: 2, operationId: "op-2" })
  ), /Could not synchronise Puppet Client account data/);
  env.setFailures(0);
  assert.equal(env.syncCalls(), syncBeforeConflict + 3);
  assert.equal(env.store.getImposedControl("1", "position-controller").revision, 1,
    "failed imposed write is rolled back");
  assert.equal(env.store.getControlHistory().some(entry => entry.id === "ch-op-2"), false,
    "failed history append is rolled back");
});
