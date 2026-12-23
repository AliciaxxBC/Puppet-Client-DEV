"use strict";

// Unit coverage for the Perception shared model, snapshot composition, pose
// resolution, pure clothing/restraint/pose helpers and chat classification.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };
const plain = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));

function loadUnit() {
  const window = { console: silentConsole };
  window.window = window;
  const context = vm.createContext({ window, console: silentConsole });
  for (const file of [
    "Features/Perception-Shared.js",
    "Features/Perception-Clothing.js",
    "Features/Perception-Restraint.js",
    "Features/Perception-Pose.js"
  ]) {
    vm.runInContext(read(file), context, { filename: file });
  }
  return {
    window,
    context,
    SHARED: window.PuppetClientPerceptionShared,
    CLOTHING: window.PuppetClientPerceptionClothing,
    RESTRAINT: window.PuppetClientPerceptionRestraint,
    POSE: window.PuppetClientPerceptionPose
  };
}

function makeGroup(name, overrides = {}) {
  return { Name: name, Group: name, Category: "Clothing", Clothing: false, ...overrides };
}

const GROUPS = {
  cloth: makeGroup("Cloth", { Clothing: true }),
  clothLower: makeGroup("ClothLower", { Clothing: true }),
  hands: makeGroup("Hands", { Clothing: true }),
  shadow: makeGroup("EyeShadow", { Clothing: true }),
  decals: makeGroup("Decals", { Clothing: true }),
  bodyUpper: makeGroup("BodyUpper", { Category: "Body", Clothing: false }),
  arms: makeGroup("ItemArms", { Category: "Item", Clothing: false, IsRestraint: true }),
  feet: makeGroup("ItemFeet", { Category: "Item", Clothing: false, IsRestraint: true }),
  mouth: makeGroup("ItemMouth", { Category: "Item", Clothing: false }),
  neck: makeGroup("ItemNeck", { Category: "Item", Clothing: false }),
  head: makeGroup("ItemHead", { Category: "Item", Clothing: false }),
  vulva: makeGroup("ItemVulva", { Category: "Item", Clothing: false }),
  restrainOnly: makeGroup("ItemHands", { Category: "Clothing", Clothing: false, IsRestraint: true })
};

let assetSeq = 0;
function makeItem(group, overrides = {}) {
  assetSeq += 1;
  const asset = { Name: (group.Name || "Asset") + assetSeq, Group: group };
  return {
    Asset: asset,
    Group: group.Name,
    Color: ["#ff00ff"],
    Property: { Option: "A" },
    Craft: { Name: "Tailored", Color: "#112233" },
    ...overrides
  };
}

function makeCharacter(appearance, pose, mapping) {
  return {
    Appearance: appearance,
    ActivePose: pose === undefined ? ["BaseUpper", "BaseLower"] : pose,
    PoseMapping: mapping === undefined ? { BodyUpper: "BaseUpper", BodyLower: "BaseLower" } : mapping
  };
}

test("shared schema, defaults, sanitise, strict normalise and clone", () => {
  const { SHARED } = loadUnit();
  assert.ok(SHARED);
  assert.equal(Object.isFrozen(SHARED), true);
  assert.equal(SHARED.CONTROL_ID, "perception");
  assert.equal(SHARED.COMMAND_SET, "perception.set");
  assert.equal(SHARED.COMMAND_CLEAR, "perception.clear");
  assert.equal(SHARED.COMMAND_GET, "perception.get");
  assert.deepEqual(plain(SHARED.FIELDS), ["clothing", "restraints"]);
  assert.equal(Object.isFrozen(SHARED.FIELDS), true);

  const first = SHARED.defaults();
  const second = SHARED.defaults();
  assert.deepEqual(plain(first), { clothing: false, restraints: false });
  assert.notEqual(first, second);
  first.clothing = true;
  assert.equal(SHARED.defaults().clothing, false);

  assert.deepEqual(plain(SHARED.sanitise(null)), { clothing: false, restraints: false });
  assert.deepEqual(plain(SHARED.sanitise(undefined)), { clothing: false, restraints: false });
  assert.deepEqual(plain(SHARED.sanitise([])), { clothing: false, restraints: false });
  assert.deepEqual(plain(SHARED.sanitise("true")), { clothing: false, restraints: false });
  assert.deepEqual(plain(SHARED.sanitise({ clothing: 1, restraints: "yes" })), {
    clothing: false, restraints: false
  });
  assert.deepEqual(plain(SHARED.sanitise({ clothing: true, restraints: true, both: false })), {
    clothing: true, restraints: true
  });
  assert.deepEqual(plain(SHARED.sanitise({ clothing: false, restraints: true, both: true })), {
    clothing: false, restraints: true
  }, "an obsolete Both value never overrides individual preferences");
  assert.deepEqual(plain(SHARED.sanitise({ clothing: true, restraints: false, both: true })), {
    clothing: true, restraints: false
  }, "individual preferences win over a legacy Both value");
  assert.deepEqual(plain(SHARED.sanitise({ both: true })), {
    clothing: false, restraints: false
  }, "Both alone is obsolete and not a persistence value");
  assert.equal(SHARED.sanitisePerception, SHARED.sanitise);

  for (const invalid of [
    null, undefined, [], "set", 1, {},
    { clothing: true },
    { restraints: true },
    { clothing: 1, restraints: false },
    { clothing: true, restraints: "false" },
    { clothing: null, restraints: true }
  ]) {
    assert.equal(SHARED.normalise(invalid), null, "rejects " + JSON.stringify(invalid));
  }
  const raw = { clothing: true, restraints: false, both: true, extra: 1 };
  const normal = SHARED.normalise(raw);
  assert.deepEqual(plain(normal), { clothing: true, restraints: false });
  assert.equal(Object.prototype.hasOwnProperty.call(raw, "both"), true);
  assert.equal(Object.prototype.hasOwnProperty.call(normal, "both"), false,
    "obsolete Both is never accepted into state");
  assert.equal(SHARED.normalise({ both: true }), null,
    "Both alone is not a valid Perception command payload");
  assert.notEqual(normal, raw);
  assert.equal(SHARED.normalisePerception, SHARED.normalise);
  assert.deepEqual(plain(SHARED.clone({ a: { b: 1 } })), { a: { b: 1 } });
});

