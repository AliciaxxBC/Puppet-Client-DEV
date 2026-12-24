"use strict";

// Focused coverage for Perception arousal-meter visibility, including the
// Player-specific pink self meter that disappeared when Perception substituted
// its local shadow. Models the current Bondage Club DrawCharacter options API
// and legacy positional API, DrawArousalMeter privacy rules, DrawStatus
// orgasm/status behaviour, BCX Arousal Meter / Secret orgasm / Force-hide
// hooks, and an addon-style Player-only meter hook. Node VM only; live
// Bondage Club / BCX verification remains NOT TESTED.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const plain = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const SHADOW_ID = "PuppetClientPerceptionShadow";
const PLAYER_MEMBER = 1001;
const OTHER_MEMBER = 2002;
const RESTRICTED_MEMBER = 3003;
const ACCESS_MEMBER = 4004;
const AROUSAL_ACTIVE = ["Inactive", "NoMeter", "Manual", "Hybrid", "Automatic"];

const RUNTIME_FILES = [
  "Features/Perception-Shared.js",
  "Features/Perception-Clothing.js",
  "Features/Perception-Restraint.js",
  "Features/Perception-Pose.js",
  "Features/Perception-Presentation.js"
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
  const count = name => name === undefined
    ? Array.from(map.values()).reduce((total, list) => total + list.length, 0)
    : (map.get(name) || []).length;
  const list = name => (map.get(name) || []).map(entry => ({ priority: entry.priority }));
  return { hookFunction, dispatch, count, list, map };
}

function makeLog() {
  return {
    warnings: [],
    errors: [],
    info() {},
    log() {},
    warn(...args) { this.warnings.push(args.map(String).join(" ")); },
    error(...args) { this.errors.push(args.map(String).join(" ")); }
  };
}

