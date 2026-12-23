"use strict";

// Focused coverage for Perception restraint audio suppression. Uses a Node VM
// with the real Perception Shared + Audio modules and a simulated Bondage Club
// audio pipeline (AudioPlaySoundForChatMessage -> AudioActions ->
// AudioPlaySoundEffect, plus AudioPlaySoundForAsset from Struggle). Verifies
// restraint sound suppression for the local Player only, unrelated audio and
// preferences remain untouched, and disable/destroy restore audio immediately.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const sharedSource = read("Features/Perception-Shared.js");
const audioSource = read("Features/Perception-Audio.js");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

const PLAYER_MEMBER = 1001;
const OTHER_MEMBER = 2002;

function makeHookHarness(options = {}) {
  const map = new Map();
  let nextId = 0;
  let failOn = options.failOn || null;
  function hookFunction(name, priority, callback) {
    if (typeof name !== "string" || !name) throw new Error("Invalid hook name.");
    if (typeof priority !== "number") throw new Error("Invalid hook priority.");
    if (typeof callback !== "function") throw new Error("Invalid hook callback.");
    if (failOn && name === failOn) throw new Error("Simulated hook failure for " + name);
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
        if (!Array.isArray(nextArgs)) {
          throw new Error("next() requires an args array for " + name);
        }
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
  return {
    hookFunction, dispatch, count,
    setFailOn(value) { failOn = value || null; }
  };
}

function makeGroup(name, overrides = {}) {
  return { Name: name, Group: name, Category: "Clothing", Clothing: false, ...overrides };
}

const GROUPS = Object.freeze({
  arms: makeGroup("ItemArms", { Category: "Item", IsRestraint: true }),
  feet: makeGroup("ItemFeet", { Category: "Item", IsRestraint: true }),
  neckRestraints: makeGroup("ItemNeckRestraints", { Category: "Item", IsRestraint: true }),
  devices: makeGroup("ItemDevices", { Category: "Item", IsRestraint: true }),
  mouth: makeGroup("ItemMouth", { Category: "Item", IsRestraint: true }),
  cloth: makeGroup("Cloth", { Category: "Clothing", Clothing: true }),
  corset: makeGroup("Corset", { Category: "Clothing", Clothing: true }),
  cosmetic: makeGroup("EyeShadow", { Category: "Clothing", Clothing: true }),
  body: makeGroup("BodyUpper", { Category: "Body" })
});

function makeAsset(name, group, extra = {}) {
  return { Name: name, Group: group, ...extra };
}

function createEnv(options = {}) {
  const hooks = makeHookHarness(options);
  const played = [];
  let throwOnContent = null;
  const player = {
    MemberNumber: PLAYER_MEMBER,
    AudioSettings: Object.freeze({
      Volume: 0.5, PlayItem: true, PlayItemPlayerOnly: false, PlayBeep: true
    }),
    IsPlayer() { return true; }
  };
  const other = {
    MemberNumber: OTHER_MEMBER,
    AudioSettings: player.AudioSettings,
    IsPlayer() { return false; }
  };
  const window = {
    console: silentConsole,
    Player: player,
    AudioSettings: player.AudioSettings,
    AudioList: Object.freeze([{ Name: "RopeShort", File: "RopeShort" }])
  };
  window.window = window;
  const context = vm.createContext({ window, console: silentConsole });

  // Simulated current BC audio resolver (AudioActions + AudioGetSoundFromAsset).
  function assetSound(asset, character) {
    if (!asset) return null;
    if (typeof asset.DynamicAudio === "function") return asset.DynamicAudio(character);
    return typeof asset.Audio === "string" ? asset.Audio : null;
  }
  function resolveChatSound(data, metadata) {
    const content = typeof data.Content === "string" ? data.Content : "";
    const meta = metadata && typeof metadata === "object" ? metadata : {};
    if (content === "ActionAddLock") return ["LockSmall", 0];
    if (content.startsWith("TimerRelease")) return ["Unlock", 0];
    if (content === "ActionUnlock" || content === "ActionPick" || content === "ActionUnlockAndRemove") {
      return ["Unlock", 0];
    }
    if (content === "FuturisticCollarTriggerLockdown" || content === "PortalLinkFunctionLock") {
      return ["HydraulicLock", 0];
    }
    if (content === "FuturisticCollarTriggerUnlock" || content === "PortalLinkFunctionUnlock") {
      return ["HydraulicUnlock", 0];
    }
    if (content === "ActionLock" ||
        ((content === "ActionUse" || content === "ActionSwap") &&
          data.Sender !== window.Player.MemberNumber)) {
      const sound = assetSound(meta.Assets && meta.Assets.NextAsset, meta.SourceCharacter);
      return sound ? [sound, 0] : null;
    }
    if (content === "ItemDevicesKennelSetd1") return ["CageClose", 0];
    if (content === "ItemDevicesKennelSetd0") return ["CageOpen", 0];
    if (content.includes("ItemDevicesExclusiveWaitressSetc0")) return ["AirDoorOpening", 0];
    if (content.includes("ItemDevicesExclusiveWaitressSetc1") ||
        content.includes("ItemDevicesExclusiveWaitressSetc2")) return ["AirDoorClosing", 0];
    if (["ItemDevicesExclusiveWaitressSetf0", "ItemDevicesExclusiveWaitressSetf1",
      "ItemDevicesExclusiveWaitressSetf3", "ItemDevicesExclusiveWaitressSetf4"]
      .some(part => content.includes(part))) return ["EMLevitate", 0];
    if (["ItemDevicesExclusiveWaitressSetf2", "ItemDevicesExclusiveWaitressSetf5"]
      .some(part => content.includes(part))) return ["EMDisable", 0];
    if (content.includes("ItemHoodHalloIIISeth2")) return ["Hallo", 0];
    if (["ChainSet", "CeilingShacklesSet"].some(part => content.includes(part))) {
      return ["ChainLong", 0];
    }
    if (content.includes("RopeSet")) return ["RopeShort", 0];
    if (["ShacklesRestrain", "Ornate", "HighStyleSteel"].some(part => content.includes(part))) {
      return ["CuffsMetal", 0];
    }
    if ([
      "FuturisticChastityBeltSetClosed", "FuturisticChastityBeltSetOpen",
      "ItemBreastFuturisticBraSet", "FuturisticHeelsSet", "FuturisticArmbinderSet",
      "FuturisticCuffsRestrain", "FuturisticLegCuffsRestrain",
      "FuturisticAnkleCuffsRestrain", "ItemPelvisSciFiPleasurePantiesSet"
    ].some(part => content.includes(part))) {
      return ["SciFiConfigure", 0];
    }
    if (["ItemDevicesLeatherCageSetf0", "ItemDevicesLeatherCageSetf1"].some(part => content.includes(part))) {
      return ["Buckle", 0];
    }
    if (content.includes("ItemDevicesLeatherCageSetc0")) return ["CuffsMetal", 0];
    if (content.includes("ItemDevicesLeatherCageSetc1")) return ["MetalCuffs", 0];
    if (["ItemTorsoSteelBeltSeth", "ItemTorso2SteelBeltSeth", "ItemArmsSteelBeltSeth"].some(part => content.includes(part))) {
      return content.endsWith("h0") ? ["CuffsMetal", 0] : ["MetalCuffs", 0];
    }
    if (content.includes("MCuffCollarSeth")) {
      return content.endsWith("h0") ? ["CuffsMetal", 0] : ["MetalCuffs", 0];
    }
    if (content.includes("ItemMouthButterflyGagSet")) return ["Inflation", 0];
    if (content.includes("ItemMouthFuturisticPanelGagSetPumpInflateg")) return ["Inflation", 0];
    if (content.includes("ItemMouthFuturisticPanelGagSet")) return ["SciFiPump", 0];
    if (content.includes("ItemDevicesGiantJarSet")) return ["Bubbles", 0];
    if (content.includes("InteractiveVisorSet")) return ["SciFiEffect", 0];
    if (content.includes("FuturisticTrainingBeltSet")) return ["SciFiBeeps", 0];
    if (content.includes("FuturisticCrateSet")) return ["SciFiConfigure", 0];
    if (content.includes("PersonalCageHeightSet")) return ["LeverShort", 0];
    if (content.includes("ItemDevicesLeatherCageSets")) return ["LeverShort", 0];
    if (content.includes("ItemHoodBalloonSetTight") || content.includes("ItemHoodBalloonSetExtreme")) {
      return ["BalloonRubbing", 0];
    }
    if (content.includes("ItemTorsoBarrelCorsetSets1")) return ["LeatherStretching1", 0];
    if (content.includes("ItemTorsoBarrelCorsetSet")) return ["Buckle", 0];
    if (content === "ItemVulvaPiercingsRoundClitPiercingSetBell") return ["BellSmall", 0];
    if (data.Type === "Activity" && (content.endsWith("-Slap") || content.endsWith("-Spank"))) {
      return ["SpankSkin", 0];
    }
    if ((content.includes("Decrease") || content.includes("Increase")) && !content.endsWith("-1")) {
      return ["VibrationShort", 0];
    }
    if (content.includes("TriggerShock") || content.includes("FuturisticChastityBeltShock")) {
      return ["Shocks", 0];
    }
    if (content === "UnknownRestraintAction") return ["CuffsMetal", 0];
    if (content === "UnknownSharedSoundAction") return ["Buckle", 0];
    if (content === "UnknownRopeAction") return ["RopeShort", 0];
    if (content === "UnknownAddonAction") return ["CustomAddonEffect", 0];
    return null;
  }
  function originalPlaySoundEffect(soundEffect, volumeModifier) {
    if (!soundEffect) return false;
    let name = null;
    if (Array.isArray(soundEffect)) name = typeof soundEffect[0] === "string" ? soundEffect[0] : null;
    else if (typeof soundEffect === "string") name = soundEffect;
    if (!name) return false;
    played.push({ name, volumeModifier: volumeModifier || 0 });
    return true;
  }
  function originalChatAudio(data, sender, msg, metadata) {
    if (!data || !sender || !metadata ||
        !["Activity", "Action", "ServerMessage"].includes(data.Type)) return false;
    if (throwOnContent && data.Content === throwOnContent) {
      throw new Error("Simulated chat audio failure for " + throwOnContent);
    }
    const soundEffect = resolveChatSound(data, metadata);
    if (!soundEffect || !metadata.TargetCharacter) return false;
    window.AudioPlaySoundEffect(soundEffect);
    return false;
  }
  function originalAssetAudio(character, asset) {
    if (!character || !asset) return false;
    const sound = assetSound(asset, character);
    return sound ? window.AudioPlaySoundEffect([sound, 0]) : false;
  }

  window.AudioPlaySoundEffect = (...args) =>
    hooks.dispatch("AudioPlaySoundEffect", args, originalPlaySoundEffect);
  window.AudioPlaySoundForChatMessage = (...args) =>
    hooks.dispatch("AudioPlaySoundForChatMessage", args, originalChatAudio);
  window.AudioPlaySoundForAsset = (...args) =>
    hooks.dispatch("AudioPlaySoundForAsset", args, originalAssetAudio);

  vm.runInContext(sharedSource, context, { filename: "Features/Perception-Shared.js" });
  vm.runInContext(audioSource, context, { filename: "Features/Perception-Audio.js" });
  const API = window.PuppetClientPerceptionAudio;
  assert.ok(API, "audio suppression module registered");
  const audio = API.create({ modApi: { hookFunction: hooks.hookFunction }, root: window });
  assert.equal(typeof audio.apply, "function");
  assert.equal(typeof audio.destroy, "function");

  function makeMeta(overrides = {}) {
    const metadata = {
      TargetCharacter: overrides.TargetCharacter === undefined ? player : overrides.TargetCharacter,
      TargetMemberNumber: overrides.TargetMemberNumber === undefined ? PLAYER_MEMBER : overrides.TargetMemberNumber,
      SourceCharacter: overrides.SourceCharacter === undefined ? other : overrides.SourceCharacter,
      ...overrides
    };
    if (metadata.TargetCharacter === null) delete metadata.TargetCharacter;
    if (metadata.TargetMemberNumber === null) delete metadata.TargetMemberNumber;
    if (metadata.SourceCharacter === null) delete metadata.SourceCharacter;
    return metadata;
  }
  function playChat(content, options = {}) {
    const senderMember = options.sender === undefined ? OTHER_MEMBER : options.sender;
    const senderChar = senderMember === PLAYER_MEMBER ? player : other;
    const type = options.type || "Action";
    const metadata = options.rawMetadata !== undefined
      ? options.rawMetadata
      : makeMeta({
        ...(options.metadata || {}),
        TargetCharacter: options.target === undefined
          ? (metadataTargetDefault => metadataTargetDefault)(player)
          : (options.target === OTHER_MEMBER ? other : (options.target === null ? null : player)),
        TargetMemberNumber: options.target === undefined
          ? PLAYER_MEMBER : (options.target === null ? null : options.target)
      });
    const data = {
      Type: type,
      Content: content,
      Sender: senderMember,
      Dictionary: options.dictionary || []
    };
    return window.AudioPlaySoundForChatMessage(data, senderChar, content, metadata);
  }
  function takePlayed() {
    const list = played.splice(0, played.length);
    return list.map(entry => entry.name);
  }
  function clearPlayed() { played.length = 0; }
  function lastPlayed() { return played.length ? played[played.length - 1] : null; }

  return {
    window, context, hooks, player, other, GROUPS, makeAsset,
    API, audio, playChat, takePlayed, clearPlayed, lastPlayed,
    setThrowOnContent(value) { throwOnContent = value || null; }
  };
}

test("restraint chat sounds are suppressed only for remote actions targeting the Player", () => {
  const env = createEnv();

  const cases = [
    "ActionAddLock",
    "ActionUnlock",
    "ActionPick",
    "ActionUnlockAndRemove",
    "TimerReleaseAll",
    "FuturisticCollarTriggerLockdown",
    "PortalLinkFunctionLock",
    "FuturisticCollarTriggerUnlock",
    "PortalLinkFunctionUnlock",
    "ArmsRopeSetHogtied",
    "FeetRopeSetAnkles",
    "LegRopeSetFrogtie",
    "PelvisRopeSetCrotch",
    "ArmsChainSetHogtied",
    "CeilingChainSet",
    "ItemNeckRestraintsChokeChainSetTight",
    "ShacklesRestrain",
    "FuturisticCuffsRestrain",
    "FuturisticLegCuffsRestrain",
    "FuturisticAnkleCuffsRestrain",
    "FuturisticArmbinderSet",
    "ItemDevicesKennelSetd1",
    "ItemDevicesKennelSetd0",
    "ItemDevicesExclusiveWaitressSetc0",
    "ItemDevicesExclusiveWaitressSetf0",
    "ItemHoodHalloIIISeth2",
    "ItemDevicesLeatherCageSetf1",
    "ItemDevicesLeatherCageSets0",
    "ItemDevicesLeatherCageSetc0",
    "ItemDevicesLeatherCageSetc1",
    "ItemTorsoSteelBeltSeth1",
    "ItemArmsSteelBeltSeth0",
    "ItemNeckRestraintsMCuffCollarSeth1",
    "ItemMouthButterflyGagSetDildoToLargeBall",
    "ItemMouthFuturisticPanelGagSetPumpInflateg",
    "ItemMouthFuturisticPanelGagSetg",
    "ItemHoodBalloonSetTight",
    "ItemTorsoBarrelCorsetSets1",
    "FuturisticChastityBeltSetClosed",
    "ItemPelvisSciFiPleasurePantiesSetc",
    "ItemBreastFuturisticBraSet",
    "FuturisticHeelsSet",
    "ItemDevicesGiantJarSetc1",
    "InteractiveVisorSetColor",
    "FuturisticTrainingBeltSetGeneric",
    "FuturisticCrateSetOpen",
    "PersonalCageHeightSet5"
  ];
  // Prove each action produces a BC sound when unsuppressed, then prove the
  // same action is silent while Restraint Perception is active.
  for (const content of cases) {
    env.playChat(content);
    assert.ok(env.takePlayed().length > 0, content + " produces a simulated BC sound when unsuppressed");
  }
  env.audio.apply(true);
  assert.equal(env.hooks.count(), 3, "exactly three audio hooks installed");
  for (const content of cases) {
    env.playChat(content);
    assert.deepEqual(env.takePlayed(), [], content + " must be suppressed");
  }

  // Metadata-confirmed restraint actions with shared clothing sounds and
  // asset-derived sounds are suppressed too.
  env.playChat("ActionUse", {
    metadata: {
      FocusGroup: env.GROUPS.arms,
      Assets: { NextAsset: env.makeAsset("LeatherCuffs", env.GROUPS.arms, { Audio: "LeatherCreak" }) }
    }
  });
  assert.deepEqual(env.takePlayed(), [], "metadata restraint + shared LeatherCreak suppresses");
  env.playChat("ActionSwap", {
    metadata: {
      Assets: { NextAsset: env.makeAsset("ZipTieCuffs", env.GROUPS.arms, { Audio: "ZipTie" }) }
    }
  });
  assert.deepEqual(env.takePlayed(), [], "ActionSwap with restraint asset audio suppresses");
  env.playChat("ActionLock", {
    metadata: {
      FocusGroup: env.GROUPS.arms,
      Assets: { NextAsset: env.makeAsset("LockLarge", env.GROUPS.devices, { Audio: "LockLarge" }) }
    }
  });
  assert.deepEqual(env.takePlayed(), [], "remote ActionLock lock sound suppresses");

  // Actions targeting another character stay audible.
  env.playChat("ActionAddLock", { target: OTHER_MEMBER });
  assert.deepEqual(env.takePlayed(), ["LockSmall"], "other character restraint audio plays");
  env.playChat("ArmsRopeSetHogtied", { target: OTHER_MEMBER });
  assert.deepEqual(env.takePlayed(), ["RopeShort"], "other character rope audio plays");
  env.playChat("ActionUse", {
    target: OTHER_MEMBER,
    metadata: {
      TargetCharacter: env.other, TargetMemberNumber: OTHER_MEMBER,
      FocusGroup: env.GROUPS.arms,
      Assets: { NextAsset: env.makeAsset("ZipTieCuffs", env.GROUPS.arms, { Audio: "ZipTie" }) }
    }
  });
  assert.deepEqual(env.takePlayed(), ["ZipTie"], "other character asset audio plays");

  // Self-sent actions are never suppressed (the Puppet's own actions stay audible).
  env.playChat("ActionAddLock", { sender: PLAYER_MEMBER });
  assert.deepEqual(env.takePlayed(), ["LockSmall"], "own ActionAddLock remains audible");
  env.playChat("ActionAddLock", { sender: PLAYER_MEMBER, target: PLAYER_MEMBER });
  assert.deepEqual(env.takePlayed(), ["LockSmall"], "own targeted action remains audible");
});

test("unrelated audio, shared sounds and clothing actions remain functional", () => {
  const env = createEnv();
  env.audio.apply(true);

  // Activity, chat beeps and ambient/direct playback.
  env.playChat("Hand-Spank", { type: "Activity" });
  assert.deepEqual(env.takePlayed(), ["SpankSkin"], "Activity spank sound plays");
  env.window.AudioPlaySoundEffect(["Beep", 0]);
  assert.deepEqual(env.takePlayed(), ["Beep"], "chat notification/beep plays");
  env.window.AudioPlaySoundEffect("RopeShort");
  assert.deepEqual(env.takePlayed(), ["RopeShort"], "direct ambient sound outside chat/asset context plays");
  env.window.AudioPlaySoundEffect("LockSmall");
  assert.deepEqual(env.takePlayed(), ["LockSmall"], "direct unrelated sound outside context plays");

  // Clothing actions using shared sounds stay audible (metadata says clothing).
  env.playChat("ActionUse", {
    metadata: {
      FocusGroup: env.GROUPS.cloth,
      Assets: { NextAsset: env.makeAsset("Jacket", env.GROUPS.cloth, { Audio: "LeatherCreak" }) }
    }
  });
  assert.deepEqual(env.takePlayed(), ["LeatherCreak"], "clothing ActionUse with shared LeatherCreak plays");
  env.playChat("ActionSwap", {
    metadata: {
      FocusGroup: env.GROUPS.cloth,
      Assets: { NextAsset: env.makeAsset("BuckleDress", env.GROUPS.cloth, { Audio: "Buckle" }) }
    }
  });
  assert.deepEqual(env.takePlayed(), ["Buckle"], "clothing ActionSwap with shared Buckle plays");

  // A hypothetical clothing metadata message with a lock-name content still
  // respects explicit non-restraint metadata.
  env.playChat("ActionAddLock", {
    metadata: { FocusGroup: env.GROUPS.cloth }
  });
  assert.deepEqual(env.takePlayed(), ["LockSmall"], "known clothing metadata prevents restraint suppression");

  // Unknown Action targeting player: only restraint-exclusive sounds suppress.
  env.playChat("UnknownSharedSoundAction");
  assert.deepEqual(env.takePlayed(), ["Buckle"], "unknown action with shared Buckle plays");
  env.playChat("UnknownRopeAction");
  assert.deepEqual(env.takePlayed(), ["RopeShort"], "unknown action with RopeShort plays (shared with clothing NecklaceRope)");
  env.playChat("NecklaceNecklaceRopeSetShort", {
    metadata: { FocusGroup: env.GROUPS.cloth }
  });
  env.clearPlayed();
  env.playChat("NecklaceNecklaceRopeSetShort");
  assert.deepEqual(env.takePlayed(), ["RopeShort"], "clothing necklace rope action with no metadata is not misclassified as restraint");
  env.playChat("UnknownRestraintAction");
  assert.deepEqual(env.takePlayed(), [], "unknown action with restraint-exclusive CuffsMetal is suppressed");

  // Unrelated effects, clothing/piercing actions and vibration/shock cues pass
  // unless metadata confirms a restraint item.
  env.playChat("ItemVulvaPiercingsRoundClitPiercingSetBell");
  assert.deepEqual(env.takePlayed(), ["BellSmall"], "piercing bell sound plays");
  env.playChat("Decrease0");
  assert.deepEqual(env.takePlayed(), ["VibrationShort"], "vibrator cue without restraint metadata plays");
  env.playChat("TriggerShock", {
    metadata: { FocusGroup: env.GROUPS.cloth }
  });
  assert.deepEqual(env.takePlayed(), ["Shocks"], "shock effect with non-restraint metadata plays");
  env.window.AudioPlaySoundEffect("SodacanOpens");
  assert.deepEqual(env.takePlayed(), ["SodacanOpens"], "handheld/unrelated effects play");

  // Malformed metadata must fail open without throwing.
  assert.doesNotThrow(() => env.playChat("UnknownSharedSoundAction", {
    rawMetadata: {
      TargetCharacter: env.player, TargetMemberNumber: PLAYER_MEMBER,
      Assets: { NextAsset: null }, Groups: "invalid", FocusGroup: 5
    }
  }));
  assert.deepEqual(env.takePlayed(), ["Buckle"], "malformed metadata fails open and plays unrelated sound");
  assert.doesNotThrow(() => env.playChat("ArmsRopeSetHogtied", { rawMetadata: null }));
  assert.deepEqual(env.takePlayed(), [], "missing metadata produces no sound and no error");

  // User audio preferences and AudioList remain untouched.
  assert.deepEqual(JSON.parse(JSON.stringify(env.window.Player.AudioSettings)),
    { Volume: 0.5, PlayItem: true, PlayItemPlayerOnly: false, PlayBeep: true });
  assert.deepEqual(Array.from(env.window.AudioList, entry => entry.Name), ["RopeShort"]);
  assert.equal(env.window.AudioSettings, env.window.Player.AudioSettings);
});

test("own struggle asset audio is suppressed only for the Player's restraint assets", () => {
  const env = createEnv();
  const ropeAsset = env.makeAsset("NylonRope", env.GROUPS.arms, { Audio: "RopeShort" });
  const cuffsAsset = env.makeAsset("NylonCuffs", env.GROUPS.arms, {
    DynamicAudio: () => "CuffsMetal"
  });
  const clothAsset = env.makeAsset("Dress", env.GROUPS.cloth, { Audio: "RopeShort" });
  env.audio.apply(true);

  assert.equal(env.window.AudioPlaySoundForAsset(env.player, ropeAsset), true,
    "suppressed own restraint asset reports handled to prevent Struggle fallback");
  assert.deepEqual(env.takePlayed(), [], "own restraint asset sound suppressed");

  // Simulate BC Struggle.js NextItem -> PrevItem fallback.
  let played = false;
  const nextAsset = env.makeAsset("LeatherCuffs", env.GROUPS.arms, { Audio: "CuffsMetal" });
  const prevAsset = env.makeAsset("BuckleDress", env.GROUPS.cloth, { Audio: "Buckle" });
  played = env.window.AudioPlaySoundForAsset(env.player, nextAsset);
  if (!played) env.window.AudioPlaySoundForAsset(env.player, prevAsset);
  assert.deepEqual(env.takePlayed(), [], "Struggle fallback does not leak a sound when the restraint asset is suppressed");

  env.window.AudioPlaySoundForAsset(env.player, cuffsAsset);
  assert.deepEqual(env.takePlayed(), [], "dynamic restraint asset audio is suppressed");

  env.window.AudioPlaySoundForAsset(env.player, clothAsset);
  assert.deepEqual(env.takePlayed(), ["RopeShort"], "own clothing asset sound plays");
  env.window.AudioPlaySoundForAsset(env.other, ropeAsset);
  assert.deepEqual(env.takePlayed(), ["RopeShort"], "other character restraint asset sound plays");

  assert.doesNotThrow(() => env.window.AudioPlaySoundForAsset(env.player, null));
  assert.doesNotThrow(() => env.window.AudioPlaySoundForAsset(null, ropeAsset));
  assert.deepEqual(env.takePlayed(), [], "malformed asset calls stay safe");
});

test("addon sounds played inside a confirmed restraint chat action are suppressed and context unwinds", () => {
  const env = createEnv();
  const addonResults = [];
  const removeAddon = env.hooks.hookFunction("AudioPlaySoundForChatMessage", -5, (args, next) => {
    const data = args[0];
    if (data && data.Content === "ArmsRopeSetHogtied") {
      addonResults.push(env.window.AudioPlaySoundEffect("CustomAddonEffect"));
    }
    return next(args);
  });
  env.audio.apply(true);

  env.playChat("ArmsRopeSetHogtied");
  assert.deepEqual(env.takePlayed(), [], "addon restraint sound inside context is suppressed");
  assert.deepEqual(addonResults, [false], "suppressed AudioPlaySoundEffect reports false");

  env.audio.apply(false);
  env.playChat("ArmsRopeSetHogtied");
  assert.deepEqual(env.takePlayed(), ["CustomAddonEffect", "RopeShort"],
    "after disable both addon and BC sounds play normally");

  env.audio.apply(true);
  env.setThrowOnContent("UnknownSharedSoundAction");
  assert.throws(() => env.playChat("UnknownSharedSoundAction"), /Simulated chat audio failure/);
  env.setThrowOnContent(null);
  env.window.AudioPlaySoundEffect("Beep");
  assert.deepEqual(env.takePlayed(), ["Beep"], "audio context unwinds even when the wrapped chat audio throws");
  removeAddon();
});

test("disable, repeated apply, destroy and partial hook failures clean up immediately", () => {
  const env = createEnv();
  assert.equal(env.hooks.count(), 0, "no hooks before apply");
  env.audio.apply(false);
  env.audio.apply(1);
  env.audio.apply({ restraints: true });
  assert.equal(env.hooks.count(), 0, "only a strict boolean true activates audio suppression");

  env.audio.apply(true);
  assert.equal(env.hooks.count("AudioPlaySoundForChatMessage"), 1);
  assert.equal(env.hooks.count("AudioPlaySoundEffect"), 1);
  assert.equal(env.hooks.count("AudioPlaySoundForAsset"), 1);
  assert.equal(env.hooks.count(), 3);
  env.audio.apply(true);
  env.audio.apply(true);
  assert.equal(env.hooks.count(), 3, "repeated enable never duplicates hooks");

  env.playChat("ActionAddLock");
  assert.deepEqual(env.takePlayed(), [], "active suppression works");
  env.audio.apply(false);
  assert.equal(env.hooks.count(), 0, "disable removes every hook");
  env.playChat("ActionAddLock");
  assert.deepEqual(env.takePlayed(), ["LockSmall"], "restraint audio restores immediately after disable");
  env.window.AudioPlaySoundForAsset(env.player, env.makeAsset("NylonRope", env.GROUPS.arms, { Audio: "RopeShort" }));
  assert.deepEqual(env.takePlayed(), ["RopeShort"], "asset audio restores immediately after disable");

  env.audio.apply(true);
  assert.equal(env.hooks.count(), 3, "re-enabling installs fresh hooks");
  env.audio.destroy();
  assert.equal(env.hooks.count(), 0, "destroy removes hooks");
  env.audio.apply(true);
  assert.equal(env.hooks.count(), 0, "apply after destroy is inert");
  env.playChat("ActionAddLock");
  assert.deepEqual(env.takePlayed(), ["LockSmall"], "audio works after destroy");
  assert.doesNotThrow(() => env.audio.destroy(), "destroy is idempotent");

  // Partial hook installation failure rolls back already-installed hooks.
  const failing = createEnv({ failOn: "AudioPlaySoundEffect" });
  assert.throws(() => failing.audio.apply(true), /Simulated hook failure/);
  assert.equal(failing.hooks.count(), 0, "partial install failure leaves no hooks");
  failing.playChat("ActionAddLock");
  assert.deepEqual(failing.takePlayed(), ["LockSmall"], "failed enable leaves audio untouched");

  // With the failure removed, a later enable works cleanly.
  failing.hooks.setFailOn(null);
  failing.audio.apply(true);
  assert.equal(failing.hooks.count(), 3);
  failing.playChat("ActionAddLock");
  assert.deepEqual(failing.takePlayed(), [], "later enable suppresses");
  failing.audio.destroy();
});

test("module contract, create validation and missing Shared fail safely", () => {
  assert.equal(Object.isFrozen(createEnv().window.PuppetClientPerceptionAudio), true);
  const env = createEnv();
  assert.throws(() => env.API.create({}), /Mod SDK is unavailable/);
  assert.throws(() => env.API.create({ root: env.window }), /Mod SDK is unavailable/);

  // Loading without Shared must not throw or expose a broken API.
  const bareWindow = { console: silentConsole };
  bareWindow.window = bareWindow;
  const bareContext = vm.createContext({ window: bareWindow, console: silentConsole });
  assert.doesNotThrow(() => {
    vm.runInContext(audioSource, bareContext, { filename: "Features/Perception-Audio.js" });
  });
  assert.equal(bareWindow.PuppetClientPerceptionAudio, undefined,
    "module does not initialise without the shared model");
  assert.equal(typeof env.window.PuppetClientPerceptionAudio, "object");
});