test("individual options stay independent and Both is gone from the shared model", () => {
  const { SHARED } = loadUnit();
  const off = SHARED.defaults();
  const clothing = { clothing: true, restraints: false };
  const restraints = { clothing: false, restraints: true };
  const both = { clothing: true, restraints: true };

  assert.equal("isBoth" in SHARED, false, "no Both helper remains");
  assert.equal("setBoth" in SHARED, false, "no Both setter remains");
  assert.equal(SHARED.isActive(off), false);
  assert.equal(SHARED.isClothingActive(clothing), true);
  assert.equal(SHARED.isRestraintActive(clothing), false);
  assert.equal(SHARED.isActive(clothing), true);
  assert.equal(SHARED.isActive(restraints), true);
  assert.equal(SHARED.isActive(both), true);
  assert.deepEqual(plain(SHARED.applyChoice(off, "clothing", true)), plain(clothing));
  assert.deepEqual(plain(SHARED.applyChoice(off, "restraints", true)), plain(restraints));
  assert.deepEqual(plain(SHARED.applyChoice(both, "clothing", false)), plain(restraints),
    "turning one option off leaves the other untouched");
  assert.deepEqual(plain(SHARED.applyChoice(both, "restraints", false)), plain(clothing));
  assert.deepEqual(plain(SHARED.applyChoice(clothing, "restraints", true)), plain(both),
    "both individual options can be enabled together");
  assert.deepEqual(plain(SHARED.applyChoice(both, "both", false)), plain(both),
    "unknown/obsolete keys never change independent options");
  assert.equal(SHARED.sameState(both, { clothing: true, restraints: true, both: false }), true);
  assert.equal(SHARED.sameState(both, clothing), false);
});

test("group classification separates clothing, restraints, cosmetics and body layers", () => {
  const { SHARED } = loadUnit();
  for (const key of ["cloth", "clothLower", "hands"]) {
    assert.equal(SHARED.isClothingGroup(GROUPS[key]), true, key + " is clothing");
    assert.equal(SHARED.isRestraintGroup(GROUPS[key]), false, key + " is not a restraint");
    assert.equal(SHARED.classifyGroup(GROUPS[key]), "clothing");
  }
  for (const key of ["arms", "feet", "mouth", "neck", "head", "vulva"]) {
    assert.equal(SHARED.isRestraintGroup(GROUPS[key]), true, key + " is a restraint/item slot");
    assert.equal(SHARED.isClothingGroup(GROUPS[key]), false, key + " is not clothing");
    assert.equal(SHARED.classifyGroup(GROUPS[key]), "restraint");
  }
  assert.equal(SHARED.isRestraintGroup(GROUPS.restrainOnly), true,
    "IsRestraint alone marks a restraint");
  assert.equal(SHARED.isClothingGroup(GROUPS.shadow), false, "EyeShadow is cosmetic");
  assert.equal(SHARED.isClothingGroup(GROUPS.decals), false, "Decals are cosmetic");
  assert.equal(SHARED.classifyGroup(GROUPS.shadow), "cosmetic");
  assert.equal(SHARED.classifyGroup(GROUPS.decals), "cosmetic");
  assert.equal(SHARED.classifyGroup(GROUPS.bodyUpper), null);

  // Item slots stay restraints even if an asset claims Clothing:true.
  const itemAsClothing = makeGroup("ItemCuffs", { Category: "Item", Clothing: true, IsRestraint: true });
  assert.equal(SHARED.isRestraintGroup(itemAsClothing), true);
  assert.equal(SHARED.isClothingGroup(itemAsClothing), false);

  const clothItem = makeItem(GROUPS.cloth);
  const armbinderItem = makeItem(GROUPS.arms, { Group: "ItemArms", Asset: { Name: "Armbinder", Group: GROUPS.arms } });
  const collarItem = makeItem(GROUPS.neck);
  const blindfoldItem = makeItem(GROUPS.head);
  const gagItem = makeItem(GROUPS.mouth);
  const vibratorItem = makeItem(GROUPS.vulva);
  const cosmeticItem = makeItem(GROUPS.shadow);
  assert.equal(SHARED.isClothingItem(clothItem), true);
  assert.equal(SHARED.isRestraintItem(clothItem), false);
  for (const restraint of [armbinderItem, collarItem, blindfoldItem, gagItem, vibratorItem]) {
    assert.equal(SHARED.isRestraintItem(restraint), true, restraint.Asset.Name + " is a restraint");
    assert.equal(SHARED.isClothingItem(restraint), false, restraint.Asset.Name + " is not clothing");
  }
  assert.equal(SHARED.isClothingItem(cosmeticItem), false);
  assert.equal(SHARED.isRestraintItem(cosmeticItem), false);
  assert.equal(SHARED.groupName(armbinderItem), "ItemArms");
});

