"use strict";

// Additional regression coverage for existing Perception behaviour (Task 44
// Agent 4): restraint slot variants and clone isolation, independent frozen
// snapshots including already-restrained baselines and frozen vertical pose
// data, system-message classification boundaries, no delivery/network/state
// mutation by the pure runtime modules, and ambiguous setting labels failing
// open. Complements Tests/Perception.test.js and PerceptionExecutor.test.js.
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
  eyeShadow: makeGroup("EyeShadow", { Clothing: true }),
  bodyUpper: makeGroup("BodyUpper", { Category: "Body", Clothing: false }),
  arms: makeGroup("ItemArms", { Category: "Item", Clothing: false, IsRestraint: true }),
  feet: makeGroup("ItemFeet", { Category: "Item", Clothing: false, IsRestraint: true }),
  mouth: makeGroup("ItemMouth", { Category: "Item", Clothing: false }),
  neckRestraints: makeGroup("ItemNeckRestraints", { Category: "Item", Clothing: false }),
  head: makeGroup("ItemHead", { Category: "Item", Clothing: false }),
  misc: makeGroup("ItemMisc", { Category: "Item", Clothing: false }),
  devices: makeGroup("ItemDevices", { Category: "Item", Clothing: false })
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

test("restraint snapshots cover cuffs, gags, collars, blindfolds, locks and devices while excluding clothing, cosmetics and body", () => {
  const { SHARED, CLOTHING, RESTRAINT } = loadUnit();
  const body = makeItem(GROUPS.bodyUpper);
  const makeup = makeItem(GROUPS.eyeShadow, { Property: { Shadow: "B" } });
  const dress = makeItem(GROUPS.cloth, { Color: ["#ffffff"], Property: { Style: "A" } });
  const boots = makeItem(GROUPS.clothLower);
  const cuffs = makeItem(GROUPS.arms, { Property: { Locked: false, Size: "M" } });
  const gag = makeItem(GROUPS.mouth, { Property: { GagType: "Ball" } });
  const collar = makeItem(GROUPS.neckRestraints, { Property: { Locked: false } });
  const blindfold = makeItem(GROUPS.head, { Property: { Covered: true } });
  const lock = makeItem(GROUPS.misc, {
    Asset: { Name: "ExclusiveLock", Group: GROUPS.misc },
    Property: { LockType: "Exclusive", Combination: "1234" },
    Craft: { Name: "LockCraft", Color: "#445566" }
  });
  const character = makeCharacter([body, dress, boots, makeup, cuffs, gag, collar, blindfold, lock]);

  const clothing = CLOTHING.capture(character);
  assert.deepEqual(plain(clothing.map(item => item.Asset.Name)), [dress.Asset.Name, boots.Asset.Name]);
  assert.equal(clothing.some(item => item.Asset.Name === makeup.Asset.Name), false,
    "cosmetics never enter the clothing snapshot");

  const restraints = RESTRAINT.capture(character);
  assert.deepEqual(plain(restraints.map(item => item.Asset.Name)),
    [cuffs.Asset.Name, gag.Asset.Name, collar.Asset.Name, blindfold.Asset.Name, lock.Asset.Name]);
  for (const item of [cuffs, gag, collar, blindfold, lock, boots]) {
    assert.equal(RESTRAINT.classifyAsset(item), item === boots ? "clothing" : "restraint");
  }
  assert.equal(RESTRAINT.classifyAsset(gag.Asset.Group), "restraint");
  assert.equal(RESTRAINT.classifyAsset(gag.Asset), "restraint");
  assert.equal(RESTRAINT.classifyAsset(makeup), "cosmetic");
  assert.equal(RESTRAINT.classifyAsset(body), null);

  // Deep clone isolation for every restraint variant, including lock crafts.
  cuffs.Property.Locked = true;
  cuffs.Property.Size = "L";
  cuffs.Color[0] = "#000000";
  lock.Property.Combination = "9999";
  lock.Craft.Color = "#000000";
  assert.deepEqual(plain(restraints[0].Property), { Locked: false, Size: "M" },
    "mutating the live cuffs never alters the frozen snapshot");
  assert.deepEqual(plain(restraints[0].Color), ["#ff00ff"]);
  assert.deepEqual(plain(restraints[4].Property), { LockType: "Exclusive", Combination: "1234" },
    "mutating the live lock never alters the frozen snapshot");
  assert.equal(restraints[4].Craft.Color, "#445566");
  restraints[1].Property.GagType = "Panel";
  assert.equal(gag.Property.GagType, "Ball", "mutating the snapshot never alters the live gag");

  // Later remote replacement/addition of restraints stays hidden behind the
  // snapshot while every live restraint is excluded from the shadow.
  const armbinder = makeItem(GROUPS.arms, { Asset: { Name: "Armbinder", Group: GROUPS.arms } });
  const legRope = makeItem(GROUPS.feet, { Asset: { Name: "LegRope", Group: GROUPS.feet } });
  const device = makeItem(GROUPS.devices, { Asset: { Name: "Kennel", Group: GROUPS.devices } });
  const liveAppearance = [body, makeup, dress, boots, armbinder, legRope, device];
  const frozenOnly = SHARED.composeAppearance(liveAppearance, {
    clothing: null, restraints
  }, { clothing: false, restraints: true });
  const names = frozenOnly.map(item => item.Asset.Name);
  for (const hidden of [armbinder, legRope, device]) {
    assert.equal(names.includes(hidden.Asset.Name), false, "later restraint is hidden");
  }
  for (const frozen of restraints) {
    assert.equal(names.includes(frozen.Asset.Name), true, "pre-existing restraint remains visible");
  }
  assert.equal(names.includes(dress.Asset.Name), true, "clothing stays live when only restraints are hidden");
  assert.equal(frozenOnly.includes(makeup), true, "cosmetics stay live");

  const allLive = SHARED.composeAppearance(liveAppearance, {
    clothing: null, restraints
  }, { clothing: false, restraints: false });
  assert.equal(allLive.some(item => item.Asset.Name === armbinder.Asset.Name), true);
  assert.equal(allLive.some(item => item.Asset.Name === device.Asset.Name), true);
  assert.equal(allLive.some(item => item.Asset.Name === cuffs.Asset.Name), false);
});

