"use strict";

// Focused coverage for Perception restraint/tie indicator suppression:
// Bondage Club's DrawStatus "Struggle" bubble is hidden locally for every room
// character while Restraint Perception is active. Covers Orgasm precedence,
// unrelated statuses, BC's own visibility gates, expired-timer cleanup on both
// latest and legacy DrawStatus paths, addon hook chaining, lifecycle/cleanup,
// failed hook installation, malformed input and lightweight source rules.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const indicatorsSource = read("Features/Perception-Indicators.js");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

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
    return (map.get(name) || []).length;
  }
  function list(name) {
    return (map.get(name) || []).slice();
  }
  return { hookFunction, dispatch, count, list, map };
}

function createEnv(options = {}) {
  const hooks = makeHookHarness();
  const clock = { value: options.time === undefined ? 3000 : options.time };
  const drawn = [];
  const player = { OnlineSettings: { ShowStatus: true } };
  const window = {
    console: silentConsole,
    Player: player,
    ChatRoomHideIconState: 0
  };
  if (options.clock !== false) {
    window.CommonTime = () => clock.value;
  }
  window.DrawImageEx = (src, canvas, x, y, drawOptions) => {
    drawn.push({ src: String(src), canvas, x, y, options: drawOptions || null });
  };
  window.DrawImageResize = (src, x, y, width, height) => {
    drawn.push({ src: String(src), x, y, width, height });
  };
  window.window = window;
  const context = vm.createContext({ window, console: silentConsole });
  vm.runInContext(indicatorsSource, context, { filename: "Features/Perception-Indicators.js" });
  const API = window.PuppetClientPerceptionIndicators;
  assert.ok(API, "indicator helper registered");

  // Model latest BC DrawStatus (ChatRoom.js line 1800): ShowStatus and
  // ChatRoomHideIconState gates, Orgasm icon precedence, expired timer cleanup,
  // then the status bubble icon.
  function drawStatusLatest(C, X, Y, Zoom, Canvas) {
    if (!player.OnlineSettings.ShowStatus) return;
    if (window.ChatRoomHideIconState >= 2) return;
    if (!C || typeof C !== "object") return;
    if (C.ArousalSettings && C.ArousalSettings.OrgasmTimer > 0) {
      window.DrawImageEx(
        "Icons/Status/Orgasm" + (Math.floor(clock.value / 1000) % 3) + ".png",
        Canvas, X + 225 * Zoom, Y + 920 * Zoom, { Width: 50 * Zoom, Height: 30 * Zoom }
      );
      return;
    }
    if (C.StatusTimer !== undefined && C.StatusTimer < clock.value) {
      C.StatusTimer = undefined;
      C.Status = undefined;
      return;
    }
    if (C.Status) {
      window.DrawImageEx(
        "Icons/Status/" + C.Status + (Math.floor(clock.value / 1000) % 3) + ".png",
        Canvas, X + 225 * Zoom, Y + 920 * Zoom, { Width: 50 * Zoom, Height: 30 * Zoom }
      );
    }
  }

  // Model the older BC DrawStatus (old clone line 1676) with null guards and
  // the DrawImageResize drawing path.
  function drawStatusLegacy(C, X, Y, Zoom) {
    if (player.OnlineSettings != null && player.OnlineSettings.ShowStatus == false) return;
    if (window.ChatRoomHideIconState >= 2) return;
    if (!C || typeof C !== "object") return;
    if (C.ArousalSettings != null && C.ArousalSettings.OrgasmTimer != null && C.ArousalSettings.OrgasmTimer > 0) {
      window.DrawImageResize(
        "Icons/Status/Orgasm" + (Math.floor(clock.value / 1000) % 3) + ".png",
        X + 225 * Zoom, Y + 920 * Zoom, 50 * Zoom, 30 * Zoom
      );
      return;
    }
    if (C.StatusTimer != null && C.StatusTimer < clock.value) {
      C.StatusTimer = null;
      C.Status = null;
      return;
    }
    if (C.Status == null || C.Status === "") return;
    window.DrawImageResize(
      "Icons/Status/" + C.Status + (Math.floor(clock.value / 1000) % 3) + ".png",
      X + 225 * Zoom, Y + 920 * Zoom, 50 * Zoom, 30 * Zoom
    );
  }

  const original = options.legacy ? drawStatusLegacy : drawStatusLatest;
  window.DrawStatus = (...args) => hooks.dispatch("DrawStatus", args, original);

  const controller = API.create({ modApi: { hookFunction: hooks.hookFunction }, root: window });
  assert.ok(controller && Object.isFrozen(controller));
  assert.deepEqual(Object.keys(controller).sort(), ["apply", "destroy"]);

  function makeCharacter(overrides = {}) {
    return {
      Status: "Struggle",
      StatusTimer: 60000,
      ArousalSettings: { OrgasmTimer: 0, Progress: 40 },
      ...overrides
    };
  }

  function drawStatus(character, zoom = 1, canvas = { name: "canvas" }) {
    const start = drawn.length;
    window.DrawStatus(character, 100, 50, zoom, canvas);
    return drawn.slice(start).map(entry => entry.src);
  }

  return {
    window, context, hooks, API, controller, player, clock, drawn,
    makeCharacter, drawStatus
  };
}

