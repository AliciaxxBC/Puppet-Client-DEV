"use strict";

// Focused All Fours regression suite for the Position Controller executor.
// Models real Bondage Club semantics verified from upstream:
// - Character.AllowedActivePose is a getter over AllowedActivePoseMapping
//   (empty for unrestricted characters);
// - PoseAvailable is true when the category has no restriction list;
// - PoseSetActive changes ActivePoseMapping, calls CharacterRefresh(C,false)
//   (which loads the canvas) once when the mapping changed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const sharedSource = read("Features/Position-Controller-Shared.js");
const transitionSource = read("Features/Position-Transition.js");
const executorSource = read("Features/Executors/Position-Controller.js");

function plain(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

const POSE_CATALOGUE = Object.freeze([
  { Name: "BaseUpper", Category: "BodyUpper", AllowMenu: true },
  { Name: "Yoked", Category: "BodyUpper", AllowMenu: true },
  { Name: "OverTheHead", Category: "BodyUpper", AllowMenu: true },
  { Name: "BackBoxTie", Category: "BodyUpper", AllowMenu: true },
  { Name: "BackCuffs", Category: "BodyUpper", AllowMenu: true },
  { Name: "BaseLower", Category: "BodyLower", AllowMenu: true },
  { Name: "LegsClosed", Category: "BodyLower", AllowMenu: true },
  { Name: "Kneel", Category: "BodyLower", AllowMenu: true },
  { Name: "KneelingSpread", Category: "BodyLower", AllowMenu: true },
  { Name: "AllFours", Category: "BodyFull", AllowMenuTransient: true },
  { Name: "Hogtied", Category: "BodyFull" }
]);

const POSE_RECORD = Object.freeze(Object.fromEntries(POSE_CATALOGUE.map(pose => [pose.Name, pose])));

function createEnv(options = {}) {
  const puppeteerId = "2";
  const ownId = "1";
  const hookHandlers = new Map();
  const poseCalls = [];
  const syncCalls = [];
  const refreshCalls = [];
  const canvasCalls = [];
  const commands = new Map();
  const state = {
    refusePoses: new Set(options.refusePoses || []),
    syncThrows: false,
    roomBlocked: false,
    refreshDuringApply: 0,
    canvasDuringApply: 0,
    currentScreen: "ChatRoom",
    revision: 0
  };

  const player = {
    MemberNumber: 1,
    ID: 0,
    Name: "Sub",
    IsPlayer() { return true; },
    ActivePoseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
    PoseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
    AllowedActivePoseMapping: plain(options.allowedActivePoseMapping || {}),
    get ActivePose() {
      return Object.values(this.PoseMapping);
    },
    get AllowedActivePose() {
      const ret = [];
      Object.values(this.AllowedActivePoseMapping).forEach(poses => ret.push(...poses));
      return ret;
    },
    ExtensionSettings: {}
  };

  function recomputePoseMapping(character) {
    const active = character.ActivePoseMapping || {};
    const allowed = character.AllowedActivePoseMapping || {};
    const mapping = {};
    for (const [category, name] of Object.entries(active)) {
      const pose = POSE_RECORD[name];
      if (!pose || pose.Category !== category) continue;
      const list = allowed[category];
      if (Array.isArray(list) && !list.includes(name)) continue;
      mapping[category] = name;
    }
    if (mapping.BodyFull) {
      delete mapping.BodyUpper;
      delete mapping.BodyLower;
    } else {
      mapping.BodyUpper = mapping.BodyUpper || "BaseUpper";
      mapping.BodyLower = mapping.BodyLower || "BaseLower";
    }
    character.PoseMapping = mapping;
  }

  function baseCharacterRefresh(character, push, refreshDialog) {
    if (character !== player) return;
    recomputePoseMapping(character);
    refreshCalls.push({ push: push === true, mapping: plain(character.PoseMapping) });
    state.refreshDuringApply += 1;
    if (typeof window.CharacterLoadCanvas === "function") {
      window.CharacterLoadCanvas(character);
    }
  }

  function runHook(name, args, fallback) {
    const list = (hookHandlers.get(name) || []).slice().sort((a, b) => b.priority - a.priority);
    let next = fallback;
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const callback = list[i].callback;
      const previous = next;
      next = currentArgs => callback(currentArgs, previous);
    }
    return next(args);
  }

  function PoseSetActive(character, poseName, forceChange, refreshDialog) {
    poseCalls.push({
      poseName,
      forceChange: forceChange === undefined ? false : forceChange,
      argCount: arguments.length
    });
    if (character !== player) return;
    if (state.refusePoses.has(poseName)) return;
    const before = { ...character.ActivePoseMapping };
    const newPose = poseName == null ? null : (POSE_RECORD[poseName] || null);
    if (!newPose) {
      character.ActivePoseMapping = { BodyLower: "BaseLower", BodyUpper: "BaseUpper" };
    } else if (newPose.Category === "BodyFull" || forceChange === true) {
      character.ActivePoseMapping = { [newPose.Category]: newPose.Name };
    } else {
      for (const [category, name] of Object.entries(character.ActivePoseMapping)) {
        const pose = name ? POSE_RECORD[name] : null;
        if (!pose || !pose.AllowMenu || pose.Category === "BodyFull") {
          delete character.ActivePoseMapping[category];
        }
      }
      character.ActivePoseMapping[newPose.Category] = newPose.Name;
    }
    if (character.ActivePoseMapping.BodyFull) {
      delete character.ActivePoseMapping.BodyUpper;
      delete character.ActivePoseMapping.BodyLower;
    } else {
      character.ActivePoseMapping.BodyUpper ??= "BaseUpper";
      character.ActivePoseMapping.BodyLower ??= "BaseLower";
    }
    if (JSON.stringify(before) !== JSON.stringify(character.ActivePoseMapping)) {
      window.CharacterRefresh(character, false, false);
    }
  }

  function PoseAvailable(character, category, poseName) {
    if (!character) return false;
    const poseList = character.AllowedActivePoseMapping[category];
    return poseList ? poseList.includes(poseName) : true;
  }

  function PoseCategoryAvailable(character, category) {
    if (!character) return false;
    const poseNames = character.AllowedActivePoseMapping[category];
    return !poseNames || poseNames.length > 0;
  }

  function PoseCanChangeUnaidedStatus(character, poseName) {
    if (!POSE_RECORD[poseName] || !character) return 0;
    if (!PoseAvailable(character, POSE_RECORD[poseName].Category, poseName)) return 0;
    if (state.roomBlocked) return 1;
    return 3;
  }

  function CharacterLoadCanvas(character) {
    if (character !== player) return;
    canvasCalls.push(true);
    state.canvasDuringApply += 1;
  }

  const storeRecords = new Map();
  const store = {
    memberNumber: ownId,
    getRelationshipRecord() {
      return {
        schemaVersion: 1, memberNumber: ownId, revision: 0, parent: null, children: [],
        settings: {}
      };
    },
    getImposedControl(puppeteer, controlId) {
      return storeRecords.get(String(puppeteer) + ":" + controlId) || null;
    },
    saveImposedControl(record) {
      storeRecords.set(String(record.puppeteerAccountId) + ":" + record.controlId, plain(record));
      return true;
    },
    removeImposedControl(puppeteer, controlId) {
      return storeRecords.delete(String(puppeteer) + ":" + controlId);
    }
  };

  const window = {
    console: { info() {}, warn() {}, error() {} },
    document: {
      body: { appendChild() {}, removeChild() {}, children: [] },
      documentElement: { appendChild() {}, removeChild() {}, children: [] },
      head: { appendChild() {}, removeChild() {}, children: [] },
      createElement() {
        return { style: {}, hidden: false, textContent: "", id: "", className: "", children: [], setAttribute() {}, appendChild() {}, remove() {}, addEventListener() {} };
      },
      getElementById() { return null; }
    },
    Player: player,
    Date: { now: () => 1700000000000 },
    Math, JSON, Object, Array, Number, String, Boolean, RegExp, Map, Set, Promise,
    setTimeout, clearTimeout,
    PuppetClientModSDK: {
      api: {
        hookFunction(name, priority, callback) {
          const list = hookHandlers.get(name) || [];
          const entry = { priority, callback };
          list.push(entry);
          hookHandlers.set(name, list);
          return () => {
            const current = hookHandlers.get(name) || [];
            const index = current.indexOf(entry);
            if (index >= 0) current.splice(index, 1);
          };
        }
      }
    }
  };
  Object.defineProperty(window, "CurrentScreen", {
    enumerable: true,
    get() { return state.currentScreen; }
  });
  window.PoseSetActive = PoseSetActive;
  window.PoseAvailable = PoseAvailable;
  window.PoseCategoryAvailable = PoseCategoryAvailable;
  window.PoseCanChangeUnaidedStatus = PoseCanChangeUnaidedStatus;
  window.ChatRoomOwnerPresenceRule = () => state.roomBlocked;
  window.ServerSend = (type, payload) => {
    if (state.syncThrows) throw new Error("server unavailable");
    syncCalls.push({ type, payload: plain(payload) });
  };
  window.CharacterLoadCanvas = CharacterLoadCanvas;
  window.CharacterRefresh = (character, push, refreshDialog) => runHook(
    "CharacterRefresh", [character, push, refreshDialog],
    () => baseCharacterRefresh(character, push, refreshDialog)
  );
  window.DialogSelfMenuMapping = { Pose: { _ClickButton() {} } };
  window.ChatRoomToggleKneel = () => {};
  window.ChatRoomAttemptStandMinigameEnd = () => {};
  window.ChatRoomKneelStandAssist = () => {};
  window.ChatRoomSafewordRevert = () => {};
  window.PoseFemale3DCG = plain(POSE_CATALOGUE);
  window.PuppetClientAccountStore = store;
  window.PuppetClientControls = {
    imposedRelationshipFor(_store, puppeteer, puppet) {
      if (String(puppeteer) !== puppeteerId || String(puppet) !== ownId) {
        return { ok: false, code: "NOT_TETHERED" };
      }
      return { ok: true, relationshipId: "bond:position" };
    }
  };

  let moduleDefinition = null;
  window.PuppetClientPuppetFeatures = {
    registerModule(definition) { moduleDefinition = definition; }
  };

  const context = vm.createContext({
    window, document: window.document, console: window.console, Date: window.Date,
    Math, JSON, Object, Array, Number, String, Boolean, RegExp, Map, Set, Promise,
    setTimeout, clearTimeout
  });
  for (const [source, filename] of [
    [sharedSource, "Features/Position-Controller-Shared.js"],
    [transitionSource, "Features/Position-Transition.js"],
    [executorSource, "Features/Executors/Position-Controller.js"]
  ]) {
    vm.runInContext(source, context, { filename });
  }
  assert.ok(moduleDefinition, "executor must register its Puppet feature module");
  assert.ok(window.PuppetClientPositionTransition, "transition planner must load before executor");

  const puppet = {
    registerCommand(name, handler) {
      commands.set(name, handler);
      return () => commands.delete(name);
    },
    registerPresenceProvider() { return () => {}; },
    announce() {}
  };
  const cleanup = moduleDefinition.register(puppet);
  assert.equal(typeof cleanup, "function");
  assert.ok(commands.has("positionController.set"));
  assert.ok(commands.has("positionController.clear"));
  assert.ok(commands.has("positionController.get"));

  function contextFor(extra = {}) {
    state.revision += 1;
    return {
      puppeteerId,
      relationshipId: "bond:position",
      controlRevision: state.revision,
      operationId: "op-" + state.revision,
      ...extra
    };
  }

  function runSet(payload, extra) {
    try {
      return { ok: true, result: commands.get("positionController.set")(payload, contextFor(extra)) };
    } catch (error) {
      return { ok: false, error: { code: error.code || null, message: error.message } };
    }
  }

  function runClear(extra = {}) {
    try {
      return { ok: true, result: commands.get("positionController.clear")({}, contextFor(extra)) };
    } catch (error) {
      return { ok: false, error: { code: error.code || null, message: error.message } };
    }
  }

  function runGet() {
    try {
      return { ok: true, result: commands.get("positionController.get")({}, contextFor()) };
    } catch (error) {
      return { ok: false, error: { code: error.code || null, message: error.message } };
    }
  }

  function counts() {
    return {
      pose: poseCalls.length,
      sync: syncCalls.length,
      refresh: refreshCalls.length,
      canvas: canvasCalls.length
    };
  }

  return {
    window, player, state, poseCalls, syncCalls, refreshCalls, canvasCalls,
    countHooks: () => [...hookHandlers.values()].reduce((sum, list) => sum + list.length, 0),
    set: runSet,
    clear: runClear,
    get: runGet,
    counts,
    cleanup,
    mapping: () => plain(player.PoseMapping),
    activeMapping: () => plain(player.ActivePoseMapping),
    lastSync: () => syncCalls.length ? syncCalls[syncCalls.length - 1] : null
  };
}

