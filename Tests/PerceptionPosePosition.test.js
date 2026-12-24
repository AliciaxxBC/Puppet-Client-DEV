"use strict";

// Focused pose and vertical-position coverage for Perception's local-only
// shadow illusion. Loads the real Perception-Shared, Pose and Presentation
// modules in Node VM and models Bondage Club's PoseRefresh (SetPose,
// AllowActivePose, BodyFull priority), CharacterAppearanceSetHeightModifiers
// and CharacterAppearanceYOffset formulas. All scenarios are independent:
// standing -> kneeling/all fours/hogtie, non-standing baselines -> forced
// poses, pose switches, disable/re-enable, room/sync/reconnect recapture,
// height snapshot gaps, error fallback and hook cleanup.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };
const plain = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const SHADOW_ID = "PuppetClientPerceptionShadow";
const PLAYER_MEMBER = 1001;
const OTHER_MEMBER = 2002;

const RUNTIME_FILES = [
  "Features/Perception-Shared.js",
  "Features/Perception-Clothing.js",
  "Features/Perception-Restraint.js",
  "Features/Perception-Pose.js",
  "Features/Perception-Presentation.js"
];

const POSE_CATEGORIES = Object.freeze({
  BaseUpper: "BodyUpper",
  BaseLower: "BodyLower",
  Kneel: "BodyLower",
  KneelingSpread: "BodyLower",
  LegsClosed: "BodyLower",
  Spread: "BodyLower",
  BackArms: "BodyUpper",
  AllFours: "BodyFull",
  Hogtied: "BodyFull",
  Suspension: "BodyAddon"
});

const POSE_HEIGHT_OVERRIDES = Object.freeze({
  Kneel: Object.freeze({ Height: -250, Priority: 20 }),
  KneelingSpread: Object.freeze({ Height: -250, Priority: 20 }),
  AllFours: Object.freeze({ Height: -560, Priority: 50 }),
  Hogtied: Object.freeze({ Height: -575, Priority: 50 }),
  Suspension: Object.freeze({ Height: -150, Priority: 40 })
});

const FORCED_POSES = Object.freeze([
  Object.freeze({ pose: "Kneel", mapping: { BodyUpper: "BaseUpper", BodyLower: "Kneel" }, height: -250, yOffset: 250 }),
  Object.freeze({ pose: "AllFours", mapping: { BodyFull: "AllFours" }, height: -560, yOffset: 560 }),
  Object.freeze({ pose: "Hogtied", mapping: { BodyFull: "Hogtied" }, height: -575, yOffset: 575 })
]);

function assertNear(actual, expected, message) {
  assert.ok(Math.abs(actual - expected) < 1e-9,
    (message || "value") + " expected " + expected + " but got " + actual);
}

function makeHookHarness() {
  const map = new Map();
  let nextId = 0;
  function hookFunction(name, priority, callback) {
    if (typeof name !== "string" || !name) throw new Error("Invalid hook name.");
    if (typeof priority !== "number") throw new Error("Invalid hook priority.");
    if (typeof callback !== "function") throw new Error("Invalid hook callback.");
    const entry = { id: ++nextId, priority, callback };
    const list = map.get(name) || [];
    list.push(entry);
    list.sort((a, b) => b.priority - a.priority || a.id - b.id);
    map.set(name, list);
    return () => {
      const current = map.get(name) || [];
      map.set(name, current.filter(item => item.id !== entry.id));
    };
  }
  function dispatch(name, args, original) {
    const list = (map.get(name) || []).slice();
    const run = (index, currentArgs) => {
      if (index >= list.length) return original(...currentArgs);
      const entry = list[index];
      return entry.callback(currentArgs, nextArgs => {
        if (!Array.isArray(nextArgs)) throw new Error("next() requires an args array for " + name);
        return run(index + 1, nextArgs);
      });
    };
    return run(0, args);
  }
  function count(name) {
    if (name) return (map.get(name) || []).length;
    let total = 0;
    for (const list of map.values()) total += list.length;
    return total;
  }
  return { hookFunction, dispatch, count };
}

function scalarPoseMapping(poses) {
  const mapping = {};
  for (const pose of Array.isArray(poses) ? poses : [poses]) {
    const category = POSE_CATEGORIES[pose];
    if (category) mapping[category] = pose;
  }
  return mapping;
}

function poseMappingList(poses) {
  const mapping = {};
  for (const pose of Array.isArray(poses) ? poses : [poses]) {
    const category = POSE_CATEGORIES[pose];
    if (!category) continue;
    if (!mapping[category]) mapping[category] = [];
    mapping[category].push(pose);
  }
  return mapping;
}

// Model BC PoseRefresh: ActivePose members first, then item SetPose union;
// items with AllowActivePose restrict eligible candidates; BodyFull replaces
// BodyUpper/BodyLower. Restricted restraint items force their pose even when
// the character's ActivePose still holds the pre-restraint pose input.
function buildPoseMapping(character) {
  const allowed = {};
  const setPose = {};
  const appearance = Array.isArray(character && character.Appearance) ? character.Appearance : [];
  for (const item of appearance) {
    const property = item && item.Property;
    const allowList = property && Array.isArray(property.AllowActivePose) ? property.AllowActivePose : [];
    if (allowList.length === 0) continue;
    const setList = property && Array.isArray(property.SetPose) ? property.SetPose : [];
    const allowMapping = poseMappingList(allowList);
    for (const category of Object.keys(allowMapping)) {
      const poses = allowMapping[category];
      if (allowed[category]) allowed[category] = allowed[category].filter(pose => poses.includes(pose));
      else allowed[category] = poses.slice();
    }
    if ((allowMapping.BodyUpper || allowMapping.BodyLower) && !allowMapping.BodyFull) {
      allowed.BodyFull = [];
    }
    for (const pose of setList) {
      const category = POSE_CATEGORIES[pose];
      if (!category) continue;
      if (!setPose[category]) setPose[category] = [];
      setPose[category].push(pose);
    }
  }
  const active = {};
  const activePoses = Array.isArray(character && character.ActivePose) ? character.ActivePose : [];
  for (const pose of activePoses) {
    const category = POSE_CATEGORIES[pose];
    if (!category) continue;
    if (!active[category]) active[category] = [];
    active[category].push(pose);
  }
  for (const category of Object.keys(setPose)) {
    active[category] = (active[category] || []).concat(setPose[category]);
  }
  const mapping = {};
  for (const category of ["BodyUpper", "BodyLower", "BodyFull", "BodyAddon"]) {
    const poses = active[category];
    const allowedPoses = allowed[category];
    const candidate = poses && poses.find(pose => !allowedPoses || allowedPoses.includes(pose));
    if (candidate) mapping[category] = candidate;
  }
  if (mapping.BodyFull) {
    delete mapping.BodyUpper;
    delete mapping.BodyLower;
  } else {
    const previous = character && character.PoseMapping && typeof character.PoseMapping === "object"
      ? character.PoseMapping : {};
    mapping.BodyUpper = mapping.BodyUpper || previous.BodyUpper || "BaseUpper";
    mapping.BodyLower = mapping.BodyLower || previous.BodyLower || "BaseLower";
  }
  return mapping;
}