test("snapshots capture current visible items as immutable copies with empty-outfit support", () => {
  const { SHARED, CLOTHING, RESTRAINT, POSE, context } = loadUnit();
  // Build the fixture inside the module realm so the test exercises the same
  // plain-object path as the game runtime.
  const fixture = vm.runInContext(`(() => {
    let fixtureSeq = 0;
    const group = (name, extra) => Object.assign({ Name: name, Group: name, Category: "Clothing", Clothing: false }, extra || {});
    const cloth = group("Cloth", { Clothing: true });
    const clothLower = group("ClothLower", { Clothing: true });
    const shadowGroup = group("EyeShadow", { Clothing: true });
    const bodyGroup = group("BodyUpper", { Category: "Body", Clothing: false });
    const arms = group("ItemArms", { Category: "Item", Clothing: false, IsRestraint: true });
    const item = (g, extra) => Object.assign({
      Asset: { Name: (g.Name || "Asset") + (++fixtureSeq), Group: g },
      Group: g.Name,
      Color: ["#ff00ff"],
      Property: { Option: "A" },
      Craft: { Name: "Tailored", Color: "#112233" }
    }, extra || {});
    const dress = item(cloth, { Color: ["#ffffff"], Property: { Style: "A" }, Craft: { Name: "Silk", Color: "#00ff00" } });
    const shoes = item(clothLower);
    const shadow = item(shadowGroup);
    const body = item(bodyGroup);
    const cuffs = item(arms);
    return {
      dress, shoes, shadow, body, cuffs,
      character: {
        Appearance: [body, dress, cuffs, shadow, shoes],
        ActivePose: ["BaseUpper", "BaseLower"],
        PoseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" }
      }
    };
  })()`, context);
  const { dress, shoes, shadow, body, cuffs, character } = fixture;

  const clothing = CLOTHING.capture(character);
  assert.deepEqual(plain(clothing.map(item => item.Asset.Name)), [dress.Asset.Name, shoes.Asset.Name]);
  assert.equal(clothing.some(item => item.Asset.Name === shadow.Asset.Name), false,
    "cosmetics are not part of the clothing snapshot");
  assert.equal(clothing[0].Asset, dress.Asset, "shared asset definition is referenced, not cloned");
  clothing[0].Color[0] = "#000000";
  clothing[0].Property.Style = "B";
  clothing[0].Craft.Color = "#123456";
  assert.deepEqual(plain(dress.Color), ["#ffffff"], "original Color is untouched");
  assert.deepEqual(plain(dress.Property), { Style: "A" }, "original Property is untouched");
  assert.equal(dress.Craft.Color, "#00ff00", "original Craft is untouched");

  const restraints = RESTRAINT.capture(character);
  assert.deepEqual(plain(restraints.map(item => item.Asset.Name)), [cuffs.Asset.Name]);
  restraints[0].Color[0] = "#999999";
  assert.deepEqual(plain(cuffs.Color), ["#ff00ff"]);

  assert.equal(CLOTHING.capture(undefined), null);
  assert.equal(RESTRAINT.capture(undefined), null);
  assert.equal(POSE.capture(undefined), null);
  assert.deepEqual(plain(CLOTHING.capture(makeCharacter([]))), []);
  assert.deepEqual(plain(RESTRAINT.capture(makeCharacter([]))), []);
  assert.deepEqual(plain(SHARED.captureClothing(null)), []);

  const pose = POSE.capture(makeCharacter([], ["Kneel", "BaseUpper"], { BodyLower: "Kneel", BodyUpper: "BaseUpper" }));
  assert.deepEqual(plain(pose), {
    activePose: ["Kneel", "BaseUpper"],
    poseMapping: { BodyLower: "Kneel", BodyUpper: "BaseUpper" }
  });
  assert.equal(Object.isFrozen(pose), true, "pose snapshot is frozen");
  assert.equal(Object.isFrozen(pose.activePose), true);
  assert.equal(Object.isFrozen(pose.poseMapping), true);
  character.ActivePose[0] = "Spread";
  assert.deepEqual(plain(pose.activePose), ["Kneel", "BaseUpper"],
    "pose snapshot is detached from live mutations");
});

