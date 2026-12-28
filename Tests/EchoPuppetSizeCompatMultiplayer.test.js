"use strict";

// Focused multiplayer / appearance checks for Echo Puppet Size Compat,
// modelled on Bondage Club R135's appearance bundle path:
// - registered asset resolution via AssetGet + live Asset[] membership
//   (Asset.includes semantics required by InventoryWearItems);
// - strictly resolved ChatRoomSyncItem-style delivery (asset must resolve,
//   otherwise the item is rejected/removed; accepted items are created from
//   the live asset and refreshed);
// - remote and local rendering for all 24 values, removal/change/repeat,
//   Echo tools/unknown occupants, reload consistency, dialog visibility and
//   login InventoryAvailable;
// - legacy lookup compatibility;
// - static no-new-protocol scan and built userscript acceptance check.
// These are Node VM/mock tests plus source-level checks. Live two-account
// Bondage Club verification is NOT performed here and is NOT claimed.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  ALL_CM, FAMILY, GROUP, COMPAT_FILES, BUILT_USERSCRIPT,
  round6, assetNameForCm, createCompatEnv, requireCompatSource
} = require("./EchoPuppetSizeCompatHarness.js");

const ECHO_ORIGINAL_CM = Object.freeze([-40, -30, -20, -10, 10, 20, 30, 40]);
const ECHO_EXTRAS = Object.freeze(["缩小地上", "缩小浮空"]);
const REMOTE_NATIVE = 0.98;
const LOCAL_NATIVE = 0.95;
const REMOTE_EXTREMES = Object.freeze({
  "-150": 0.68, "-100": 0.78, "-40": 0.9, "0": 0.98, "40": 1.06, "80": 1.14
});
const LOCAL_EXTREMES = Object.freeze({
  "-150": 0.65, "-100": 0.75, "-40": 0.87, "0": 0.95, "40": 1.03, "80": 1.11
});

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/[^\n]*/g, "$1");
}

// Strict ChatRoomSyncItem-style receiver delivery. Unlike harness attachItem/
// attachPCItem, this never fabricates a fallback asset: an unresolved bundle
// item is unknown and rejected (or removes a previously worn item, as BC's
// ChatRoomSyncItem does), and a resolved asset must be present in the live
// global Asset array (Asset.includes check in InventoryWearItems).
// CharacterRefresh(C, false) models the canvas rebuild after the sync without
// implying an extra account push from the receiver.
function strictSyncItem(env, character, group, name) {
  const { game } = env;
  if (name == null) {
    game.CharacterAppearanceSetItem(character, group, null);
    game.CharacterRefresh(character, false);
    return { ok: true, unknownAsset: false, accepted: true, removed: true, asset: null };
  }
  const asset = game.AssetGet(FAMILY, group, name);
  if (asset === null) {
    const had = game.findItem(character, group);
    if (had) {
      game.CharacterAppearanceSetItem(character, group, null);
      game.CharacterRefresh(character, false);
    }
    return { ok: false, unknownAsset: true, accepted: false, removed: had !== null, asset: null };
  }
  if (!game.liveAssets.includes(asset)) {
    return {
      ok: false, unknownAsset: false, accepted: false, removed: false, asset,
      invalidLiveAsset: true
    };
  }
  const item = game.AppearanceItem.fromAsset(asset);
  game.CharacterAppearanceSetItem(character, group, asset);
  game.CharacterRefresh(character, false);
  return { ok: true, unknownAsset: false, accepted: true, removed: false, asset, item };
}

function groupOf(env) {
  return env.game.AssetGroupGet(FAMILY, GROUP);
}

function assertNoNetworkOrWrites(game, message) {
  assert.equal(game.syncCalls(), 0, (message || "") + " no account sync");
  assert.equal(game.itemUpdateCalls().length, 0, (message || "") + " no room item updates");
  assert.equal(game.writeCalls().length, 0, (message || "") + " no InventoryWear writes");
  assert.equal(game.removeCalls().length, 0, (message || "") + " no InventoryRemove calls");
}