// Model CharacterAppearanceSetHeightModifiers: highest-priority OverrideHeight
// from pose mapping, asset OverrideHeight or property OverrideHeight; other
// appearance height modifiers sum when no override exists; HeightRatio comes
// from the visible Height item unless ForceFullHeight is active.
function applyHeightModifiers(character, window) {
  if (!character) return;
  const overrides = [];
  const mapped = Object.values(character.PoseMapping || {});
  for (const name of Object.keys(POSE_HEIGHT_OVERRIDES)) {
    if (mapped.includes(name)) overrides.push(POSE_HEIGHT_OVERRIDES[name]);
  }
  const appearance = Array.isArray(character.Appearance) ? character.Appearance : [];
  for (const item of appearance) {
    if (item && item.Asset && item.Asset.OverrideHeight) overrides.push(item.Asset.OverrideHeight);
    if (item && item.Property && item.Property.OverrideHeight) overrides.push(item.Property.OverrideHeight);
  }
  let height = 0;
  let proportion = 1;
  if (overrides.length > 0) {
    let top = overrides[0];
    for (const candidate of overrides.slice(1)) {
      if (top.Priority >= candidate.Priority) continue;
      top = candidate;
    }
    height = top.Height || 0;
    if (top.HeightRatioProportion != null) proportion = top.HeightRatioProportion;
  } else {
    for (const item of appearance) {
      height += (item && item.Property && item.Property.HeightModifier != null)
        ? item.Property.HeightModifier
        : ((item && item.Asset && item.Asset.HeightModifier) || 0);
    }
  }
  height = Math.max(-800, Math.min(0, height));
  proportion = Math.max(0, Math.min(1, proportion));
  character.HeightModifier = height;
  character.HeightRatioProportion = proportion;
  const heightItem = appearance.find(item => item && item.Asset && item.Asset.Group
    && item.Asset.Group.Name === "Height");
  const forceFullHeight = window && window.Player && window.Player.VisualSettings
    && window.Player.VisualSettings.ForceFullHeight;
  const ratio = forceFullHeight
    ? 1
    : ((heightItem && heightItem.Asset && heightItem.Asset.ZoomModifier != null)
      ? heightItem.Asset.ZoomModifier : 1);
  character.HeightRatio = Math.max(0, Math.min(1, ratio));
}

function yOffsetOf(character) {
  return 1000 * (1 - character.HeightRatio) * (character.HeightRatioProportion ?? 1)
    - character.HeightModifier * character.HeightRatio;
}