test("Struggle tie indicator is hidden locally for own and other room characters and restored immediately", () => {
  const env = createEnv();
  const settings = { OrgasmTimer: 0, Progress: 40 };
  const own = env.makeCharacter({ ArousalSettings: settings });
  const other = env.makeCharacter({ ArousalSettings: { OrgasmTimer: 0, Progress: 10 } });

  assert.deepEqual(env.drawStatus(own), ["Icons/Status/Struggle0.png"]);
  assert.deepEqual(env.drawStatus(other), ["Icons/Status/Struggle0.png"]);
  assert.equal(env.hooks.count("DrawStatus"), 0, "no hook exists before enabling");

  env.controller.apply(true);
  assert.equal(env.hooks.count("DrawStatus"), 1, "one DrawStatus hook installed");

  assert.deepEqual(env.drawStatus(own), [], "the puppet's own tie indicator is hidden locally");
  assert.deepEqual(env.drawStatus(other), [], "other room characters' tie indicators are hidden locally");
  assert.equal(own.Status, "Struggle", "real character status is untouched");
  assert.equal(own.StatusTimer, 60000, "real status timer is untouched");
  assert.equal(own.ArousalSettings, settings, "arousal settings object is untouched");
  assert.equal(own.ArousalSettings.Progress, 40);
  assert.equal(other.Status, "Struggle");
  assert.equal(other.ArousalSettings.Progress, 10);

  env.controller.apply(true);
  assert.equal(env.hooks.count("DrawStatus"), 1, "repeated enable never duplicates the hook");
  assert.deepEqual(env.drawStatus(own), []);

  env.controller.apply(false);
  assert.equal(env.hooks.count("DrawStatus"), 0, "hook removed immediately on disable");
  assert.deepEqual(env.drawStatus(own), ["Icons/Status/Struggle0.png"], "real indicator returns for the puppet");
  assert.deepEqual(env.drawStatus(other), ["Icons/Status/Struggle0.png"], "real indicator returns for others");
  env.controller.destroy();
});

test("unrelated statuses, Orgasm precedence and BC visibility gates are preserved", () => {
  const env = createEnv();
  env.controller.apply(true);

  for (const status of ["Talk", "Wardrobe", "Crawl", "Preference", "Shop", "AFK", "Whisper"]) {
    assert.deepEqual(
      env.drawStatus(env.makeCharacter({ Status: status })),
      ["Icons/Status/" + status + "0.png"],
      status + " status remains visible"
    );
  }

  const strugglingOrgasm = env.makeCharacter({ ArousalSettings: { OrgasmTimer: 500, Progress: 100 } });
  assert.deepEqual(env.drawStatus(strugglingOrgasm), ["Icons/Status/Orgasm0.png"],
    "Orgasm icon takes precedence even while Status is Struggle");
  assert.equal(strugglingOrgasm.Status, "Struggle");
  const talkingOrgasm = env.makeCharacter({ Status: "Talk", ArousalSettings: { OrgasmTimer: 500, Progress: 100 } });
  assert.deepEqual(env.drawStatus(talkingOrgasm), ["Icons/Status/Orgasm0.png"]);
  assert.deepEqual(env.drawStatus(env.makeCharacter()), []);

  // BC's own gates still apply: the hook never bypasses DrawStatus visibility.
  env.player.OnlineSettings.ShowStatus = false;
  assert.deepEqual(env.drawStatus(env.makeCharacter({ Status: "Talk" })), []);
  assert.deepEqual(env.drawStatus(env.makeCharacter()), []);
  env.player.OnlineSettings.ShowStatus = true;

  env.window.ChatRoomHideIconState = 2;
  assert.deepEqual(env.drawStatus(env.makeCharacter({ Status: "Talk" })), []);
  assert.deepEqual(env.drawStatus(env.makeCharacter()), []);
  assert.deepEqual(env.drawStatus(env.makeCharacter({ ArousalSettings: { OrgasmTimer: 500 } })), []);
  env.window.ChatRoomHideIconState = 0;
  assert.deepEqual(env.drawStatus(env.makeCharacter({ Status: "Talk" })), ["Icons/Status/Talk0.png"]);
  env.controller.destroy();
});

