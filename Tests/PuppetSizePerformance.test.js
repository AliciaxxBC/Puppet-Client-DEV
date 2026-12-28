"use strict";

// Focused lifecycle, hook hygiene and message-budget checks for Puppet Size.
// These are deterministic mock checks, not live browser benchmarks.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  read, FILES, createBCEnv, createExecutorEnv, ALL_CM, GROUP, assetNameForCm, round6
} = require("./PuppetSizeHarness.js");

test("runtime stays event-driven with no polling, animation loops, observers or raw network", () => {
  const combined = [FILES.shared, FILES.bc, FILES.executor, FILES.control]
    .map(read).join("\n");
  assert.equal(/\bsetInterval\s*\(/.test(combined), false);
  assert.equal(/\brequestAnimationFrame\s*\(/.test(combined), false);
  assert.equal(/\bMutationObserver\b|\bResizeObserver\b|\bIntersectionObserver\b/.test(combined), false);
  assert.equal(/\bWebSocket\b|\bXMLHttpRequest\b|\bfetch\s*\(/.test(combined), false);
  // Only the workspace debounce uses a bounded timeout.
  assert.equal(/\bsetTimeout\s*\(/.test([FILES.shared, FILES.bc, FILES.executor].map(read).join("\n")), false);
});

test("registration is idempotent, survives AssetLoadAll and keeps persistent wardrobe hooks", () => {
  const env = createBCEnv();
  const { game } = env;
  const bc = env.create();
  assert.equal(game.addGroupCalls(), 1);
  assert.equal(game.addAssetCalls().length, 24);
  const group = game.AssetGroupGet("Female3DCG", GROUP);
  assert.equal(group.AllowCustomize, true);
  assert.equal(group.HasPreviewImages, false);
  assert.equal(group.Asset.filter(asset => asset.Value === 0).length, 24);
  assert.equal(game.wardrobeGroups().some(item => item.Name === GROUP), true);
  assert.equal(game.wardrobeAssetsForPack().length, 24);

  const second = env.create();
  assert.equal(game.addGroupCalls(), 1, "second controller does not re-register");
  assert.equal(game.addAssetCalls().length, 24);
  second.destroy();

  game.AssetLoadAll();
  assert.equal(game.liveGroups.find(item => item.Name === GROUP).Asset.length, 24);
  assert.equal(game.wardrobeAssetsForPack().length, 24, "live wardrobe list is repopulated");
  assert.equal(game.AssetGet("Female3DCG", GROUP, assetNameForCm(-150)).Description, "-150 cm");
  assert.equal(game.hookCount("AssetLoadAll") >= 1, true);
  assert.equal(game.hookCount("AssetBuildDescription") >= 1, true);
  assert.equal(game.hookCount("DrawAssetPreview") >= 1, true);
  bc.destroy();
});

test("the height hook is cheap and side-effect free for unrelated and PC wearers", () => {
  const env = createBCEnv();
  const { game } = env;
  const bc = env.create();
  const other = game.other;
  game.resetCounts();
  game.render(other);
  assert.equal(other.HeightRatio, 0.98);
  assert.equal(game.writeCalls().length + game.refreshCalls().length +
    game.syncCalls() + game.itemUpdateCalls().length, 0);
  bc.apply({ adjustmentCm: 80, lockEnabled: false });
  game.resetCounts();
  for (let i = 0; i < 10; i += 1) game.render(other);
  assert.equal(other.HeightRatio, 0.98, "unrelated character is untouched and does not drift");
  assert.equal(game.writeCalls().length + game.refreshCalls().length + game.syncCalls(), 0);
  assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 1,
    "one render hook per runtime, not one per selection");
  bc.destroy();
  assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 0);
});

test("all 24 selections use one bounded write/refresh/sync and duplicates are suppressed", () => {
  const env = createBCEnv();
  const { game } = env;
  const bc = env.create();
  for (const cm of ALL_CM) {
    game.resetCounts();
    const result = bc.apply({ adjustmentCm: cm, lockEnabled: false });
    assert.equal(result.applied, true);
    assert.equal(game.writeCalls().length, 1, `${cm} cm writes one item`);
    assert.equal(game.refreshCalls().length, 1, `${cm} cm refreshes once`);
    assert.equal(game.syncCalls(), 1, `${cm} cm syncs once`);
    assert.equal(game.itemUpdateCalls().length, 1, `${cm} cm announces once`);
    assert.equal(game.findItem(game.player, GROUP).Asset.Name, assetNameForCm(cm));
    assert.equal(game.player.Appearance.filter(item =>
      item.Asset.Group.Name === GROUP).length, 1, "no duplicate items accumulate");
    game.resetCounts();
    const repeat = bc.apply({ adjustmentCm: cm, lockEnabled: false });
    assert.equal(repeat.refreshed, false);
    assert.equal(game.writeCalls().length + game.refreshCalls().length +
      game.syncCalls() + game.itemUpdateCalls().length, 0, "identical selection is a no-op");
  }
  const snap = bc.snapshot();
  assert.equal(snap.appliedRatio, round6(0.95 + 80 * 0.002));
  assert.deepEqual(game.wardrobeAssetsForPack().length, 24);
  bc.destroy();
});

test("executor cleanup removes commands, presence and controller hooks without deleting worn appearance", () => {
  const env = createExecutorEnv();
  const cleanup = env.register();
  assert.equal(env.commands.size, 3);
  env.commands.get("puppetSize.set").handler({ adjustmentCm: -40, lockEnabled: true });
  assert.ok(env.presence(), "presence provider is published");
  assert.equal(env.game.findItem(env.game.player, GROUP).Asset.Name, assetNameForCm(-40));
  const writes = env.game.writeCalls().length;
  const syncs = env.game.syncCalls();
  cleanup();
  assert.equal(env.commands.size, 0, "commands are unregistered");
  assert.equal(env.presence(), null, "presence provider is removed");
  assert.equal(env.game.hookCount("CharacterAppearanceSetHeightModifiers"), 0);
  assert.equal(env.game.hookCount("CharacterRefresh"), 0);
  assert.equal(env.game.findItem(env.game.player, GROUP).Asset.Name, assetNameForCm(-40),
    "teardown never strips the account's worn item");
  assert.equal(env.game.writeCalls().length, writes);
  assert.equal(env.game.syncCalls(), syncs);
});

test("snapshot reads do not mutate appearance or send network traffic", () => {
  const env = createBCEnv();
  const { game } = env;
  const bc = env.create();
  bc.apply({ adjustmentCm: 20, lockEnabled: false });
  game.resetCounts();
  const before = game.player.Appearance.map(item => item.Asset.Name);
  for (let i = 0; i < 100; i += 1) {
    const snap = bc.snapshot();
    assert.equal(snap.applied, true);
    assert.equal(snap.appliedRatio, round6(0.95 + 20 * 0.002));
  }
  assert.deepEqual(game.player.Appearance.map(item => item.Asset.Name), before);
  assert.equal(game.writeCalls().length + game.refreshCalls().length +
    game.syncCalls() + game.itemUpdateCalls().length, 0);
  bc.destroy();
});
