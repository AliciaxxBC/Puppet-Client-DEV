"use strict";

// Focused Puppet Size multiplayer checks: supported single-group appearance
// sync on real changes in Echo's shared Height Adjustment group, no extra
// messages for passive adoption, lock correction via the game path (including
// over Echo's utility item), and unknown items never overwritten.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  FAMILY, GROUP, round6, assetNameForCm, createExecutorEnv, createMockBC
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

test("R135 appearance bundle model: Puppet Client receivers resolve, Echo-only keeps originals but drops PC-only names, stock drops all", () => {
  // Sender: selecting -50 cm wears the exact shared-group asset and emits one
  // shared-group write, one account appearance sync and one single-group room
  // update. The harness ServerBundledItemFromAppearanceItem mirrors R135.
  const sender = createExecutorEnv({ echoFirst: true });
  const cleanupSender = sender.register();
  const set = sender.commands.get("puppetSize.set").handler;
  sender.game.resetCounts();
  set({ adjustmentCm: -50, lockEnabled: false });
  const worn = sender.game.findItem(sender.game.player, GROUP);
  assert.ok(worn, "the sender wears a shared Height Adjustment item");
  assert.equal(worn.Asset.Group.Name, GROUP);
  assert.equal(worn.Asset.Name, "身高减50cm");
  assert.equal(sender.game.writeCalls().length, 1, "one shared-group write");
  assert.equal(sender.game.writeCalls()[0].group, GROUP);
  assert.equal(sender.game.writeCalls()[0].name, "身高减50cm");
  const bundle = sender.game.ServerBundledItemFromAppearanceItem(worn);
  assert.deepEqual(
    { Group: bundle.Group, Name: bundle.Name },
    { Group: GROUP, Name: "身高减50cm" }
  );
  assert.equal(sender.game.syncCalls(), 1, "one account appearance sync");
  assert.equal(sender.game.itemUpdateCalls().length, 1, "one single-group room update");
  assert.equal(sender.game.itemUpdateCalls()[0].group, GROUP);
  cleanupSender();

  // Puppet Client receiver: a fresh client composing at login (register) has
  // all 24 assets and the height hook active without tethering or opening the
  // panel. R135 ServerBundledItemToAppearanceItem resolves AssetGet, stores the
  // item, and CharacterLoadCanvas applies the shared modifier once.
  const receiver = createExecutorEnv({ echoFirst: true });
  const cleanupReceiver = receiver.register();
  receiver.game.resetCounts();
  const delivered = receiver.game.ServerBundledItemToAppearanceItem(FAMILY, bundle);
  assert.ok(delivered, "Puppet Client receiver resolves the bundled custom item");
  assert.equal(delivered.Asset.Name, "身高减50cm");
  assert.equal(delivered.Asset.Description, "-50cm");
  assert.equal(delivered.Asset, receiver.game.AssetGet(FAMILY, GROUP, "身高减50cm"));
  receiver.game.attachPCItem(receiver.game.other, delivered.Asset.Name);
  receiver.game.render(receiver.game.other);
  assert.equal(round6(receiver.game.other.HeightRatio), round6(0.98 - 50 * 0.002),
    "receiver renders -50 cm on a 0.98 native base as 0.88");
  receiver.game.attachPCItem(receiver.game.other, assetNameForCm(-150));
  receiver.game.render(receiver.game.other);
  assert.equal(round6(receiver.game.other.HeightRatio), round6(0.98 - 150 * 0.002),
    "receiver renders -150 cm on a 0.98 native base as 0.68");
  assert.equal(networkCount(receiver.game), 0, "receiver rendering sends no network traffic");
  cleanupReceiver();

  // Echo-only receiver (Echo's group + 8 originals + dead R135 lookup hook, no
  // Puppet Client): Echo's own names resolve and are not dropped; PC-only names
  // return null and are dropped. Live R135 never calls the dead lookup hook, so
  // the worn original still renders at native height.
  const echoOnly = createMockBC();
  echoOnly.registerEchoGroup();
  echoOnly.installEchoLookupHook();
  const echoOriginal = echoOnly.ServerBundledItemToAppearanceItem(FAMILY, {
    Group: GROUP,
    Name: assetNameForCm(-40)
  });
  assert.ok(echoOriginal, "Echo-only receiver resolves Echo's original 8 asset names");
  assert.equal(echoOnly.ServerBundledItemToAppearanceItem(FAMILY, bundle), null,
    "Echo-only receiver drops PC-only height names");
  echoOnly.attachPCItem(echoOnly.other, assetNameForCm(-40));
  echoOnly.render(echoOnly.other);
  assert.equal(round6(echoOnly.other.HeightRatio), 0.98,
    "Echo-only receiver stays at native height in R135 because Echo's hook is dead");

  // Stock/no-addon receiver: no shared group or assets; every bundle item is
  // dropped and the character stays native (native Height spans 0.900..1.000).
  const stock = createMockBC();
  assert.equal(stock.AssetGroupGet(FAMILY, GROUP), null);
  assert.equal(stock.AssetGet(FAMILY, GROUP, assetNameForCm(-40)), null);
  assert.equal(stock.ServerBundledItemToAppearanceItem(FAMILY, bundle), null);
  assert.equal(stock.ServerBundledItemToAppearanceItem(FAMILY, {
    Group: GROUP,
    Name: assetNameForCm(-40)
  }), null);
});

