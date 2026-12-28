/* Puppet Client Puppet Size executor.
 * Registers the puppetSize.set / clear / get commands, applies the size state
 * through the Bondage Club custom-height-appearance adapter and publishes one
 * canonical snapshot with native baseline, selected adjustment, effective
 * height, actually applied appearance state and custom asset/API availability.
 * Every selection (panel or wardrobe) wears one Puppet Client height asset,
 * including zero. Lock only controls enforcement; Reset uses clear() and
 * removes only Puppet Client's own group item. Startup adopts a worn asset
 * without deleting it. Wardrobe-origin changes reconcile state, persistence
 * and presence through one event-driven path. No timers or polling exist.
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
      typeof SHARED.effectiveHeightCm !== "function" ||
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

      let closed = false;
      let state = SHARED.defaults();
      let lastAppliedState = SHARED.defaults();
      let pending = false;
      let lastApplicationError = null;
      let removePresence = null;
      const unregisterCommands = [];

      let controller = null;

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

      function announcePresence() {
        if (closed) return;
        try {
          if (typeof Puppet.announce !== "function" ||
              typeof Puppet.getPuppeteers !== "function") return;
          const peers = Puppet.getPuppeteers();
          if (!Array.isArray(peers)) return;
          for (const peer of peers) {
            if (!peer || peer.id == null) continue;
            try { Puppet.announce({}, peer.id); } catch (error) { /* per-peer best effort */ }
          }
        } catch (error) {
          console.warn("[Puppet Client Puppet Size] Presence announcement failed:", error);
        }
      }

      // Keep existing verified imposed records aligned with wardrobe-origin
      // changes so reconnect restore cannot overwrite the worn item with stale
      // state, and so a removed item is not re-applied on next login.
      function persistAdoptedState(next, removed) {
        try {
          const store = ROOT.PuppetClientAccountStore;
          const Controls = ROOT.PuppetClientControls;
          if (!store || !Controls || typeof Controls.imposedRelationshipFor !== "function") return;
          if (typeof store.getImposedControls !== "function" ||
              typeof store.saveImposedControl !== "function") return;
          const own = store.memberNumber == null ? "" : String(store.memberNumber);
          if (!own) return;
          const all = store.getImposedControls();
          if (!all || typeof all !== "object") return;
          const adopted = SHARED.sanitise(next);
          const payload = removed ? SHARED.defaults() : SHARED.clone(adopted);
          const enabled = !removed && (adopted.adjustmentCm !== 0 || adopted.lockEnabled === true);
          for (const [puppeteerId, records] of Object.entries(all)) {
            if (!records || typeof records !== "object") continue;
            const record = records[SHARED.CONTROL_ID];
            if (!record || typeof record !== "object") continue;
            const relation = Controls.imposedRelationshipFor(store, puppeteerId, own);
            if (!relation || relation.ok !== true ||
                relation.relationshipId !== record.relationshipId ||
                String(record.puppetAccountId) !== own ||
                String(record.puppeteerAccountId) !== String(puppeteerId)) continue;
            const now = Date.now();
            const revision = (Number(record.revision) || 0) + 1;
            const nextRecord = {
              ...record,
              revision,
              updatedAt: now,
              updatedBy: own,
              payload: SHARED.clone(payload),
              enabled,
              status: enabled ? "active" : "disabled",
              applied: enabled,
              appliedAt: enabled ? now : null,
              lastError: null,
              operationId: ("adopt-" + String(now) + "-" + String(revision)).slice(0, 200)
            };
            try { store.saveImposedControl(nextRecord); }
            catch (error) { /* best effort persistence */ }
          }
        } catch (error) {
          console.warn("[Puppet Client Puppet Size] Adopted state could not be saved:", error);
        }
      }

      function handleExternalAppearanceChange(change) {
        if (closed || !change || typeof change !== "object") return;
        if (change.external !== true || change.enforced === true) return;
        const next = SHARED.normalise({
          adjustmentCm: change.removed === true ? 0 : change.state && change.state.adjustmentCm,
          lockEnabled: false
        });
        if (!next) return;
        if (sameState(state, next)) return;
        state = next;
        lastAppliedState = SHARED.clone(next);
        lastApplicationError = null;
        persistAdoptedState(next, change.removed === true);
        announcePresence();
      }

      controller = BC.create({
        modApi,
        onPlayerAppearanceChange: handleExternalAppearanceChange
      });
      if (!controller ||
          typeof controller.apply !== "function" ||
          typeof controller.clear !== "function" ||
          typeof controller.snapshot !== "function" ||
          typeof controller.destroy !== "function") {
        throw new Error("Puppet Size Bondage Club helper did not return a valid controller.");
      }

      // One canonical snapshot. `effective*` is the selected adjustment on the
      // current native baseline; `applied*` describes what BC is rendering now.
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
        const appliedHeightCm = SHARED.effectiveHeightCm({
          ratio: appliedRatio,
          nativeCm: native.cm,
          forceFullHeight: bc.forceFullHeight === true,
          baseRatio: size.baseRatio
        });
        const applied = supported && bc.applied === true;
        const synchronised = applied && bc.synchronised === true;

        let applicationStatus = "idle";
        if (pending) applicationStatus = "pending";
        else if (!supported) applicationStatus = "unavailable";
        else if (lastApplicationError) applicationStatus = "error";
        else if (applied) applicationStatus = "applied";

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
          localItem,
          wornAssetName: typeof bc.wornAssetName === "string" ? bc.wornAssetName : null,
          wornAdjustmentCm: finiteNumber(bc.wornAdjustmentCm, null)
        };
      }

      // Apply atomically through the adapter (which performs its own rollback on
      // failure). Identical confirmed state is a no-op; a lock toggle on the
      // already-worn asset is handled by the adapter without writes/refreshes.
      function applyState(next, options) {
        const candidate = SHARED.normalise(next);
        if (!candidate) throw new TypeError("Puppet Size settings are invalid.");
        const force = !!(options && options.force === true);
        if (!force && sameState(state, candidate) && sameState(lastAppliedState, candidate)) {
          const existing = snapshot();
          if (existing.applied === true && existing.assetsAvailable === true) {
            lastApplicationError = null;
            return existing;
          }
        }
        pending = true;
        try {
          controller.apply(candidate);
          state = candidate;
          lastAppliedState = SHARED.clone(candidate);
          lastApplicationError = null;
        } catch (error) {
          lastApplicationError = String(error && error.message ? error.message : error).slice(0, 240);
          throw error;
        } finally {
          pending = false;
        }
        return snapshot();
      }

      function clearState() {
        pending = true;
        try {
          controller.clear();
          state = SHARED.defaults();
          lastAppliedState = SHARED.defaults();
          lastApplicationError = null;
        } catch (error) {
          lastApplicationError = String(error && error.message ? error.message : error).slice(0, 240);
          throw error;
        } finally {
          pending = false;
        }
        return snapshot();
      }

      // Reconcile once at startup from the actual worn item. Never delete it;
      // Puppet-Core restore later replays an enabled lock record over this.
      function adoptInitialWorn() {
        try {
          const initial = controller.snapshot();
          if (!initial || initial.assetsAvailable !== true) return;
          const wornCm = finiteNumber(initial.wornAdjustmentCm, null);
          if (wornCm === null) return;
          const adopted = SHARED.normalise({ adjustmentCm: wornCm, lockEnabled: false });
          if (!adopted) return;
          controller.apply(adopted);
          state = adopted;
          lastAppliedState = SHARED.clone(adopted);
          lastApplicationError = null;
        } catch (error) {
          lastApplicationError = String(error && error.message ? error.message : error).slice(0, 240);
        }
      }

      // Event-driven reconciliation for explicit get (panel open): re-arm the
      // receiver hook, enforce a missing locked item once, or adopt an external
      // wardrobe change that happened while the observer was unavailable.
      function reconcileFromSnapshot() {
        try {
          const before = controller.snapshot();
          if (!before || before.assetsAvailable !== true) return;
          if (before.hookActive !== true) {
            controller.apply(state);
            lastAppliedState = SHARED.clone(state);
            lastApplicationError = null;
            return;
          }
          if (before.applied === true) lastApplicationError = null;
          const wornCm = finiteNumber(before.wornAdjustmentCm, null);
          if (state.lockEnabled === true) {
            if (before.applied !== true) {
              controller.apply(state);
              lastAppliedState = SHARED.clone(state);
              lastApplicationError = null;
            }
            return;
          }
          if (wornCm !== null) {
            if (wornCm !== state.adjustmentCm) {
              const next = SHARED.normalise({ adjustmentCm: wornCm, lockEnabled: false });
              if (next) {
                controller.apply(next);
                state = next;
                lastAppliedState = SHARED.clone(next);
                lastApplicationError = null;
                persistAdoptedState(next, false);
              }
            }
            return;
          }
          if (state.adjustmentCm !== 0 || lastAppliedState.adjustmentCm !== 0) {
            state = SHARED.defaults();
            lastAppliedState = SHARED.defaults();
            lastApplicationError = null;
            persistAdoptedState(state, true);
          }
        } catch (error) {
          lastApplicationError = String(error && error.message ? error.message : error).slice(0, 240);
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
          clearState();
          return snapshot();
        }, {
          controlId: SHARED.CONTROL_ID,
          action: "clear"
        }));

        unregisterCommands.push(Puppet.registerCommand(SHARED.COMMANDS.get, () => {
          if (closed) throw new Error("Puppet Size is unavailable.");
          reconcileFromSnapshot();
          return snapshot();
        }, {
          controlId: SHARED.CONTROL_ID,
          action: "get"
        }));

        if (typeof Puppet.registerPresenceProvider === "function") {
          const remove = Puppet.registerPresenceProvider(() => ({ puppetSize: snapshot() }));
          if (typeof remove === "function") removePresence = remove;
        }

        adoptInitialWorn();
      } catch (error) {
        cleanup();
        throw error;
      }

      return cleanup;
    }
  });

  console.info("[Puppet Client Puppet Size] Puppet executor registered.");
})();
