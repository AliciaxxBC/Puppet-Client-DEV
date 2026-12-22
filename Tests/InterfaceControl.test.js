"use strict";

// Focused coverage for the Interface Control shared model and Puppet executor
// coordinator: strict command validation, controller delegation, rollback on
// failed apply, lifecycle cleanup and no network traffic.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const sharedSource = read("Features/Interface-Control-Shared.js");
const executorSource = read("Features/Executors/Interface-Control.js");

const plain = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

function loadShared() {
  const window = { console: silentConsole };
  window.window = window;
  const context = vm.createContext({ window, console: silentConsole });
  vm.runInContext(sharedSource, context, { filename: "Features/Interface-Control-Shared.js" });
  return window.PuppetClientInterfaceControlShared;
}

const DEFAULTS = Object.freeze({
  blockLeaving: false,
  blockWardrobe: false,
  blockPlayerInteraction: false,
  blockSelf: false
});

test("shared model exposes the interface-control schema and safe defaults", () => {
  const SHARED = loadShared();
  assert.ok(SHARED, "shared global is exported");
  assert.equal(Object.isFrozen(SHARED), true, "shared API is frozen");
  assert.equal(SHARED.CONTROL_ID, "interface-control");
  assert.deepEqual(plain(SHARED.FIELDS), [
    "blockLeaving", "blockWardrobe", "blockPlayerInteraction", "blockSelf"
  ]);
  assert.equal(Object.isFrozen(SHARED.FIELDS), true, "fields list is frozen");

  const first = SHARED.defaults();
  const second = SHARED.defaults();
  assert.deepEqual(plain(first), DEFAULTS);
  assert.notEqual(first, second, "defaults returns a fresh object");
  first.blockLeaving = true;
  assert.equal(SHARED.defaults().blockLeaving, false, "defaults is not shared mutable state");
});

test("sanitiseInterfaceControl is lenient and only accepts real true booleans", () => {
  const SHARED = loadShared();
  assert.deepEqual(plain(SHARED.sanitiseInterfaceControl(null)), DEFAULTS);
  assert.deepEqual(plain(SHARED.sanitiseInterfaceControl(undefined)), DEFAULTS);
  assert.deepEqual(plain(SHARED.sanitiseInterfaceControl([])), DEFAULTS);
  assert.deepEqual(plain(SHARED.sanitiseInterfaceControl("true")), DEFAULTS);
  assert.deepEqual(plain(SHARED.sanitiseInterfaceControl({
    blockLeaving: 1,
    blockWardrobe: "true",
    blockPlayerInteraction: {},
    blockSelf: true
  })), {
    blockLeaving: false,
    blockWardrobe: false,
    blockPlayerInteraction: false,
    blockSelf: true
  });
  assert.deepEqual(plain(SHARED.sanitiseInterfaceControl({
    blockLeaving: true,
    blockWardrobe: true,
    blockPlayerInteraction: true,
    blockSelf: false,
    extra: "ignored"
  })), {
    blockLeaving: true,
    blockWardrobe: true,
    blockPlayerInteraction: true,
    blockSelf: false
  });
  assert.deepEqual(plain(SHARED.sanitise({ blockWardrobe: true })), {
    blockLeaving: false,
    blockWardrobe: true,
    blockPlayerInteraction: false,
    blockSelf: false
  }, "sanitise alias exists");
});

test("normaliseInterfaceControl is strict and returns a plain clone", () => {
  const SHARED = loadShared();
  for (const invalid of [
    null, undefined, [], "set", 1, {},
    { blockLeaving: true, blockWardrobe: true, blockPlayerInteraction: true },
    { blockLeaving: 1, blockWardrobe: false, blockPlayerInteraction: false, blockSelf: false },
    { blockLeaving: true, blockWardrobe: "false", blockPlayerInteraction: false, blockSelf: false },
    { blockLeaving: true, blockWardrobe: false, blockPlayerInteraction: false, blockSelf: null }
  ]) {
    assert.equal(SHARED.normaliseInterfaceControl(invalid), null);
  }

  const input = {
    blockLeaving: true,
    blockWardrobe: false,
    blockPlayerInteraction: true,
    blockSelf: true,
    futureField: "ignored"
  };
  const result = SHARED.normaliseInterfaceControl(input);
  assert.deepEqual(plain(result), {
    blockLeaving: true,
    blockWardrobe: false,
    blockPlayerInteraction: true,
    blockSelf: true
  });
  assert.notEqual(result, input, "returns a new object");
  result.blockLeaving = false;
  assert.equal(input.blockLeaving, true, "input is not mutated");
  assert.deepEqual(plain(SHARED.normalise(plain(DEFAULTS))), DEFAULTS, "normalise alias exists");
  assert.deepEqual(plain(SHARED.clone({ a: { b: 1 } })), { a: { b: 1 } });
  assert.equal(SHARED.clone(null), null);
  assert.equal(SHARED.clone(undefined), undefined);
});

