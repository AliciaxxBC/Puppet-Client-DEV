"use strict";

// Shared Node VM harness for the standalone Echo Puppet Size Compat userscript
// (Echo-Compat/src/*.js or the built Echo-Compat/Echo-Puppet-Size-Compat.user.js).
// Reuses the Bondage Club fake from Tests/PuppetSizeHarness.js (R135 native
// Height ZoomModifier -> CharacterAppearanceSetHeightModifiers, optional
// legacyLookup BC <= R130 path, Echo's 8 originals + 2 utility items and its
// priority-1 CharacterAppearanceGetCurrentValue hook, AssetLoadAll resets,
// dialog filter / label overwrite, Mod SDK hook priority ordering).
//
// Adds:
// - a Mod SDK fake with registerMod/getModsInfo/getPatchingInfo(hookedByMods)
//   and mod-attributed hooks (so the extension's Puppet Client guard is real);
// - a faithful-enough Puppet Client height hook pair (Stage 1 lookup + Stage 2
//   post-next hook with the pending-lookup guard) installed under mod
//   "PuppetClient" so double-application tests exercise both hook orders;
// - fake setTimeout/clearTimeout with manual flushing for bounded startup wait;
// - helpers to switch between source modules and the built userscript.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {
  root, read, plain, FAMILY, GROUP, GROUP_DESCRIPTION, ALL_CM,
  round6, assetNameForCm, createMockBC, attachGame
} = require("./PuppetSizeHarness.js");

const COMPAT_FILES = Object.freeze({
  shared: "Echo-Compat/src/shared.js",
  compat: "Echo-Compat/src/compat.js",
  assets: "Echo-Compat/src/assets.js",
  height: "Echo-Compat/src/height.js",
  main: "Echo-Compat/src/main.js"
});
const COMPAT_LOAD_ORDER = Object.freeze([
  COMPAT_FILES.shared,
  COMPAT_FILES.compat,
  COMPAT_FILES.assets,
  COMPAT_FILES.height,
  COMPAT_FILES.main
]);
const BUILT_USERSCRIPT = "Echo-Compat/Echo-Puppet-Size-Compat.user.js";
const PC_MOD_INFO = Object.freeze({
  name: "PuppetClient",
  fullName: "Puppet Client",
  version: "1.31.0",
  repository: "https://github.com/AliciaxxBC/Puppet-Client-DEV"
});
const ECHO_MOD_INFO = Object.freeze({
  name: "服装拓展",
  fullName: "Echo的服装拓展",
  version: "1.136.13",
  repository: "https://github.com/SugarChain-Studio/echo-clothing-ext"
});

const PC_ZOOM = Object.freeze(Object.fromEntries(
  ALL_CM.map(cm => [assetNameForCm(cm), round6(cm * 0.002)])
));
const ECHO_ASSET_ADJUSTMENTS = Object.freeze({
  缩小地上: { OverrideZoom: 0.3 },
  缩小浮空: { OverrideZoom: 0.3 },
  身高加40cm: 0.08,
  身高加30cm: 0.06,
  身高加20cm: 0.04,
  身高加10cm: 0.02,
  身高减10cm: -0.02,
  身高减20cm: -0.04,
  身高减30cm: -0.06,
  身高减40cm: -0.08
});

function requireCompatSource(relative) {
  const source = read(relative);
  assert.ok(source, "missing Echo compat source file: " + relative);
  return source;
}

