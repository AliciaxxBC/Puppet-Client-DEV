"use strict";

// Focused coverage for Puppet Size: shared height-scale model, the Bondage
// Club height hook helper, executor validation/presence/persistence/lifecycle
// and lightweight runtime invariants. Node VM with mocked game and Mod SDK.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => {
  const full = path.join(root, relative);
  return fs.existsSync(full) ? fs.readFileSync(full, "utf8") : null;
};
const plain = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

async function flush(count = 20) {
  for (let i = 0; i < count; i += 1) await new Promise(resolve => setImmediate(resolve));
}

const FILES = Object.freeze({
  shared: "Features/Puppet-Size-Shared.js",
  bc: "Features/Puppet-Size-BC.js",
  executor: "Features/Executors/Puppet-Size.js",
  control: "Features/Controls/Puppet-Size.js"
});

function requireSource(relative) {
  const source = read(relative);
  assert.ok(source, "missing source file: " + relative);
  return source;
}

function loadShared() {
  const window = { console: silentConsole };
  window.window = window;
  const context = vm.createContext({ window, console: silentConsole });
  vm.runInContext(requireSource(FILES.shared), context, { filename: FILES.shared });
  const shared = window.PuppetClientPuppetSizeShared;
  assert.ok(shared, "PuppetClientPuppetSizeShared must be exported");
  return shared;
}

function createMockBC(options = {}) {
  const hooks = new Map();
  let hookSeq = 0;
  const hookInstalls = [];
  let refreshCalls = [];
  const canvasCalls = [];
  let heightCalls = 0;
  let currentAsset = options.assetName === undefined ? "H0950" : options.assetName;
  let currentZoom = options.zoom === undefined ? 0.95 : options.zoom;
  let forceFullHeight = options.forceFullHeight === true;
  let overrideBaseRatio = null;
  let refreshError = null;
  const modApiEnabled = options.modApi !== false;

  function makeItem(assetName, zoom) {
    if (!assetName) return null;
    return {
      Asset: {
        Name: assetName,
        Group: { Name: "Height" },
        ZoomModifier: zoom,
        Category: "Appearance"
      },
      Group: "Height",
      Property: {}
    };
  }

  function makeCharacter(memberNumber) {
    return {
      MemberNumber: memberNumber,
      Name: "Player" + memberNumber,
      Appearance: [],
      HeightRatio: 1,
      HeightModifier: 0,
      HeightRatioProportion: 1,
      VisualSettings: {},
      IsPlayer() { return this === game.player; }
    };
  }

  const player = makeCharacter(Number(options.ownId || 2));
  const other = makeCharacter(999);
  other.Appearance = [makeItem("H0980", 0.98)];
  other.HeightRatio = 0.98;

  function refreshPlayerAppearance() {
    const item = makeItem(currentAsset, currentZoom);
    player.Appearance = item ? [item] : [];
    player.VisualSettings = { ForceFullHeight: forceFullHeight };
  }
  refreshPlayerAppearance();
  player.HeightRatio = forceFullHeight ? 1 : (currentAsset ? Math.max(0, Math.min(1, currentZoom)) : 1);

  function runHook(name, args, fallback) {
    const list = (hooks.get(name) || []).slice().sort((a, b) => b.priority - a.priority);
    let next = fallback;
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const callback = list[i].callback;
      const previous = next;
      next = nextArgs => callback(nextArgs, previous);
    }
    return next(args);
  }

  const modApi = modApiEnabled ? {
    hookFunction(name, priority, callback) {
      const id = ++hookSeq;
      const entry = { id, name, priority, callback };
      const list = hooks.get(name) || [];
      list.push(entry);
      hooks.set(name, list);
      hookInstalls.push({ name, priority });
      return () => {
        const current = hooks.get(name) || [];
        const index = current.indexOf(entry);
        if (index >= 0) current.splice(index, 1);
      };
    }
  } : null;

  function baseHeight(character) {
    heightCalls += 1;
    if (!character) return;
    if (character === player) {
      const base = forceFullHeight
        ? 1
        : (typeof overrideBaseRatio === "number"
          ? overrideBaseRatio
          : (currentAsset ? currentZoom : 1));
      character.HeightRatio = Math.max(0, Math.min(1, base));
    } else {
      const item = (Array.isArray(character.Appearance) ? character.Appearance : [])
        .find(entry => entry && entry.Asset && entry.Asset.Group && entry.Asset.Group.Name === "Height");
      character.HeightRatio = item ? Math.max(0, Math.min(1, Number(item.Asset.ZoomModifier) || 1)) : 1;
    }
  }

  const game = {
    player,
    other,
    hooks,
    modApi,
    hookInstalls,
    playerAppearance: refreshPlayerAppearance,
    setHeight(assetName, zoom) {
      currentAsset = assetName;
      currentZoom = zoom;
      refreshPlayerAppearance();
    },
    setForceFullHeight(value) {
      forceFullHeight = value === true;
      refreshPlayerAppearance();
    },
    setOverrideBaseRatio(value) {
      overrideBaseRatio = typeof value === "number" && Number.isFinite(value) ? value : null;
    },
    setRefreshError(error) {
      refreshError = error || null;
    },
    installCharacterAppearance() {
      return function CharacterAppearanceSetHeightModifiers(character) {
        return runHook("CharacterAppearanceSetHeightModifiers", [character], args => {
          baseHeight(args[0]);
          return undefined;
        });
      };
    },
    installCharacterRefresh() {
      return function CharacterRefresh(character, push, refreshDialog) {
        refreshCalls.push({ character, push: push === true, refreshDialog });
        if (refreshError) throw refreshError;
        canvasCalls.push(character);
        runHook("CharacterAppearanceSetHeightModifiers", [character], args => {
          baseHeight(args[0]);
          return undefined;
        });
      };
    },
    resetCounts() {
      refreshCalls = [];
      canvasCalls.length = 0;
      heightCalls = 0;
    },
    refreshCalls: () => refreshCalls,
    canvasCalls: () => canvasCalls,
    heightCalls: () => heightCalls,
    hookCount(name) {
      if (name) return (hooks.get(name) || []).length;
      return [...hooks.values()].reduce((sum, list) => sum + list.length, 0);
    },
    runHook,
    plain
  };
  return game;
}

function attachMockBC(window, game, options = {}) {
  window.Player = game.player;
  window.CharacterAppearanceSetHeightModifiers = game.installCharacterAppearance();
  window.CharacterRefresh = game.installCharacterRefresh();
  window.PuppetClientModSDK = game.modApi ? { api: game.modApi } : null;
  window.InventoryGet = options.inventoryGet === false ? undefined : (character, group) => {
    if (group !== "Height" || !character || !Array.isArray(character.Appearance)) return null;
    return character.Appearance.find(item => item && item.Asset && item.Asset.Group && item.Asset.Group.Name === "Height") || null;
  };
  if (options.closeCharacter) window.closeCharacter = options.closeCharacter;
}

function createBCEnv(options = {}) {
  const game = createMockBC(options);
  const window = {
    console: silentConsole,
    Player: game.player,
    Character: [game.player, game.other],
    Date, Math, JSON, Object, Array, Number, String, Boolean, RegExp, Map, Set, Promise,
    setTimeout, clearTimeout
  };
  window.window = window;
  attachMockBC(window, game, options);
  if (options.beforeBC) options.beforeBC(window, game);
  const context = vm.createContext({
    window, console: silentConsole, Date, Math, JSON, Object, Array, Number, String, Boolean,
    RegExp, Map, Set, Promise, setTimeout, clearTimeout
  });
  const sharedSource = requireSource(FILES.shared);
  const bcSource = requireSource(FILES.bc);
  vm.runInContext(sharedSource, context, { filename: FILES.shared });
  vm.runInContext(bcSource, context, { filename: FILES.bc });
  assert.ok(window.PuppetClientPuppetSizeBC, "PuppetClientPuppetSizeBC must be exported");
  return { window, context, game, shared: window.PuppetClientPuppetSizeShared, bcFactory: window.PuppetClientPuppetSizeBC };
}