test("receiver bootstrap: runtime-2 loaded before GameStart catalog initialization registers after AssetLoadAll", () => {
  // Runtime-2 executes after document-end while BC waits for window.load to
  // call GameStart -> AssetLoadAll. The catalog arrays are still empty here.
  const receiver = createExecutorEnv({ deferCatalog: true });
  const { game, wardrobe } = receiver;
  assert.equal(game.liveGroups.length, 0, "catalog is not initialized yet");
  assert.equal(wardrobe.availability().ok, false, "registration waits for the catalog");
  assert.equal(game.hookCount("AssetLoadAll"), 1, "early AssetLoadAll hook is installed");
  assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 1, "early height hook is installed");
  assert.equal(game.hookCount(), 7);

  game.AssetLoadAll();
  assert.equal(wardrobe.availability().ok, true, "GameStart catalog load triggers registration");
  assert.equal(wardrobe.availability().count, 24);
  assert.equal(game.addGroupCalls(), 1);
  assert.equal(game.addAssetCalls().length, 24);
  assert.equal(game.AssetGet(FAMILY, GROUP, assetNameForCm(-50)).Description, "-50cm");

  game.resetCounts();
  const delivered = game.ServerBundledItemToAppearanceItem(FAMILY, {
    Group: GROUP,
    Name: assetNameForCm(-50)
  });
  assert.ok(delivered, "receiver resolves the custom bundle after GameStart");
  game.attachPCItem(game.other, delivered.Asset.Name);
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 0.88, "-50 cm on 0.98 base renders as 0.88");
  assert.equal(networkCount(game), 0, "receiver render sends no network traffic");

  const cleanup = receiver.register();
  assert.equal(game.hookCount(), 8, "compose adds only the observer hook");
  cleanup();
  assert.equal(game.hookCount(), 0);
});