test("registration/resolution: all 24 resolve strictly, live in Asset[], keep Echo identities and tools", () => {
  const env = createCompatEnv();
  const { game } = env;
  const echo = game.echoInfo();
  const group = groupOf(env);
  assert.ok(group, "shared group registered");
  assert.equal(game.liveGroups.filter(item => item && item.Name === GROUP).length, 1);
  assert.equal(group.Description, "🍔Height Adjustment");
  assert.equal(group.Category, "Appearance");
  assert.equal(group.IsAppearance(), true);
  assert.equal(group.AllowNone, true);
  assert.equal(group.AllowCustomize, true);
  assert.equal(group.BodyCosplay, true);
  assert.equal(group.Asset.length, 26);
  assert.equal(new Set(group.Asset.map(asset => asset.Name)).size, 26);
  assert.deepEqual(group.Asset.map(asset => asset.Name),
    ECHO_EXTRAS.concat(Array.from(ALL_CM, assetNameForCm)));

  ALL_CM.forEach(cm => {
    const name = assetNameForCm(cm);
    const asset = game.AssetGet(FAMILY, GROUP, name);
    assert.ok(asset, name + " resolves via AssetGet");
    assert.ok(game.liveAssets.includes(asset), name + " is in live global Asset (InventoryWearItems)");
    assert.ok(group.Asset.includes(asset), name + " is in group.Asset");
    assert.equal(asset.Group, group);
    assert.equal(asset.Group.Name, GROUP);
    assert.equal(asset.Value, 0, name + " is free / InventoryAvailable");
    assert.notEqual(asset.Wear, false, name + " is wearable in Change Clothes");
    assert.notEqual(asset.Enable, false, name + " is enabled");
    assert.equal(asset.RemoveAtLogin, undefined);
    assert.equal(game.assetMap.get(GROUP + "/" + name), asset, name + " assetMap canonical");
    assert.equal(game.AssetGroupGet(FAMILY, GROUP), group);
  });
  ECHO_ORIGINAL_CM.forEach(cm => {
    const name = assetNameForCm(cm);
    const original = echo.heightAssets.find(asset => asset.Name === name);
    assert.equal(game.AssetGet(FAMILY, GROUP, name), original, name + " Echo original identity kept");
    assert.ok(game.liveAssets.includes(original));
  });
  echo.extras.forEach(asset => {
    assert.equal(game.AssetGet(FAMILY, GROUP, asset.Name), asset, asset.Name + " Echo tool identity kept");
    assert.ok(game.liveAssets.includes(asset));
    assert.equal(asset.Group, group);
  });
  assert.equal(game.liveAssets.filter(asset => asset.Group && asset.Group.Name === GROUP).length, 26);
  env.destroy();
});

test("unknown-asset baseline: unregistered extended assets do not resolve, are rejected and leave native height", () => {
  const bare = createCompatEnv({ loadExtension: false });
  const bareGroup = groupOf(bare);
  assert.equal(bareGroup.Asset.length, 10, "Echo baseline group only");
  assert.equal(bare.game.AssetGet(FAMILY, GROUP, assetNameForCm(-150)), null);
  assert.equal(bare.game.AssetGet(FAMILY, GROUP, assetNameForCm(80)), null);
  assert.ok(bare.game.AssetGet(FAMILY, GROUP, assetNameForCm(-40)), "Echo original resolves");

  const remoteResult = strictSyncItem(bare, bare.game.other, GROUP, assetNameForCm(-150));
  assert.equal(remoteResult.ok, false);
  assert.equal(remoteResult.unknownAsset, true);
  assert.equal(remoteResult.accepted, false);
  assert.equal(bare.game.findItem(bare.game.other, GROUP), null, "unknown item is not worn");
  bare.game.render(bare.game.other);
  assert.equal(bare.game.other.HeightRatio, REMOTE_NATIVE, "native height remains");

  const localResult = strictSyncItem(bare, bare.game.player, GROUP, assetNameForCm(80));
  assert.equal(localResult.ok, false);
  assert.equal(localResult.unknownAsset, true);
  assert.equal(bare.game.findItem(bare.game.player, GROUP), null);
  bare.game.render(bare.game.player);
  assert.equal(bare.game.player.HeightRatio, LOCAL_NATIVE);
  bare.destroy();

  // With the extension, the same bundles resolve and are accepted.
  const env = createCompatEnv();
  const { game } = env;
  const asset = game.AssetGet(FAMILY, GROUP, assetNameForCm(-150));
  assert.ok(asset);
  assert.ok(game.liveAssets.includes(asset));
  const accepted = strictSyncItem(env, game.other, GROUP, assetNameForCm(-150));
  assert.equal(accepted.ok, true);
  assert.equal(accepted.unknownAsset, false);
  assert.equal(accepted.accepted, true);
  assert.equal(accepted.asset, asset);
  assert.equal(accepted.item.Asset, asset);
  assert.equal(game.findItem(game.other, GROUP).Asset, asset);
  assert.equal(game.other.HeightRatio, REMOTE_EXTREMES["-150"]);
  game.attachItem(game.player, GROUP, assetNameForCm(80));
  game.render(game.player);
  assert.ok(game.player.Appearance.every(item => item && item.Asset && item.Asset.Group),
    "no appearance item has Asset null");
  assert.equal(game.player.HeightRatio, LOCAL_EXTREMES["80"]);
  env.destroy();
});