test("default unrestricted character can enable, apply and sync All Fours", () => {
  const env = createEnv();
  assert.deepEqual(env.player.AllowedActivePose, [], "unrestricted real BC character has an empty AllowedActivePose array");
  assert.deepEqual(env.player.AllowedActivePoseMapping, {});
  assert.equal(env.state.roomBlocked, false);

  const before = env.get();
  assert.equal(before.ok, true, JSON.stringify(before.error));
  assert.equal(before.result.available, true);
  assert.equal(before.result.availability.full.AllFours.available, true,
    "All Fours availability uses BodyFull restrictions, not the empty AllowedActivePose list");
  assert.equal(before.result.capabilities.ready, true);

  const start = env.counts();
  const applied = env.set({ fullPose: "AllFours", lockEnabled: false });
  assert.equal(applied.ok, true, JSON.stringify(applied.error));
  assert.equal(applied.result.fullPose, "AllFours");
  assert.equal(applied.result.upperPose, null);
  assert.equal(applied.result.lowerPose, null);
  assert.equal(applied.result.available, true);
  assert.deepEqual(env.mapping(), { BodyFull: "AllFours" });
  assert.deepEqual(env.activeMapping(), { BodyFull: "AllFours" });

  const after = env.counts();
  assert.equal(after.pose - start.pose, 1, "All Fours uses one native BodyFull PoseSetActive call");
  assert.equal(env.poseCalls[start.pose].poseName, "AllFours");
  assert.equal(env.poseCalls[start.pose].forceChange, false, "All Fours must not use ForceChange");
  assert.equal(after.refresh - start.refresh, 1, "PoseSetActive performs the only CharacterRefresh");
  assert.equal(after.canvas - start.canvas, 1, "PoseSetActive's CharacterRefresh loads the canvas once");
  assert.equal(after.sync - start.sync, 1, "exactly one chat-room pose sync");
  assert.equal(env.lastSync().type, "ChatRoomCharacterPoseUpdate");
  assert.deepEqual(env.lastSync().payload, { Pose: ["AllFours"] });
});