test("composeAppearance preserves frozen clothing and restraints while keeping body and cosmetics live", () => {
  const { SHARED, CLOTHING, RESTRAINT } = loadUnit();
  const dress = makeItem(GROUPS.cloth, { Color: ["#ffffff"] });
  const shoes = makeItem(GROUPS.clothLower);
  const cuffs = makeItem(GROUPS.arms);
  const shadow = makeItem(GROUPS.shadow);
  const body = makeItem(GROUPS.bodyUpper);
  const start = makeCharacter([body, dress, cuffs, shadow, shoes]);
  const snapshot = {
    clothing: CLOTHING.capture(start),
    restraints: RESTRAINT.capture(start),
    pose: null
  };

  // Remote changes: remove dress, replace shoes with boots, add other clothing.
  const shorts = makeItem(GROUPS.clothLower, { Asset: { Name: "Shorts", Group: GROUPS.clothLower } });
  const jacket = makeItem(GROUPS.hands);
  const liveClothing = [shorts, jacket];
  const liveAppearance = [body, shadow, ...liveClothing, cuffs];

  const clothingOnly = SHARED.composeAppearance(liveAppearance, snapshot, { clothing: true, restraints: false });
  assert.deepEqual(plain(clothingOnly.map(item => item.Asset.Name)),
    [body.Asset.Name, shadow.Asset.Name, cuffs.Asset.Name, dress.Asset.Name, shoes.Asset.Name]);
  assert.equal(clothingOnly[0], body, "body layer stays live");
  assert.equal(clothingOnly[1], shadow, "cosmetic layer stays live");
  assert.equal(clothingOnly[2], cuffs, "off restraint category stays live");
  assert.equal(clothingOnly.includes(shorts), false, "live changed clothing is hidden");
  assert.equal(clothingOnly.includes(jacket), false, "new clothing is hidden");
  assert.equal(clothingOnly[3], snapshot.clothing[0], "snapshot item references are reused");

  // Repeated remote changes never overwrite the snapshot.
  const lateDress = makeItem(GROUPS.cloth, { Asset: { Name: "LatexDress", Group: GROUPS.cloth } });
  liveAppearance[2] = lateDress;
  const again = SHARED.composeAppearance(liveAppearance, snapshot, { clothing: true, restraints: false });
  assert.deepEqual(plain(again.filter(SHARED.isClothingItem).map(item => item.Asset.Name)),
    [dress.Asset.Name, shoes.Asset.Name]);

  // Both active: restraints also frozen and live restraints hidden.
  const addedCuffs = makeItem(GROUPS.arms, { Asset: { Name: "Rope", Group: GROUPS.arms } });
  const bothAppearance = [body, shadow, ...liveClothing, addedCuffs];
  const both = SHARED.composeAppearance(bothAppearance, snapshot, { clothing: true, restraints: true });
  assert.deepEqual(plain(both.map(item => item.Asset.Name)), [
    body.Asset.Name, shadow.Asset.Name,
    dress.Asset.Name, shoes.Asset.Name, cuffs.Asset.Name
  ]);
  assert.equal(both.includes(addedCuffs), false);

  // Empty snapshots hide the corresponding live category completely.
  const emptySnapshot = { clothing: [], restraints: [], pose: null };
  const naked = SHARED.composeAppearance(liveAppearance, emptySnapshot, { clothing: true, restraints: false });
  assert.deepEqual(plain(naked.map(item => item.Asset.Name)), [body.Asset.Name, shadow.Asset.Name, cuffs.Asset.Name]);
  const unbound = SHARED.composeAppearance(liveAppearance, emptySnapshot, { clothing: false, restraints: true });
  assert.deepEqual(plain(unbound.map(item => item.Asset.Name)),
    [body.Asset.Name, shadow.Asset.Name, lateDress.Asset.Name, jacket.Asset.Name],
    "with clothing live, empty restraint snapshot hides only live restraints");

  // Missing snapshots fail open to live appearance.
  const none = SHARED.composeAppearance(liveAppearance, { clothing: null, restraints: null }, {
    clothing: true, restraints: true
  });
  assert.deepEqual(plain(none.map(item => item.Asset.Name)), liveAppearance.map(item => item.Asset.Name));

  // Duplicate groups are dropped deterministically.
  const duplicateLive = [body, dress, makeItem(GROUPS.cloth, { Asset: { Name: "DressCopy", Group: GROUPS.cloth } })];
  const deduped = SHARED.composeAppearance(duplicateLive, { clothing: [], restraints: [] }, {
    clothing: false, restraints: false
  });
  assert.equal(deduped.filter(item => item.Group === "Cloth").length, 1);
});

test("module select helpers choose frozen layers only for their active option", () => {
  const { CLOTHING, RESTRAINT, SHARED } = loadUnit();
  const dress = makeItem(GROUPS.cloth);
  const newDress = makeItem(GROUPS.cloth, { Asset: { Name: "NewDress", Group: GROUPS.cloth } });
  const cuffs = makeItem(GROUPS.arms);
  const rope = makeItem(GROUPS.arms, { Asset: { Name: "Rope", Group: GROUPS.arms } });
  const live = [dress, newDress, rope];
  const clothingSnapshot = [dress];
  const restraintSnapshot = [cuffs];

  assert.equal(SHARED.snapshotReady({ clothing: clothingSnapshot, restraints: null }, { clothing: true, restraints: false }).clothing, true);
  assert.equal(SHARED.snapshotReady({ clothing: clothingSnapshot, restraints: null }, { clothing: true, restraints: false }).restraints, false);
  assert.equal(SHARED.hasActiveIllusion({ clothing: true, restraints: false }, { clothing: clothingSnapshot }), true);
  assert.equal(SHARED.hasActiveIllusion({ clothing: true, restraints: false }, { clothing: null }), false);

  const clothingItems = CLOTHING.select(live, clothingSnapshot, { clothing: true, restraints: false });
  assert.deepEqual(plain(clothingItems.map(item => item.Asset.Name)), [dress.Asset.Name]);
  const liveClothing = CLOTHING.select(live, clothingSnapshot, { clothing: false, restraints: false });
  assert.deepEqual(plain(liveClothing.map(item => item.Asset.Name)), [dress.Asset.Name, newDress.Asset.Name]);
  assert.equal(CLOTHING.canOverride({ clothing: true }, clothingSnapshot), true);
  assert.equal(CLOTHING.hasSnapshot([]), true);
  assert.equal(CLOTHING.hasSnapshot(null), false);
  assert.equal(CLOTHING.isActive({ clothing: true }), true);

  const restraintItems = RESTRAINT.select(live, restraintSnapshot, { clothing: false, restraints: true });
  assert.deepEqual(plain(restraintItems.map(item => item.Asset.Name)), [cuffs.Asset.Name]);
  const liveRestraints = RESTRAINT.select(live, restraintSnapshot, { clothing: true, restraints: false });
  assert.deepEqual(plain(liveRestraints.map(item => item.Asset.Name)), [rope.Asset.Name]);
  assert.equal(RESTRAINT.classifyAsset(cuffs), "restraint");
  assert.equal(RESTRAINT.classifyAsset({ IsRestraint: true }), "restraint");
  assert.equal(RESTRAINT.classifyAsset(dress), "clothing");
  assert.equal(RESTRAINT.classifyAsset(makeItem(GROUPS.shadow)), "cosmetic");
  assert.equal(RESTRAINT.classifyAsset(makeItem(GROUPS.bodyUpper)), null);
});

