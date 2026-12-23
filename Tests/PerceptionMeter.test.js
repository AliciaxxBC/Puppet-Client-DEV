"use strict";

// Focused coverage for Perception arousal-meter visibility preservation.
// Simulates the current Bondage Club DrawCharacter options API, DrawArousalMeter
// privacy rules, DrawStatus orgasm/status behaviour, legacy positional drawing
// and the BCX hooks that interact with them (Force-hide UI elements,
// alt_secret_orgasms and setting_arousal_meter). Node VM only; live Bondage
// Club / BCX verification remains NOT TESTED.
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
  const count = name => (map.get(name) || []).length;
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
  const hooks = makeHookHarness();
  const logs = makeLog();
  const legacy = options.legacy === true;
  const activity = { allowed: true };
  const state = {
    forceHide: null,
    secretEnforced: false,
    throwShadowOnce: false,
    failViewHook: options.failViewHook === true,
    failViewHookAttempts: 0
  };
  const records = {
    draws: [],
    meters: [],
    statuses: [],
    names: [],
    overlays: [],
    refreshes: [],
    viewOptions: []
  };

  const window = {
    console: logs,
    Character: [],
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
      respectHeightRatio = true,
      destCanvas = window.MainCanvas,
      drawAvatar = true,
      drawName = true,
      drawArousalMeter = false,
      drawStatusBubble = false,
      drawZones = false,
      drawOverlay = true
    } = opts;
    if (drawAvatar) {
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
    const listed = [window.Player, other, restricted, accessDenied];
    listed.forEach((C, index) => {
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
      records.viewOptions.push(viewOptions);
      window.ChatRoomCharacterViewDrawOptions = viewOptions;
      window.DrawCharacter(C, X, Y, Zoom, viewOptions);
    });
    return "modern-view";
  }

  // Model current ChatRoomMapView.js: avatar pass then meter/status pass.
  function originalModernMapViewGrid() {
    const listed = [window.Player, other, restricted, accessDenied];
    listed.forEach((C, index) => {
      window.DrawCharacter(C, 100 + index * 120, 100, 1, {
        drawName: false,
        drawStatusBubble: false,
        drawArousalMeter: false,
        drawOverlay: false
      });
    });
    const showArousalMeter = window.ChatRoomHideIconState <= 1;
    listed.forEach((C, index) => {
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
    const listed = [window.Player, other, restricted, accessDenied];
    listed.forEach((C, index) => {
      window.DrawCharacter(C, 100 + index * 120, 100, 1);
    });
    listed.forEach((C, index) => {
      if (C.MemberNumber != null) window.DrawStatus(C, 100 + index * 120, 100, 1);
    });
    return "legacy-view";
  }

  const originalRefresh = (character, push, refreshDialog) => {
    records.refreshes.push({ character, push, refreshDialog });
    if (character && typeof character === "object") character.MustDraw = false;
  };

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

  // Wrap hookFunction so the optional ChatRoomCharacterViewDraw hook can be
  // made unavailable without affecting the other hooks.
  const modApi = {
    hookFunction(name, priority, callback) {
      if (name === "ChatRoomCharacterViewDraw" && state.failViewHook) {
        state.failViewHookAttempts += 1;
        throw new Error("ChatRoomCharacterViewDraw is not hookable in this environment");
      }
      return hooks.hookFunction(name, priority, callback);
    }
  };

  const context = vm.createContext({ window, console: logs });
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
  function disable() {
    controller.apply({
      state: { clothing: false, restraints: false },
      snapshots: { clothing: null, restraints: null, pose: null }
    });
  }
  function view() {
    return window.ChatRoomCharacterViewDraw();
  }
  function resetRecords() {
    for (const key of Object.keys(records)) records[key].length = 0;
  }

  // Simulated BCX v1.1.26 hooks. Force-hide wraps ChatRoomCharacterViewDraw at
  // priority 1 and temporarily sets ChatRoomHideIconState; alt_secret_orgasms
  // wraps DrawArousalMeter at priority 5 and hides only C.ID === 0.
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

  return {
    window, context, hooks, logs, records,
    player, other, restricted, accessDenied,
    get shadow() { return window.__shadow || null; },
    controller,
    enableRestraints, enableClothing, disable, view, resetRecords,
    installBcx,
    setActivityAllowed(value) { activity.allowed = value === true; },
    setThrowShadowOnce(value) { state.throwShadowOnce = value === true; },
    get failViewHookAttempts() { return state.failViewHookAttempts; },
    findShadow() { return window.Character.find(character => character.CharacterID === SHADOW_ID) || null; }
  };
}

test("own and other legitimate arousal meters stay visible with lent live fields and exact restore", () => {
  const env = createEnv();
  const { player, other, restricted, accessDenied } = env;
  env.enableRestraints();

  assert.equal(env.hooks.count("CharacterRefresh"), 1);
  assert.equal(env.hooks.count("DrawCharacter"), 1);
  assert.equal(env.hooks.count("ChatRoomCharacterViewDraw"), 1);

  assert.equal(env.view(), "modern-view");
  const shadow = env.shadow;
  assert.ok(shadow, "shadow exists");
  const shadowDraw = env.records.draws.find(record => record.character === shadow);
  assert.ok(shadowDraw, "Player is drawn through the shadow");
  assert.equal(env.records.draws.some(record => record.character === player), false,
    "real Player is not drawn while the shadow is active");
  assert.equal(shadowDraw.id, 0, "Player.ID is lent so BCX alt_secret_orgasms sees the own character");
  assert.equal(shadowDraw.memberNumber, PLAYER_MEMBER);
  assert.equal(shadowDraw.arousalSettingsIsPlayer, true, "live Player.ArousalSettings reference is lent");
  assert.equal(shadowDraw.progress, 55);
  assert.equal(shadowDraw.status, "Talk", "live Status is lent for the status bubble");
  assert.equal(shadowDraw.arousalZoom, true);
  assert.equal(shadowDraw.allowItem, true);
  assert.equal(shadowDraw.heightRatio, 1, "Player.HeightRatio is never lent");
  assert.equal(shadowDraw.heightModifier, 0, "Player.HeightModifier is never lent");
  assert.equal(shadowDraw.heightRatioProportion, 1, "Player.HeightRatioProportion is never lent");
  assert.equal(shadowDraw.isPlayer, true, "shadow still reports IsPlayer while drawing");

  // Exact restore after the draw.
  assert.equal(shadow.ID, 9001);
  assert.equal(Object.prototype.hasOwnProperty.call(shadow, "MemberNumber"), false);
  assert.equal(shadow.ArousalZoom, undefined);
  assert.equal(shadow.Status, undefined);
  assert.equal(shadow.StatusTimer, undefined);
  assert.notEqual(shadow.ArousalSettings, player.ArousalSettings);
  assert.deepEqual(plain(shadow.ArousalSettings), {});
  assert.equal(shadow.IsPlayer(), false);
  assert.equal(shadow.HeightRatio, 1);
  assert.equal(shadow.HeightModifier, 0);
  assert.equal(player.HeightRatio, 0.5, "real Player height state untouched");
  assert.equal(player.HeightModifier, -300);
  assert.equal(player.Status, "Talk", "real Player status untouched");
  assert.equal(player.ID, 0);

  // Legacy status field was not present on the shadow before; lending it must
  // not leave an own StatusTimer property behind either.
  shadow.ArousalSettings.StatusProbe = "keep";
  env.resetRecords();
  env.view();
  assert.equal(shadow.ArousalSettings.StatusProbe, "keep", "shadow's own ArousalSettings object is restored");
  delete shadow.ArousalSettings.StatusProbe;

  // Legitimate meters: own shadow + public other; privacy-restricted
  // characters (Visible Self, Visible Access without AllowItem) stay hidden.
  let meterChars = env.records.meters.map(meter => meter.character);
  assert.equal(meterChars.length, 2);
  assert.equal(meterChars.includes(shadow), true);
  assert.equal(meterChars.includes(other), true);
  assert.equal(meterChars.includes(restricted), false, "Visible: Self meter stays hidden");
  assert.equal(meterChars.includes(accessDenied), false, "Visible: Access without AllowItem stays hidden");
  const ownMeter = env.records.meters.find(meter => meter.character === shadow);
  assert.equal(ownMeter.isPlayer, true);
  assert.equal(ownMeter.progress, 55);
  assert.equal(ownMeter.arousalZoom, true);
  assert.equal(ownMeter.canvas, env.window.MainCanvas);

  // Status bubbles follow Player statuses (latest DrawStatus runs inside the
  // substituted DrawCharacter call and uses the shadow's lent identity).
  const shadowStatus = env.records.statuses.find(item => item.character === shadow);
  assert.ok(shadowStatus);
  assert.equal(shadowStatus.status, "Talk");
  assert.equal(env.records.statuses.find(item => item.character === other).status, "Wardrobe");
  assert.equal(env.records.names.some(item => item.character === shadow && item.name === "Puppet"), true);

  // Other-player visibility preference and ActivityAllowed are respected by
  // BC's own DrawArousalMeter rules, not overridden by Perception.
  player.ArousalSettings.ShowOtherMeter = false;
  env.resetRecords();
  env.view();
  meterChars = env.records.meters.map(meter => meter.character);
  assert.deepEqual(plain(meterChars.map(C => C.CharacterID)), ["PuppetClientPerceptionShadow"],
    "own meter stays while ShowOtherMeter is off");
  player.ArousalSettings.ShowOtherMeter = true;

  env.setActivityAllowed(false);
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.length, 0, "ActivityAllowed false hides every meter");
  env.setActivityAllowed(true);

  player.ArousalSettings.Active = "NoMeter";
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.some(meter => meter.character === shadow), false,
    "own meter respects the Player ArousalSettings.Active setting");
  assert.equal(env.records.meters.some(meter => meter.character === other), true,
    "other characters use their own Active setting");
  player.ArousalSettings.Active = "Hybrid";

  // Disable removes every hook; normal BC drawing and real Player meters return.
  env.resetRecords();
  env.disable();
  assert.equal(env.hooks.count(), 0, "all presentation hooks including the view hook are removed");
  env.view();
  assert.equal(env.records.draws.some(record => record.character === env.player), true,
    "real Player is drawn after disabling");
  assert.equal(env.records.draws.some(record => record.character === shadow), false);
  assert.equal(env.records.meters.some(meter => meter.character === env.player), true,
    "normal BC meter visibility is restored immediately");
  assert.equal(env.records.meters.some(meter => meter.character === shadow), false);
  env.controller.destroy();
});

