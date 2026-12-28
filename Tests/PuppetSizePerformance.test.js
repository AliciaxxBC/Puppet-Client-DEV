"use strict";

// Focused performance and idle-cost checks for the Task 53 Echo-integrated
// Puppet Size:
// - runtime files stay event-driven with no polling, timers, rAF, observers or
//   network calls; the workspace has only its single bounded debounce helper;
// - the one CharacterAppearanceSetHeightModifiers hook stays cheap for the
//   local Player, unrelated characters and remote Echo step wearers;
// - identical intents perform zero appearance writes, refreshes or syncs;
// - real appearance changes refresh/sync once and never duplicate the hook;
// - unlock/relock cycles keep one receiver hook and restore native appearance;
// - snapshot reads and shared computeSize are cheap and never mutate game state.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };
const ECHO_GROUP = "额外身高_Luzi";
const ECHO_STEP_NAMES = [
  "身高减40cm", "身高减30cm", "身高减20cm", "身高减10cm",
  "身高加10cm", "身高加20cm", "身高加30cm", "身高加40cm"
];
const ECHO_ALL_NAMES = ECHO_STEP_NAMES.concat(["缩小地上", "缩小浮空"]);

const FILES = Object.freeze({
  shared: "Features/Puppet-Size-Shared.js",
  bc: "Features/Puppet-Size-BC.js",
  executor: "Features/Executors/Puppet-Size.js",
  control: "Features/Controls/Puppet-Size.js"
});