function createExecutorHarness(options = {}) {
  const game = createMockBC(options);
  const window = {
    console: silentConsole,
    Player: game.player,
    Character: [game.player, game.other],
    Date, Math, JSON, Object, Array, Number, String, Boolean, RegExp, Map, Set, Promise,
    setTimeout, clearTimeout
  };
  window.window = window;
  attachMockBC(window, game, options);
  let capturedModule = null;
  window.PuppetClientPuppetFeatures = {
    registerModule(definition) { capturedModule = definition; }
  };
  if (options.beforeLoad) options.beforeLoad(window, game);
  const context = vm.createContext({
    window, console: silentConsole, Date, Math, JSON, Object, Array, Number, String, Boolean,
    RegExp, Map, Set, Promise, setTimeout, clearTimeout
  });
  if (options.loadShared !== false) {
    vm.runInContext(requireSource(FILES.shared), context, { filename: FILES.shared });
  }
  if (options.loadBC !== false) {
    vm.runInContext(requireSource(FILES.bc), context, { filename: FILES.bc });
  }
  if (options.postLoad) options.postLoad(window, game, context);
  vm.runInContext(requireSource(FILES.executor), context, { filename: FILES.executor });

  const commands = new Map();
  let presenceProvider = null;
  const puppet = {
    registerCommand(name, handler, metadata) {
      commands.set(name, { handler, metadata });
      return () => { commands.delete(name); };
    },
    registerPresenceProvider(provider) {
      presenceProvider = provider;
      return () => { if (presenceProvider === provider) presenceProvider = null; };
    }
  };
  return {
    window, context, game, commands, puppet,
    module: capturedModule,
    resetCounts: game.resetCounts,
    presence: () => (typeof presenceProvider === "function" ? presenceProvider() : null),
    register(puppetOverride) {
      assert.ok(capturedModule, "executor module must register with the composer");
      return capturedModule.register(puppetOverride || puppet);
    }
  };
}

function createCoreEnv(options = {}) {
  const ownId = String(options.ownId || "2");
  const puppeteerId = String(options.puppeteerId || "1");
  const game = createMockBC({ ...options, ownId });
  if (options.initialExtensionSettings) {
    game.player.ExtensionSettings = plain(options.initialExtensionSettings);
  } else {
    game.player.ExtensionSettings = {};
  }
  const window = {
    console: silentConsole,
    Player: game.player,
    Character: [game.player, game.other],
    Date, Math, JSON, Object, Array, Number, String, Boolean, RegExp, Map, Set, Promise,
    setTimeout, clearTimeout,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    ServerPlayerExtensionSettingsSync() {},
    PuppetClientModSDK: { api: game.modApi }
  };
  window.window = window;
  attachMockBC(window, game, options);
  const context = vm.createContext({
    window, console: silentConsole, Date, Math, JSON, Object, Array, Number, String, Boolean,
    RegExp, Map, Set, Promise, setTimeout, clearTimeout
  });
  for (const file of [
    "Core/Layers.js", "Core/Compatibility.js", "Core/Control-State.js", "Core/Storage.js",
    "Core/Puppet-Core.js", "Core/Puppet-Features.js", FILES.shared, FILES.bc, FILES.executor
  ]) {
    vm.runInContext(requireSource(file), context, { filename: file });
  }
  const store = window.PuppetClientStorage.create(ownId);
  window.PuppetClientAccountStore = store;
  const relationship = store.getRelationshipRecord();
  relationship.parent = { memberNumber: puppeteerId, bondId: options.bondId || "bond:puppet-size" };
  store.saveRelationshipRecord(relationship);

  let subscriber = null;
  const sent = [];
  const puppet = window.PuppetClientPuppetCore.create({
    id: ownId,
    store,
    authorizePuppeteer: id => String(id) === puppeteerId
  });
  window.PuppetClientPuppet = puppet;
  puppet.attachTransport({
    subscribe(fn) { subscriber = fn; return () => { if (subscriber === fn) subscriber = null; }; },
    send(packet) { sent.push(plain(packet)); return true; }
  });
  const installed = window.PuppetClientPuppetFeatures.compose(puppet);

  async function send(fields) {
    assert.ok(subscriber, "puppet transport subscriber must be attached");
    const requestId = fields.requestId || ("req-" + (sent.length + 1));
    const packet = {
      protocol: "PUPPET/1", version: 1, kind: "command",
      from: puppeteerId, to: ownId, sentAt: Date.now(),
      feature: "puppet-size", requestId, ...fields
    };
    const before = sent.length;
    subscriber(packet);
    await flush();
    const responses = sent.slice(before).filter(packetSent =>
      packetSent.kind === "response" && String(packetSent.requestId) === String(requestId));
    return responses.at(-1) || null;
  }

  return {
    window, context, game, store, puppet, sent, installed, send,
    player: game.player,
    presence() {
      for (let i = sent.length - 1; i >= 0; i -= 1) {
        const packet = sent[i];
        if (packet.kind === "presence" && packet.metadata && packet.metadata.puppetSize) {
          return packet.metadata.puppetSize;
        }
      }
      return null;
    },
    extensionSettings: () => plain(game.player.ExtensionSettings),
    stop() {
      try { window.PuppetClientPuppetFeatures.stop(); } catch {}
      try { puppet.stop(); } catch {}
    }
  };
}

test("shared model exposes constants, safe defaults and the BC height-scale conversion", () => {
  const SHARED = loadShared();
  assert.equal(Object.isFrozen(SHARED), true, "shared API is frozen");
  assert.equal(SHARED.CONTROL_ID, "puppet-size");
  assert.equal(Object.isFrozen(SHARED.COMMANDS), true);
  assert.deepEqual(plain(SHARED.COMMANDS), {
    set: "puppetSize.set", clear: "puppetSize.clear", get: "puppetSize.get"
  });
  assert.equal(SHARED.MIN_CM, -150);
  assert.equal(SHARED.MAX_CM, 40);
  assert.equal(SHARED.STEP_CM, 10);
  assert.equal(SHARED.RATIO_PER_CM, 0.005);
  assert.equal(SHARED.MIN_VISUAL_RATIO, 0.15);
  assert.equal(SHARED.MAX_VISUAL_RATIO, 1.0);
  assert.equal(Object.isFrozen(SHARED.NATIVE_HEIGHT_CM), true);
  assert.equal(SHARED.NATIVE_HEIGHT_CM.H0900, 155);
  assert.equal(SHARED.NATIVE_HEIGHT_CM.H0950, 165);
  assert.equal(SHARED.NATIVE_HEIGHT_CM.H1000, 175);
  assert.equal(Object.keys(SHARED.NATIVE_HEIGHT_CM).length, 11);

  const first = SHARED.defaults();
  const second = SHARED.defaults();
  assert.deepEqual(plain(first), { adjustmentCm: 0, lockEnabled: false });
  assert.notEqual(first, second, "defaults returns a fresh object");
  first.lockEnabled = true;
  assert.equal(SHARED.defaults().lockEnabled, false, "defaults is not shared mutable state");
  assert.deepEqual(plain(SHARED.clone({ a: { b: 1 } })), { a: { b: 1 } });
  assert.equal(SHARED.clone(null), null);
  assert.equal(SHARED.clone(undefined), undefined);

  assert.equal(SHARED.ratioFromNative(155), 0.9);
  assert.equal(SHARED.ratioFromNative(165), 0.95);
  assert.equal(SHARED.ratioFromNative(175), 1);
  assert.equal(SHARED.ratioFromNative("165"), null);
  assert.equal(SHARED.heightFromRatio(0.9), 155);
  assert.equal(SHARED.heightFromRatio(0.95), 165);
  assert.equal(SHARED.heightFromRatio(1), 175);
  assert.equal(SHARED.heightFromRatio(0.75), 125);
  assert.equal(SHARED.heightFromRatio(NaN), null);

  assert.deepEqual(plain(SHARED.nativeFromAsset("H0950", 0.95)), {
    assetName: "H0950", ratio: 0.95, cm: 165, exact: true
  });
  assert.deepEqual(plain(SHARED.nativeFromAsset(" h1000 ", 1.04)), {
    assetName: "h1000", ratio: 1, cm: 175, exact: true
  }, "zoom is clamped to BC's 0..1 CharacterGetHeight range");
  assert.deepEqual(plain(SHARED.nativeFromAsset("CustomHeight", 0.94)), {
    assetName: "CustomHeight", ratio: 0.94, cm: 163, exact: false
  });
  assert.deepEqual(plain(SHARED.nativeFromAsset(null, 0.95)), {
    assetName: null, ratio: 0.95, cm: null, exact: false
  });
  assert.deepEqual(plain(SHARED.nativeFromAsset("", NaN)), {
    assetName: null, ratio: 1, cm: null, exact: false
  });

  assert.equal(SHARED.formatAdjustment(0), "0 cm");
  assert.equal(SHARED.formatAdjustment(10), "+10 cm");
  assert.equal(SHARED.formatAdjustment(-40), "\u221240 cm", "display uses the typographic minus");
  assert.equal(SHARED.formatAdjustment(-150), "\u2212150 cm");
  assert.equal(SHARED.formatHeight(165), "165 cm");
  assert.equal(SHARED.formatHeight(124.6), "125 cm");
  assert.equal(SHARED.formatHeight(null), "Unknown");
  assert.equal(SHARED.formatScale(0.789), "79%");
  assert.equal(SHARED.formatScale(NaN), "Unknown");
});

