"use strict";

// Focused coverage for Puppet-Core local control application (used by Tarot
// Cards to apply/restore existing controls without a Puppeteer packet),
// Control-State Tarot classification, and Active Model/Actions Tarot handling.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };
const plain = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

const TAROT_SESSION = "tc-test-session-01";
const VALID_SEDATE = { blockSelfEscape: false, blockTyingOthers: true, blockCommunication: false };
const VALID_SEDATE_2 = { blockSelfEscape: true, blockTyingOthers: true, blockCommunication: false };
const SEDATE_DEFAULT = { blockSelfEscape: false, blockTyingOthers: false, blockCommunication: false };
const BLINDNESS_DEFAULT = {
  blurEnabled: false, blackoutEnabled: false,
  blurCoverage: "room", blackoutCoverage: "room",
  blurStrength: 50, blackoutOpacity: 100
};

function contextSnapshot(ctx) {
  return {
    isRestore: !!(ctx && ctx.isRestore),
    controlId: ctx && ctx.controlId != null ? ctx.controlId : null,
    controlRevision: ctx && ctx.controlRevision != null ? ctx.controlRevision : null,
    relationshipId: ctx && ctx.relationshipId != null ? ctx.relationshipId : null,
    puppeteerId: ctx && ctx.puppeteerId != null ? ctx.puppeteerId : null,
    command: ctx && ctx.command != null ? ctx.command : null
  };
}

function registerControl(env, controlId, options = {}) {
  const defaultPayload = options.defaultPayload || {};
  env.puppet.registerCommand(controlId + ".set", (payload, ctx) => {
    env.calls.push({
      controlId, action: "set", payload: plain(payload),
      ...contextSnapshot(ctx)
    });
    const shouldFail = typeof options.fail === "function" ? options.fail(payload, ctx) === true : false;
    if (options.applyBeforeThrow === true) env.runtime.set(controlId, plain(payload));
    if (typeof options.onSet === "function") options.onSet(payload, ctx, env);
    if (shouldFail) throw new Error(options.errorMessage || ("simulated failure for " + controlId));
    env.runtime.set(controlId, plain(payload));
    return plain(payload);
  }, { controlId, action: "set", defaultPayload: plain(defaultPayload) });

  if (options.clear !== false) {
    env.puppet.registerCommand(controlId + ".clear", (payload, ctx) => {
      env.calls.push({
        controlId, action: "clear", payload: plain(payload),
        ...contextSnapshot(ctx)
      });
      env.runtime.delete(controlId);
      return { cleared: true };
    }, { controlId, action: "clear" });
  }
}

function createEnv(options = {}) {
  const ownId = String(options.ownId || "1");
  const puppeteerId = String(options.puppeteerId || "2");
  const player = { MemberNumber: Number(ownId), ExtensionSettings: {} };
  const window = {
    console: silentConsole,
    Player: player,
    localStorage: { getItem: () => null },
    PuppetClientAccountStore: null,
    ServerPlayerExtensionSettingsSync() {}
  };
  const context = vm.createContext({ window, console: silentConsole, Date, Math, setTimeout, clearTimeout });
  vm.runInContext(read("Core/Control-State.js"), context, { filename: "Core/Control-State.js" });
  vm.runInContext(read("Core/Storage.js"), context, { filename: "Core/Storage.js" });
  vm.runInContext(read("Core/Puppet-Core.js"), context, { filename: "Core/Puppet-Core.js" });

  const store = window.PuppetClientStorage.create(ownId);
  let persistenceFails = false;
  if (options.wrapStore === true) {
    const wrapper = Object.assign({}, store);
    wrapper.saveImposedControlWithHistory = (...args) => {
      if (persistenceFails) throw new Error("simulated storage failure");
      return store.saveImposedControlWithHistory(...args);
    };
    wrapper.saveImposedControl = (...args) => {
      if (persistenceFails) throw new Error("simulated storage failure");
      return store.saveImposedControl(...args);
    };
    window.PuppetClientAccountStore = wrapper;
  } else {
    window.PuppetClientAccountStore = store;
  }

  if (!options.skipRelationship) {
    const rel = store.getRelationshipRecord();
    rel.parent = { memberNumber: puppeteerId, bondId: "bond:r1" };
    store.saveRelationshipRecord(rel);
  }

  const sent = [];
  let subscriber = null;
  const transport = {
    subscribe(fn) {
      subscriber = fn;
      return () => { if (subscriber === fn) subscriber = null; };
    },
    send(packet) {
      sent.push(plain(packet));
      return true;
    }
  };
  const puppet = window.PuppetClientPuppetCore.create({
    id: ownId,
    authorizePuppeteer: id => String(id) === puppeteerId
  });
  puppet.attachTransport(transport);

  const env = {
    window, player, store, puppet, sent, calls: [], runtime: new Map(),
    setPersistenceFailure(value) { persistenceFails = value === true; },
    registerControl(controlId, registerOptions) {
      registerControl(env, controlId, registerOptions);
    },
    get subscriber() { return subscriber; }
  };
  return env;
}