function createEnv(options = {}) {
  const useRealSdk = options.realSdk === true;
  let hooks = useRealSdk ? null : makeHookHarness();
  const logs = makeLog();
  const legacy = options.legacy === true;
  const activity = { allowed: true };
  const state = {
    forceHide: null,
    secretEnforced: false,
    throwShadowOnce: false,
    failHookName: options.failHookName || null
  };
  const records = {
    draws: [],
    meters: [],
    selfMeters: [],
    addonSeen: [],
    statuses: [],
    names: [],
    overlays: [],
    refreshes: [],
    viewOptions: [],
    viewOptionObjects: []
  };

  const window = {
    console: logs,
    Character: [],
    DrawLastCharacters: [],
    ChatRoomHideIconState: 0,
    CurrentScreen: "ChatRoom",
    MainCanvas: { id: "MainCanvas" },
    CommonTime: () => 1000
  };
  window.window = window;

  function defaultArousal(overrides = {}) {
    return Object.assign({
      Active: "Hybrid",
      Visible: "All",
      Progress: 50,
      OrgasmTimer: 0,
      OrgasmCount: 0,
      VibratorLevel: 0,
      ChangeTime: 0
    }, overrides);
  }

  function makeCharacter(props) {
    const character = {
      CharacterID: "Character",
      Type: "Online",
      ID: 1,
      MemberNumber: OTHER_MEMBER,
      Name: "Observer",
      Nickname: "Obs",
      LabelColor: "#ffffff",
      HeightRatio: 1,
      HeightModifier: 0,
      HeightRatioProportion: 1,
      BlinkFactor: 0,
      AssetFamily: "Female3DCG",
      AllowItem: true,
      ArousalZoom: false,
      ArousalSettings: defaultArousal(),
      Appearance: [],
      ActivePose: ["BaseUpper", "BaseLower"],
      PoseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
      MustDraw: false,
      Canvas: null,
      CanvasBlink: null,
      IsPlayer() { return this === window.Player; }
    };
    return Object.assign(character, props || {});
  }

  const player = makeCharacter({
    CharacterID: "PuppetPlayer",
    Type: "Player",
    ID: 0,
    MemberNumber: PLAYER_MEMBER,
    Name: "Puppet",
    Nickname: "Pup",
    LabelColor: "#ffb3e6",
    HeightRatio: 0.5,
    HeightModifier: -300,
    HeightRatioProportion: 0.5,
    ArousalZoom: true,
    ArousalSettings: defaultArousal({
      Progress: 55,
      ShowOtherMeter: true,
      VFX: "VFXInactive"
    }),
    Status: "Talk",
    OnlineSettings: { ShowStatus: true }
  });
  const other = makeCharacter({
    CharacterID: "OtherPlayer",
    ID: 1,
    MemberNumber: OTHER_MEMBER,
    Name: "Observer",
    Nickname: "Obs",
    ArousalSettings: defaultArousal({ Progress: 70 }),
    Status: "Wardrobe"
  });
  const restricted = makeCharacter({
    CharacterID: "RestrictedPlayer",
    ID: 2,
    MemberNumber: RESTRICTED_MEMBER,
    Name: "Private",
    Nickname: "Priv",
    ArousalSettings: defaultArousal({ Visible: "Self", Progress: 90 }),
    Status: "Crawl"
  });
  const accessDenied = makeCharacter({
    CharacterID: "AccessDeniedPlayer",
    ID: 3,
    MemberNumber: ACCESS_MEMBER,
    Name: "Denied",
    Nickname: "Deny",
    AllowItem: false,
    ArousalSettings: defaultArousal({ Visible: "Access", Progress: 95 })
  });
  const roomCharacters = [player, other, restricted, accessDenied];
  window.Player = player;
  window.Character.push(player, other, restricted, accessDenied);

  let shadow = null;
  window.CharacterLoadSimple = id => {
    const existing = window.Character.find(character => character.CharacterID === id);
    if (existing) return existing;
    shadow = {
      CharacterID: id,
      Type: "Simple",
      ID: 9001,
      Name: "",
      Nickname: "",
      LabelColor: "#ffffff",
      HeightRatio: 1,
      HeightModifier: 0,
      HeightRatioProportion: 1,
      BlinkFactor: 0,
      AssetFamily: "Female3DCG",
      AllowItem: true,
      ArousalSettings: {},
      Appearance: [],
      PoseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
      ActivePose: ["BaseUpper", "BaseLower"],
      MustDraw: true,
      Canvas: null,
      CanvasBlink: null,
      IsPlayer() { return false; }
    };
    window.Character.push(shadow);
    window.__shadow = shadow;
    return shadow;
  };

  let extraSeq = 0;
  function addOther(props = {}) {
    extraSeq += 1;
    const created = makeCharacter(Object.assign({
      CharacterID: "GuestPlayer" + extraSeq,
      ID: 10 + extraSeq,
      MemberNumber: 6000 + extraSeq,
      Name: "Guest" + extraSeq,
      Nickname: "Guest" + extraSeq,
      ArousalSettings: defaultArousal({ Progress: 40 })
    }, props));
    window.Character.push(created);
    roomCharacters.push(created);
    return created;
  }
  function removeOther(character) {
    const roomIndex = roomCharacters.indexOf(character);
    if (roomIndex >= 0) roomCharacters.splice(roomIndex, 1);
    const charIndex = window.Character.indexOf(character);
    if (charIndex >= 0) window.Character.splice(charIndex, 1);
  }

  window.ActivityAllowed = () => activity.allowed;
  window.PreferenceArousalAtLeast = (character, level) => {
    const active = character && character.ArousalSettings ? character.ArousalSettings.Active : null;
    if (active == null) return false;
    const activeRank = AROUSAL_ACTIVE.indexOf(active);
    const requiredRank = AROUSAL_ACTIVE.indexOf(level);
    return activeRank >= 0 && requiredRank >= 0 && activeRank >= requiredRank;
  };

  // Model latest BondageClub/Scripts/Drawing.js DrawArousalMeter (privacy and
  // permission checks included); no ChatRoomHideIconState gate exists here.
  function originalDrawArousalMeter(C, X, Y, Zoom, canvas) {
    if (!window.ActivityAllowed() || !window.PreferenceArousalAtLeast(C, "Manual")) return;
    if (!C.IsPlayer() && !window.Player.ArousalSettings.ShowOtherMeter) return;
    if (!C.IsPlayer() && (C.ArousalSettings.Visible != "Access" || !C.AllowItem) && C.ArousalSettings.Visible != "All") return;
    records.meters.push({
      character: C,
      x: X,
      y: Y,
      zoom: Zoom,
      canvas: canvas === undefined ? window.MainCanvas : canvas,
      isPlayer: C.IsPlayer(),
      id: C.ID,
      memberNumber: C.MemberNumber,
      progress: C.ArousalSettings.Progress,
      orgasm: C.ArousalSettings.OrgasmTimer > 0,
      arousalZoom: C.ArousalZoom,
      allowItem: C.AllowItem
    });
  }

  // Model latest ChatRoom.js DrawStatus (orgasm icon precedence, expiry,
  // ChatRoomHideIconState >= 2 gate and status icon).
  function originalDrawStatus(C, X, Y, Zoom, canvas) {
    if (!window.Player.OnlineSettings.ShowStatus) return;
    if (window.ChatRoomHideIconState >= 2) return;
    if (C.ArousalSettings.OrgasmTimer > 0) {
      records.statuses.push({ character: C, icon: "Orgasm", status: undefined, canvas });
      return;
    }
    if (C.StatusTimer !== undefined && C.StatusTimer < window.CommonTime()) {
      C.StatusTimer = undefined;
      C.Status = undefined;
      return;
    }
    if (C.Status) {
      records.statuses.push({ character: C, icon: C.Status, status: C.Status, canvas });
    }
  }

  function originalDrawCharacterName(C, X, Y, Zoom, nameOptions) {
    records.names.push({
      character: C,
      name: C.Name,
      nickname: C.Nickname,
      labelColor: C.LabelColor,
      canvas: nameOptions && nameOptions.canvas
    });
  }

  function drawRecord(C, opts, legacyDraw) {
    return {
      character: C,
      legacy: legacyDraw === true,
      options: opts ? Object.assign({}, opts) : null,
      heightRatio: C.HeightRatio,
      heightModifier: C.HeightModifier,
      heightRatioProportion: C.HeightRatioProportion,
      id: C.ID,
      memberNumber: C.MemberNumber,
      status: C.Status,
      statusTimer: C.StatusTimer,
      arousalZoom: C.ArousalZoom,
      allowItem: C.AllowItem,
      progress: C.ArousalSettings ? C.ArousalSettings.Progress : undefined,
      arousalSettingsIsPlayer: C.ArousalSettings === window.Player.ArousalSettings,
      isPlayer: C.IsPlayer()
    };
  }

  // Model latest Drawing.js DrawCharacter options object.
  function originalModernDrawCharacter(C, X, Y, Zoom, options, legacyCanvas) {
    if (!C) return;
    if (state.throwShadowOnce && C === window.__shadow) {
      state.throwShadowOnce = false;
      throw new Error("simulated shadow draw failure");
    }
    const opts = options && typeof options === "object" && !Array.isArray(options)
      ? options
      : { respectHeightRatio: options, destCanvas: legacyCanvas };
    const {
      destCanvas = window.MainCanvas,
      drawAvatar = true,
      drawName = true,
      drawArousalMeter = false,
      drawStatusBubble = false,
      drawOverlay = true
    } = opts;
    if (drawAvatar) {
      if (Array.isArray(window.DrawLastCharacters)) window.DrawLastCharacters.push(C);
      records.draws.push(drawRecord(C, opts, false));
      if (C.FixedImage != null) return;
    }
    if (drawArousalMeter) window.DrawArousalMeter(C, X, Y, Zoom, destCanvas);
    if (drawOverlay) records.overlays.push({ character: C });
    if (drawStatusBubble) window.DrawStatus(C, X, Y, Zoom, destCanvas);
    if (C.Name !== "" && drawName) window.DrawCharacterName(C, X, Y, Zoom, { canvas: destCanvas });
  }

  // Model pre-options Drawing.js DrawCharacter: positional args and an internal
  // ChatRoomHideIconState gate around DrawArousalMeter. Status is drawn by the
  // legacy view separately.
  function originalLegacyDrawCharacter(C, X, Y, Zoom, isHeightResizeAllowed, drawCanvas) {
    if (!C) return;
    if (state.throwShadowOnce && C === window.__shadow) {
      state.throwShadowOnce = false;
      throw new Error("simulated shadow draw failure");
    }
    if (Array.isArray(window.DrawLastCharacters)) window.DrawLastCharacters.push(C);
    records.draws.push(drawRecord(C, null, true));
    if (window.CurrentScreen != "ChatRoom" || window.ChatRoomHideIconState <= 1) {
      window.DrawArousalMeter(C, X, Y, Zoom);
    }
    if (C.Name != "" && window.CurrentScreen === "ChatRoom" && window.ChatRoomHideIconState < 3) {
      window.DrawCharacterName(C, X, Y, Zoom, {});
    }
    void isHeightResizeAllowed;
    void drawCanvas;
  }

  // Model latest ChatRoomCharacterView.js room loop.
  function originalModernView() {
    if (Array.isArray(window.DrawLastCharacters)) window.DrawLastCharacters.length = 0;
    roomCharacters.forEach((C, index) => {
      const X = 100 + index * 120;
      const Y = 100;
      const Zoom = 1;
      const showArousalMeter = window.ChatRoomHideIconState <= 1;
      const viewOptions = {
        drawName: window.ChatRoomHideIconState <= 2,
        drawStatusBubble: true,
        drawArousalMeter: showArousalMeter,
        drawOverlay: showArousalMeter
      };
      records.viewOptions.push(Object.assign({}, viewOptions));
      records.viewOptionObjects.push(viewOptions);
      window.DrawCharacter(C, X, Y, Zoom, viewOptions);
    });
    return "modern-view";
  }

  // Model current ChatRoomMapView.js: avatar pass then meter/status pass.
  function originalModernMapViewGrid() {
    if (Array.isArray(window.DrawLastCharacters)) window.DrawLastCharacters.length = 0;
    roomCharacters.forEach((C, index) => {
      window.DrawCharacter(C, 100 + index * 120, 100, 1, {
        drawName: false,
        drawStatusBubble: false,
        drawArousalMeter: false,
        drawOverlay: false
      });
    });
    const showArousalMeter = window.ChatRoomHideIconState <= 1;
    roomCharacters.forEach((C, index) => {
      window.DrawCharacter(C, 100 + index * 120, 100, 1, {
        drawAvatar: false,
        drawName: false,
        drawStatusBubble: true,
        drawArousalMeter: showArousalMeter,
        drawOverlay: showArousalMeter
      });
    });
    return "map-grid";
  }

  // Model pre-options ChatRoomCharacterView.js room loop.
  function originalLegacyView() {
    if (Array.isArray(window.DrawLastCharacters)) window.DrawLastCharacters.length = 0;
    roomCharacters.forEach((C, index) => {
      window.DrawCharacter(C, 100 + index * 120, 100, 1);
    });
    roomCharacters.forEach((C, index) => {
      if (C.MemberNumber != null) window.DrawStatus(C, 100 + index * 120, 100, 1);
    });
    return "legacy-view";
  }

  const originalRefresh = (character, push, refreshDialog) => {
    records.refreshes.push({ character, push, refreshDialog });
    if (character && typeof character === "object") character.MustDraw = false;
  };

  if (useRealSdk) {
    // The vendored Mod SDK patches window functions directly. These are the
    // stock game functions the SDK wraps; no simulated hook dispatcher sits
    // between the SDK and the game draw funnel.
    window.DrawCharacter = legacy ? originalLegacyDrawCharacter : originalModernDrawCharacter;
    window.DrawArousalMeter = originalDrawArousalMeter;
    window.DrawStatus = originalDrawStatus;
    window.DrawCharacterName = originalDrawCharacterName;
    window.ChatRoomCharacterViewDraw = legacy ? originalLegacyView : originalModernView;
    window.ChatRoomMapViewDrawGrid = legacy ? () => "legacy-map-grid" : originalModernMapViewGrid;
    window.CharacterRefresh = originalRefresh;
  } else {
    window.DrawCharacter = (...args) =>
      hooks.dispatch("DrawCharacter", args, legacy ? originalLegacyDrawCharacter : originalModernDrawCharacter);
    window.DrawArousalMeter = (...args) => hooks.dispatch("DrawArousalMeter", args, originalDrawArousalMeter);
    window.DrawStatus = (...args) => hooks.dispatch("DrawStatus", args, originalDrawStatus);
    window.DrawCharacterName = (...args) => hooks.dispatch("DrawCharacterName", args, originalDrawCharacterName);
    window.ChatRoomCharacterViewDraw = (...args) =>
      hooks.dispatch("ChatRoomCharacterViewDraw", args, legacy ? originalLegacyView : originalModernView);
    window.ChatRoomMapViewDrawGrid = (...args) =>
      hooks.dispatch("ChatRoomMapViewDrawGrid", args, legacy ? () => "legacy-map-grid" : originalModernMapViewGrid);
    window.CharacterRefresh = (...args) => hooks.dispatch("CharacterRefresh", args, originalRefresh);
  }

  const context = vm.createContext({
    window, console: logs, TextEncoder,
    alert(message) { logs.warn("Mod SDK alert: " + String(message)); }
  });
  let modApi;
  if (useRealSdk) {
    vm.runInContext(read("Core/Vendor-Mod-SDK.js"), context, { filename: "Core/Vendor-Mod-SDK.js" });
    const sdk = window.bcModSdk;
    assert.ok(sdk && typeof sdk.registerMod === "function", "vendored Mod SDK initialises");
    const puppetMod = sdk.registerMod({
      name: "PuppetClientPerceptionTest",
      fullName: "Puppet Client Perception Real SDK Test",
      version: "1.0.0"
    });
    const addonMod = sdk.registerMod({
      name: "PerceptionMeterAddonTest",
      fullName: "Perception Meter Addon Real SDK Test",
      version: "1.0.0"
    });
    modApi = {
      hookFunction(name, priority, callback) {
        if (state.failHookName === name) {
          throw new Error("simulated " + name + " hook failure");
        }
        return puppetMod.hookFunction(name, priority, callback);
      }
    };
    hooks = {
      hookFunction(name, priority, callback) {
        return addonMod.hookFunction(name, priority, callback);
      }
    };
  } else {
    // Wrap hookFunction so a required presentation hook can be made unavailable.
    modApi = {
      hookFunction(name, priority, callback) {
        if (state.failHookName === name) {
          throw new Error("simulated " + name + " hook failure");
        }
        return hooks.hookFunction(name, priority, callback);
      }
    };
  }

  for (const file of RUNTIME_FILES) {
    vm.runInContext(read(file), context, { filename: file });
  }
  const presentation = window.PuppetClientPerceptionPresentation;
  assert.ok(presentation, "presentation module loaded");
  const controller = presentation.create({ modApi, root: window });
  assert.equal(typeof controller.apply, "function");
  assert.equal(typeof controller.destroy, "function");

  const poseSnapshot = {
    activePose: ["BaseUpper", "BaseLower"],
    poseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" }
  };

  function enableRestraints() {
    controller.apply({
      state: { clothing: false, restraints: true },
      snapshots: { clothing: null, restraints: [], pose: poseSnapshot }
    });
  }
  function enableClothing() {
    controller.apply({
      state: { clothing: true, restraints: false },
      snapshots: { clothing: [], restraints: null, pose: null }
    });
  }
  function enableBoth() {
    controller.apply({
      state: { clothing: true, restraints: true },
      snapshots: { clothing: [], restraints: [], pose: poseSnapshot }
    });
  }
  function releaseSnapshots() {
    controller.apply({
      state: { clothing: false, restraints: true },
      snapshots: { clothing: null, restraints: null, pose: null }
    });
  }
  function disable() {
    controller.apply({
      state: { clothing: false, restraints: false },
      snapshots: { clothing: null, restraints: null, pose: null }
    });
  }
  function view() {
    return window.ChatRoomCharacterViewDraw();
  }
  function mapView() {
    return window.ChatRoomMapViewDrawGrid();
  }
  function resetRecords() {
    for (const key of Object.keys(records)) records[key].length = 0;
  }

  // Model BCX v1.1.26 rules that interact with the meter: Force-hide wraps
  // ChatRoomCharacterViewDraw at priority 1 and sets ChatRoomHideIconState;
  // alt_secret_orgasms wraps DrawArousalMeter at priority 5 and hides only
  // C.ID === 0. setting_arousal_meter mutates live Player.ArousalSettings.
  function installBcx() {
    const offs = [];
    offs.push(hooks.hookFunction("ChatRoomCharacterViewDraw", 1, (args, next) => {
      const backup = window.ChatRoomHideIconState;
      if (state.forceHide != null) window.ChatRoomHideIconState = state.forceHide;
      try {
        return next(args);
      } finally {
        window.ChatRoomHideIconState = backup;
      }
    }));
    offs.push(hooks.hookFunction("DrawArousalMeter", 5, (args, next) => {
      const C = args[0];
      if (state.secretEnforced && C && C.ID === 0) return;
      return next(args);
    }));
    return {
      setForceHide(value) { state.forceHide = value; },
      setSecretOrgasm(value) { state.secretEnforced = value === true; },
      remove() {
        while (offs.length) {
          const off = offs.pop();
          try { off(); } catch (_) {}
        }
      }
    };
  }

  // Model a self-meter addon hook (priority 0) that draws a second pink
  // thermometer beneath the stock red meter only for the real Player object
  // and only while the stock meter would normally be permitted.
  const selfChecks = {
    strict: C => C === player,
    type: C => C.Type === player.Type,
    charId: C => C.CharacterID === player.CharacterID,
    arousalRef: C => C.ArousalSettings === player.ArousalSettings
  };
  function installPinkAddon(checkName = "strict") {
    let check = checkName;
    const off = hooks.hookFunction("DrawArousalMeter", 0, (args, next) => {
      const [C, X, Y, Zoom, canvas] = args;
      if (C) {
        records.addonSeen.push({
          character: C,
          isPlayerObject: C === player,
          isShadow: !!window.__shadow && C === window.__shadow
        });
      }
      const predicate = selfChecks[check] || selfChecks.strict;
      if (C && predicate(C) && C.ArousalSettings &&
          window.ActivityAllowed() && window.PreferenceArousalAtLeast(C, "Manual")) {
        records.selfMeters.push({
          character: C,
          x: X + 90 * Zoom,
          y: Y + 520 * Zoom,
          zoom: Zoom * 0.2,
          canvas: canvas === undefined ? window.MainCanvas : canvas,
          progress: C.ArousalSettings.Progress,
          strictPlayer: C === player,
          isPlayer: C.IsPlayer(),
          id: C.ID,
          memberNumber: C.MemberNumber
        });
      }
      return next(args);
    });
    return {
      setCheck(name) { check = name; },
      remove() {
        try { off(); } catch (_) {}
      }
    };
  }

  return {
    window, context, hooks, logs, records, roomCharacters, realSdk: useRealSdk,
    player, other, restricted, accessDenied,
    makeCharacter, addOther, removeOther,
    get shadow() { return window.__shadow || null; },
    controller,
    enableRestraints, enableClothing, enableBoth, releaseSnapshots, disable,
    view, mapView, resetRecords, installBcx, installPinkAddon,
    setActivityAllowed(value) { activity.allowed = value === true; },
    setThrowShadowOnce(value) { state.throwShadowOnce = value === true; },
    findShadow() { return window.Character.find(character => character.CharacterID === SHADOW_ID) || null; }
  };
}