test("BCX secret orgasms and arousal-meter settings are respected without hiding other characters", () => {
  const env = createEnv();
  const { player, other } = env;
  const bcx = env.installBcx();
  env.enableRestraints();

  // BCX setting_arousal_meter enforces Active/Visible on the live Player object;
  // the shadow borrows the same live object, so the rule stays effective.
  bcx.setForceHide(null);
  bcx.setSecretOrgasm(true);
  env.resetRecords();
  env.view();
  const shadow = env.shadow;
  assert.equal(env.records.meters.some(meter => meter.character === shadow), false,
    "BCX alt_secret_orgasms hides the puppet's own meter when enforced");
  assert.equal(env.records.meters.some(meter => meter.character === other), true,
    "other characters' legitimate meters remain visible");
  assert.equal(env.records.draws.find(record => record.character === shadow).id, 0,
    "shadow still carries Player.ID so BCX's rule can recognise it");

  bcx.setSecretOrgasm(false);
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.some(meter => meter.character === shadow), true,
    "own meter returns when BCX secret orgasm is not enforced");

  // Live mutation through the lent reference is observed by the draw.
  player.ArousalSettings.Progress = 88;
  env.resetRecords();
  env.view();
  const ownMeter = env.records.meters.find(meter => meter.character === shadow);
  assert.equal(ownMeter.progress, 88, "shadow uses live Player.ArousalSettings values");
  assert.equal(env.records.draws.find(record => record.character === shadow).progress, 88);
  assert.equal(player.ArousalSettings.Progress, 88, "the shared reference is not cloned or overwritten");

  // BCX setting_arousal_meter Inactive/NoMeter on the Player.
  player.ArousalSettings.Active = "NoMeter";
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.some(meter => meter.character === shadow), false);
  assert.equal(env.records.meters.some(meter => meter.character === other), true);
  player.ArousalSettings.Active = "Hybrid";

  player.ArousalSettings.Visible = "Self";
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.some(meter => meter.character === shadow), true,
    "own meter remains visible when the Player's own Visible setting is Self");
  assert.equal(env.records.meters.some(meter => meter.character === other), true,
    "another character's meter depends on that character's own Visible setting");
  player.ArousalSettings.Visible = "All";
  player.ArousalSettings.Progress = 55;

  bcx.remove();
  env.controller.destroy();
});