test("enabling while already restrained freezes the visible baseline and independent releases preserve each snapshot", () => {
  const { SHARED, CLOTHING, RESTRAINT, POSE } = loadUnit();
  const body = makeItem(GROUPS.bodyUpper);
  const makeup = makeItem(GROUPS.eyeShadow);
  const dress = makeItem(GROUPS.cloth, { Asset: { Name: "BaselineDress", Group: GROUPS.cloth } });
  const shoes = makeItem(GROUPS.clothLower, { Asset: { Name: "BaselineShoes", Group: GROUPS.clothLower } });
  const cuffs = makeItem(GROUPS.arms, { Asset: { Name: "Cuffs", Group: GROUPS.arms } });
  const player = makeCharacter([body, makeup, dress, shoes, cuffs]);
  player.HeightModifier = 0;
  player.HeightRatio = 0.8;
  player.HeightRatioProportion = 0.5;

  // Baseline captured at false -> true while already wearing restraints.
  const snapshots = {
    clothing: CLOTHING.capture(player),
    restraints: RESTRAINT.capture(player),
    pose: POSE.capture(player)
  };
  assert.deepEqual(plain(snapshots.clothing.map(item => item.Asset.Name)),
    ["BaselineDress", "BaselineShoes"]);
  assert.deepEqual(plain(snapshots.restraints.map(item => item.Asset.Name)), ["Cuffs"]);
  assert.deepEqual(plain(snapshots.pose), {
    activePose: ["BaseUpper", "BaseLower"],
    poseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
    heightModifier: 0,
    heightRatio: 0.8,
    heightRatioProportion: 0.5
  });

  // Subsequent real changes on the character (new outfit, removed cuffs, new
  // forced restraints and a forced hogtie with lower vertical position).
  const latex = makeItem(GROUPS.cloth, { Asset: { Name: "LatexDress", Group: GROUPS.cloth } });
  const gloves = makeItem(GROUPS.hands, { Asset: { Name: "Gloves", Group: GROUPS.hands } });
  const armbinder = makeItem(GROUPS.arms, { Asset: { Name: "Armbinder", Group: GROUPS.arms } });
  const legRope = makeItem(GROUPS.feet, { Asset: { Name: "LegRope", Group: GROUPS.feet } });
  player.Appearance = [body, makeup, latex, gloves, armbinder, legRope];
  player.ActivePose = ["Hogtied"];
  player.PoseMapping = { BodyFull: "Hogtied" };
  player.HeightModifier = -575;
  player.HeightRatio = 0.8;
  player.HeightRatioProportion = 1;

  const namesOf = list => plain(list.map(item => item.Asset.Name));
  const clothingOnly = SHARED.composeAppearance(player.Appearance, snapshots, {
    clothing: true, restraints: false
  });
  assert.deepEqual(namesOf(clothingOnly),
    [body.Asset.Name, makeup.Asset.Name, "Armbinder", "LegRope", "BaselineDress", "BaselineShoes"],
    "clothing-only keeps live restraints and body/cosmetics and appends the frozen outfit");
  assert.equal(namesOf(clothingOnly).includes("BaselineDress"), true, "clothing snapshot is hidden");
  assert.equal(namesOf(clothingOnly).includes("BaselineShoes"), true);
  assert.equal(namesOf(clothingOnly).includes("LatexDress"), false);
  assert.equal(namesOf(clothingOnly).includes("Gloves"), false);
  assert.equal(namesOf(clothingOnly).includes("Armbinder"), true,
    "live restraints stay visible while Restraint Perception is off");
  assert.equal(namesOf(clothingOnly).includes("LegRope"), true);

  const restraintsOnly = SHARED.composeAppearance(player.Appearance, snapshots, {
    clothing: false, restraints: true
  });
  assert.equal(namesOf(restraintsOnly).includes("LatexDress"), true, "live clothing stays visible");
  assert.equal(namesOf(restraintsOnly).includes("Gloves"), true);
  assert.equal(namesOf(restraintsOnly).includes("Cuffs"), true, "pre-existing restraint stays frozen visible");
  assert.equal(namesOf(restraintsOnly).includes("Armbinder"), false);
  assert.equal(namesOf(restraintsOnly).includes("LegRope"), false);
  assert.equal(namesOf(restraintsOnly).includes("BaselineDress"), false);

  const both = SHARED.composeAppearance(player.Appearance, snapshots, {
    clothing: true, restraints: true
  });
  assert.equal(namesOf(both).includes("BaselineDress"), true);
  assert.equal(namesOf(both).includes("Cuffs"), true);
  for (const hidden of ["LatexDress", "Gloves", "Armbinder", "LegRope"]) {
    assert.equal(namesOf(both).includes(hidden), false, hidden + " is hidden when both options are active");
  }

  // Frozen pose and vertical baseline survive the real forced hogtie.
  const frozen = POSE.resolve(player, snapshots, { clothing: false, restraints: true });
  assert.equal(frozen.frozen, true);
  assert.deepEqual(plain(frozen.activePose), ["BaseUpper", "BaseLower"]);
  assert.deepEqual(plain(frozen.poseMapping), { BodyUpper: "BaseUpper", BodyLower: "BaseLower" });
  assert.equal(frozen.heightModifier, 0);
  assert.equal(frozen.heightRatio, 0.8);
  assert.equal(frozen.heightRatioProportion, 0.5);

  const shadow = {
    ActivePose: ["Stand"], PoseMapping: {}, ActivePoseMapping: {},
    HeightModifier: -575, HeightRatio: 1, HeightRatioProportion: 1
  };
  const applied = POSE.shadowPose(shadow, player, snapshots, { clothing: false, restraints: true });
  assert.equal(applied.frozen, true);
  assert.deepEqual(plain(shadow.ActivePose), ["BaseUpper", "BaseLower"]);
  assert.deepEqual(plain(shadow.PoseMapping), {
    BodyUpper: "BaseUpper", BodyLower: "BaseLower"
  });
  assert.equal(shadow.HeightModifier, 0, "shadow keeps the previous standing height modifier");
  assert.equal(shadow.HeightRatio, 0.8);
  assert.equal(shadow.HeightRatioProportion, 0.5);

  // The real character stays untouched and its forced state shows when the
  // restraint option is off or when both options are released.
  assert.deepEqual(plain(player.ActivePose), ["Hogtied"]);
  assert.deepEqual(plain(player.PoseMapping), { BodyFull: "Hogtied" });
  assert.equal(player.HeightModifier, -575);
  const live = POSE.resolve(player, snapshots, { clothing: true, restraints: false });
  assert.equal(live.frozen, false);
  assert.deepEqual(plain(live.activePose), ["Hogtied"]);

  // Releasing only Restraint Perception reveals the real current restraint
  // layers while the clothing snapshot remains active.
  const releasedRestraints = SHARED.composeAppearance(player.Appearance, {
    clothing: snapshots.clothing, restraints: null, pose: null
  }, { clothing: true, restraints: false });
  assert.equal(namesOf(releasedRestraints).includes("LatexDress"), false,
    "clothing snapshot still hides the new dress");
  assert.equal(namesOf(releasedRestraints).includes("BaselineDress"), true);
  assert.equal(namesOf(releasedRestraints).includes("Armbinder"), true,
    "real restraints return immediately when restraint option is off");
  assert.equal(namesOf(releasedRestraints).includes("LegRope"), true);
  assert.equal(namesOf(releasedRestraints).includes("Cuffs"), false);
});