test("shared model strict normalise vs lenient sanitise enforces range, step and auto-lock rules", () => {
  const SHARED = loadShared();
  const DEFAULTS = { adjustmentCm: 0, lockEnabled: false };

  for (const value of [null, undefined, [], "set", 1, true]) {
    assert.deepEqual(plain(SHARED.sanitise(value)), DEFAULTS);
  }
  assert.deepEqual(plain(SHARED.sanitise({ adjustmentCm: -44, lockEnabled: true, extra: 1 })), {
    adjustmentCm: -40, lockEnabled: true
  }, "lenient sanitise snaps to the nearest 10 cm step");
  assert.deepEqual(plain(SHARED.sanitise({ adjustmentCm: -999, lockEnabled: "true" })), {
    adjustmentCm: -150, lockEnabled: false
  });
  assert.deepEqual(plain(SHARED.sanitise({ adjustmentCm: 99, lockEnabled: 1 })), {
    adjustmentCm: 40, lockEnabled: false
  });
  assert.deepEqual(plain(SHARED.sanitise({ adjustmentCm: NaN, lockEnabled: true })), {
    adjustmentCm: 0, lockEnabled: true
  });
  assert.deepEqual(plain(SHARED.sanitise({ adjustmentCm: "20", lockEnabled: false })), DEFAULTS,
    "string numbers are not coerced");
  assert.equal(Object.is(SHARED.sanitise({ adjustmentCm: -0, lockEnabled: false }).adjustmentCm, 0), true,
    "negative zero is normalised to 0");

  for (const invalid of [
    null, undefined, [], "set", 1,
    {},
    { adjustmentCm: 0 },
    { lockEnabled: false },
    { adjustmentCm: -5, lockEnabled: false },
    { adjustmentCm: 5, lockEnabled: true },
    { adjustmentCm: -160, lockEnabled: true },
    { adjustmentCm: 45, lockEnabled: true },
    { adjustmentCm: 12.5, lockEnabled: true },
    { adjustmentCm: "10", lockEnabled: true },
    { adjustmentCm: NaN, lockEnabled: true },
    { adjustmentCm: Infinity, lockEnabled: true },
    { adjustmentCm: 10, lockEnabled: 1 },
    { adjustmentCm: 10, lockEnabled: "true" },
    { adjustmentCm: 10, lockEnabled: null }
  ]) {
    assert.equal(SHARED.normalise(invalid), null, "strict normalise rejects " + JSON.stringify(invalid));
  }
  for (const cm of [-150, -120, -100, -50, -10, 0, 10, 20, 40]) {
    const result = SHARED.normalise({ adjustmentCm: cm, lockEnabled: true, ignored: "x" });
    assert.deepEqual(plain(result), { adjustmentCm: cm, lockEnabled: true });
  }
  const input = { adjustmentCm: -40, lockEnabled: true };
  const result = SHARED.normalise(input);
  assert.notEqual(result, input, "normalise returns a fresh object");
  result.adjustmentCm = 0;
  assert.equal(input.adjustmentCm, -40, "input is not mutated");
  assert.equal(Object.is(SHARED.normalise({ adjustmentCm: -0, lockEnabled: false }).adjustmentCm, 0), true);

  assert.equal(SHARED.isActive(DEFAULTS), false);
  assert.equal(SHARED.isActive({ adjustmentCm: -40, lockEnabled: true }), true);
  assert.equal(SHARED.isActive({ adjustmentCm: 0, lockEnabled: true }), true);
  assert.equal(SHARED.isActive(null), false);

  assert.deepEqual(plain(SHARED.withAdjustment({ adjustmentCm: 0, lockEnabled: false }, -40)), {
    adjustmentCm: -40, lockEnabled: true
  });
  assert.deepEqual(plain(SHARED.withAdjustment({ adjustmentCm: -40, lockEnabled: false }, -60)), {
    adjustmentCm: -60, lockEnabled: true
  });
  assert.deepEqual(plain(SHARED.withAdjustment({ adjustmentCm: -40, lockEnabled: true }, 0)), {
    adjustmentCm: 0, lockEnabled: false
  });
  for (const invalid of [-155, 45, 5, "10", NaN, null]) {
    assert.equal(SHARED.withAdjustment(DEFAULTS, invalid), null);
  }
  assert.deepEqual(plain(SHARED.withLock({ adjustmentCm: -40, lockEnabled: true }, false)), {
    adjustmentCm: -40, lockEnabled: false
  });
  assert.deepEqual(plain(SHARED.withLock({ adjustmentCm: -40, lockEnabled: false }, true)), {
    adjustmentCm: -40, lockEnabled: true
  });
  assert.equal(SHARED.withLock({ adjustmentCm: -40, lockEnabled: true }, "true"), null);
});

test("computeSize keeps native height and adjustment separate and clamps to BC's safe range", () => {
  const SHARED = loadShared();
  const native165 = { ratio: 0.95, cm: 165, forceFullHeight: false };
  const native155 = { ratio: 0.90, cm: 155, forceFullHeight: false };

  const unlocked = SHARED.computeSize({ adjustmentCm: -40, lockEnabled: false }, native165);
  assert.equal(unlocked.active, false);
  assert.equal(unlocked.nativeCm, 165);
  assert.equal(unlocked.nativeRatio, 0.95);
  assert.equal(unlocked.baseRatio, 0.95);
  assert.equal(unlocked.targetRatio, 0.95);
  assert.equal(unlocked.effectiveRatio, 0.95);
  assert.equal(unlocked.effectiveAdjustmentCm, 0);
  assert.equal(unlocked.effectiveHeightCm, 165);
  assert.equal(unlocked.effectiveScale, 1);
  assert.equal(unlocked.clamped, false);
  assert.equal(unlocked.rawRatio, 0.95);

  const shrink = SHARED.computeSize({ adjustmentCm: -40, lockEnabled: true }, native165);
  assert.equal(shrink.active, true);
  assert.equal(shrink.rawRatio, 0.75);
  assert.equal(shrink.targetRatio, 0.75);
  assert.equal(shrink.effectiveAdjustmentCm, -40);
  assert.equal(shrink.effectiveHeightCm, 125);
  assert.equal(shrink.effectiveScale, 0.789);
  assert.equal(shrink.clamped, false);

  for (const cm of [-150, -120, -100, -50, -10, 0, 10, 20, 40]) {
    const size = SHARED.computeSize({ adjustmentCm: cm, lockEnabled: true }, native155);
    assert.equal(size.nativeCm, 155, "native height is never changed by adjustment " + cm);
    assert.equal(size.nativeRatio, 0.90);
    assert.ok(size.targetRatio >= 0.15 && size.targetRatio <= 1.0);
  }
  assert.equal(SHARED.computeSize({ adjustmentCm: -150, lockEnabled: true }, native155).targetRatio, 0.15);
  assert.equal(SHARED.computeSize({ adjustmentCm: -150, lockEnabled: true }, native155).effectiveHeightCm, 5);
  assert.equal(SHARED.computeSize({ adjustmentCm: -150, lockEnabled: true }, native155).clampedAtMin, false);
  assert.equal(SHARED.computeSize({ adjustmentCm: -150, lockEnabled: true }, native165).targetRatio, 0.2);
  assert.equal(SHARED.computeSize({ adjustmentCm: -150, lockEnabled: true }, native165).effectiveHeightCm, 15);
  assert.equal(SHARED.computeSize({ adjustmentCm: -120, lockEnabled: true }, native165).effectiveHeightCm, 45);
  assert.equal(SHARED.computeSize({ adjustmentCm: -100, lockEnabled: true }, native165).effectiveHeightCm, 65);
  assert.equal(SHARED.computeSize({ adjustmentCm: -50, lockEnabled: true }, native165).effectiveHeightCm, 115);
  assert.equal(SHARED.computeSize({ adjustmentCm: -10, lockEnabled: true }, native165).effectiveHeightCm, 155);
  assert.equal(SHARED.computeSize({ adjustmentCm: 10, lockEnabled: true }, native165).effectiveHeightCm, 175);

  const maxFrom155 = SHARED.computeSize({ adjustmentCm: 40, lockEnabled: true }, native155);
  assert.equal(maxFrom155.rawRatio, 1.1);
  assert.equal(maxFrom155.targetRatio, 1.0);
  assert.equal(maxFrom155.clamped, true);
  assert.equal(maxFrom155.clampedAtMax, true);
  assert.equal(maxFrom155.clampedAtMin, false);
  assert.equal(maxFrom155.effectiveAdjustmentCm, 20);
  assert.equal(maxFrom155.effectiveHeightCm, 175);

  const maxFrom165 = SHARED.computeSize({ adjustmentCm: 40, lockEnabled: true }, native165);
  assert.equal(maxFrom165.targetRatio, 1.0);
  assert.equal(maxFrom165.clampedAtMax, true);
  assert.equal(maxFrom165.effectiveAdjustmentCm, 10);
  assert.equal(maxFrom165.effectiveHeightCm, 175);

  const maxFrom175 = SHARED.computeSize({ adjustmentCm: 40, lockEnabled: true }, { ratio: 1, cm: 175 });
  assert.equal(maxFrom175.targetRatio, 1.0);
  assert.equal(maxFrom175.clampedAtMax, true);
  assert.equal(maxFrom175.effectiveAdjustmentCm, 0);
  assert.equal(maxFrom175.effectiveHeightCm, 175);

  const exactMax = SHARED.computeSize({ adjustmentCm: 20, lockEnabled: true }, native155);
  assert.equal(exactMax.targetRatio, 1.0);
  assert.equal(exactMax.clamped, false, "exactly reaching 175 cm is not clamped");
  assert.equal(exactMax.effectiveHeightCm, 175);

  const minClamp = SHARED.computeSize(
    { adjustmentCm: -150, lockEnabled: true },
    { ratio: 0.2, cm: null, forceFullHeight: false }
  );
  assert.equal(minClamp.rawRatio, -0.55);
  assert.equal(minClamp.targetRatio, 0.15);
  assert.equal(minClamp.clamped, true);
  assert.equal(minClamp.clampedAtMin, true);
  assert.equal(minClamp.clampedAtMax, false);
  assert.equal(minClamp.effectiveAdjustmentCm, -10);

  const unknownNative = SHARED.computeSize(
    { adjustmentCm: -40, lockEnabled: true },
    { ratio: 0.95, cm: null, forceFullHeight: false }
  );
  assert.equal(unknownNative.nativeCm, null);
  assert.equal(unknownNative.effectiveHeightCm, null, "no fabricated centimetre value without native height");
  assert.equal(unknownNative.targetRatio, 0.75);
  assert.equal(unknownNative.effectiveScale, 0.789);

  const forced = SHARED.computeSize(
    { adjustmentCm: -40, lockEnabled: true },
    { ratio: 0.9, cm: 155, forceFullHeight: true }
  );
  assert.equal(forced.baseRatio, 1, "ForceFullHeight sets the display base to HeightRatio 1");
  assert.equal(forced.targetRatio, 0.8);
  assert.equal(forced.effectiveAdjustmentCm, -40);
  assert.equal(forced.effectiveHeightCm, 135);
  assert.equal(forced.nativeCm, 155, "native height item stays reported separately");
  const forcedUnlocked = SHARED.computeSize(
    { adjustmentCm: 0, lockEnabled: false },
    { ratio: 0.9, cm: 155, forceFullHeight: true }
  );
  assert.equal(forcedUnlocked.baseRatio, 1);
  assert.equal(forcedUnlocked.effectiveHeightCm, 175);

  const customBase = SHARED.computeSize(
    { adjustmentCm: -40, lockEnabled: true },
    { ratio: 0.95, cm: 165, forceFullHeight: false, baseRatio: 0.98 }
  );
  assert.equal(customBase.baseRatio, 0.98);
  assert.equal(customBase.targetRatio, 0.78, "adjustment stacks on top of the actual base ratio");
  assert.equal(customBase.effectiveAdjustmentCm, -40);
  assert.equal(customBase.effectiveHeightCm, 131);
});