test("other characters' meters stay visible under BCX Force-hide while names, overlays and status hiding are preserved", () => {
  const env = createEnv();
  const bcx = env.installBcx();
  env.enableRestraints();
  const shadow = env.shadow;

  // hidingStrength "arousal" = ChatRoomHideIconState 2.
  bcx.setForceHide(2);
  env.resetRecords();
  env.view();
  assert.equal(env.window.ChatRoomHideIconState, 0, "BCX restores the hide state after the view");
  let meterChars = env.records.meters.map(meter => meter.character);
  assert.equal(meterChars.includes(shadow), true, "own meter preserved through Force-hide");
  assert.equal(meterChars.includes(env.other), true, "other public character's meter preserved through Force-hide");
  assert.equal(meterChars.includes(env.restricted), false, "genuine privacy restriction remains enforced");
  assert.equal(meterChars.includes(env.accessDenied), false, "AllowItem permission remains enforced");
  assert.equal(env.records.statuses.length, 0, "DrawStatus gate still hides status bubbles at state 2");
  assert.equal(env.records.overlays.length, 0, "drawOverlay remains hidden at state 2");
  assert.deepEqual(plain(env.records.names.map(item => item.name)),
    ["Puppet", "Observer", "Private", "Denied"], "names remain visible at state 2 as BC/BCX intend");
  for (const viewOptions of env.records.viewOptions) {
    assert.equal(viewOptions.drawArousalMeter, false, "caller's options object is never mutated");
  }
  const shadowDraw = env.records.draws.find(record => record.character === shadow);
  assert.equal(shadowDraw.options.drawArousalMeter, true, "only the cloned draw options force the meter");
  assert.equal(shadowDraw.options.drawOverlay, false, "other options are preserved");
  assert.equal(shadowDraw.options.drawStatusBubble, true, "view option preserved unchanged");
  assert.equal(shadowDraw.options.drawName, true);

  // ShowOtherMeter still governs other characters under Force-hide.
  env.player.ArousalSettings.ShowOtherMeter = false;
  env.resetRecords();
  env.view();
  meterChars = env.records.meters.map(meter => meter.character);
  assert.deepEqual(plain(meterChars.map(C => C.CharacterID)), ["PuppetClientPerceptionShadow"]);
  env.player.ArousalSettings.ShowOtherMeter = true;

  // hidingStrength "names" = ChatRoomHideIconState 3: names stay hidden too.
  bcx.setForceHide(3);
  env.resetRecords();
  env.view();
  assert.equal(env.window.ChatRoomHideIconState, 0);
  assert.equal(env.records.names.length, 0, "names remain hidden at state 3");
  assert.equal(env.records.overlays.length, 0);
  assert.equal(env.records.statuses.length, 0);
  meterChars = env.records.meters.map(meter => meter.character);
  assert.equal(meterChars.includes(shadow), true);
  assert.equal(meterChars.includes(env.other), true);
  assert.equal(env.records.draws.find(record => record.character === shadow).options.drawName, false);

  // hidingStrength "icons" = ChatRoomHideIconState 1: BC already requests meters.
  bcx.setForceHide(1);
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.filter(meter => meter.character === shadow).length, 1);
  assert.equal(env.records.meters.filter(meter => meter.character === env.other).length, 1);
  assert.equal(env.records.statuses.some(item => item.character === shadow), true);
  assert.equal(env.records.names.length, 4);
  assert.equal(env.window.ChatRoomHideIconState, 0);

  // Force-hide override is scoped to ChatRoomCharacterViewDraw; direct
  // DrawCharacter calls with drawArousalMeter false outside the view are not
  // modified even if ChatRoomHideIconState is set.
  bcx.setForceHide(null);
  env.window.ChatRoomHideIconState = 2;
  env.resetRecords();
  env.window.DrawCharacter(env.other, 50, 50, 1, {
    drawName: false,
    drawStatusBubble: false,
    drawArousalMeter: false,
    drawOverlay: false
  });
  assert.equal(env.records.meters.length, 0, "outside the room view no meter is forced");
  assert.equal(env.records.draws[0].options.drawArousalMeter, false);
  env.window.ChatRoomHideIconState = 0;

  // Disabling Perception while BCX Force-hide is enforced restores BCX's own
  // meter/status/name hiding immediately (real Player is drawn, no override).
  bcx.setForceHide(2);
  env.resetRecords();
  env.disable();
  env.view();
  assert.equal(env.window.ChatRoomHideIconState, 0);
  assert.equal(env.records.meters.length, 0, "BCX Force-hide hides meters again once Perception is off");
  assert.equal(env.records.statuses.length, 0);
  assert.equal(env.records.overlays.length, 0);
  assert.equal(env.records.names.length, 4);
  assert.equal(env.records.draws.some(record => record.character === env.player), true);
  assert.equal(env.records.draws.some(record => record.character === shadow), false);

  bcx.remove();
  env.controller.destroy();
});