test("shared restriction helpers apply the Also Block Self rule", () => {
  const SHARED = loadShared();
  assert.equal(SHARED.isActive(DEFAULTS), false);
  assert.equal(SHARED.isActive({ ...DEFAULTS, blockSelf: true }), false,
    "Also Block Self alone does not activate the control");
  assert.equal(SHARED.isActive({ ...DEFAULTS, blockLeaving: true }), true);
  assert.equal(SHARED.isActive({ ...DEFAULTS, blockWardrobe: true }), true);
  assert.equal(SHARED.isActive({ ...DEFAULTS, blockPlayerInteraction: true }), true);

  assert.equal(SHARED.isLeavingBlocked({ ...DEFAULTS, blockLeaving: true }), true);
  assert.equal(SHARED.isLeavingBlocked({ ...DEFAULTS, blockWardrobe: true }), false);
  assert.equal(SHARED.isWardrobeBlocked({ ...DEFAULTS, blockWardrobe: true }), true);
  assert.equal(SHARED.isWardrobeBlocked({ ...DEFAULTS, blockLeaving: true }), false);
  assert.equal(SHARED.isLeavingBlocked(null), false);
  assert.equal(SHARED.isWardrobeBlocked(null), false);

  const othersOnly = { ...DEFAULTS, blockPlayerInteraction: true, blockSelf: false };
  assert.equal(SHARED.isPlayerInteractionBlocked(othersOnly, false), true);
  assert.equal(SHARED.isPlayerInteractionBlocked(othersOnly), true);
  assert.equal(SHARED.isPlayerInteractionBlocked(othersOnly, true), false);

  const withSelf = { ...DEFAULTS, blockPlayerInteraction: true, blockSelf: true };
  assert.equal(SHARED.isPlayerInteractionBlocked(withSelf, false), true);
  assert.equal(SHARED.isPlayerInteractionBlocked(withSelf, true), true);

  assert.equal(SHARED.isPlayerInteractionBlocked({ ...DEFAULTS, blockSelf: true }, false), false);
  assert.equal(SHARED.isPlayerInteractionBlocked({ ...DEFAULTS, blockSelf: true }, true), false);
  assert.equal(SHARED.isPlayerInteractionBlocked(null, false), false);
});

function createCoordinatorEnv(options) {
  const opts = options || {};
  const window = {
    console: silentConsole,
    PuppetClientModSDK: { api: { hookFunction() { return () => {}; } } }
  };
  window.window = window;
  const serverSendCalls = [];
  window.ServerSend = (...args) => { serverSendCalls.push(args); };
  let capturedModule = null;
  window.PuppetClientPuppetFeatures = {
    registerModule(definition) { capturedModule = definition; }
  };
  const context = vm.createContext({ window, console: silentConsole });
  vm.runInContext(sharedSource, context, { filename: "Features/Interface-Control-Shared.js" });
  vm.runInContext(executorSource, context, { filename: "Features/Executors/Interface-Control.js" });
  assert.ok(capturedModule, "executor registers its Puppet feature module");
  assert.equal(capturedModule.id, "interface-control");

  const applyLog = [];
  const destroyLog = [];
  const controllers = [];
  const makeController = name => ({
    apply(state) {
      const snapshot = plain(state);
      applyLog.push({ name, state: snapshot });
      const hook = opts.onApply && opts.onApply[name];
      if (typeof hook === "function") hook(snapshot, makeController);
    },
    destroy() { destroyLog.push(name); }
  });
  for (const name of ["PuppetClientInterfaceLeaving", "PuppetClientInterfaceWardrobe", "PuppetClientInterfaceInteraction"]) {
    if (opts.missing === name) continue;
    const controller = makeController(name);
    controllers.push({ name, controller });
    window[name] = { create() { return controller; } };
  }

  const commands = new Map();
  const puppet = {
    registerCommand(name, handler, metadata) {
      commands.set(name, { handler, metadata });
      return () => { commands.delete(name); };
    }
  };

  const register = () => capturedModule.register(puppet);
  const set = payload => commands.get("interface-control.set").handler(payload);
  const clear = () => commands.get("interface-control.clear").handler();
  const get = () => commands.get("interface-control.get").handler();

  return {
    window, context, module: capturedModule, puppet, commands,
    controllers, applyLog, destroyLog, serverSendCalls,
    register, set, clear, get
  };
}

