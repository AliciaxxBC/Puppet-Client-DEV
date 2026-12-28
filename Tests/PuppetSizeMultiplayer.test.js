"use strict";

// Focused mocked multiplayer/compatibility checks for Puppet Size. These use
// independent Bondage Club mock environments; they are not a live two-account
// test and do not prove what unmodified BC renders.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createBCEnv, createExecutorEnv, ALL_CM, GROUP, ECHO_GROUP, plain,
  round6, assetNameForCm
} = require("./PuppetSizeHarness.js");

test("a Puppet Client receiver with registered assets renders all 24 transferred items", () => {
  const senderEnv = createBCEnv();
  const sender = senderEnv.create();
  const receiverEnv = createBCEnv();
  const receiver = receiverEnv.create();
  const { game } = receiverEnv;
  const remote = game.other;
  const base = 0.98; // remote H0980 native
  for (const cm of ALL_CM) {
    sender.apply({ adjustmentCm: cm, lockEnabled: false });
    const written = senderEnv.game.writeCalls().at(-1);
    assert.equal(written.assetName, assetNameForCm(cm), "sender transfers the exact asset name");
    game.attachPCItem(remote, written.assetName);
    game.render(remote);
    const expected = round6(base + cm * 0.002);
    assert.equal(remote.HeightRatio, expected, `${cm} cm renders at ${expected}`);
  }
  // Collapsing to native baseline never accumulates drift.
  for (let i = 0; i < 5; i += 1) game.render(remote);
  assert.equal(remote.HeightRatio, round6(base + 80 * 0.002));
  assert.equal(receiverEnv.game.syncCalls(), 0, "passive rendering sends no network sync");
  receiver.destroy();
  sender.destroy();
});

test("receivers without Puppet Client assets keep their native rendering and fail safely", () => {
  const receiverEnv = createBCEnv();
  const { game } = receiverEnv;
  // Simulate an Echo-only or vanilla receiver that receives the unknown group.
  game.other.Appearance.push({
    Asset: {
      Name: "PuppetClient_Height_M150",
      Group: { Name: GROUP, Family: "Female3DCG" },
      ZoomModifier: 1
    },
    Group: GROUP, Color: [], Property: {}, Difficulty: 0
  });
  game.render(game.other);
  assert.equal(game.other.HeightRatio, 0.98, "unknown PC group does not change vanilla height");
  assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 0);
  assert.equal(game.syncCalls(), 0);

  // Sender with failed registration fails closed: no writes, hooks or sync.
  const failedEnv = createBCEnv({ registrationFailure: true });
  const failed = failedEnv.create();
  assert.equal(failed.snapshot().assetsAvailable, false);
  assert.throws(() => failed.apply({ adjustmentCm: -150, lockEnabled: true }), /unavailable/i);
  assert.equal(failedEnv.game.writeCalls().length, 0);
  assert.equal(failedEnv.game.refreshCalls().length, 0);
  assert.equal(failedEnv.game.syncCalls(), 0);
});

test("Echo items stay untouched through Puppet Client apply, lock, unlock, reset and destroy", () => {
  const env = createBCEnv();
  const { game } = env;
  const echo = game.attachItem(game.player, ECHO_GROUP, "身高减40cm", {
    color: ["#112233", "#445566"], property: { Custom: 7 }
  });
  const outfit = game.attachItem(game.player, "Clothes", "Dress", { color: ["#abcdef"] });
  const view = item => plain({
    group: item.Asset.Group && item.Asset.Group.Name, name: item.Asset.Name,
    zoom: item.Asset.ZoomModifier, color: item.Color, property: item.Property
  });
  const echoBefore = view(echo);
  const outfitBefore = view(outfit);
  const bc = env.create();
  bc.apply({ adjustmentCm: -40, lockEnabled: false });
  bc.apply({ adjustmentCm: -40, lockEnabled: true });
  bc.apply({ adjustmentCm: -40, lockEnabled: false });
  assert.equal(game.itemUpdateCalls().every(call => call.group === GROUP), true,
    "room item updates are only for the Puppet Client group");
  assert.equal(game.writeCalls().every(call => call.group === GROUP), true);
  const cleared = bc.clear();
  assert.equal(cleared.restored, true);
  bc.destroy();
  assert.deepEqual(view(game.findItem(game.player, ECHO_GROUP)), echoBefore);
  assert.deepEqual(view(game.findItem(game.player, "Clothes")), outfitBefore);
  assert.equal(game.findItem(game.player, GROUP), null, "Reset removes only the PC group");
  assert.equal(game.player.HeightRatio, 0.95, "native height restored after Reset");
});

test("executor commands stay bounded: duplicate selection is suppressed and Reset publishes defaults", () => {
  const env = createExecutorEnv();
  const cleanup = env.register();
  const set = env.commands.get("puppetSize.set");
  const clear = env.commands.get("puppetSize.clear");
  assert.ok(set && clear && env.commands.get("puppetSize.get"));
  env.game.resetCounts();
  const first = set.handler({ adjustmentCm: -150, lockEnabled: false });
  assert.equal(first.adjustmentCm, -150);
  assert.equal(first.lockEnabled, false);
  assert.equal(env.game.writeCalls().length, 1);
  assert.equal(env.game.syncCalls(), 1);
  assert.equal(env.game.itemUpdateCalls().length, 1);
  env.game.resetCounts();
  for (let i = 0; i < 5; i += 1) {
    const again = set.handler({ adjustmentCm: -150, lockEnabled: false });
    assert.equal(again.applied, true);
  }
  assert.equal(env.game.writeCalls().length + env.game.syncCalls() +
    env.game.itemUpdateCalls().length, 0, "reapplying the same state performs no work");
  const cleared = clear.handler({});
  assert.equal(cleared.applied, false);
  assert.equal(cleared.adjustmentCm, 0);
  assert.equal(cleared.lockEnabled, false);
  assert.equal(env.game.findItem(env.game.player, GROUP), null);
  assert.equal(env.game.player.HeightRatio, 0.95);
  cleanup();
});