test("BodyFull restriction lists make All Fours unavailable without any pose change", () => {
  const blocked = createEnv({ allowedActivePoseMapping: { BodyFull: [] } });
  assert.deepEqual(blocked.player.AllowedActivePose, []);
  const state = blocked.get();
  assert.equal(state.result.availability.full.AllFours.available, false);
  assert.equal(state.result.availability.full.AllFours.code, "POSITION_UNAVAILABLE");

  const start = blocked.counts();
  const response = blocked.set({ fullPose: "AllFours", lockEnabled: false });
  assert.equal(response.ok, false);
  assert.equal(response.error.code, "POSITION_UNAVAILABLE");
  assert.match(response.error.message, /All Fours is unavailable/i);
  assert.deepEqual(blocked.counts(), start, "rejected All Fours performs no pose call, refresh or sync");
  assert.deepEqual(blocked.mapping(), { BodyUpper: "BaseUpper", BodyLower: "BaseLower" });
});

test("explicit BodyFull AllFours allowance succeeds while excluding it fails", () => {
  const allowed = createEnv({ allowedActivePoseMapping: { BodyFull: ["AllFours"] } });
  const allowedState = allowed.get();
  assert.equal(allowedState.result.availability.full.AllFours.available, true);
  const applied = allowed.set({ fullPose: "AllFours", lockEnabled: false });
  assert.equal(applied.ok, true, JSON.stringify(applied.error));
  assert.deepEqual(allowed.mapping(), { BodyFull: "AllFours" });
  assert.deepEqual(allowed.lastSync().payload, { Pose: ["AllFours"] });

  const excluded = createEnv({ allowedActivePoseMapping: { BodyFull: ["Hogtied"] } });
  const excludedState = excluded.get();
  assert.equal(excludedState.result.availability.full.AllFours.available, false);
  assert.equal(excludedState.result.availability.full.AllFours.code, "POSITION_UNAVAILABLE");
});