test("receiver bootstrap: runtime-2 registers shared assets and height hooks before login and survives AssetLoadAll", () => {
  // Fresh Puppet Client receiver before account compose/login: runtime-2 has
  // loaded Shared -> Wardrobe -> BC, so all 24 shared assets are registered
  // and the shared height hook exists without calling register()/compose.
  const receiver = createExecutorEnv({ echoFirst: true });
  const { game, wardrobe, commands } = receiver;
  assert.equal(commands.size, 0, "no executor commands before compose");
  assert.equal(wardrobe.availability().ok, true);
  assert.equal(wardrobe.availability().count, 24);
  assert.equal(game.hookCount("AssetLoadAll"), 1);
  assert.equal(game.hookCount("AssetBuildDescription"), 1);
  assert.equal(game.hookCount("DrawAssetPreview"), 1);
  assert.equal(game.hookCount("AppearanceLoad"), 1);
  assert.equal(game.hookCount("DialogInventoryBuild"), 1);
  assert.equal(game.hookCount("CharacterAppearanceGetCurrentValue"), 1);
  assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
  assert.equal(game.hookCount("CharacterLoadCanvas"), 0, "the controller-owned observer is not installed yet");
  assert.equal(game.hookCount(), 7);

  // Echo's utility item in the shared group leaves height untouched pre-compose.
  game.attachPCItem(game.other, "缩小地上");
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 0.98, "Echo utility item stays native before compose");
  assert.ok(game.AssetGet(FAMILY, GROUP, "缩小地上"), "Echo utility asset is registered before compose");

  // BC GameStart calls AssetLoadAll() after runtime-2 may have loaded; it
  // reassigns Asset/AssetGroup arrays. Our pre-login hook must restore all 24
  // shared height assets.
  game.AssetLoadAll();
  assert.equal(wardrobe.isAvailable(), true, "assets survive a GameStart catalog reset");
  const groups = game.liveGroups.filter(group => group.Name === GROUP);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].Asset.filter(asset => /^身高/.test(asset.Name)).length, 24);
  assert.equal(game.AssetGet(FAMILY, GROUP, assetNameForCm(-50)).Name, assetNameForCm(-50));

  // Later CSV description passes and Change Clothes group builds before
  // compose repair labels/order without rebuilding or duplicating hooks.
  const groupsAfterReset = game.addGroupCalls();
  const assetsAfterReset = game.addAssetCalls().length;
  game.AssetBuildDescription(FAMILY);
  assert.equal(wardrobe.availability().ok, true, "labels/sort are restored before compose");
  assert.equal(game.AssetGet(FAMILY, GROUP, assetNameForCm(-50)).Description, "-50cm");
  assert.ok(game.AppearanceLoad().some(group => group.Name === GROUP),
    "shared section is available in Change Clothes before compose");
  assert.equal(game.addGroupCalls(), groupsAfterReset, "stable catalog skips rebuild");
  assert.equal(game.addAssetCalls().length, assetsAfterReset, "no assets are re-added");
  assert.equal(game.hookCount(), 7, "repair passes add no duplicate hooks");

  // Receiving a room bundle before login compose resolves the custom item and
  // renders the shared modifier exactly once on a remote character.
  game.resetCounts();
  const delivered = game.ServerBundledItemToAppearanceItem(FAMILY, {
    Group: GROUP,
    Name: assetNameForCm(-50)
  });
  assert.ok(delivered, "receiver resolves the shared-group bundle before compose");
  assert.equal(delivered.Asset, game.AssetGet(FAMILY, GROUP, assetNameForCm(-50)));
  game.attachPCItem(game.other, delivered.Asset.Name);
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 0.88, "-50 cm on 0.98 base renders as 0.88");
  game.attachPCItem(game.other, assetNameForCm(-150));
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 0.68, "-150 cm on 0.98 base renders as 0.68");
  game.attachPCItem(game.other, assetNameForCm(0));
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 0.98, "0 cm restores the native base before compose");
  game.removeItem(game.other, GROUP);
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 0.98, "removal restores the native base before compose");
  assert.equal(networkCount(game), 0, "receiver render sends no network traffic");

  // Native Height changes stay functional: the shared modifier applies on the
  // new native base and never modifies the native Height asset.
  const nativeAsset = game.findItem(game.other, "Height").Asset;
  const savedZoom = nativeAsset.ZoomModifier;
  nativeAsset.ZoomModifier = 0.9;
  game.attachPCItem(game.other, assetNameForCm(-50));
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 0.8, "native base 0.90 minus 0.10 = 0.80");
  assert.equal(nativeAsset.ZoomModifier, 0.9);
  nativeAsset.ZoomModifier = savedZoom;
  game.attachPCItem(game.other, assetNameForCm(-150));
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 0.68);
  assert.equal(networkCount(game), 0);

  // Post-login compose adopts the existing receiver hooks and adds only its
  // observer: still one height hook, still one application.
  const cleanup = receiver.register();
  assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
  assert.equal(game.hookCount("CharacterAppearanceGetCurrentValue"), 1);
  assert.equal(game.hookCount("CharacterLoadCanvas"), 1);
  assert.equal(game.hookCount(), 8);
  game.resetCounts();
  game.attachPCItem(game.other, assetNameForCm(-50));
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 0.88, "compose does not double-apply");
  assert.equal(networkCount(game), 0);
  cleanup();
  assert.equal(game.hookCount(), 0, "cleanup removes receiver and observer hooks");
});