// ---------------------------------------------------------------------------
// 1. getControlInfo
// ---------------------------------------------------------------------------

test("getControlInfo reports registered executors and clones default payloads", () => {
  const env = createEnv();
  env.registerControl("sedate", { defaultPayload: SEDATE_DEFAULT, clear: true });
  env.registerControl("blindness", { defaultPayload: BLINDNESS_DEFAULT, clear: false });

  assert.equal(env.puppet.getControlInfo("missing-control"), null);
  assert.equal(env.puppet.getControlInfo(""), null);
  assert.equal(env.puppet.getControlInfo(null), null);

  const sedate = env.puppet.getControlInfo("sedate");
  assert.equal(sedate.controlId, "sedate");
  assert.equal(sedate.hasSet, true);
  assert.equal(sedate.hasClear, true);
  assert.deepEqual(plain(sedate.defaultPayload), SEDATE_DEFAULT);

  sedate.defaultPayload.blockCommunication = true;
  assert.deepEqual(plain(env.puppet.getControlInfo("sedate").defaultPayload), SEDATE_DEFAULT,
    "mutating the returned default payload does not leak into later reads");

  const blindness = env.puppet.getControlInfo("blindness");
  assert.equal(blindness.hasSet, true);
  assert.equal(blindness.hasClear, false);
  assert.deepEqual(plain(blindness.defaultPayload), BLINDNESS_DEFAULT);
  env.puppet.stop();
});

// ---------------------------------------------------------------------------
// 2. applyControlLocally happy path
// ---------------------------------------------------------------------------