// Mod SDK 1.2.0 surface used by the extension and tests. Hooks are attributed
// to the registering mod so getPatchingInfo().get(name).hookedByMods reflects
// the real active hooks (and removers remove attribution).
function createMockSdk(game, options = {}) {
  const mods = new Map();
  const apis = new Map();
  const hookRecords = new Map();

  function registerMod(info) {
    if (options.registrationFailure === true) {
      throw new Error("simulated Mod SDK registration failure");
    }
    if (!info || typeof info !== "object" || typeof info.name !== "string" || !info.name) {
      throw new Error("Mod SDK: invalid mod info");
    }
    if (mods.has(info.name)) {
      throw new Error("Mod SDK: mod '" + info.name + "' is already registered");
    }
    const record = {
      name: info.name,
      fullName: typeof info.fullName === "string" ? info.fullName : info.name,
      version: typeof info.version === "string" ? info.version : "0.0.0",
      repository: typeof info.repository === "string" ? info.repository : ""
    };
    mods.set(info.name, record);
    const api = Object.freeze({
      hookFunction(functionName, priority, hook) {
        if (typeof functionName !== "string" || !functionName) {
          throw new Error("Mod SDK: invalid function name");
        }
        if (typeof priority !== "number" || !Number.isFinite(priority)) {
          throw new Error("Mod SDK: invalid hook priority");
        }
        if (typeof hook !== "function") {
          throw new Error("Mod SDK: invalid hook callback");
        }
        const entry = { mod: info.name, priority, hook, active: true };
        if (!hookRecords.has(functionName)) hookRecords.set(functionName, []);
        hookRecords.get(functionName).push(entry);
        let underlyingRemover;
        try {
          underlyingRemover = game.modApi.hookFunction(functionName, priority, (args, next) => {
            if (!entry.active) return next(args);
            return hook(args, next);
          });
        } catch (error) {
          const list = hookRecords.get(functionName);
          const index = list.indexOf(entry);
          if (index >= 0) list.splice(index, 1);
          throw error;
        }
        const remover = () => {
          if (!entry.active) return;
          entry.active = false;
          const list = hookRecords.get(functionName);
          if (list) {
            const index = list.indexOf(entry);
            if (index >= 0) list.splice(index, 1);
          }
          if (typeof underlyingRemover === "function") underlyingRemover();
        };
        entry.remover = remover;
        return remover;
      },
      callOriginal(functionName, args) {
        const rootFn = windowRef[functionName];
        if (typeof rootFn !== "function") {
          throw new Error("Mod SDK: function not found for callOriginal: " + functionName);
        }
        return rootFn.apply(undefined, Array.isArray(args) ? args : []);
      }
    });
    apis.set(info.name, api);
    return api;
  }

  function getModsInfo() {
    return [...mods.values()].map(record => ({
      name: record.name,
      fullName: record.fullName,
      version: record.version,
      repository: record.repository
    }));
  }

  function getPatchingInfo() {
    const info = new Map();
    for (const [functionName, list] of hookRecords.entries()) {
      const active = list.filter(entry => entry.active);
      info.set(functionName, {
        name: functionName,
        original: typeof windowRef[functionName] === "function" ? windowRef[functionName] : undefined,
        sdkEntrypoint: typeof windowRef[functionName] === "function" ? windowRef[functionName] : undefined,
        currentEntrypoint: typeof windowRef[functionName] === "function" ? windowRef[functionName] : undefined,
        hookedByMods: [...new Set(active.map(entry => entry.mod))],
        patchedByMods: []
      });
    }
    return info;
  }

  const windowRef = options.window || {};
  const sdk = {
    version: "1.2.0",
    apiVersion: 1,
    registerMod,
    getModsInfo,
    getPatchingInfo,
    _mods: mods,
    _apis: apis,
    _hookRecords: hookRecords,
    _game: game
  };
  return sdk;
}