test("receiver login and relogin: saved shared-group item renders once before compose and after hooks re-arm", () => {
  const receiver = createExecutorEnv({ echoFirst: true });
  const { game, commands } = receiver;

  // Login appearance load on the receiver before the post-login compose: the
  // saved bundle resolves via the early asset registry and the height hook.
  const saved = game.ServerBundledItemToAppearanceItem(FAMILY, {
    Group: GROUP,
    Name: assetNameForCm(-50)
  });
  assert.ok(saved, "saved custom height bundle resolves at login");
  game.attachPCItem(game.player, saved.Asset.Name);
  game.resetCounts();
  game.render(game.player);
  assert.equal(round6(game.player.HeightRatio), round6(0.95 - 50 * 0.002),
    "login canvas applies -50 cm once on the 0.95 native base");
  assert.equal(networkCount(game), 0);

  // Compose after login adopts the pre-login receiver hooks; no duplicate
  // application and no extra refresh/network for already-active hooks.
  const cleanup = receiver.register();
  assert.equal(game.hookCount(), 8);
  assert.equal(game.refreshCalls().length, 0, "compose does not refresh when receiver hooks were already active");
  assert.equal(round6(game.player.HeightRatio), round6(0.95 - 50 * 0.002));
  game.render(game.player);
  assert.equal(round6(game.player.HeightRatio), round6(0.95 - 50 * 0.002), "compose does not double-apply");
  const snap = commands.get("puppetSize.get").handler({});
  assert.equal(snap.adjustmentCm, -50);
  assert.equal(snap.equipped, true);
  assert.equal(snap.applicationStatus, "applied");

  // In-page logout removes all hooks; relogin compose re-installs the receiver
  // hooks and performs one quiet local refresh so the worn item renders at the
  // right size without any writes, account sync or room update.
  cleanup();
  assert.equal(game.hookCount(), 0);
  assert.ok(game.AssetGet(FAMILY, GROUP, assetNameForCm(-50)), "assets stay registered after teardown");
  game.resetCounts();
  const cleanupAgain = receiver.register();
  assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
  assert.equal(game.hookCount("CharacterAppearanceGetCurrentValue"), 1);
  assert.equal(game.hookCount("CharacterLoadCanvas"), 1);
  assert.equal(game.hookCount(), 8);
  assert.equal(game.refreshCalls().length, 1, "one quiet canvas refresh after hooks re-arm");
  assert.equal(game.refreshCalls()[0].push, false);
  assert.equal(game.syncCalls(), 0, "quiet refresh does not send an account sync");
  assert.equal(game.itemUpdateCalls().length, 0);
  assert.equal(game.writeCalls().length, 0);
  assert.equal(round6(game.player.HeightRatio), round6(0.95 - 50 * 0.002),
    "worn item renders correctly after hooks re-arm");
  game.resetCounts();
  game.render(game.player);
  assert.equal(round6(game.player.HeightRatio), round6(0.95 - 50 * 0.002), "no double application after re-arm");
  cleanupAgain();
  assert.equal(game.hookCount(), 0);
});