function createEnv(options = {}) {
  const hooks = new Map();
  let hookSeq = 0;
  let installs = 0;
  let refreshCalls = 0;
  let syncCalls = 0;
  let itemUpdateCalls = 0;
  let writeCalls = 0;
  let removeCalls = 0;
  let canvasCalls = 0;
  let echoEnabled = options.echoEnabled !== false;
  let currentAsset = options.assetName === undefined ? "H0950" : options.assetName;
  let currentZoom = options.zoom === undefined ? 0.95 : options.zoom;

  const heightCatalog = {};
  for (let value = 900; value <= 1000; value += 10) {
    const name = "H" + String(value).padStart(4, "0");
    heightCatalog[name] = { Name: name, Group: { Name: "Height" }, ZoomModifier: value / 1000, DefaultColor: [] };
  }
  const echoCatalog = {};
  for (const name of ECHO_ALL_NAMES) {
    echoCatalog[name] = { Name: name, Group: { Name: ECHO_GROUP }, ZoomModifier: 1, DefaultColor: [] };
  }

  const modApi = {
    hookFunction(name, priority, callback) {
      const entry = { id: ++hookSeq, priority, callback };
      const list = hooks.get(name) || [];
      list.push(entry);
      hooks.set(name, list);
      installs += 1;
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
      next = nextArgs => callback(nextArgs, previous);
    }
    return next(args);
  }

  function makeCharacter(memberNumber, assetName, zoom) {
    return {
      MemberNumber: memberNumber,
      Appearance: assetName ? [{
        Asset: { Name: assetName, Group: { Name: "Height" }, ZoomModifier: zoom },
        Group: "Height", Color: [], Property: {}, Difficulty: 0
      }] : [],
      HeightRatio: zoom,
      HeightModifier: 0,
      HeightRatioProportion: 1,
      VisualSettings: {},
      IsPlayer() { return this === game.player; }
    };
  }

  function assetFor(family, group, name) {
    if (group === "Height") return heightCatalog[name] || null;
    if (group === ECHO_GROUP) return echoEnabled ? (echoCatalog[name] || null) : null;
    return null;
  }

  function findItem(character, group) {
    if (!character || !Array.isArray(character.Appearance)) return null;
    return character.Appearance.find(item => item && item.Asset &&
      item.Asset.Group && item.Asset.Group.Name === group) || null;
  }

  function removeItem(character, group) {
    character.Appearance = character.Appearance.filter(item =>
      !(item && item.Asset && item.Asset.Group && item.Asset.Group.Name === group));
  }

  function baseHeight(character) {
    canvasCalls += 1;
    const item = findItem(character, "Height");
    const zoom = item && item.Asset ? Number(item.Asset.ZoomModifier) : 1;
    character.HeightRatio = Math.max(0, Math.min(1, Number.isFinite(zoom) ? zoom : 1));
  }

  const player = makeCharacter(2, currentAsset, currentZoom);
  const other = makeCharacter(999, "H0980", 0.98);
  const window = {
    console: silentConsole,
    Player: player,
    Character: [player, other],
    PuppetClientModSDK: { api: modApi },
    InventoryGet: (character, group) => findItem(character, group),
    AssetGet: (family, group, name) => assetFor(family, group, name),
    AssetGroupGet(family, group) {
      if (group === "Height") return { Name: "Height" };
      if (group === ECHO_GROUP) return echoEnabled ? { Name: ECHO_GROUP } : null;
      return null;
    },
    InventoryWear(character, assetName, group, color, difficulty, member, craft, refresh) {
      writeCalls += 1;
      const asset = assetFor("Female3DCG", group, assetName);
      if (!asset) return null;
      removeItem(character, group);
      const item = {
        Asset: asset, Group: group, Color: Array.isArray(color) ? color.slice() : [],
        Property: {}, Difficulty: Number(difficulty) || 0
      };
      character.Appearance.push(item);
      return item;
    },
    InventoryRemove(character, group, refresh) {
      removeCalls += 1;
      removeItem(character, group);
      return true;
    },
    ServerPlayerAppearanceSync() { syncCalls += 1; },
    ChatRoomCharacterItemUpdate(character, group) { itemUpdateCalls += 1; }
  };
  window.window = window;
  window.CharacterAppearanceSetHeightModifiers = function CharacterAppearanceSetHeightModifiers(character) {
    return runHook("CharacterAppearanceSetHeightModifiers", [character], args => {
      baseHeight(args[0]);
      return undefined;
    });
  };
  window.CharacterRefresh = function CharacterRefresh(character, push, refreshDialog) {
    refreshCalls += 1;
    window.CharacterAppearanceSetHeightModifiers(character);
    return { push, refreshDialog };
  };

  const context = vm.createContext({
    window, console: silentConsole,
    Date, Math, JSON, Object, Array, Number, String, Boolean, RegExp, Map, Set, Promise
  });
  vm.runInContext(read(FILES.shared), context, { filename: FILES.shared });
  vm.runInContext(read(FILES.bc), context, { filename: FILES.bc });

  const bc = window.PuppetClientPuppetSizeBC.create({ modApi });
  const game = { player };
  return {
    window,
    shared: window.PuppetClientPuppetSizeShared,
    bc,
    player,
    other,
    addEchoItem(character, name, color) {
      const asset = assetFor("Female3DCG", ECHO_GROUP, name);
      if (!asset) return null;
      removeItem(character, ECHO_GROUP);
      const item = {
        Asset: asset, Group: ECHO_GROUP, Color: Array.isArray(color) ? color.slice() : [],
        Property: {}, Difficulty: 0
      };
      character.Appearance.push(item);
      return item;
    },
    setEchoEnabled(value) { echoEnabled = value === true; },
    hookCount: () => [...hooks.values()].reduce((sum, list) => sum + list.length, 0),
    hookInstalls: () => installs,
    refreshCount: () => refreshCalls,
    syncCount: () => syncCalls,
    itemUpdateCount: () => itemUpdateCalls,
    writeCount: () => writeCalls,
    removeCount: () => removeCalls,
    canvasCount: () => canvasCalls,
    resetCounts() {
      installs = 0;
      refreshCalls = 0;
      syncCalls = 0;
      itemUpdateCalls = 0;
      writeCalls = 0;
      removeCalls = 0;
      canvasCalls = 0;
    }
  };
}

function msSince(start) {
  return Number(process.hrtime.bigint() - start) / 1e6;
}