test("applyControlLocally applies, revisions, persists history, announces presence and clears", async () => {
  const env = createEnv();
  env.registerControl("sedate", { defaultPayload: SEDATE_DEFAULT, clear: true });
  assert.ok(env.subscriber, "transport is attached");

  const first = await env.puppet.applyControlLocally({
    controlId: "sedate",
    payload: VALID_SEDATE,
    puppeteerId: "2",
    operationId: "tarot-op-1"
  });
  assert.equal(first.ok, true);
  assert.equal(first.controlId, "sedate");
  assert.equal(first.action, "set");
  assert.equal(first.command, "sedate.set");
  assert.equal(first.record.revision, 1);
  assert.equal(first.record.enabled, true);
  assert.equal(first.record.status, "active");
  assert.equal(first.record.applied, true);
  assert.equal(first.record.source, "puppeteer");
  assert.equal(first.record.updatedBy, "2");
  assert.equal(first.record.relationshipId, "bond:r1");
  assert.equal(first.record.operationId, "tarot-op-1");
  assert.deepEqual(plain(first.record.payload), VALID_SEDATE);

  const applied = env.runtime.get("sedate");
  assert.deepEqual(applied, VALID_SEDATE, "existing executor handler applied the payload");
  const firstCall = env.calls[0];
  assert.equal(firstCall.controlId, "sedate");
  assert.equal(firstCall.action, "set");
  assert.equal(firstCall.isRestore, false);
  assert.equal(firstCall.controlId, "sedate");
  assert.equal(firstCall.command, "sedate.set");
  assert.equal(firstCall.controlRevision, 1);
  assert.equal(firstCall.relationshipId, "bond:r1");
  assert.equal(firstCall.puppeteerId, "2");

  let stored = env.store.getImposedControl("2", "sedate");
  assert.equal(stored.revision, 1);
  assert.equal(stored.operationId, "tarot-op-1");
  assert.equal(env.store.getControlHistory().length, 1);
  assert.equal(env.store.getControlHistory()[0].action, "set");
  assert.equal(env.store.getControlHistory()[0].revision, 1);
  assert.equal(env.store.getControlHistory()[0].operationId, "tarot-op-1");
  assert.equal(env.store.getControlHistory()[0].id, "local-tarot-op-1");
  assert.ok(env.puppet.getControlStatus().includes("sedate"), "control is reported as applied");
  const presences = env.sent.filter(packet => packet.kind === "presence");
  assert.equal(presences.length, 1, "presence is announced after local apply");
  assert.equal(presences[0].to, "2");
  assert.equal(presences[0].from, "1");

  const second = await env.puppet.applyControlLocally({
    controlId: "sedate",
    payload: VALID_SEDATE_2,
    puppeteerId: "2",
    operationId: "tarot-op-2"
  });
  assert.equal(second.ok, true);
  assert.equal(second.record.revision, 2);
  assert.equal(second.record.operationId, "tarot-op-2");
  assert.deepEqual(plain(second.record.payload), VALID_SEDATE_2);
  assert.deepEqual(env.runtime.get("sedate"), VALID_SEDATE_2);
  assert.equal(env.calls.at(-1).isRestore, false);
  assert.equal(env.calls.at(-1).controlRevision, 2);
  stored = env.store.getImposedControl("2", "sedate");
  assert.equal(stored.revision, 2);
  assert.equal(env.store.getControlHistory().length, 2);
  assert.equal(env.store.getControlHistory()[1].action, "set");
  assert.equal(env.store.getControlHistory()[1].revision, 2);

  const cleared = await env.puppet.applyControlLocally({
    controlId: "sedate",
    action: "clear",
    puppeteerId: "2",
    operationId: "tarot-op-clear"
  });
  assert.equal(cleared.ok, true);
  assert.equal(cleared.action, "clear");
  assert.equal(cleared.command, "sedate.clear");
  assert.equal(cleared.record.revision, 3);
  assert.equal(cleared.record.enabled, false);
  assert.equal(cleared.record.status, "disabled");
  assert.equal(cleared.record.applied, false);
  assert.equal(cleared.record.operationId, "tarot-op-clear");
  assert.deepEqual(plain(cleared.record.payload), {});
  assert.equal(env.runtime.has("sedate"), false);
  const clearCall = env.calls.at(-1);
  assert.equal(clearCall.action, "clear");
  assert.equal(clearCall.isRestore, false);
  assert.equal(clearCall.controlId, "sedate");
  assert.equal(clearCall.controlRevision, 3);
  stored = env.store.getImposedControl("2", "sedate");
  assert.equal(stored.revision, 3);
  assert.equal(stored.enabled, false);
  assert.equal(stored.status, "disabled");
  const history = env.store.getControlHistory();
  assert.equal(history.length, 3);
  assert.equal(history[2].action, "clear");
  assert.equal(history[2].enabled, false);
  assert.equal(history[2].revision, 3);
  assert.equal(env.puppet.getControlStatus().includes("sedate"), false,
    "cleared control is removed from applied status");
  env.puppet.stop();
});

test("applyControlLocally fails closed for missing clear/set executors and invalid payloads", async () => {
  const env = createEnv();
  env.registerControl("blindness", { defaultPayload: BLINDNESS_DEFAULT, clear: false });

  const noClear = await env.puppet.applyControlLocally({
    controlId: "blindness", action: "clear", puppeteerId: "2"
  });
  assert.equal(noClear.ok, false);
  assert.equal(noClear.error.code, "CONTROL_UNAVAILABLE");
  assert.equal(env.store.getImposedControl("2", "blindness"), null);
  assert.equal(env.calls.length, 0);

  const noExecutor = await env.puppet.applyControlLocally({
    controlId: "interface-control", payload: { blockWardrobe: true }, puppeteerId: "2"
  });
  assert.equal(noExecutor.ok, false);
  assert.equal(noExecutor.error.code, "CONTROL_UNAVAILABLE");

  for (const badPayload of [null, [], "text", 12]) {
    const invalid = await env.puppet.applyControlLocally({
      controlId: "blindness", payload: badPayload, puppeteerId: "2"
    });
    assert.equal(invalid.ok, false, "invalid payload rejected: " + JSON.stringify(badPayload));
    assert.equal(invalid.error.code, "INVALID_PAYLOAD");
  }
  assert.equal(env.calls.length, 0, "no handler runs for rejected local calls");
  assert.equal(env.store.getImposedControl("2", "blindness"), null);
  env.puppet.stop();
});