test("strict appearance sync: all 24 values accepted and rendered on remote and local characters", () => {
  const env = createCompatEnv();
  const { game } = env;
  game.resetCounts();

  ALL_CM.forEach(cm => {
    const name = assetNameForCm(cm);
    const remote = strictSyncItem(env, game.other, GROUP, name);
    assert.equal(remote.ok, true, name + " remote accepted");
    assert.equal(remote.accepted, true);
    assert.equal(remote.unknownAsset, false);
    assert.equal(remote.asset, game.AssetGet(FAMILY, GROUP, name));
    assert.ok(game.liveAssets.includes(remote.asset));
    const remoteItem = game.findItem(game.other, GROUP);
    assert.ok(remoteItem, name + " worn remotely");
    assert.equal(remoteItem.Asset, remote.asset);
    assert.equal(remoteItem.Asset.Name, name);
    assert.equal(game.other.HeightRatio, env.expectedRatio(REMOTE_NATIVE, cm),
      name + " remote ratio");

    const local = strictSyncItem(env, game.player, GROUP, name);
    assert.equal(local.ok, true, name + " local accepted");
    assert.equal(local.accepted, true);
    assert.equal(local.asset, game.AssetGet(FAMILY, GROUP, name));
    const localItem = game.findItem(game.player, GROUP);
    assert.equal(localItem.Asset, local.asset);
    assert.equal(game.player.HeightRatio, env.expectedRatio(LOCAL_NATIVE, cm),
      name + " local ratio");
  });

  // Literal representative extremes.
  for (const [key, cm] of [["-150", -150], ["-100", -100], ["-40", -40], ["0", 0], ["40", 40], ["80", 80]]) {
    const result = strictSyncItem(env, game.other, GROUP, assetNameForCm(cm));
    assert.equal(result.accepted, true);
    assert.equal(game.other.HeightRatio, REMOTE_EXTREMES[key], "remote extreme " + cm);
    const local = strictSyncItem(env, game.player, GROUP, assetNameForCm(cm));
    assert.equal(local.accepted, true);
    assert.equal(game.player.HeightRatio, LOCAL_EXTREMES[key], "local extreme " + cm);
  }
  assert.ok(game.refreshCalls().length > 0, "CharacterRefresh ran for the simulated syncs");
  assertNoNetworkOrWrites(game, "strict appearance sync");

  // Render-only repeats stay pure after the sync.
  game.attachItem(game.other, GROUP, assetNameForCm(-150));
  game.attachItem(game.player, GROUP, assetNameForCm(80));
  game.resetCounts();
  for (let i = 0; i < 20; i += 1) {
    game.render(game.other);
    game.render(game.player);
    assert.equal(game.other.HeightRatio, REMOTE_EXTREMES["-150"]);
    assert.equal(game.player.HeightRatio, LOCAL_EXTREMES["80"]);
  }
  assert.equal(game.writeCalls().length, 0);
  assert.equal(game.refreshCalls().length, 0);
  assert.equal(game.syncCalls(), 0);
  assert.equal(game.itemUpdateCalls().length, 0);
  assert.equal(game.removeCalls().length, 0);
  env.destroy();
});

