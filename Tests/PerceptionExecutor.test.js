"use strict";

// Simulated Bondage Club integration coverage for the Perception executor and
// presentation layer. Verifies real local illusion behaviour (shadow character
// drawing, frozen clothing/restraints/pose, chat filtering), strict separation
// from the real Player/server state, lifecycle and hook safety without any
// network or live game access.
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
  "Features/Perception-Presentation.js",
  "Features/Perception-Buttons.js",
  "Features/Perception-Indicators.js",
  "Features/Perception-Audio.js",
  "Features/Perception-Chat.js",
  "Features/Executors/Perception.js"
];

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
  return { hookFunction, dispatch, count, map };
}

// Real BC PoseFemale3DCG categories and OverrideHeight entries used by this
// harness. AllFours and Hogtied are BodyFull poses; depending on PoseMapping
// they replace BodyUpper/BodyLower entirely (Pose.js PoseRefresh).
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

function scalarPoseMapping(poses) {
  const mapping = {};
  for (const pose of Array.isArray(poses) ? poses : [poses]) {
    const category = POSE_CATEGORIES[pose];
    if (category) mapping[category] = pose;
  }
  return mapping;
}

// Model PoseRefresh(C) from BC Scripts/Pose.js: active pose categories plus
// item SetPose union, BodyFull overrides BodyUpper/BodyLower, and missing
// categories keep the previous mapping defaults. Frozen shadow Appearance is
// used here too, so newly added restraint SetPose data cannot leak to it.
function buildPoseMapping(character) {
  const active = {};
  const add = poseName => {
    const category = POSE_CATEGORIES[poseName];
    if (!category) return;
    if (!active[category]) active[category] = [];
    active[category].push(poseName);
  };
  for (const poseName of Array.isArray(character && character.ActivePose) ? character.ActivePose : []) {
    add(poseName);
  }
  const appearance = Array.isArray(character && character.Appearance) ? character.Appearance : [];
  for (const item of appearance) {
    const setPose = item && item.Property && Array.isArray(item.Property.SetPose)
      ? item.Property.SetPose : [];
    for (const poseName of setPose) add(poseName);
  }
  const mapping = {};
  for (const category of ["BodyUpper", "BodyLower", "BodyFull", "BodyAddon"]) {
    if (active[category] && active[category].length > 0) mapping[category] = active[category][0];
  }
  if (mapping.BodyFull) {
    delete mapping.BodyUpper;
    delete mapping.BodyLower;
  } else {
    const previous = character && character.PoseMapping && typeof character.PoseMapping === "object"
      ? character.PoseMapping : {};
    if (!mapping.BodyUpper) mapping.BodyUpper = previous.BodyUpper || "BaseUpper";
    if (!mapping.BodyLower) mapping.BodyLower = previous.BodyLower || "BaseLower";
  }
  return mapping;
}

// Model CharacterAppearanceSetHeightModifiers(C): highest-priority override from
// pose mapping, asset OverrideHeight and Property OverrideHeight; otherwise sum
// asset/property HeightModifier values. HeightRatio comes from the visible
// Height item ZoomModifier unless ForceFullHeight is set.
function applyHeightModifiers(character, gameWindow) {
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
  const forceFullHeight = gameWindow && gameWindow.Player && gameWindow.Player.VisualSettings
    && gameWindow.Player.VisualSettings.ForceFullHeight;
  const ratio = forceFullHeight
    ? 1
    : ((heightItem && heightItem.Asset && heightItem.Asset.ZoomModifier != null)
      ? heightItem.Asset.ZoomModifier : 1);
  character.HeightRatio = Math.max(0, Math.min(1, ratio));
}