test("sanitiseSnapshot defensively normalises presence and result snapshots", () => {
  const SHARED = loadShared();
  for (const invalid of [null, undefined, "snap", 1, [], true]) {
    assert.equal(SHARED.sanitiseSnapshot(invalid), null);
  }
  const empty = SHARED.sanitiseSnapshot({});
  assert.ok(empty && typeof empty === "object");
  assert.equal(empty.adjustmentCm, 0);
  assert.equal(empty.lockEnabled, false);
  assert.equal(empty.nativeHeightCm, null);
  assert.equal(empty.nativeHeightRatio, 1);
  assert.equal(empty.nativeHeightAsset, null);
  assert.equal(empty.nativeHeightExact, false);
  assert.equal(empty.forceFullHeight, false);
  assert.equal(empty.baseRatio, 1);
  assert.equal(empty.targetRatio, 1);
  assert.equal(empty.effectiveRatio, 1);
  assert.equal(empty.effectiveAdjustmentCm, 0);
  assert.equal(empty.effectiveHeightCm, null);
  assert.equal(empty.effectiveScale, 1);
  assert.equal(empty.clamped, false);
  assert.equal(empty.clampedAtMax, false);
  assert.equal(empty.clampedAtMin, false);
  assert.equal(empty.hookActive, false);
  assert.equal(empty.supported, false);

  const raw = {
    adjustmentCm: -40,
    lockEnabled: true,
    nativeHeightCm: 165,
    nativeHeightRatio: 0.95,
    nativeHeightAsset: "H0950",
    nativeHeightExact: true,
    forceFullHeight: false,
    baseRatio: 0.95,
    targetRatio: 0.75,
    effectiveRatio: 0.75,
    effectiveAdjustmentCm: -40,
    effectiveHeightCm: 125,
    effectiveScale: 0.789,
    clamped: false,
    clampedAtMax: false,
    clampedAtMin: false,
    hookActive: true,
    supported: true,
    extra: "ignored"
  };
  const clean = SHARED.sanitiseSnapshot(raw);
  assert.deepEqual(plain(clean), rawWithoutExtra(raw));
  assert.notEqual(clean, raw);
  clean.adjustmentCm = 0;
  assert.equal(raw.adjustmentCm, -40, "input snapshot is not mutated");

  const garbage = SHARED.sanitiseSnapshot({
    adjustmentCm: "bad",
    lockEnabled: "yes",
    nativeHeightCm: "165",
    nativeHeightRatio: 5,
    nativeHeightAsset: 7,
    nativeHeightExact: 1,
    forceFullHeight: 1,
    baseRatio: 9,
    targetRatio: -3,
    effectiveRatio: "x",
    effectiveAdjustmentCm: "x",
    effectiveHeightCm: Infinity,
    effectiveScale: -4,
    clamped: "yes",
    clampedAtMax: 0,
    clampedAtMin: null,
    hookActive: 1,
    supported: "true"
  });
  assert.equal(garbage.adjustmentCm, 0);
  assert.equal(garbage.lockEnabled, false);
  assert.equal(garbage.nativeHeightCm, null);
  assert.equal(garbage.nativeHeightRatio, 1);
  assert.equal(garbage.nativeHeightAsset, null);
  assert.equal(garbage.nativeHeightExact, false);
  assert.equal(garbage.forceFullHeight, false);
  assert.ok(garbage.baseRatio >= 0 && garbage.baseRatio <= 2);
  assert.ok(garbage.targetRatio >= 0 && garbage.targetRatio <= 2);
  assert.equal(garbage.effectiveRatio, garbage.targetRatio);
  assert.equal(garbage.effectiveAdjustmentCm, 0);
  assert.equal(garbage.effectiveHeightCm, null);
  assert.equal(garbage.effectiveScale, 0, "negative scales clamp safely to 0");
  assert.equal(garbage.clamped, false);
  assert.equal(garbage.hookActive, false);
  assert.equal(garbage.supported, false);

  function rawWithoutExtra(value) {
    const copy = { ...value };
    delete copy.extra;
    return copy;
  }
});

test("BC helper reads native height from InventoryGet or Appearance and reports support", () => {
  const env = createBCEnv();
  const bc = env.bcFactory.create();
  const snap = bc.snapshot();
  assert.equal(snap.supported, true);
  assert.equal(snap.hookActive, false);
  assert.equal(snap.nativeHeightRatio, 0.95);
  assert.equal(snap.nativeHeightAsset, "H0950");
  assert.equal(snap.nativeAvailable, true);
  assert.equal(snap.baseRatio, 0.95);
  assert.equal(snap.appliedRatio, 0.95);
  assert.equal(snap.forceFullHeight, false);

  env.game.setForceFullHeight(true);
  env.window.CharacterRefresh(env.game.player, false, false);
  assert.equal(bc.snapshot().forceFullHeight, true);
  assert.equal(bc.snapshot().baseRatio, 1);
  assert.equal(bc.snapshot().nativeHeightRatio, 0.95, "native height item is still read independently");

  const scanEnv = createBCEnv({ inventoryGet: false, assetName: "H0900", zoom: 0.9 });
  assert.equal(scanEnv.window.InventoryGet, undefined);
  const scanSnap = scanEnv.bcFactory.create().snapshot();
  assert.equal(scanSnap.supported, true);
  assert.equal(scanSnap.nativeHeightAsset, "H0900");
  assert.equal(scanSnap.nativeHeightRatio, 0.9);

  const missingEnv = createBCEnv({ assetName: null, zoom: 1 });
  const missingSnap = missingEnv.bcFactory.create().snapshot();
  assert.equal(missingSnap.nativeAvailable, false);
  assert.equal(missingSnap.nativeHeightAsset, null);
  assert.equal(missingSnap.nativeHeightRatio, 1);
  assert.equal(missingSnap.baseRatio, 1);
});