test("Player-only pink self meter and stock red meter render identically with Perception off and on", () => {
  const env = createEnv();
  const { player, other, restricted, accessDenied } = env;
  const pink = env.installPinkAddon("strict");

  // OFF: stock red meter + Player-only pink meter + public other's red meter.
  env.resetRecords();
  assert.equal(env.view(), "modern-view");
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1);
  assert.equal(env.records.meters.some(meter => meter.character === restricted || meter.character === accessDenied), false);
  assert.equal(env.records.selfMeters.length, 1, "pink self meter draws with Perception off");
  assert.equal(env.records.selfMeters[0].character, player);
  assert.equal(env.records.selfMeters[0].strictPlayer, true);
  assert.equal(env.records.selfMeters[0].isPlayer, true);
  assert.equal(env.records.selfMeters[0].progress, 55);
  assert.equal(env.records.selfMeters[0].y, 620, "pink meter sits below the stock red meter");
  const offStock = env.records.meters.find(meter => meter.character === player);
  const offPink = env.records.selfMeters[0];

  // ON: the shadow is drawn, but its DrawArousalMeter call is redirected to the
  // real Player before addon hooks and BC's stock function.
  env.resetRecords();
  env.enableRestraints();
  const shadow = env.shadow;
  assert.ok(shadow, "shadow exists");
  assert.equal(env.hooks.count("DrawCharacter"), 1, "one DrawCharacter hook");
  assert.equal(env.hooks.count("DrawArousalMeter"), 2, "presentation meter hook plus addon hook");
  assert.equal(env.hooks.count("CharacterRefresh"), 1, "one refresh hook while an illusion exists");
  assert.equal(env.hooks.count("ChatRoomCharacterViewDraw"), 0, "presentation adds no room view hook");
  assert.equal(env.hooks.count("ChatRoomMapViewDrawGrid"), 0, "presentation adds no map view hook");
  assert.deepEqual(env.hooks.list("DrawArousalMeter").map(entry => entry.priority),
    [Number.MAX_SAFE_INTEGER, 0], "presentation meter hook runs before the addon hook");

  env.resetRecords();
  assert.equal(env.view(), "modern-view");
  const shadowDraw = env.records.draws.find(record => record.character === shadow);
  assert.ok(shadowDraw, "Player is drawn through the shadow");
  assert.equal(env.records.draws.some(record => record.character === player), false,
    "real Player is not drawn while the shadow is active");
  assert.equal(shadowDraw.options.drawArousalMeter, true, "caller options pass through unchanged");
  assert.equal(env.records.viewOptionObjects.length, 4);
  assert.equal(env.records.viewOptionObjects.every(option => option.drawArousalMeter === true), true,
    "caller view option objects are never mutated");
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1,
    "stock red meter is drawn once with the real Player");
  assert.equal(env.records.meters.filter(meter => meter.character === shadow).length, 0,
    "shadow never draws its own meter");
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1);
  assert.equal(env.records.meters.length, 2, "no duplicate red meter");
  assert.equal(env.records.selfMeters.length, 1, "pink self meter draws once with Perception on");
  assert.equal(env.records.selfMeters[0].character, player);
  assert.equal(env.records.selfMeters[0].strictPlayer, true, "addon receives the real Player identity");
  assert.equal(env.records.selfMeters[0].isPlayer, true);
  assert.equal(env.records.addonSeen.some(entry => entry.isShadow), false,
    "meter hooks never receive the shadow");
  assert.equal(env.records.addonSeen.some(entry => entry.character === shadow), false);

  const onStock = env.records.meters.find(meter => meter.character === player);
  const onPink = env.records.selfMeters[0];
  for (const key of ["x", "y", "zoom", "canvas", "progress", "id", "memberNumber", "arousalZoom", "isPlayer", "character"]) {
    assert.equal(onStock[key], offStock[key], "stock self meter " + key + " matches Perception off");
  }
  for (const key of ["x", "y", "zoom", "canvas", "progress", "character", "strictPlayer", "isPlayer"]) {
    assert.equal(onPink[key], offPink[key], "pink self meter " + key + " matches Perception off");
  }

  // Shadow lent fields are restored exactly after the draw.
  assert.equal(shadow.ID, 9001);
  assert.equal(Object.prototype.hasOwnProperty.call(shadow, "MemberNumber"), false);
  assert.equal(shadow.ArousalZoom, undefined);
  assert.equal(shadow.Status, undefined);
  assert.equal(shadow.StatusTimer, undefined);
  assert.notEqual(shadow.ArousalSettings, player.ArousalSettings);
  assert.deepEqual(plain(shadow.ArousalSettings), {});
  assert.equal(shadow.IsPlayer(), false);
  assert.equal(shadow.HeightRatio, 1, "Player.HeightRatio is never lent");
  assert.equal(shadow.HeightModifier, 0, "Player.HeightModifier is never lent");
  assert.equal(shadow.HeightRatioProportion, 1, "Player.HeightRatioProportion is never lent");
  assert.equal(player.HeightRatio, 0.5);
  assert.equal(player.HeightModifier, -300);
  assert.equal(player.ID, 0);
  assert.equal(player.ArousalSettings.Progress, 55);

  // Status/name/overlay behaviour is untouched and the Player status is live.
  const shadowStatus = env.records.statuses.find(item => item.character === shadow);
  assert.ok(shadowStatus);
  assert.equal(shadowStatus.status, "Talk");
  assert.equal(env.records.statuses.find(item => item.character === other).status, "Wardrobe");
  assert.equal(env.records.names.some(item => item.character === shadow && item.name === "Puppet"), true);
  assert.equal(env.records.overlays.length, 4);

  // Genuine live arousal updates reach both meters on the next draw.
  player.ArousalSettings.Progress = 88;
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.find(meter => meter.character === player).progress, 88);
  assert.equal(env.records.meters.find(meter => meter.character === other).progress, 70);
  assert.equal(env.records.selfMeters.length, 1);
  assert.equal(env.records.selfMeters[0].progress, 88);
  assert.notEqual(shadow.ArousalSettings, player.ArousalSettings);
  assert.deepEqual(plain(shadow.ArousalSettings), {});
  player.ArousalSettings.Progress = 55;

  // Player-only identity variants (Type, CharacterID, live ArousalSettings
  // reference) also see the real Player object.
  for (const check of ["type", "charId", "arousalRef"]) {
    pink.setCheck(check);
    env.resetRecords();
    env.view();
    assert.equal(env.records.selfMeters.length, 1, check + " self-meter check draws once");
    assert.equal(env.records.selfMeters[0].character, player, check + " receives the real Player");
    assert.equal(env.records.selfMeters[0].strictPlayer, true);
  }
  pink.setCheck("strict");

  // Repeated apply/view never duplicates hooks or meters.
  env.resetRecords();
  env.enableBoth();
  env.view();
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.selfMeters.length, 1);
  assert.equal(env.records.meters.some(meter => meter.character === shadow), false);
  assert.equal(env.hooks.count("DrawCharacter"), 1);
  assert.equal(env.hooks.count("DrawArousalMeter"), 2);
  assert.equal(env.hooks.count("CharacterRefresh"), 1);
  assert.deepEqual(env.hooks.list("DrawArousalMeter").map(entry => entry.priority),
    [Number.MAX_SAFE_INTEGER, 0]);

  // Disabling restores normal drawing without requiring a refresh.
  env.resetRecords();
  env.disable();
  assert.equal(env.hooks.count("DrawCharacter"), 0, "draw hook removed");
  assert.equal(env.hooks.count("CharacterRefresh"), 0, "refresh hook removed");
  assert.equal(env.hooks.count("DrawArousalMeter"), 1, "only the addon meter hook remains");
  assert.equal(env.hooks.count("ChatRoomCharacterViewDraw"), 0);
  assert.equal(env.hooks.count("ChatRoomMapViewDrawGrid"), 0);
  assert.equal(env.view(), "modern-view");
  assert.equal(env.records.draws.some(record => record.character === player), true,
    "real Player is drawn after disabling");
  assert.equal(env.records.draws.some(record => record.character === shadow), false);
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1);
  assert.equal(env.records.selfMeters.length, 1);
  assert.equal(env.records.selfMeters[0].strictPlayer, true);

  pink.remove();
  assert.equal(env.hooks.count(), 0, "all hooks removed");
  env.controller.destroy();
});