test("status bubble follows live Player status, orgasm precedence and expiry without mutating real status", () => {
  const env = createEnv();
  const { player, other } = env;
  env.enableRestraints();
  const shadow = env.shadow;

  env.resetRecords();
  env.view();
  let shadowStatus = env.records.statuses.find(item => item.character === shadow);
  assert.equal(shadowStatus.status, "Talk");
  assert.equal(player.Status, "Talk");

  player.Status = "Wardrobe";
  env.resetRecords();
  env.view();
  shadowStatus = env.records.statuses.find(item => item.character === shadow);
  assert.equal(shadowStatus.status, "Wardrobe");
  assert.equal(player.Status, "Wardrobe");

  // Orgasm icon takes precedence in BC's DrawStatus when OrgasmTimer > 0.
  player.ArousalSettings.OrgasmTimer = 5000;
  env.resetRecords();
  env.view();
  const shadowStatuses = env.records.statuses.filter(item => item.character === shadow);
  assert.equal(shadowStatuses.length, 1);
  assert.equal(shadowStatuses[0].icon, "Orgasm");
  assert.equal(shadowStatuses[0].status, undefined);
  player.ArousalSettings.OrgasmTimer = 0;

  // Expired status: BC clears the shadow copy's timer/status and draws nothing;
  // the real Player object is not altered by Perception.
  player.Status = "Talk";
  player.StatusTimer = 500;
  env.resetRecords();
  env.view();
  assert.equal(env.records.statuses.some(item => item.character === shadow), false,
    "expired status is not drawn");
  assert.equal(player.Status, "Talk", "real Player status is not mutated");
  assert.equal(player.StatusTimer, 500, "real Player status timer is not mutated");
  assert.equal(shadow.Status, undefined, "shadow lent status is restored");
  assert.equal(shadow.StatusTimer, undefined, "shadow lent timer is restored");

  player.StatusTimer = 5000;
  env.resetRecords();
  env.view();
  shadowStatus = env.records.statuses.find(item => item.character === shadow);
  assert.equal(shadowStatus.status, "Talk", "valid timer still draws the status");
  assert.equal(shadow.Status, undefined);

  // Player.OnlineSettings.ShowStatus false hides status bubbles (BC rule).
  player.StatusTimer = undefined;
  player.OnlineSettings.ShowStatus = false;
  env.resetRecords();
  env.view();
  assert.equal(env.records.statuses.length, 0);
  assert.equal(env.records.statuses.length, 0, "other characters' status bubbles also respect ShowStatus");
  player.OnlineSettings.ShowStatus = true;

  // Other characters keep their own real status while the shadow uses Player's.
  other.Status = "Crawl";
  env.resetRecords();
  env.view();
  assert.equal(env.records.statuses.find(item => item.character === other).status, "Crawl");
  assert.equal(env.records.statuses.find(item => item.character === shadow).status, "Talk");

  env.controller.destroy();
});