function createEnv() {
  const hooks = makeHookHarness();
  const window = {
    console: silentConsole,
    Character: [],
    ChatRoomHideIconState: 0,
    CurrentScreen: "ChatRoom"
  };
  window.window = window;
  const context = vm.createContext({ window, console: silentConsole });

  const fixture = vm.runInContext(`(() => {
    const group = (name, extra) => Object.assign({ Name: name, Group: name, Category: "Clothing", Clothing: false }, extra || {});
    const groups = {
      cloth: group("Cloth", { Clothing: true }),
      clothLower: group("ClothLower", { Clothing: true }),
      hands: group("Hands", { Clothing: true }),
      eyeShadow: group("EyeShadow", { Clothing: true }),
      decals: group("Decals", { Clothing: true }),
      bodyUpper: group("BodyUpper", { Category: "Body", Clothing: false }),
      arms: group("ItemArms", { Category: "Item", Clothing: false, IsRestraint: true }),
      feet: group("ItemFeet", { Category: "Item", Clothing: false, IsRestraint: true }),
      mouth: group("ItemMouth", { Category: "Item", Clothing: false }),
      neck: group("ItemNeck", { Category: "Item", Clothing: false }),
      height: group("Height", { Category: "Appearance", Clothing: false })
    };
    let seq = 0;
    function makeItem(group, extra) {
      seq += 1;
      return Object.assign({
        Asset: { Name: (group.Name || "Asset") + seq, Group: group },
        Group: group.Name,
        Color: ["#ffffff"],
        Property: {},
        Craft: null
      }, extra || {});
    }
    const poseCategory = {
      BaseUpper: "BodyUpper", BaseLower: "BodyLower", Kneel: "BodyLower",
      KneelingSpread: "BodyLower", LegsClosed: "BodyLower", Spread: "BodyLower",
      BackArms: "BodyUpper", AllFours: "BodyFull", Hogtied: "BodyFull",
      Suspension: "BodyAddon"
    };
    function activePoseMapping(poses) {
      const mapping = {};
      for (const pose of Array.isArray(poses) ? poses : [poses]) {
        if (poseCategory[pose]) mapping[poseCategory[pose]] = pose;
      }
      return mapping;
    }
    function makeCharacter(props) {
      const character = {
        CharacterID: "Character" + (++seq),
        ID: seq,
        MemberNumber: 3000 + seq,
        Name: "",
        Nickname: "",
        LabelColor: "#ffffff",
        ArousalSettings: {},
        ArousalZoom: false,
        AllowItem: true,
        Effect: [],
        Appearance: [],
        PoseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
        ActivePoseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
        get ActivePose() {
          return Object.keys(this.ActivePoseMapping).map(key => this.ActivePoseMapping[key]);
        },
        set ActivePose(poses) {
          this.ActivePoseMapping = activePoseMapping(poses);
        },
        HeightRatio: 1,
        HeightModifier: 0,
        HeightRatioProportion: 1,
        BlinkFactor: 0,
        FixedImage: null,
        AssetFamily: "Female3DCG",
        MustDraw: true,
        Canvas: null,
        CanvasBlink: null,
        IsPlayer() { return this === window.Player; }
      };
      return Object.assign(character, props || {});
    }
    return { groups, makeItem, makeCharacter };
  })()`, context);

  const { groups, makeItem, makeCharacter } = fixture;
  const drawCalls = [];
  const refreshCalls = [];
  let shadowDrawAttempts = 0;
  let throwShadowDraw = false;

  function originalRefresh(character, push, refreshDialog) {
    if (!character) return;
    character.PoseMapping = buildPoseMapping(character);
    applyHeightModifiers(character, window);
    character.MustDraw = true;
    refreshCalls.push({
      character,
      characterID: character.CharacterID,
      push: push === true,
      refreshDialog: refreshDialog !== false
    });
  }

  function originalDraw(character) {
    const args = Array.prototype.slice.call(arguments);
    if (throwShadowDraw && character && character.CharacterID === SHADOW_ID) {
      shadowDrawAttempts += 1;
      throw new Error("Simulated shadow draw failure");
    }
    const record = {
      character,
      characterID: character && character.CharacterID,
      appearance: Array.isArray(character && character.Appearance)
        ? character.Appearance.map(item => item && item.Asset ? item.Asset.Name : String(item && item.Group))
        : [],
      activePose: Array.isArray(character && character.ActivePose) ? character.ActivePose.slice() : [],
      poseMapping: { ...((character && character.PoseMapping) || {}) },
      isPlayer: typeof (character && character.IsPlayer) === "function" ? character.IsPlayer() === true : false,
      heightModifier: character && character.HeightModifier,
      heightRatio: character && character.HeightRatio,
      heightRatioProportion: character && character.HeightRatioProportion,
      yOffset: character ? yOffsetOf(character) : NaN,
      rawOptions: args[4],
      legacyCanvas: args[5],
      position: [args[1], args[2], args[3]]
    };
    drawCalls.push(record);
    return record;
  }

  window.CharacterLoadSimple = id => {
    const existing = window.Character.find(character => character.CharacterID === id);
    if (existing) return existing;
    const shadow = makeCharacter({
      CharacterID: id,
      ID: 9000,
      MemberNumber: null,
      Appearance: [],
      PoseMapping: {},
      ActivePoseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
      HeightRatio: 1,
      HeightModifier: 0,
      HeightRatioProportion: 1,
      ArousalSettings: {},
      Status: undefined,
      StatusTimer: undefined,
      MustDraw: true,
      Canvas: null,
      CanvasBlink: null
    });
    window.Character.push(shadow);
    return shadow;
  };
  window.AnimationPurge = () => {};
  window.CharacterRefresh = (...args) => hooks.dispatch("CharacterRefresh", args, originalRefresh);
  window.DrawCharacter = (...args) => hooks.dispatch("DrawCharacter", args, originalDraw);
  window.ChatRoomCharacterViewDraw = (...args) => hooks.dispatch("ChatRoomCharacterViewDraw", args, () => "view");
  window.PuppetClientModSDK = { api: { hookFunction: hooks.hookFunction } };

  const player = makeCharacter({
    CharacterID: "PuppetPlayer",
    ID: 0,
    MemberNumber: PLAYER_MEMBER,
    Name: "Puppet",
    Nickname: "Pup",
    LabelColor: "#ffb3e6",
    ArousalSettings: { Active: "Manual", Progress: 35, Visible: "All", OrgasmTimer: 0, OrgasmCount: 0 },
    ArousalZoom: false,
    AllowItem: true,
    Status: "Talk"
  });
  window.Player = player;
  window.Character.push(player);

  const otherPlayer = makeCharacter({
    CharacterID: "OtherPlayer",
    ID: 1,
    MemberNumber: OTHER_MEMBER,
    Name: "Observer",
    Nickname: "Obs",
    LabelColor: "#ffffff",
    ArousalSettings: { Active: "Manual", Progress: 10, Visible: "All", OrgasmTimer: 0, OrgasmCount: 0 }
  });
  window.Character.push(otherPlayer);

  for (const file of RUNTIME_FILES) {
    vm.runInContext(read(file), context, { filename: file });
  }
  const SHARED = window.PuppetClientPerceptionShared;
  const CLOTHING = window.PuppetClientPerceptionClothing;
  const RESTRAINT = window.PuppetClientPerceptionRestraint;
  const POSE = window.PuppetClientPerceptionPose;
  const PRESENTATION = window.PuppetClientPerceptionPresentation;
  assert.ok(SHARED && CLOTHING && RESTRAINT && POSE && PRESENTATION, "Perception pose/presentation modules loaded");

  const renderer = PRESENTATION.create({
    modApi: { hookFunction: hooks.hookFunction },
    root: window
  });
  assert.equal(typeof renderer.apply, "function");
  assert.equal(typeof renderer.destroy, "function");

  function findShadow() {
    return window.Character.find(character => character.CharacterID === SHADOW_ID) || null;
  }
  function draw(target) {
    const character = target === undefined ? window.Player : target;
    const options = {
      respectHeightRatio: true,
      drawName: true,
      drawStatusBubble: true,
      drawArousalMeter: true,
      drawOverlay: true
    };
    return window.DrawCharacter(character, 320, 160, 1, options, null);
  }
  function refresh(target) {
    const character = target === undefined ? window.Player : target;
    return window.CharacterRefresh(character, false, true);
  }
  function lastDraw() {
    return drawCalls[drawCalls.length - 1] || null;
  }
  function shadowRefreshCount() {
    return refreshCalls.filter(entry => entry.characterID === SHADOW_ID).length;
  }
  function setThrowShadowDraw(value) {
    throwShadowDraw = value === true;
  }
  function snapshotView(state) {
    const settings = state && typeof state === "object" ? state : { clothing: false, restraints: false };
    const clothing = settings.clothing === true ? CLOTHING.capture(player) : null;
    const restraints = settings.restraints === true ? RESTRAINT.capture(player) : null;
    const pose = settings.restraints === true ? POSE.capture(player) : null;
    return { state: { clothing: settings.clothing === true, restraints: settings.restraints === true }, snapshots: { clothing, restraints, pose } };
  }
  function enable(settings) {
    const view = snapshotView(settings || { clothing: false, restraints: true });
    renderer.apply(view);
    return view;
  }
  function disable() {
    renderer.apply({ state: { clothing: false, restraints: false }, snapshots: { clothing: null, restraints: null, pose: null } });
  }

  return {
    window, context, groups, makeItem, makeCharacter, hooks,
    player, otherPlayer, SHARED, CLOTHING, RESTRAINT, POSE, PRESENTATION, renderer,
    drawCalls, refreshCalls,
    findShadow, draw, refresh, lastDraw, shadowRefreshCount, setThrowShadowDraw,
    snapshotView, enable, disable,
    get shadowDrawAttempts() { return shadowDrawAttempts; }
  };
}