test("BCX Secret orgasm, Arousal meter settings and activity rules remain authoritative", () => {
  const env = createEnv();
  const { player, other, restricted, accessDenied } = env;
  const bcx = env.installBcx();
  const pink = env.installPinkAddon("strict");
  env.enableRestraints();
  const shadow = env.shadow;

  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.selfMeters.length, 1);
  assert.deepEqual(env.hooks.list("DrawArousalMeter").map(entry => entry.priority),
    [Number.MAX_SAFE_INTEGER, 5, 0], "presentation hook runs before BCX and addon meter hooks");

  // BCX alt_secret_orgasms (priority 5, C.ID === 0) hides both own meters.
  bcx.setSecretOrgasm(true);
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.some(meter => meter.character === player), false,
    "BCX Secret orgasm hides the own stock meter");
  assert.equal(env.records.selfMeters.length, 0,
    "BCX Secret orgasm stops the own pink meter before the addon hook runs");
  assert.equal(env.records.addonSeen.some(entry => entry.character === player), false);
  assert.equal(env.records.addonSeen.some(entry => entry.isShadow), false);
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1,
    "other characters' legitimate meters remain visible");
  bcx.setSecretOrgasm(false);

  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.selfMeters.length, 1, "own meters return when Secret orgasm is off");

  // BCX setting_arousal_meter changes live Player.ArousalSettings.Active.
  for (const active of ["Inactive", "NoMeter"]) {
    player.ArousalSettings.Active = active;
    env.resetRecords();
    env.view();
    assert.equal(env.records.meters.some(meter => meter.character === player), false,
      active + " hides the own stock meter");
    assert.equal(env.records.selfMeters.length, 0, active + " hides the own pink meter");
    assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1,
      "other characters keep their own Active setting");
  }
  player.ArousalSettings.Active = "Automatic";
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.selfMeters.length, 1);
  player.ArousalSettings.Active = "Hybrid";

  // ActivityAllowed false hides every legitimate meter (addon mirrors the rule).
  env.setActivityAllowed(false);
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.length, 0);
  assert.equal(env.records.selfMeters.length, 0);
  env.setActivityAllowed(true);

  // BCX setting_arousal_meter Visible = Self keeps the own meter visible.
  player.ArousalSettings.Visible = "Self";
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.selfMeters.length, 1);
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1,
    "another character's visibility depends on that character's own setting");
  player.ArousalSettings.Visible = "All";

  // Visible Access requires AllowItem on the viewed character.
  other.ArousalSettings.Visible = "Access";
  other.AllowItem = true;
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1,
    "Visible Access with AllowItem stays visible");
  other.AllowItem = false;
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.some(meter => meter.character === other), false,
    "Visible Access without AllowItem stays hidden");
  other.ArousalSettings.Visible = "All";
  other.AllowItem = true;
  assert.equal(env.records.meters.some(meter => meter.character === restricted || meter.character === accessDenied), false);

  // ShowOtherMeter off leaves own pink/red meters only.
  player.ArousalSettings.ShowOtherMeter = false;
  env.resetRecords();
  env.view();
  assert.deepEqual(plain(env.records.meters.map(meter => meter.character.CharacterID)), ["PuppetPlayer"]);
  assert.equal(env.records.selfMeters.length, 1);
  player.ArousalSettings.ShowOtherMeter = true;

  // Secret orgasm still hides the own meters once Perception is off; other
  // characters keep their legitimate meter.
  bcx.setSecretOrgasm(true);
  env.resetRecords();
  env.disable();
  assert.equal(env.hooks.count("DrawArousalMeter"), 2, "only BCX and addon hooks remain");
  assert.equal(env.hooks.count("DrawCharacter"), 0);
  assert.equal(env.view(), "modern-view");
  assert.equal(env.records.meters.some(meter => meter.character === player), false);
  assert.equal(env.records.selfMeters.length, 0);
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1);
  assert.equal(env.records.draws.some(record => record.character === shadow), false);

  bcx.setSecretOrgasm(false);
  pink.remove();
  bcx.remove();
  assert.equal(env.hooks.count(), 0);
  env.controller.destroy();
});