test("leaving All Fours for Kneel with default upper uses one lower call and keeps both categories", () => {
  const env = createEnv();
  assert.equal(env.set({ fullPose: "AllFours", lockEnabled: false }).ok, true);
  const start = env.counts();

  const response = env.set({ lowerPose: "Kneel", lockEnabled: false });
  assert.equal(response.ok, true, JSON.stringify(response.error));
  assert.equal(response.result.fullPose, null);
  assert.equal(response.result.upperPose, "BaseUpper");
  assert.equal(response.result.lowerPose, "Kneel");
  assert.deepEqual(env.mapping(), { BodyUpper: "BaseUpper", BodyLower: "Kneel" });

  const after = env.counts();
  assert.deepEqual(env.poseCalls.slice(start.pose).map(call => call.poseName), ["Kneel"],
    "PoseSetActive restores BaseUpper automatically when leaving BodyFull");
  assert.ok(env.poseCalls.slice(start.pose).every(call => call.forceChange === false));
  assert.equal(after.refresh - start.refresh, 1);
  assert.equal(after.canvas - start.canvas, 1);
  assert.equal(after.sync - start.sync, 1);
  assert.deepEqual(env.lastSync().payload.Pose.slice().sort(), ["BaseUpper", "Kneel"]);
});

test("leaving All Fours for a non-default upper applies lower then upper", () => {
  const env = createEnv();
  assert.equal(env.set({ upperPose: "Yoked", lowerPose: "Kneel", lockEnabled: false }).ok, true);
  assert.equal(env.set({ fullPose: "AllFours", lockEnabled: false }).ok, true);
  const start = env.counts();

  const response = env.set({ lowerPose: "KneelingSpread", lockEnabled: false });
  assert.equal(response.ok, true, JSON.stringify(response.error));
  assert.equal(response.result.fullPose, null);
  assert.equal(response.result.upperPose, "Yoked");
  assert.equal(response.result.lowerPose, "KneelingSpread");
  assert.deepEqual(env.mapping(), { BodyUpper: "Yoked", BodyLower: "KneelingSpread" });

  const after = env.counts();
  assert.deepEqual(env.poseCalls.slice(start.pose).map(call => call.poseName),
    ["KneelingSpread", "Yoked"], "individual poses apply lower before upper");
  assert.equal(after.refresh - start.refresh, 2, "one native refresh per changed PoseSetActive call");
  assert.equal(after.canvas - start.canvas, 2);
  assert.equal(after.sync - start.sync, 1, "a single final sync covers both native calls");
  assert.equal(env.lastSync().payload.Pose.includes("KneelingSpread"), true);
  assert.equal(env.lastSync().payload.Pose.includes("Yoked"), true);
});