function outfit(env) {
  const { groups, makeItem } = env;
  return {
    body: makeItem(groups.bodyUpper, { Asset: { Name: "BodyBase", Group: groups.bodyUpper } }),
    dress: makeItem(groups.cloth, { Asset: { Name: "Dress", Group: groups.cloth }, Color: ["#ffccdd"] }),
    shoes: makeItem(groups.clothLower, { Asset: { Name: "Shoes", Group: groups.clothLower } })
  };
}

function forcedRestraint(env, pose) {
  return env.makeItem(env.groups.arms, {
    Asset: { Name: "Forced" + pose, Group: env.groups.arms, IsRestraint: true },
    // Real BC forced-pose assets pair SetPose with AllowActivePose so the
    // pose applies even while the character's stored ActivePose is standing.
    Property: { SetPose: [pose], AllowActivePose: [pose] }
  });
}

function setBaseline(env, appearance, activePose) {
  env.player.Appearance = appearance.slice();
  env.player.ActivePose = activePose.slice();
  env.refresh(env.player);
}

function assertShadowPreserved(env, drawn, expected, message) {
  const suffix = message ? " (" + message + ")" : "";
  assert.equal(drawn.character, env.findShadow(), "shadow is drawn" + suffix);
  assert.equal(drawn.isPlayer, true, "shadow is lent IsPlayer during draw" + suffix);
  assert.deepEqual(plain(drawn.poseMapping), plain(expected.mapping), "frozen pose mapping preserved" + suffix);
  assert.equal(drawn.heightModifier, expected.heightModifier, "frozen HeightModifier preserved" + suffix);
  assert.equal(drawn.heightRatio, expected.heightRatio, "frozen HeightRatio preserved" + suffix);
  assert.equal(drawn.heightRatioProportion, expected.heightRatioProportion, "frozen HeightRatioProportion preserved" + suffix);
  assertNear(drawn.yOffset, expected.yOffset, "frozen YOffset" + suffix);
}

test("standing -> forced Kneel / AllFours / Hogtied preserves previous pose and exact vertical position", () => {
  for (const scenario of FORCED_POSES) {
    const env = createEnv();
    const { body, dress } = outfit(env);
    setBaseline(env, [body, dress], ["BaseUpper", "BaseLower"]);
    env.draw(env.player);
    let drawn = env.lastDraw();
    assert.equal(drawn.character, env.player, "baseline draws the real Player");
    assert.equal(drawn.heightModifier, 0);
    assertNear(drawn.yOffset, 0, "standing baseline YOffset");

    env.enable({ clothing: false, restraints: true });
    assert.equal(env.hooks.count("DrawCharacter"), 1, "one DrawCharacter hook installed");
    assert.equal(env.hooks.count("CharacterRefresh"), 1, "one CharacterRefresh hook installed");
    env.draw(env.player);
    drawn = env.lastDraw();
    const baseline = {
      mapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
      heightModifier: 0, heightRatio: 1, heightRatioProportion: 1, yOffset: 0
    };
    assertShadowPreserved(env, drawn, baseline, "enabled standing baseline");
    assert.deepEqual(plain(drawn.activePose), ["BaseUpper", "BaseLower"]);

    const forced = forcedRestraint(env, scenario.pose);
    env.player.Appearance = [body, dress, forced];
    env.refresh(env.player);
    assert.deepEqual(plain(env.player.PoseMapping), plain(scenario.mapping),
      scenario.pose + " updates the real PoseMapping through item SetPose/AllowActivePose");
    assert.equal(env.player.HeightModifier, scenario.height, scenario.pose + " updates real height");
    assertNear(yOffsetOf(env.player), scenario.yOffset, "real forced YOffset");
    assert.deepEqual(plain(env.player.ActivePose), ["BaseUpper", "BaseLower"],
      "real ActivePose input stays untouched while the item forces the pose");

    const before = env.drawCalls.length;
    env.draw(env.player);
    assert.equal(env.drawCalls.length, before + 1, "no temporary real forced-pose frame is drawn");
    drawn = env.lastDraw();
    assertShadowPreserved(env, drawn, baseline, scenario.pose);
    assert.equal(drawn.appearance.includes("Forced" + scenario.pose), false, "forced restraint stays hidden locally");
    assert.ok(drawn.appearance.includes("Dress"), "pre-existing clothing remains visible");
    assert.deepEqual(plain(drawn.position), [320, 160, 1], "position and zoom pass through unchanged");
    assert.equal(drawn.rawOptions.respectHeightRatio, true, "latest DrawCharacter options object is preserved");
    assert.equal(env.player.HeightModifier, scenario.height, "real forced height stays authoritative");
    assert.deepEqual(plain(env.player.PoseMapping), plain(scenario.mapping), "real forced pose stays authoritative");

    // Drawing again without any refresh must not re-run shadow work or move it.
    const shadowRefreshesBefore = env.shadowRefreshCount();
    env.draw(env.player);
    drawn = env.lastDraw();
    assert.equal(env.shadowRefreshCount(), shadowRefreshesBefore, "steady-state draw does not rebuild the shadow");
    assertShadowPreserved(env, drawn, baseline, scenario.pose + " steady state");

    // Another character always sees the genuine forced pose and position.
    env.otherPlayer.Appearance = [body, dress, forced];
    env.otherPlayer.ActivePose = ["BaseUpper", "BaseLower"];
    env.refresh(env.otherPlayer);
    env.draw(env.otherPlayer);
    const observed = env.lastDraw();
    assert.equal(observed.character, env.otherPlayer, "other character is never substituted");
    assert.deepEqual(plain(observed.poseMapping), plain(scenario.mapping));
    assert.equal(observed.heightModifier, scenario.height);
    assertNear(observed.yOffset, scenario.yOffset, "other character real YOffset");

    // Disabling immediately reveals the real pose and position; hooks are gone.
    env.disable();
    assert.equal(env.hooks.count("DrawCharacter"), 0, "DrawCharacter hook removed on disable");
    assert.equal(env.hooks.count("CharacterRefresh"), 0, "CharacterRefresh hook removed on disable");
    env.draw(env.player);
    drawn = env.lastDraw();
    assert.equal(drawn.character, env.player, "disabling draws the real Player immediately");
    assert.deepEqual(plain(drawn.poseMapping), plain(scenario.mapping), "real forced pose appears on disable");
    assert.equal(drawn.heightModifier, scenario.height);
    assertNear(drawn.yOffset, scenario.yOffset, "real forced position appears on disable");
    env.renderer.destroy();
    assert.equal(env.hooks.count(), 0, "all presentation hooks removed on destroy");
  }
});