test("pose resolution freezes the apparent pose only while Restraint Perception is active", () => {
  const { POSE } = loadUnit();
  const player = makeCharacter([], ["Kneel", "BaseUpper"], { BodyLower: "Kneel", BodyUpper: "BaseUpper" });
  const poseSnapshot = POSE.capture(player);
  const snapshots = {
    clothing: [],
    restraints: [],
    pose: poseSnapshot
  };
  assert.equal(POSE.hasSnapshot(poseSnapshot), true);
  assert.equal(POSE.hasSnapshot(null), false);
  assert.equal(POSE.isFrozen(snapshots, { clothing: false, restraints: true }), true);
  assert.equal(POSE.isFrozen(snapshots, { clothing: true, restraints: false }), false);

  const frozen = POSE.resolve(player, snapshots, { clothing: false, restraints: true });
  assert.equal(frozen.frozen, true);
  assert.deepEqual(plain(frozen.activePose), ["Kneel", "BaseUpper"]);
  assert.deepEqual(plain(frozen.poseMapping), { BodyLower: "Kneel", BodyUpper: "BaseUpper" });

  const live = POSE.resolve(player, snapshots, { clothing: true, restraints: false });
  assert.equal(live.frozen, false);
  assert.deepEqual(plain(live.activePose), ["Kneel", "BaseUpper"]);

  // The real character changes pose after enable; frozen still returns old pose.
  player.ActivePose = ["AllFours", "BaseUpper"];
  assert.deepEqual(plain(POSE.resolve(player, snapshots, { clothing: false, restraints: true }).activePose),
    ["Kneel", "BaseUpper"]);
  assert.deepEqual(plain(POSE.resolve(player, snapshots, { clothing: false, restraints: false }).activePose),
    ["AllFours", "BaseUpper"]);

  // The shadow receives only shadow-local pose fields.
  const shadow = { ActivePose: ["Stand"], PoseMapping: {}, ActivePoseMapping: {} };
  const applied = POSE.shadowPose(shadow, player, snapshots, { clothing: false, restraints: true });
  assert.equal(applied.frozen, true);
  assert.deepEqual(plain(shadow.ActivePose), ["Kneel", "BaseUpper"]);
  assert.deepEqual(plain(shadow.PoseMapping), {
    BodyUpper: "BaseUpper",
    BodyLower: "Kneel"
  });
  assert.deepEqual(plain(shadow.ActivePoseMapping), {});
  assert.deepEqual(plain(player.ActivePose), ["AllFours", "BaseUpper"],
    "real character pose is never modified");
  assert.equal(typeof POSE.DEFAULT_ACTIVE_POSE, "object");
  assert.equal(Object.isFrozen(POSE.DEFAULT_ACTIVE_POSE), true);

  // No valid pose snapshot falls back to live pose.
  const unfrozen = POSE.resolve(player, { pose: null }, { clothing: false, restraints: true });
  assert.equal(unfrozen.frozen, false);
  assert.deepEqual(plain(unfrozen.activePose), ["AllFours", "BaseUpper"]);
});

test("buildSettingPrefixes keeps clothing and restraint labels apart and drops mixed labels", () => {
  const { SHARED } = loadUnit();
  const tables = [
    {
      TypedCuffs: {
        dialogPrefix: { chat: "ItemArmsCuffsSet" },
        asset: { Group: GROUPS.arms }
      },
      TypedDress: {
        dialogPrefix: { chat: "ClothDressSet" },
        asset: { Group: GROUPS.cloth }
      },
      TypedDressLong: {
        dialogPrefix: { chat: "ClothDressSetStyle" },
        asset: { Group: GROUPS.cloth }
      },
      TypedCosmetic: {
        dialogPrefix: { chat: "CosmeticSet" },
        asset: { Group: GROUPS.shadow }
      },
      TypedFunction: {
        dialogPrefix: { chat: () => "Computed" },
        asset: { Group: GROUPS.cloth }
      },
      TypedShort: {
        dialogPrefix: { chat: "Set" },
        asset: { Group: GROUPS.cloth }
      }
    },
    {
      ModularSharedCloth: {
        dialogPrefix: { chat: "SharedSetting" },
        asset: { Group: GROUPS.cloth }
      },
      ModularSharedCuffs: {
        dialogPrefix: { chat: "SharedSetting" },
        asset: { Group: GROUPS.arms }
      }
    }
  ];
  const prefixes = SHARED.buildSettingPrefixes(tables);
  const map = new Map(prefixes.map(([label, category]) => [label, category]));
  assert.equal(map.get("ItemArmsCuffsSet"), "restraint");
  assert.equal(map.get("ClothDressSet"), "clothing");
  assert.equal(map.get("ClothDressSetStyle"), "clothing");
  assert.equal(map.has("SharedSetting"), false, "shared conflicting label is left unclear");
  assert.equal(map.has("CosmeticSet"), false, "cosmetic setting labels are not hidden");
  assert.equal(map.has("Set"), false, "too-short labels are skipped");
  assert.equal(map.has("Computed"), false, "function labels are skipped");

  assert.equal(SHARED.classifyContent("ClothDressSetStyleCollar", prefixes), "clothing",
    "longest matching prefix wins");
  assert.equal(SHARED.classifyContent("ItemArmsCuffsSetElbow", prefixes), "restraint");
  assert.equal(SHARED.classifyContent("SharedSettingOption", prefixes), null);
  assert.equal(SHARED.classifyContent("UnrelatedAction", prefixes), null);
  assert.deepEqual(plain(SHARED.buildSettingPrefixes([])), []);
  const sorted = plain(prefixes.map(([label]) => label.length));
  assert.deepEqual(sorted, [...sorted].sort((a, b) => b - a), "prefixes sort longest first");
});

