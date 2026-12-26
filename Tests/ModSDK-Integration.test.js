"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const config = require("../scripts/build-config.js");
const Bond = require("../Core/Bond-Engine.js");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const vendorSdkSource = read("Core/Vendor-Mod-SDK.js");
const modSdkSource = read("Core/Mod-SDK.js");
const sessionSource = read("Core/Session.js");

function plain(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function must(result) {
  assert.equal(result.ok, true, result.code + ": " + result.message);
  return result.state;
}

function makeBond(world, puppeteer, puppet, id, start = 0) {
  let state = must(Bond.requestBond(world, puppeteer, puppet, start, id));
  state = must(Bond.acceptRequest(state, puppet, id, start + Bond.ACCEPT_DELAY_MS));
  const ready = start + Bond.ACCEPT_DELAY_MS + Bond.CONFIRM_DELAY_MS;
  state = must(Bond.confirmTransaction(state, puppet, id, ready));
  state = must(Bond.prepareTransaction(state, puppeteer, id, ready + 1));
  state = must(Bond.prepareTransaction(state, puppet, id, ready + 1));
  state = must(Bond.finalizeTransaction(state, puppeteer, id, ready + 2));
  state = must(Bond.finalizeTransaction(state, puppet, id, ready + 2));
  return state;
}

function createSdkEnvironment(options = {}) {
  const logs = [];
  const consoleObj = {
    log() {},
    info(...args) { logs.push({ level: "info", text: args.map(String).join(" ") }); },
    warn(...args) { logs.push({ level: "warn", text: args.map(String).join(" ") }); },
    error(...args) { logs.push({ level: "error", text: args.map(String).join(" ") }); }
  };
  const window = { console: consoleObj };
  window.window = window;
  const context = vm.createContext({
    window,
    console: consoleObj,
    TextEncoder,
    alert(message) { logs.push({ level: "alert", text: String(message) }); },
    setTimeout,
    clearTimeout,
    Date,
    Math
  });
  if (options.vendor !== false) {
    vm.runInContext(vendorSdkSource, context, { filename: "Core/Vendor-Mod-SDK.js" });
  }
  if (options.vendor !== false && options.modSdk !== false) {
    vm.runInContext(modSdkSource, context, { filename: "Core/Mod-SDK.js" });
  }
  return { window, context, logs };
}

function createSessionHarness(options = {}) {
  const clock = { now: options.start || 1_000_000 };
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

  const logs = [];
  const consoleObj = {
    log() {},
    info(...args) { logs.push({ level: "info", text: args.map(String).join(" ") }); },
    warn(...args) { logs.push({ level: "warn", text: args.map(String).join(" ") }); },
    error(...args) { logs.push({ level: "error", text: args.map(String).join(" ") }); }
  };

  const records = new Map();
  for (const record of options.records || []) records.set(String(record.memberNumber), plain(record));
  const journal = [];
  const acknowledged = new Set();
  const store = {
    memberNumber: "1",
    getAllRecords: () => [...records.values()].map(plain),
    getRelationshipRecord: () => plain(records.get("1")),
    getPeerRecord: id => plain(records.get(String(id)) || null),
    saveWorldRecords(own, peers) {
      records.set(String(own.memberNumber), plain(own));
      for (const peer of peers) records.set(String(peer.memberNumber), plain(peer));
      return true;
    },
    appendJournal(entry) {
      if (!journal.some(item => item.id === entry.id) && !acknowledged.has(entry.id)) {
        journal.push(plain(entry));
      }
      return true;
    },
    ackJournal(ids) {
      const remove = new Set((Array.isArray(ids) ? ids : [ids]).map(String));
      let removed = false;
      for (let i = journal.length - 1; i >= 0; i -= 1) {
        if (remove.has(journal[i].id)) {
          acknowledged.add(journal[i].id);
          journal.splice(i, 1);
          removed = true;
        }
      }
      return removed;
    },
    getJournal: () => plain(journal),
    getJournalHealth: () => ({ count: journal.length, softLimit: 80, healthy: journal.length <= 80 })
  };

  let handler = null;
  const sent = [];
  const transport = {
    subscribe(fn) {
      handler = fn;
      return () => { if (handler === fn) handler = null; };
    },
    sendRoom(packet, target) {
      sent.push({ channel: "room", target: String(target), packet: plain(packet) });
      return true;
    },
    sendBeep(packet, target) {
      sent.push({ channel: "beep", target: String(target), packet: plain(packet) });
      return options.beepDelivered === true;
    },
    close() {}
  };

  const windowListeners = new Map();
  const documentListeners = new Map();
  function addListener(map, type, fn) {
    const list = map.get(type) || [];
    list.push(fn);
    map.set(type, list);
  }
  function removeListener(map, type, fn) {
    const list = map.get(type);
    if (list) map.set(type, list.filter(item => item !== fn));
  }
  function emitListeners(map, type) {
    for (const fn of [...(map.get(type) || [])]) fn({ type });
  }
  const document = {
    hidden: options.hidden === true,
    addEventListener(type, fn) { addListener(documentListeners, type, fn); },
    removeEventListener(type, fn) { removeListener(documentListeners, type, fn); }
  };
  let roomCharacters = [];
  let roomReads = 0;
  const window = {
    console: consoleObj,
    Player: { MemberNumber: 1 },
    PuppetBondEngine: Bond,
    PuppetClientStorage: {},
    PuppetClientTransport: {},
    PuppetClientPuppeteer: {},
    navigator: { onLine: true },
    document,
    addEventListener(type, fn) { addListener(windowListeners, type, fn); },
    removeEventListener(type, fn) { removeListener(windowListeners, type, fn); }
  };
  window.window = window;
  Object.defineProperty(window, "ChatRoomCharacter", {
    enumerable: true,
    configurable: true,
    get() { roomReads += 1; return roomCharacters; },
    set(value) { roomCharacters = value; }
  });
  if (typeof options.roomHook === "function") window.ChatRoomCharacterUpdate = options.roomHook;

  const context = vm.createContext({
    window,
    console: consoleObj,
    TextEncoder,
    alert(message) { logs.push({ level: "alert", text: String(message) }); },
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimeoutFn,
    Date: { now: () => clock.now },
    Math
  });

  if (options.sdk !== false) {
    vm.runInContext(vendorSdkSource, context, { filename: "Core/Vendor-Mod-SDK.js" });
    if (typeof options.beforeModSdk === "function") options.beforeModSdk(window, context);
    vm.runInContext(modSdkSource, context, { filename: "Core/Mod-SDK.js" });
  }
  if (typeof options.beforeSession === "function") options.beforeSession(window, context);
  vm.runInContext(sessionSource, context, { filename: "Core/Session.js" });

  const env = {
    window,
    context,
    logs,
    store,
    sent,
    clock,
    advance,
    handler: () => handler,
    journal: () => journal,
    records,
    roomReads: () => roomReads,
    sdk: window.bcModSdk || null,
    emitWindow: type => emitListeners(windowListeners, type),
    emitDocument: type => emitListeners(documentListeners, type),
    hookInfo(name = "ChatRoomCharacterUpdate") {
      const sdk = window.bcModSdk;
      if (!sdk || typeof sdk.getPatchingInfo !== "function") return null;
      const info = sdk.getPatchingInfo();
      return info && typeof info.get === "function" ? info.get(name) || null : null;
    },
    startSession() {
      const session = window.PuppetClientSession.create({
        memberNumber: "1",
        store,
        transport,
        now: () => clock.now,
        setTimeout: setTimeoutFn,
        clearTimeout: clearTimeoutFn
      });
      env.session = session;
      return session;
    }
  };
  if (options.autoStart !== false) env.startSession();
  return env;
}

test("Mod SDK vendor and Mod-SDK bootstrap register PuppetClient once with project metadata", () => {
  const { window, context, logs } = createSdkEnvironment();
  assert.equal(window.bcModSdk.version, "1.2.0");
  assert.equal(window.bcModSdk.apiVersion, 1);
  const registration = window.PuppetClientModSDK;
  assert.ok(registration && registration.api, "PuppetClientModSDK exposes the registered API");
  assert.equal(Object.isFrozen(registration), true);
  assert.equal(Object.isFrozen(registration.api), true);
  assert.equal(registration.identity.name, "PuppetClient");
  assert.equal(registration.identity.fullName, "Puppet Client");
  assert.equal(registration.identity.repository, "https://github.com/AliciaxxBC/Puppet-Client-DEV");
  assert.equal(typeof registration.identity.version, "string");
  const before = window.bcModSdk.getModsInfo().filter(mod => mod.name === "PuppetClient");
  assert.equal(before.length, 1, "exactly one PuppetClient registration");
  assert.equal(before[0].fullName, registration.identity.fullName);
  assert.equal(before[0].version, registration.identity.version);
  assert.equal(before[0].repository, registration.identity.repository);
  const registeredLogs = logs.filter(entry => entry.text.includes("Mod SDK registered")).length;
  const api = registration.api;

  vm.runInContext(modSdkSource, context, { filename: "Core/Mod-SDK.js" });
  assert.equal(window.PuppetClientModSDK, registration, "second load reuses the registration");
  assert.equal(window.PuppetClientModSDK.api, api);
  assert.equal(window.bcModSdk.getModsInfo().filter(mod => mod.name === "PuppetClient").length, 1);
  assert.equal(logs.filter(entry => entry.text.includes("Mod SDK registered")).length, registeredLogs,
    "second load does not call registerMod again");

  const external = createSdkEnvironment({ modSdk: false });
  external.window.bcModSdk.registerMod({
    name: "PuppetClient",
    fullName: "External PuppetClient",
    version: "9.9.9"
  });
  assert.throws(
    () => vm.runInContext(modSdkSource, external.context, { filename: "Core/Mod-SDK.js" }),
    /already registered outside this loader/
  );
  assert.equal(external.window.PuppetClientModSDK, undefined, "conflicting registration fails closed");
  assert.equal(external.window.bcModSdk.getModsInfo().filter(mod => mod.name === "PuppetClient").length, 1);

  const noVendor = createSdkEnvironment({ vendor: false, modSdk: false });
  assert.throws(
    () => vm.runInContext(modSdkSource, noVendor.context, { filename: "Core/Mod-SDK.js" }),
    /Mod SDK 1\.2\.0 is unavailable/
  );
});

test("real Mod SDK v1.2.0 chains hooks by descending priority and preserves this, arguments and returns", () => {
  const { window } = createSdkEnvironment({ modSdk: false });
  const order = [];
  const original = function (a, b) {
    order.push({ where: "original", self: this, args: [a, b] });
    return this.base + a + b;
  };
  window.ChainTarget = original;
  const highMod = window.bcModSdk.registerMod({ name: "HighMod", fullName: "High Mod", version: "1.0.0" });
  const midMod = window.bcModSdk.registerMod({ name: "MidMod", fullName: "Mid Mod", version: "1.0.0" });
  const lowMod = window.bcModSdk.registerMod({ name: "LowMod", fullName: "Low Mod", version: "1.0.0" });
  const high = highMod.hookFunction("ChainTarget", 10, function (args, next) {
    order.push({ where: "high-pre", self: this, args: [args[0], args[1]] });
    const result = next([args[0] + 10, args[1]]);
    order.push({ where: "high-post", self: this });
    return "H(" + result + ")";
  });
  const mid = midMod.hookFunction("ChainTarget", 5, function (args, next) {
    order.push({ where: "mid-pre", self: this, args: [args[0], args[1]] });
    const result = next(args);
    order.push({ where: "mid-post", self: this });
    return "M(" + result + ")";
  });
  const low = lowMod.hookFunction("ChainTarget", 0, function (args, next) {
    order.push({ where: "low-pre", self: this, args: [args[0], args[1]] });
    const result = next([args[0], args[1] * 2]);
    order.push({ where: "low-post", self: this });
    return "L(" + result + ")";
  });
  const receiver = { base: 100 };
  const firstInfo = window.bcModSdk.getPatchingInfo().get("ChainTarget");
  assert.equal(firstInfo.currentEntrypoint, firstInfo.sdkEntrypoint, "SDK router owns the target");
  assert.deepEqual([...firstInfo.hookedByMods], ["HighMod", "MidMod", "LowMod"]);

  const result = window.ChainTarget.call(receiver, 1, 2);
  assert.equal(result, "H(M(L(115)))", "return value comes from the outermost hook");
  assert.deepEqual(order.map(entry => entry.where),
    ["high-pre", "mid-pre", "low-pre", "original", "low-post", "mid-post", "high-post"]);
  assert.equal(order.every(entry => entry.self === receiver), true, "this is preserved through every hook and the original");
  assert.deepEqual(order.find(entry => entry.where === "high-pre").args, [1, 2]);
  assert.deepEqual(order.find(entry => entry.where === "mid-pre").args, [11, 2]);
  assert.deepEqual(order.find(entry => entry.where === "low-pre").args, [11, 2]);
  assert.deepEqual(order.find(entry => entry.where === "original").args, [11, 4]);
  assert.equal(order.filter(entry => entry.where === "original").length, 1, "original runs exactly once");

  order.length = 0;
  mid();
  assert.equal(window.ChainTarget.call(receiver, 1, 2), "H(L(115))", "removing one hook keeps the others chained");
  assert.deepEqual(order.map(entry => entry.where),
    ["high-pre", "low-pre", "original", "low-post", "high-post"]);
  assert.equal(window.bcModSdk.getPatchingInfo().get("ChainTarget").hookedByMods.includes("MidMod"), false);

  high();
  low();
  order.length = 0;
  assert.equal(window.ChainTarget.call(receiver, 1, 2), 103, "after all hooks are removed the original still runs");
  assert.deepEqual(order.map(entry => entry.where), ["original"]);
  const finalInfo = window.bcModSdk.getPatchingInfo().get("ChainTarget");
  assert.deepEqual([...finalInfo.hookedByMods], []);
  assert.equal(window.ChainTarget !== original, true, "SDK router remains installed after hook removal");
  assert.equal(finalInfo.currentEntrypoint, finalInfo.sdkEntrypoint);
});

test("Session owns one ChatRoomCharacterUpdate hook, chains with another mod, debounces scans and cleans up only itself", () => {
  let world = Bond.createWorld(["1", "2"]);
  world = makeBond(world, "1", "2", "sdk-chain", 0);
  const own = Bond.snapshot(world, "1");
  const peer = Bond.snapshot(world, "2");
  let originalCalls = 0;
  const originalSelf = [];
  const originalArgs = [];
  const otherSelf = [];
  const otherArgs = [];
  let otherCalls = 0;
  const order = [];
  const hookModOrder = [];
  const receiver = { base: 100 };
  const original = function (value) {
    originalCalls += 1;
    originalSelf.push(this);
    originalArgs.push([value]);
    order.push("original");
    return this.base + value * 2;
  };

  const env = createSessionHarness({
    records: [own, peer],
    roomHook: original,
    beforeSession(window) {
      const otherMod = window.bcModSdk.registerMod({
        name: "OtherMod",
        fullName: "Other Mod",
        version: "1.0.0"
      });
      otherMod.hookFunction("ChatRoomCharacterUpdate", 5, function (args, next) {
        otherCalls += 1;
        otherSelf.push(this);
        otherArgs.push(Array.isArray(args) ? Array.from(args) : args);
        order.push("other-pre");
        const result = next([args[0] + 1]);
        order.push("other-post");
        return result;
      });
      window.bcModSdk.errorReporterHooks.hookEnter = (name, mod) => {
        if (name === "ChatRoomCharacterUpdate") hookModOrder.push(mod);
      };
    }
  });

  const info = env.hookInfo();
  assert.ok(info, "ChatRoomCharacterUpdate is patched through the Mod SDK");
  assert.equal(info.original, original);
  assert.equal(info.currentEntrypoint, info.sdkEntrypoint, "no direct overwrite remains");
  assert.ok(info.hookedByMods.includes("OtherMod"));
  assert.equal(info.hookedByMods.filter(mod => mod === "PuppetClient").length, 1,
    "Session installs exactly one PuppetClient hook");
  const routed = env.window.ChatRoomCharacterUpdate;

  env.window.ChatRoomCharacter = [{ MemberNumber: 2, Name: "Alice", Nickname: "Alice" }];
  const before = env.sent.length;
  const callsBefore = originalCalls;
  assert.equal(routed.call(receiver, 4), 110, "chained hooks preserve this, forwarded args and return value");
  assert.equal(originalCalls, callsBefore + 1);
  assert.equal(otherCalls, 1);
  assert.equal(otherSelf[0], receiver);
  assert.equal(originalSelf[0], receiver);
  assert.deepEqual(otherArgs[0], [4]);
  assert.deepEqual(originalArgs[0], [5], "higher-priority OtherMod ran before the Puppet observer");
  assert.deepEqual(hookModOrder, ["OtherMod", "PuppetClient"], "SDK calls higher priority first");
  assert.deepEqual(order, ["other-pre", "original", "other-post"]);

  const burstOriginal = originalCalls;
  const burstOther = otherCalls;
  routed.call(receiver, 1);
  routed.call(receiver, 2);
  routed.call(receiver, 3);
  assert.equal(originalCalls, burstOriginal + 3, "each call invokes the original exactly once");
  assert.equal(otherCalls, burstOther + 3);
  env.advance(29);
  assert.equal(env.sent.slice(before).filter(item => item.packet.kind === "record-request" && item.target === "2").length, 0,
    "debounced scan has not run before 30 ms");
  env.advance(1);
  const requests = env.sent.slice(before).filter(item => item.packet.kind === "record-request" && item.target === "2");
  assert.equal(requests.length, 1, "burst notifications coalesce into one prompt scan");

  const sentBeforeStop = env.sent.length;
  env.session.stop();
  const afterStop = env.hookInfo();
  assert.ok(afterStop);
  assert.equal(afterStop.currentEntrypoint, afterStop.sdkEntrypoint, "SDK router remains after stop");
  assert.equal(afterStop.hookedByMods.includes("PuppetClient"), false, "PuppetClient hook removed");
  assert.equal(afterStop.hookedByMods.includes("OtherMod"), true, "another mod's hook is untouched");
  hookModOrder.length = 0;
  const stopCalls = originalCalls;
  assert.equal(routed.call(receiver, 3), 108, "remaining hook and original still work after Puppet stop");
  assert.equal(originalCalls, stopCalls + 1);
  assert.deepEqual(hookModOrder, ["OtherMod"], "stopped Puppet hook is not invoked");
  env.window.ChatRoomCharacter = [{ MemberNumber: 2, Name: "Alice", Nickname: "Alice" }];
  env.advance(10000);
  assert.equal(env.sent.length, sentBeforeStop, "stopped sessions never scan or send after cleanup");
});

test("missing Mod SDK keeps the original game function untouched and uses 2 s fallback polling", () => {
  let world = Bond.createWorld(["1", "2"]);
  world = makeBond(world, "1", "2", "no-sdk", 0);
  const own = Bond.snapshot(world, "1");
  const peer = Bond.snapshot(world, "2");
  let calls = 0;
  const original = function (value) { calls += 1; return value * 2; };
  const env = createSessionHarness({ records: [own, peer], roomHook: original, sdk: false });
  assert.equal(env.sdk, null);
  assert.equal(env.window.ChatRoomCharacterUpdate, original, "Session must not overwrite the game function without the SDK");
  assert.equal(env.window.PuppetClientModSDK, undefined);
  assert.ok(env.logs.some(entry => entry.level === "warn" && /ChatRoomCharacterUpdate|Mod SDK/i.test(entry.text)),
    "missing SDK is reported");
  assert.equal(env.window.ChatRoomCharacterUpdate(4), 8, "original still works");
  assert.equal(calls, 1);
  env.window.ChatRoomCharacter = [{ MemberNumber: 2, Name: "Alice", Nickname: "Alice" }];
  const before = env.sent.length;
  env.advance(1999);
  assert.equal(env.sent.slice(before).filter(item => item.packet.kind === "record-request" && item.target === "2").length, 0,
    "fallback does not scan early");
  env.advance(1);
  assert.equal(env.sent.slice(before).filter(item => item.packet.kind === "record-request" && item.target === "2").length, 1,
    "existing 2 s polling reconciles room presence");
  env.session.stop();
});

test("missing target, throwing hook API or missing remover degrades safely to 2 s fallback polling", () => {
  let world = Bond.createWorld(["1", "2"]);
  world = makeBond(world, "1", "2", "missing-target", 0);
  const own = Bond.snapshot(world, "1");
  const peer = Bond.snapshot(world, "2");

  function assertFallback(env) {
    env.window.ChatRoomCharacter = [{ MemberNumber: 2, Name: "Alice", Nickname: "Alice" }];
    const before = env.sent.length;
    env.advance(1999);
    assert.equal(env.sent.slice(before).filter(item => item.packet.kind === "record-request" && item.target === "2").length, 0);
    env.advance(1);
    assert.equal(env.sent.slice(before).filter(item => item.packet.kind === "record-request" && item.target === "2").length, 1);
    env.session.stop();
  }

  const missingTarget = createSessionHarness({ records: [own, peer] });
  assert.equal(typeof missingTarget.window.ChatRoomCharacterUpdate, "undefined",
    "a missing game target is never created by Puppet Client");
  assert.equal(missingTarget.hookInfo(), null);
  assert.ok(missingTarget.logs.some(entry => entry.level === "warn" && /ChatRoomCharacterUpdate/i.test(entry.text)),
    "missing target is reported");
  assertFallback(missingTarget);

  let throwingOriginalCalls = 0;
  const throwingOriginal = function (value) { throwingOriginalCalls += 1; return value * 2; };
  const throwingApi = createSessionHarness({
    records: [own, peer],
    roomHook: throwingOriginal,
    beforeSession(window) {
      window.PuppetClientModSDK = {
        api: { hookFunction() { throw new Error("simulated hook failure"); } },
        identity: { name: "PuppetClient", version: "1.31.0" }
      };
    }
  });
  assert.equal(throwingApi.window.ChatRoomCharacterUpdate, throwingOriginal, "failed hook installation never overwrites directly");
  assert.ok(throwingApi.logs.some(entry => entry.level === "warn" && /ChatRoomCharacterUpdate/i.test(entry.text)),
    "failed SDK hook is reported");
  assert.equal(throwingApi.window.ChatRoomCharacterUpdate(2), 4);
  assert.equal(throwingOriginalCalls, 1);
  assertFallback(throwingApi);

  const noRemoverOriginal = function (value) { return value * 2; };
  const noRemover = createSessionHarness({
    records: [own, peer],
    roomHook: noRemoverOriginal,
    beforeSession(window) {
      window.PuppetClientModSDK = {
        api: { hookFunction() { return null; } },
        identity: { name: "PuppetClient", version: "1.31.0" }
      };
    }
  });
  assert.equal(noRemover.window.ChatRoomCharacterUpdate, noRemoverOriginal);
  assert.ok(noRemover.logs.some(entry => entry.level === "warn" && /ChatRoomCharacterUpdate/i.test(entry.text)),
    "missing remover is reported");
  assertFallback(noRemover);
});

test("Session schedules the debounced scan even when the original function throws, and propagates the error once", () => {
  let world = Bond.createWorld(["1", "2"]);
  world = makeBond(world, "1", "2", "throw-room", 0);
  const own = Bond.snapshot(world, "1");
  const peer = Bond.snapshot(world, "2");
  let calls = 0;
  const original = function () {
    calls += 1;
    throw new Error("game failure");
  };
  const env = createSessionHarness({ records: [own, peer], roomHook: original });
  env.window.ChatRoomCharacter = [{ MemberNumber: 2, Name: "Alice", Nickname: "Alice" }];
  const before = env.sent.length;
  assert.throws(() => env.window.ChatRoomCharacterUpdate(4), /game failure/);
  assert.equal(calls, 1, "original was called exactly once");
  assert.equal(env.sent.slice(before).filter(item => item.packet.kind === "record-request" && item.target === "2").length, 0);
  env.advance(29);
  assert.equal(env.sent.slice(before).filter(item => item.packet.kind === "record-request" && item.target === "2").length, 0);
  env.advance(1);
  assert.equal(env.sent.slice(before).filter(item => item.packet.kind === "record-request" && item.target === "2").length, 1,
    "finally path still schedules the scan");
  env.session.stop();
});

test("stopping and recreating a Session never leaves duplicate PuppetClient hooks", () => {
  const world = Bond.createWorld(["1", "2"]);
  const own = Bond.snapshot(world, "1");
  let calls = 0;
  const original = function (value) { calls += 1; return value * 2; };
  const env = createSessionHarness({ records: [own], roomHook: original });
  let hookEnterCount = 0;
  env.window.bcModSdk.errorReporterHooks.hookEnter = (name, mod) => {
    if (name === "ChatRoomCharacterUpdate" && mod === "PuppetClient") hookEnterCount += 1;
  };
  const info = env.hookInfo();
  assert.equal(info.hookedByMods.filter(mod => mod === "PuppetClient").length, 1);
  env.window.ChatRoomCharacterUpdate(2);
  assert.equal(hookEnterCount, 1);
  assert.equal(calls, 1);

  env.session.stop();
  assert.equal(env.hookInfo().hookedByMods.includes("PuppetClient"), false);
  env.window.ChatRoomCharacterUpdate(3);
  assert.equal(hookEnterCount, 1, "removed hook is not called");
  assert.equal(calls, 2);

  const second = env.startSession();
  assert.equal(env.hookInfo().hookedByMods.filter(mod => mod === "PuppetClient").length, 1,
    "second Session registers one hook, not a duplicate");
  hookEnterCount = 0;
  env.window.ChatRoomCharacterUpdate(4);
  assert.equal(hookEnterCount, 1, "exactly one PuppetClient hook runs per call");
  assert.equal(calls, 3);
  second.stop();
  assert.equal(env.hookInfo().hookedByMods.includes("PuppetClient"), false);
});

test("a later non-SDK overwrite drops hook fallback from 5 s to 2 s without stop restoring over it", () => {
  const world = Bond.createWorld(["1"]);
  const own = Bond.snapshot(world, "1");
  const original = function (value) { return value * 2; };
  const env = createSessionHarness({ records: [own], roomHook: original });
  assert.equal(env.hookInfo().hookedByMods.includes("PuppetClient"), true);
  const replacement = function () { return "replacement"; };
  env.window.ChatRoomCharacterUpdate = replacement;
  const beforeFirstScan = env.roomReads();
  env.advance(5000);
  const afterFirstScan = env.roomReads();
  assert.ok(afterFirstScan > beforeFirstScan, "the already-scheduled 5 s scan still runs");
  env.advance(1999);
  assert.equal(env.roomReads(), afterFirstScan, "no scan before the 2 s fallback after router loss");
  env.advance(1);
  assert.ok(env.roomReads() > afterFirstScan, "2 s fallback scan runs after the router is overwritten");
  assert.equal(env.window.ChatRoomCharacterUpdate, replacement);
  assert.doesNotThrow(() => env.session.stop());
  assert.equal(env.window.ChatRoomCharacterUpdate, replacement,
    "stop removes the SDK hook but never overwrites a later non-SDK function");
});

test("hook cleanup failure is reported without throwing or overwriting the game function", () => {
  const world = Bond.createWorld(["1"]);
  const own = Bond.snapshot(world, "1");
  const original = function (value) { return value * 2; };
  const env = createSessionHarness({
    records: [own],
    roomHook: original,
    beforeSession(window) {
      window.PuppetClientModSDK = {
        api: {
          hookFunction() {
            return function cleanupThatThrows() { throw new Error("simulated cleanup failure"); };
          }
        },
        identity: { name: "PuppetClient", version: "1.31.0" }
      };
    }
  });
  assert.doesNotThrow(() => env.session.stop(), "cleanup failure must not escape stop");
  assert.equal(env.window.ChatRoomCharacterUpdate, original, "cleanup failure never overwrites the game function");
  assert.ok(env.logs.some(entry => entry.level === "warn" && /hook cleanup failed/i.test(entry.text)),
    "hook cleanup failure is reported");
});

test("maintained source has no direct ChatRoomCharacterUpdate assignment and Session uses the Mod SDK hook API", () => {
  const modules = Object.values(config.BUNDLES)
    .flat()
    .filter(file => file !== "Core/Vendor-Mod-SDK.js");
  const directAssignment = /(?:\bROOT|\bwindow|\bglobalThis)\s*(?:\.\s*ChatRoomCharacterUpdate|\[\s*["']ChatRoomCharacterUpdate["']\s*\])\s*=(?!=)/;
  for (const file of modules) {
    assert.equal(directAssignment.test(read(file)), false,
      file + " must not overwrite ChatRoomCharacterUpdate directly");
  }
  const session = read("Core/Session.js");
  assert.match(session, /ChatRoomCharacterUpdate/);
  assert.match(session, /hookFunction/);
  assert.equal(session.includes("roomHookWrapper"), false, "old direct wrapper variable is gone");
  assert.equal(session.includes("roomHookOriginal"), false, "old direct original variable is gone");
  assert.equal(directAssignment.test(session), false, "Session never assigns the game function directly");
});