test("non-standing baselines -> forced Kneel / AllFours / Hogtied preserve the previous pose and Y offset", () => {
  // KneelingSpread baseline (-250 height, YOffset 250) forced into each pose.
  for (const scenario of FORCED_POSES) {
    const env = createEnv();
    const { body, dress } = outfit(env);
    setBaseline(env, [body, dress], ["BaseUpper", "KneelingSpread"]);
    assert.deepEqual(plain(env.player.PoseMapping), { BodyUpper: "BaseUpper", BodyLower: "KneelingSpread" });
    assert.equal(env.player.HeightModifier, -250);

    env.enable({ clothing: false, restraints: true });
    env.draw(env.player);
    let drawn = env.lastDraw();
    const baseline = {
      mapping: { BodyUpper: "BaseUpper", BodyLower: "KneelingSpread" },
      heightModifier: -250, heightRatio: 1, heightRatioProportion: 1, yOffset: 250
    };
    assertShadowPreserved(env, drawn, baseline, "non-standing baseline");
    assert.deepEqual(plain(drawn.activePose), ["BaseUpper", "KneelingSpread"],
      "frozen baseline is the actual kneeling-spread pose, not hardcoded standing");

    const forced = forcedRestraint(env, scenario.pose);
    env.player.Appearance = [body, dress, forced];
    env.refresh(env.player);
    assert.deepEqual(plain(env.player.PoseMapping), plain(scenario.mapping),
      "non-standing baseline forced into " + scenario.pose);
    assert.equal(env.player.HeightModifier, scenario.height);
    assertNear(yOffsetOf(env.player), scenario.yOffset, "real forced YOffset from non-standing baseline");

    env.draw(env.player);
    drawn = env.lastDraw();
    assertShadowPreserved(env, drawn, baseline, "non-standing -> " + scenario.pose);
    assert.equal(drawn.appearance.includes("Forced" + scenario.pose), false);
    env.disable();
    env.draw(env.player);
    drawn = env.lastDraw();
    assert.equal(drawn.character, env.player);
    assert.deepEqual(plain(drawn.poseMapping), plain(scenario.mapping));
    assertNear(drawn.yOffset, scenario.yOffset, "real pose/position after disable");
    env.renderer.destroy();
  }

  // AllFours is also a genuine non-standing baseline; Hogtied must not move it.
  const env = createEnv();
  const { body, dress } = outfit(env);
  setBaseline(env, [body, dress], ["AllFours"]);
  assert.deepEqual(plain(env.player.PoseMapping), { BodyFull: "AllFours" });
  assert.equal(env.player.HeightModifier, -560);
  assertNear(yOffsetOf(env.player), 560, "all-fours baseline YOffset");
  env.enable({ clothing: false, restraints: true });
  env.draw(env.player);
  let drawn = env.lastDraw();
  const allFoursBaseline = {
    mapping: { BodyFull: "AllFours" },
    heightModifier: -560, heightRatio: 1, heightRatioProportion: 1, yOffset: 560
  };
  assertShadowPreserved(env, drawn, allFoursBaseline, "all-fours baseline");

  const hogtie = forcedRestraint(env, "Hogtied");
  env.player.Appearance = [body, dress, hogtie];
  env.refresh(env.player);
  assert.deepEqual(plain(env.player.PoseMapping), { BodyFull: "Hogtied" });
  assertNear(yOffsetOf(env.player), 575, "real hogtie YOffset");
  env.draw(env.player);
  drawn = env.lastDraw();
  assertShadowPreserved(env, drawn, allFoursBaseline, "all-fours -> hogtie");
  env.renderer.destroy();
});

