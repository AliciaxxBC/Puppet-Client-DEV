/* Echo Puppet Size Compat startup orchestrator.
 * Waits (bounded) for the Bondage Club Mod SDK and asset APIs, backs off
 * completely when Puppet Client is installed, then installs the Echo-compatible
 * asset registration and receiver height modules. No UI, storage, network or
 * permanent polling.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const STATE_KEY = "__ECHO_PUPPET_SIZE_COMPAT__";
  const PREFIX = "[Echo Puppet Size Compat]";
  const VERSION = "1.0.0";
  const RETRY_MS = 250;
  const MAX_ATTEMPTS = 240;

  if (ROOT[STATE_KEY] && ROOT[STATE_KEY].loaded === true) return;

  const SHARED = ROOT.EchoPuppetSizeCompatShared || null;
  const GUARD = ROOT.EchoPuppetSizeCompatGuard || null;
  const ASSETS = ROOT.EchoPuppetSizeCompatAssets || null;
  const HEIGHT = ROOT.EchoPuppetSizeCompatHeight || null;

  const state = {
    loaded: true,
    status: "waiting",
    reason: null,
    attempts: 0,
    timer: null,
    assets: null,
    height: null,
    modApi: null
  };
  ROOT[STATE_KEY] = state;

  function logInfo(message) {
    try { console.info(PREFIX + " " + message); } catch (error) { /* ignore */ }
  }

  function logWarn(message) {
    try { console.warn(PREFIX + " " + message); } catch (error) { /* ignore */ }
  }

  function logError(message, error) {
    try { console.error(PREFIX + " " + message, error || ""); } catch (caught) { /* ignore */ }
  }

  function stopTimer() {
    if (state.timer == null) return;
    const timer = state.timer;
    state.timer = null;
    try {
      if (typeof ROOT.clearTimeout === "function") ROOT.clearTimeout(timer);
    } catch (error) { /* ignore */ }
  }

  function report() {
    return {
      version: VERSION,
      status: state.status,
      reason: state.reason,
      attempts: state.attempts,
      timerPending: state.timer != null,
      assetsInstalled: !!state.assets,
      heightInstalled: !!state.height
    };
  }

  function destroy() {
    stopTimer();
    if (state.height && typeof state.height.destroy === "function") {
      try { state.height.destroy(); } catch (error) { /* ignore */ }
    }
    state.height = null;
    if (state.assets && typeof state.assets.destroy === "function") {
      try { state.assets.destroy(); } catch (error) { /* ignore */ }
    }
    state.assets = null;
    if (state.status !== "inactive" && state.status !== "failed") {
      state.status = "destroyed";
      state.reason = null;
    }
    return report();
  }

  function fail(reason, error) {
    stopTimer();
    if (state.height && typeof state.height.destroy === "function") {
      try { state.height.destroy(); } catch (caught) { /* ignore */ }
    }
    state.height = null;
    if (state.assets && typeof state.assets.destroy === "function") {
      try { state.assets.destroy(); } catch (caught) { /* ignore */ }
    }
    state.assets = null;
    state.status = "failed";
    state.reason = reason;
    logError(reason, error);
    return report();
  }

  function baseRequirementsReady() {
    return typeof ROOT.AssetGroupAdd === "function" &&
      typeof ROOT.AssetAdd === "function" &&
      Array.isArray(ROOT.AssetGroup) &&
      Array.isArray(ROOT.Asset) &&
      typeof ROOT.CharacterAppearanceSetHeightModifiers === "function";
  }

  function scheduleWait(reason) {
    stopTimer();
    state.reason = reason;
    if (state.attempts >= MAX_ATTEMPTS) {
      state.status = "failed";
      logWarn("Timed out waiting for Bondage Club and Echo Clothing Ext: " + reason);
      return report();
    }
    state.attempts += 1;
    if (typeof ROOT.setTimeout !== "function") {
      state.status = "failed";
      logWarn("setTimeout is unavailable; startup wait stopped: " + reason);
      return report();
    }
    state.timer = ROOT.setTimeout(() => {
      state.timer = null;
      start();
    }, RETRY_MS);
    return report();
  }

  function start() {
    if (state.status !== "waiting") return report();
    if (state.timer != null) return report();
    if (!SHARED || !GUARD ||
        typeof GUARD.sdk !== "function" ||
        typeof GUARD.isPuppetClientLoaded !== "function" ||
        typeof GUARD.registerMod !== "function" ||
        !ASSETS || typeof ASSETS.install !== "function" ||
        !HEIGHT || typeof HEIGHT.install !== "function") {
      return fail("Echo Puppet Size Compat modules are unavailable or incomplete.");
    }
    const sdk = GUARD.sdk();
    if (!sdk) return scheduleWait("Bondage Club Mod SDK is not ready yet.");
    if (GUARD.isPuppetClientLoaded(sdk)) {
      state.status = "inactive";
      state.reason = "Puppet Client is installed; receiver height handling belongs to Puppet Client.";
      stopTimer();
      logInfo(state.reason);
      return report();
    }
    if (!baseRequirementsReady()) {
      return scheduleWait("Bondage Club asset or height APIs are not ready yet.");
    }

    let modApi = null;
    try {
      modApi = GUARD.registerMod(sdk);
    } catch (error) {
      return fail("Mod SDK registration failed.", error);
    }
    if (!modApi) {
      if (GUARD.isPuppetClientLoaded(sdk)) {
        state.status = "inactive";
        state.reason = "Puppet Client is installed; receiver height handling belongs to Puppet Client.";
        stopTimer();
        logInfo(state.reason);
        return report();
      }
      return fail("Mod SDK registration did not return a usable API.");
    }
    state.modApi = modApi;

    let assetsHandle = null;
    try {
      assetsHandle = ASSETS.install(modApi, {
        isSuppressed: () => (typeof GUARD.isPuppetClientRuntimePresent === "function"
          ? GUARD.isPuppetClientRuntimePresent()
          : GUARD.isPuppetClientLoaded(sdk))
      });
    } catch (error) {
      return fail("Height Adjustment asset registration failed.", error);
    }
    if (!assetsHandle || assetsHandle.ok !== true) {
      return fail("Height Adjustment asset registration failed" +
        (assetsHandle && assetsHandle.reason ? ": " + assetsHandle.reason : "."));
    }
    state.assets = assetsHandle;

    let heightHandle = null;
    try {
      heightHandle = HEIGHT.install(modApi, {
        isSuppressed: () => GUARD.isPuppetClientHookActive(sdk, "CharacterAppearanceSetHeightModifiers")
      });
    } catch (error) {
      return fail("Height rendering hooks could not be installed.", error);
    }
    if (!heightHandle || heightHandle.ok !== true) {
      return fail("Height rendering hooks could not be installed" +
        (heightHandle && heightHandle.reason ? ": " + heightHandle.reason : "."));
    }
    state.height = heightHandle;
    state.status = "active";
    state.reason = null;
    stopTimer();
    logInfo("ready (v" + VERSION + ").");
    return report();
  }

  ROOT.EchoPuppetSizeCompat = Object.freeze({
    version: VERSION,
    start: start,
    destroy: destroy,
    getStatus: report,
    getAssets: () => state.assets,
    getHeight: () => state.height
  });

  start();
})();