test("legacy positional DrawCharacter and legacy room view preserve meters without double drawing", () => {
  const env = createEnv({ legacy: true });
  const bcx = env.installBcx();
  env.enableRestraints();
  assert.equal(env.hooks.count("DrawCharacter"), 1);
  assert.equal(env.hooks.count("ChatRoomCharacterViewDraw"), 2, "BCX force-hide hook plus one Perception view hook");
  assert.equal(env.hooks.count("DrawArousalMeter"), 1, "only BCX's hook; presentation adds no DrawArousalMeter hook");

  // Normal legacy view: BC draws the meter inside DrawCharacter; Perception
  // must not draw it a second time.
  env.resetRecords();
  assert.equal(env.view(), "legacy-view");
  const shadow = env.shadow;
  assert.equal(env.records.draws.some(record => record.character === shadow), true);
  assert.equal(env.records.meters.filter(meter => meter.character === shadow).length, 1);
  assert.equal(env.records.meters.filter(meter => meter.character === env.other).length, 1);
  assert.equal(env.records.meters.some(meter => meter.character === env.restricted), false);
  assert.equal(env.records.meters.some(meter => meter.character === env.accessDenied), false);
  assert.equal(env.window.ChatRoomHideIconState, 0);

  // Force-hide state 2 in the legacy view: BC skips the meter inside
  // DrawCharacter; Perception calls BC's own DrawArousalMeter once after the
  // original draw for all legitimately visible room characters.
  bcx.setForceHide(2);
  env.resetRecords();
  env.view();
  assert.equal(env.window.ChatRoomHideIconState, 0);
  assert.equal(env.records.meters.filter(meter => meter.character === shadow).length, 1,
    "legacy shadow meter drawn once under Force-hide");
  assert.equal(env.records.meters.filter(meter => meter.character === env.other).length, 1,
    "legacy other character meter drawn once under Force-hide");
  assert.equal(env.records.meters.some(meter => meter.character === env.restricted), false,
    "legacy Force-hide override still respects privacy");
  assert.equal(env.records.meters.some(meter => meter.character === env.accessDenied), false);
  assert.equal(env.records.names.length, 4, "legacy names stay visible at state 2");
  assert.equal(env.records.statuses.length, 0, "legacy DrawStatus gate stays active at state 2");

  bcx.setForceHide(3);
  env.resetRecords();
  env.view();
  assert.equal(env.records.names.length, 0, "legacy names stay hidden at state 3");
  assert.equal(env.records.meters.filter(meter => meter.character === shadow).length, 1);
  assert.equal(env.records.meters.filter(meter => meter.character === env.other).length, 1);

  // Secret orgasm BCX rule still applies to the legacy post-call meter.
  bcx.setForceHide(2);
  bcx.setSecretOrgasm(true);
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.some(meter => meter.character === shadow), false);
  assert.equal(env.records.meters.filter(meter => meter.character === env.other).length, 1);
  bcx.setSecretOrgasm(false);

  // A direct legacy DrawCharacter call outside the view is not modified.
  bcx.setForceHide(null);
  env.window.ChatRoomHideIconState = 2;
  env.resetRecords();
  env.window.DrawCharacter(env.other, 10, 10, 1);
  assert.equal(env.records.meters.length, 0, "direct legacy draw outside the view is not forced");
  env.window.ChatRoomHideIconState = 0;

  // Disabling removes all hooks; BC's legacy Force-hide hides meters again.
  bcx.setForceHide(2);
  env.disable();
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.length, 0);
  assert.equal(env.records.draws.some(record => record.character === env.player), true);
  assert.equal(env.records.draws.some(record => record.character === shadow), false);

  bcx.remove();
  env.controller.destroy();
});