test("remove, change and repeat: exact heights, native restore, no accumulation, clothing preserved", () => {
  const env = createCompatEnv();
  const { game } = env;

  // Change chain on the remote character.
  assert.equal(strictSyncItem(env, game.other, GROUP, assetNameForCm(-150)).accepted, true);
  assert.equal(game.other.HeightRatio, 0.68);
  assert.equal(strictSyncItem(env, game.other, GROUP, assetNameForCm(80)).accepted, true);
  assert.equal(game.other.HeightRatio, 1.14);
  assert.equal(strictSyncItem(env, game.other, GROUP, assetNameForCm(0)).accepted, true);
  assert.equal(game.other.HeightRatio, 0.98);
  assert.equal(strictSyncItem(env, game.other, GROUP, null).removed, true);
  assert.equal(game.findItem(game.other, GROUP), null, "item removed remotely");
  assert.equal(game.other.HeightRatio, REMOTE_NATIVE, "native height restored after removal");
  assert.equal(game.findItem(game.other, "Height").Asset.Name, "H0980",
    "native Height item is never touched");
  assertNoNetworkOrWrites(game, "remote change/remove sync");

  // Local player change + removal keeps native Height and clothing.
  assert.equal(strictSyncItem(env, game.player, GROUP, assetNameForCm(80)).accepted, true);
  assert.equal(game.player.HeightRatio, 1.11);
  assert.equal(strictSyncItem(env, game.player, GROUP, null).removed, true);
  assert.equal(game.findItem(game.player, GROUP), null);
  assert.equal(game.player.HeightRatio, LOCAL_NATIVE, "local native height restored after removal");
  assert.equal(game.findItem(game.player, "Height").Asset.Name, "H0950");
  assert.equal(game.player.Appearance.some(item => item.Asset && item.Asset.Name === "Shirt"), true,
    "clothing is preserved");
  assertNoNetworkOrWrites(game, "local change/remove sync");

  // Repeated canvas refreshes with one item never accumulate.
  assert.equal(strictSyncItem(env, game.other, GROUP, assetNameForCm(-100)).accepted, true);
  assert.equal(game.other.HeightRatio, 0.78);
  game.resetCounts();
  for (let i = 0; i < 50; i += 1) {
    game.render(game.other);
    assert.equal(game.other.HeightRatio, 0.78, "repeat " + i + " constant");
  }
  assert.equal(game.writeCalls().length + game.refreshCalls().length +
    game.syncCalls() + game.itemUpdateCalls().length + game.removeCalls().length, 0);

  // Alternating through values for 10 rounds stays exact and leaves one group item.
  const values = [-150, 80, -40, 0, 60, -100, 20, 50, -70, 10];
  for (let round = 0; round < 10; round += 1) {
    for (const cm of values) {
      const result = strictSyncItem(env, game.other, GROUP, assetNameForCm(cm));
      assert.equal(result.accepted, true);
      assert.equal(game.other.HeightRatio, env.expectedRatio(REMOTE_NATIVE, cm),
        "round " + round + " value " + cm);
    }
  }
  assert.equal(game.other.Appearance.filter(item => item.Asset && item.Asset.Group &&
    item.Asset.Group.Name === GROUP).length, 1, "exactly one shared-group item remains");
  env.destroy();
});