test("applyControlLocally generates a safe operation id when omitted or invalid and enforces effective state", async () => {
  const env = createEnv();
  env.registerControl("sedate", { defaultPayload: SEDATE_DEFAULT, clear: true });
  env.registerControl("blindness", { defaultPayload: BLINDNESS_DEFAULT, clear: false });

  const generated = await env.puppet.applyControlLocally({
    controlId: "sedate", payload: VALID_SEDATE, puppeteerId: "2"
  });
  assert.equal(generated.ok, true);
  assert.match(generated.record.operationId, /^[A-Za-z0-9._:-]{1,200}$/);
  assert.match(generated.record.operationId, /^local-sedate-r1-/);

  const sanitised = await env.puppet.applyControlLocally({
    controlId: "sedate", payload: VALID_SEDATE_2, puppeteerId: "2", operationId: "bad id!"
  });
  assert.equal(sanitised.ok, true);
  assert.match(sanitised.record.operationId, /^local-sedate-r2-/);
  assert.notEqual(sanitised.record.operationId, generated.record.operationId);

  const disabledPayload = { ...BLINDNESS_DEFAULT, blurEnabled: false, blackoutEnabled: false };
  const disabled = await env.puppet.applyControlLocally({
    controlId: "blindness", payload: disabledPayload, puppeteerId: "2", operationId: "tarot-op-blind-off"
  });
  assert.equal(disabled.ok, true);
  assert.equal(env.calls.at(-1).action, "set", "handler still receives the requested payload");
  assert.deepEqual(plain(disabled.record.payload), disabledPayload);
  assert.equal(disabled.record.enabled, false, "effectiveEnabled decides the active state");
  assert.equal(disabled.record.status, "disabled");
  assert.equal(disabled.record.applied, false);
  assert.equal(disabled.record.appliedAt, null);
  assert.equal(env.puppet.getControlStatus().includes("blindness"), false);
  env.puppet.stop();
});

// ---------------------------------------------------------------------------
// 3. Tether and permission failures
// ---------------------------------------------------------------------------

test("applyControlLocally rejects missing tether, wrong Puppeteer, invalid identity and sealed relationships", async () => {
  const missing = createEnv({ skipRelationship: true });
  missing.registerControl("sedate", { defaultPayload: SEDATE_DEFAULT, clear: true });
  const untethered = await missing.puppet.applyControlLocally({
    controlId: "sedate", payload: VALID_SEDATE, puppeteerId: "2"
  });
  assert.equal(untethered.ok, false);
  assert.equal(untethered.error.code, "NOT_TETHERED");
  assert.equal(missing.calls.length, 0, "handler never runs without a tether");
  assert.equal(missing.store.getImposedControl("2", "sedate"), null);
  missing.puppet.stop();

  const env = createEnv();
  env.registerControl("sedate", { defaultPayload: SEDATE_DEFAULT, clear: true });
  const wrongTarget = await env.puppet.applyControlLocally({
    controlId: "sedate", payload: VALID_SEDATE, puppeteerId: "3"
  });
  assert.equal(wrongTarget.ok, false);
  assert.equal(wrongTarget.error.code, "NOT_TETHERED");
  const invalidId = await env.puppet.applyControlLocally({
    controlId: "sedate", payload: VALID_SEDATE, puppeteerId: "not-a-member"
  });
  assert.equal(invalidId.ok, false);
  assert.equal(invalidId.error.code, "INVALID_PUPPETEER");
  assert.equal(env.calls.length, 0);

  const sealedRecord = env.store.getRelationshipRecord();
  sealedRecord.seal = true;
  env.store.saveRelationshipRecord(sealedRecord);
  const sealed = await env.puppet.applyControlLocally({
    controlId: "sedate", payload: VALID_SEDATE, puppeteerId: "2"
  });
  assert.equal(sealed.ok, false);
  assert.equal(sealed.error.code, "SEALED", "existing seal permissions still block control changes");
  assert.equal(env.calls.length, 0, "no handler runs while controls are sealed");
  assert.equal(env.store.getImposedControl("2", "sedate"), null);
  env.puppet.stop();
});