test("disable, re-enable cycles, optional view hook failure and error fallback restore fields and hooks", () => {
  const env = createEnv();
  env.enableRestraints();
  env.view();
  env.enableRestraints();
  assert.equal(env.hooks.count("DrawCharacter"), 1, "repeated apply never duplicates draw hooks");
  assert.equal(env.hooks.count("CharacterRefresh"), 1);
  assert.equal(env.hooks.count("ChatRoomCharacterViewDraw"), 1);
  env.enableClothing();
  assert.equal(env.hooks.count("DrawCharacter"), 1);
  assert.equal(env.hooks.count("ChatRoomCharacterViewDraw"), 1);
  env.disable();
  assert.equal(env.hooks.count(), 0);
  env.enableRestraints();
  assert.equal(env.hooks.count("DrawCharacter"), 1);
  env.view();
  env.controller.destroy();
  assert.equal(env.hooks.count(), 0, "destroy removes every hook");
  assert.equal(env.findShadow(), null, "destroy removes the shadow character");
  assert.throws(() => env.controller.apply({
    state: { clothing: false, restraints: true },
    snapshots: { clothing: null, restraints: [], pose: null }
  }), "apply after destroy is rejected");
  assert.doesNotThrow(() => env.controller.destroy(), "destroy is idempotent");

  // Shadow draw failure falls back to the real Player once, restores every lent
  // field and draws the shadow again on the next frame.
  const failing = createEnv();
  failing.enableRestraints();
  const shadow = failing.shadow;
  failing.player.Status = "Talk";
  failing.setThrowShadowOnce(true);
  failing.resetRecords();
  assert.equal(failing.view(), "modern-view");
  assert.equal(failing.records.draws.some(record => record.character === failing.player), true,
    "real Player fallback draw happened");
  assert.equal(shadow.ID, 9001, "ID restored after draw failure");
  assert.equal(shadow.Status, undefined, "Status restored after draw failure");
  assert.notEqual(shadow.ArousalSettings, failing.player.ArousalSettings,
    "ArousalSettings restored after draw failure");
  assert.equal(shadow.IsPlayer(), false, "IsPlayer restored after draw failure");
  assert.equal(failing.player.Status, "Talk");
  assert.equal(failing.logs.errors.length > 0, true, "draw failure is reported once");

  failing.resetRecords();
  failing.view();
  const recovered = failing.records.draws.find(record => record.character === shadow);
  assert.ok(recovered, "shadow draw succeeds on the next frame");
  assert.equal(recovered.id, 0);
  assert.equal(recovered.status, "Talk");
  assert.equal(failing.records.meters.some(meter => meter.character === shadow), true);
  failing.controller.destroy();

  // Optional view hook failure keeps the presentation working (meters follow
  // normal BC visibility) and leaves no stale hook.
  const limited = createEnv({ failViewHook: true });
  assert.doesNotThrow(() => limited.enableRestraints());
  assert.equal(limited.failViewHookAttempts, 1);
  assert.equal(limited.hooks.count("CharacterRefresh"), 1);
  assert.equal(limited.hooks.count("DrawCharacter"), 1);
  assert.equal(limited.hooks.count("ChatRoomCharacterViewDraw"), 0);
  assert.equal(limited.logs.warnings.some(line => line.includes("ChatRoomCharacterViewDraw")), true);
  limited.resetRecords();
  limited.view();
  assert.equal(limited.records.draws.some(record => record.character === limited.shadow), true);
  assert.equal(limited.records.meters.some(meter => meter.character === limited.shadow), true,
    "normal room meter visibility still works with the shadow");
  // Without the view hook, Force-hide state 2 still hides meters normally.
  limited.window.ChatRoomHideIconState = 2;
  limited.resetRecords();
  limited.view();
  assert.equal(limited.records.meters.length, 0);
  limited.window.ChatRoomHideIconState = 0;
  limited.disable();
  assert.equal(limited.hooks.count(), 0);
  limited.controller.destroy();
});

