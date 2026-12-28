"use strict";

// Focused performance and idle-cost checks for Puppet Size:
// - runtime files stay event-driven with no polling, timers, rAF, observers or
//   network calls; the only workspace timer is the single debounced send;
// - the CharacterAppearanceSetHeightModifiers hook stays allocation-free and
//   cheap for both Player and unrelated characters;
// - repeated identical intents do not force extra refreshes or duplicate hooks;
// - lock/unlock cycles leave zero hooks and zero idle work after cleanup;
// - snapshot computation stays O(1) and does not trigger appearance work.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

const FILES = Object.freeze({
  shared: "Features/Puppet-Size-Shared.js",
  bc: "Features/Puppet-Size-BC.js",
  executor: "Features/Executors/Puppet-Size.js",
  control: "Features/Controls/Puppet-Size.js"
});

function createEnv() {
  const hooks = new Map();
  let hookSeq = 0;
  let installs = 0;
  let refreshCalls = 0;
  let heightCalls = 0;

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
        Asset: { Name: assetName, Group: { Name: "Height" }, ZoomModifier: zoom }
      }] : [],
      HeightRatio: zoom,
      HeightModifier: 0,
      HeightRatioProportion: 1,
      VisualSettings: {}
    };
  }

  const player = makeCharacter(2, "H0950", 0.95);
  const other = makeCharacter(999, "H0980", 0.98);
  const window = {
    console: silentConsole,
    Player: player,
    Character: [player, other],
    PuppetClientModSDK: { api: modApi },
    InventoryGet(character, group) {
      if (group !== "Height" || !character || !Array.isArray(character.Appearance)) return null;
      return character.Appearance.find(item => item && item.Asset &&
        item.Asset.Group && item.Asset.Group.Name === "Height") || null;
    }
  };
  window.window = window;
  window.CharacterAppearanceSetHeightModifiers = function CharacterAppearanceSetHeightModifiers(character) {
    return runHook("CharacterAppearanceSetHeightModifiers", [character], args => {
      heightCalls += 1;
      const target = args[0];
      if (!target) return undefined;
      const item = (target.Appearance || []).find(entry => entry && entry.Asset &&
        entry.Asset.Group && entry.Asset.Group.Name === "Height");
      target.HeightRatio = item ? Math.max(0, Math.min(1, item.Asset.ZoomModifier)) : 1;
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
  return {
    window,
    shared: window.PuppetClientPuppetSizeShared,
    bc,
    player,
    other,
    hookCount: () => [...hooks.values()].reduce((sum, list) => sum + list.length, 0),
    hookInstalls: () => installs,
    hookCalls: () => heightCalls,
    refreshCount: () => refreshCalls,
    resetCounts() {
      installs = 0;
      refreshCalls = 0;
      heightCalls = 0;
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
});

test("height hook stays cheap for Player and unrelated characters without extra refreshes", t => {
  const env = createEnv();
  try {
    env.bc.apply({ adjustmentCm: -40, lockEnabled: true });
    assert.equal(env.player.HeightRatio, 0.75);
    assert.equal(env.hookCount(), 1);
    assert.equal(env.refreshCount(), 1);
    env.resetCounts();

    const playerRuns = 50000;
    let start = process.hrtime.bigint();
    for (let i = 0; i < playerRuns; i += 1) env.window.CharacterAppearanceSetHeightModifiers(env.player);
    const playerMs = msSince(start);
    const playerNs = (playerMs * 1e6 / playerRuns).toFixed(0);

    const otherRuns = 50000;
    const otherBefore = env.other.HeightRatio;
    start = process.hrtime.bigint();
    for (let i = 0; i < otherRuns; i += 1) env.window.CharacterAppearanceSetHeightModifiers(env.other);
    const otherMs = msSince(start);
    const otherNs = (otherMs * 1e6 / otherRuns).toFixed(0);

    t.diagnostic("height hook: Player " + playerNs + " ns/call, other " + otherNs + " ns/call");
    assert.equal(env.player.HeightRatio, 0.75, "Player remains at the locked target");
    assert.equal(env.other.HeightRatio, otherBefore, "other characters are untouched");
    assert.equal(env.hookCount(), 1, "iterations never install additional hooks");
    assert.equal(env.refreshCount(), 0, "hook calls never trigger feature refreshes");
    assert.ok(playerMs < 1500, "50k Player hook calls stay fast (took " + playerMs.toFixed(1) + " ms)");
    assert.ok(otherMs < 750, "50k non-Player hook calls stay fast (took " + otherMs.toFixed(1) + " ms)");
  } finally {
    env.bc.clear();
  }
});

test("repeated intents are idempotent and only real changes refresh or install hooks", t => {
  const env = createEnv();
  try {
    env.bc.apply({ adjustmentCm: -40, lockEnabled: true });
    assert.equal(env.refreshCount(), 1);
    assert.equal(env.hookInstalls(), 1);
    assert.equal(env.hookCount(), 1);
    env.resetCounts();

    const repeats = 2000;
    let start = process.hrtime.bigint();
    for (let i = 0; i < repeats; i += 1) env.bc.apply({ adjustmentCm: -40, lockEnabled: true });
    const repeatMs = msSince(start);
    t.diagnostic("idempotent apply: " + (repeatMs * 1e6 / repeats).toFixed(0) + " ns/call over " + repeats + " repeats");
    assert.equal(env.refreshCount(), 0, "identical intents cause zero CharacterRefresh calls");
    assert.equal(env.hookInstalls(), 0, "identical intents never reinstall the hook");
    assert.equal(env.hookCount(), 1, "exactly one hook remains");
    assert.ok(repeatMs < 1000, "2000 idempotent applies stay fast (took " + repeatMs.toFixed(1) + " ms)");

    const adjustments = [-50, -30, -20, -10, 10, 20, 30, 40];
    for (const adjustment of adjustments) {
      env.bc.apply({ adjustmentCm: adjustment, lockEnabled: true });
    }
    const changes = adjustments.length;
    assert.equal(env.refreshCount(), changes, "one refresh per real target change");
    assert.equal(env.hookInstalls(), 0, "hook is reused across adjustments");
    assert.equal(env.hookCount(), 1);

    const refreshBeforeUnlock = env.refreshCount();
    env.bc.apply({ adjustmentCm: 10, lockEnabled: false });
    assert.equal(env.hookCount(), 0, "unlock removes the hook");
    assert.equal(env.refreshCount(), refreshBeforeUnlock + 1, "unlock refreshes once");
    for (let i = 0; i < 50; i += 1) env.bc.apply({ adjustmentCm: 10, lockEnabled: false });
    assert.equal(env.refreshCount(), refreshBeforeUnlock + 1, "inactive unlock repeats do nothing");
    assert.equal(env.hookCount(), 0);

    env.resetCounts();
    env.bc.apply({ adjustmentCm: 0, lockEnabled: true });
    assert.equal(env.refreshCount(), 0, "locking 0 cm installs no hook and refreshes nothing");
    assert.equal(env.hookCount(), 0);

    for (let i = 0; i < 25; i += 1) {
      env.bc.apply({ adjustmentCm: -20, lockEnabled: true });
      assert.equal(env.hookCount(), 1, "toggle round " + i + " keeps one hook");
      env.bc.apply({ adjustmentCm: -20, lockEnabled: false });
      assert.equal(env.hookCount(), 0, "toggle round " + i + " leaves no hook");
    }
    assert.equal(env.refreshCount(), 50, "each toggle transition refreshes once");
    assert.equal(env.hookInstalls(), 25, "each lock activation installs one fresh hook");
    assert.equal(env.player.HeightRatio, 0.95, "native height restored after toggling");
  } finally {
    env.bc.destroy();
  }
});

test("snapshot computation stays cheap and never mutates or refreshes game state", t => {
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
    assert.equal(snapshot.baseRatio, 0.95);
    assert.equal(snapshot.appliedRatio, 0.75);
    assert.equal(snapshot.nativeHeightAsset, "H0950");
    assert.equal(snapshot.nativeHeightRatio, 0.95);
    assert.equal(env.refreshCount(), 0, "snapshot reads never refresh the character");
    assert.equal(env.hookCount(), 1, "snapshot reads never install or remove hooks");
    assert.equal(env.player.Appearance[0].Asset.Name, "H0950", "native Height item untouched");
    assert.equal(env.player.Appearance[0].Asset.ZoomModifier, 0.95);
    assert.ok(elapsed < 1500, "20k snapshot calls stay fast (took " + elapsed.toFixed(1) + " ms)");
  } finally {
    env.bc.destroy();
  }
});

test("shared size computation stays cheap for optimistic UI updates", t => {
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
  assert.equal(result.targetRatio, 0.75);
  assert.equal(result.effectiveHeightCm, 125);
  assert.equal(env.hookCount(), 0, "pure computation installs no hooks");
  assert.equal(env.refreshCount(), 0, "pure computation causes no refreshes");
  assert.ok(elapsed < 2000, "20k computeSize calls stay fast (took " + elapsed.toFixed(1) + " ms)");
});