test("other characters keep existing BC permissions and never receive the self-only pink meter", () => {
  const env = createEnv();
  const { player, other, restricted, accessDenied } = env;
  const pink = env.installPinkAddon("strict");
  env.enableRestraints();
  const shadow = env.shadow;

  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1);
  assert.equal(env.records.meters.some(meter => meter.character === restricted || meter.character === accessDenied), false);
  assert.equal(env.records.meters.some(meter => meter.character === shadow), false);
  assert.equal(env.records.meters.length, 2);
  assert.equal(env.records.selfMeters.length, 1, "only the Player receives the pink self meter");
  assert.equal(env.records.selfMeters[0].character, player);
  assert.equal(env.records.addonSeen.some(entry => entry.isShadow), false);
  const otherSeen = env.records.addonSeen.filter(entry => entry.character === other);
  assert.ok(otherSeen.length >= 1);
  assert.equal(otherSeen.every(entry => entry.isPlayerObject === false), true);

  // Other characters' arousal updates stay live and do not touch the puppet.
  other.ArousalSettings.Progress = 77;
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.find(meter => meter.character === other).progress, 77);
  assert.equal(env.records.meters.find(meter => meter.character === player).progress, 55);
  assert.equal(env.records.selfMeters[0].progress, 55);
  assert.equal(player.ArousalSettings.Progress, 55);
  other.ArousalSettings.Progress = 70;

  // ShowOtherMeter off leaves the puppet's red + pink meters only.
  player.ArousalSettings.ShowOtherMeter = false;
  env.resetRecords();
  env.view();
  assert.deepEqual(plain(env.records.meters.map(meter => meter.character.CharacterID)), ["PuppetPlayer"]);
  assert.equal(env.records.selfMeters.length, 1);
  player.ArousalSettings.ShowOtherMeter = true;

  // Per-character Visible/Access and Active settings remain authoritative.
  other.ArousalSettings.Visible = "Access";
  other.AllowItem = true;
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1);
  other.AllowItem = false;
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.some(meter => meter.character === other), false);
  other.ArousalSettings.Visible = "All";
  other.AllowItem = true;

  other.ArousalSettings.Active = "NoMeter";
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.some(meter => meter.character === other), false);
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.selfMeters.length, 1);
  other.ArousalSettings.Active = "Hybrid";

  restricted.ArousalSettings.Visible = "All";
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.filter(meter => meter.character === restricted).length, 1,
    "a character who switches to Visible All becomes visible");
  assert.equal(env.records.selfMeters.length, 1);
  restricted.ArousalSettings.Visible = "Self";

  accessDenied.AllowItem = true;
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.filter(meter => meter.character === accessDenied).length, 1,
    "Visible Access becomes visible when AllowItem is granted");
  assert.equal(env.records.selfMeters.length, 1);
  accessDenied.AllowItem = false;

  // Room enter/leave changes keep the meter attached to each character.
  const newcomer = env.addOther({});
  newcomer.ArousalSettings.Progress = 44;
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.filter(meter => meter.character === newcomer).length, 1);
  assert.equal(env.records.meters.find(meter => meter.character === newcomer).progress, 44);
  assert.equal(env.records.selfMeters.length, 1);
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  env.removeOther(newcomer);
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.some(meter => meter.character === newcomer), false);
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.selfMeters.length, 1);

  // Disabling restores real-Player meters and leaves other permissions intact.
  env.resetRecords();
  env.disable();
  env.view();
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1);
  assert.equal(env.records.meters.some(meter => meter.character === restricted || meter.character === accessDenied), false);
  assert.equal(env.records.selfMeters.length, 1);
  assert.equal(env.records.draws.some(record => record.character === shadow), false);

  pink.remove();
  env.controller.destroy();
});

test("BCX Force-hide UI elements and the room eye toggle hide meters with Perception on and off alike", () => {
  const env = createEnv();
  const { player, other, restricted, accessDenied } = env;
  const bcx = env.installBcx();
  const pink = env.installPinkAddon("strict");
  env.enableRestraints();
  const shadow = env.shadow;

  // Force-hide level 1 (Icons): meters, names, overlays and status stay visible.
  bcx.setForceHide(1);
  env.resetRecords();
  assert.equal(env.view(), "modern-view");
  assert.equal(env.window.ChatRoomHideIconState, 0, "BCX restores the hide state after the view");
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1);
  assert.equal(env.records.meters.length, 2);
  assert.equal(env.records.selfMeters.length, 1);
  assert.equal(env.records.statuses.length, 3);
  assert.equal(env.records.names.length, 4);
  assert.equal(env.records.overlays.length, 4);
  assert.equal(env.hooks.count("ChatRoomCharacterViewDraw"), 1, "only BCX's view hook is present");
  assert.equal(env.hooks.count("ChatRoomMapViewDrawGrid"), 0);
  assert.deepEqual(env.hooks.list("DrawArousalMeter").map(entry => entry.priority),
    [Number.MAX_SAFE_INTEGER, 5, 0]);

  // Force-hide level 2 (Icons/Bar): BC/BCX hide the bar; Perception does not
  // bypass it. Names remain visible at this level.
  bcx.setForceHide(2);
  env.resetRecords();
  env.view();
  assert.equal(env.window.ChatRoomHideIconState, 0);
  assert.equal(env.records.meters.length, 0, "Force-hide level 2 hides every meter");
  assert.equal(env.records.selfMeters.length, 0, "Force-hide level 2 hides the pink self meter");
  assert.equal(env.records.addonSeen.length, 0, "meter hooks are not called when BC requests no meter");
  assert.equal(env.records.statuses.length, 0, "DrawStatus gate stays active at level 2");
  assert.equal(env.records.overlays.length, 0, "drawOverlay stays hidden at level 2");
  assert.equal(env.records.names.length, 4, "names stay visible at level 2 as BC/BCX intend");
  assert.equal(env.records.viewOptionObjects.every(option => option.drawArousalMeter === false), true);
  const shadowDraw = env.records.draws.find(record => record.character === shadow);
  assert.ok(shadowDraw, "Player shadow still draws its avatar under Force-hide");
  assert.equal(shadowDraw.options.drawArousalMeter, false, "caller options are preserved unchanged");

  // Force-hide level 3 (Icons/Bar/Names): names join the hidden elements.
  bcx.setForceHide(3);
  env.resetRecords();
  env.view();
  assert.equal(env.window.ChatRoomHideIconState, 0);
  assert.equal(env.records.meters.length, 0);
  assert.equal(env.records.selfMeters.length, 0);
  assert.equal(env.records.statuses.length, 0);
  assert.equal(env.records.overlays.length, 0);
  assert.equal(env.records.names.length, 0, "names stay hidden at level 3");

  // Direct room eye toggle (no BCX hook) behaves identically.
  bcx.setForceHide(null);
  env.window.ChatRoomHideIconState = 2;
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.length, 0);
  assert.equal(env.records.selfMeters.length, 0);
  assert.equal(env.records.names.length, 4);
  assert.equal(env.records.overlays.length, 0);
  env.window.ChatRoomHideIconState = 1;
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1);
  assert.equal(env.records.selfMeters.length, 1);
  assert.equal(env.records.names.length, 4);
  assert.equal(env.records.overlays.length, 4);
  env.window.ChatRoomHideIconState = 0;

  // Perception off has the same Force-hide behaviour (no override). The view
  // options are already false at hide level 2, so no meter is drawn at all.
  env.resetRecords();
  env.disable();
  bcx.setForceHide(2);
  env.resetRecords();
  env.view();
  assert.equal(env.window.ChatRoomHideIconState, 0);
  assert.equal(env.records.meters.length, 0);
  assert.equal(env.records.selfMeters.length, 0);
  assert.equal(env.records.names.length, 4);
  assert.equal(env.records.overlays.length, 0);
  assert.equal(env.records.draws.some(record => record.character === player), true);
  bcx.setForceHide(1);
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1);
  assert.equal(env.records.selfMeters.length, 1);
  assert.equal(env.records.statuses.length, 3);
  bcx.setForceHide(null);
  assert.equal(env.records.meters.some(meter => meter.character === restricted || meter.character === accessDenied), false);

  pink.remove();
  bcx.remove();
  env.controller.destroy();
});

test("room transitions, snapshot release, CharacterRefresh and map view keep the pink meter without duplicates", () => {
  const env = createEnv();
  const { player, other } = env;
  const pink = env.installPinkAddon("strict");
  env.enableRestraints();
  const shadow = env.shadow;

  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.selfMeters.length, 1);

  // Snapshot-less window (room transition/reload): the real Player draws
  // directly and both meters remain visible.
  env.releaseSnapshots();
  assert.equal(env.hooks.count("DrawCharacter"), 1);
  assert.equal(env.hooks.count("DrawArousalMeter"), 2);
  assert.equal(env.hooks.count("CharacterRefresh"), 0);
  env.resetRecords();
  env.view();
  assert.equal(env.records.draws.some(record => record.character === player), true,
    "real Player is drawn while snapshots are released");
  assert.equal(env.records.draws.some(record => record.character === shadow), false);
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1);
  assert.equal(env.records.selfMeters.length, 1, "pink meter remains visible without snapshots");
  assert.equal(env.records.selfMeters[0].strictPlayer, true);
  assert.equal(env.records.addonSeen.some(entry => entry.isShadow), false);

  // Fresh snapshots return to the shadow without a duplicate meter.
  env.enableRestraints();
  env.resetRecords();
  env.view();
  assert.equal(env.records.draws.some(record => record.character === shadow), true);
  assert.equal(env.records.draws.some(record => record.character === player), false);
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1);
  assert.equal(env.records.selfMeters.length, 1);
  assert.equal(env.records.meters.some(meter => meter.character === shadow), false);

  // Character UI refresh marks the shadow dirty and rebuilds it once.
  env.resetRecords();
  env.window.CharacterRefresh(env.player, true, true);
  env.view();
  assert.equal(env.records.refreshes.some(entry => entry.character === env.player), true);
  assert.equal(env.records.refreshes.some(entry => entry.character === shadow), true,
    "shadow rebuilt after a real Player refresh");
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.selfMeters.length, 1);

  player.ArousalSettings.Progress = 64;
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.find(meter => meter.character === player).progress, 64);
  assert.equal(env.records.selfMeters[0].progress, 64);
  player.ArousalSettings.Progress = 55;

  // Map view meter/status pass draws the real Player's stock + pink meter once
  // while the avatar pass stays non-metered and non-forced.
  env.resetRecords();
  assert.equal(env.mapView(), "map-grid");
  assert.equal(env.records.draws.length, 4, "only the avatar pass records avatar draws");
  assert.equal(env.records.draws.every(record => record.options.drawArousalMeter === false), true);
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1);
  assert.equal(env.records.selfMeters.length, 1);
  assert.equal(env.records.meters.some(meter => meter.character === shadow), false);

  // Map view obeys the room eye toggle: hide level 2 draws no meters/status.
  env.window.ChatRoomHideIconState = 2;
  env.resetRecords();
  env.mapView();
  assert.equal(env.records.draws.length, 4, "map avatars still draw");
  assert.equal(env.records.meters.length, 0, "map view does not force meters under hide level 2");
  assert.equal(env.records.selfMeters.length, 0);
  assert.equal(env.records.statuses.length, 0);
  assert.equal(env.records.overlays.length, 0);
  env.window.ChatRoomHideIconState = 0;

  env.disable();
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.selfMeters.length, 1);

  pink.remove();
  env.controller.destroy();
});

