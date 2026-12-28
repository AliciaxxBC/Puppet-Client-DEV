/* Puppet Client Puppet Size executor.
 * Registers the puppetSize.set / clear / get commands, applies the size state
 * through the Bondage Club custom-height-appearance adapter and publishes one
 * canonical snapshot with native baseline, selected adjustment, preview
 * effective size, actually applied appearance state and custom asset/API
 * availability. Locked values wear one Puppet Client height asset (including
 * zero); unlocking removes only Puppet Client's own group item while keeping
 * the selected adjustment. Persistence uses the generic Puppet-Core imposed
 * control record; no extra network messages, timers or polling are created.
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
      typeof SHARED.sanitise !== "function" ||
      typeof SHARED.normalise !== "function" ||
      typeof SHARED.nativeFromAsset !== "function" ||
      typeof SHARED.computeSize !== "function" ||
      typeof SHARED.heightFromRatio !== "function" ||
      !Number.isFinite(SHARED.MIN_CM) ||
      !Number.isFinite(SHARED.MAX_CM) ||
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
      let lastAppliedState = SHARED.defaults();
      let pending = false;
      let lastApplicationError = null;
      let removePresence = null;
      const unregisterCommands = [];

      function finiteNumber(value, fallback) {
        return typeof value === "number" && Number.isFinite(value) ? value : fallback;
      }

      function clamp(value, min, max) {
        return Math.max(min, Math.min(max, value));
      }

      function sameState(a, b) {
        const left = SHARED.sanitise(a);
        const right = SHARED.sanitise(b);
        return left.adjustmentCm === right.adjustmentCm && left.lockEnabled === right.lockEnabled;
      }

      // One canonical snapshot. `effective*` is the truthful clamped preview
      // from the current native baseline plus the selected adjustment;
      // `applied*` describes what BC is actually rendering right now.
      function snapshot() {
        const bc = typeof controller.snapshot === "function" ? controller.snapshot() : {};
        const native = SHARED.nativeFromAsset(bc.nativeHeightAsset, bc.nativeHeightRatio);
        const size = SHARED.computeSize(state, {
          ratio: bc.nativeHeightRatio,
          cm: native.cm,
          forceFullHeight: bc.forceFullHeight === true,
          baseRatio: bc.baseRatio
        });
        const bcSupported = bc.supported === true;
        const assetsAvailable = bc.assetsAvailable === true;
        const assetsReason = typeof bc.assetsReason === "string" && bc.assetsReason.trim()
          ? bc.assetsReason.trim().slice(0, 240) : null;
        const assetsMode = typeof bc.assetsMode === "string" && bc.assetsMode.trim()
          ? bc.assetsMode.trim().slice(0, 64) : null;
        const supported = bcSupported && assetsAvailable;
        const hookActive = bc.hookActive === true;
        const localItem = typeof bc.localItem === "string" && bc.localItem.trim()
          ? bc.localItem.trim() : null;

        const fallbackAppliedRatio = size.baseRatio;
        const appliedRatio = (() => {
          const value = finiteNumber(bc.appliedRatio, null);
          return value === null ? fallbackAppliedRatio : Math.round(value * 1000000) / 1000000;
        })();
        const rawAppliedAdjustment = finiteNumber(bc.appliedAdjustmentCm, null);
        const appliedAdjustmentCm = rawAppliedAdjustment === null
          ? 0
          : clamp(Math.round(rawAppliedAdjustment), SHARED.MIN_CM, SHARED.MAX_CM);
        const appliedHeightCm = SHARED.heightFromRatio(appliedRatio);
        const applied = supported && bc.applied === true;
        const synchronised = applied && bc.synchronised === true;

        let applicationStatus = "idle";
        if (pending) applicationStatus = "pending";
        else if (state.lockEnabled && !supported) applicationStatus = "unavailable";
        else if (lastApplicationError) applicationStatus = "error";
        else if (state.lockEnabled) applicationStatus = applied ? "applied" : "pending";

        return {
          adjustmentCm: state.adjustmentCm,
          lockEnabled: state.lockEnabled,
          assetName: size.assetName || null,
          nativeHeightCm: native.cm,
          nativeHeightRatio: native.ratio,
          nativeHeightAsset: native.assetName,
          nativeHeightExact: native.exact,
          forceFullHeight: bc.forceFullHeight === true,
          baseRatio: size.baseRatio,
          targetRatio: size.targetRatio,
          effectiveRatio: size.effectiveRatio,
          effectiveAdjustmentCm: size.effectiveAdjustmentCm,
          effectiveHeightCm: size.effectiveHeightCm,
          effectiveScale: size.effectiveScale,
          clamped: size.clamped,
          clampedAtMax: size.clampedAtMax,
          clampedAtMin: size.clampedAtMin,
          hookActive,
          supported,
          applied,
          appliedRatio,
          appliedAdjustmentCm,
          appliedHeightCm,
          pending,
          applicationStatus,
          assetsAvailable,
          assetsReason,
          assetsMode,
          synchronised,
          lastApplicationError,
          localItem
        };
      }

      // Apply a state atomically: if the Bondage Club helper rejects it, roll
      // the previous runtime state back before rethrowing so commands fail
      // closed without leaving a partially applied size override. Identical
      // confirmed state is a no-op (no refresh, no hook churn).
      function applyState(next, options) {
        const candidate = SHARED.normalise(next);
        if (!candidate) throw new TypeError("Puppet Size settings are invalid.");
        const force = !!(options && options.force === true);
        if (!force && sameState(state, candidate) && sameState(lastAppliedState, candidate)) {
          const existing = snapshot();
          if (!candidate.lockEnabled || existing.applied === true || existing.assetsAvailable !== true) {
            lastApplicationError = null;
            return existing;
          }
        }
        const previous = state;
        pending = true;
        try {
          controller.apply(candidate);
          state = candidate;
          lastAppliedState = candidate;
          lastApplicationError = null;
        } catch (error) {
          lastApplicationError = String(error && error.message ? error.message : error).slice(0, 240);
          try {
            controller.apply(previous);
            lastAppliedState = previous;
          } catch (rollbackError) {
            console.error("[Puppet Client Puppet Size] Rollback failed:", rollbackError);
          }
          throw error;
        } finally {
          pending = false;
        }
        return snapshot();
      }

      // The generic restore path replays enabled lock records only. For an
      // unlocked record, restore the selected adjustment (lock stays OFF and
      // no appearance is applied) from the same persisted control record after
      // verifying current tether ownership. Native height is always read fresh.
      function loadPersistedSelection() {
        try {
          const store = ROOT.PuppetClientAccountStore;
          const Controls = ROOT.PuppetClientControls;
          if (!store || typeof store.getImposedControls !== "function") return;
          if (!Controls || typeof Controls.imposedRelationshipFor !== "function") return;
          const all = store.getImposedControls();
          if (!all || typeof all !== "object") return;
          const own = store.memberNumber == null ? "" : String(store.memberNumber);
          let best = null;
          for (const [puppeteerId, records] of Object.entries(all)) {
            if (!records || typeof records !== "object") continue;
            for (const record of Object.values(records)) {
              if (!record || record.controlId !== SHARED.CONTROL_ID) continue;
              if (record.enabled === true || record.status === "failed") continue;
              const relation = Controls.imposedRelationshipFor(store, puppeteerId, own);
              if (!relation || relation.ok !== true ||
                  relation.relationshipId !== record.relationshipId ||
                  String(record.puppetAccountId) !== own ||
                  String(record.puppeteerAccountId) !== String(puppeteerId)) continue;
              const persisted = SHARED.normalise(record.payload);
              if (!persisted || persisted.lockEnabled) continue;
              const updatedAt = finiteNumber(Number(record.updatedAt), 0);
              if (!best || updatedAt > best.updatedAt) {
                best = { state: persisted, updatedAt };
              }
            }
          }
          if (best && !sameState(state, best.state)) state = best.state;
        } catch (error) {
          // Optional preview restoration is best effort; lock restore stays
          // with the generic verified path.
        }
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
        lastAppliedState = SHARED.defaults();
        pending = false;
        lastApplicationError = null;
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
          applyState(SHARED.defaults(), { force: true });
          return snapshot();
        }, {
          controlId: SHARED.CONTROL_ID,
          action: "clear"
        }));

        unregisterCommands.push(Puppet.registerCommand(SHARED.COMMANDS.get, () => {
          if (closed) throw new Error("Puppet Size is unavailable.");
          // Lazy, event-driven reconciliation: if Bondage Club assets were
          // still loading at startup, the next explicit get (for example when
          // the panel opens) arms the receiver hook and retries a locked
          // selection once. No polling; an unlocked receiver also gets its
          // render hook here.
          try {
            const before = controller.snapshot();
            if (before && before.assetsAvailable === true) {
              const needsLocked = state.lockEnabled === true &&
                (before.applied !== true || before.hookActive !== true);
              const needsHook = before.hookActive !== true;
              if (needsLocked || needsHook) {
                controller.apply(state);
                lastAppliedState = state;
                lastApplicationError = null;
              }
            }
          } catch (error) {
            lastApplicationError = String(error && error.message ? error.message : error).slice(0, 240);
          }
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
        // stale Puppet Client height item, hook or override can survive from
        // an earlier lifecycle. Core restore replays enabled locks afterward.
        applyState(SHARED.defaults(), { force: true });
        loadPersistedSelection();
      } catch (error) {
        cleanup();
        throw error;
      }

      return cleanup;
    }
  });

  console.info("[Puppet Client Puppet Size] Puppet executor registered.");
})();