test("BC helper installs one hook only while locked, applies delta and refreshes locally", () => {
  const env = createBCEnv();
  const bc = env.bcFactory.create();
  const player = env.game.player;
  const other = env.game.other;
  player.HeightModifier = -120;
  player.HeightRatioProportion = 0.35;

  const applied = bc.apply({ adjustmentCm: -40, lockEnabled: true });
  assert.equal(applied.hookActive, true);
  assert.equal(applied.applied, true);
  assert.equal(applied.refreshed, true);
  assert.equal(applied.targetRatio, 0.75);
  assert.equal(env.game.hookCount(), 1, "exactly one height hook is installed");
  assert.equal(env.game.hookInstalls.length, 1);
  assert.equal(env.game.hookInstalls[0].name, "CharacterAppearanceSetHeightModifiers");
  assert.equal(env.game.hookInstalls[0].priority, 1000);
  assert.equal(env.game.refreshCalls().length, 1);
  assert.equal(env.game.refreshCalls()[0].character, player);
  assert.equal(env.game.refreshCalls()[0].push, false, "refresh is local-only (Push=false)");
  assert.equal(env.game.refreshCalls()[0].refreshDialog, false);
  assert.equal(player.HeightRatio, 0.75);
  assert.equal(player.HeightModifier, -120, "HeightModifier is never modified");
  assert.equal(player.HeightRatioProportion, 0.35, "HeightRatioProportion is never modified");
  assert.equal(player.Appearance[0].Asset.Name, "H0950", "native Height item is untouched");
  assert.equal(player.Appearance[0].Asset.ZoomModifier, 0.95);
  const snap = bc.snapshot();
  assert.equal(snap.hookActive, true);
  assert.equal(snap.baseRatio, 0.95);
  assert.equal(snap.appliedRatio, 0.75);

  env.game.resetCounts();
  const repeat = bc.apply({ adjustmentCm: -40, lockEnabled: true });
  assert.equal(repeat.hookActive, true);
  assert.equal(env.game.hookCount(), 1, "repeated apply does not duplicate the hook");
  assert.equal(env.game.refreshCalls().length, 0, "identical state does not force a redraw");

  env.game.resetCounts();
  const changed = bc.apply({ adjustmentCm: -80, lockEnabled: true });
  assert.equal(changed.targetRatio, 0.55);
  assert.equal(env.game.hookCount(), 1);
  assert.equal(env.game.refreshCalls().length, 1);
  assert.equal(player.HeightRatio, 0.55);

  // Native height changes and pose refreshes still get our delta on top.
  env.game.setHeight("H0900", 0.9);
  env.game.resetCounts();
  env.window.CharacterRefresh(player, true, false);
  assert.equal(env.game.refreshCalls().length, 1, "BC's own refresh runs once");
  assert.equal(env.game.hookCount(), 1, "no second hook installs");
  assert.equal(player.HeightRatio, 0.5, "0.90 native + (-80 cm * 0.005) = 0.50");
  assert.equal(player.HeightModifier, -120);
  assert.equal(player.HeightRatioProportion, 0.35);
  assert.equal(bc.snapshot().nativeHeightAsset, "H0900");
  assert.equal(bc.snapshot().baseRatio, 0.9);
  assert.equal(bc.snapshot().appliedRatio, 0.5);

  // Other characters are never modified by the Player-only hook.
  const otherBefore = other.HeightRatio;
  env.window.CharacterRefresh(other, false, false);
  assert.equal(other.HeightRatio, otherBefore);
  assert.equal(player.HeightRatio, 0.5);

  // Restrictive poses (All Fours, Hogtied) use HeightModifier and
  // HeightRatioProportion; the visual delta stacks while those fields stay put.
  for (const pose of [
    { name: "All Fours", heightModifier: -260, proportion: 0.15 },
    { name: "Hogtied", heightModifier: -420, proportion: 0.05 }
  ]) {
    player.HeightModifier = pose.heightModifier;
    player.HeightRatioProportion = pose.proportion;
    env.game.resetCounts();
    env.window.CharacterRefresh(player, false, false);
    assert.equal(player.HeightRatio, 0.5, pose.name + " keeps the locked visual scale");
    assert.equal(player.HeightModifier, pose.heightModifier, pose.name + " HeightModifier is preserved");
    assert.equal(player.HeightRatioProportion, pose.proportion, pose.name + " proportion is preserved");
    assert.equal(env.game.hookCount(), 1, pose.name + " keeps one hook");
    assert.equal(env.game.refreshCalls().length, 1, pose.name + " runs only BC's refresh");
  }

  // Clothing/appearance changes retain the locked height and native Height item.
  player.Appearance.push({ Asset: { Name: "Cloth", Group: { Name: "Cloth" } }, Group: "Cloth", Property: {} });
  env.window.CharacterRefresh(player, true, false);
  assert.equal(player.HeightRatio, 0.5, "clothing changes keep the locked scale");
  assert.equal(player.Appearance[0].Asset.Name, "H0900", "native Height item stays first and untouched");
  assert.equal(env.game.hookCount(), 1);

  // Top clamp: native 155 + locked +40 request clamps to BC's 1.0 ceiling.
  player.HeightModifier = 0;
  player.HeightRatioProportion = 1;
  const maxed = bc.apply({ adjustmentCm: 40, lockEnabled: true });
  assert.equal(maxed.targetRatio, 1);
  assert.equal(player.HeightRatio, 1);

  // Unlock removes the hook and restores native height with a local refresh.
  env.game.resetCounts();
  const cleared = bc.apply({ adjustmentCm: 40, lockEnabled: false });
  assert.equal(cleared.hookActive, false);
  assert.equal(cleared.restored, true);
  assert.equal(env.game.hookCount(), 0, "hook is removed on unlock");
  assert.equal(env.game.refreshCalls().length, 1);
  assert.equal(env.game.refreshCalls()[0].push, false);
  assert.equal(player.HeightRatio, 0.9, "normal BC height is restored from the untouched Height item");
  assert.equal(player.HeightModifier, 0);
  assert.equal(player.HeightRatioProportion, 1);
  const afterSnap = bc.snapshot();
  assert.equal(afterSnap.hookActive, false);
  assert.equal(afterSnap.baseRatio, 0.9);
  assert.equal(afterSnap.appliedRatio, 0.9);

  env.game.resetCounts();
  const noop = bc.apply({ adjustmentCm: 40, lockEnabled: false });
  assert.equal(noop.hookActive, false);
  assert.equal(env.game.refreshCalls().length, 0, "unlocking an inactive target does not redraw");

  // Lock at 0 cm is active state but installs no hook and never redraws.
  env.game.resetCounts();
  const zero = bc.apply({ adjustmentCm: 0, lockEnabled: true });
  assert.equal(zero.hookActive, false);
  assert.equal(env.game.hookCount(), 0);
  assert.equal(env.game.refreshCalls().length, 0);
  assert.equal(player.HeightRatio, 0.9);

  // Repeated lock/unlock toggling never accumulates hooks or stale modifiers.
  env.game.resetCounts();
  for (let round = 0; round < 3; round += 1) {
    bc.apply({ adjustmentCm: -20, lockEnabled: true });
    assert.equal(env.game.hookCount(), 1, "toggle round " + round + " keeps one hook");
    assert.equal(player.HeightRatio, 0.8, "toggle round " + round + " applies -10% ratio");
    bc.apply({ adjustmentCm: -20, lockEnabled: false });
    assert.equal(env.game.hookCount(), 0, "toggle round " + round + " removes the hook");
    assert.equal(player.HeightRatio, 0.9, "toggle round " + round + " restores native height");
  }

  env.game.resetCounts();
  bc.apply({ adjustmentCm: -40, lockEnabled: true });
  const destroyed = bc.destroy();
  assert.equal(destroyed, undefined);
  assert.equal(env.game.hookCount(), 0, "destroy removes the hook");
  assert.equal(player.HeightRatio, 0.9, "destroy restores normal appearance");
  assert.doesNotThrow(() => bc.destroy(), "destroy is idempotent");
  assert.equal(env.game.hookCount(), 0);
});