test("Echo tools and unknown occupants stay neutral; accepted delivery and rendering send no network", () => {
  const env = createCompatEnv();
  const { game } = env;
  const echo = game.echoInfo();

  game.resetCounts();
  const toolResult = strictSyncItem(env, game.other, GROUP, "缩小地上");
  assert.equal(toolResult.ok, true);
  assert.equal(toolResult.accepted, true);
  assert.equal(toolResult.asset, echo.extras[0], "Echo tool asset resolves by identity");
  assert.equal(game.findItem(game.other, GROUP).Asset, echo.extras[0]);
  assert.equal(game.other.HeightRatio, REMOTE_NATIVE, "Echo tool does not change live R135 height");
  assertNoNetworkOrWrites(game, "tool sync");

  for (const tool of ECHO_EXTRAS) {
    game.attachItem(game.other, GROUP, tool);
    game.render(game.other);
    assert.equal(game.other.HeightRatio, REMOTE_NATIVE, tool + " is neutral");
    game.attachItem(game.player, GROUP, tool);
    game.render(game.player);
    assert.equal(game.player.HeightRatio, LOCAL_NATIVE, tool + " is neutral locally");
  }

  // Unknown bundle name with a previously worn group item resolves as removal.
  game.attachItem(game.other, GROUP, "缩小地上");
  const unknownResult = strictSyncItem(env, game.other, GROUP, "UnknownHeightItem");
  assert.equal(unknownResult.ok, false);
  assert.equal(unknownResult.unknownAsset, true);
  assert.equal(unknownResult.removed, true);
  assert.equal(game.findItem(game.other, GROUP), null);
  assert.equal(game.other.HeightRatio, REMOTE_NATIVE);
  assert.ok(game.AssetGet(FAMILY, GROUP, "UnknownHeightItem") === null,
    "unknown occupant is not fabricated as a live asset");

  // Direct unknown occupant in the group is ignored by the height resolver.
  game.attachItem(game.other, GROUP, "UnknownHeightItem");
  game.render(game.other);
  assert.equal(game.other.HeightRatio, REMOTE_NATIVE);
  game.attachItem(game.player, GROUP, "UnknownHeightItem");
  game.render(game.player);
  assert.equal(game.player.HeightRatio, LOCAL_NATIVE);

  game.resetCounts();
  for (let i = 0; i < 10; i += 1) {
    game.render(game.other);
    game.render(game.player);
  }
  assert.equal(game.writeCalls().length, 0);
  assert.equal(game.refreshCalls().length, 0);
  assert.equal(game.syncCalls(), 0);
  assert.equal(game.itemUpdateCalls().length, 0);
  assert.equal(game.removeCalls().length, 0);
  env.destroy();
});

test("reload consistency: AssetLoadAll + Echo re-registration keeps all 24 live and strictly accepted", () => {
  const env = createCompatEnv();
  const { game } = env;

  // Simulate BC AssetLoadAll: Echo is not re-registered yet; extension restores the 24 heights.
  game.AssetLoadAll();
  assert.equal(game.liveGroups.filter(item => item && item.Name === GROUP).length, 1);
  let group = groupOf(env);
  assert.equal(group.Asset.length, 24);
  assert.equal(game.liveAssets.filter(asset => asset.Group && asset.Group.Name === GROUP).length, 24);
  ALL_CM.forEach(cm => {
    const name = assetNameForCm(cm);
    const asset = game.AssetGet(FAMILY, GROUP, name);
    assert.ok(asset, name + " resolves after AssetLoadAll");
    assert.ok(game.liveAssets.includes(asset), name + " is live after AssetLoadAll");
    assert.equal(asset.Group, group);
  });
  const afterReload = strictSyncItem(env, game.other, GROUP, assetNameForCm(-150));
  assert.equal(afterReload.accepted, true);
  assert.equal(game.other.HeightRatio, 0.68);
  assert.ok(game.findItem(game.other, GROUP).Asset, "worn asset is not null after reload");
  assert.ok(game.other.Appearance.every(item => item && item.Asset && item.Asset.Group));

  // Echo's late re-registration after the reset creates duplicates; AppearanceLoad reconciles.
  const echoReload = game.registerEchoGroup();
  game.AppearanceLoad();
  assert.equal(game.liveGroups.filter(item => item && item.Name === GROUP).length, 1);
  group = groupOf(env);
  assert.equal(group, echoReload.group, "latest Echo group is canonical");
  assert.equal(group.Asset.length, 26);
  assert.deepEqual(group.Asset.map(asset => asset.Name),
    ECHO_EXTRAS.concat(Array.from(ALL_CM, assetNameForCm)));
  assert.equal(game.liveAssets.filter(asset => asset.Group && asset.Group.Name === GROUP).length, 26);
  assert.equal(new Set(group.Asset.map(asset => asset.Name)).size, 26);
  ECHO_ORIGINAL_CM.forEach(cm => {
    const name = assetNameForCm(cm);
    const original = echoReload.heightAssets.find(asset => asset.Name === name);
    assert.equal(game.AssetGet(FAMILY, GROUP, name), original, name + " re-registered Echo identity");
    assert.ok(game.liveAssets.includes(original));
  });
  echoReload.extras.forEach(asset => {
    assert.equal(game.AssetGet(FAMILY, GROUP, asset.Name), asset, asset.Name + " tool kept");
    assert.ok(game.liveAssets.includes(asset));
  });
  ALL_CM.forEach(cm => {
    const name = assetNameForCm(cm);
    const asset = game.AssetGet(FAMILY, GROUP, name);
    assert.ok(asset, name + " resolves after reconcile");
    assert.ok(game.liveAssets.includes(asset), name + " live after reconcile");
    assert.equal(asset.Group, group);
    assert.equal(game.assetMap.get(GROUP + "/" + name), asset);
  });

  // Strict delivery + render still works after reload/reconcile.
  assert.equal(strictSyncItem(env, game.other, GROUP, assetNameForCm(80)).accepted, true);
  assert.equal(game.other.HeightRatio, 1.14);
  assert.equal(strictSyncItem(env, game.other, GROUP, assetNameForCm(-40)).accepted, true);
  assert.equal(game.other.HeightRatio, 0.9);
  assert.equal(game.findItem(game.other, GROUP).Asset, echoReload.heightAssets
    .find(asset => asset.Name === assetNameForCm(-40)));
  assert.equal(strictSyncItem(env, game.other, GROUP, null).removed, true);
  assert.equal(game.other.HeightRatio, 0.98);
  env.destroy();
});