test("chat classification uses structured Action metadata only and preserves unclear messages", () => {
  const { SHARED } = loadUnit();
  const prefixes = [
    ["ItemArmsCuffsSet", "restraint"],
    ["ClothDressSet", "clothing"]
  ];
  const clothingAsset = { Group: GROUPS.cloth, Name: "Dress" };
  const restraintAsset = { Group: GROUPS.arms, Name: "Cuffs", IsRestraint: true };
  const itemOnlyAsset = { Group: GROUPS.mouth, Name: "Gag" };
  const cosmeticAsset = { Group: GROUPS.shadow, Name: "Makeup" };

  for (const type of ["Chat", "Whisper", "Emote", "Activity", "Hidden", "System"]) {
    assert.equal(SHARED.classifyMessageCategory({ Type: type, Content: "ChangeClothes" }, {}, prefixes), null,
      type + " messages are never classified as clothing/restraint");
  }
  assert.equal(SHARED.classifyMessageCategory(null, {}, prefixes), null);
  assert.equal(SHARED.classifyMessageCategory({ Type: "Action" }, {}, prefixes), null);

  assert.equal(SHARED.classifyMessageCategory(
    { Type: "Action", Content: "ItemChange" }, { Assets: { PrevAsset: clothingAsset } }, prefixes), "clothing");
  assert.equal(SHARED.classifyMessageCategory(
    { Type: "Action", Content: "ItemChange" }, { Assets: { NextAsset: restraintAsset } }, prefixes), "restraint");
  assert.equal(SHARED.classifyMessageCategory(
    { Type: "Action", Content: "ItemChange" }, { Assets: { NextAsset: itemOnlyAsset } }, prefixes), "restraint",
    "Category Item alone is a restraint slot even without IsRestraint");
  assert.equal(SHARED.classifyMessageCategory(
    { Type: "Action", Content: "ItemChange" },
    { Assets: { PrevAsset: clothingAsset, NextAsset: restraintAsset } }, prefixes), "mixed");
  assert.equal(SHARED.classifyMessageCategory(
    { Type: "Action", Content: "ItemChange" }, { Assets: { PrevAsset: cosmeticAsset } }, prefixes), null,
    "cosmetic-only assets are preserved");

  assert.equal(SHARED.classifyMessageCategory(
    { Type: "Action" }, { FocusGroup: GROUPS.cloth }, prefixes), "clothing");
  assert.equal(SHARED.classifyMessageCategory(
    { Type: "Action" }, { FocusGroup: GROUPS.arms }, prefixes), "restraint");
  assert.equal(SHARED.classifyMessageCategory(
    { Type: "Action" }, { FocusGroup: GROUPS.shadow }, prefixes), null);
  assert.equal(SHARED.classifyMessageCategory(
    { Type: "Action" }, { FocusGroup: GROUPS.bodyUpper }, prefixes), null);
  assert.equal(SHARED.classifyMessageCategory(
    { Type: "Action", Content: "ClothDressSetStyle" }, { FocusGroup: GROUPS.shadow }, prefixes), null,
    "a cosmetic focus group is not overridden by a text fallback");

  assert.equal(SHARED.classifyMessageCategory(
    { Type: "Action" }, { Groups: { SourceCharacter: [GROUPS.arms] } }, prefixes), "restraint");
  assert.equal(SHARED.classifyMessageCategory(
    { Type: "Action", Content: "ChangeClothes" }, {}, prefixes), "clothing");
  assert.equal(SHARED.classifyMessageCategory(
    { Type: "Action", Content: "ItemArmsCuffsSetElbow" }, {}, prefixes), "restraint");
  assert.equal(SHARED.classifyMessageCategory(
    { Type: "Action", Content: "ClothDressSetStyleB" }, {}, prefixes), "clothing");
  assert.equal(SHARED.classifyMessageCategory(
    { Type: "Action", Content: "UnknownCustomAction" }, {}, prefixes), null);
});