test("BC helper cooperates with nested height hooks and fails safely when BC APIs are unavailable", () => {
  const env = createBCEnv({ assetName: "H0950", zoom: 0.95 });
  const player = env.game.player;
  // Lower-priority addon hook runs inside ours and sets a final base ratio.
  env.window.PuppetClientModSDK.api.hookFunction("CharacterAppearanceSetHeightModifiers", 10, (args, next) => {
    const result = next(args);
    if (args[0] === player) player.HeightRatio = 0.98;
    return result;
  });
  const bc = env.bcFactory.create();
  bc.apply({ adjustmentCm: -40, lockEnabled: true });
  assert.equal(player.HeightRatio, 0.78, "our delta stacks on the addon-adjusted base");
  assert.equal(bc.snapshot().baseRatio, 0.98, "snapshot reports the actual base beneath our delta");
  bc.clear();
  assert.equal(env.game.hookCount("CharacterAppearanceSetHeightModifiers"), 1,
    "only the external addon hook remains after clear");
  assert.equal(player.HeightRatio, 0.98, "native/addon appearance returns after clear");

  // Missing game APIs fail closed without installing hooks or changing HeightRatio.
  const noHookEnv = createBCEnv();
  delete noHookEnv.window.CharacterAppearanceSetHeightModifiers;
  const noHookController = noHookEnv.bcFactory.create();
  assert.equal(noHookController.snapshot().supported, false);
  assert.throws(() => noHookController.apply({ adjustmentCm: -40, lockEnabled: true }),
    /height controls are unavailable/);
  assert.equal(noHookEnv.game.hookCount(), 0);
  assert.equal(noHookEnv.game.player.HeightRatio, 0.95);
  assert.doesNotThrow(() => noHookController.apply({ adjustmentCm: 0, lockEnabled: false }));

  const noRefreshEnv = createBCEnv();
  delete noRefreshEnv.window.CharacterRefresh;
  const noRefreshController = noRefreshEnv.bcFactory.create();
  assert.equal(noRefreshController.snapshot().supported, false);
  assert.throws(() => noRefreshController.apply({ adjustmentCm: 20, lockEnabled: true }),
    /height controls are unavailable/);
  assert.equal(noRefreshEnv.game.hookCount(), 0);

  const noPlayerEnv = createBCEnv();
  delete noPlayerEnv.window.Player;
  const noPlayerController = noPlayerEnv.bcFactory.create();
  assert.equal(noPlayerController.snapshot().supported, false);
  assert.throws(() => noPlayerController.apply({ adjustmentCm: 20, lockEnabled: true }),
    /height controls are unavailable/);
  assert.equal(noPlayerEnv.game.hookCount(), 0);

  // A throwing CharacterRefresh rolls back the hook/delta and rethrows.
  const failEnv = createBCEnv();
  const failController = failEnv.bcFactory.create();
  failEnv.game.setRefreshError(new Error("refresh exploded"));
  assert.throws(() => failController.apply({ adjustmentCm: -40, lockEnabled: true }), /refresh exploded/);
  assert.equal(failEnv.game.hookCount(), 0, "hook is rolled back after a failed refresh");
  assert.equal(failEnv.game.player.HeightRatio, 0.95);
  assert.equal(failController.snapshot().hookActive, false);

  failEnv.game.setRefreshError(null);
  assert.doesNotThrow(() => failController.apply({ adjustmentCm: -40, lockEnabled: true }));
  assert.equal(failEnv.game.player.HeightRatio, 0.75);
  assert.equal(failEnv.game.hookCount(), 1);

  // The repeat fast path still fails closed if the Player or BC API disappears.
  const repeatPlayerEnv = createBCEnv();
  const repeatPlayerController = repeatPlayerEnv.bcFactory.create();
  repeatPlayerController.apply({ adjustmentCm: -40, lockEnabled: true });
  delete repeatPlayerEnv.window.Player;
  assert.throws(() => repeatPlayerController.apply({ adjustmentCm: -40, lockEnabled: true }),
    /height controls are unavailable/, "repeat apply fails closed without the Player");

  const repeatApiEnv = createBCEnv();
  const repeatApiController = repeatApiEnv.bcFactory.create();
  repeatApiController.apply({ adjustmentCm: -40, lockEnabled: true });
  delete repeatApiEnv.window.CharacterAppearanceSetHeightModifiers;
  assert.throws(() => repeatApiController.apply({ adjustmentCm: -40, lockEnabled: true }),
    /height controls are unavailable/, "repeat apply fails closed without the BC height function");
});

test("executor registers validated commands, presence snapshots and cleanup", () => {
  const env = createExecutorHarness();
  const cleanup = env.register();
  assert.equal(typeof cleanup, "function");
  assert.deepEqual([...env.commands.keys()], ["puppetSize.set", "puppetSize.clear", "puppetSize.get"]);
  const setMeta = env.commands.get("puppetSize.set").metadata;
  assert.equal(setMeta.controlId, "puppet-size");
  assert.equal(setMeta.action, "set");
  assert.deepEqual(plain(setMeta.defaultPayload), { adjustmentCm: 0, lockEnabled: false });
  assert.equal(env.commands.get("puppetSize.clear").metadata.action, "clear");
  assert.equal(env.commands.get("puppetSize.get").metadata.action, "get");

  const initial = env.presence();
  assert.ok(initial && initial.puppetSize, "presence provider exposes puppetSize metadata");
  assert.equal(initial.puppetSize.adjustmentCm, 0);
  assert.equal(initial.puppetSize.lockEnabled, false);
  assert.equal(initial.puppetSize.nativeHeightCm, 165);
  assert.equal(initial.puppetSize.nativeHeightRatio, 0.95);
  assert.equal(initial.puppetSize.nativeHeightAsset, "H0950");
  assert.equal(initial.puppetSize.nativeHeightExact, true);
  assert.equal(initial.puppetSize.effectiveHeightCm, 165);
  assert.equal(initial.puppetSize.hookActive, false);
  assert.equal(initial.puppetSize.supported, true);
  for (const key of [
    "adjustmentCm", "lockEnabled", "nativeHeightCm", "nativeHeightRatio", "nativeHeightAsset",
    "nativeHeightExact", "forceFullHeight", "baseRatio", "targetRatio", "effectiveRatio",
    "effectiveAdjustmentCm", "effectiveHeightCm", "effectiveScale", "clamped", "clampedAtMax",
    "clampedAtMin", "hookActive", "supported"
  ]) {
    assert.equal(Object.prototype.hasOwnProperty.call(initial.puppetSize, key), true, "snapshot key: " + key);
  }

  const get = env.commands.get("puppetSize.get").handler();
  assert.deepEqual(plain(get), plain(initial.puppetSize));

  const set = env.commands.get("puppetSize.set").handler({ adjustmentCm: -40, lockEnabled: true });
  assert.equal(set.adjustmentCm, -40);
  assert.equal(set.lockEnabled, true);
  assert.equal(set.targetRatio, 0.75);
  assert.equal(set.effectiveHeightCm, 125);
  assert.equal(set.effectiveAdjustmentCm, -40);
  assert.equal(set.hookActive, true);
  assert.equal(set.clamped, false);
  assert.equal(env.game.player.HeightRatio, 0.75);
  assert.equal(env.presence().puppetSize.targetRatio, 0.75);
  assert.equal(env.game.hookCount(), 1);

  for (const invalid of [
    null, undefined, [], "set", {},
    { adjustmentCm: 5, lockEnabled: true },
    { adjustmentCm: 50, lockEnabled: true },
    { adjustmentCm: -160, lockEnabled: true },
    { adjustmentCm: -40, lockEnabled: "yes" }
  ]) {
    assert.throws(() => env.commands.get("puppetSize.set").handler(invalid), /settings are invalid/);
  }
  assert.equal(env.commands.get("puppetSize.get").handler().adjustmentCm, -40,
    "invalid commands do not alter applied state");
  assert.equal(env.game.player.HeightRatio, 0.75);

  const clamp = env.commands.get("puppetSize.set").handler({ adjustmentCm: 40, lockEnabled: true });
  assert.equal(clamp.clamped, true);
  assert.equal(clamp.clampedAtMax, true);
  assert.equal(clamp.effectiveAdjustmentCm, 10);
  assert.equal(clamp.effectiveHeightCm, 175);
  assert.equal(env.game.player.HeightRatio, 1);

  const cleared = env.commands.get("puppetSize.clear").handler();
  assert.equal(cleared.adjustmentCm, 0);
  assert.equal(cleared.lockEnabled, false);
  assert.equal(cleared.hookActive, false);
  assert.equal(env.game.player.HeightRatio, 0.95);
  assert.equal(env.game.hookCount(), 0);
  assert.equal(env.presence().puppetSize.hookActive, false);

  cleanup();
  assert.equal(env.commands.size, 0, "cleanup unregisters every command");
  assert.equal(env.presence(), null, "cleanup removes the presence provider");
  assert.equal(env.game.hookCount(), 0);
  assert.doesNotThrow(() => cleanup(), "cleanup is idempotent");
});