test("runtime stays event-driven and leaves no permanent timers, loops or observers", () => {
  const runtime = [
    [FILES.shared, read(FILES.shared)],
    [FILES.bc, read(FILES.bc)],
    [FILES.executor, read(FILES.executor)]
  ];
  for (const [file, source] of runtime) {
    assert.equal(/\bsetInterval\s*\(/.test(source), false, file + " has no interval polling");
    assert.equal(/\bsetTimeout\s*\(/.test(source), false, file + " schedules no timers");
    assert.equal(/\brequestAnimationFrame\s*\(/.test(source), false, file + " has no animation frame loop");
    assert.equal(/\bMutationObserver\b/.test(source), false, file + " has no mutation observer");
    assert.equal(/\baddEventListener\s*\(/.test(source), false, file + " attaches no DOM listeners");
    assert.equal(/\bServerSend\s*\(|\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b/.test(source), false,
      file + " opens no network requests");
  }
  const control = read(FILES.control);
  assert.equal(/\bsetInterval\s*\(/.test(control), false, "workspace has no interval polling");
  assert.equal(/\brequestAnimationFrame\s*\(/.test(control), false, "workspace has no animation frame loop");
  assert.equal(/\bMutationObserver\b/.test(control), false, "workspace has no mutation observer");
  assert.equal((control.match(/\bsetTimeout\s*\(/g) || []).length, 2,
    "workspace has one debounce timer helper (ROOT + fallback setTimeout) and no repeated scheduling");
  assert.ok(control.includes("clearTimeout"), "workspace clears its debounce timer");
  assert.ok(control.includes("destroyed"), "workspace guards lifecycle cleanup");
  assert.equal(/\bServerSend\s*\(/.test(control), false, "workspace sends no raw packets");
});

test("height hook stays cheap for Player, unrelated characters and remote Echo wearers without extra refreshes", t => {
  const env = createEnv();
  try {
    env.bc.apply({ adjustmentCm: -40, lockEnabled: true });
    assert.equal(env.player.HeightRatio, 0.87, "0.95 native + Echo -40 cm delta (0.08) = 0.87");
    assert.equal(env.other.HeightRatio, 0.98);
    assert.equal(env.hookCount(), 1);
    assert.equal(env.hookInstalls(), 1);
    assert.equal(env.refreshCount(), 1);
    assert.equal(env.syncCount(), 1);
    assert.equal(env.itemUpdateCount(), 1);
    assert.equal(env.writeCount(), 1);
    env.resetCounts();

    const playerRuns = 50000;
    let start = process.hrtime.bigint();
    for (let i = 0; i < playerRuns; i += 1) env.window.CharacterAppearanceSetHeightModifiers(env.player);
    const playerMs = msSince(start);
    const playerNs = (playerMs * 1e6 / playerRuns).toFixed(0);

    // Unrelated remote character with no Echo step item.
    const otherRuns = 50000;
    const otherBefore = env.other.HeightRatio;
    start = process.hrtime.bigint();
    for (let i = 0; i < otherRuns; i += 1) env.window.CharacterAppearanceSetHeightModifiers(env.other);
    const otherMs = msSince(start);
    const otherNs = (otherMs * 1e6 / otherRuns).toFixed(0);
    assert.equal(env.other.HeightRatio, otherBefore, "unrelated characters are untouched");

    // Remote Echo step wearer: the hook adds the delta with no I/O or writes.
    env.addEchoItem(env.other, "身高加20cm");
    env.window.CharacterAppearanceSetHeightModifiers(env.other);
    assert.equal(env.other.HeightRatio, 1.02, "0.98 native + Echo +20 cm delta (0.04) = 1.02");
    env.other.HeightRatio = 0.98;
    const remoteRuns = 50000;
    start = process.hrtime.bigint();
    for (let i = 0; i < remoteRuns; i += 1) env.window.CharacterAppearanceSetHeightModifiers(env.other);
    const remoteMs = msSince(start);
    const remoteNs = (remoteMs * 1e6 / remoteRuns).toFixed(0);

    t.diagnostic("height hook: Player " + playerNs + " ns/call, unrelated other " + otherNs +
      " ns/call, remote Echo wearer " + remoteNs + " ns/call");
    assert.equal(env.player.HeightRatio, 0.87, "Player remains at the locked Echo target");
    assert.equal(env.other.HeightRatio, 1.02, "remote Echo wearer remains at the additive target");
    assert.equal(env.hookCount(), 1, "iterations never install additional hooks");
    assert.equal(env.hookInstalls(), 0, "iterations never reinstall the hook");
    assert.equal(env.refreshCount(), 0, "hook calls never trigger feature refreshes");
    assert.equal(env.syncCount(), 0, "hook calls never send appearance syncs");
    assert.equal(env.itemUpdateCount(), 0, "hook calls never send room item updates");
    assert.equal(env.writeCount(), 0, "hook calls never write appearance");
    assert.ok(playerMs < 2000, "50k Player hook calls stay fast (took " + playerMs.toFixed(1) + " ms)");
    assert.ok(otherMs < 1500, "50k unrelated hook calls stay fast (took " + otherMs.toFixed(1) + " ms)");
    assert.ok(remoteMs < 2000, "50k remote Echo hook calls stay fast (took " + remoteMs.toFixed(1) + " ms)");

    // Destroy restores the owned appearance once, removes the hook and leaves
    // zero idle work for subsequent natural BC refreshes.
    env.resetCounts();
    env.bc.destroy();
    assert.equal(env.hookCount(), 0, "destroy removes the one owned hook");
    assert.equal(env.hookInstalls(), 0, "destroy installs nothing");
    assert.equal(env.player.HeightRatio, 0.95, "destroy restores native height");
    assert.equal(env.player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false);
    assert.equal(env.refreshCount(), 1, "destroy locally refreshes the restored appearance once");
    assert.equal(env.syncCount(), 1, "destroy syncs the removal once");
    assert.equal(env.writeCount(), 0, "destroy removes the owned item instead of writing");
    env.resetCounts();
    for (let i = 0; i < 1000; i += 1) env.window.CharacterAppearanceSetHeightModifiers(env.player);
    assert.equal(env.player.HeightRatio, 0.95, "native height is rendered after cleanup");
    assert.equal(env.refreshCount(), 0);
    assert.equal(env.syncCount(), 0);
    assert.equal(env.writeCount(), 0);
  } finally {
    env.bc.destroy();
  }
});

test("repeated intents are idempotent and only real appearance changes refresh, sync or write", t => {
  const env = createEnv();
  try {
    env.bc.apply({ adjustmentCm: -40, lockEnabled: true });
    assert.equal(env.refreshCount(), 1);
    assert.equal(env.syncCount(), 1);
    assert.equal(env.itemUpdateCount(), 1);
    assert.equal(env.writeCount(), 1);
    assert.equal(env.hookInstalls(), 1);
    assert.equal(env.hookCount(), 1);
    assert.equal(env.player.HeightRatio, 0.87);
    env.resetCounts();

    const repeats = 2000;
    let start = process.hrtime.bigint();
    for (let i = 0; i < repeats; i += 1) env.bc.apply({ adjustmentCm: -40, lockEnabled: true });
    const repeatMs = msSince(start);
    t.diagnostic("idempotent apply: " + (repeatMs * 1e6 / repeats).toFixed(0) + " ns/call over " + repeats + " repeats");
    assert.equal(env.refreshCount(), 0, "identical intents cause zero CharacterRefresh calls");
    assert.equal(env.syncCount(), 0, "identical intents cause zero appearance syncs");
    assert.equal(env.itemUpdateCount(), 0, "identical intents cause zero room updates");
    assert.equal(env.writeCount(), 0, "identical intents cause zero appearance writes");
    assert.equal(env.hookInstalls(), 0, "identical intents never reinstall the hook");
    assert.equal(env.hookCount(), 1, "exactly one hook remains");
    assert.ok(repeatMs < 1500, "2000 idempotent applies stay fast (took " + repeatMs.toFixed(1) + " ms)");

    const adjustments = [-30, -20, -10, 10, 20, 30, 40];
    for (const adjustment of adjustments) {
      env.bc.apply({ adjustmentCm: adjustment, lockEnabled: true });
    }
    const changes = adjustments.length;
    assert.equal(env.refreshCount(), changes, "one refresh per real target change");
    assert.equal(env.syncCount(), changes, "one sync per real target change");
    assert.equal(env.itemUpdateCount(), changes, "one room item update per real target change");
    assert.equal(env.writeCount(), changes, "one inventory write per real target change");
    assert.equal(env.removeCount(), 0, "InventoryWear replaces the existing Echo group item in place");
    assert.equal(env.hookInstalls(), 0, "hook is reused across adjustments");
    assert.equal(env.hookCount(), 1);
    assert.equal(env.player.Appearance.filter(item => item.Asset.Group.Name === ECHO_GROUP).length, 1,
      "never duplicate hidden Echo items");
    assert.equal(env.player.HeightRatio, 1.03, "+40 cm renders above ratio 1.0");

    // Clamped below -40 cm reuses the same step item: one new write/sync only.
    env.resetCounts();
    const clamped = env.bc.apply({ adjustmentCm: -150, lockEnabled: true });
    assert.equal(clamped.applied, true);
    assert.equal(env.player.HeightRatio, 0.87);
    assert.equal(env.player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name, "身高减40cm");
    assert.equal(env.refreshCount(), 1);
    assert.equal(env.syncCount(), 1);
    assert.equal(env.itemUpdateCount(), 1);
    env.resetCounts();
    for (let i = 0; i < 100; i += 1) env.bc.apply({ adjustmentCm: -150, lockEnabled: true });
    assert.equal(env.refreshCount(), 0, "repeat clamped intent is a no-op");

    // Unlock restores the appearance once and retains the receiver hook.
    const refreshBeforeUnlock = env.refreshCount();
    env.bc.apply({ adjustmentCm: 10, lockEnabled: false });
    assert.equal(env.player.HeightRatio, 0.95, "unlock restores native height");
    assert.equal(env.player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false);
    assert.equal(env.hookCount(), 1, "receiver hook remains while Echo is present");
    assert.equal(env.refreshCount(), refreshBeforeUnlock + 1, "unlock refreshes once");
    assert.equal(env.syncCount(), 1, "unlock removal syncs once");
    assert.equal(env.removeCount(), 1, "unlock removes the Puppet Size item once");
    env.resetCounts();
    for (let i = 0; i < 50; i += 1) env.bc.apply({ adjustmentCm: 10, lockEnabled: false });
    assert.equal(env.refreshCount(), 0, "inactive unlock repeats do nothing");
    assert.equal(env.syncCount(), 0);
    assert.equal(env.writeCount(), 0);
    assert.equal(env.hookCount(), 1);
    assert.equal(env.hookInstalls(), 0);

    // Locked at zero is valid, needs no appearance item and does not refresh.
    env.resetCounts();
    env.bc.apply({ adjustmentCm: 0, lockEnabled: true });
    assert.equal(env.refreshCount(), 0, "locking 0 cm around native appearance refreshes nothing");
    assert.equal(env.syncCount(), 0);
    assert.equal(env.writeCount(), 0);
    assert.equal(env.hookCount(), 1);
    assert.equal(env.player.HeightRatio, 0.95);

    // 25 lock/unlock cycles: one refresh/write/replace + sync each transition,
    // but the render hook is installed only once for the whole lifecycle.
    env.resetCounts();
    for (let i = 0; i < 25; i += 1) {
      env.bc.apply({ adjustmentCm: -20, lockEnabled: true });
      assert.equal(env.hookCount(), 1, "toggle round " + i + " keeps one hook");
      assert.equal(env.player.HeightRatio, 0.91);
      env.bc.apply({ adjustmentCm: -20, lockEnabled: false });
      assert.equal(env.hookCount(), 1, "toggle round " + i + " keeps the receiver hook");
      assert.equal(env.player.HeightRatio, 0.95);
    }
    assert.equal(env.refreshCount(), 50, "each toggle transition refreshes once");
    assert.equal(env.syncCount(), 50, "each toggle transition syncs once");
    assert.equal(env.itemUpdateCount(), 50, "each transition sends one room item update");
    assert.equal(env.writeCount(), 25, "each lock activation writes one Echo item");
    assert.equal(env.removeCount(), 25, "each unlock removes that Echo item");
    assert.equal(env.hookInstalls(), 0, "toggling never duplicates the render hook");
    assert.equal(env.player.HeightRatio, 0.95, "native height restored after toggling");
    assert.equal(env.player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false);
  } finally {
    env.bc.destroy();
  }
});

test("Echo missing removes the hook and leaves zero idle work", () => {
  const disabled = createEnv({ echoEnabled: false });
  try {
    const result = disabled.bc.apply({ adjustmentCm: -40, lockEnabled: true });
    assert.equal(result.applied, false);
    assert.equal(result.echoAvailable, false);
    assert.equal(disabled.hookCount(), 0, "no hook is installed without Echo");
    assert.equal(disabled.hookInstalls(), 0);
    assert.equal(disabled.refreshCount(), 0);
    assert.equal(disabled.syncCount(), 0);
    assert.equal(disabled.writeCount(), 0);
    assert.equal(disabled.player.HeightRatio, 0.95, "no local-only height illusion");
    for (let i = 0; i < 200; i += 1) disabled.bc.apply({ adjustmentCm: -40, lockEnabled: true });
    assert.equal(disabled.hookCount(), 0);
    assert.equal(disabled.refreshCount(), 0);
    assert.equal(disabled.syncCount(), 0);
  } finally {
    disabled.bc.destroy();
  }
});

test("snapshot computation stays cheap and never mutates, writes, refreshes or syncs game state", t => {
  const env = createEnv();
  try {
    env.bc.apply({ adjustmentCm: -40, lockEnabled: true });
    env.resetCounts();
    const runs = 20000;
    const start = process.hrtime.bigint();
    let snapshot;
    for (let i = 0; i < runs; i += 1) snapshot = env.bc.snapshot();
    const elapsed = msSince(start);
    t.diagnostic("snapshot: " + (elapsed * 1e6 / runs).toFixed(0) + " ns/call over " + runs + " runs");
    assert.equal(snapshot.hookActive, true);
    assert.equal(snapshot.echoAvailable, true);
    assert.equal(snapshot.echoMode, "echo-items");
    assert.equal(snapshot.supported, true);
    assert.equal(snapshot.baseRatio, 0.95);
    assert.equal(snapshot.effectiveRatio, undefined, "BC adapter leave preview math to shared computeSize");
    assert.equal(snapshot.appliedRatio, 0.87);
    assert.equal(snapshot.echoClamped, false);
    assert.equal(snapshot.localItem, "身高减40cm");
    assert.equal(snapshot.appliedAdjustmentCm, -40);
    assert.equal(snapshot.applied, true);
    assert.equal(snapshot.synchronised, true);
    assert.equal(snapshot.nativeHeightAsset, "H0950");
    assert.equal(snapshot.nativeHeightRatio, 0.95);
    assert.equal(env.refreshCount(), 0, "snapshot reads never refresh the character");
    assert.equal(env.syncCount(), 0, "snapshot reads never sync");
    assert.equal(env.writeCount(), 0, "snapshot reads never write appearance");
    assert.equal(env.itemUpdateCount(), 0, "snapshot reads never message the room");
    assert.equal(env.hookCount(), 1, "snapshot reads never install or remove hooks");
    assert.equal(env.hookInstalls(), 0, "snapshot reads never reinstall hooks");
    const height = env.player.Appearance.find(item => item.Asset.Group.Name === "Height");
    assert.equal(height.Asset.Name, "H0950", "native Height item untouched");
    assert.equal(height.Asset.ZoomModifier, 0.95);
    assert.equal(env.player.Appearance.filter(item => item.Asset.Group.Name === ECHO_GROUP).length, 1,
      "exactly one owned Echo item");
    assert.ok(elapsed < 2000, "20k snapshot calls stay fast (took " + elapsed.toFixed(1) + " ms)");
  } finally {
    env.bc.destroy();
  }
});

test("shared size computation stays cheap and honest for optimistic UI updates", t => {
  const env = createEnv();
  const shared = env.shared;
  const runs = 20000;
  const native = { ratio: 0.95, cm: 165, forceFullHeight: false, baseRatio: 0.95 };
  const start = process.hrtime.bigint();
  let result;
  for (let i = 0; i < runs; i += 1) {
    result = shared.computeSize({ adjustmentCm: -40, lockEnabled: true }, native);
  }
  const elapsed = msSince(start);
  t.diagnostic("computeSize: " + (elapsed * 1e6 / runs).toFixed(0) + " ns/call over " + runs + " runs");
  assert.equal(result.targetRatio, 0.87, "Echo maps 10 cm to a 0.02 ratio delta");
  assert.equal(result.effectiveHeightCm, 149, "0.87 ratio -> 149 display cm on BC's label scale");
  assert.equal(result.effectiveAdjustmentCm, -40);
  assert.equal(result.clamped, false);
  assert.equal(env.hookCount(), 0, "pure computation installs no hooks");
  assert.equal(env.refreshCount(), 0, "pure computation causes no refreshes");
  assert.equal(env.writeCount(), 0, "pure computation writes no appearance");
  assert.equal(env.syncCount(), 0, "pure computation sends no sync");

  const clampedStart = process.hrtime.bigint();
  let clamped;
  for (let i = 0; i < 5000; i += 1) {
    clamped = shared.computeSize({ adjustmentCm: -150, lockEnabled: true }, native);
  }
  const clampedMs = msSince(clampedStart);
  assert.equal(clamped.representableAdjustmentCm, -40);
  assert.equal(clamped.echoClamped, true);
  assert.equal(clamped.clamped, true);
  assert.equal(clamped.targetRatio, 0.87);
  assert.equal(clamped.effectiveHeightCm, 149);
  assert.ok(clampedMs < 1000, "5k clamped computeSize calls stay fast (took " + clampedMs.toFixed(1) + " ms)");

  const grown = shared.computeSize({ adjustmentCm: 40, lockEnabled: true }, native);
  assert.equal(grown.targetRatio, 1.03, "+40 cm is not clamped at ratio 1.0");
  assert.equal(grown.effectiveHeightCm, 181);
  assert.equal(grown.clamped, false);
  assert.ok(elapsed < 2000, "20k computeSize calls stay fast (took " + elapsed.toFixed(1) + " ms)");
});
