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

function poseMappingFor(activePose) {
  const mapping = { BodyUpper: "BaseUpper", BodyLower: "BaseLower" };
  for (const pose of Array.isArray(activePose) ? activePose : []) {
    if (["Kneel", "KneelingSpread", "AllFours", "LegsClosed", "Spread", "BaseLower"].includes(pose)) {
      mapping.BodyLower = pose;
    } else if (["BackArms", "BaseUpper"].includes(pose)) {
      mapping.BodyUpper = pose;
    }
  }
  return mapping;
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
      neck: group("ItemNeck", { Category: "Item", Clothing: false })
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
    function makeCharacter(props) {
      return Object.assign({
        CharacterID: "Character" + (++seq),
        ID: seq,
        MemberNumber: 3000 + seq,
        Appearance: [],
        ActivePose: ["BaseUpper", "BaseLower"],
        PoseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
        HeightRatio: 1,
        HeightModifier: 0,
        BlinkFactor: 0,
        AssetFamily: "Female3DCG",
        IsPlayer() { return this === window.Player; }
      }, props || {});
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
    character.PoseMapping = poseMappingFor(character.ActivePose);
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
      ActivePose: [],
      PoseMapping: {},
      ActivePoseMapping: {},
      HeightRatio: 1,
      HeightModifier: 0,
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
  const armbinder = env.makeItem(env.groups.arms, { Asset: { Name: "Armbinder", Group: env.groups.arms } });
  const cuffs = env.makeItem(env.groups.arms, { Asset: { Name: "Cuffs", Group: env.groups.arms } });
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
  env.player.ActivePose = ["AllFours", "BackArms"];
  env.refresh(env.player);
  env.draw(env.player);
  drawn = env.lastDraw();
  assert.equal(drawn.character, shadow);
  assert.deepEqual(plain(env.appearanceNames(drawn)), ["BodyBase", "Dress", "Makeup"]);
  assert.deepEqual(plain(drawn.activePose), ["BaseUpper", "BaseLower"]);
  assert.deepEqual(plain(env.player.ActivePose), ["AllFours", "BackArms"],
    "real pose remains what other players see");
  assert.equal(env.player.PoseMapping.BodyLower, "AllFours");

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
  assert.deepEqual(plain(drawn.activePose), ["AllFours", "BackArms"]);
  assert.equal(env.chatAction("ItemChange", restraintMeta), false);
});

test("Both combines both illusions independently without corrupting snapshots", () => {
  const env = createEnv();
  const { body, makeup, dress, shoes } = outfit(env);
  env.player.Appearance = [body, dress, makeup, shoes];
  env.refresh(env.player);

  env.set({ clothing: true, restraints: true });
  assert.equal(env.hooks.count("DrawCharacter"), 1, "Both uses a single shared presentation pipeline");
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
  env.player.ActivePose = ["AllFours", "BackArms"];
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
  assert.deepEqual(plain(drawn.activePose), ["AllFours", "BackArms"]);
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
  assert.equal(env.hooks.count("DrawCharacter"), 2, "presentation hook removed; only other mod hooks remain");
  assert.equal(env.hooks.count("CharacterRefresh"), 1, "one temporary recapture listener installed");
  assert.equal(env.hooks.count("ChatRoomLeave"), 1, "room lifecycle hooks remain while active");
  env.draw(env.player);
  assert.equal(env.lastDraw().realPlayer, true, "stale snapshot is not shown");
  assert.deepEqual(plain(env.appearanceNames(env.lastDraw())), ["BodyBase", "Makeup", "RoomDress"]);

  env.refresh(env.player);
  assert.equal(env.hooks.count("CharacterRefresh"), 1, "recapture listener replaced by presentation hook");
  assert.equal(env.hooks.count("DrawCharacter"), 3, "presentation hook re-added alongside other mod hooks");
  env.draw(env.player);
  assert.equal(env.lastDraw().realPlayer, false);
  assert.deepEqual(plain(env.appearanceNames(env.lastDraw())), ["BodyBase", "Makeup", "RoomDress"],
    "fresh snapshot captured from the new room state");

  // ChatRoomSync releases stale snapshots and recaptures fresh state when
  // its (possibly synchronous) result completes, even without a refresh.
  const syncDress = env.makeItem(env.groups.cloth, { Asset: { Name: "SyncDress", Group: env.groups.cloth } });
  env.player.Appearance = [body, makeup, syncDress];
  env.window.ChatRoomSync();
  assert.equal(env.hooks.count("DrawCharacter"), 3, "presentation re-arms after sync completes");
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
  assert.equal(env.hooks.count("DrawCharacter"), 0, "stale presentation released before sync completes");
  assert.equal(env.hooks.count("CharacterRefresh"), 1, "temporary recapture listener installed");
  env.draw(env.player);
  assert.equal(env.lastDraw().realPlayer, true, "stale snapshot is hidden while sync is pending");
  assert.deepEqual(plain(env.appearanceNames(env.lastDraw())), ["BodyBase", "Makeup", "RoomDress"]);

  assert.equal(await promise, "synced");
  assert.equal(env.hooks.count("DrawCharacter"), 1, "illusion re-arms after sync resolves");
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
  assert.equal(env.hooks.count("DrawCharacter"), 0, "failed sync leaves real character visible");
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
  assert.equal(env.hooks.count("DrawCharacter"), 0, "no draw hook without snapshots");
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
  assert.equal(env.hooks.count("DrawCharacter"), 1, "presentation activates once snapshots exist");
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