test("disable, re-enable, hook install rollback and destroy restore normal rendering and remove every presentation hook", () => {
  const env = createEnv();
  const pink = env.installPinkAddon("strict");
  env.enableRestraints();
  env.view();
  assert.equal(env.hooks.count("DrawCharacter"), 1);
  assert.equal(env.hooks.count("DrawArousalMeter"), 2);
  assert.equal(env.hooks.count("CharacterRefresh"), 1);
  assert.equal(env.hooks.count("ChatRoomCharacterViewDraw"), 0);
  assert.equal(env.hooks.count("ChatRoomMapViewDrawGrid"), 0);
  assert.equal(env.hooks.count(), 4, "presentation installs exactly three hooks plus the addon hook");

  env.resetRecords();
  env.enableClothing();
  assert.equal(env.hooks.count("DrawCharacter"), 1, "switching option keeps one draw hook");
  assert.equal(env.hooks.count("DrawArousalMeter"), 2, "switching option keeps one meter hook");
  assert.equal(env.hooks.count("CharacterRefresh"), 1);
  env.view();
  assert.equal(env.records.meters.filter(meter => meter.character === env.player).length, 1);
  assert.equal(env.records.selfMeters.length, 1);

  env.resetRecords();
  env.disable();
  assert.equal(env.hooks.count(), 1, "disable removes every presentation hook and keeps the addon hook");
  assert.equal(env.hooks.count("DrawArousalMeter"), 1);
  assert.equal(env.view(), "modern-view");
  assert.equal(env.records.draws.some(record => record.character === env.player), true);
  assert.equal(env.records.meters.filter(meter => meter.character === env.player).length, 1);
  assert.equal(env.records.selfMeters.length, 1);

  env.enableRestraints();
  assert.equal(env.hooks.count(), 4, "re-enable installs each presentation hook once");
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.filter(meter => meter.character === env.player).length, 1);
  assert.equal(env.records.meters.some(meter => meter.character === env.shadow), false);
  assert.equal(env.records.selfMeters.length, 1);

  env.controller.destroy();
  assert.equal(env.hooks.count(), 1, "destroy removes every presentation hook");
  assert.equal(env.findShadow(), null, "destroy removes the shadow character");
  assert.throws(() => env.controller.apply({
    state: { clothing: false, restraints: true },
    snapshots: { clothing: null, restraints: [], pose: null }
  }), "apply after destroy is rejected");
  assert.doesNotThrow(() => env.controller.destroy(), "destroy is idempotent");
  pink.remove();
  assert.equal(env.hooks.count(), 0);

  // A DrawArousalMeter hook installation failure rolls back DrawCharacter and
  // leaves no partial presentation state.
  const meterFailure = createEnv({ failHookName: "DrawArousalMeter" });
  assert.throws(() => meterFailure.enableRestraints(), /simulated DrawArousalMeter hook failure/);
  assert.equal(meterFailure.hooks.count(), 0, "DrawCharacter hook rolled back after meter hook failure");
  assert.equal(meterFailure.hooks.count("DrawCharacter"), 0);
  assert.equal(meterFailure.hooks.count("DrawArousalMeter"), 0);
  meterFailure.controller.destroy();
  assert.equal(meterFailure.findShadow(), null);
  assert.equal(meterFailure.hooks.count(), 0);

  // A CharacterRefresh hook failure also rolls back both meter hooks and the
  // refresh hook cleanly.
  const refreshFailure = createEnv({ failHookName: "CharacterRefresh" });
  assert.throws(() => refreshFailure.enableRestraints(), /simulated CharacterRefresh hook failure/);
  assert.equal(refreshFailure.hooks.count(), 0, "meter hooks rolled back after refresh hook failure");
  refreshFailure.controller.destroy();
  assert.equal(refreshFailure.hooks.count(), 0);
});

test("status bubbles, names and overlays keep BC behaviour and shadow fields restore after every meter draw", () => {
  const env = createEnv();
  const { player, other, restricted, accessDenied } = env;
  const pink = env.installPinkAddon("strict");
  env.enableRestraints();
  const shadow = env.shadow;

  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.selfMeters.length, 1);
  assert.equal(env.records.statuses.find(item => item.character === shadow).status, "Talk");
  assert.equal(env.records.statuses.find(item => item.character === other).status, "Wardrobe");
  assert.equal(env.records.statuses.find(item => item.character === restricted).status, "Crawl");
  assert.equal(env.records.statuses.some(item => item.character === accessDenied), false);
  assert.deepEqual(plain(env.records.names.map(item => item.name)),
    ["Puppet", "Observer", "Private", "Denied"]);
  assert.equal(env.records.overlays.length, 4);

  assert.equal(shadow.ID, 9001);
  assert.equal(Object.prototype.hasOwnProperty.call(shadow, "MemberNumber"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(shadow, "Status"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(shadow, "StatusTimer"), false);
  assert.equal(shadow.ArousalZoom, undefined);
  assert.notEqual(shadow.ArousalSettings, player.ArousalSettings);
  assert.deepEqual(plain(shadow.ArousalSettings), {});
  assert.equal(shadow.IsPlayer(), false);
  assert.equal(shadow.HeightRatio, 1);
  assert.equal(shadow.HeightModifier, 0);
  assert.equal(shadow.HeightRatioProportion, 1);
  assert.equal(player.Status, "Talk", "real Player status untouched");
  assert.equal(player.HeightRatio, 0.5);
  assert.equal(player.HeightModifier, -300);
  assert.equal(player.HeightRatioProportion, 0.5);

  // Orgasm icon precedence in DrawStatus is unaffected by the meter redirect.
  player.ArousalSettings.OrgasmTimer = 5000;
  env.resetRecords();
  env.view();
  const orgasmStatus = env.records.statuses.find(item => item.character === shadow);
  assert.equal(orgasmStatus.icon, "Orgasm");
  assert.equal(orgasmStatus.status, undefined);
  assert.equal(env.records.meters.find(meter => meter.character === player).orgasm, true,
    "orgasm state reaches the stock meter through the real Player");
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.selfMeters.length, 1);
  player.ArousalSettings.OrgasmTimer = 0;

  // Expired status: BC clears only the shadow's lent copy; the real Player is
  // never mutated and the meters still draw.
  player.Status = "Talk";
  player.StatusTimer = 500;
  env.resetRecords();
  env.view();
  assert.equal(env.records.statuses.some(item => item.character === shadow), false);
  assert.equal(player.Status, "Talk");
  assert.equal(player.StatusTimer, 500);
  assert.equal(shadow.Status, undefined);
  assert.equal(shadow.StatusTimer, undefined);
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.selfMeters.length, 1);

  player.StatusTimer = 5000;
  env.resetRecords();
  env.view();
  assert.equal(env.records.statuses.find(item => item.character === shadow).status, "Talk");
  assert.equal(player.StatusTimer, 5000);

  player.OnlineSettings.ShowStatus = false;
  env.resetRecords();
  env.view();
  assert.equal(env.records.statuses.length, 0, "ShowStatus false hides all status bubbles");
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1,
    "status preference does not affect arousal meters");
  assert.equal(env.records.selfMeters.length, 1);
  player.OnlineSettings.ShowStatus = true;
  player.StatusTimer = undefined;
  player.Status = "Talk";

  env.resetRecords();
  env.disable();
  env.view();
  assert.equal(env.records.statuses.find(item => item.character === player).status, "Talk");
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.selfMeters.length, 1);

  pink.remove();
  env.controller.destroy();
});

