/* Puppet Client Puppet Size executor.
 * Registers the puppetSize.set / clear / get commands, applies the visual
 * size override through the Bondage Club helper and publishes the current
 * native/effective size snapshot to the controller. Persistence and restore
 * use the generic Puppet-Core control records; no extra network messages,
 * timers or polling are created here.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const FEATURES = ROOT.PuppetClientPuppetFeatures || null;
  const SHARED = ROOT.PuppetClientPuppetSizeShared || null;
  const BC = ROOT.PuppetClientPuppetSizeBC || null;

  if (!FEATURES || typeof FEATURES.registerModule !== "function") {
    console.error("[Puppet Client Puppet Size] Puppet composer is unavailable.");
    return;
  }
  if (!SHARED ||
      typeof SHARED.defaults !== "function" ||
      typeof SHARED.normalise !== "function" ||
      typeof SHARED.nativeFromAsset !== "function" ||
      typeof SHARED.computeSize !== "function" ||
      !SHARED.COMMANDS) {
    console.error("[Puppet Client Puppet Size] Shared model is unavailable.");
    return;
  }

  ROOT.PuppetClientPuppetFeatures.registerModule({
    id: "puppet-size",

    register(Puppet) {
      if (!Puppet || typeof Puppet.registerCommand !== "function") {
        throw new Error("A valid Puppet Client PUPPET puppet is required.");
      }

      const modApi = ROOT.PuppetClientModSDK && ROOT.PuppetClientModSDK.api;
      if (!modApi || typeof modApi.hookFunction !== "function") {
        throw new Error("Puppet Client Mod SDK is unavailable; Puppet Size hooks cannot be installed.");
      }

      if (!BC || typeof BC.create !== "function") {
        throw new Error("Puppet Size Bondage Club helper is unavailable.");
      }

      const controller = BC.create({ modApi });
      if (!controller ||
          typeof controller.apply !== "function" ||
          typeof controller.clear !== "function" ||
          typeof controller.snapshot !== "function" ||
          typeof controller.destroy !== "function") {
        throw new Error("Puppet Size Bondage Club helper did not return a valid controller.");
      }

      let closed = false;
      let state = SHARED.defaults();
      let removePresence = null;
      const unregisterCommands = [];

      function snapshot() {
        const bc = controller.snapshot();
        const native = SHARED.nativeFromAsset(bc.nativeHeightAsset, bc.nativeHeightRatio);
        const size = SHARED.computeSize(state, {
          ratio: bc.nativeHeightRatio,
          cm: native.cm,
          forceFullHeight: bc.forceFullHeight,
          baseRatio: bc.baseRatio
        });
        return {
          adjustmentCm: state.adjustmentCm,
          lockEnabled: state.lockEnabled,
          nativeHeightCm: native.cm,
          nativeHeightRatio: native.ratio,
          nativeHeightAsset: native.assetName,
          nativeHeightExact: native.exact,
          forceFullHeight: bc.forceFullHeight,
          baseRatio: size.baseRatio,
          targetRatio: size.targetRatio,
          effectiveRatio: size.effectiveRatio,
          effectiveAdjustmentCm: size.effectiveAdjustmentCm,
          effectiveHeightCm: size.effectiveHeightCm,
          effectiveScale: size.effectiveScale,
          clamped: size.clamped,
          clampedAtMax: size.clampedAtMax,
          clampedAtMin: size.clampedAtMin,
          hookActive: bc.hookActive === true,
          supported: bc.supported === true
        };
      }

      // Apply a state atomically: if the Bondage Club helper rejects it, roll
      // the previous runtime state back before rethrowing so commands fail
      // closed without leaving a partially applied size override.
      function applyState(next) {
        const previous = state;
        try {
          controller.apply(next);
        } catch (error) {
          try {
            controller.apply(previous);
          } catch (rollbackError) {
            console.error("[Puppet Client Puppet Size] Rollback failed:", rollbackError);
          }
          throw error;
        }
        state = next;
      }

      function unregisterAll() {
        if (typeof removePresence === "function") {
          try { removePresence(); }
          catch (error) {
            console.error("[Puppet Client Puppet Size] Presence provider cleanup failed:", error);
          }
        }
        removePresence = null;
        while (unregisterCommands.length) {
          const remove = unregisterCommands.pop();
          try { remove?.(); }
          catch (error) {
            console.error("[Puppet Client Puppet Size] Command cleanup failed:", error);
          }
        }
      }

      function cleanup() {
        if (closed) return;
        closed = true;
        unregisterAll();
        try { controller.destroy(); }
        catch (error) {
          console.error("[Puppet Client Puppet Size] Controller cleanup failed:", error);
        }
        state = SHARED.defaults();
      }

      try {
        unregisterCommands.push(Puppet.registerCommand(SHARED.COMMANDS.set, payload => {
          if (closed) throw new Error("Puppet Size is unavailable.");
          const next = SHARED.normalise(payload);
          if (!next) throw new TypeError("Puppet Size settings are invalid.");
          applyState(next);
          return snapshot();
        }, {
          controlId: SHARED.CONTROL_ID,
          action: "set",
          defaultPayload: SHARED.defaults()
        }));

        unregisterCommands.push(Puppet.registerCommand(SHARED.COMMANDS.clear, () => {
          if (closed) throw new Error("Puppet Size is unavailable.");
          applyState(SHARED.defaults());
          return snapshot();
        }, {
          controlId: SHARED.CONTROL_ID,
          action: "clear"
        }));

        unregisterCommands.push(Puppet.registerCommand(SHARED.COMMANDS.get, () => {
          if (closed) throw new Error("Puppet Size is unavailable.");
          return snapshot();
        }, {
          controlId: SHARED.CONTROL_ID,
          action: "get"
        }));

        if (typeof Puppet.registerPresenceProvider === "function") {
          const remove = Puppet.registerPresenceProvider(() => ({ puppetSize: snapshot() }));
          if (typeof remove === "function") removePresence = remove;
        }

        // Fresh runtimes start inactive; sync the helper to defaults so no
        // hook or override can survive from an earlier lifecycle.
        applyState(SHARED.defaults());
      } catch (error) {
        cleanup();
        throw error;
      }

      return cleanup;
    }
  });

  console.info("[Puppet Client Puppet Size] Puppet executor registered.");
})();
