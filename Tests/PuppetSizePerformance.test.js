"use strict";

// Focused Puppet Size performance and lifecycle checks: no polling/observers,
// no global DOM listeners, no duplicate hooks, no background work on reads or
// renders, and a clean teardown.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  read, FILES, GROUP, assetNameForCm, createBCEnv, createExecutorEnv
} = require("./PuppetSizeHarness.js");

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/[^\n]*/g, "$1");
}

test("sources stay event-driven: no polling, observers, rAF or global listeners", () => {
  const sources = {};
  for (const key of ["shared", "wardrobe", "bc", "executor", "control"]) {
    const source = read(FILES[key]);
    assert.ok(source, "source exists: " + FILES[key]);
    sources[key] = stripComments(source);
  }

  const forbidden = [
    /\bsetInterval\s*\(/,
    /\brequestAnimationFrame\s*\(/,
    /\bcancelAnimationFrame\s*\(/,
    /\bMutationObserver\b/,
    /\bResizeObserver\b/,
    /\bPerformanceObserver\b/,
    /\bWebSocket\b/,
    /\bfetch\s*\(/,
    /\bXMLHttpRequest\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\s*\(/,
    /\brequire\s*\(/
  ];
  for (const [name, source] of Object.entries(sources)) {
    for (const pattern of forbidden) {
      assert.equal(pattern.test(source), false, name + " must not use " + pattern);
    }
    assert.equal(/window\.addEventListener\s*\(/.test(source), false, name + " adds no window listener");
    assert.equal(/document\.addEventListener\s*\(/.test(source), false, name + " adds no document listener");
  }

  // Only the control panel may debounce slider input, and only with setTimeout.
  for (const name of ["shared", "wardrobe", "bc", "executor"]) {
    assert.equal(/\bsetTimeout\s*\(/.test(sources[name]), false, name + " uses no timers");
    assert.equal(/\bsetImmediate\s*\(/.test(sources[name]), false, name + " uses no setImmediate");
  }
  const controlTimers = sources.control.match(/\bsetTimeout\s*\(/g) || [];
  assert.ok(controlTimers.length <= 2, "control debounce uses at most one/two setTimeout call sites");
});

test("runtime: hook sets stay small, reads/renders do no work, repeated commands are no-ops, teardown is clean", () => {
  const env = createExecutorEnv();
  const cleanup = env.register();
  const { game, commands } = env;
  const set = commands.get("puppetSize.set").handler;
  const get = commands.get("puppetSize.get").handler;

  // 5 wardrobe lifecycle hooks + 3 adapter hooks (Echo-compatible lookup,
  // R135 height stage, canvas observer), each installed exactly once.
  assert.equal(game.hookCount("AssetLoadAll"), 1);
  assert.equal(game.hookCount("AssetBuildDescription"), 1);
  assert.equal(game.hookCount("DrawAssetPreview"), 1);
  assert.equal(game.hookCount("AppearanceLoad"), 1);
  assert.equal(game.hookCount("DialogInventoryBuild"), 1);
  assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
  assert.equal(game.hookCount("CharacterAppearanceGetCurrentValue"), 1);
  assert.equal(game.hookCount("CharacterLoadCanvas"), 1);
  assert.equal(game.hookCount(), 8);

  set({ adjustmentCm: 30, lockEnabled: false });
  game.resetCounts();
  for (let i = 0; i < 100; i += 1) {
    const snap = get({});
    assert.equal(snap.adjustmentCm, 30);
    assert.equal(snap.equipped, true);
    game.render(game.player);
    game.render(game.other);
  }
  assert.equal(game.writeCalls().length + game.refreshCalls().length +
    game.syncCalls() + game.itemUpdateCalls().length, 0, "reads and renders do no writes or network");

  // Re-selecting the same state never triggers extra refreshes or messages.
  for (let i = 0; i < 25; i += 1) set({ adjustmentCm: 30, lockEnabled: i % 2 === 0 });
  assert.equal(game.writeCalls().length + game.refreshCalls().length +
    game.syncCalls() + game.itemUpdateCalls().length, 0);
  assert.equal(game.player.Appearance.filter(item => item.Asset.Group.Name === GROUP).length, 1);

  cleanup();
  assert.equal(game.hookCount(), 0, "every hook is removed on cleanup");
  assert.equal(commands.size, 0);
  assert.equal(game.findItem(game.player, GROUP).Asset.Name, assetNameForCm(30),
    "teardown never strips the worn item");

  // Adapter installHooks is idempotent and destroy removes wardrobe + adapter hooks.
  const raw = createBCEnv();
  const controller = raw.create({
    getPolicy: () => ({ adjustmentCm: 0, lockEnabled: false }),
    onExternalChange: () => {}
  });
  assert.ok(controller);
  assert.equal(raw.game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
  assert.equal(raw.game.hookCount("CharacterAppearanceGetCurrentValue"), 1);
  assert.equal(raw.game.hookCount("CharacterLoadCanvas"), 1);
  assert.equal(raw.game.hookCount(), 8);
  controller.installHooks();
  controller.installHooks();
  assert.equal(raw.game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
  assert.equal(raw.game.hookCount("CharacterAppearanceGetCurrentValue"), 1);
  assert.equal(raw.game.hookCount("CharacterLoadCanvas"), 1);
  assert.equal(raw.game.hookCount("DrawAssetPreview"), 1);
  assert.equal(raw.game.hookCount("AppearanceLoad"), 1);
  assert.equal(raw.game.hookCount("DialogInventoryBuild"), 1);
  assert.equal(raw.game.hookCount(), 8);
  controller.destroy();
  controller.destroy();
  assert.equal(raw.game.hookCount(), 0);
});