test("coordinator fails closed without Mod SDK or controller factories", () => {
  const noSdk = createCoordinatorEnv();
  delete noSdk.window.PuppetClientModSDK;
  assert.throws(() => noSdk.register(), /Mod SDK is unavailable/);
  assert.equal(noSdk.commands.size, 0);

  const missing = createCoordinatorEnv({ missing: "PuppetClientInterfaceWardrobe" });
  assert.throws(() => missing.register(), /PuppetClientInterfaceWardrobe/);
  assert.equal(missing.commands.size, 0, "no commands are registered on a failed install");
  assert.deepEqual(missing.destroyLog, [],
    "all factories are validated before any controller is created");
});

test("coordinator registers set/clear/get commands and applies controller state", () => {
  const env = createCoordinatorEnv();
  const cleanup = env.register();
  assert.equal(typeof cleanup, "function", "register returns its cleanup function");

  assert.deepEqual([...env.commands.keys()], [
    "interface-control.set", "interface-control.clear", "interface-control.get"
  ]);
  const setMeta = env.commands.get("interface-control.set").metadata;
  assert.equal(setMeta.controlId, "interface-control");
  assert.equal(setMeta.action, "set");
  assert.deepEqual(plain(setMeta.defaultPayload), DEFAULTS);
  assert.equal(env.commands.get("interface-control.clear").metadata.action, "clear");
  assert.equal(env.commands.get("interface-control.get").metadata.action, "get");

  // Fresh controllers are explicitly synced to the off state.
  assert.equal(env.applyLog.length, 3);
  assert.deepEqual(env.applyLog.map(entry => entry.name), [
    "PuppetClientInterfaceLeaving",
    "PuppetClientInterfaceWardrobe",
    "PuppetClientInterfaceInteraction"
  ]);
  for (const entry of env.applyLog) assert.deepEqual(entry.state, DEFAULTS);
  assert.deepEqual(plain(env.get()), DEFAULTS);

  const next = {
    blockLeaving: true,
    blockWardrobe: false,
    blockPlayerInteraction: true,
    blockSelf: true
  };
  const result = env.set(next);
  assert.deepEqual(plain(result), next, "set returns the applied state");
  assert.equal(env.applyLog.length, 6, "all three controllers receive the new state");
  for (const entry of env.applyLog.slice(3)) assert.deepEqual(entry.state, next);
  result.blockLeaving = false;
  assert.equal(env.get().blockLeaving, true, "returned state is a clone");

  assert.deepEqual(plain(env.set(plain(DEFAULTS))), DEFAULTS);
  assert.deepEqual(plain(env.get()), DEFAULTS);

  env.set({ blockLeaving: false, blockWardrobe: true, blockPlayerInteraction: false, blockSelf: false });
  const cleared = env.clear();
  assert.deepEqual(plain(cleared), DEFAULTS);
  assert.deepEqual(plain(env.get()), DEFAULTS);
  assert.deepEqual(env.applyLog.at(-1).state, DEFAULTS);

  cleanup();
  assert.equal(env.commands.size, 0, "cleanup unregisters every command");
  assert.deepEqual(env.destroyLog, [
    "PuppetClientInterfaceLeaving",
    "PuppetClientInterfaceWardrobe",
    "PuppetClientInterfaceInteraction"
  ]);
  assert.doesNotThrow(() => cleanup(), "cleanup is idempotent");
  assert.equal(env.destroyLog.length, 3);
  assert.equal(env.serverSendCalls.length, 0, "executor never sends network messages");
});

test("coordinator rejects invalid payloads without touching controllers", () => {
  const env = createCoordinatorEnv();
  const cleanup = env.register();
  const initialApplies = env.applyLog.length;
  for (const invalid of [
    undefined, null, [], "set",
    { blockLeaving: true },
    { blockLeaving: 1, blockWardrobe: false, blockPlayerInteraction: false, blockSelf: false },
    { blockLeaving: true, blockWardrobe: false, blockPlayerInteraction: false, blockSelf: "no" }
  ]) {
    assert.throws(() => env.set(invalid), /settings are invalid/);
  }
  assert.equal(env.applyLog.length, initialApplies, "invalid payload does not reach controllers");
  assert.deepEqual(plain(env.get()), DEFAULTS);
  cleanup();
});