test("FixedImage, inner DrawCharacter suppression and metering errors keep parity without stray or duplicate meters", () => {
  const env = createEnv();
  const { player, other } = env;
  const pink = env.installPinkAddon("strict");
  env.enableRestraints();
  const shadow = env.shadow;

  // FixedImage early return: the avatar pass returns before any meter both on
  // and off; other characters keep their own meter.
  player.FixedImage = "Screens/Character/Player/Fixed.png";
  env.resetRecords();
  env.view();
  assert.equal(env.records.draws.some(record => record.character === shadow), true);
  assert.equal(env.records.draws.find(record => record.character === shadow).options.drawArousalMeter, true);
  assert.equal(env.records.meters.some(meter => meter.character === player), false,
    "no own stock meter when the avatar pass returns on FixedImage");
  assert.equal(env.records.selfMeters.length, 0,
    "no own pink meter when the avatar pass returns on FixedImage");
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1);

  env.resetRecords();
  env.disable();
  env.view();
  assert.equal(env.records.draws.some(record => record.character === player), true);
  assert.equal(env.records.meters.some(meter => meter.character === player), false,
    "stock BC also skips the meter on FixedImage");
  assert.equal(env.records.selfMeters.length, 0);
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1);

  env.enableRestraints();
  player.FixedImage = undefined;
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.selfMeters.length, 1);

  // An inner DrawCharacter hook (priority 0) that suppresses the shadow draw
  // also suppresses the own meter; no stray post-draw meter is created.
  const suppress = env.hooks.hookFunction("DrawCharacter", 0, (args, next) => {
    if (args[0] === shadow) return "suppressed";
    return next(args);
  });
  env.resetRecords();
  env.view();
  assert.equal(env.records.draws.some(record => record.character === shadow), false);
  assert.equal(env.records.meters.some(meter => meter.character === player), false);
  assert.equal(env.records.selfMeters.length, 0);
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1);
  suppress();
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.selfMeters.length, 1);

  // A throwing Player meter hook is reported once and the next frame draws
  // normally; the shadow avatar draw still completes via the real-Player fallback.
  let throwOnce = true;
  const throwing = env.hooks.hookFunction("DrawArousalMeter", 1, (args, next) => {
    if (throwOnce && args[0] === player) {
      throwOnce = false;
      throw new Error("simulated self meter failure");
    }
    return next(args);
  });
  env.resetRecords();
  assert.doesNotThrow(() => env.view(), "meter hook failure never breaks the room view");
  assert.equal(env.logs.errors.some(line => line.includes("simulated self meter failure")), true,
    "meter failure is reported through the one-time error report");
  assert.equal(env.records.draws.some(record => record.character === shadow), true);
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.selfMeters.length, 1);
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1);
  env.resetRecords();
  env.view();
  assert.equal(env.records.draws.some(record => record.character === shadow), true);
  assert.equal(env.records.draws.some(record => record.character === player), false);
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.selfMeters.length, 1);
  throwing();
  pink.remove();
  env.controller.destroy();

  // A shadow-specific draw failure falls back to the real Player once, restores
  // every lent field and still renders the Player-only pink meter.
  const failing = createEnv();
  const failingPink = failing.installPinkAddon("strict");
  failing.enableRestraints();
  const failingShadow = failing.shadow;
  failing.view();
  failing.setThrowShadowOnce(true);
  failing.resetRecords();
  assert.equal(failing.view(), "modern-view");
  assert.equal(failing.records.draws.some(record => record.character === failing.player), true,
    "real Player fallback draw happened");
  assert.equal(failing.records.draws.some(record => record.character === failingShadow), false);
  assert.equal(failing.records.meters.filter(meter => meter.character === failing.player).length, 1);
  assert.equal(failing.records.selfMeters.length, 1);
  assert.equal(failing.logs.errors.some(line => line.includes("simulated shadow draw failure")), true,
    "shadow draw failure is reported once");
  assert.equal(failingShadow.ID, 9001, "ID restored after draw failure");
  assert.equal(failingShadow.Status, undefined, "Status restored after draw failure");
  assert.equal(Object.prototype.hasOwnProperty.call(failingShadow, "MemberNumber"), false);
  assert.notEqual(failingShadow.ArousalSettings, failing.player.ArousalSettings,
    "ArousalSettings restored after draw failure");
  assert.equal(failingShadow.IsPlayer(), false, "IsPlayer restored after draw failure");
  failing.resetRecords();
  failing.view();
  assert.equal(failing.records.draws.some(record => record.character === failingShadow), true);
  assert.equal(failing.records.draws.some(record => record.character === failing.player), false);
  assert.equal(failing.records.meters.filter(meter => meter.character === failing.player).length, 1);
  assert.equal(failing.records.selfMeters.length, 1);
  failingPink.remove();
  failing.controller.destroy();
});

test("legacy positional DrawCharacter and legacy room view keep the Player pink meter through the same redirect", () => {
  const env = createEnv({ legacy: true });
  const { player, other } = env;
  const pink = env.installPinkAddon("strict");

  env.resetRecords();
  assert.equal(env.view(), "legacy-view");
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1);
  assert.equal(env.records.selfMeters.length, 1);
  assert.equal(env.records.selfMeters[0].strictPlayer, true);
  assert.equal(env.records.names.length, 4);
  assert.equal(env.records.statuses.length, 3);
  const offStock = env.records.meters.find(meter => meter.character === player);
  const offPink = env.records.selfMeters[0];

  env.enableRestraints();
  const shadow = env.shadow;
  assert.equal(env.hooks.count("DrawCharacter"), 1);
  assert.equal(env.hooks.count("DrawArousalMeter"), 2);
  assert.equal(env.hooks.count("CharacterRefresh"), 1);
  assert.equal(env.hooks.count("ChatRoomCharacterViewDraw"), 0);
  assert.equal(env.hooks.count("ChatRoomMapViewDrawGrid"), 0);

  env.resetRecords();
  env.view();
  assert.equal(env.records.draws.some(record => record.character === shadow), true);
  assert.equal(env.records.draws.find(record => record.character === shadow).legacy, true);
  assert.equal(env.records.draws.some(record => record.character === player), false);
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1,
    "legacy shadow meter redirects to the real Player");
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1);
  assert.equal(env.records.meters.some(meter => meter.character === shadow), false);
  assert.equal(env.records.selfMeters.length, 1);
  assert.equal(env.records.selfMeters[0].strictPlayer, true);
  assert.equal(env.records.addonSeen.some(entry => entry.isShadow), false);
  const onStock = env.records.meters.find(meter => meter.character === player);
  const onPink = env.records.selfMeters[0];
  for (const key of ["x", "y", "zoom", "canvas", "progress", "character", "isPlayer"]) {
    assert.equal(onStock[key], offStock[key], "legacy stock meter " + key + " matches Perception off");
  }
  for (const key of ["x", "y", "zoom", "canvas", "progress", "character", "strictPlayer", "isPlayer"]) {
    assert.equal(onPink[key], offPink[key], "legacy pink meter " + key + " matches Perception off");
  }
  assert.equal(env.records.names.length, 4);
  assert.equal(env.records.statuses.length, 3);

  // Legacy chat-room hide levels apply the same BC/BCX visibility rules.
  env.window.ChatRoomHideIconState = 1;
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1);
  assert.equal(env.records.selfMeters.length, 1);
  assert.equal(env.records.names.length, 4);
  assert.equal(env.records.statuses.length, 3);

  env.window.ChatRoomHideIconState = 2;
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.length, 0, "legacy Force-hide level 2 hides meters");
  assert.equal(env.records.selfMeters.length, 0);
  assert.equal(env.records.names.length, 4, "legacy names stay visible at level 2");
  assert.equal(env.records.statuses.length, 0);

  env.window.ChatRoomHideIconState = 3;
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.length, 0);
  assert.equal(env.records.selfMeters.length, 0);
  assert.equal(env.records.names.length, 0, "legacy names stay hidden at level 3");
  env.window.ChatRoomHideIconState = 0;

  // Legacy map view is untouched by Perception (no hook, no meter forcing).
  env.resetRecords();
  env.window.ChatRoomHideIconState = 2;
  assert.equal(env.mapView(), "legacy-map-grid");
  assert.equal(env.records.meters.length, 0);
  env.window.ChatRoomHideIconState = 0;

  env.resetRecords();
  env.disable();
  assert.equal(env.hooks.count("DrawArousalMeter"), 1, "only the addon hook remains after disable");
  env.view();
  assert.equal(env.records.draws.some(record => record.character === player), true);
  assert.equal(env.records.draws.some(record => record.character === shadow), false);
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.selfMeters.length, 1);
  assert.equal(env.records.selfMeters[0].strictPlayer, true);

  pink.remove();
  env.controller.destroy();
});