test("dialog visibility: non-tagged remote target shows all 24 heights, player keeps Echo tools, no duplicates", () => {
  const env = createCompatEnv({ echoAssetFilter: true });
  const { game } = env;
  const group = groupOf(env);
  strictSyncItem(env, game.other, GROUP, assetNameForCm(-40));
  assert.equal(game.other.echoTagged, undefined, "fixture target is not Echo-tagged");

  game.DialogInventoryBuild(game.other, group);
  let rows = game.dialogInventory();
  assert.equal(rows.length, 24, "Echo-filtered originals are restored; tools are not");
  assert.deepEqual(rows.map(row => row.Asset.Name), Array.from(ALL_CM, assetNameForCm));
  assert.deepEqual(rows.filter(row => row.IsWorn).map(row => row.Asset.Name), ["身高减40cm"],
    "restored rows keep the real worn flag");
  rows.forEach((row, index) => {
    const name = assetNameForCm(ALL_CM[index]);
    assert.equal(row.Asset, game.AssetGet(FAMILY, GROUP, name), name + " row uses live asset");
    assert.ok(game.liveAssets.includes(row.Asset));
    assert.equal(row.Group, GROUP);
    assert.equal(row.Item.Asset, row.Asset);
  });
  assert.equal(rows.some(row => ECHO_EXTRAS.includes(row.Asset.Name)), false);

  game.DialogInventoryBuild(game.player, group);
  rows = game.dialogInventory();
  assert.equal(rows.length, 26);
  assert.equal(new Set(rows.map(row => row.Asset.Name)).size, 26);
  ECHO_EXTRAS.forEach(tool => {
    assert.equal(rows.filter(row => row.Asset.Name === tool).length, 1, tool + " appears once");
  });
  assert.deepEqual(rows.filter(row => ALL_CM.map(assetNameForCm).includes(row.Asset.Name))
    .map(row => row.Asset.Name), Array.from(ALL_CM, assetNameForCm));
  assert.equal(rows.filter(row => ALL_CM.map(assetNameForCm).includes(row.Asset.Name))
    .filter(row => row.IsWorn).length, 0, "player has no worn shared height item in this fixture");
  env.destroy();
});