test("expired Struggle status timer is cleaned up without ever drawing the indicator (latest and legacy BC paths)", () => {
  const latest = createEnv({ time: 10000 });
  const struggling = latest.makeCharacter({ Status: "Struggle", StatusTimer: 5000 });
  const talking = latest.makeCharacter({ Status: "Talk", StatusTimer: 5000 });
  latest.controller.apply(true);
  assert.deepEqual(latest.drawStatus(struggling), []);
  assert.equal(struggling.Status, undefined, "latest DrawStatus expiry cleanup runs");
  assert.equal(struggling.StatusTimer, undefined, "latest DrawStatus timer cleanup runs");
  assert.deepEqual(latest.drawStatus(talking), []);
  assert.equal(talking.Status, undefined, "unrelated expired statuses clean up normally");
  assert.equal(talking.StatusTimer, undefined);
  latest.controller.destroy();

  const legacy = createEnv({ time: 10000, legacy: true });
  const legacyNoTimer = legacy.makeCharacter({ Status: "Struggle", StatusTimer: null });
  const legacyStruggle = legacy.makeCharacter({ Status: "Struggle", StatusTimer: 5000 });
  legacy.controller.apply(true);
  assert.deepEqual(legacy.drawStatus(legacyNoTimer), [], "legacy null timer is not mistaken for expiry");
  assert.equal(legacyNoTimer.Status, "Struggle");
  assert.deepEqual(legacy.drawStatus(legacyStruggle), []);
  assert.equal(legacyStruggle.Status, null, "legacy DrawStatus expiry cleanup runs");
  assert.equal(legacyStruggle.StatusTimer, null);
  assert.deepEqual(legacy.drawStatus(legacy.makeCharacter({ Status: "Talk" })), ["Icons/Status/Talk1.png"]);
  legacy.controller.apply(false);
  assert.deepEqual(
    legacy.drawStatus(legacy.makeCharacter({ Status: "Struggle", StatusTimer: 60000 })),
    ["Icons/Status/Struggle1.png"],
    "genuine legacy indicator returns on disable"
  );
  legacy.controller.destroy();

  // Without a readable CommonTime, a finite timer is treated as live and the
  // indicator stays hidden without mutating the character.
  const noClock = createEnv({ clock: false });
  const timed = noClock.makeCharacter({ Status: "Struggle", StatusTimer: 1 });
  noClock.controller.apply(true);
  assert.deepEqual(noClock.drawStatus(timed), []);
  assert.equal(timed.Status, "Struggle");
  assert.equal(timed.StatusTimer, 1);
  noClock.controller.destroy();
});

test("other DrawStatus hooks keep their chain order and early-return wrappers are respected", () => {
  const env = createEnv();
  const calls = [];
  let earlyStatus = null;
  const removeOuter = env.hooks.hookFunction("DrawStatus", 10, (args, next) => {
    calls.push("outer:" + (args[0] && args[0].Status));
    if (args[0] && args[0].Status === earlyStatus) return undefined;
    return next(args);
  });
  const removeInner = env.hooks.hookFunction("DrawStatus", -5, (args, next) => {
    calls.push("inner:" + (args[0] && args[0].Status));
    return next(args);
  });
  assert.equal(env.hooks.count("DrawStatus"), 2, "existing hooks present before enabling");

  env.controller.apply(true);
  assert.equal(env.hooks.count("DrawStatus"), 3);
  assert.deepEqual(env.hooks.list("DrawStatus").map(entry => entry.priority), [10, 0, -5],
    "BCX-style priority 10 wraps Perception at 0, which wraps lower-priority hooks");

  const struggle = env.makeCharacter();
  assert.deepEqual(env.drawStatus(struggle), []);
  assert.deepEqual(calls, ["outer:Struggle"], "outer addon wrapper still observes the hidden call");
  calls.length = 0;

  const talk = env.makeCharacter({ Status: "Talk" });
  assert.deepEqual(env.drawStatus(talk), ["Icons/Status/Talk0.png"]);
  assert.deepEqual(calls, ["outer:Talk", "inner:Talk"], "unrelated statuses pass through the full chain");
  calls.length = 0;

  earlyStatus = "Talk";
  assert.deepEqual(env.drawStatus(talk), [], "another addon's early return is preserved");
  assert.deepEqual(calls, ["outer:Talk"]);
  earlyStatus = null;
  calls.length = 0;

  env.controller.apply(false);
  assert.deepEqual(env.hooks.list("DrawStatus").map(entry => entry.priority), [10, -5],
    "disable removes only Perception's hook");
  assert.deepEqual(env.drawStatus(struggle), ["Icons/Status/Struggle0.png"]);
  removeOuter();
  removeInner();
});