test("executor fails closed without required dependencies and rolls back failed applies", () => {
  const noSdk = createExecutorHarness({ modApi: false });
  assert.ok(noSdk.module);
  assert.throws(() => noSdk.register(), /Mod SDK is unavailable/);
  assert.equal(noSdk.commands.size, 0);

  const noShared = createExecutorHarness({ loadShared: false });
  assert.equal(noShared.module, null, "executor refuses to register without its shared model");
  const noBc = createExecutorHarness({ loadBC: false });
  assert.ok(noBc.module, "executor module is declared before register");
  assert.throws(() => noBc.register(), /helper is unavailable/);
  assert.equal(noBc.commands.size, 0, "no commands are registered without the BC helper");

  const env = createExecutorHarness();
  const cleanup = env.register();
  env.commands.get("puppetSize.set").handler({ adjustmentCm: -40, lockEnabled: true });
  assert.equal(env.game.player.HeightRatio, 0.75);
  env.game.setRefreshError(new Error("refresh failed"));
  assert.throws(() => env.commands.get("puppetSize.set").handler({ adjustmentCm: -80, lockEnabled: true }),
    /refresh failed/);
  assert.equal(env.commands.get("puppetSize.get").handler().adjustmentCm, -40,
    "failed apply keeps the previous target");
  assert.equal(env.commands.get("puppetSize.get").handler().effectiveHeightCm, 125);
  assert.equal(env.game.player.HeightRatio, 0.75, "previous visual height is restored");
  assert.equal(env.game.hookCount(), 1, "no duplicate hook after failure");
  env.game.setRefreshError(null);
  const next = env.commands.get("puppetSize.set").handler({ adjustmentCm: -80, lockEnabled: true });
  assert.equal(next.adjustmentCm, -80);
  assert.equal(env.game.player.HeightRatio, 0.55);
  assert.equal(env.game.hookCount(), 1);
  cleanup();
  assert.equal(env.game.hookCount(), 0);

  // Missing BC API means the lock command is rejected, not silently ignored.
  const missingApi = createExecutorHarness();
  delete missingApi.window.CharacterAppearanceSetHeightModifiers;
  const missingCleanup = missingApi.register();
  assert.throws(() => missingApi.commands.get("puppetSize.set").handler({ adjustmentCm: -40, lockEnabled: true }),
    /height controls are unavailable/);
  assert.equal(missingApi.commands.get("puppetSize.get").handler().supported, false);
  assert.equal(missingApi.game.player.HeightRatio, 0.95);
  missingCleanup();
});

test("executor persists lock state, restores after reload, skips disabled records and cleans up on reset", async () => {
  const env = createCoreEnv();
  assert.equal(env.installed.length, 1);
  assert.equal(env.installed[0].id, "puppet-size");
  assert.equal(env.installed[0].installed, true, JSON.stringify(env.installed[0]));

  const malformed = await env.send({
    requestId: "req-bad", command: "puppetSize.set", controlId: "puppet-size",
    controlRevision: 1, operationId: "op-bad",
    payload: { adjustmentCm: 15, lockEnabled: true }
  });
  assert.ok(malformed);
  assert.equal(malformed.status, "error");
  assert.equal(env.game.player.HeightRatio, 0.95);
  assert.equal(env.game.hookCount(), 0);

  const response = await env.send({
    requestId: "req-lock", command: "puppetSize.set", controlId: "puppet-size",
    controlRevision: 1, operationId: "op-lock",
    payload: { adjustmentCm: -40, lockEnabled: true }
  });
  assert.ok(response);
  assert.equal(response.status, "ok", JSON.stringify(response.error));
  assert.equal(response.result.adjustmentCm, -40);
  assert.equal(response.result.lockEnabled, true);
  assert.equal(response.result.targetRatio, 0.75);
  assert.equal(response.result.effectiveHeightCm, 125);
  assert.equal(response.result.hookActive, true);
  assert.equal(env.game.player.HeightRatio, 0.75);
  assert.equal(env.game.hookCount(), 1);
  const presenceIndex = env.sent.findIndex(packet => packet.kind === "presence" && packet.metadata && packet.metadata.puppetSize);
  const responseIndex = env.sent.findIndex(packet => packet.kind === "response" && packet.requestId === "req-lock");
  assert.ok(presenceIndex >= 0, "presence snapshot is announced");
  assert.ok(responseIndex >= 0 && responseIndex < presenceIndex, "response is sent before presence");
  assert.equal(env.sent[presenceIndex].metadata.puppetSize.adjustmentCm, -40);
  assert.equal(env.sent[presenceIndex].metadata.puppetSize.hookActive, true);
  const record = env.store.getImposedControl("1", "puppet-size");
  assert.equal(record.enabled, true);
  assert.equal(record.payload.adjustmentCm, -40);
  assert.equal(record.payload.lockEnabled, true);

  const savedSettings = env.extensionSettings();
  env.stop();

  const reloaded = createCoreEnv({ initialExtensionSettings: savedSettings });
  assert.equal(reloaded.game.player.HeightRatio, 0.95, "fresh runtime starts with normal BC height before restore");
  assert.equal(reloaded.game.hookCount(), 0);
  const restored = await reloaded.puppet.restorePersistedCommands();
  assert.ok(restored.includes("puppet-size"), "enabled lock is restored");
  assert.equal(reloaded.game.player.HeightRatio, 0.75);
  assert.equal(reloaded.game.hookCount(), 1, "restore installs exactly one hook");
  const reopen = await reloaded.send({
    requestId: "req-reopen", command: "puppetSize.get", payload: {}, controlRevision: 1
  });
  assert.equal(reopen.status, "ok");
  assert.equal(reopen.result.adjustmentCm, -40);
  assert.equal(reopen.result.effectiveHeightCm, 125);
  assert.equal(reopen.result.hookActive, true);

  const unlocked = await reloaded.send({
    requestId: "req-unlock", command: "puppetSize.set", controlId: "puppet-size",
    controlRevision: record.revision + 1, operationId: "op-unlock",
    payload: { adjustmentCm: -40, lockEnabled: false }
  });
  assert.equal(unlocked.status, "ok", JSON.stringify(unlocked.error));
  assert.equal(unlocked.result.hookActive, false);
  assert.equal(unlocked.result.effectiveRatio, 0.95);
  assert.equal(unlocked.result.effectiveHeightCm, 165);
  assert.equal(reloaded.game.player.HeightRatio, 0.95);
  assert.equal(reloaded.game.hookCount(), 0);
  const unlockedRecord = reloaded.store.getImposedControl("1", "puppet-size");
  assert.equal(unlockedRecord.enabled, false);
  const savedUnlocked = reloaded.extensionSettings();
  reloaded.stop();

  const afterUnlockReload = createCoreEnv({ initialExtensionSettings: savedUnlocked });
  const restoredAfterUnlock = await afterUnlockReload.puppet.restorePersistedCommands();
  assert.equal(restoredAfterUnlock.includes("puppet-size"), false,
    "disabled lock is not restored after reload");
  assert.equal(afterUnlockReload.game.hookCount(), 0);
  assert.equal(afterUnlockReload.game.player.HeightRatio, 0.95);
  afterUnlockReload.stop();

  // Role-swap/reset control path clears the runtime hook and tombstones the record.
  const resetEnv = createCoreEnv();
  const locked = await resetEnv.send({
    requestId: "req-lock-2", command: "puppetSize.set", controlId: "puppet-size",
    controlRevision: 1, operationId: "op-lock-2",
    payload: { adjustmentCm: -60, lockEnabled: true }
  });
  assert.equal(locked.status, "ok");
  assert.equal(resetEnv.game.player.HeightRatio, 0.65);
  assert.equal(resetEnv.game.hookCount(), 1);
  const didReset = await resetEnv.puppet.resetControlsForRoleSwap({
    previousPuppeteerId: "1", transactionId: "tx-size-reset", reason: "test-reset"
  });
  assert.equal(didReset.ok, true, JSON.stringify(didReset));
  assert.ok(didReset.reset.includes("puppet-size"), "role-swap reset includes puppet-size");
  assert.equal(resetEnv.game.player.HeightRatio, 0.95, "reset restores normal BC height");
  assert.equal(resetEnv.game.hookCount(), 0, "reset removes the height hook");
  const tombstone = resetEnv.store.getImposedControl("1", "puppet-size");
  assert.equal(tombstone.enabled, false);
  assert.equal(tombstone.status, "disabled");
  const afterReset = await resetEnv.send({
    requestId: "req-after-reset", command: "puppetSize.get", payload: {}
  });
  assert.equal(afterReset.status, "ok");
  assert.equal(afterReset.result.adjustmentCm, 0);
  assert.equal(afterReset.result.lockEnabled, false);
  assert.equal(afterReset.result.hookActive, false);
  resetEnv.stop();
});