test("individual pose to All Fours uses one BodyFull call", () => {
  const env = createEnv();
  assert.equal(env.set({ upperPose: "OverTheHead", lowerPose: "Kneel", lockEnabled: false }).ok, true);
  const start = env.counts();
  const response = env.set({ fullPose: "AllFours", lockEnabled: false });
  assert.equal(response.ok, true, JSON.stringify(response.error));
  assert.deepEqual(env.mapping(), { BodyFull: "AllFours" });
  const after = env.counts();
  assert.deepEqual(env.poseCalls.slice(start.pose).map(call => call.poseName), ["AllFours"]);
  assert.equal(after.refresh - start.refresh, 1);
  assert.equal(after.canvas - start.canvas, 1);
  assert.equal(after.sync - start.sync, 1);
  assert.deepEqual(env.lastSync().payload, { Pose: ["AllFours"] });
});

test("reset/clear after All Fours restores the previous active mapping and syncs once", () => {
  const env = createEnv();
  assert.equal(env.set({ upperPose: "Yoked", lowerPose: "Kneel", lockEnabled: false }).ok, true);
  assert.equal(env.set({ fullPose: "AllFours", lockEnabled: false }).ok, true);
  const start = env.counts();

  const cleared = env.clear({ isRestore: true, puppeteerId: undefined });
  assert.equal(cleared.ok, true, JSON.stringify(cleared.error));
  assert.equal(cleared.result.fullPose, null);
  assert.deepEqual(env.mapping(), { BodyUpper: "Yoked", BodyLower: "Kneel" });
  const after = env.counts();
  assert.deepEqual(env.poseCalls.slice(start.pose).map(call => call.poseName), ["Kneel", "Yoked"]);
  assert.equal(after.sync - start.sync, 1, "clear restore sends one server sync");
  assert.equal(after.canvas - start.canvas, 2, "only the native PoseSetActive calls refresh the canvas");
  assert.equal(env.lastSync().payload.Pose.includes("Yoked"), true);
  assert.equal(env.lastSync().payload.Pose.includes("Kneel"), true);
});