test("system classification handles collar, gag, blindfold, lock and mixed changes without changing delivery", () => {
  const { SHARED } = loadUnit();
  const player = 1001;
  const other = 2002;
  const prefixes = SHARED.buildSettingPrefixes({
    Cuffs: { dialogPrefix: { chat: "ItemArmsCuffsSet" }, asset: { Group: GROUPS.arms } },
    Collar: { dialogPrefix: { chat: "ItemNeckRestraintsSet" }, asset: { Group: GROUPS.neckRestraints } },
    Dress: { dialogPrefix: { chat: "ClothDressSet" }, asset: { Group: GROUPS.cloth } },
    SharedA: { dialogPrefix: { chat: "SharedSetting" }, asset: { Group: GROUPS.cloth } },
    SharedB: { dialogPrefix: { chat: "SharedSetting" }, asset: { Group: GROUPS.mouth } }
  });
  const options = { playerMemberNumber: player, settingPrefixes: prefixes };
  const action = (content, extra = {}) => ({
    Type: "Action", Content: content, Sender: other, Dictionary: [], ...extra
  });
  const check = (data, metadata, state) => SHARED.shouldSuppressMessage(data, metadata, state, options);

  const lockMeta = {
    TargetMemberNumber: player,
    FocusGroup: GROUPS.neckRestraints,
    Assets: { PrevAsset: { Group: GROUPS.neckRestraints }, NextAsset: { Group: GROUPS.misc } }
  };
  assert.equal(check(action("ActionAddLock"), lockMeta, { clothing: false, restraints: true }), true);
  assert.equal(check(action("ActionUnlock"), lockMeta, { clothing: false, restraints: true }), true,
    "unlock messages on a collar are suppressed as restraint changes");
  assert.equal(check(action("ActionAddLock"), lockMeta, { clothing: true, restraints: false }), false,
    "restraint locks stay visible while only Clothing Perception is active");
  assert.equal(check(action("ActionAddLock"), { ...lockMeta, TargetMemberNumber: other },
    { clothing: true, restraints: true }), false, "other characters' restraint changes stay visible");
  assert.equal(check(action("ActionAddLock", { Sender: player }), lockMeta,
    { clothing: true, restraints: true }), false, "own lock actions stay visible");

  const variants = [
    ["gag", { Assets: { NextAsset: { Group: GROUPS.mouth } } }],
    ["blindfold", { Assets: { NextAsset: { Group: GROUPS.head } } }],
    ["lock", { Assets: { PrevAsset: { IsRestraint: true }, NextAsset: { Group: GROUPS.misc } } }],
    ["device", { Assets: { NextAsset: { Group: GROUPS.devices } } }],
    ["collar FocusGroup only", { FocusGroup: GROUPS.neckRestraints }]
  ];
  for (const [label, extraMeta] of variants) {
    const metadata = { TargetMemberNumber: player, ...extraMeta };
    assert.equal(SHARED.classifyMessageCategory(action("ItemChange"), metadata, prefixes), "restraint",
      label + " assets/groups classify as restraint");
    assert.equal(check(action("ItemChange"), metadata, { clothing: false, restraints: true }), true,
      label + " system message is hidden when restraints are concealed");
    assert.equal(check(action("ItemChange"), metadata, { clothing: true, restraints: false }), false,
      label + " message is preserved when only clothing is concealed");
  }

  const mixedMeta = {
    TargetMemberNumber: player,
    Assets: { PrevAsset: { Group: GROUPS.cloth }, NextAsset: { Group: GROUPS.arms } }
  };
  assert.equal(check(action("ItemChange"), mixedMeta, { clothing: true, restraints: false }), false);
  assert.equal(check(action("ItemChange"), mixedMeta, { clothing: false, restraints: true }), false);
  assert.equal(check(action("ItemChange"), mixedMeta, { clothing: true, restraints: true }), true,
    "mixed clothing+restraint changes are hidden only when both matching options are active");

  // Extended-item setting labels act only as a fallback when metadata is absent.
  const dictTarget = { Type: "Action", Content: "ItemNeckRestraintsSetTight", Sender: other,
    Dictionary: [{ Tag: "DestinationCharacter", MemberNumber: player }] };
  assert.equal(check(dictTarget, {}, { clothing: false, restraints: true }), true);
  assert.equal(check(dictTarget, {}, { clothing: true, restraints: false }), false);
  assert.equal(check({ ...dictTarget, Content: "ClothDressSetStyleB" }, {}, { clothing: true, restraints: false }), true);
  assert.equal(check({ ...dictTarget, Content: "SharedSettingOption" }, {}, { clothing: true, restraints: true }), false,
    "ambiguous shared labels stay visible");

  for (const type of ["Chat", "Whisper", "Emote", "Activity", "Hidden", "ServerMessage"]) {
    const data = { ...action("ItemChange"), Type: type };
    assert.equal(check(data, lockMeta, { clothing: true, restraints: true }), false,
      type + " messages are never filtered");
  }
  assert.equal(check(action("ActionUse"), { FocusGroup: GROUPS.eyeShadow, TargetMemberNumber: player },
    { clothing: true, restraints: true }), false, "cosmetic changes stay visible");
  assert.equal(check(action("ItemChange"), { TargetMemberNumber: player },
    { clothing: true, restraints: true }), false, "unclassified changes stay visible");

  // Runtime modules must not send network messages, write storage or install
  // timers/observers themselves; classification is purely local filtering.
  const featuresDir = path.join(root, "Features");
  const runtimeFiles = fs.readdirSync(featuresDir)
    .filter(name => /^Perception-.*\.js$/.test(name))
    .map(name => "Features/" + name)
    .concat(["Features/Executors/Perception.js"]);
  assert.ok(runtimeFiles.some(file => file.endsWith("Perception-Shared.js")));
  assert.ok(runtimeFiles.some(file => file.endsWith("Perception-Chat.js")));
  const forbidden = /\b(?:ServerSend|ChatRoomChat|ChatRoomSendChat|fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|indexedDB|ServerPlayerExtensionSettingsSync|ExtensionSettings|setTimeout|setInterval|setImmediate|MutationObserver|ResizeObserver|requestAnimationFrame|eval|Function)\b/;
  for (const file of runtimeFiles) {
    const source = read(file)
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:\\])\/\/[^\n]*/g, "$1");
    assert.equal(forbidden.test(source), false,
      file + " must not use network, storage, timer, observer or eval APIs");
  }
});