test("target detection and suppression respect the active options and never suppress self or unrelated chat", () => {
  const { SHARED } = loadUnit();
  const player = 1001;
  const other = 2002;
  const prefixes = [["ItemArmsCuffsSet", "restraint"], ["ClothDressSet", "clothing"]];
  const options = { playerMemberNumber: player, settingPrefixes: prefixes };
  const clothingMessage = (dict, sender = other) => ({
    Type: "Action", Content: "ItemChange", Sender: sender,
    Dictionary: dict || []
  });
  const clothingMeta = { Assets: { NextAsset: { Group: GROUPS.cloth } }, TargetMemberNumber: player };
  const restraintMeta = { Assets: { NextAsset: { Group: GROUPS.arms } }, TargetMemberNumber: player };

  assert.equal(SHARED.messageTargetsPlayer(clothingMessage(), { TargetMemberNumber: player }, player), true);
  assert.equal(SHARED.messageTargetsPlayer(clothingMessage(), { TargetMemberNumber: other }, player), false);
  assert.equal(SHARED.messageTargetsPlayer(clothingMessage(), { TargetCharacter: { MemberNumber: player } }, player), true);
  assert.equal(SHARED.messageTargetsPlayer(clothingMessage(), { TargetCharacter: player }, player), true);
  assert.equal(SHARED.messageTargetsPlayer({
    Type: "Action", Sender: other,
    Dictionary: [{ Tag: "DestinationCharacter", MemberNumber: player }]
  }, {}, player), true, "dictionary destination target fallback works");
  assert.equal(SHARED.messageTargetsPlayer({
    Type: "Action", Sender: other,
    Dictionary: [{ Tag: "TargetCharacter", MemberNumber: player }]
  }, {}, player), true, "dictionary target fallback works");
  assert.equal(SHARED.messageTargetsPlayer({
    Type: "Action", Sender: other,
    Dictionary: [{ Tag: "DestinationCharacter", MemberNumber: other }]
  }, {}, player), false);
  assert.equal(SHARED.messageTargetsPlayer(clothingMessage([], player), clothingMeta, player), false,
    "messages sent by the player themselves are not remote changes");
  assert.equal(SHARED.messageTargetsPlayer(clothingMessage(), {}, player), false,
    "messages without a target are not assumed to target the player");
  assert.equal(SHARED.messageTargetsPlayer(clothingMessage(), clothingMeta, 0), false);

  assert.equal(SHARED.shouldSuppressMessage(clothingMessage(), clothingMeta, { clothing: true, restraints: false }, options), true);
  assert.equal(SHARED.shouldSuppressMessage(clothingMessage(), clothingMeta, { clothing: false, restraints: true }, options), false);
  assert.equal(SHARED.shouldSuppressMessage(clothingMessage(), restraintMeta, { clothing: true, restraints: false }, options), false);
  assert.equal(SHARED.shouldSuppressMessage(clothingMessage(), restraintMeta, { clothing: false, restraints: true }, options), true);
  assert.equal(SHARED.shouldSuppressMessage(clothingMessage(), restraintMeta, { clothing: true, restraints: true }, options), true);
  assert.equal(SHARED.shouldSuppressMessage(clothingMessage(), restraintMeta, { clothing: false, restraints: false }, options), false);

  const mixedMeta = { Assets: { PrevAsset: { Group: GROUPS.cloth }, NextAsset: { Group: GROUPS.arms } }, TargetMemberNumber: player };
  assert.equal(SHARED.shouldSuppressMessage(clothingMessage(), mixedMeta, { clothing: true, restraints: false }, options), false);
  assert.equal(SHARED.shouldSuppressMessage(clothingMessage(), mixedMeta, { clothing: false, restraints: true }, options), false);
  assert.equal(SHARED.shouldSuppressMessage(clothingMessage(), mixedMeta, { clothing: true, restraints: true }, options), true,
    "mixed messages are hidden only when both categories are hidden");

  assert.equal(SHARED.shouldSuppressMessage(
    { Type: "Action", Content: "ItemChange", Sender: player, Dictionary: [] }, clothingMeta,
    { clothing: true, restraints: true }, options), false, "own action stays visible");
  assert.equal(SHARED.shouldSuppressMessage(
    { Type: "Chat", Content: "hello", Sender: other, Dictionary: [] }, clothingMeta,
    { clothing: true, restraints: true }, options), false, "chat stays visible");
  assert.equal(SHARED.shouldSuppressMessage(
    { Type: "Whisper", Content: "ClothDressSetStyle", Sender: other, Dictionary: [] }, clothingMeta,
    { clothing: true, restraints: true }, options), false, "whispers stay visible");
  assert.equal(SHARED.shouldSuppressMessage(
    { Type: "Emote", Content: "waves", Sender: other, Dictionary: [] }, clothingMeta,
    { clothing: true, restraints: true }, options), false, "emotes stay visible");
  assert.equal(SHARED.shouldSuppressMessage(
    { Type: "Action", Content: "UnknownCustomAction", Sender: other, Dictionary: [] }, {},
    { clothing: true, restraints: true }, options), false, "unclear Action messages stay visible");
  assert.equal(SHARED.shouldSuppressMessage(
    { Type: "Action", Content: "ItemChange", Sender: other, Dictionary: [] },
    { Assets: { NextAsset: { Group: GROUPS.cloth } }, TargetMemberNumber: other },
    { clothing: true, restraints: true }, options), false, "changes to other characters stay visible");
});

function loadChatEnv(extra = {}) {
  const window = {
    console: silentConsole,
    ChatRoomMessageHandlers: [],
    Player: { MemberNumber: 1001 },
    ...extra
  };
  window.window = window;
  window.ChatRoomMessageHandlers = window.ChatRoomMessageHandlers || [];
  window.ChatRoomRegisterMessageHandler = extra.register || (handler => {
    window.ChatRoomMessageHandlers.push(handler);
  });
  const context = vm.createContext({ window, console: silentConsole });
  vm.runInContext(read("Features/Perception-Shared.js"), context, { filename: "Features/Perception-Shared.js" });
  vm.runInContext(read("Features/Perception-Chat.js"), context, { filename: "Features/Perception-Chat.js" });
  return { window, context, chat: window.PuppetClientPerceptionChat };
}

function runHandlers(window, data, metadata) {
  const handlers = [...window.ChatRoomMessageHandlers].sort((a, b) => a.Priority - b.Priority);
  for (const handler of handlers) {
    const result = handler.Callback(data, {}, String(data.Content), metadata);
    if (result === true) return true;
  }
  return false;
}