test("receiver bootstrap fails closed when the height hook cannot be installed", () => {
  const env = createExecutorEnv({ echoFirst: true, hookFailure: true });
  const { game, wardrobe, commands } = env;
  assert.equal(wardrobe.availability().ok, true, "assets still register without the height hook");
  assert.equal(game.hookCount("AssetLoadAll"), 1);
  assert.equal(game.hookCount("CharacterAppearanceGetCurrentValue"), 1);
  assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 0);
  assert.equal(game.hookCount("CharacterLoadCanvas"), 0);
  assert.equal(game.hookCount(), 6, "5 wardrobe hooks + optional lookup hook only");

  const cleanup = env.register();
  assert.equal(game.hookCount("CharacterAppearanceGetCurrentValue"), 1,
    "failed retry does not duplicate the lookup hook");
  assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 0);
  assert.equal(game.hookCount("CharacterLoadCanvas"), 1, "observer installed for controller state");
  const snap = commands.get("puppetSize.get").handler({});
  assert.equal(snap.assetsAvailable, true);
  assert.equal(snap.supported, false);
  assert.equal(snap.hookActive, false);
  assert.equal(snap.applicationStatus, "unavailable");
  assert.throws(
    () => commands.get("puppetSize.set").handler({ adjustmentCm: 10, lockEnabled: false }),
    /unavailable|Height Adjustment/i
  );
  game.attachPCItem(game.other, assetNameForCm(-50));
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 0.98, "no fallback modifier is applied without the hook");
  cleanup();
  assert.equal(game.hookCount(), 0, "cleanup removes every hook even after hook failure");
});

test("receiver bundle drops leave unrelated appearance groups intact", () => {
  // Stock receiver: AssetGet returns null for the custom shared group, so the
  // bundle is dropped. Native Height and other clothing items stay untouched
  // and the character keeps its native ratio.
  const stock = createMockBC();
  stock.attachItem(stock.other, "Clothes", "Shirt");
  const stockBefore = stock.other.Appearance.map(item => item.Asset.Group.Name + "/" + item.Asset.Name);
  assert.ok(stockBefore.includes("Height/H0980"));
  assert.ok(stockBefore.includes("Clothes/Shirt"));
  assert.equal(stock.ServerBundledItemToAppearanceItem(FAMILY, {
    Group: GROUP,
    Name: assetNameForCm(-50)
  }), null, "stock receiver drops the unknown shared-group bundle");
  stock.render(stock.other);
  assert.deepEqual(stock.other.Appearance.map(item => item.Asset.Group.Name + "/" + item.Asset.Name),
    stockBefore, "dropping the bundle leaves other appearance groups unchanged");
  assert.equal(round6(stock.other.HeightRatio), 0.98, "stock receiver keeps the native Height ratio");

  // Echo-only receiver: Echo's original resolves without disturbing native
  // Height or clothing, but still stays at native height on R135; a PC-only
  // name is dropped without changing anything else.
  const echoOnly = createMockBC();
  echoOnly.registerEchoGroup();
  echoOnly.installEchoLookupHook();
  echoOnly.attachItem(echoOnly.other, "Clothes", "Shirt");
  const echoBefore = echoOnly.other.Appearance.map(item => item.Asset.Group.Name + "/" + item.Asset.Name);
  assert.equal(echoOnly.ServerBundledItemToAppearanceItem(FAMILY, {
    Group: GROUP,
    Name: assetNameForCm(-150)
  }), null, "Echo-only receiver drops a PC-only height name");
  assert.deepEqual(echoOnly.other.Appearance.map(item => item.Asset.Group.Name + "/" + item.Asset.Name),
    echoBefore, "dropped PC-only bundle leaves Echo's character untouched");
  const original = echoOnly.ServerBundledItemToAppearanceItem(FAMILY, {
    Group: GROUP,
    Name: assetNameForCm(-40)
  });
  assert.ok(original, "Echo-only receiver resolves its original height item");
  echoOnly.attachPCItem(echoOnly.other, original.Asset.Name);
  echoOnly.render(echoOnly.other);
  assert.equal(round6(echoOnly.other.HeightRatio), 0.98, "Echo's dead R135 lookup leaves native height");
  assert.ok(echoOnly.findItem(echoOnly.other, "Height"), "native Height item is preserved");
  assert.ok(echoOnly.findItem(echoOnly.other, "Clothes"), "unrelated clothing is preserved");
});