test("Control-State, catalogue, Activity-Log, Active model, actions and sync recognise puppet-size", () => {
  const window = { console: silentConsole };
  window.window = window;
  const context = vm.createContext({
    window, console: silentConsole, Date, Math, JSON, Object, Array, Number, String, Boolean,
    RegExp, Map, Set, Promise
  });
  for (const file of [
    "Core/Control-Catalogue.js", "Core/Control-State.js", "Core/Activity-Log.js",
    "Features/Mini-Controls-Shared.js", "Features/Active-Model.js", "Features/Active-Actions.js"
  ]) {
    vm.runInContext(requireSource(file), context, { filename: file });
  }
  const catalogue = window.PuppetClientControlCatalogue;
  const entry = catalogue.at(-1);
  assert.deepEqual(plain(entry), {
    id: "puppet-size",
    title: "Puppet Size",
    description: "Adjust the Puppet's visual size independently of their normal height.",
    keywords: ["size", "height", "tall", "short", "shrink", "grow", "scale", "visual", "appearance", "lock", "height lock"]
  });
  assert.equal(entry.id, "puppet-size", "Puppet Size is a separate catalogue entry");
  assert.equal(catalogue.some(item => item.id === "puppet-size"), true);
  assert.equal(catalogue.findIndex(item => item.id === "puppet-size") > catalogue.findIndex(item => item.id === "position-controller"), true,
    "it is independent of Position Controller");

  const Controls = window.PuppetClientControls;
  for (const action of ["set", "clear", "get"]) {
    const spec = Controls.classifyCommand("puppetSize." + action);
    assert.ok(spec, "classifies puppetSize." + action);
    assert.equal(spec.controlId, "puppet-size");
    assert.equal(spec.action, action);
    assert.equal(spec.persistent, action !== "get");
    assert.equal(Controls.commandForControl("puppet-size", action), "puppetSize." + action);
    assert.equal(Controls.commandForControl("puppetSize", action), "puppetSize." + action);
  }
  assert.equal(Controls.classifyCommand("puppet-size.set").controlId, "puppet-size");
  assert.equal(Controls.effectiveEnabled("puppet-size", { adjustmentCm: -40, lockEnabled: true }, "set"), true);
  assert.equal(Controls.effectiveEnabled("puppet-size", { adjustmentCm: 0, lockEnabled: true }, "set"), true,
    "lock state alone is active");
  assert.equal(Controls.effectiveEnabled("puppet-size", { adjustmentCm: -40, lockEnabled: false }, "set"), false);
  assert.equal(Controls.effectiveEnabled("puppet-size", { adjustmentCm: -40, lockEnabled: true }, "clear"), false);
  assert.equal(window.PuppetClientActivityLog.controlLabel("puppetSize.set"), "Puppet Size");
  assert.equal(window.PuppetClientActivityLog.controlLabel("puppet-size.clear"), "Puppet Size");
  assert.ok(requireSource("Core/Puppet-Core.js").includes('controlId === "puppet-size"'),
    "Puppet-Core fallback recognises puppet-size");

  const Active = window.PuppetClientActiveModel;
  const peer = { id: "2", label: "Puppet", bonded: true, metadata: {} };
  const snap = (state, extras = {}) => ({ peer, record: null, state, confirmedState: null, draft: null, ...extras });
  assert.equal(Active.isActive("puppet-size", snap({ adjustmentCm: -40, lockEnabled: true })), true);
  assert.equal(Active.isActive("puppet-size", snap({ adjustmentCm: -40, lockEnabled: false })), false);
  assert.equal(Active.isActive("puppet-size", snap(null, {
    peer: { ...peer, metadata: { puppetSize: { lockEnabled: true, adjustmentCm: -40 } } }
  })), true, "live presence metadata marks the row active");

  const actions = window.PuppetClientActiveActions;
  const plan = actions.planDisable("puppet-size", snap({ adjustmentCm: -40, lockEnabled: true }));
  assert.ok(plan, "Active workspace exposes a quick-off plan");
  assert.equal(plan.command, "puppetSize.set");
  assert.deepEqual(plain(plan.payload), { adjustmentCm: 0, lockEnabled: false });
  assert.equal(plan.settingKey, "state");
  assert.deepEqual(plain(plan.settingValue), { adjustmentCm: 0, lockEnabled: false });
  assert.deepEqual(plain(plan.publishState), { adjustmentCm: 0, lockEnabled: false });

  const syncSource = requireSource("Features/Active-Sync.js");
  assert.ok(syncSource.includes("puppetSize"), "Active sync observes puppetSize metadata/responses");
  const modelSource = requireSource("Features/Active-Model.js");
  assert.ok(modelSource.includes('case "puppet-size"'), "Active model handles puppet-size explicitly");
});

test("runtime stays event-driven and lightweight with no polling, loops or global replacement", () => {
  const sharedSource = requireSource(FILES.shared);
  const bcSource = requireSource(FILES.bc);
  const executorSource = requireSource(FILES.executor);
  const controlSource = requireSource(FILES.control);
  const runtimeSources = [
    [FILES.shared, sharedSource],
    [FILES.bc, bcSource],
    [FILES.executor, executorSource]
  ];
  for (const [file, source] of runtimeSources) {
    assert.equal(/\bsetInterval\s*\(/.test(source), false, file + " must not poll with setInterval");
    assert.equal(/\bsetTimeout\s*\(/.test(source), false, file + " must not schedule timers");
    assert.equal(/\brequestAnimationFrame\s*\(/.test(source), false, file + " must not use rAF loops");
    assert.equal(/\bMutationObserver\b/.test(source), false, file + " must not observe the DOM");
    assert.equal(/\baddEventListener\s*\(/.test(source), false, file + " must not attach DOM listeners");
    assert.equal(/\bServerSend\s*\(/.test(source), false, file + " must not send extra network packets");
    assert.equal(/\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b/.test(source), false, file + " must not open network requests");
    assert.equal(/\brequire\s*\(/.test(source), false, file + " introduces no dependencies");
    assert.equal(/\.HeightModifier\s*=(?!=)/.test(source), false, file + " must not change HeightModifier");
    assert.equal(/\.HeightRatioProportion\s*=(?!=)/.test(source), false, file + " must not change HeightRatioProportion");
    assert.equal(/\bCharacterAppearanceSetHeightModifiers\s*=(?!=)/.test(source), false, file + " must not overwrite the BC function");
    assert.equal(/\bCharacterRefresh\s*=(?!=)/.test(source), false, file + " must not overwrite CharacterRefresh");
    assert.equal(/hookFunction\(\s*["']CharacterAppearanceGetCurrentValue["']/.test(source), false,
      file + " must not use the outdated Echo height hook");
  }
  assert.ok(bcSource.includes('"CharacterAppearanceSetHeightModifiers"'),
    "BC helper hooks the current CharacterAppearanceSetHeightModifiers function");
  assert.match(bcSource, /HOOK_PRIORITY\s*=\s*1000\b/, "height hook priority is 1000");
  assert.equal(/\bsetInterval\s*\(|\brequestAnimationFrame\s*\(|\bMutationObserver\b/.test(controlSource), false,
    "UI must not use polling, animation loops or observers");
  assert.equal(/\.HeightModifier\s*=/.test(controlSource), false);
  assert.equal(/\binnerHTML\b/.test(controlSource), false, "UI must not use innerHTML");
  assert.equal(/\b(?:eval|new Function)\s*\(/.test(controlSource), false, "UI must not evaluate strings");

  // Runtime work is bounded by actual state changes.
  const env = createBCEnv();
  const bc = env.bcFactory.create();
  for (let i = 0; i < 5; i += 1) bc.apply({ adjustmentCm: -40, lockEnabled: true });
  assert.equal(env.game.refreshCalls().length, 1, "five identical applies cause one refresh");
  assert.equal(env.game.hookCount(), 1, "no duplicate hooks accumulate");
  for (let i = 0; i < 20; i += 1) env.window.CharacterRefresh(env.game.player, false, false);
  assert.equal(env.game.hookCount(), 1, "repeated natural BC refreshes do not reinstall hooks");
  assert.equal(env.game.refreshCalls().length, 21, "only the initial apply and natural refreshes ran");
  assert.equal(env.game.player.HeightRatio, 0.75, "lock remains enforced on every refresh");
  bc.clear();
  assert.equal(env.game.hookCount(), 0, "no hook remains while idle");
  env.game.resetCounts();
  for (let i = 0; i < 10; i += 1) env.window.CharacterRefresh(env.game.player, false, false);
  assert.equal(env.game.hookCount(), 0, "no hook is installed after unlock");
  assert.equal(env.game.player.HeightRatio, 0.95, "native appearance stays restored");
});