test("coordinator rolls other controllers back when an apply fails", () => {
  let failOnState = null;
  const env = createCoordinatorEnv({
    onApply: {
      PuppetClientInterfaceWardrobe(state) {
        if (failOnState && state.blockWardrobe === failOnState.blockWardrobe &&
            state.blockLeaving === failOnState.blockLeaving) {
          throw new Error("wardrobe hook failure");
        }
      }
    }
  });
  const cleanup = env.register();
  const first = { blockLeaving: true, blockWardrobe: false, blockPlayerInteraction: false, blockSelf: false };
  env.set(first);

  const before = env.applyLog.length;
  failOnState = { blockWardrobe: true, blockLeaving: true };
  assert.throws(() => env.set({
    blockLeaving: true,
    blockWardrobe: true,
    blockPlayerInteraction: false,
    blockSelf: false
  }), /wardrobe hook failure/);
  assert.deepEqual(plain(env.get()), first, "internal state stays at the last applied state");
  const duringFailure = env.applyLog.slice(before);
  assert.deepEqual(duringFailure.at(-1), { name: "PuppetClientInterfaceInteraction", state: first },
    "later controllers are rolled back to the previous state");
  assert.ok(duringFailure.some(entry => entry.name === "PuppetClientInterfaceLeaving" && entry.state.blockLeaving === true &&
    entry.state.blockWardrobe === false && entry !== duringFailure[0]));

  failOnState = null;
  assert.doesNotThrow(() => env.set({
    blockLeaving: false,
    blockWardrobe: true,
    blockPlayerInteraction: false,
    blockSelf: false
  }));
  assert.equal(env.get().blockWardrobe, true);

  cleanup();
});

test("coordinator rejects invalid Puppet and controller contracts", () => {
  const env = createCoordinatorEnv();
  assert.throws(() => env.module.register({}), /valid Puppet Client PUPPET puppet/);

  const broken = createCoordinatorEnv();
  broken.window.PuppetClientInterfaceLeaving = { create() { return null; } };
  assert.throws(() => broken.register(), /apply\/destroy/);
  assert.equal(broken.commands.size, 0);

  const throwingFactory = createCoordinatorEnv();
  throwingFactory.window.PuppetClientInterfaceWardrobe = {
    create() { throw new Error("factory failed"); }
  };
  assert.throws(() => throwingFactory.register(), /factory failed/);
  assert.deepEqual(throwingFactory.destroyLog, ["PuppetClientInterfaceLeaving"],
    "earlier controllers are destroyed when a factory throws");
});

test("Control-State, Puppet-Core wiring and Activity-Log recognise interface-control", () => {
  const window = { console: silentConsole };
  window.window = window;
  const context = vm.createContext({ window, console: silentConsole });
  vm.runInContext(read("Core/Control-State.js"), context, { filename: "Core/Control-State.js" });
  vm.runInContext(read("Core/Activity-Log.js"), context, { filename: "Core/Activity-Log.js" });
  const Controls = window.PuppetClientControls;
  for (const action of ["set", "clear", "get"]) {
    const spec = Controls.classifyCommand("interface-control." + action);
    assert.ok(spec);
    assert.equal(spec.controlId, "interface-control");
    assert.equal(spec.action, action);
    assert.equal(spec.persistent, action !== "get");
  }
  const on = { blockLeaving: true, blockWardrobe: false, blockPlayerInteraction: false, blockSelf: false };
  assert.equal(Controls.effectiveEnabled("interface-control", on), true);
  assert.equal(Controls.effectiveEnabled("interface-control", { ...on, blockLeaving: false, blockWardrobe: true }), true);
  assert.equal(Controls.effectiveEnabled("interface-control", { ...on, blockLeaving: false, blockWardrobe: false, blockPlayerInteraction: true }), true);
  assert.equal(Controls.effectiveEnabled("interface-control", { ...on, blockLeaving: false, blockSelf: true }), false,
    "Also Block Self alone is not an active restriction");
  assert.equal(Controls.effectiveEnabled("interface-control", on, "clear"), false);
  assert.equal(window.PuppetClientActivityLog.controlLabel("interface-control"), "Interface Control");
  assert.ok(read("Core/Puppet-Core.js").includes('controlId === "interface-control"'),
    "Puppet-Core fallback recognises interface-control");
});