test("login availability: all 24 height assets are free Appearance items and survive CharacterAppearanceValidate", () => {
  const env = createCompatEnv();
  const { game } = env;
  const group = groupOf(env);
  assert.equal(group.IsAppearance(), true);
  assert.equal(group.Category, "Appearance");
  assert.equal(group.AllowNone, true, "removal diffs remain valid");
  assert.equal(group.BodyCosplay, true);

  ALL_CM.forEach(cm => {
    const name = assetNameForCm(cm);
    const asset = game.AssetGet(FAMILY, GROUP, name);
    assert.ok(asset);
    assert.equal(asset.Value, 0);
    assert.equal(game.InventoryAvailable(game.player, name, GROUP), true,
      name + " is InventoryAvailable (Value 0)");
    assert.notEqual(asset.RemoveAtLogin, true, name + " is not on Echo's remove-at-login list");

    // Emulate CharacterAppearanceValidate: removes Appearance items that are not available.
    game.CharacterAppearanceSetItem(game.player, GROUP, asset);
    const kept = game.player.Appearance.filter(item => {
      const itemAsset = item && item.Asset;
      if (!itemAsset || !itemAsset.Group) return false;
      const itemGroup = itemAsset.Group;
      const isAppearance = typeof itemGroup.IsAppearance === "function"
        ? itemGroup.IsAppearance() : itemGroup.Category === "Appearance";
      if (isAppearance &&
          (!game.InventoryAvailable(game.player, itemAsset.Name, itemGroup.Name) ||
           itemAsset.RemoveAtLogin === true)) return false;
      return true;
    });
    assert.equal(kept.some(item => item.Asset === asset), true, name + " survives login validation");
    assert.equal(kept.length, game.player.Appearance.length, name + " causes no removals");
    assert.equal(game.findItem(game.player, GROUP).Asset, asset);
    assert.equal(game.player.Appearance.some(item => item.Asset && item.Asset.Name === "Shirt"), true);
  });
  game.removeItem(game.player, GROUP);
  assert.equal(game.findItem(game.player, "Height").Asset.Name, "H0950");
  env.destroy();
});

test("legacy compatibility: all 24 values once via shared lookup, Echo tools keep OverrideZoom 0.3", () => {
  const env = createCompatEnv({ legacyLookup: true, echoLookupHook: true });
  const { game } = env;
  assert.equal(game.hookCount("CharacterAppearanceGetCurrentValue"), 2,
    "Echo priority-1 + extension priority-1000 lookup");
  assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
  assert.equal(env.ext.getStatus().status, "active");

  ALL_CM.forEach(cm => {
    const name = assetNameForCm(cm);
    game.attachItem(game.other, GROUP, name);
    const remoteLookup = game.getCurrentValue(game.other, "Height", "Zoom");
    assert.equal(round6(remoteLookup), round6(REMOTE_NATIVE + cm * 0.002),
      name + " legacy remote lookup = native base + modifier once (unclamped)");
    const remoteResult = strictSyncItem(env, game.other, GROUP, name);
    assert.equal(remoteResult.accepted, true);
    assert.equal(round6(game.other.HeightRatio),
      round6(Math.max(0, Math.min(1, REMOTE_NATIVE + cm * 0.002))),
      name + " legacy remote HeightRatio clamped once");

    game.attachItem(game.player, GROUP, name);
    const localLookup = game.getCurrentValue(game.player, "Height", "Zoom");
    assert.equal(round6(localLookup), round6(LOCAL_NATIVE + cm * 0.002),
      name + " legacy local lookup");
    const localResult = strictSyncItem(env, game.player, GROUP, name);
    assert.equal(localResult.accepted, true);
    assert.equal(round6(game.player.HeightRatio),
      round6(Math.max(0, Math.min(1, LOCAL_NATIVE + cm * 0.002))),
      name + " legacy local HeightRatio clamped once");
  });

  // Echo original names are not double-summed (Echo hook + extension hook).
  for (const [cm, lookupExpected, clampedExpected] of [
    [-40, 0.9, 0.9], [40, 1.06, 1], [-150, 0.68, 0.68], [80, 1.14, 1]
  ]) {
    game.attachItem(game.other, GROUP, assetNameForCm(cm));
    assert.equal(round6(game.getCurrentValue(game.other, "Height", "Zoom")), lookupExpected,
      "legacy lookup " + cm);
    assert.equal(strictSyncItem(env, game.other, GROUP, assetNameForCm(cm)).accepted, true);
    assert.equal(round6(game.other.HeightRatio), clampedExpected, "legacy ratio " + cm);
  }

  // Echo utility items keep OverrideZoom 0.3 and never get the shared modifier.
  for (const tool of ECHO_EXTRAS) {
    const result = strictSyncItem(env, game.other, GROUP, tool);
    assert.equal(result.accepted, true);
    assert.equal(game.getCurrentValue(game.other, "Height", "Zoom"), 0.3, tool + " OverrideZoom 0.3");
    assert.equal(round6(game.other.HeightRatio), 0.3, tool + " legacy HeightRatio 0.3");
  }

  // Unknown occupant is ignored; removal restores native height.
  const unknown = strictSyncItem(env, game.other, GROUP, "UnknownHeightItem");
  assert.equal(unknown.unknownAsset, true);
  assert.equal(game.findItem(game.other, GROUP), null);
  assert.equal(round6(game.getCurrentValue(game.other, "Height", "Zoom")), 0.98);
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 0.98);
  env.destroy();
});