test("non-default HeightRatio and HeightRatioProportion are frozen with the previous pose", () => {
  const env = createEnv();
  const { body, dress } = outfit(env);
  const heightItem = env.makeItem(env.groups.height, {
    Asset: { Name: "Short", Group: env.groups.height, ZoomModifier: 0.8 }
  });
  // Lower-priority OverrideHeight sets the standing proportion; the forced
  // pose's priority-50 override replaces it with proportion 1 for everyone else.
  dress.Asset.OverrideHeight = { Height: 0, Priority: 10, HeightRatioProportion: 0.5 };
  setBaseline(env, [body, heightItem, dress], ["BaseUpper", "BaseLower"]);
  assert.equal(env.player.HeightModifier, 0);
  assert.equal(env.player.HeightRatio, 0.8);
  assert.equal(env.player.HeightRatioProportion, 0.5);
  assertNear(yOffsetOf(env.player), 100, "standing baseline YOffset uses height ratio and proportion");
  env.draw(env.player);
  assertNear(env.lastDraw().yOffset, 100, "real baseline draw YOffset");

  env.enable({ clothing: false, restraints: true });
  env.draw(env.player);
  const baseline = {
    mapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
    heightModifier: 0, heightRatio: 0.8, heightRatioProportion: 0.5, yOffset: 100
  };
  assertShadowPreserved(env, env.lastDraw(), baseline, "non-default baseline");

  const forced = forcedRestraint(env, "AllFours");
  env.player.Appearance = [body, heightItem, dress, forced];
  env.refresh(env.player);
  assert.deepEqual(plain(env.player.PoseMapping), { BodyFull: "AllFours" });
  assert.equal(env.player.HeightModifier, -560);
  assert.equal(env.player.HeightRatio, 0.8);
  assert.equal(env.player.HeightRatioProportion, 1, "forced pose override replaces the standing proportion");
  assertNear(yOffsetOf(env.player), 648, "real forced YOffset uses new height and proportion");

  env.draw(env.player);
  assertShadowPreserved(env, env.lastDraw(), baseline, "non-default forced pose");
  env.renderer.destroy();
});

test("repeated forced-pose switches keep the original baseline and do not perform per-frame work", () => {
  const env = createEnv();
  const { body, dress } = outfit(env);
  setBaseline(env, [body, dress], ["BaseUpper", "BaseLower"]);
  env.enable({ clothing: false, restraints: true });
  env.draw(env.player);
  const baseline = {
    mapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
    heightModifier: 0, heightRatio: 1, heightRatioProportion: 1, yOffset: 0
  };
  assertShadowPreserved(env, env.lastDraw(), baseline, "initial baseline");

  for (const scenario of FORCED_POSES) {
    const forced = forcedRestraint(env, scenario.pose);
    env.player.Appearance = [body, dress, forced];
    env.refresh(env.player);
    assert.deepEqual(plain(env.player.PoseMapping), plain(scenario.mapping));
    assert.equal(env.player.HeightModifier, scenario.height);
    const drawCountBefore = env.drawCalls.length;
    const shadowRefreshesBefore = env.shadowRefreshCount();
    env.draw(env.player);
    assert.equal(env.drawCalls.length, drawCountBefore + 1, "only the shadow is drawn for " + scenario.pose);
    assert.equal(env.shadowRefreshCount(), shadowRefreshesBefore + 1,
      "shadow rebuilds lazily once after the real refresh for " + scenario.pose);
    const drawn = env.lastDraw();
    assertShadowPreserved(env, drawn, baseline, "switch to " + scenario.pose);
    assert.equal(env.findShadow().MustDraw, false, "shadow canvas is ready after rebuild");
  }

  // Two no-op draws in a row do no shadow work and keep exact position.
  const shadowRefreshes = env.shadowRefreshCount();
  const drawCount = env.drawCalls.length;
  env.draw(env.player);
  env.draw(env.player);
  assert.equal(env.shadowRefreshCount(), shadowRefreshes, "no per-frame shadow rebuilds");
  assert.equal(env.drawCalls.length, drawCount + 2);
  assertShadowPreserved(env, env.lastDraw(), baseline, "steady state after forced switches");
  env.renderer.destroy();
});