test("room map view keeps legitimate meters visible under local hide state without forcing avatars", () => {
  const env = createEnv();
  env.enableRestraints();
  assert.equal(env.hooks.count("ChatRoomMapViewDrawGrid"), 1,
    "room map view context hook installs while active");
  env.window.ChatRoomHideIconState = 2;
  env.resetRecords();
  assert.equal(env.window.ChatRoomMapViewDrawGrid(), "map-grid");
  const shadow = env.shadow;
  assert.equal(env.records.meters.filter(meter => meter.character === shadow).length, 1,
    "map view draws the shadow meter once");
  assert.equal(env.records.meters.filter(meter => meter.character === env.other).length, 1,
    "map view keeps other legitimate meters visible");
  assert.equal(env.records.meters.some(meter =>
    meter.character === env.restricted || meter.character === env.accessDenied), false,
  "map view privacy and permission gates remain respected");
  assert.equal(env.records.draws.length, 4,
    "only the map avatar pass reaches avatar drawing; meter/status pass stays non-avatar");
  assert.equal(env.records.statuses.length, 0, "map status bubble gate remains at hide state 2");
  assert.equal(env.records.names.length, 0, "map names remain hidden");
  assert.equal(env.records.overlays.length, 0, "map overlays remain hidden");

  env.window.ChatRoomHideIconState = 3;
  env.resetRecords();
  env.window.ChatRoomMapViewDrawGrid();
  assert.equal(env.records.meters.filter(meter => meter.character === shadow).length, 1);
  assert.equal(env.records.meters.filter(meter => meter.character === env.other).length, 1);
  assert.equal(env.records.names.length, 0, "hide state 3 still hides map names");

  // A direct DrawCharacter call outside both room views stays untouched.
  env.resetRecords();
  env.window.DrawCharacter(env.other, 10, 10, 1, {
    drawAvatar: false,
    drawName: false,
    drawStatusBubble: true,
    drawArousalMeter: false,
    drawOverlay: false
  });
  assert.equal(env.records.meters.length, 0,
    "direct DrawCharacter outside room/map views is not forced");

  env.window.ChatRoomHideIconState = 0;
  env.disable();
  assert.equal(env.hooks.count("ChatRoomMapViewDrawGrid"), 0,
    "disabling Perception removes the map view hook");
  env.window.ChatRoomHideIconState = 2;
  env.resetRecords();
  env.window.ChatRoomMapViewDrawGrid();
  assert.equal(env.records.meters.length, 0,
    "disabling Perception restores normal map-view hide behavior");
  assert.equal(env.records.draws.some(record => record.character === env.player), true);
  env.window.ChatRoomHideIconState = 0;
  env.controller.destroy();
});