test("snapshot, pose and filter helpers never mutate live objects and ambiguous prefixes fail open", () => {
  const { SHARED, CLOTHING, RESTRAINT, POSE } = loadUnit();
  const dress = makeItem(GROUPS.cloth, { Color: ["#ffffff"], Property: { Style: "A" }, Craft: { Name: "Silk", Color: "#00ff00" } });
  const cuffs = makeItem(GROUPS.arms, { Color: ["#abcdef"], Property: { Size: "S" }, Craft: { Name: "Iron", Color: "#111111" } });
  const makeup = makeItem(GROUPS.eyeShadow, { Property: { Shadow: "C" } });
  const body = makeItem(GROUPS.bodyUpper);
  const appearance = [body, makeup, dress, cuffs];
  const player = makeCharacter(appearance, ["Kneel", "BaseUpper"], { BodyLower: "Kneel", BodyUpper: "BaseUpper" });
  player.HeightModifier = -250;
  player.HeightRatio = 0.8;
  player.HeightRatioProportion = 0.5;
  const beforeCharacter = {
    appearanceLength: appearance.length,
    names: appearance.map(item => item.Asset.Name),
    itemRefs: appearance.slice(),
    dress: plain(dress),
    cuffs: plain(cuffs),
    activePose: plain(player.ActivePose),
    poseMapping: plain(player.PoseMapping),
    heightModifier: player.HeightModifier,
    heightRatio: player.HeightRatio,
    heightRatioProportion: player.HeightRatioProportion
  };

  const clothing = CLOTHING.capture(player);
  const restraints = RESTRAINT.capture(player);
  const pose = POSE.capture(player);
  const state = { clothing: true, restraints: true };
  const snapshots = { clothing, restraints, pose };
  const composed = SHARED.composeAppearance(appearance, snapshots, state);
  const liveSnapshot = { clothing: null, restraints: null, pose: null };
  const composedLive = SHARED.composeAppearance(appearance, liveSnapshot, state);
  const selectedClothing = CLOTHING.select(appearance, clothing, state);
  const selectedRestraints = RESTRAINT.select(appearance, restraints, state);
  const resolvedFrozen = POSE.resolve(player, snapshots, state);
  const resolvedLive = POSE.resolve(player, snapshots, { clothing: true, restraints: false });
  const shadow = { ActivePose: ["Stand"], PoseMapping: {}, ActivePoseMapping: {}, HeightModifier: 0, HeightRatio: 1, HeightRatioProportion: 1 };
  POSE.shadowPose(shadow, player, snapshots, state);

  assert.deepEqual(appearance.map(item => item.Asset.Name), beforeCharacter.names);
  assert.equal(appearance.length, beforeCharacter.appearanceLength);
  for (let index = 0; index < appearance.length; index += 1) {
    assert.equal(appearance[index], beforeCharacter.itemRefs[index], "live item references stay in place");
  }
  assert.deepEqual(plain(dress), beforeCharacter.dress, "live clothing item is untouched");
  assert.deepEqual(plain(cuffs), beforeCharacter.cuffs, "live restraint item is untouched");
  assert.deepEqual(plain(player.ActivePose), beforeCharacter.activePose);
  assert.deepEqual(plain(player.PoseMapping), beforeCharacter.poseMapping);
  assert.equal(player.HeightModifier, beforeCharacter.heightModifier);
  assert.equal(player.HeightRatio, beforeCharacter.heightRatio);
  assert.equal(player.HeightRatioProportion, beforeCharacter.heightRatioProportion);
  assert.notEqual(composed, appearance, "composition returns a fresh array");
  assert.equal(composedLive.length, appearance.length);
  assert.equal(selectedClothing.length, 1);
  assert.equal(selectedRestraints.length, 1);
  assert.equal(resolvedFrozen.frozen, true);
  assert.deepEqual(plain(resolvedFrozen.poseMapping), { BodyLower: "Kneel", BodyUpper: "BaseUpper" });
  assert.equal(resolvedLive.frozen, false);
  assert.equal(resolvedLive.heightModifier, undefined, "unfrozen resolution does not invent vertical fields");

  // Metadata, state and message objects are read-only to the classifiers.
  const metadata = {
    TargetMemberNumber: 1001,
    FocusGroup: GROUPS.arms,
    Assets: { PrevAsset: { Group: GROUPS.arms }, NextAsset: { Group: GROUPS.cloth } },
    Groups: { SourceCharacter: [GROUPS.arms] }
  };
  const data = { Type: "Action", Content: "ItemChange", Sender: 2002,
    Dictionary: [{ Tag: "DestinationCharacter", MemberNumber: 1001 }] };
  const stateForCheck = { clothing: true, restraints: true };
  const beforeMetadata = plain(metadata);
  const beforeData = plain(data);
  const beforeState = plain(stateForCheck);
  assert.equal(SHARED.shouldSuppressMessage(data, metadata, stateForCheck,
    { playerMemberNumber: 1001, settingPrefixes: [] }), true);
  SHARED.classifyMessageCategory(data, metadata, []);
  assert.deepEqual(plain(metadata), beforeMetadata);
  assert.deepEqual(plain(data), beforeData);
  assert.deepEqual(plain(stateForCheck), beforeState);

  // Setting prefix edge cases: same-category duplicate labels are safe,
  // ambiguous clothing/restraint labels are dropped, invalid data is ignored.
  const prefixes = SHARED.buildSettingPrefixes([
    {
      ArmsA: { dialogPrefix: { chat: "CuffsSet" }, asset: { Group: GROUPS.arms } },
      ArmsB: { dialogPrefix: { chat: "CuffsSet" }, asset: { Group: GROUPS.feet } },
      ClothA: { dialogPrefix: { chat: "Dress" }, asset: { Group: GROUPS.cloth } },
      ClothB: { dialogPrefix: { chat: "Dress" }, asset: { Group: GROUPS.clothLower } },
      MixedA: { dialogPrefix: { chat: "MixedSet" }, asset: { Group: GROUPS.cloth } },
      MixedB: { dialogPrefix: { chat: "MixedSet" }, asset: { Group: GROUPS.mouth } }
    },
    {
      ArmsC: { dialogPrefix: { chat: "CuffsSet" }, asset: { Group: GROUPS.devices } },
      Short: { dialogPrefix: { chat: "Set" }, asset: { Group: GROUPS.arms } },
      Four: { dialogPrefix: { chat: "Abcd" }, asset: { Group: GROUPS.cloth } },
      NoPrefix: { asset: { Group: GROUPS.cloth } },
      NullAsset: { dialogPrefix: { chat: "NoAssetSet" } }
    }
  ]);
  const map = new Map(prefixes.map(([label, category]) => [label, category]));
  assert.equal(map.get("CuffsSet"), "restraint", "same-category duplicates stay classified");
  assert.equal(map.get("Dress"), "clothing");
  assert.equal(map.has("MixedSet"), false, "clothing/restraint collisions stay unclear");
  assert.equal(map.has("Set"), false, "labels shorter than four characters are skipped");
  assert.equal(map.get("Abcd"), "clothing", "four-character labels are accepted");
  assert.equal(map.has("NoAssetSet"), false);
  assert.equal(map.has("NoPrefix"), false);
  assert.deepEqual(plain(SHARED.buildSettingPrefixes(null)), []);
  assert.deepEqual(plain(SHARED.buildSettingPrefixes(undefined)), []);
  assert.deepEqual(plain(SHARED.buildSettingPrefixes("bad")), []);
  assert.equal(SHARED.classifyContent("CuffsSetElbow", prefixes), "restraint");
  assert.equal(SHARED.classifyContent(null, prefixes), null);
  assert.equal(SHARED.classifyContent("CuffsSetElbow", null), null);
});