test("disable, room release/recapture, re-enable and reconnect capture the correct visible baseline", () => {
  const env = createEnv();
  const { body, dress } = outfit(env);
  setBaseline(env, [body, dress], ["BaseUpper", "BaseLower"]);
  env.draw(env.player);
  env.enable({ clothing: false, restraints: true });
  env.draw(env.player);
  const standing = {
    mapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
    heightModifier: 0, heightRatio: 1, heightRatioProportion: 1, yOffset: 0
  };
  assertShadowPreserved(env, env.lastDraw(), standing, "standing baseline");

  const allFours = forcedRestraint(env, "AllFours");
  env.player.Appearance = [body, dress, allFours];
  env.refresh(env.player);
  env.draw(env.player);
  assertShadowPreserved(env, env.lastDraw(), standing, "standing baseline hides all fours");

  // Room transition releases snapshots: the real current pose/position shows;
  // no stale shadow is drawn.
  env.renderer.apply({
    state: { clothing: false, restraints: true },
    snapshots: { clothing: null, restraints: null, pose: null }
  });
  assert.equal(env.hooks.count("DrawCharacter"), 1, "released snapshots keep only the DrawCharacter shadow draw hook");
  assert.equal(env.hooks.count("CharacterRefresh"), 0, "released snapshots remove the shadow refresh hook");
  env.draw(env.player);
  let drawn = env.lastDraw();
  assert.equal(drawn.character, env.player, "real pose visible while snapshot is released");
  assert.deepEqual(plain(drawn.poseMapping), { BodyFull: "AllFours" });
  assertNear(drawn.yOffset, 560, "real all-fours position visible while released");

  // Fresh room sync baseline is captured from the current real pose.
  env.enable({ clothing: false, restraints: true });
  env.draw(env.player);
  const allFoursBaseline = {
    mapping: { BodyFull: "AllFours" },
    heightModifier: -560, heightRatio: 1, heightRatioProportion: 1, yOffset: 560
  };
  assertShadowPreserved(env, env.lastDraw(), allFoursBaseline, "room recapture AllFours baseline");

  // A later forced Hogtied is hidden behind that fresh all-fours baseline.
  const hogtie = forcedRestraint(env, "Hogtied");
  env.player.Appearance = [body, dress, hogtie];
  env.refresh(env.player);
  assertNear(yOffsetOf(env.player), 575, "real hogtie YOffset");
  env.draw(env.player);
  assertShadowPreserved(env, env.lastDraw(), allFoursBaseline, "fresh baseline hides Hogtied");

  // Disabling shows Hogtied immediately; re-enabling captures Hogtied as the
  // new current visible baseline rather than reusing the old standing one.
  env.disable();
  env.draw(env.player);
  drawn = env.lastDraw();
  assert.equal(drawn.character, env.player);
  assert.deepEqual(plain(drawn.poseMapping), { BodyFull: "Hogtied" });
  assertNear(drawn.yOffset, 575, "disable reveals real Hogtied immediately");
  env.enable({ clothing: false, restraints: true });
  env.draw(env.player);
  const hogtieBaseline = {
    mapping: { BodyFull: "Hogtied" },
    heightModifier: -575, heightRatio: 1, heightRatioProportion: 1, yOffset: 575
  };
  assertShadowPreserved(env, env.lastDraw(), hogtieBaseline, "re-enable captures current Hogtied baseline");

  // Forcing a different pose after re-enable must not move that baseline.
  const allFoursAgain = forcedRestraint(env, "AllFours");
  env.player.Appearance = [body, dress, allFoursAgain];
  env.refresh(env.player);
  assertNear(yOffsetOf(env.player), 560, "real all-fours YOffset after re-enable");
  env.draw(env.player);
  assertShadowPreserved(env, env.lastDraw(), hogtieBaseline, "re-enabled baseline hides AllFours");

  // Reconnect/runtime teardown destroys hooks and shadow; a fresh controller
  // captures the current visible state again.
  env.renderer.destroy();
  assert.equal(env.hooks.count(), 0, "destroy removes every presentation hook");
  assert.equal(env.findShadow(), null, "destroy removes the private shadow character");
  const reconnect = env.PRESENTATION.create({ modApi: { hookFunction: env.hooks.hookFunction }, root: env.window });
  const current = env.snapshotView({ clothing: false, restraints: true });
  reconnect.apply(current);
  env.draw(env.player);
  const currentBaseline = {
    mapping: { BodyFull: "AllFours" },
    heightModifier: -560, heightRatio: 1, heightRatioProportion: 1, yOffset: 560
  };
  assertShadowPreserved(env, env.lastDraw(), currentBaseline, "reconnect captures current AllFours baseline");
  const hogtieAgain = forcedRestraint(env, "Hogtied");
  env.player.Appearance = [body, dress, hogtieAgain];
  env.refresh(env.player);
  env.draw(env.player);
  assertShadowPreserved(env, env.lastDraw(), currentBaseline, "reconnect baseline hides later Hogtied");
  reconnect.destroy();
  assert.equal(env.hooks.count(), 0);
});