function createCompatEnv(options = {}) {
  const game = createMockBC(options);
  const logs = [];
  const makeConsole = level => (...args) => {
    logs.push({ level, args: args.map(item => (typeof item === "string" ? item : String(item))) });
  };
  const testConsole = {
    info: makeConsole("info"),
    warn: makeConsole("warn"),
    error: makeConsole("error"),
    log: makeConsole("log")
  };

  let timerSeq = 0;
  const timers = new Map();
  function fakeSetTimeout(callback, delay) {
    const id = ++timerSeq;
    timers.set(id, { callback, delay: Number(delay) || 0 });
    return id;
  }
  function fakeClearTimeout(id) {
    timers.delete(id);
  }

  const window = {
    console: testConsole,
    Date, Math, JSON, Object, Array, Number, String, Boolean, RegExp, Map, Set, WeakMap, WeakSet, Promise,
    Error, TypeError, RangeError, setTimeout: fakeSetTimeout, clearTimeout: fakeClearTimeout
  };
  window.window = window;
  attachGame(window, game);
  // Echo-only receiver by default: no Puppet Client globals.
  window.PuppetClientModSDK = undefined;
  window.PuppetClientPuppetSizeShared = undefined;
  window.PuppetClientPuppetSizeWardrobe = undefined;
  window.PuppetClientPuppetSizeBC = undefined;
  window.PuppetClientPuppetSize = undefined;
  window.PuppetClientPuppetFeatures = undefined;
  window.PuppetClientAccountStore = undefined;

  const sdk = createMockSdk(game, { window, registrationFailure: options.sdkRegistrationFailure === true });
  if (options.noSdk !== true) window.bcModSdk = sdk;

  const context = vm.createContext({
    window, console: testConsole,
    Date, Math, JSON, Object, Array, Number, String, Boolean, RegExp, Map, Set, WeakMap, WeakSet, Promise,
    Error, TypeError, RangeError, setTimeout: fakeSetTimeout, clearTimeout: fakeClearTimeout
  });
  const runSource = relative => vm.runInContext(requireCompatSource(relative), context, { filename: relative });

  // ---- Echo Clothing Ext simulation -----------------------------------------
  let echoApi = null;
  function installEchoLookupHook(api) {
    return api.hookFunction("CharacterAppearanceGetCurrentValue", 1, (args, next) => {
      const ret = next(args);
      if (!args || args[1] !== "Height" || args[2] !== "Zoom" || typeof ret !== "number") return ret;
      const item = game.findItem(args[0], GROUP);
      const name = item && item.Asset ? item.Asset.Name : null;
      const adjustment = name ? ECHO_ASSET_ADJUSTMENTS[name] : null;
      if (typeof adjustment === "number") return ret + adjustment;
      if (adjustment && typeof adjustment.OverrideZoom === "number") return adjustment.OverrideZoom;
      return ret;
    });
  }
  function installEchoMod() {
    if (echoApi) return echoApi;
    try {
      echoApi = sdk.registerMod(ECHO_MOD_INFO);
    } catch (error) {
      echoApi = null;
      return null;
    }
    if (options.echoLookupHook !== false) installEchoLookupHook(echoApi);
    return echoApi;
  }

  if (options.echoFirst !== false) game.registerEchoGroup();
  if (sdk && options.echoMod !== false) installEchoMod();

  // ---- Puppet Client simulation ---------------------------------------------
  let pcApi = null;
  let pcComputing = new WeakSet();
  let pcLookupValue = new WeakMap();
  let pcRemoveLookup = null;
  let pcRemoveHeight = null;
  function ensurePuppetClientMod() {
    if (window.PuppetClientModSDK && window.PuppetClientModSDK.api) return window.PuppetClientModSDK.api;
    if (pcApi) return pcApi;
    try {
      pcApi = sdk.registerMod(PC_MOD_INFO);
    } catch (error) {
      pcApi = null;
      return null;
    }
    window.PuppetClientModSDK = Object.freeze({ api: pcApi, identity: PC_MOD_INFO });
    return pcApi;
  }
  function forceFullHeight() {
    return !!(window.Player && window.Player.VisualSettings &&
      window.Player.VisualSettings.ForceFullHeight === true);
  }
  function nativeHeightZoom(character) {
    let item = null;
    if (typeof window.InventoryGet === "function") {
      try { item = window.InventoryGet(character, "Height"); } catch (error) { item = null; }
    }
    if (!item) item = game.findItem(character, "Height");
    const zoom = item && item.Asset ? item.Asset.ZoomModifier : undefined;
    return typeof zoom === "number" && Number.isFinite(zoom) ? zoom : null;
  }
  function installPuppetClientHeightHooks(hookOptions = {}) {
    const priority = typeof hookOptions.priority === "number" ? hookOptions.priority : 1000;
    const legacyLookup = hookOptions.legacyLookup === true;
    const api = ensurePuppetClientMod();
    if (!api) return null;
    if (!pcRemoveLookup) {
      pcRemoveLookup = api.hookFunction("CharacterAppearanceGetCurrentValue", priority, (args, next) => {
        const result = next(args);
        if (!args || args[1] !== "Height" || args[2] !== "Zoom") return result;
        const character = args[0];
        if (!character || typeof character !== "object") return result;
        if (forceFullHeight()) return result;
        const item = game.findItem(character, GROUP);
        const name = item && item.Asset ? item.Asset.Name : null;
        const modifier = name && Object.prototype.hasOwnProperty.call(PC_ZOOM, name) ? PC_ZOOM[name] : null;
        if (modifier === null) return result;
        let base = nativeHeightZoom(character);
        if (base === null) base = 1;
        const extended = round6(base + modifier);
        if (pcComputing.has(character)) pcLookupValue.set(character, extended);
        return extended;
      });
    }
    if (!pcRemoveHeight) {
      pcRemoveHeight = api.hookFunction("CharacterAppearanceSetHeightModifiers", priority, (args, next) => {
        const character = args && args[0];
        const isCharacter = !!(character && typeof character === "object");
        if (isCharacter) {
          try { pcLookupValue.delete(character); } catch (error) { /* ignore */ }
          try { pcComputing.add(character); } catch (error) { /* ignore */ }
        }
        let result;
        try {
          result = typeof next === "function" ? next(args) : undefined;
        } finally {
          if (isCharacter) {
            try { pcComputing.delete(character); } catch (error) { /* ignore */ }
          }
        }
        try {
          let pendingLookup;
          if (isCharacter) {
            try {
              pendingLookup = pcLookupValue.get(character);
              pcLookupValue.delete(character);
            } catch (error) { pendingLookup = undefined; }
          }
          if (!isCharacter) return result;
          if (forceFullHeight()) return result;
          if (typeof pendingLookup === "number" && Number.isFinite(pendingLookup) &&
              typeof character.HeightRatio === "number" && Number.isFinite(character.HeightRatio)) {
            const consumed = Math.max(0, Math.min(1, pendingLookup));
            const nativeZoom = nativeHeightZoom(character);
            const nativeOnly = nativeZoom === null ? 1 : Math.max(0, Math.min(1, nativeZoom));
            if (Math.abs(character.HeightRatio - consumed) <= 1e-9 &&
                Math.abs(character.HeightRatio - nativeOnly) > 1e-9) return result;
          }
          const item = game.findItem(character, GROUP);
          const name = item && item.Asset ? item.Asset.Name : null;
          const modifier = name && Object.prototype.hasOwnProperty.call(PC_ZOOM, name) ? PC_ZOOM[name] : null;
          if (modifier === null || modifier === 0) return result;
          const propertyRatio = character.HeightRatio;
          const returnedRatio = typeof result === "number" && Number.isFinite(result) ? result : null;
          let base = typeof propertyRatio === "number" && Number.isFinite(propertyRatio) ? propertyRatio : null;
          if (base === null) base = returnedRatio;
          if (base === null) return result;
          const nextRatio = round6(Math.max(0.15, Math.min(2.0, base + modifier)));
          character.HeightRatio = nextRatio;
          return returnedRatio !== null ? nextRatio : result;
        } catch (error) {
          return result;
        }
      });
    }
    void legacyLookup;
    return {
      api,
      removeLookup: () => {
        if (typeof pcRemoveLookup === "function") pcRemoveLookup();
        pcRemoveLookup = null;
      },
      removeHeight: () => {
        if (typeof pcRemoveHeight === "function") pcRemoveHeight();
        pcRemoveHeight = null;
      }
    };
  }

  if (options.puppetClientInstalled === true) {
    installPuppetClientHeightHooks(options.puppetClientHeight || {});
  }

  // ---- Load the extension ----------------------------------------------------
  if (options.built === true) {
    const builtSource = requireCompatSource(BUILT_USERSCRIPT);
    vm.runInContext(builtSource, context, { filename: BUILT_USERSCRIPT });
  } else if (options.loadExtension !== false) {
    for (const relative of COMPAT_LOAD_ORDER) runSource(relative);
  }

  function pendingTimers() {
    return [...timers.values()].map(timer => ({ delay: timer.delay }));
  }
  function runNextTimer() {
    const first = timers.entries().next();
    if (first.done) return false;
    const [id, timer] = first.value;
    timers.delete(id);
    timer.callback();
    return true;
  }
  function flushTimers(limit = 1000) {
    let count = 0;
    while (timers.size > 0 && count < limit) {
      runNextTimer();
      count += 1;
    }
    return count;
  }
  function provideSdk() {
    window.bcModSdk = sdk;
    return sdk;
  }

  const env = {
    window, context, game, sdk, timers,
    shared: window.EchoPuppetSizeCompatShared,
    guard: window.EchoPuppetSizeCompatGuard,
    assetsModule: window.EchoPuppetSizeCompatAssets,
    heightModule: window.EchoPuppetSizeCompatHeight,
    ext: window.EchoPuppetSizeCompat,
    runSource,
    logs: () => logs.slice(),
    pendingTimers,
    runNextTimer,
    flushTimers,
    provideSdk,
    installEchoMod,
    registerEchoGroup() { return game.registerEchoGroup(); },
    installPuppetClient(hookOptions) {
      if (!pcApi) ensurePuppetClientMod();
      const hooks = installPuppetClientHeightHooks(hookOptions || {});
      return hooks;
    },
    puppetClientModApi() { return pcApi || ensurePuppetClientMod(); },
    expectedRatio(nativeZoom, cm) {
      const base = typeof nativeZoom === "number" && Number.isFinite(nativeZoom) ? nativeZoom : 1;
      return round6(Math.max(0.15, Math.min(2.0, base + cm * 0.002)));
    },
    destroy() {
      if (window.EchoPuppetSizeCompat && typeof window.EchoPuppetSizeCompat.destroy === "function") {
        return window.EchoPuppetSizeCompat.destroy();
      }
      return null;
    }
  };
  return env;
}

module.exports = {
  COMPAT_FILES,
  COMPAT_LOAD_ORDER,
  BUILT_USERSCRIPT,
  PC_MOD_INFO,
  ECHO_MOD_INFO,
  PC_ZOOM,
  ECHO_ASSET_ADJUSTMENTS,
  FAMILY,
  GROUP,
  GROUP_DESCRIPTION,
  ALL_CM,
  round6,
  assetNameForCm,
  createMockSdk,
  createCompatEnv,
  requireCompatSource
};