test("chat filter registers lazily at priority 320, removes only its own handler and fails open", () => {
  const otherHandler = { Description: "Other mod", Priority: 100, Callback: () => false };
  const env = loadChatEnv();
  env.window.ChatRoomMessageHandlers.push(otherHandler);
  assert.equal(env.chat.PRIORITY, 320);
  const filter = env.chat.create({ root: env.window });
  assert.equal(env.window.ChatRoomMessageHandlers.length, 1, "no handler before activation");

  const clothingAction = {
    Type: "Action", Content: "ItemChange", Sender: 2002,
    Dictionary: [{ Tag: "DestinationCharacter", MemberNumber: 1001 }]
  };
  const clothingMeta = { Assets: { NextAsset: { Group: GROUPS.cloth } }, TargetMemberNumber: 1001 };
  const restraintAction = {
    Type: "Action", Content: "ItemChange", Sender: 2002,
    Dictionary: [{ Tag: "DestinationCharacter", MemberNumber: 1001 }]
  };
  const restraintMeta = { Assets: { NextAsset: { Group: GROUPS.arms } }, TargetMemberNumber: 1001 };

  filter.apply({ clothing: false, restraints: false });
  assert.equal(env.chat.create({ root: env.window }).isRegistered(), false);
  assert.equal(env.window.ChatRoomMessageHandlers.length, 1, "inactive apply installs nothing");
  assert.equal(runHandlers(env.window, clothingAction, clothingMeta), false);

  filter.apply({ clothing: true, restraints: false });
  assert.equal(env.window.ChatRoomMessageHandlers.length, 2, "one handler registered");
  const registered = env.window.ChatRoomMessageHandlers.find(h => h !== otherHandler);
  assert.ok(registered);
  assert.equal(registered.Priority, 320);
  assert.equal(typeof registered.Callback, "function");
  assert.equal(runHandlers(env.window, clothingAction, clothingMeta), true);
  assert.equal(runHandlers(env.window, restraintAction, restraintMeta), false);
  assert.equal(runHandlers(env.window, {
    Type: "Chat", Content: "hello", Sender: 2002, Dictionary: []
  }, clothingMeta), false, "non-Action chat stays visible");
  assert.equal(runHandlers(env.window, clothingAction, { ...clothingMeta, TargetMemberNumber: 2002 }), false);

  filter.apply({ clothing: true, restraints: false });
  filter.apply({ clothing: true, restraints: true });
  assert.equal(env.window.ChatRoomMessageHandlers.filter(h => h !== otherHandler).length, 1,
    "repeated applies never duplicate the handler");
  assert.equal(runHandlers(env.window, restraintAction, restraintMeta), true);

  filter.apply({ clothing: false, restraints: false });
  assert.deepEqual(env.window.ChatRoomMessageHandlers, [otherHandler],
    "disabling removes only Perception's exact handler");
  assert.equal(runHandlers(env.window, clothingAction, clothingMeta), false);

  filter.apply({ clothing: true, restraints: true });
  assert.equal(env.window.ChatRoomMessageHandlers.length, 2);
  filter.destroy();
  assert.deepEqual(env.window.ChatRoomMessageHandlers, [otherHandler],
    "destroy removes the handler cleanly");
  assert.doesNotThrow(() => filter.apply({ clothing: true, restraints: true }), "apply after destroy is inert");
  assert.equal(env.window.ChatRoomMessageHandlers.length, 1);
  assert.doesNotThrow(() => filter.destroy(), "destroy is idempotent");

  // Setting labels from BC lookup tables are used when no asset metadata exists.
  const tableEnv = loadChatEnv({
    TypedItemDataLookup: {
      Cuffs: { dialogPrefix: { chat: "ItemArmsCuffsSet" }, asset: { Group: GROUPS.arms } }
    }
  });
  const withTables = tableEnv.chat.create({ root: tableEnv.window });
  withTables.apply({ clothing: false, restraints: true });
  const settingAction = {
    Type: "Action", Content: "ItemArmsCuffsSetElbow", Sender: 2002,
    Dictionary: [{ Tag: "DestinationCharacter", MemberNumber: 1001 }]
  };
  assert.equal(runHandlers(tableEnv.window, settingAction, {}), true);
  assert.equal(runHandlers(tableEnv.window, { ...settingAction, Content: "ClothDressSetStyle" }, {}), false);
  withTables.destroy();

  // Bugs and missing APIs fail open.
  const brokenEnv = loadChatEnv();
  const throwingPlayer = {};
  Object.defineProperty(brokenEnv.window, "Player", {
    configurable: true,
    get() { throw new Error("player unavailable"); }
  });
  const brokenFilter = brokenEnv.chat.create({ root: brokenEnv.window });
  brokenFilter.apply({ clothing: true, restraints: true });
  assert.equal(runHandlers(brokenEnv.window, clothingAction, clothingMeta), false,
    "handler errors preserve the message");
  brokenFilter.destroy();

  const noApiEnv = {
    console: silentConsole,
    window: { console: silentConsole, Player: { MemberNumber: 1001 } }
  };
  noApiEnv.window.window = noApiEnv.window;
  const noApiContext = vm.createContext({ window: noApiEnv.window, console: silentConsole });
  vm.runInContext(read("Features/Perception-Shared.js"), noApiContext, { filename: "Features/Perception-Shared.js" });
  vm.runInContext(read("Features/Perception-Chat.js"), noApiContext, { filename: "Features/Perception-Chat.js" });
  const missingApi = noApiEnv.window.PuppetClientPerceptionChat.create({ root: noApiEnv.window });
  assert.doesNotThrow(() => missingApi.apply({ clothing: true, restraints: true }));
  assert.equal(missingApi.isRegistered(), false);
  assert.doesNotThrow(() => missingApi.destroy());
});