function createEnv(options = {}) {
  const hooks = makeHookHarness();
  const window = {
    console: silentConsole,
    Character: [],
    ChatRoomMessageHandlers: [],
    ChatRoomRegisterMessageHandler(handler) { window.ChatRoomMessageHandlers.push(handler); }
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
        Appearance: [],
        PoseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
        ActivePoseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
        get ActivePose() { return Object.values(this.ActivePoseMapping); },
        set ActivePose(poses) { this.ActivePoseMapping = activePoseMapping(poses); },
        HeightRatio: 1,
        HeightModifier: 0,
        HeightRatioProportion: 1,
        BlinkFactor: 0,
        AssetFamily: "Female3DCG",
        IsPlayer() { return this === window.Player; }
      };
      return Object.assign(character, props || {});
    }
    return { groups, makeItem, makeCharacter };
  })()`, context);

  const { groups, makeItem, makeCharacter } = fixture;
  const drawCalls = [];
  const refreshCalls = [];
  const shadowRefreshes = [];
  let otherModCalls = 0;
  let afterModCalls = 0;
  let afterModSawShadow = false;

  function originalRefresh(character, push, refreshDialog) {
    if (!character) return;
    // Model BC CharacterRefresh -> PoseRefresh -> CharacterLoadCanvas ->
    // CharacterAppearanceSetHeightModifiers so tests cover the real pose and
    // vertical positioning pathway (not only a displayed pose identifier).
    character.PoseMapping = buildPoseMapping(character);
    applyHeightModifiers(character, window);
    character.MustDraw = true;
    refreshCalls.push({ character, push: push === true, refreshDialog: refreshDialog !== false });
    if (character.CharacterID === SHADOW_ID) shadowRefreshes.push({ character });
  }
  function originalDraw(character, ...rest) {
    const record = {
      character,
      appearance: Array.isArray(character.Appearance) ? character.Appearance.slice() : [],
      activePose: Array.isArray(character.ActivePose) ? character.ActivePose.slice() : [],
      poseMapping: { ...(character.PoseMapping || {}) },
      isPlayer: typeof character.IsPlayer === "function" ? character.IsPlayer() === true : false,
      realPlayer: character === window.Player,
      heightModifier: character.HeightModifier,
      heightRatio: character.HeightRatio,
      heightRatioProportion: character.HeightRatioProportion,
      yOffset: 1000 * (1 - character.HeightRatio) * (character.HeightRatioProportion ?? 1)
        - character.HeightModifier * character.HeightRatio,
      rest: rest.slice()
    };
    drawCalls.push(record);
    return record;
  }

  window.CharacterLoadSimple = id => {
    const existing = window.Character.find(character => character.CharacterID === id);
    if (existing) return existing;
    const shadow = {
      CharacterID: id,
      ID: 9000,
      MemberNumber: null,
      Appearance: [],
      PoseMapping: {},
      ActivePoseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
      get ActivePose() { return Object.values(this.ActivePoseMapping); },
      set ActivePose(poses) { this.ActivePoseMapping = scalarPoseMapping(poses); },
      HeightRatio: 1,
      HeightModifier: 0,
      HeightRatioProportion: 1,
      BlinkFactor: 0,
      AssetFamily: "Female3DCG",
      MustDraw: true,
      Canvas: null,
      CanvasBlink: null,
      IsPlayer() { return false; }
    };
    window.Character.push(shadow);
    return shadow;
  };
  window.CharacterRefresh = (...args) => hooks.dispatch("CharacterRefresh", args, originalRefresh);
  window.DrawCharacter = (...args) => hooks.dispatch("DrawCharacter", args, originalDraw);
  window.ChatRoomLeave = (...args) => hooks.dispatch("ChatRoomLeave", args, () => "left");
  let chatRoomSyncDefault = () => "synced";
  window.ChatRoomSync = (...args) => hooks.dispatch("ChatRoomSync", args, () => chatRoomSyncDefault());
  let menuVisualState = "Default";
  window.ChatRoomMenuButtonVisualState = (...args) => hooks.dispatch("ChatRoomMenuButtonVisualState", args, menuId => ({
    image: "Icons/Rectangle/" + String(menuId) + ".png",
    state: menuVisualState,
    hoverText: menuVisualState === "Blocked" && menuId === "Dress" ? "You are restrained" : "Menu" + String(menuId)
  }));
  window.ChatRoomTopMenuSync = (...args) => hooks.dispatch("ChatRoomTopMenuSync", args, () => "menu-synced");

  let player = null;
  if (options.noPlayer !== true) {
    player = makeCharacter({
      CharacterID: "PuppetPlayer",
      ID: 0,
      MemberNumber: PLAYER_MEMBER,
      Name: "Puppet",
      Nickname: "Pup",
      LabelColor: "#ffb3e6"
    });
    window.Player = player;
    window.Character.push(player);
  }

  const otherPlayer = makeCharacter({
    CharacterID: "OtherPlayer",
    ID: 1,
    MemberNumber: OTHER_MEMBER,
    Name: "Observer",
    Nickname: "Obs",
    LabelColor: "#ffffff"
  });
  window.Character.push(otherPlayer);

  window.PuppetClientModSDK = { api: { hookFunction: hooks.hookFunction } };
  let moduleDefinition = null;
  window.PuppetClientPuppetFeatures = {
    registerModule(definition) { moduleDefinition = definition; }
  };

  for (const file of RUNTIME_FILES) {
    vm.runInContext(read(file), context, { filename: file });
  }
  assert.ok(moduleDefinition, "Perception executor registers its Puppet module");
  assert.equal(moduleDefinition.id, "perception");

  function loadExecutor() {
    const commands = new Map();
    const puppet = {
      registerCommand(name, handler, metadata) {
        commands.set(name, { handler, metadata });
        return () => {
          if (commands.get(name) && commands.get(name).handler === handler) commands.delete(name);
        };
      }
    };
    const cleanup = moduleDefinition.register(puppet);
    assert.equal(typeof cleanup, "function", "register returns cleanup");
    return { commands, cleanup };
  }

  let yielded = loadExecutor();

  function appearanceNames(recordOrList) {
    const source = Array.isArray(recordOrList)
      ? recordOrList
      : (recordOrList && recordOrList.appearance) || [];
    return source.map(item => item && item.Asset ? item.Asset.Name : String(item && item.Group));
  }
  function findShadow() {
    return window.Character.find(character => character.CharacterID === SHADOW_ID) || null;
  }
  function draw(character) {
    const target = character === undefined ? window.Player : character;
    return window.DrawCharacter(target, 400, 200, 1, true, true);
  }
  function refresh(character) {
    const target = character === undefined ? window.Player : character;
    return window.CharacterRefresh(target, true, true);
  }
  function lastDraw() { return drawCalls[drawCalls.length - 1] || null; }
  function lastShadowDraw() {
    for (let index = drawCalls.length - 1; index >= 0; index -= 1) {
      if (drawCalls[index].character === findShadow()) return drawCalls[index];
    }
    return null;
  }
  function set(payload) {
    const entry = yielded.commands.get("perception.set");
    assert.ok(entry, "perception.set registered");
    return entry.handler(payload);
  }
  function clear() {
    const entry = yielded.commands.get("perception.clear");
    assert.ok(entry, "perception.clear registered");
    return entry.handler();
  }
  function get() {
    const entry = yielded.commands.get("perception.get");
    assert.ok(entry, "perception.get registered");
    return entry.handler();
  }
  function chatAction(content, metadata, sender = OTHER_MEMBER, type = "Action") {
    const data = { Type: type, Content: content, Sender: sender, Dictionary: [] };
    const handlers = [...window.ChatRoomMessageHandlers].sort((a, b) => a.Priority - b.Priority);
    for (const handler of handlers) {
      if (handler.Callback(data, {}, content, metadata) === true) return true;
    }
    return false;
  }
  function registerOtherModHooks() {
    const offBefore = hooks.hookFunction("DrawCharacter", 20, (args, next) => {
      otherModCalls += 1;
      return next(args);
    });
    const offAfter = hooks.hookFunction("DrawCharacter", 5, (args, next) => {
      afterModCalls += 1;
      if (findShadow() && args[0] === findShadow()) afterModSawShadow = true;
      return next(args);
    });
    return () => { offBefore(); offAfter(); };
  }

  return {
    window, context, groups, makeItem, makeCharacter, hooks,
    drawCalls, refreshCalls, shadowRefreshes,
    player, otherPlayer,
    get moduleDefinition() { return moduleDefinition; },
    get puppetCommands() { return yielded.commands; },
    get cleanup() { return yielded.cleanup; },
    get hooksCounters() { return { otherModCalls, afterModCalls, afterModSawShadow }; },
    setWindowPlayer(next) { window.Player = next; player = next; },
    setChatRoomSync(fn) { chatRoomSyncDefault = typeof fn === "function" ? fn : () => "synced"; },
    setMenuVisualState(value) { menuVisualState = String(value || "Default"); },
    appearanceNames, findShadow, draw, refresh, lastDraw, lastShadowDraw,
    set, clear, get, chatAction, registerOtherModHooks,
    reloadExecutor() {
      yielded = loadExecutor();
      return yielded;
    }
  };
}

function outfit(env) {
  const { groups, makeItem } = env;
  return {
    body: makeItem(groups.bodyUpper, { Asset: { Name: "BodyBase", Group: groups.bodyUpper } }),
    makeup: makeItem(groups.eyeShadow, { Asset: { Name: "Makeup", Group: groups.eyeShadow } }),
    dress: makeItem(groups.cloth, { Asset: { Name: "Dress", Group: groups.cloth }, Color: ["#ffccdd"] }),
    shoes: makeItem(groups.clothLower, { Asset: { Name: "Shoes", Group: groups.clothLower } })
  };
}

test("Clothing Perception hides subsequent remote clothing changes and notifications while real state stays intact", () => {
  const env = createEnv();
  const { body, makeup, dress, shoes } = outfit(env);
  env.player.Appearance = [body, dress, makeup, shoes];
  env.refresh(env.player);
  env.draw(env.player);
  const baseline = env.lastDraw();
  assert.equal(baseline.realPlayer, true, "baseline draws the real Player");
  assert.deepEqual(plain(env.appearanceNames(baseline)), ["BodyBase", "Dress", "Makeup", "Shoes"]);

  const result = env.set({ clothing: true, restraints: false });
  assert.deepEqual(plain(result), { clothing: true, restraints: false });
  assert.equal(env.hooks.count("DrawCharacter"), 1, "one DrawCharacter hook installed");
  assert.equal(env.hooks.count("CharacterRefresh"), 1, "one CharacterRefresh hook installed");
  assert.equal(env.hooks.count("ChatRoomLeave"), 1);
  assert.equal(env.hooks.count("ChatRoomSync"), 1);
  assert.equal(env.window.ChatRoomMessageHandlers.length, 1, "chat filter installed");

  // Enabling immediately switches the local draw to the shadow.
  env.draw(env.player);
  let drawn = env.lastDraw();
  const shadow = env.findShadow();
  assert.ok(shadow, "shadow character exists");
  assert.notEqual(shadow, env.player);
  assert.equal(drawn.character, shadow, "DrawCharacter(Player) is substituted with the shadow");
  assert.equal(drawn.realPlayer, false);
  assert.equal(drawn.isPlayer, true, "IsPlayer is lent to the shadow while drawing");
  assert.equal(shadow.IsPlayer(), false, "IsPlayer is restored after the draw");
  assert.equal(env.player.IsPlayer(), true);
  assert.deepEqual(plain(env.appearanceNames(drawn)), ["BodyBase", "Makeup", "Dress", "Shoes"]);
  assert.equal(drawn.appearance.includes(body), true, "live body layer stays live");
  assert.equal(drawn.appearance.includes(makeup), true, "live cosmetic layer stays live");

  // Other players remove/replace clothing on the server-synced real character.
  const latex = env.makeItem(env.groups.cloth, { Asset: { Name: "LatexDress", Group: env.groups.cloth } });
  const gloves = env.makeItem(env.groups.hands, { Asset: { Name: "Gloves", Group: env.groups.hands } });
  env.player.Appearance = [body, makeup, latex, gloves];
  env.refresh(env.player);
  assert.deepEqual(plain(env.player.Appearance.map(item => item.Asset.Name)),
    ["BodyBase", "Makeup", "LatexDress", "Gloves"], "real Player state changed as everyone else sees it");

  env.draw(env.player);
  drawn = env.lastDraw();
  assert.equal(drawn.character, shadow);
  assert.deepEqual(plain(env.appearanceNames(drawn)), ["BodyBase", "Makeup", "Dress", "Shoes"],
    "the puppet still sees the original outfit");
  assert.equal(drawn.appearance.includes(latex), false);
  assert.equal(drawn.appearance.includes(gloves), false);
  assert.equal(drawn.appearance[0], body, "body layer remains live");
  assert.equal(drawn.appearance[1], makeup, "cosmetic layer remains live");

  // Several more changes and a repeated set do not overwrite the snapshot.
  const jacket = env.makeItem(env.groups.hands, { Asset: { Name: "Jacket", Group: env.groups.hands } });
  env.player.Appearance = [body, makeup, jacket];
  env.refresh(env.player);
  env.set({ clothing: true, restraints: false });
  env.draw(env.player);
  drawn = env.lastDraw();
  assert.deepEqual(plain(env.appearanceNames(drawn)), ["BodyBase", "Makeup", "Dress", "Shoes"]);

  // Other characters render untouched from their own objects.
  env.draw(env.otherPlayer);
  assert.equal(env.lastDraw().character, env.otherPlayer, "other players are never substituted");
  assert.equal(env.lastDraw().realPlayer, false);

  // Chat: clothing notifications are hidden, unrelated messages remain.
  const clothingMeta = {
    Assets: { NextAsset: { Name: "LatexDress", Group: env.groups.cloth } },
    TargetMemberNumber: PLAYER_MEMBER
  };
  const restraintMeta = {
    Assets: { NextAsset: { Name: "Cuffs", Group: env.groups.arms } },
    TargetMemberNumber: PLAYER_MEMBER
  };
  assert.equal(env.chatAction("ItemChange", clothingMeta), true, "clothing notification hidden");
  assert.equal(env.chatAction("ChangeClothes", { TargetMemberNumber: PLAYER_MEMBER }), true);
  assert.equal(env.chatAction("ItemChange", restraintMeta), false, "restraint notification preserved");
  assert.equal(env.chatAction("ItemChange", { ...clothingMeta, TargetMemberNumber: OTHER_MEMBER }), false);
  assert.equal(env.chatAction("ItemChange", clothingMeta, PLAYER_MEMBER), false, "own action preserved");
  assert.equal(env.chatAction("UnknownAction", {}), false);
  assert.equal(env.chatAction("ClothDressSetStyle", { TargetMemberNumber: PLAYER_MEMBER }), false,
    "unclear prefix without asset stays visible");

  // Disabling immediately reveals the actual current real outfit and removes hooks.
  const cleared = env.set({ clothing: false, restraints: false });
  assert.deepEqual(plain(cleared), { clothing: false, restraints: false });
  assert.equal(env.hooks.count("DrawCharacter"), 0);
  assert.equal(env.hooks.count("CharacterRefresh"), 0);
  assert.equal(env.hooks.count("ChatRoomLeave"), 0);
  assert.equal(env.hooks.count("ChatRoomSync"), 0);
  assert.equal(env.window.ChatRoomMessageHandlers.length, 0);
  env.draw(env.player);
  drawn = env.lastDraw();
  assert.equal(drawn.character, env.player, "real Player is drawn again");
  assert.equal(drawn.realPlayer, true);
  assert.deepEqual(plain(env.appearanceNames(drawn)), ["BodyBase", "Makeup", "Jacket"]);
  assert.equal(env.chatAction("ItemChange", clothingMeta), false, "chat filter inactive after disable");
});

test("Restraint Perception hides restraints and forced pose locally while the real character stays restrained", () => {
  const env = createEnv();
  const { body, makeup, dress } = outfit(env);
  env.player.Appearance = [body, dress, makeup];
  env.player.ActivePose = ["BaseUpper", "BaseLower"];
  env.refresh(env.player);
  env.draw(env.player);
  assert.equal(env.lastDraw().realPlayer, true);

  env.set({ clothing: false, restraints: true });
  env.draw(env.player);
  const shadow = env.findShadow();
  assert.equal(env.lastDraw().character, shadow);
  assert.deepEqual(plain(env.lastDraw().activePose), ["BaseUpper", "BaseLower"]);

  // Another player applies an armbinder that forces a kneeling pose.
  const armbinder = env.makeItem(env.groups.arms, {
    Asset: { Name: "Armbinder", Group: env.groups.arms },
    Property: { SetPose: ["Kneel"] }
  });
  const cuffs = env.makeItem(env.groups.arms, {
    Asset: { Name: "Cuffs", Group: env.groups.arms },
    Property: { SetPose: ["AllFours"] }
  });
  const gag = env.makeItem(env.groups.mouth, { Asset: { Name: "Gag", Group: env.groups.mouth } });
  env.player.Appearance = [body, dress, makeup, armbinder];
  env.player.ActivePose = ["Kneel", "BaseUpper"];
  env.refresh(env.player);
  assert.deepEqual(plain(env.player.ActivePose), ["Kneel", "BaseUpper"],
    "real forced pose still applies on the server character");
  assert.equal(env.player.PoseMapping.BodyLower, "Kneel");

  env.draw(env.player);
  let drawn = env.lastDraw();
  assert.equal(drawn.character, shadow);
  assert.deepEqual(plain(env.appearanceNames(drawn)), ["BodyBase", "Dress", "Makeup"],
    "newly applied armbinder is hidden locally");
  assert.equal(drawn.appearance.includes(armbinder), false);
  assert.deepEqual(plain(drawn.activePose), ["BaseUpper", "BaseLower"],
    "puppet still sees the pre-restraint standing pose");
  assert.deepEqual(plain(drawn.poseMapping), { BodyUpper: "BaseUpper", BodyLower: "BaseLower" });

  // More restraints and a different forced pose stay hidden; frozen pose is stable.
  env.player.Appearance = [body, dress, makeup, armbinder, cuffs, gag];
  env.player.ActivePose = ["AllFours"];
  env.refresh(env.player);
  env.draw(env.player);
  drawn = env.lastDraw();
  assert.equal(drawn.character, shadow);
  assert.deepEqual(plain(env.appearanceNames(drawn)), ["BodyBase", "Dress", "Makeup"]);
  assert.deepEqual(plain(drawn.activePose), ["BaseUpper", "BaseLower"]);
  assert.deepEqual(plain(env.player.ActivePose), ["AllFours"],
    "real pose remains what other players see");
  assert.deepEqual(plain(env.player.PoseMapping), { BodyFull: "AllFours" },
    "real BodyFull pose replaces upper/lower categories as in BC PoseRefresh");
  assert.equal(env.player.HeightModifier, -560);

  // Chat: restraint notifications hidden, clothing and unrelated messages preserved.
  env.window.TypedItemDataLookup = {
    Cuffs: { dialogPrefix: { chat: "ItemArmsCuffsSet" }, asset: { Group: env.groups.arms } }
  };
  const restraintMeta = {
    Assets: { NextAsset: { Name: "Armbinder", Group: env.groups.arms } },
    TargetMemberNumber: PLAYER_MEMBER
  };
  const clothingMeta = {
    Assets: { NextAsset: { Name: "Dress", Group: env.groups.cloth } },
    TargetMemberNumber: PLAYER_MEMBER
  };
  assert.equal(env.chatAction("ItemChange", restraintMeta), true);
  assert.equal(env.chatAction("ItemArmsCuffsSetElbow", { TargetMemberNumber: PLAYER_MEMBER }), true,
    "extended-item setting notifications are classified from BC lookup prefixes");
  assert.equal(env.chatAction("ItemChange", clothingMeta), false);
  assert.equal(env.chatAction("hello", restraintMeta, OTHER_MEMBER, "Chat"), false,
    "ordinary conversation stays visible");

  // Disabling reveals the real restraints and the real forced pose immediately.
  env.set({ clothing: false, restraints: false });
  env.draw(env.player);
  drawn = env.lastDraw();
  assert.equal(drawn.character, env.player);
  assert.equal(drawn.realPlayer, true);
  assert.deepEqual(plain(env.appearanceNames(drawn)),
    ["BodyBase", "Dress", "Makeup", "Armbinder", "Cuffs", "Gag"]);
  assert.deepEqual(plain(drawn.activePose), ["AllFours"]);
  assert.deepEqual(plain(drawn.poseMapping), { BodyFull: "AllFours" });
  assert.equal(env.chatAction("ItemChange", restraintMeta), false);
});

test("enabling both independent options combines illusions without corrupting snapshots", () => {
  const env = createEnv();
  const { body, makeup, dress, shoes } = outfit(env);
  env.player.Appearance = [body, dress, makeup, shoes];
  env.refresh(env.player);

  env.set({ clothing: true, restraints: true });
  assert.equal(env.hooks.count("DrawCharacter"), 1, "both options use a single shared presentation pipeline");
  assert.equal(env.window.ChatRoomMessageHandlers.length, 1);
  env.draw(env.player);
  let shadow = env.findShadow();
  assert.equal(env.lastDraw().character, shadow);
  assert.deepEqual(plain(env.lastDraw().activePose), ["BaseUpper", "BaseLower"]);

  // Both categories change remotely.
  const latex = env.makeItem(env.groups.cloth, { Asset: { Name: "LatexDress", Group: env.groups.cloth } });
  const armbinder = env.makeItem(env.groups.arms, { Asset: { Name: "Armbinder", Group: env.groups.arms } });
  env.player.Appearance = [body, makeup, latex, armbinder];
  env.player.ActivePose = ["Kneel", "BaseUpper"];
  env.refresh(env.player);

  env.draw(env.player);
  assert.deepEqual(plain(env.appearanceNames(env.lastDraw())), ["BodyBase", "Makeup", "Dress", "Shoes"]);
  assert.deepEqual(plain(env.lastDraw().activePose), ["BaseUpper", "BaseLower"]);

  const clothingMeta = { Assets: { NextAsset: { Group: env.groups.cloth } }, TargetMemberNumber: PLAYER_MEMBER };
  const restraintMeta = { Assets: { NextAsset: { Group: env.groups.arms } }, TargetMemberNumber: PLAYER_MEMBER };
  assert.equal(env.chatAction("ItemChange", clothingMeta), true);
  assert.equal(env.chatAction("ItemChange", restraintMeta), true);

  // Disable clothing only: real clothing appears, restraint/pose illusion remains.
  env.set({ clothing: false, restraints: true });
  assert.equal(env.hooks.count("DrawCharacter"), 1);
  env.draw(env.player);
  let drawn = env.lastDraw();
  assert.equal(drawn.character, shadow);
  assert.deepEqual(plain(env.appearanceNames(drawn)), ["BodyBase", "Makeup", "LatexDress"],
    "live clothing shows immediately; restraint is still hidden");
  assert.deepEqual(plain(drawn.activePose), ["BaseUpper", "BaseLower"]);
  assert.equal(env.chatAction("ItemChange", clothingMeta), false);
  assert.equal(env.chatAction("ItemChange", restraintMeta), true);

  // Disable restraints only while turning clothing back on: frozen clothing
  // snapshot is fresh, live restraints/pose appear immediately.
  env.set({ clothing: true, restraints: false });
  env.draw(env.player);
  drawn = env.lastDraw();
  assert.equal(drawn.character, shadow);
  assert.deepEqual(plain(env.appearanceNames(drawn)),
    ["BodyBase", "Makeup", "Armbinder", "LatexDress"],
    "live restraints and pose return while fresh clothing snapshot is frozen");
  assert.deepEqual(plain(drawn.activePose), ["Kneel", "BaseUpper"]);
  assert.equal(env.chatAction("ItemChange", clothingMeta), true);
  assert.equal(env.chatAction("ItemChange", restraintMeta), false);

  // Re-enabling restraints while already restrained captures the current real
  // state, and later clothing changes still use the earlier clothing snapshot.
  env.set({ clothing: true, restraints: true });
  env.draw(env.player);
  drawn = env.lastDraw();
  assert.deepEqual(plain(env.appearanceNames(drawn)),
    ["BodyBase", "Makeup", "LatexDress", "Armbinder"],
    "enabling while already restrained and clothed preserves current visible state");
  assert.deepEqual(plain(drawn.activePose), ["Kneel", "BaseUpper"]);

  const rope = env.makeItem(env.groups.arms, { Asset: { Name: "Rope", Group: env.groups.arms } });
  const jacket = env.makeItem(env.groups.hands, { Asset: { Name: "Jacket", Group: env.groups.hands } });
  env.player.Appearance = [body, makeup, latex, armbinder, rope, jacket];
  env.player.ActivePose = ["AllFours"];
  env.refresh(env.player);
  env.draw(env.player);
  drawn = env.lastDraw();
  assert.deepEqual(plain(env.appearanceNames(drawn)),
    ["BodyBase", "Makeup", "LatexDress", "Armbinder"],
    "restraint snapshot stays frozen at re-enable state; clothing snapshot also preserved");
  assert.deepEqual(plain(drawn.activePose), ["Kneel", "BaseUpper"]);

  // Clear releases everything and returns to the real current state.
  assert.deepEqual(plain(env.clear()), { clothing: false, restraints: false });
  assert.equal(env.hooks.count("DrawCharacter"), 0);
  assert.equal(env.hooks.count("ChatRoomLeave"), 0);
  env.draw(env.player);
  drawn = env.lastDraw();
  assert.equal(drawn.character, env.player);
  assert.deepEqual(plain(env.appearanceNames(drawn)),
    ["BodyBase", "Makeup", "LatexDress", "Armbinder", "Rope", "Jacket"]);
  assert.deepEqual(plain(drawn.activePose), ["AllFours"]);
  assert.deepEqual(plain(drawn.poseMapping), { BodyFull: "AllFours" });
});

test("executor ignores legacy Both alongside individual preferences and rejects Both-only commands", () => {
  const env = createEnv();
  const { body, dress } = outfit(env);
  env.player.Appearance = [body, dress];
  env.refresh(env.player);

  const legacy = env.set({ clothing: false, restraints: true, both: true });
  assert.deepEqual(plain(legacy), { clothing: false, restraints: true },
    "obsolete Both never overrides individual preferences");
  assert.equal(Object.prototype.hasOwnProperty.call(legacy, "both"), false);
  assert.deepEqual(plain(env.get()), { clothing: false, restraints: true });
  assert.throws(() => env.set({ both: true }), /invalid/i,
    "Both-only payload is not a valid Perception command");
  assert.throws(() => env.set({ both: false }), /invalid/i);
  assert.deepEqual(plain(env.get()), { clothing: false, restraints: true },
    "invalid legacy payload leaves the individual state intact");

  const bothOn = env.set({ clothing: true, restraints: true, both: false });
  assert.deepEqual(plain(bothOn), { clothing: true, restraints: true },
    "simultaneous individual options stay enabled; obsolete Both is ignored");
  assert.equal(env.hooks.count("DrawCharacter"), 1);
  assert.equal(env.hooks.count("ChatRoomMenuButtonVisualState"), 1);
  env.cleanup();
  assert.equal(env.hooks.count(), 0);
});

test("lifecycle handles room transitions, missing Player, reconnect cleanup and hook chaining", () => {
  const env = createEnv();
  const { body, makeup, dress, shoes } = outfit(env);
  env.player.Appearance = [body, dress, makeup, shoes];
  env.refresh(env.player);
  env.set({ clothing: true, restraints: false });
  const latex = env.makeItem(env.groups.cloth, { Asset: { Name: "LatexDress", Group: env.groups.cloth } });
  env.player.Appearance = [body, makeup, latex];
  env.refresh(env.player);
  env.draw(env.player);
  assert.deepEqual(plain(env.appearanceNames(env.lastDraw())), ["BodyBase", "Makeup", "Dress", "Shoes"]);

  // Another mod's hooks installed while Perception is active remain chained.
  const removeOtherHooks = env.registerOtherModHooks();
  env.draw(env.player);
  assert.equal(env.hooksCounters.otherModCalls, 1, "other mod hook before Perception runs");
  assert.equal(env.hooksCounters.afterModCalls, 1, "other mod hook after Perception runs");
  assert.equal(env.hooksCounters.afterModSawShadow, true, "hook chain passes the shadow through");

  // Room leave releases stale snapshots; real room state draws until the new
  // room's CharacterRefresh(Player) recaptures fresh state.
  const roomDress = env.makeItem(env.groups.cloth, { Asset: { Name: "RoomDress", Group: env.groups.cloth } });
  env.player.Appearance = [body, makeup, roomDress];
  env.window.ChatRoomLeave();
  assert.equal(env.hooks.count("DrawCharacter"), 3, "shadow draw hook replaced by meter-preservation draw hook; other mod hooks remain");
  assert.equal(env.hooks.count("CharacterRefresh"), 1, "one temporary recapture listener installed");
  assert.equal(env.hooks.count("ChatRoomLeave"), 1, "room lifecycle hooks remain while active");
  env.draw(env.player);
  assert.equal(env.lastDraw().realPlayer, true, "stale snapshot is not shown");
  assert.deepEqual(plain(env.appearanceNames(env.lastDraw())), ["BodyBase", "Makeup", "RoomDress"]);

  env.refresh(env.player);
  assert.equal(env.hooks.count("CharacterRefresh"), 1, "recapture listener replaced by presentation hook");
  assert.equal(env.hooks.count("DrawCharacter"), 3, "one presentation draw hook alongside the other mod hooks");
  env.draw(env.player);
  assert.equal(env.lastDraw().realPlayer, false);
  assert.deepEqual(plain(env.appearanceNames(env.lastDraw())), ["BodyBase", "Makeup", "RoomDress"],
    "fresh snapshot captured from the new room state");

  // ChatRoomSync releases stale snapshots and recaptures fresh state when
  // its (possibly synchronous) result completes, even without a refresh.
  const syncDress = env.makeItem(env.groups.cloth, { Asset: { Name: "SyncDress", Group: env.groups.cloth } });
  env.player.Appearance = [body, makeup, syncDress];
  env.window.ChatRoomSync();
  assert.equal(env.hooks.count("DrawCharacter"), 3, "one presentation draw hook after sync completes");
  assert.equal(env.hooks.count("CharacterRefresh"), 1);
  env.draw(env.player);
  assert.deepEqual(plain(env.appearanceNames(env.lastDraw())), ["BodyBase", "Makeup", "SyncDress"]);

  // Repeated toggles never duplicate hooks or chat handlers.
  for (let index = 0; index < 4; index += 1) {
    env.set({ clothing: false, restraints: false });
    env.set({ clothing: true, restraints: false });
  }
  assert.equal(env.hooks.count("DrawCharacter"), 3);
  assert.equal(env.hooks.count("CharacterRefresh"), 1);
  assert.equal(env.hooks.count("ChatRoomLeave"), 1);
  assert.equal(env.hooks.count("ChatRoomSync"), 1);
  assert.equal(env.window.ChatRoomMessageHandlers.length, 1);

  // Cleanup tears down commands, hooks, chat filter and shadow; other mod hooks remain.
  env.cleanup();
  assert.equal(env.puppetCommands.size, 0, "commands unregistered");
  assert.equal(env.hooks.count("DrawCharacter"), 2, "only the other mod's two hooks remain");
  assert.equal(env.hooks.count("CharacterRefresh"), 0);
  assert.equal(env.hooks.count("ChatRoomLeave"), 0);
  assert.equal(env.hooks.count("ChatRoomSync"), 0);
  assert.equal(env.window.ChatRoomMessageHandlers.length, 0);
  assert.equal(env.window.Character.some(character => character.CharacterID === SHADOW_ID), false,
    "shadow character removed from Character array");
  const otherCallsBefore = env.hooksCounters.afterModCalls;
  env.draw(env.player);
  assert.equal(env.lastDraw().realPlayer, true, "real Player draws after cleanup");
  assert.equal(env.hooksCounters.afterModCalls, otherCallsBefore + 1,
    "other mod hooks still run after cleanup");
  removeOtherHooks();
  env.cleanup();
  assert.equal(env.hooks.count(), 0, "cleanup is idempotent");

  // Reconnect/reload semantics: a new executor registration captures fresh
  // state when the persisted payload is re-applied.
  env.reloadExecutor();
  const reconnectDress = env.makeItem(env.groups.cloth, { Asset: { Name: "ReconnectDress", Group: env.groups.cloth } });
  env.player.Appearance = [body, makeup, reconnectDress];
  env.refresh(env.player);
  assert.deepEqual(plain(env.set({ clothing: true, restraints: false })), { clothing: true, restraints: false });
  env.draw(env.player);
  assert.deepEqual(plain(env.appearanceNames(env.lastDraw())), ["BodyBase", "Makeup", "ReconnectDress"]);
  const hidden = env.makeItem(env.groups.cloth, { Asset: { Name: "HiddenLater", Group: env.groups.cloth } });
  env.player.Appearance = [body, makeup, hidden];
  env.refresh(env.player);
  env.draw(env.player);
  assert.deepEqual(plain(env.appearanceNames(env.lastDraw())), ["BodyBase", "Makeup", "ReconnectDress"]);
  env.cleanup();
});

test("ChatRoomSync promise resolution recaptures when BC skips CharacterRefresh(Player)", async () => {
  const env = createEnv();
  const { body, makeup, dress } = outfit(env);
  env.player.Appearance = [body, dress, makeup];
  env.refresh(env.player);
  env.set({ clothing: true, restraints: false });
  env.draw(env.player);
  assert.deepEqual(plain(env.appearanceNames(env.lastDraw())), ["BodyBase", "Makeup", "Dress"]);

  const roomDress = env.makeItem(env.groups.cloth, { Asset: { Name: "RoomDress", Group: env.groups.cloth } });
  env.player.Appearance = [body, makeup, roomDress];
  env.window.ChatRoomData = { Name: "NewRoom" };
  env.setChatRoomSync(() => Promise.resolve("synced"));
  const promise = env.window.ChatRoomSync();
  assert.equal(env.hooks.count("DrawCharacter"), 1, "shadow substitution released but meter-preservation hook stays before sync completes");
  assert.equal(env.hooks.count("CharacterRefresh"), 1, "temporary recapture listener installed");
  env.draw(env.player);
  assert.equal(env.lastDraw().realPlayer, true, "stale snapshot is hidden while sync is pending");
  assert.deepEqual(plain(env.appearanceNames(env.lastDraw())), ["BodyBase", "Makeup", "RoomDress"]);

  assert.equal(await promise, "synced");
  assert.equal(env.hooks.count("DrawCharacter"), 1, "shadow draw hook active again after sync resolves");
  assert.equal(env.hooks.count("CharacterRefresh"), 1);
  env.draw(env.player);
  assert.equal(env.lastDraw().realPlayer, false);
  assert.deepEqual(plain(env.appearanceNames(env.lastDraw())), ["BodyBase", "Makeup", "RoomDress"],
    "fresh room state captured without CharacterRefresh(Player)");

  const laterDress = env.makeItem(env.groups.cloth, { Asset: { Name: "LaterDress", Group: env.groups.cloth } });
  env.player.Appearance = [body, makeup, laterDress];
  env.refresh(env.player);
  env.draw(env.player);
  assert.deepEqual(plain(env.appearanceNames(env.lastDraw())), ["BodyBase", "Makeup", "RoomDress"],
    "fresh snapshot stays frozen for later changes");

  // A failed sync (ChatRoomData left null) must not re-arm from stale data.
  env.window.ChatRoomData = null;
  env.setChatRoomSync(() => Promise.resolve());
  await env.window.ChatRoomSync();
  assert.equal(env.hooks.count("DrawCharacter"), 1, "failed sync keeps meter-preservation hook; real character stays visible");
  env.draw(env.player);
  assert.equal(env.lastDraw().realPlayer, true);
  assert.deepEqual(plain(env.appearanceNames(env.lastDraw())), ["BodyBase", "Makeup", "LaterDress"]);

  // The next successful async sync recaptures the current visible state.
  env.window.ChatRoomData = { Name: "NextRoom" };
  const nextDress = env.makeItem(env.groups.cloth, { Asset: { Name: "NextDress", Group: env.groups.cloth } });
  env.player.Appearance = [body, makeup, nextDress];
  env.setChatRoomSync(() => Promise.resolve("next"));
  assert.equal(await env.window.ChatRoomSync(), "next");
  env.draw(env.player);
  assert.equal(env.lastDraw().realPlayer, false);
  assert.deepEqual(plain(env.appearanceNames(env.lastDraw())), ["BodyBase", "Makeup", "NextDress"]);
  env.cleanup();
});

test("enabling without Player waits for a real character refresh and then captures fresh state", () => {
  const env = createEnv({ noPlayer: true });
  env.set({ clothing: true, restraints: true });
  assert.deepEqual(plain(env.get()), { clothing: true, restraints: true });
  assert.equal(env.hooks.count("DrawCharacter"), 1, "meter-preservation draw hook active without snapshots");
  assert.equal(env.window.ChatRoomMessageHandlers.length, 1, "chat filter still active");
  assert.equal(env.hooks.count("CharacterRefresh"), 1, "lightweight recapture listener installed");

  const { body, dress, makeup } = outfit(env);
  const player = env.makeCharacter({
    CharacterID: "PuppetPlayer",
    ID: 0,
    MemberNumber: PLAYER_MEMBER,
    Name: "Puppet",
    Nickname: "Pup",
    LabelColor: "#ffb3e6"
  });
  player.Appearance = [body, dress, makeup];
  env.setWindowPlayer(player);
  env.window.Character.push(player);
  env.refresh(player);
  assert.equal(env.hooks.count("CharacterRefresh"), 1);
  assert.equal(env.hooks.count("DrawCharacter"), 1, "shadow presentation activates once snapshots exist with one draw hook");
  env.draw(player);
  assert.equal(env.lastDraw().realPlayer, false);
  assert.deepEqual(plain(env.appearanceNames(env.lastDraw())), ["BodyBase", "Makeup", "Dress"]);

  const next = env.makeItem(env.groups.cloth, { Asset: { Name: "NextDress", Group: env.groups.cloth } });
  player.Appearance = [body, makeup, next];
  env.refresh(player);
  env.draw(player);
  assert.deepEqual(plain(env.appearanceNames(env.lastDraw())), ["BodyBase", "Makeup", "Dress"]);
  env.cleanup();
});

test("executor rejects invalid payloads, uses one draw rebuild per refresh, and keeps idle overhead at zero", () => {
  const env = createEnv();
  const { body, dress, makeup, shoes } = outfit(env);
  env.player.Appearance = [body, dress, makeup, shoes];
  env.refresh(env.player);

  // Inactive: zero hooks or chat handlers.
  assert.equal(env.hooks.count(), 0);
  assert.equal(env.window.ChatRoomMessageHandlers.length, 0);
  env.draw(env.player);
  assert.equal(env.lastDraw().realPlayer, true);

  env.set({ clothing: true, restraints: false });
  for (const invalid of [
    undefined, null, [], "set", {},
    { clothing: true },
    { restraints: false },
    { clothing: 1, restraints: false },
    { clothing: true, restraints: "no" }
  ]) {
    assert.throws(() => env.set(invalid), /settings are invalid/);
  }
  assert.deepEqual(plain(env.get()), { clothing: true, restraints: false });
  assert.equal(env.hooks.count("DrawCharacter"), 1, "invalid payload does not add hooks");

  const refreshesBefore = env.shadowRefreshes.length;
  env.draw(env.player);
  assert.equal(env.shadowRefreshes.length, refreshesBefore + 1, "shadow built once on first draw");
  for (let index = 0; index < 6; index += 1) env.draw(env.player);
  assert.equal(env.shadowRefreshes.length, refreshesBefore + 1,
    "repeated draws without a refresh do not rebuild the shadow");

  // Real Player refresh marks the shadow dirty once; unrelated character refresh does not.
  env.refresh(env.player);
  assert.equal(env.shadowRefreshes.length, refreshesBefore + 1, "refresh is lazy and does not rebuild immediately");
  env.draw(env.player);
  assert.equal(env.shadowRefreshes.length, refreshesBefore + 2, "player refresh rebuilds shadow once");
  env.refresh(env.otherPlayer);
  env.draw(env.player);
  assert.equal(env.shadowRefreshes.length, refreshesBefore + 2, "unrelated character refresh does not rebuild");

  // Drawing the shadow never mutates the real character.
  const realBefore = JSON.stringify({
    appearance: env.appearanceNames(env.player.Appearance),
    activePose: env.player.ActivePose,
    poseMapping: env.player.PoseMapping
  });
  env.draw(env.player);
  env.draw(env.player);
  assert.equal(JSON.stringify({
    appearance: env.appearanceNames(env.player.Appearance),
    activePose: env.player.ActivePose,
    poseMapping: env.player.PoseMapping
  }), realBefore, "real Player appearance/pose stays untouched by local draws");
  env.cleanup();

  // Static performance / safety checks across all Perception runtime modules.
  const forbidden = [
    [/\bsetInterval\s*\(/, "setInterval polling"],
    [/\bsetTimeout\s*\(/, "setTimeout scheduling"],
    [/\brequestAnimationFrame\s*\(/, "animation-frame polling"],
    [/\bMutationObserver\b/, "MutationObserver"],
    [/\bResizeObserver\b/, "ResizeObserver"],
    [/\bServerSend\s*\(/, "ServerSend network call"],
    [/\bChatRoomChat\b/, "chat packet construction"],
    [/\bfetch\s*\(/, "fetch network call"],
    [/\bXMLHttpRequest\b/, "XMLHttpRequest"],
    [/\bWebSocket\b/, "WebSocket"],
    [/\baddEventListener\s*\(/, "DOM event listener registration"],
    [/\binnerHTML\b/, "innerHTML assignment"],
    [/\beval\s*\(/, "eval"],
    [/\bnew\s+Function\s*\(/, "new Function"],
    [/\blocalStorage\b/, "direct localStorage"]
  ];
  for (const file of RUNTIME_FILES) {
    const source = read(file);
    assert.doesNotThrow(() => new vm.Script(source, { filename: file }), file + " parses");
    for (const [pattern, label] of forbidden) {
      assert.equal(pattern.test(source), false, file + " must not use " + label);
    }
  }
  const executor = read("Features/Executors/Perception.js");
  for (const token of ["perception.set", "perception.clear", "perception.get", "ChatRoomLeave", "ChatRoomSync"]) {
    assert.ok(executor.includes(token), "executor keeps " + token);
  }
  const presentation = read("Features/Perception-Presentation.js");
  assert.ok(presentation.includes('"DrawCharacter"') && presentation.includes('"CharacterRefresh"'));
  assert.ok(presentation.includes("CharacterLoadSimple"));
});

test("Control-State, Puppet-Core fallback and Activity-Log recognise perception", () => {
  const window = { console: silentConsole };
  window.window = window;
  const context = vm.createContext({ window, console: silentConsole });
  vm.runInContext(read("Core/Control-State.js"), context, { filename: "Core/Control-State.js" });
  vm.runInContext(read("Core/Activity-Log.js"), context, { filename: "Core/Activity-Log.js" });
  const Controls = window.PuppetClientControls;
  for (const action of ["set", "clear", "get"]) {
    const spec = Controls.classifyCommand("perception." + action);
    assert.ok(spec);
    assert.equal(spec.controlId, "perception");
    assert.equal(spec.action, action);
    assert.equal(spec.persistent, action !== "get");
  }
  assert.equal(Controls.effectiveEnabled("perception", { clothing: true, restraints: false }), true);
  assert.equal(Controls.effectiveEnabled("perception", { clothing: false, restraints: true }), true);
  assert.equal(Controls.effectiveEnabled("perception", { clothing: true, restraints: true }), true);
  assert.equal(Controls.effectiveEnabled("perception", { clothing: false, restraints: false }), false);
  assert.equal(Controls.effectiveEnabled("perception", { clothing: true, restraints: true }, "clear"), false);
  assert.equal(window.PuppetClientActivityLog.controlLabel("perception"), "Perception");
  assert.ok(read("Core/Puppet-Core.js").includes('controlId === "perception"'),
    "Puppet-Core fallback recognises perception");
});

async function flushPersistence() {
  for (let i = 0; i < 8; i += 1) await new Promise(resolve => setImmediate(resolve));
}

async function createPersistenceEnv(options = {}) {
  const hooks = makeHookHarness();
  const ownId = String(PLAYER_MEMBER);
  const puppeteerId = String(OTHER_MEMBER);
  const bodyGroup = { Name: "BodyUpper", Group: "BodyUpper", Category: "Body", Clothing: false };
  const clothGroup = { Name: "Cloth", Group: "Cloth", Category: "Clothing", Clothing: true };
  const body = { Asset: { Name: "BodyBase", Group: bodyGroup }, Group: "BodyUpper" };
  const item = name => ({ Asset: { Name: name, Group: clothGroup }, Group: "Cloth" });
  const player = {
    CharacterID: "PuppetPlayer",
    ID: 0,
    MemberNumber: Number(ownId),
    Name: "Puppet",
    ExtensionSettings: {},
    Appearance: options.appearance || [body, item("Dress")],
    ActivePose: [],
    PoseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
    ActivePoseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" }
  };
  if (options.initial !== undefined) player.ExtensionSettings.PuppetClient = plain(options.initial);
  const drawCalls = [];
  const window = {
    console: silentConsole,
    Player: player,
    Character: [player],
    localStorage: { getItem: () => null },
    PuppetClientAccountStore: null,
    ChatRoomMessageHandlers: [],
    ChatRoomRegisterMessageHandler(handler) { window.ChatRoomMessageHandlers.push(handler); },
    ServerPlayerExtensionSettingsSync() {},
    CharacterLoadSimple(id) {
      const shadow = {
        CharacterID: id,
        IsPlayer: () => false,
        Appearance: [],
        ActivePose: [],
        PoseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
        ActivePoseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
        MustDraw: true
      };
      const index = window.Character.findIndex(character => character.CharacterID === id);
      if (index >= 0) window.Character[index] = shadow;
      else window.Character.push(shadow);
      return shadow;
    }
  };
  window.window = window;
  const context = vm.createContext({ window, console: silentConsole, Date, Math, setTimeout, clearTimeout });
  for (const file of ["Core/Control-State.js", "Core/Storage.js", "Core/Puppet-Core.js"]) {
    vm.runInContext(read(file), context, { filename: file });
  }
  const store = window.PuppetClientStorage.create(ownId);
  window.PuppetClientAccountStore = store;
  const existing = player.ExtensionSettings.PuppetClient;
  if (!options.skipRelationship && !(existing && existing.relationship && existing.relationship.parent)) {
    const relationship = store.getRelationshipRecord();
    relationship.parent = { memberNumber: puppeteerId, bondId: "bond:perception" };
    store.saveRelationshipRecord(relationship);
  }

  const originalRefresh = (character) => {
    if (character) character.MustDraw = true;
    return character;
  };
  const originalDraw = (character) => {
    drawCalls.push({
      character,
      names: ((character && character.Appearance) || []).map(entry =>
        entry && entry.Asset ? entry.Asset.Name : String(entry && entry.Group))
    });
    return character;
  };
  window.CharacterRefresh = (...args) => hooks.dispatch("CharacterRefresh", args, originalRefresh);
  window.DrawCharacter = (...args) => hooks.dispatch("DrawCharacter", args, originalDraw);
  window.ChatRoomLeave = (...args) => hooks.dispatch("ChatRoomLeave", args, () => "left");
  window.ChatRoomSync = (...args) => hooks.dispatch("ChatRoomSync", args, () => Promise.resolve("synced"));
  window.PuppetClientModSDK = { api: { hookFunction: hooks.hookFunction } };
  let moduleDefinition = null;
  window.PuppetClientPuppetFeatures = {
    registerModule(definition) { moduleDefinition = definition; }
  };
  for (const file of RUNTIME_FILES) {
    vm.runInContext(read(file), context, { filename: file });
  }
  const puppet = window.PuppetClientPuppetCore.create({
    id: ownId,
    authorizePuppeteer: id => String(id) === puppeteerId
  });
  const cleanup = moduleDefinition.register(puppet);
  let handler = null;
  const sent = [];
  puppet.attachTransport({
    subscribe(fn) { handler = fn; return () => { if (handler === fn) handler = null; }; },
    send(packet) { sent.push(plain(packet)); return true; }
  });
  function shadowDraw() {
    for (let index = drawCalls.length - 1; index >= 0; index -= 1) {
      if (drawCalls[index].character && drawCalls[index].character.CharacterID === SHADOW_ID) return drawCalls[index];
    }
    return null;
  }
  return {
    window, player, store, puppet, hooks, drawCalls, shadowDraw, cleanup,
    snapshot: () => plain(player.ExtensionSettings.PuppetClient),
    async send(fields) {
      assert.ok(handler, "transport subscriber attached");
      handler({
        protocol: "PUPPET/1", version: 1, kind: "command",
        from: puppeteerId, to: ownId, feature: "perception", sentAt: Date.now(),
        ...fields
      });
      await flushPersistence();
      return sent[sent.length - 1];
    }
  };
}

test("real Puppet-Core persists, restores and rejects invalid perception commands", async () => {
  const env = await createPersistenceEnv();
  const setReply = await env.send({
    requestId: "perception-set-1", command: "perception.set",
    payload: { clothing: true, restraints: false },
    controlRevision: 1, operationId: "op-perception-1"
  });
  assert.equal(setReply.status, "ok");
  assert.equal(setReply.command, "perception.set");
  assert.equal(setReply.controlId, "perception");
  assert.deepEqual(plain(setReply.result), { clothing: true, restraints: false });
  const record = env.store.getImposedControl("2002", "perception");
  assert.equal(record.status, "active");
  assert.equal(record.enabled, true);
  assert.deepEqual(plain(record.payload), { clothing: true, restraints: false });
  assert.equal(env.hooks.count("DrawCharacter"), 1, "presentation hook installed by persisted set");
  assert.equal(env.window.ChatRoomMessageHandlers.length, 1, "chat handler installed by persisted set");
  env.window.DrawCharacter(env.player, 400, 200, 1, true, true);
  assert.deepEqual(plain(env.shadowDraw().names), ["BodyBase", "Dress"]);

  const getReply = await env.send({
    requestId: "perception-get-1", command: "perception.get", payload: {}
  });
  assert.equal(getReply.status, "ok");
  assert.deepEqual(plain(getReply.result), { clothing: true, restraints: false });
  assert.equal(getReply.controlRevision, undefined, "get is observational and non-persistent");

  const invalidReply = await env.send({
    requestId: "perception-bad-1", command: "perception.set", payload: { clothing: true },
    controlRevision: 2, operationId: "op-perception-bad"
  });
  assert.equal(invalidReply.status, "error");
  assert.equal(invalidReply.error.code, "EXECUTION_ERROR");
  const afterInvalid = env.store.getImposedControl("2002", "perception");
  assert.equal(afterInvalid.revision, 1, "invalid payload is never persisted");
  assert.deepEqual(plain(afterInvalid.payload), { clothing: true, restraints: false });
  assert.equal(env.hooks.count("DrawCharacter"), 1, "rollback keeps the active illusion");

  const clearReply = await env.send({
    requestId: "perception-clear-1", command: "perception.clear", payload: {},
    controlRevision: 2, operationId: "op-perception-clear"
  });
  assert.equal(clearReply.status, "ok");
  assert.equal(clearReply.controlId, "perception");
  const tombstone = env.store.getImposedControl("2002", "perception");
  assert.equal(tombstone.enabled, false);
  assert.equal(tombstone.status, "disabled");
  assert.equal(env.hooks.count(), 0, "clear removes all Perception hooks");
  assert.equal(env.window.ChatRoomMessageHandlers.length, 0, "clear removes the chat filter");

  const restoreSet = await env.send({
    requestId: "perception-set-2", command: "perception.set", payload: { clothing: true, restraints: true },
    controlRevision: 3, operationId: "op-perception-2"
  });
  assert.equal(restoreSet.status, "ok");
  const persisted = env.snapshot();
  env.cleanup();
  env.puppet.stop();

  const clothGroup = { Name: "Cloth", Group: "Cloth", Category: "Clothing", Clothing: true };
  const body = { Asset: { Name: "BodyBase", Group: { Name: "BodyUpper", Group: "BodyUpper", Category: "Body", Clothing: false } }, Group: "BodyUpper" };
  const coat = { Asset: { Name: "Coat", Group: clothGroup }, Group: "Cloth" };
  const restarted = await createPersistenceEnv({
    initial: persisted,
    skipRelationship: true,
    appearance: [body, coat]
  });
  assert.equal(restarted.hooks.count(), 0, "nothing applied before restore");
  const restored = await restarted.puppet.restorePersistedCommands();
  assert.deepEqual(plain(restored), ["perception"]);
  assert.equal(restarted.store.getImposedControl("2002", "perception").status, "active");
  assert.equal(restarted.hooks.count("DrawCharacter"), 1, "restore re-arms presentation");
  assert.equal(restarted.window.ChatRoomMessageHandlers.length, 1, "restore re-arms chat filter");
  restarted.window.DrawCharacter(restarted.player, 400, 200, 1, true, true);
  assert.deepEqual(plain(restarted.shadowDraw().names), ["BodyBase", "Coat"],
    "restore captures fresh current clothing instead of stale saved appearance");

  const skirt = { Asset: { Name: "Skirt", Group: clothGroup }, Group: "Cloth" };
  restarted.player.Appearance = [body, skirt];
  restarted.window.CharacterRefresh(restarted.player, true, true);
  restarted.window.DrawCharacter(restarted.player, 400, 200, 1, true, true);
  assert.deepEqual(plain(restarted.shadowDraw().names), ["BodyBase", "Coat"], "restored snapshot stays frozen");
  restarted.cleanup();
  restarted.puppet.stop();
});

const FORCED_POSE_CASES = Object.freeze([
  {
    pose: "Kneel",
    activePose: ["Kneel", "BaseUpper"],
    mapping: { BodyUpper: "BaseUpper", BodyLower: "Kneel" },
    height: -250,
    yOffset: 250
  },
  {
    pose: "AllFours",
    activePose: ["AllFours"],
    mapping: { BodyFull: "AllFours" },
    height: -560,
    yOffset: 560
  },
  {
    pose: "Hogtied",
    activePose: ["Hogtied"],
    mapping: { BodyFull: "Hogtied" },
    height: -575,
    yOffset: 575
  }
]);

function forcedRestraint(env, pose) {
  return env.makeItem(env.groups.arms, {
    Asset: { Name: "Restraint" + pose, Group: env.groups.arms },
    Property: { SetPose: [pose] }
  });
}

test("forced kneeling, all fours and hogtie preserve the previous standing pose and vertical position locally", () => {
  for (const scenario of FORCED_POSE_CASES) {
    const { pose, activePose, mapping, height: forcedHeight, yOffset: forcedYOffset } = scenario;
    const env = createEnv();
    const { body, dress } = outfit(env);
    env.player.Appearance = [body, dress];
    env.player.ActivePose = ["BaseUpper", "BaseLower"];
    env.refresh(env.player);
    env.draw(env.player);
    assert.equal(env.lastDraw().realPlayer, true);
    assert.equal(env.player.HeightModifier, 0);

    env.set({ clothing: false, restraints: true });
    env.draw(env.player);
    let drawn = env.lastDraw();
    assert.equal(drawn.character, env.findShadow());
    assert.equal(drawn.heightModifier, 0);
    assert.equal(drawn.yOffset, 0);

    const before = env.drawCalls.length;
    const restraint = forcedRestraint(env, pose);
    env.player.Appearance = [body, dress, restraint];
    env.player.ActivePose = activePose.slice();
    env.refresh(env.player);
    assert.deepEqual(plain(env.player.PoseMapping), plain(mapping),
      pose + " maps to the real BC pose category (BodyFull for all fours/hogtie)");
    assert.equal(env.player.HeightModifier, forcedHeight, pose + " updates the real forced height");

    env.draw(env.player);
    assert.equal(env.drawCalls.length, before + 1, "no temporary real forced-pose frame is drawn");
    drawn = env.lastDraw();
    assert.equal(drawn.character, env.findShadow());
    assert.deepEqual(plain(drawn.poseMapping), { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
      pose + " keeps the previous standing pose mapping");
    assert.deepEqual(plain(drawn.activePose), ["BaseUpper", "BaseLower"]);
    assert.equal(drawn.heightModifier, 0, pose + " keeps the previous standing height modifier");
    assert.equal(drawn.heightRatio, 1);
    assert.equal(drawn.heightRatioProportion, 1);
    assert.equal(drawn.yOffset, 0, pose + " does not sink or move the local character down");
    assert.deepEqual(plain(env.player.ActivePose), activePose, "real pose stays forced");
    assert.equal(env.player.HeightModifier, forcedHeight, "real height stays forced");

    env.otherPlayer.Appearance = [body, dress, restraint];
    env.otherPlayer.ActivePose = activePose.slice();
    env.refresh(env.otherPlayer);
    env.draw(env.otherPlayer);
    const observed = env.lastDraw();
    assert.equal(observed.character, env.otherPlayer, "another character is never substituted");
    assert.notEqual(observed.character, env.findShadow());
    assert.deepEqual(plain(observed.poseMapping), plain(mapping),
      "another player sees the real forced pose");
    assert.equal(observed.heightModifier, forcedHeight);
    assert.equal(observed.yOffset, forcedYOffset);
    env.cleanup();
  }
});

test("non-standing baseline, pose switching, disable/re-enable and room changes preserve vertical position", () => {
  const env = createEnv();
  const { body, dress } = outfit(env);
  env.player.Appearance = [body, dress];
  env.player.ActivePose = ["Kneel", "BaseUpper"];
  env.refresh(env.player);
  assert.deepEqual(plain(env.player.PoseMapping), { BodyUpper: "BaseUpper", BodyLower: "Kneel" });
  assert.equal(env.player.HeightModifier, -250);
  env.set({ clothing: false, restraints: true });
  env.draw(env.player);
  let drawn = env.lastDraw();
  assert.equal(drawn.character, env.findShadow());
  assert.deepEqual(plain(drawn.activePose), ["Kneel", "BaseUpper"], "frozen baseline is the real kneeling pose, not hardcoded standing");
  assert.deepEqual(plain(drawn.poseMapping), { BodyUpper: "BaseUpper", BodyLower: "Kneel" });
  assert.equal(drawn.heightModifier, -250);
  assert.equal(drawn.yOffset, 250);

  for (const scenario of FORCED_POSE_CASES.slice(1)) {
    const { pose, activePose, mapping, height: forcedHeight } = scenario;
    const restraint = forcedRestraint(env, pose);
    env.player.Appearance = [body, dress, restraint];
    env.player.ActivePose = activePose.slice();
    env.refresh(env.player);
    assert.deepEqual(plain(env.player.PoseMapping), plain(mapping));
    env.draw(env.player);
    drawn = env.lastDraw();
    assert.equal(drawn.character, env.findShadow(), pose + " keeps the frozen kneeling shadow");
    assert.deepEqual(plain(drawn.activePose), ["Kneel", "BaseUpper"]);
    assert.deepEqual(plain(drawn.poseMapping), { BodyUpper: "BaseUpper", BodyLower: "Kneel" });
    assert.equal(drawn.heightModifier, -250, pose + " keeps the previous kneeling height");
    assert.equal(drawn.yOffset, 250, pose + " keeps the previous kneeling position");
    assert.equal(env.player.HeightModifier, forcedHeight);
  }

  env.set({ clothing: false, restraints: false });
  env.draw(env.player);
  drawn = env.lastDraw();
  assert.equal(drawn.character, env.player, "disabling Restraint Perception shows the real character immediately");
  assert.deepEqual(plain(drawn.activePose), ["Hogtied"]);
  assert.deepEqual(plain(drawn.poseMapping), { BodyFull: "Hogtied" });
  assert.equal(drawn.heightModifier, -575);
  assert.equal(drawn.yOffset, 575);

  env.set({ clothing: false, restraints: true });
  env.draw(env.player);
  drawn = env.lastDraw();
  assert.equal(drawn.character, env.findShadow());
  assert.deepEqual(plain(drawn.activePose), ["Hogtied"], "re-enabling captures the current visible pose");
  assert.deepEqual(plain(drawn.poseMapping), { BodyFull: "Hogtied" });
  assert.equal(drawn.heightModifier, -575);
  const allFoursRestraint = forcedRestraint(env, "AllFours");
  env.player.Appearance = [body, dress, allFoursRestraint];
  env.player.ActivePose = ["AllFours"];
  env.refresh(env.player);
  env.draw(env.player);
  drawn = env.lastDraw();
  assert.equal(drawn.character, env.findShadow());
  assert.equal(drawn.heightModifier, -575, "new forced pose keeps the re-enabled baseline height");
  assert.equal(drawn.yOffset, 575);
  assert.equal(env.player.HeightModifier, -560);

  env.window.ChatRoomData = { Name: "Next" };
  env.window.ChatRoomSync();
  env.draw(env.player);
  drawn = env.lastDraw();
  assert.equal(drawn.character, env.findShadow(), "sync recaptures the new room baseline");
  assert.deepEqual(plain(drawn.activePose), ["AllFours"]);
  assert.deepEqual(plain(drawn.poseMapping), { BodyFull: "AllFours" });
  assert.equal(drawn.heightModifier, -560);
  assert.equal(drawn.yOffset, 560);
  const hogtieRestraint = forcedRestraint(env, "Hogtied");
  env.player.Appearance = [body, dress, hogtieRestraint];
  env.player.ActivePose = ["Hogtied"];
  env.refresh(env.player);
  env.draw(env.player);
  drawn = env.lastDraw();
  assert.equal(drawn.character, env.findShadow());
  assert.deepEqual(plain(drawn.activePose), ["AllFours"], "room-change baseline hides the later forced hogtie");
  assert.deepEqual(plain(drawn.poseMapping), { BodyFull: "AllFours" });
  assert.equal(drawn.heightModifier, -560);
  assert.equal(drawn.yOffset, 560);
  assert.equal(env.player.HeightModifier, -575, "real room/hogtie state remains authoritative");
  env.cleanup();

  env.reloadExecutor();
  env.set({ clothing: false, restraints: true });
  env.draw(env.player);
  drawn = env.lastDraw();
  assert.equal(drawn.character, env.findShadow(), "reconnect captures current visible pose instead of an outdated one");
  assert.deepEqual(plain(drawn.activePose), ["Hogtied"]);
  assert.deepEqual(plain(drawn.poseMapping), { BodyFull: "Hogtied" });
  assert.equal(drawn.heightModifier, -575);
  assert.equal(drawn.yOffset, 575);
  env.cleanup();
});

test("frozen PoseRefresh and non-default height settings preserve position when a restraint item forces a pose", () => {
  const env = createEnv();
  const { body, dress } = outfit(env);
  const heightItem = env.makeItem(env.groups.height, {
    Asset: { Name: "Short", Group: env.groups.height, ZoomModifier: 0.8 }
  });
  dress.Asset.OverrideHeight = { Height: 0, Priority: 10, HeightRatioProportion: 0.5 };
  env.player.Appearance = [body, heightItem, dress];
  env.player.ActivePose = ["BaseUpper", "BaseLower"];
  env.refresh(env.player);
  env.draw(env.player);
  let drawn = env.lastDraw();
  assert.equal(drawn.character, env.player);
  assert.equal(drawn.heightModifier, 0);
  assert.equal(drawn.heightRatio, 0.8, "Height item drives BC HeightRatio");
  assert.equal(drawn.heightRatioProportion, 0.5, "asset OverrideHeight proportion is applied");
  assert.equal(Math.round(drawn.yOffset), 100,
    "standing baseline uses the non-default height and proportion");

  env.set({ clothing: false, restraints: true });
  env.draw(env.player);
  drawn = env.lastDraw();
  assert.equal(drawn.character, env.findShadow());
  assert.deepEqual(plain(drawn.poseMapping), { BodyUpper: "BaseUpper", BodyLower: "BaseLower" });
  assert.equal(drawn.heightModifier, 0);
  assert.equal(drawn.heightRatio, 0.8);
  assert.equal(drawn.heightRatioProportion, 0.5);
  assert.equal(Math.round(drawn.yOffset), 100);

  // The new restraint forces AllFours through its SetPose property alone; the
  // real character updates its pose mapping in PoseRefresh, while the frozen
  // shadow keeps its old Appearance/pose and previous vertical position.
  const forcing = env.makeItem(env.groups.arms, {
    Asset: { Name: "ForcedFours", Group: env.groups.arms },
    Property: { SetPose: ["AllFours"] }
  });
  env.player.Appearance = [body, heightItem, dress, forcing];
  env.refresh(env.player);
  assert.deepEqual(plain(env.player.ActivePose), ["BaseUpper", "BaseLower"],
    "active pose input is unchanged; item SetPose drives the real pose in PoseRefresh");
  assert.deepEqual(plain(env.player.PoseMapping), { BodyFull: "AllFours" });
  assert.equal(env.player.HeightModifier, -560);
  assert.equal(env.player.HeightRatio, 0.8);
  assert.equal(env.player.HeightRatioProportion, 1, "higher-priority pose override replaces asset proportion");

  env.draw(env.player);
  drawn = env.lastDraw();
  assert.equal(drawn.character, env.findShadow());
  assert.deepEqual(plain(drawn.poseMapping), { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
    "frozen shadow PoseRefresh sees only frozen Appearance and old pose");
  assert.equal(drawn.heightModifier, 0);
  assert.equal(drawn.heightRatio, 0.8);
  assert.equal(drawn.heightRatioProportion, 0.5);
  assert.equal(Math.round(drawn.yOffset), 100,
    "puppet retains the previous apparent position exactly");

  env.otherPlayer.Appearance = [body, heightItem, dress, forcing];
  env.otherPlayer.ActivePose = ["BaseUpper", "BaseLower"];
  env.refresh(env.otherPlayer);
  env.draw(env.otherPlayer);
  const observed = env.lastDraw();
  assert.equal(observed.character, env.otherPlayer);
  assert.deepEqual(plain(observed.poseMapping), { BodyFull: "AllFours" },
    "other players see the item-forced all-fours pose");
  assert.equal(observed.heightModifier, -560);
  assert.equal(observed.heightRatio, 0.8);
  assert.equal(observed.heightRatioProportion, 1);
  assert.equal(Math.round(observed.yOffset), 648, "other players see the real lower position");

  env.set({ clothing: false, restraints: false });
  env.draw(env.player);
  drawn = env.lastDraw();
  assert.equal(drawn.character, env.player);
  assert.deepEqual(plain(drawn.poseMapping), { BodyFull: "AllFours" });
  assert.equal(drawn.heightModifier, -560);
  assert.equal(Math.round(drawn.yOffset), 648,
    "real character and position return immediately on disable");
  env.cleanup();
});

test("blocked-button presentation hooks stay active with Perception and never change real restriction state", () => {
  const env = createEnv();
  env.window.TextGet = key => ({
    MenuExit: "Leave this chat room",
    MenuDress: "Dress your character",
    MenuKneel: "Kneel down / Stand up"
  }[key] || key);
  env.setMenuVisualState("Blocked");
  assert.equal(env.window.ChatRoomMenuButtonVisualState("Dress").hoverText, "You are restrained",
    "without Perception the real blocked reason is visible");

  env.set({ clothing: true, restraints: false });
  assert.equal(env.hooks.count("ChatRoomMenuButtonVisualState"), 1);
  assert.equal(env.hooks.count("ChatRoomTopMenuSync"), 1);
  let dress = env.window.ChatRoomMenuButtonVisualState("Dress");
  assert.equal(dress.state, "Blocked", "real blocked state is preserved");
  assert.equal(dress.hoverText, "Dress your character", "restriction reason tooltip is hidden locally");
  assert.equal(env.window.ChatRoomMenuButtonVisualState("Exit").hoverText, "Leave this chat room");
  assert.equal(env.window.ChatRoomMenuButtonVisualState("Kneel").hoverText, "Kneel down / Stand up");

  env.set({ clothing: true, restraints: true });
  assert.equal(env.hooks.count("ChatRoomMenuButtonVisualState"), 1, "no duplicate button hooks");
  assert.equal(env.hooks.count("ChatRoomTopMenuSync"), 1);

  env.window.ChatRoomData = { Name: "Room" };
  env.window.ChatRoomLeave();
  assert.equal(env.hooks.count("ChatRoomMenuButtonVisualState"), 1, "room leave keeps the button illusion active");
  env.window.ChatRoomSync();
  assert.equal(env.hooks.count("ChatRoomMenuButtonVisualState"), 1, "room sync keeps the button illusion active");

  env.set({ clothing: false, restraints: false });
  assert.equal(env.hooks.count("ChatRoomMenuButtonVisualState"), 0, "disabling all Perception removes button hooks");
  assert.equal(env.hooks.count("ChatRoomTopMenuSync"), 0);
  assert.equal(env.window.ChatRoomMenuButtonVisualState("Dress").hoverText, "You are restrained",
    "real tooltip and blocked state return immediately");

  env.set({ clothing: false, restraints: true });
  assert.equal(env.hooks.count("ChatRoomMenuButtonVisualState"), 1, "Restraint Perception alone covers blocked buttons");
  env.cleanup();
  assert.equal(env.hooks.count("ChatRoomMenuButtonVisualState"), 0);
  assert.equal(env.hooks.count("ChatRoomTopMenuSync"), 0);
});

test("Restraint Perception wires indicator and audio suppression through apply, room transitions, rollback and cleanup", () => {
  const env = createEnv();
  const names = [
    "DrawStatus",
    "AudioPlaySoundForChatMessage",
    "AudioPlaySoundEffect",
    "AudioPlaySoundForAsset"
  ];
  for (const name of names) {
    assert.equal(env.hooks.count(name), 0, name + " has no hook before activation");
  }

  env.set({ clothing: true, restraints: false });
  for (const name of names) {
    assert.equal(env.hooks.count(name), 0,
      "clothing-only Perception leaves " + name + " untouched");
  }

  env.set({ clothing: true, restraints: true });
  for (const name of names) {
    assert.equal(env.hooks.count(name), 1,
      name + " installed once with Restraint Perception");
  }
  env.set({ clothing: true, restraints: true });
  for (const name of names) {
    assert.equal(env.hooks.count(name), 1, "repeated set never duplicates " + name);
  }

  env.window.ChatRoomData = { Name: "Room" };
  env.window.ChatRoomLeave();
  for (const name of names) {
    assert.equal(env.hooks.count(name), 1,
      "room leave keeps " + name + " while the option stays enabled");
  }
  env.window.ChatRoomSync();
  for (const name of names) {
    assert.equal(env.hooks.count(name), 1,
      "room sync keeps " + name + " while the option stays enabled");
  }

  env.set({ clothing: true, restraints: false });
  for (const name of names) {
    assert.equal(env.hooks.count(name), 0,
      "disabling Restraint Perception removes " + name + " immediately");
  }
  assert.equal(env.hooks.count("ChatRoomMenuButtonVisualState"), 1,
    "clothing-only Perception keeps the button presentation active");

  env.set({ clothing: false, restraints: true });
  for (const name of names) assert.equal(env.hooks.count(name), 1);
  env.cleanup();
  for (const name of names) {
    assert.equal(env.hooks.count(name), 0, "cleanup removes " + name);
  }
  assert.equal(env.hooks.count("DrawCharacter"), 0);
  assert.equal(env.hooks.count("CharacterRefresh"), 0);

  env.reloadExecutor();
  env.set({ clothing: false, restraints: true });
  for (const name of names) {
    assert.equal(env.hooks.count(name), 1,
      "reconnect/reload installs one " + name + " hook");
  }
  env.cleanup();
  for (const name of names) {
    assert.equal(env.hooks.count(name), 0);
  }
});