test("the highest-priority meter hook redirects only the local shadow and leaves direct calls and other characters untouched", () => {
  const env = createEnv();
  const { player, other } = env;
  const pink = env.installPinkAddon("strict");
  env.enableRestraints();
  const shadow = env.shadow;

  assert.deepEqual(env.hooks.list("DrawCharacter").map(entry => entry.priority), [10],
    "DrawCharacter hook stays at priority 10");
  assert.deepEqual(env.hooks.list("DrawArousalMeter").map(entry => entry.priority),
    [Number.MAX_SAFE_INTEGER, 0], "meter redirect runs at highest priority");
  assert.equal(env.hooks.count("ChatRoomCharacterViewDraw"), 0);
  assert.equal(env.hooks.count("ChatRoomMapViewDrawGrid"), 0);

  // Direct DrawCharacter for another character is not substituted.
  env.resetRecords();
  env.window.DrawCharacter(other, 5, 5, 1, {
    drawArousalMeter: true,
    drawName: false,
    drawStatusBubble: false,
    drawOverlay: false
  });
  assert.equal(env.records.draws.some(record => record.character === other), true);
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1);
  assert.equal(env.records.meters.some(meter => meter.character === shadow), false);
  assert.equal(env.records.selfMeters.length, 0, "other characters never receive the self-only pink meter");

  env.resetRecords();
  env.window.DrawArousalMeter(other, 10, 20, 1);
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1);
  assert.equal(env.records.selfMeters.length, 0);
  assert.equal(env.records.addonSeen.some(entry => entry.isShadow), false);

  // Direct DrawArousalMeter for the real Player is left unchanged.
  env.resetRecords();
  env.window.DrawArousalMeter(player, 10, 20, 1);
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.selfMeters.length, 1);
  assert.equal(env.records.selfMeters[0].strictPlayer, true);

  // Only the local shadow is redirected, at the same coordinates and canvas.
  env.resetRecords();
  env.window.DrawArousalMeter(shadow, 10, 20, 1);
  assert.equal(env.records.meters.filter(meter => meter.character === player).length, 1);
  assert.equal(env.records.meters.find(meter => meter.character === player).x, 10);
  assert.equal(env.records.meters.find(meter => meter.character === player).y, 20);
  assert.equal(env.records.meters.some(meter => meter.character === shadow), false);
  assert.equal(env.records.selfMeters.length, 1);
  assert.equal(env.records.selfMeters[0].strictPlayer, true);
  assert.equal(env.records.addonSeen.every(entry => !entry.isShadow), true);

  // After disabling, the shadow is no longer redirected and only the addon
  // hook remains installed.
  env.disable();
  assert.deepEqual(env.hooks.list("DrawArousalMeter").map(entry => entry.priority), [0]);
  assert.equal(env.hooks.count("DrawCharacter"), 0);

  pink.remove();
  env.controller.destroy();
});

test("vendored Mod SDK runs the meter redirect before BCX and addon hooks and removes every hook on disable", () => {
  const env = createEnv({ realSdk: true });
  assert.equal(env.realSdk, true);
  const { player, other, restricted, accessDenied } = env;
  const pink = env.installPinkAddon("strict");
  const bcx = env.installBcx();
  const sdk = env.window.bcModSdk;
  const puppetMod = "PuppetClientPerceptionTest";
  const addonMod = "PerceptionMeterAddonTest";
  function hookedBy(name) {
    const info = sdk.getPatchingInfo().get(name);
    return info ? Array.from(info.hookedByMods) : [];
  }
  const observedOrder = [];
  sdk.errorReporterHooks.hookEnter = (name, mod) => {
    if (name === "DrawArousalMeter") observedOrder.push(mod);
  };

  assert.equal(hookedBy("DrawArousalMeter").includes(puppetMod), false,
    "inactive Perception installs no SDK hooks");
  assert.equal(hookedBy("DrawCharacter").includes(puppetMod), false);

  // OFF baseline through the real SDK: the addon's strict Player-only pink
  // meter renders once beneath the stock red meter.
  env.resetRecords();
  observedOrder.length = 0;
  assert.equal(env.view(), "modern-view");
  assert.equal(env.records.selfMeters.length, 1, "pink self meter draws with Perception off");
  const offPink = plain(env.records.selfMeters[0]);
  assert.equal(offPink.strictPlayer, true);
  assert.equal(offPink.progress, 55);
  assert.equal(observedOrder.includes(puppetMod), false);
  assert.equal(observedOrder.every(mod => mod === addonMod), true);

  env.enableRestraints();
  const shadow = env.shadow;
  assert.ok(shadow, "Perception shadow exists");
  assert.deepEqual(hookedBy("DrawCharacter"), [puppetMod],
    "vendored SDK registers the DrawCharacter hook on the Puppet mod");
  assert.equal(hookedBy("CharacterRefresh").includes(puppetMod), true);
  assert.equal(hookedBy("DrawArousalMeter").includes(puppetMod), true,
    "vendored SDK registers the highest-priority meter hook while Perception is active");
  assert.equal(hookedBy("DrawArousalMeter").includes(addonMod), true);

  // The real SDK sorts hooks by descending priority and executes the highest
  // priority hook first. Puppet's redirect must run before the BCX (priority 5)
  // and pink-addon (priority 0) meter hooks on every meter call.
  env.resetRecords();
  observedOrder.length = 0;
  assert.equal(env.view(), "modern-view");
  assert.ok(observedOrder.length >= 3, "meter hooks execute through the vendored SDK");
  assert.equal(observedOrder[0], puppetMod, "the redirect hook executes first");
  assert.deepEqual(observedOrder.slice(1, 3), [addonMod, addonMod],
    "BCX and pink addon hooks execute after the redirect in descending priority order");
  for (let index = 0; index < observedOrder.length; index += 3) {
    assert.equal(observedOrder[index], puppetMod);
    assert.deepEqual(observedOrder.slice(index + 1, index + 3), [addonMod, addonMod]);
  }

  assert.equal(env.records.selfMeters.length, 1, "pink self meter draws exactly once with Perception on");
  const onPink = plain(env.records.selfMeters[0]);
  assert.equal(env.records.selfMeters[0].character, player,
    "the pink meter uses the genuine Player object, not the shadow");
  assert.equal(env.records.selfMeters[0].strictPlayer, true);
  assert.equal(env.records.selfMeters[0].progress, player.ArousalSettings.Progress,
    "the pink meter uses live Player arousal data");
  assert.notEqual(env.records.selfMeters[0].progress, 0, "no fabricated zero progress is drawn");
  for (const key of ["x", "y", "zoom", "progress", "strictPlayer", "isPlayer", "id", "memberNumber"]) {
    assert.deepEqual(onPink[key], offPink[key], "pink meter " + key + " matches Perception off");
  }

  assert.equal(env.records.meters.some(meter => meter.character === shadow), false,
    "the shadow never draws its own stock or addon meter");
  const playerMeters = env.records.meters.filter(meter => meter.character === player);
  assert.equal(playerMeters.length, 1, "the stock red meter also uses the real Player");
  assert.equal(playerMeters[0].progress, 55);
  assert.equal(env.records.meters.some(meter => meter.character === restricted || meter.character === accessDenied), false,
    "BC visibility and permissions remain authoritative for other characters");
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1,
    "other characters keep their normal meter");
  assert.equal(env.records.selfMeters.some(meter => meter.character !== player), false,
    "other characters never receive the self-only pink meter");
  assert.equal(env.records.addonSeen.length > 0, true);
  assert.equal(env.records.addonSeen.some(entry => entry.isShadow), false,
    "no addon hook ever observes the shadow character");
  assert.equal(env.records.addonSeen.some(entry => entry.character === player && entry.isPlayerObject), true);
  assert.equal(env.records.draws.filter(record => record.character === shadow).length, 1);
  assert.equal(env.records.draws.some(record => record.character === player), false,
    "only the shadow avatar draw replaces the Player draw");

  // Direct calls for another character pass through the real SDK untouched.
  env.resetRecords();
  observedOrder.length = 0;
  env.window.DrawArousalMeter(other, 10, 20, 1);
  assert.deepEqual(observedOrder, [puppetMod, addonMod, addonMod]);
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1);
  assert.equal(env.records.meters.some(meter => meter.character === shadow), false);
  assert.equal(env.records.selfMeters.length, 0,
    "a direct other-character meter call never becomes the Player pink meter");
  assert.equal(env.records.addonSeen.every(entry => entry.character === other), true);

  // BCX Secret orgasm sees the redirected Player ID 0 and hides both meters.
  bcx.setSecretOrgasm(true);
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.some(meter => meter.character === player), false,
    "BCX Secret orgasm still hides the stock Player meter");
  assert.equal(env.records.selfMeters.length, 0,
    "BCX Secret orgasm still hides the pink Player meter");
  assert.equal(env.records.meters.filter(meter => meter.character === other).length, 1,
    "BCX Secret orgasm does not affect other characters");
  bcx.setSecretOrgasm(false);

  // BCX Force-hide hides meters exactly as it does without Perception.
  bcx.setForceHide(2);
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.length, 0, "BCX Force-hide suppresses every meter");
  assert.equal(env.records.selfMeters.length, 0);
  bcx.setForceHide(null);

  env.disable();
  assert.deepEqual(hookedBy("DrawCharacter"), [], "DrawCharacter hook is removed from the real SDK");
  assert.deepEqual(hookedBy("CharacterRefresh"), [], "CharacterRefresh hook is removed from the real SDK");
  assert.deepEqual(hookedBy("DrawArousalMeter"), [addonMod],
    "only the addon's meter hooks remain after Perception is disabled");
  env.resetRecords();
  observedOrder.length = 0;
  env.view();
  assert.equal(observedOrder.includes(puppetMod), false);
  assert.equal(env.records.selfMeters.length, 1, "the pink meter remains with Perception disabled");
  assert.equal(env.records.selfMeters[0].character, player);
  assert.equal(env.records.selfMeters[0].strictPlayer, true);
  assert.equal(env.records.draws.some(record => record.character === player), true);
  assert.equal(env.records.draws.some(record => record.character === shadow), false);

  pink.remove();
  bcx.remove();
  env.controller.destroy();
  sdk.errorReporterHooks.hookEnter = null;
});