test("lifecycle, failed hook installation, malformed input and throwing getters stay safe", () => {
  const env = createEnv();
  const struggle = env.makeCharacter();
  for (let index = 0; index < 4; index += 1) {
    env.controller.apply(true);
    assert.equal(env.hooks.count("DrawStatus"), 1);
    assert.deepEqual(env.drawStatus(struggle), []);
    env.controller.apply(false);
    assert.equal(env.hooks.count("DrawStatus"), 0);
    assert.deepEqual(env.drawStatus(struggle), ["Icons/Status/Struggle0.png"]);
  }

  env.controller.apply(1);
  assert.equal(env.hooks.count("DrawStatus"), 0, "non-boolean values do not enable");
  env.controller.apply("true");
  assert.equal(env.hooks.count("DrawStatus"), 0, "string values do not enable");

  env.controller.apply(true);
  env.controller.destroy();
  assert.equal(env.hooks.count("DrawStatus"), 0, "destroy removes the hook");
  assert.deepEqual(env.drawStatus(struggle), ["Icons/Status/Struggle0.png"]);
  env.controller.apply(true);
  assert.equal(env.hooks.count("DrawStatus"), 0, "apply after destroy is inert");
  assert.doesNotThrow(() => env.controller.destroy(), "destroy is idempotent");

  assert.throws(() => env.API.create({ root: env.window }), /Mod SDK is unavailable/);
  assert.throws(() => env.API.create({ modApi: {}, root: env.window }), /Mod SDK is unavailable/);

  let failInstall = true;
  const failingApi = {
    hookFunction(name, priority, callback) {
      if (failInstall) return undefined;
      return env.hooks.hookFunction(name, priority, callback);
    }
  };
  const failing = env.API.create({ modApi: failingApi, root: env.window });
  assert.throws(() => failing.apply(true), /cleanup function/);
  assert.equal(env.hooks.count("DrawStatus"), 0, "failed installation leaves no hook");
  assert.deepEqual(env.drawStatus(struggle), ["Icons/Status/Struggle0.png"], "failed enable hides nothing");
  failInstall = false;
  failing.apply(true);
  assert.equal(env.hooks.count("DrawStatus"), 1);
  assert.deepEqual(env.drawStatus(struggle), []);
  failing.apply(false);
  assert.equal(env.hooks.count("DrawStatus"), 0);
  failing.destroy();

  const legacy = createEnv({ legacy: true });
  legacy.controller.apply(true);
  assert.doesNotThrow(() => legacy.window.DrawStatus(), "empty args are passed safely");
  assert.deepEqual(legacy.drawStatus({ Status: "Struggle" }), [],
    "legacy character without ArousalSettings or timer is hidden");
  assert.deepEqual(legacy.drawStatus({ Status: "Talk", ArousalSettings: null }),
    ["Icons/Status/Talk0.png"]);
  legacy.controller.destroy();

  const env2 = createEnv();
  env2.controller.apply(true);
  let reads = 0;
  const tricky = {
    StatusTimer: 60000,
    ArousalSettings: { OrgasmTimer: 0, Progress: 40 },
    get Status() {
      reads += 1;
      if (reads === 1) throw new Error("status temporarily unavailable");
      return "Talk";
    }
  };
  assert.deepEqual(env2.drawStatus(tricky), ["Icons/Status/Talk0.png"],
    "a hook error fails open and lets BC draw normally");
  assert.ok(reads >= 2);
  env2.controller.destroy();
});

test("module is duplicate-load safe and adds no timers, observers, DOM scans, network or dependencies", () => {
  const env = createEnv();
  const first = env.window.PuppetClientPerceptionIndicators;
  assert.ok(Object.isFrozen(first));
  vm.runInContext(indicatorsSource, env.context, { filename: "Features/Perception-Indicators.js" });
  assert.equal(env.window.PuppetClientPerceptionIndicators, first, "second load keeps the existing module");
  assert.equal(env.hooks.count("DrawStatus"), 0, "creating a controller installs no hooks");

  for (const pattern of [
    /\bsetInterval\s*\(/,
    /\bsetTimeout\s*\(/,
    /\brequestAnimationFrame\s*\(/,
    /\bMutationObserver\b/,
    /\bResizeObserver\b/,
    /\bquerySelector\s*\(/,
    /\bgetElementById\s*\(/,
    /\bgetElementsBy/,
    /\bfetch\s*\(/,
    /\blocalStorage\b/,
    /\bsessionStorage\b/,
    /\bdocument\./
  ]) {
    assert.equal(pattern.test(indicatorsSource), false, "source must not contain " + pattern);
  }
  assert.match(indicatorsSource, /modApi\.hookFunction\(STATUS_HOOK, HOOK_PRIORITY, statusHook\)/);
  assert.equal(env.API.HOOK_PRIORITY, 0);
  assert.equal(env.API.STATUS_HOOK, "DrawStatus");
  assert.equal(env.API.STRUGGLE_STATUS, "Struggle");
  env.controller.destroy();
});