test("meters stay preserved under Force-hide while an option is active without snapshots", () => {
  // Covers room-transition/reconnect/pre-load gaps where the option remains
  // enabled but snapshots are absent or released: the shadow stays inactive
  // (real Player drawn), while room and map meter preservation stay active.
  const env = createEnv();
  const { player, other, restricted, accessDenied } = env;
  env.controller.apply({
    state: { clothing: false, restraints: true },
    snapshots: { clothing: null, restraints: null, pose: null }
  });
  assert.equal(env.hooks.count("DrawCharacter"), 1, "meter draw hook active without snapshots");
  assert.equal(env.hooks.count("CharacterRefresh"), 0, "no shadow refresh hook without snapshots");
  assert.equal(env.hooks.count("ChatRoomCharacterViewDraw"), 1, "room view context active without snapshots");
  assert.equal(env.hooks.count("ChatRoomMapViewDrawGrid"), 1, "map view context active without snapshots");
  assert.equal(env.findShadow(), null, "no shadow created before a snapshot exists");
  const bcx = env.installBcx();
  bcx.setForceHide(2);

  env.resetRecords();
  assert.equal(env.view(), "modern-view");
  assert.equal(env.records.draws.some(record => record.character === player), true,
    "real Player is drawn while no snapshot exists");
  assert.equal(env.records.draws.some(record => record.character === env.shadow), false,
    "no shadow draw before a snapshot exists");
  assert.equal(env.records.meters.some(meter => meter.character === player), true,
    "own legitimate meter stays visible under Force-hide");
  assert.equal(env.records.meters.some(meter => meter.character === other), true,
    "other legitimate meter stays visible under Force-hide");
  assert.equal(env.records.meters.some(meter =>
    meter.character === restricted || meter.character === accessDenied), false,
  "privacy and permission gates stay enforced without snapshots");
  assert.equal(env.records.names.length, 4, "names follow normal BC/BCX behavior (shown at level 2)");
  bcx.setForceHide(3);
  env.resetRecords();
  env.view();
  assert.equal(env.records.names.length, 0, "names stay hidden at Force-hide level 3");
  assert.equal(env.records.meters.some(meter => meter.character === player), true,
    "own meter stays visible at Force-hide level 3");
  assert.equal(env.records.meters.some(meter => meter.character === other), true,
    "other meter stays visible at Force-hide level 3");
  bcx.setForceHide(2);

  // BCX Secret orgasm still hides only the own meter while other meters remain.
  bcx.setSecretOrgasm(true);
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.some(meter => meter.character === player), false,
    "BCX secret orgasm still hides the real Player's own meter");
  assert.equal(env.records.meters.some(meter => meter.character === other), true,
    "other legitimate meters remain visible with secret orgasm");
  bcx.setSecretOrgasm(false);

  // Map view meter/status pass preserves meters without forcing map avatars.
  env.window.ChatRoomHideIconState = 2;
  env.resetRecords();
  assert.equal(env.window.ChatRoomMapViewDrawGrid(), "map-grid");
  assert.equal(env.records.meters.some(meter => meter.character === player), true,
    "map view preserves own legitimate meter");
  assert.equal(env.records.meters.some(meter => meter.character === other), true,
    "map view preserves other legitimate meter");
  assert.equal(env.records.draws.length, 4,
    "only the map avatar pass reaches avatar drawing; meter/status pass stays non-avatar");
  assert.equal(env.records.statuses.length, 0, "map status gate stays at hide state 2");
  env.window.ChatRoomHideIconState = 0;

  // Disabling removes every hook and normal Force-hide hides meters again.
  env.controller.apply({
    state: { clothing: false, restraints: false },
    snapshots: { clothing: null, restraints: null, pose: null }
  });
  assert.equal(env.hooks.count(), 0, "disable removes all hooks");
  bcx.setForceHide(2);
  env.resetRecords();
  env.view();
  assert.equal(env.records.meters.length, 0, "normal Force-hide hides meters after disable");
  bcx.remove();
  env.controller.destroy();
});