test("missing pose snapshot keeps the real character; height-less pose snapshots still preserve the frozen baseline", () => {
  const env = createEnv();
  const { body, dress } = outfit(env);
  setBaseline(env, [body, dress], ["BaseUpper", "BaseLower"]);

  // No valid snapshot yet: presentation must not intercept or hide poses.
  env.renderer.apply({
    state: { clothing: false, restraints: true },
    snapshots: { clothing: null, restraints: null, pose: null }
  });
  assert.equal(env.hooks.count("DrawCharacter"), 1, "DrawCharacter shadow draw hook remains installed without snapshots");
  assert.equal(env.hooks.count("CharacterRefresh"), 0, "no shadow refresh hook without snapshots");
  env.draw(env.player);
  assert.equal(env.lastDraw().character, env.player, "real Player drawn before snapshot");
  assert.equal(env.findShadow(), null, "no shadow created before a valid snapshot");

  // A pose snapshot without vertical fields still freezes the pose; the real
  // BC CharacterRefresh on the shadow derives the correct height from the
  // frozen Appearance and pose mapping.
  env.renderer.apply({
    state: { clothing: false, restraints: true },
    snapshots: {
      clothing: null,
      restraints: [],
      pose: { activePose: ["BaseUpper", "BaseLower"], poseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" } }
    }
  });
  env.draw(env.player);
  assertShadowPreserved(env, env.lastDraw(), {
    mapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
    heightModifier: 0, heightRatio: 1, heightRatioProportion: 1, yOffset: 0
  }, "height-less standing snapshot");
  const allFours = forcedRestraint(env, "AllFours");
  env.player.Appearance = [body, dress, allFours];
  env.refresh(env.player);
  env.draw(env.player);
  assertShadowPreserved(env, env.lastDraw(), {
    mapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
    heightModifier: 0, heightRatio: 1, heightRatioProportion: 1, yOffset: 0
  }, "height-less standing snapshot hides all fours");
  env.renderer.destroy();

  // Non-standing baseline with no vertical snapshot fields.
  const kneelingEnv = createEnv();
  const kneeling = outfit(kneelingEnv);
  setBaseline(kneelingEnv, [kneeling.body, kneeling.dress], ["BaseUpper", "KneelingSpread"]);
  kneelingEnv.renderer.apply({
    state: { clothing: false, restraints: true },
    snapshots: {
      clothing: null,
      restraints: [],
      pose: {
        activePose: ["BaseUpper", "KneelingSpread"],
        poseMapping: { BodyUpper: "BaseUpper", BodyLower: "KneelingSpread" }
      }
    }
  });
  kneelingEnv.draw(kneelingEnv.player);
  assertShadowPreserved(kneelingEnv, kneelingEnv.lastDraw(), {
    mapping: { BodyUpper: "BaseUpper", BodyLower: "KneelingSpread" },
    heightModifier: -250, heightRatio: 1, heightRatioProportion: 1, yOffset: 250
  }, "height-less kneeling snapshot");
  const forced = forcedRestraint(kneelingEnv, "AllFours");
  kneelingEnv.player.Appearance = [kneeling.body, kneeling.dress, forced];
  kneelingEnv.refresh(kneelingEnv.player);
  kneelingEnv.draw(kneelingEnv.player);
  assertShadowPreserved(kneelingEnv, kneelingEnv.lastDraw(), {
    mapping: { BodyUpper: "BaseUpper", BodyLower: "KneelingSpread" },
    heightModifier: -250, heightRatio: 1, heightRatioProportion: 1, yOffset: 250
  }, "height-less kneeling snapshot hides all fours");
  kneelingEnv.renderer.destroy();
});

test("shadow draw failure falls back to the real Player and restores every lent field", () => {
  const env = createEnv();
  const { body, dress } = outfit(env);
  setBaseline(env, [body, dress], ["BaseUpper", "BaseLower"]);
  env.enable({ clothing: false, restraints: true });
  env.draw(env.player);
  const allFours = forcedRestraint(env, "AllFours");
  env.player.Appearance = [body, dress, allFours];
  env.refresh(env.player);
  env.draw(env.player);
  assert.equal(env.lastDraw().character, env.findShadow());

  const shadow = env.findShadow();
  const shadowArousal = shadow.ArousalSettings;
  const shadowId = shadow.ID;
  const shadowStatusOwn = Object.prototype.hasOwnProperty.call(shadow, "Status");

  env.setThrowShadowDraw(true);
  env.draw(env.player);
  assert.equal(env.shadowDrawAttempts, 1, "shadow draw was attempted");
  const fallback = env.lastDraw();
  assert.equal(fallback.character, env.player, "failed shadow draw falls back to the real Player once");
  assert.deepEqual(plain(fallback.poseMapping), { BodyFull: "AllFours" });
  assertNear(fallback.yOffset, 560, "fallback shows the real forced position");

  // Shadow identity fields must be restored exactly after the failure.
  assert.equal(shadow.IsPlayer(), false, "IsPlayer restored");
  assert.equal(shadow.ArousalSettings, shadowArousal, "ArousalSettings restored");
  assert.equal(shadow.ID, shadowId, "ID restored");
  assert.equal(shadow.MemberNumber, null, "MemberNumber restored");
  assert.equal(Object.prototype.hasOwnProperty.call(shadow, "Status"), shadowStatusOwn, "Status ownership restored");
  assert.equal(shadow.Status, undefined, "lent Status removed");
  assert.equal(env.player.Status, "Talk", "real Player Status untouched");
  assert.equal(env.player.ID, 0, "real Player ID untouched");
  assert.equal(env.player.MemberNumber, PLAYER_MEMBER, "real Player MemberNumber untouched");

  env.setThrowShadowDraw(false);
  env.draw(env.player);
  const recovered = env.lastDraw();
  assertShadowPreserved(env, recovered, {
    mapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
    heightModifier: 0, heightRatio: 1, heightRatioProportion: 1, yOffset: 0
  }, "shadow recovers after fallback");
  assert.equal(shadow.IsPlayer(), false, "IsPlayer restored after recovery");
  env.renderer.destroy();
  assert.equal(env.hooks.count(), 0);
});

test("repeated apply is idempotent and legacy DrawCharacter positional arguments pass through", () => {
  const env = createEnv();
  const { body, dress } = outfit(env);
  setBaseline(env, [body, dress], ["BaseUpper", "BaseLower"]);
  const view = env.snapshotView({ clothing: false, restraints: true });
  env.renderer.apply(view);
  env.renderer.apply(view);
  env.renderer.apply(view);
  assert.equal(env.hooks.count("DrawCharacter"), 1, "no duplicate DrawCharacter hooks");
  assert.equal(env.hooks.count("CharacterRefresh"), 1, "no duplicate CharacterRefresh hooks");

  const legacyCanvas = { name: "legacyCanvas" };
  env.window.DrawCharacter(env.player, 300, 150, 1, true, legacyCanvas);
  const drawn = env.lastDraw();
  assert.equal(drawn.character, env.findShadow(), "legacy signature also substitutes the shadow");
  assert.equal(drawn.rawOptions, true, "legacy height-resize argument preserved");
  assert.equal(drawn.legacyCanvas, legacyCanvas, "legacy canvas argument preserved");
  assert.deepEqual(plain(drawn.position), [300, 150, 1]);

  env.disable();
  assert.equal(env.hooks.count("DrawCharacter"), 0);
  assert.equal(env.hooks.count("CharacterRefresh"), 0);
  env.window.DrawCharacter(env.player, 300, 150, 1, true, legacyCanvas);
  assert.equal(env.lastDraw().character, env.player, "real Player drawn after disable");
  env.renderer.destroy();
  assert.equal(env.hooks.count(), 0, "destroy removes all hooks");
  assert.doesNotThrow(() => env.renderer.destroy(), "destroy is idempotent");
});

test("pose/position illusion uses no timers, observers, animation loops, CSS offsets or network calls", () => {
  const forbidden = [
    [/\bsetInterval\s*\(/, "setInterval"],
    [/\bsetTimeout\s*\(/, "setTimeout"],
    [/\brequestAnimationFrame\s*\(/, "requestAnimationFrame"],
    [/\bnew\s+MutationObserver\b/, "MutationObserver"],
    [/\bnew\s+ResizeObserver\b/, "ResizeObserver"],
    [/\.style\./, "inline CSS style writes"],
    [/\btranslateY\s*\(/, "translateY"],
    [/\bServerSend\s*\(/, "ServerSend"],
    [/\bfetch\s*\(/, "fetch"],
    [/\blocalStorage\b/, "localStorage"],
    [/\binnerHTML\b/, "innerHTML"]
  ];
  for (const file of ["Features/Perception-Pose.js", "Features/Perception-Presentation.js"]) {
    const source = read(file);
    assert.doesNotThrow(() => new vm.Script(source, { filename: file }), file + " parses");
    for (const [pattern, label] of forbidden) {
      assert.equal(pattern.test(source), false, file + " must not use " + label);
    }
  }
});
