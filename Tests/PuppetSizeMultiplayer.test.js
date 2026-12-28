"use strict";

// Focused Puppet Size multiplayer checks: supported single-group appearance
// sync on real changes in Echo's shared Height Adjustment group, no extra
// messages for passive adoption, lock correction via the game path (including
// over Echo's utility item), and unknown items never overwritten.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  FAMILY, GROUP, round6, assetNameForCm, createExecutorEnv
} = require("./PuppetSizeHarness.js");

function networkCount(game) {
  return game.writeCalls().length + game.refreshCalls().length +
    game.syncCalls() + game.itemUpdateCalls().length;
}

test("own changes send one account sync and one single-group room update; adoption sends none", () => {
  const env = createExecutorEnv({ echoFirst: true });
  const cleanup = env.register();
  const { game, commands } = env;
  const set = commands.get("puppetSize.set").handler;
  const get = commands.get("puppetSize.get").handler;
  const echo = game.echoInfo();

  game.resetCounts();
  set({ adjustmentCm: -40, lockEnabled: false });
  assert.equal(game.writeCalls().length, 1);
  assert.equal(game.writeCalls()[0].name, assetNameForCm(-40));
  assert.equal(game.writeCalls()[0].group, GROUP);
  assert.ok(echo.heightAssets.includes(game.findItem(game.player, GROUP).Asset),
    "Echo's original height asset is used via the game path");
  assert.equal(game.refreshCalls().length, 1);
  assert.equal(game.refreshCalls()[0].push, false);
  assert.equal(game.syncCalls(), 1, "one account appearance sync");
  assert.equal(game.itemUpdateCalls().length, 1, "one single-group room update");
  assert.equal(game.itemUpdateCalls()[0].character, game.player);
  assert.equal(game.itemUpdateCalls()[0].group, GROUP);
  assert.equal(game.removeCalls().length, 0, "no unrelated group is removed");

  // Lock toggle on the already-worn asset: no network traffic at all.
  game.resetCounts();
  set({ adjustmentCm: -40, lockEnabled: true });
  assert.equal(networkCount(game), 0);
  set({ adjustmentCm: -40, lockEnabled: false });
  assert.equal(networkCount(game), 0);

  // Unlocked room update (BC applies the item and refreshes locally): adopted,
  // no extra account sync, no extra room message, no rewrite.
  game.resetCounts();
  game.remoteApply(assetNameForCm(-150));
  assert.equal(networkCount(game), 0, "passive adoption sends nothing");
  let snap = get({});
  assert.equal(snap.adjustmentCm, -150);
  assert.equal(snap.lockEnabled, false);
  assert.equal(snap.equipped, true);
  assert.equal(snap.wornAssetName, assetNameForCm(-150));

  // Unlocked room removal: adopted locally, nothing sent, clothing preserved.
  game.resetCounts();
  game.remoteApply(null);
  assert.equal(networkCount(game), 0);
  snap = get({});
  assert.equal(snap.adjustmentCm, 0);
  assert.equal(snap.equipped, false);
  assert.equal(snap.wornAssetName, null);
  assert.equal(game.player.Appearance.filter(item => item.Asset.Group.Name === "Clothes").length, 1);

  // Locked room/Change Clothes attempt: exactly one correction update for our group.
  set({ adjustmentCm: -40, lockEnabled: true });
  game.resetCounts();
  game.wardrobeSelect(assetNameForCm(80));
  assert.equal(game.findItem(game.player, GROUP).Asset.Name, assetNameForCm(-40));
  assert.equal(game.writeCalls().length, 1);
  assert.equal(game.writeCalls()[0].name, assetNameForCm(-40));
  assert.equal(game.writeCalls()[0].group, GROUP);
  assert.equal(game.itemUpdateCalls().length, 1);
  assert.equal(game.itemUpdateCalls()[0].group, GROUP);
  assert.equal(game.syncCalls(), 2, "BC's own sync + one correction account sync");
  assert.equal(round6(game.player.HeightRatio), round6(0.95 - 40 * 0.002));
  assert.deepEqual(
    game.player.Appearance.map(item => item.Asset.Name).filter(name => !/^H\d+$/.test(name)),
    ["Shirt", assetNameForCm(-40)]
  );

  // Locked attempt with Echo's utility item is corrected too, leaving the Echo
  // asset itself registered in the shared group.
  game.resetCounts();
  game.wardrobeSelect("缩小地上");
  assert.equal(game.findItem(game.player, GROUP).Asset.Name, assetNameForCm(-40));
  assert.equal(game.writeCalls().length, 1);
  assert.equal(game.itemUpdateCalls().length, 1);
  assert.equal(game.itemUpdateCalls()[0].group, GROUP);
  assert.ok(game.AssetGet(FAMILY, GROUP, "缩小地上"));
  cleanup();
});

test("remote characters render their own height items without network; unknown and Echo utility items stay untouched", () => {
  const env = createExecutorEnv({ echoFirst: true });
  const cleanup = env.register();
  const { game, commands } = env;
  game.resetCounts();

  game.attachPCItem(game.other, assetNameForCm(-40));
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), round6(0.98 - 40 * 0.002));
  game.attachPCItem(game.other, assetNameForCm(80));
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), round6(0.98 + 80 * 0.002));
  game.attachPCItem(game.other, assetNameForCm(0));
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 0.98);
  assert.equal(networkCount(game), 0, "rendering another character sends nothing");

  // Echo's utility item inside the shared group never changes height.
  game.attachPCItem(game.other, "缩小地上");
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 0.98);

  // An unknown item inside our group on a remote character is ignored, not adopted as height.
  game.attachItem(game.other, GROUP, "UnknownHeightItem");
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 0.98);

  // An unknown item inside our group on the Player is preserved through an
  // incoming canvas refresh and never overwritten or removed.
  game.attachPCItem(game.player, "UnknownHeightItem");
  game.resetCounts();
  game.CharacterLoadCanvas(game.player);
  assert.equal(networkCount(game), 0);
  const snap = commands.get("puppetSize.get").handler({});
  assert.equal(snap.adjustmentCm, 0);
  assert.equal(snap.equipped, false);
  assert.equal(snap.hasForeignItem, true);
  assert.equal(game.findItem(game.player, GROUP).Asset.Name, "UnknownHeightItem");
  cleanup();
});