test("failed verification restores the previous pose without syncing the failed target", () => {
  const env = createEnv({ refusePoses: ["Yoked"] });
  const start = env.counts();
  const response = env.set({ upperPose: "Yoked", lowerPose: "Kneel", lockEnabled: false });
  assert.equal(response.ok, false);
  assert.equal(response.error.code, "VERIFY_FAILED");
  assert.equal(env.counts().sync - start.sync, 0, "failed verification sends no pose sync");
  assert.deepEqual(env.mapping(), { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
    "previous mapping is restored after partial apply");
  assert.deepEqual(env.poseCalls.slice(start.pose).map(call => call.poseName),
    ["Kneel", "Yoked", "BaseLower"],
    "restore only reverts the changed category after the refused upper call");
});

test("stored retired BackElbowTouch lock record restores through migration as Box Tie", () => {
  const env = createEnv();
  const response = env.set(
    { upperPose: "BackElbowTouch", lowerPose: "Kneel", lockEnabled: true },
    { isRestore: true }
  );
  assert.equal(response.ok, true, JSON.stringify(response.error));
  assert.equal(response.result.upperPose, "BackBoxTie", "retired pose migrates on restore");
  assert.equal(response.result.lowerPose, "Kneel");
  assert.equal(response.result.lockEnabled, true);
  assert.deepEqual(env.mapping(), { BodyUpper: "BackBoxTie", BodyLower: "Kneel" });
  assert.equal(env.poseCalls.some(call => call.poseName === "BackBoxTie"), true);
  assert.equal(env.poseCalls.some(call => call.poseName === "BackElbowTouch"), false);
});

test("Position Lock can be enabled with All Fours and reconciles through the fixed path", () => {
  const env = createEnv();
  assert.ok(env.countHooks() > 0, "lock hooks are installed");
  const response = env.set({ fullPose: "AllFours", lockEnabled: true });
  assert.equal(response.ok, true, JSON.stringify(response.error));
  assert.equal(response.result.fullPose, "AllFours");
  assert.equal(response.result.lockEnabled, true);
  assert.equal(response.result.lockState, "active");
  assert.deepEqual(env.mapping(), { BodyFull: "AllFours" });
  assert.equal(env.lastSync().payload.Pose.includes("AllFours"), true);

  // A game-driven change away from the locked pose is reconciled back to All Fours.
  env.player.ActivePoseMapping = { BodyUpper: "BaseUpper", BodyLower: "Kneel" };
  env.player.PoseMapping = { BodyUpper: "BaseUpper", BodyLower: "Kneel" };
  const start = env.counts();
  env.window.CharacterRefresh(env.player, false, false);
  const after = env.counts();
  assert.ok(after.pose > start.pose, "reconciliation re-applies the locked Full Pose");
  assert.deepEqual(env.mapping(), { BodyFull: "AllFours" });
  assert.equal(after.sync, start.sync + 1, "reconciliation sends one pose sync");
  env.cleanup();
});