test("no new network protocol in sources/built artifact; built userscript accepts and renders strictly", () => {
  const protocolPattern = /\b(?:ServerSend|ServerPlayerAppearanceSync|ChatRoomCharacterItemUpdate|WebSocket|XMLHttpRequest)\b|\bfetch\s*\(/;
  for (const relative of Object.values(COMPAT_FILES)) {
    const source = stripComments(requireCompatSource(relative));
    assert.equal(protocolPattern.test(source), false, relative + " contains no network/protocol calls");
  }
  const builtSource = stripComments(requireCompatSource(BUILT_USERSCRIPT));
  assert.equal(protocolPattern.test(builtSource), false, "built userscript contains no network/protocol calls");

  const env = createCompatEnv({ built: true });
  const { game } = env;
  assert.equal(env.ext.getStatus().status, "active");
  const group = groupOf(env);
  const echo = game.echoInfo();
  assert.equal(group.Asset.length, 26);
  assert.equal(group, echo.group);
  ECHO_EXTRAS.forEach(name => {
    assert.equal(game.AssetGet(FAMILY, GROUP, name), echo.extras.find(asset => asset.Name === name));
  });
  ECHO_ORIGINAL_CM.forEach(cm => {
    const name = assetNameForCm(cm);
    const original = echo.heightAssets.find(asset => asset.Name === name);
    assert.equal(game.AssetGet(FAMILY, GROUP, name), original);
    assert.ok(game.liveAssets.includes(original));
  });
  game.resetCounts();
  ALL_CM.forEach(cm => {
    const name = assetNameForCm(cm);
    const asset = game.AssetGet(FAMILY, GROUP, name);
    assert.ok(asset && game.liveAssets.includes(asset), name + " strictly resolved in built artifact");
    const result = strictSyncItem(env, game.other, GROUP, name);
    assert.equal(result.ok, true);
    assert.equal(result.accepted, true);
    assert.equal(result.asset, asset);
    assert.equal(game.findItem(game.other, GROUP).Asset, asset);
    assert.equal(game.other.HeightRatio, env.expectedRatio(REMOTE_NATIVE, cm),
      "built artifact remote " + cm);
  });
  for (const cm of [-150, 0, 80]) {
    const result = strictSyncItem(env, game.player, GROUP, assetNameForCm(cm));
    assert.equal(result.accepted, true);
    assert.equal(game.player.HeightRatio, env.expectedRatio(LOCAL_NATIVE, cm),
      "built artifact local " + cm);
  }
  assertNoNetworkOrWrites(game, "built artifact strict sync");
  const removed = strictSyncItem(env, game.other, GROUP, null);
  assert.equal(removed.removed, true);
  assert.equal(game.other.HeightRatio, REMOTE_NATIVE, "built artifact restores native height");
  assert.equal(game.previewRequests().length, 0);
  env.destroy();
});