// ---------------------------------------------------------------------------
// 4. Rollback paths
// ---------------------------------------------------------------------------

test("applyControlLocally rolls back to the previous active record when a handler throws", async () => {
  const env = createEnv();
  env.registerControl("sedate", {
    defaultPayload: SEDATE_DEFAULT,
    clear: true,
    applyBeforeThrow: true,
    fail: payload => payload.blockCommunication === true,
    errorMessage: "simulated sedate failure"
  });

  const seeded = await env.puppet.applyControlLocally({
    controlId: "sedate", payload: VALID_SEDATE, puppeteerId: "2", operationId: "tarot-op-seed"
  });
  assert.equal(seeded.ok, true);
  const callsBefore = env.calls.length;

  const failingPayload = { blockSelfEscape: false, blockTyingOthers: false, blockCommunication: true };
  const failed = await env.puppet.applyControlLocally({
    controlId: "sedate", payload: failingPayload, puppeteerId: "2", operationId: "tarot-op-fail"
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.error.code, "APPLY_FAILED");
  assert.match(failed.error.message, /simulated sedate failure/);

  assert.ok(env.calls.length >= callsBefore + 2, "failing set followed by rollback replay");
  const failingCall = env.calls[callsBefore];
  assert.equal(failingCall.action, "set");
  assert.equal(failingCall.isRestore, false);
  assert.deepEqual(failingCall.payload, failingPayload);
  const rollbackCall = env.calls.at(-1);
  assert.equal(rollbackCall.action, "set");
  assert.equal(rollbackCall.isRestore, true, "rollback replays the previous record in restore mode");
  assert.equal(rollbackCall.controlId, "sedate");
  assert.equal(rollbackCall.controlRevision, 1);
  assert.deepEqual(rollbackCall.payload, VALID_SEDATE);

  assert.deepEqual(env.runtime.get("sedate"), VALID_SEDATE, "runtime is restored to the previous state");
  const stored = env.store.getImposedControl("2", "sedate");
  assert.equal(stored.revision, 1);
  assert.equal(stored.operationId, "tarot-op-seed");
  assert.deepEqual(plain(stored.payload), VALID_SEDATE, "failed payload was never persisted");
  const history = env.store.getControlHistory();
  assert.equal(history.length, 1);
  assert.equal(history[0].operationId, "tarot-op-seed");
  env.puppet.stop();
});

test("applyControlLocally rolls back to clear/default when a first apply throws", async () => {
  const clearEnv = createEnv();
  clearEnv.registerControl("sedate", {
    defaultPayload: SEDATE_DEFAULT, clear: true, applyBeforeThrow: true,
    fail: () => true, errorMessage: "first apply failed"
  });
  const clearResult = await clearEnv.puppet.applyControlLocally({
    controlId: "sedate", payload: VALID_SEDATE, puppeteerId: "2", operationId: "tarot-op-first-fail"
  });
  assert.equal(clearResult.ok, false);
  assert.equal(clearResult.error.code, "APPLY_FAILED");
  assert.equal(clearEnv.runtime.has("sedate"), false);
  assert.equal(clearEnv.store.getImposedControl("2", "sedate"), null);
  assert.equal(clearEnv.store.getControlHistory().length, 0);
  const rollback = clearEnv.calls.at(-1);
  assert.equal(rollback.action, "clear");
  assert.equal(rollback.isRestore, true);
  assert.equal(rollback.controlId, "sedate");
  clearEnv.puppet.stop();

  const defaultEnv = createEnv();
  defaultEnv.registerControl("blindness", {
    defaultPayload: BLINDNESS_DEFAULT, clear: false, applyBeforeThrow: true,
    fail: payload => payload && payload.blurEnabled === true,
    errorMessage: "blindness failed"
  });
  const defaultResult = await defaultEnv.puppet.applyControlLocally({
    controlId: "blindness",
    payload: { ...BLINDNESS_DEFAULT, blurEnabled: true, blurStrength: 60 },
    puppeteerId: "2",
    operationId: "tarot-op-blind-fail"
  });
  assert.equal(defaultResult.ok, false);
  assert.equal(defaultResult.error.code, "APPLY_FAILED");
  assert.deepEqual(defaultEnv.runtime.get("blindness"), BLINDNESS_DEFAULT,
    "rollback resets blindness to its disabled default state");
  const defaultRollback = defaultEnv.calls.at(-1);
  assert.equal(defaultRollback.action, "set");
  assert.equal(defaultRollback.isRestore, true);
  assert.deepEqual(defaultRollback.payload, BLINDNESS_DEFAULT,
    "rollback uses the executor's default payload when no clear command exists");
  assert.equal(defaultEnv.store.getImposedControl("2", "blindness"), null);
  defaultEnv.puppet.stop();
});

test("applyControlLocally returns PERSISTENCE_FAILED and rolls back both first and later applies", async () => {
  const env = createEnv({ wrapStore: true });
  env.registerControl("sedate", { defaultPayload: SEDATE_DEFAULT, clear: true });

  env.setPersistenceFailure(true);
  const first = await env.puppet.applyControlLocally({
    controlId: "sedate", payload: VALID_SEDATE, puppeteerId: "2", operationId: "tarot-op-persist-1"
  });
  assert.equal(first.ok, false);
  assert.equal(first.error.code, "PERSISTENCE_FAILED");
  assert.equal(env.runtime.has("sedate"), false, "runtime rolled back via clear");
  assert.equal(env.calls.at(-1).action, "clear");
  assert.equal(env.calls.at(-1).isRestore, true);
  assert.equal(env.store.getImposedControl("2", "sedate"), null);
  assert.equal(env.store.getControlHistory().length, 0);
  assert.equal(env.puppet.getControlStatus().includes("sedate"), false);

  env.setPersistenceFailure(false);
  const seeded = await env.puppet.applyControlLocally({
    controlId: "sedate", payload: VALID_SEDATE, puppeteerId: "2", operationId: "tarot-op-persist-seed"
  });
  assert.equal(seeded.ok, true);
  const callsBefore = env.calls.length;

  env.setPersistenceFailure(true);
  const second = await env.puppet.applyControlLocally({
    controlId: "sedate", payload: VALID_SEDATE_2, puppeteerId: "2", operationId: "tarot-op-persist-2"
  });
  assert.equal(second.ok, false);
  assert.equal(second.error.code, "PERSISTENCE_FAILED");
  const rollback = env.calls.at(-1);
  assert.equal(env.calls.length >= callsBefore + 2, true, "failing set then rollback replay");
  assert.equal(rollback.action, "set");
  assert.equal(rollback.isRestore, true);
  assert.deepEqual(rollback.payload, VALID_SEDATE);
  assert.deepEqual(env.runtime.get("sedate"), VALID_SEDATE);
  const stored = env.store.getImposedControl("2", "sedate");
  assert.equal(stored.revision, 1);
  assert.equal(stored.operationId, "tarot-op-persist-seed");
  assert.deepEqual(plain(stored.payload), VALID_SEDATE);
  assert.equal(env.store.getControlHistory().length, 1);
  env.puppet.stop();
});

test("applyControlLocally fails closed when the tether changes while the handler runs", async () => {
  const env = createEnv();
  let setCalls = 0;
  env.puppet.registerCommand("sedate.set", (payload, ctx) => {
    setCalls += 1;
    env.calls.push({ controlId: "sedate", action: "set", payload: plain(payload), ...contextSnapshot(ctx) });
    env.runtime.set("sedate", plain(payload));
    const rel = env.store.getRelationshipRecord();
    rel.parent = { memberNumber: "999", bondId: "bond:other" };
    env.store.saveRelationshipRecord(rel);
    return plain(payload);
  }, { controlId: "sedate", action: "set", defaultPayload: SEDATE_DEFAULT });
  env.puppet.registerCommand("sedate.clear", (payload, ctx) => {
    env.calls.push({ controlId: "sedate", action: "clear", payload: {}, ...contextSnapshot(ctx) });
    env.runtime.delete("sedate");
    return { cleared: true };
  }, { controlId: "sedate", action: "clear" });

  const result = await env.puppet.applyControlLocally({
    controlId: "sedate", payload: VALID_SEDATE, puppeteerId: "2", operationId: "tarot-op-role-change"
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "ROLE_CHANGED");
  assert.equal(setCalls, 1);
  assert.equal(env.runtime.has("sedate"), false, "runtime is reset off after a mid-handler role change");
  const rollback = env.calls.at(-1);
  assert.equal(rollback.action, "clear");
  assert.equal(rollback.isRestore, true);
  assert.equal(env.store.getImposedControl("2", "sedate"), null);
  assert.equal(env.store.getControlHistory().length, 0);
  assert.equal(env.puppet.getControlStatus().includes("sedate"), false);
  env.puppet.stop();
});

// ---------------------------------------------------------------------------
// 5. Control-State Tarot classification and effective state
// ---------------------------------------------------------------------------

test("Control-State classifies tarot-cards commands and derives enabled state from lifecycle phases", () => {
  const env = createEnv();
  const Controls = env.window.PuppetClientControls;

  const setSpec = Controls.classifyCommand("tarot-cards.set");
  assert.equal(setSpec.controlId, "tarot-cards");
  assert.equal(setSpec.action, "set");
  assert.equal(setSpec.persistent, true);
  const clearSpec = Controls.classifyCommand("tarot-cards.clear");
  assert.equal(clearSpec.controlId, "tarot-cards");
  assert.equal(clearSpec.action, "clear");
  assert.equal(clearSpec.persistent, true);
  const getSpec = Controls.classifyCommand("tarot-cards.get");
  assert.equal(getSpec.controlId, "tarot-cards");
  assert.equal(getSpec.action, "get");
  assert.equal(getSpec.persistent, false);
  assert.equal(Controls.commandForControl("tarot-cards", "set"), "tarot-cards.set");
  assert.equal(Controls.commandForControl("tarot-cards", "clear"), "tarot-cards.clear");

  for (const phase of ["offer", "sent", "awaiting-selection", "applying", "active"]) {
    assert.equal(Controls.effectiveEnabled("tarot-cards", { phase }, "set"), true,
      "phase is active: " + phase);
  }
  for (const phase of ["end", "ended", "expired", "cancelled", "failed", "draft", "generated"]) {
    assert.equal(Controls.effectiveEnabled("tarot-cards", { phase }, "set"), false,
      "phase is inactive: " + phase);
  }
  assert.equal(Controls.effectiveEnabled("tarot-cards", {}, "set"), false);
  assert.equal(Controls.effectiveEnabled("tarot-cards", { phase: "active" }, "clear"), false);

  const record = Controls.createRecord({
    controlId: "tarot-cards",
    enabled: Controls.effectiveEnabled("tarot-cards", { phase: "offer" }, "set"),
    puppetAccountId: "1",
    puppeteerAccountId: "2",
    relationshipId: "bond:r1",
    revision: 1,
    updatedAt: Date.now(),
    updatedBy: "2",
    source: "puppeteer",
    status: "confirmed",
    payload: {
      phase: "offer",
      sessionId: TAROT_SESSION,
      difficulty: "easy",
      cardCount: 2,
      minMinutes: 5,
      maxMinutes: 60,
      cards: []
    },
    applied: true,
    appliedAt: Date.now(),
    lastError: null,
    operationId: "tarot-op-offer"
  });
  assert.equal(record.controlId, "tarot-cards");
  assert.equal(record.enabled, true);
  assert.equal(record.payload.sessionId, TAROT_SESSION);
  assert.equal(record.operationId, "tarot-op-offer");
  assert.equal(Object.isFrozen(record), true);
  env.puppet.stop();
});

// ---------------------------------------------------------------------------
// 6. Active Model Tarot predicates
// ---------------------------------------------------------------------------

function loadActiveModel() {
  const window = { console: silentConsole };
  window.window = window;
  const context = vm.createContext({ window, console: silentConsole, Date, Math });
  vm.runInContext(read("Features/Active-Model.js"), context, { filename: "Features/Active-Model.js" });
  return window.PuppetClientActiveModel;
}

function tarotSnapshot(payload, options = {}) {
  const hasRecord = options.record !== false;
  return {
    peer: { id: "2", label: "Puppet", bonded: true, metadata: {} },
    record: hasRecord ? {
      controlId: "tarot-cards",
      enabled: options.enabled !== false,
      payload,
      status: options.status || "confirmed",
      revision: 1
    } : null,
    state: options.state === undefined ? null : options.state,
    confirmedState: null,
    draft: null
  };
}

test("Active Model reports Tarot Cards active only for live lifecycle phases in usable records", () => {
  const model = loadActiveModel();
  const isActive = (id, snapshot) => model.isActive(id, snapshot);

  for (const phase of ["offer", "awaiting-selection", "applying", "active"]) {
    assert.equal(isActive("tarot-cards", tarotSnapshot({ phase, sessionId: TAROT_SESSION })), true,
      "record phase active: " + phase);
  }
  for (const phase of ["ended", "expired", "cancelled", "failed", "draft", "generated", "end"]) {
    assert.equal(isActive("tarot-cards", tarotSnapshot({ phase, sessionId: TAROT_SESSION }, { enabled: false })), false,
      "terminal phase inactive: " + phase);
  }
  assert.equal(isActive("tarot-cards", tarotSnapshot({ phase: "ended", sessionId: TAROT_SESSION }, { enabled: true })), false,
    "a terminal payload is never active even if a stale enabled flag remains");
  assert.equal(isActive("tarot-cards", tarotSnapshot({})), false);
  assert.equal(isActive("tarot-cards", tarotSnapshot({ phase: "active" }, { status: "pending" })), false,
    "pending requested records are not confirmed activity");
  assert.equal(isActive("tarot-cards", tarotSnapshot({ phase: "active" }, { status: "failed" })), false,
    "failed requested records are not applied");
  assert.equal(isActive("tarot-cards", tarotSnapshot({ phase: "awaiting-selection" }, { record: false })), false);
  assert.equal(isActive("tarot-cards", tarotSnapshot({ phase: "active" }, { record: false, state: { phase: "active", sessionId: TAROT_SESSION } })), true,
    "confirmed state fallback remains supported");
  assert.equal(isActive("tarot-cards", null), false);
  assert.equal(isActive("tarot-cards", { peer: null }), false);
  assert.equal(isActive("tarot cards", tarotSnapshot({ phase: "active" })), false,
    "invalid ids fail closed");
});

// ---------------------------------------------------------------------------
// 7. Active Actions quick-disable planning
// ---------------------------------------------------------------------------

function loadActiveActions() {
  const window = { console: silentConsole };
  window.window = window;
  const context = vm.createContext({ window, console: silentConsole, Date, Math });
  vm.runInContext(read("Features/Mini-Controls-Shared.js"), context, { filename: "Features/Mini-Controls-Shared.js" });
  vm.runInContext(read("Features/Active-Actions.js"), context, { filename: "Features/Active-Actions.js" });
  return window.PuppetClientActiveActions;
}

test("Active Actions ends a Tarot session by session id or clears when no valid session exists", () => {
  const actions = loadActiveActions();
  for (const phase of ["offer", "awaiting-selection", "active"]) {
    const plan = actions.planDisable("tarot-cards", tarotSnapshot({ phase, sessionId: TAROT_SESSION }));
    assert.ok(plan, "plan exists for " + phase);
    assert.equal(plan.command, "tarot-cards.set");
    assert.deepEqual(plain(plan.payload), { phase: "end", sessionId: TAROT_SESSION });
    assert.equal(plan.settingKey, null);
    assert.equal(plan.settingValue, null);
    assert.equal(plan.publishState, undefined);
  }

  const fallbackCases = [
    tarotSnapshot({ phase: "active" }),
    tarotSnapshot({ phase: "active", sessionId: "short" }),
    tarotSnapshot({ phase: "active", sessionId: "invalid session id!" }),
    tarotSnapshot({ phase: "active" }, { status: "pending", state: null }),
    tarotSnapshot(null, { record: false, state: {} })
  ];
  for (const snapshot of fallbackCases) {
    const plan = actions.planDisable("tarot-cards", snapshot);
    assert.ok(plan, "fallback plan exists");
    assert.equal(plan.command, "tarot-cards.clear", "no valid session uses tarot-cards.clear");
    assert.deepEqual(plain(plan.payload), {});
    assert.equal(plan.settingKey, null);
    assert.equal(plan.publishState, undefined);
  }

  const future = actions.planDisable("future-control", tarotSnapshot({ phase: "active", sessionId: TAROT_SESSION }));
  assert.equal(future.command, "future-control.clear", "generic fallback for other controls is untouched");
  assert.deepEqual(plain(future.payload), {});
});
