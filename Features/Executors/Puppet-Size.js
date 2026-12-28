/* Puppet Client Puppet Size executor.
 * State owner for the puppetSize.set / puppetSize.clear / puppetSize.get
 * commands. The selected Bondage Club appearance item is the source of truth:
 * this executor only keeps the logical { adjustmentCm, lockEnabled } control
 * state, asks the Bondage Club adapter to equip/remove the matching height
 * asset in Echo Clothing Ext's shared Height Adjustment group (额外身高_Luzi)
 * and publishes one canonical snapshot for the panel and puppeteer presence.
 *
 * - set: equips the selected asset (all 24 values, including the neutral 0 cm
 *   item 身高0cm); an explicit set replaces any group occupant, including
 *   Echo's non-height tools. An independent lock toggle on the already-worn
 *   asset writes nothing.
 * - clear: Reset equips the neutral 0 cm item and unlocks; when the wardrobe
 *   assets are unavailable it removes only a recognized height item and never
 *   touches Echo's non-height tools (缩小地上, 缩小浮空).
 * - get: reconciles hooks, a locked target and unlocked wardrobe-origin
 *   changes before returning the snapshot.
 * - Startup adopts a worn recognized height item with the lock off and never
 *   deletes or rewrites it; a non-height occupant or empty slot stays neutral.
 *   Unlocked external changes are adopted into state, verified imposed records
 *   and presence. No timers or polling exist.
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
      typeof SHARED.defaultState !== "function" ||
      typeof SHARED.normaliseState !== "function" ||
      typeof SHARED.sanitiseState !== "function" ||
      typeof SHARED.assetForAdjustment !== "function" ||
      !SHARED.COMMANDS ||
      typeof SHARED.COMMANDS.set !== "string" ||
      typeof SHARED.COMMANDS.clear !== "string" ||
      typeof SHARED.COMMANDS.get !== "string") {
    console.error("[Puppet Client Puppet Size] Shared model is unavailable.");
    return;
  }

  const CONTROL_ID = typeof SHARED.CONTROL_ID === "string" && SHARED.CONTROL_ID
    ? SHARED.CONTROL_ID : "puppet-size";
  const COMMAND_SET = SHARED.COMMANDS.set;
  const COMMAND_CLEAR = SHARED.COMMANDS.clear;
  const COMMAND_GET = SHARED.COMMANDS.get;
  const UNAVAILABLE_MESSAGE = "Puppet Size is unavailable.";

  ROOT.PuppetClientPuppetFeatures.registerModule({
    id: "puppet-size",

    register(Puppet) {
      if (!Puppet || typeof Puppet.registerCommand !== "function") {
        throw new Error("A valid Puppet Client PUPPET puppet is required.");
      }
      if (!BC || typeof BC.create !== "function") {
        throw new Error("Puppet Size Bondage Club helper is unavailable.");
      }

      let closed = false;
      let controller = null;
      let removePresence = null;
      const unregisterCommands = [];
      let state = neutralState();

      function cloneState(value) {
        const normal = SHARED.sanitiseState(value);
        return {
          adjustmentCm: normal.adjustmentCm,
          lockEnabled: normal.lockEnabled === true
        };
      }

      function neutralState() {
        return cloneState(SHARED.defaultState());
      }

      function sameState(a, b) {
        const left = SHARED.sanitiseState(a);
        const right = SHARED.sanitiseState(b);
        return left.adjustmentCm === right.adjustmentCm &&
          (left.lockEnabled === true) === (right.lockEnabled === true);
      }

      function finiteNumber(value) {
        return typeof value === "number" && Number.isFinite(value) ? value : null;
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

      // Keep verified, ENABLED imposed records aligned with unlocked
      // wardrobe-origin changes so reconnect restore cannot overwrite the worn
      // item with stale state, and so a removed item is not re-applied on the
      // next login. Disabled records (puppeteer Reset/stop) are never
      // resurrected, and a record whose saved payload still locks the height is
      // left to Puppet-Core restore instead of being overwritten here.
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
          const adopted = cloneState(next);
          const payload = removed ? neutralState() : cloneState(adopted);
          const active = typeof SHARED.isActiveState === "function"
            ? SHARED.isActiveState(adopted) === true
            : (adopted.adjustmentCm !== 0 || adopted.lockEnabled === true);
          const enabled = !removed && active;
          for (const [puppeteerId, records] of Object.entries(all)) {
            if (!records || typeof records !== "object") continue;
            const record = records[CONTROL_ID];
            if (!record || typeof record !== "object") continue;
            if (record.enabled !== true) continue;
            if (record.payload && record.payload.lockEnabled === true) continue;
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
              payload,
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

      // Unlocked wardrobe-origin change: adopt it into the logical state. When
      // locked the adapter restores the target asset itself and never calls
      // this path, so a locked selection cannot be overwritten from here.
      function adoptExternalChange(change) {
        if (closed || !change || typeof change !== "object") return false;
        if (state.lockEnabled === true) return false;
        const selected = change.kind === "selected" && change.known === true;
        const next = SHARED.normaliseState(selected
          ? { adjustmentCm: change.adjustmentCm, lockEnabled: false }
          : { adjustmentCm: SHARED.NEUTRAL_CM, lockEnabled: false });
        if (!next) return false;
        if (sameState(state, next)) return false;
        state = cloneState(next);
        persistAdoptedState(next, !selected);
        announcePresence();
        return true;
      }

      function applyFailure(result, fallback) {
        const message = result && typeof result.error === "string" && result.error.trim()
          ? result.error.trim() : fallback;
        return new Error(message);
      }

      function availabilityError(bc) {
        const reason = typeof bc.assetsReason === "string" && bc.assetsReason.trim()
          ? bc.assetsReason.trim() : "";
        if (bc.assetsAvailable !== true) {
          return new Error(reason || "Height Adjustment assets are unavailable.");
        }
        return new Error(reason || "Puppet Size is unavailable.");
      }

      function snapshot() {
        let bc = {};
        try {
          bc = controller && typeof controller.read === "function" ? controller.read() || {} : {};
        } catch (error) {
          bc = {};
        }
        const entry = SHARED.assetForAdjustment(state.adjustmentCm);
        const assetName = entry && typeof entry.assetName === "string" && entry.assetName
          ? entry.assetName : null;
        const wornAssetName = typeof bc.wornAssetName === "string" && bc.wornAssetName
          ? bc.wornAssetName : null;
        const wornAdjustmentCm = finiteNumber(bc.wornAdjustmentCm);
        const known = bc.known === true;
        const equipped = !!(assetName && known && wornAssetName === assetName);
        const assetsAvailable = bc.assetsAvailable === true;
        const hookActive = bc.hookActive === true;
        const supported = assetsAvailable &&
          (typeof bc.supported === "boolean" ? bc.supported === true : hookActive);
        const assetsReason = typeof bc.assetsReason === "string" && bc.assetsReason.trim()
          ? bc.assetsReason.trim().slice(0, 240) : null;
        let applicationStatus = "not-applied";
        if (!supported) applicationStatus = "unavailable";
        else if (equipped) applicationStatus = "applied";
        return {
          adjustmentCm: state.adjustmentCm,
          lockEnabled: state.lockEnabled === true,
          assetName,
          equipped,
          applied: equipped,
          wornAssetName,
          wornAdjustmentCm,
          hasForeignItem: bc.hasForeignItem === true,
          assetsAvailable,
          assetsReason,
          supported,
          hookActive,
          applicationStatus
        };
      }

      function applyState(payload) {
        const candidate = SHARED.normaliseState(payload);
        if (!candidate) throw new TypeError("Puppet Size settings are invalid.");
        let bc = {};
        try { bc = controller.read() || {}; } catch (error) { bc = {}; }
        if (bc.assetsAvailable !== true || bc.supported === false) {
          throw availabilityError(bc);
        }
        const before = cloneState(state);
        const result = controller.equip(candidate.adjustmentCm);
        if (!result || result.ok !== true) {
          throw applyFailure(result, "Puppet Size could not be applied.");
        }
        state = cloneState(candidate);
        if (result.changed === true || !sameState(before, candidate)) announcePresence();
        return snapshot();
      }

      // Reset returns to the neutral 0 cm item (身高0cm) and unlocks. If the
      // wardrobe assets are unavailable, removing only a recognized height item
      // is the safe cleanup path (Echo's non-height tools are never touched).
      function resetState() {
        const before = cloneState(state);
        let bc = {};
        try { bc = controller.read() || {}; } catch (error) { bc = {}; }
        let result = null;
        if (bc.assetsAvailable === true) {
          result = controller.equip(SHARED.NEUTRAL_CM);
          if (!result || result.ok !== true) {
            throw applyFailure(result, "Puppet Size could not be reset.");
          }
        } else {
          result = controller.remove();
          if (!result || result.ok !== true) {
            throw applyFailure(result, "Puppet Size could not be reset.");
          }
        }
        state = neutralState();
        if (result.changed === true || !sameState(before, state)) announcePresence();
        return snapshot();
      }

      // Event-driven reconciliation for explicit get (panel open): re-arm the
      // hooks, enforce a missing locked target once (the adapter replaces any
      // group occupant, including Echo's non-height tools), or adopt an external
      // wardrobe change that happened while the observer was unavailable.
      function reconcile() {
        let bc = {};
        try { bc = controller.read() || {}; } catch (error) { return; }
        if (bc.hookActive !== true && typeof controller.installHooks === "function") {
          try { controller.installHooks(); } catch (error) { /* best effort */ }
          try { bc = controller.read() || {}; } catch (error) { return; }
        }
        if (state.lockEnabled === true) {
          const entry = SHARED.assetForAdjustment(state.adjustmentCm);
          const targetName = entry && entry.assetName ? entry.assetName : null;
          const matches = !!(targetName && bc.known === true && bc.wornAssetName === targetName);
          if (targetName && !matches && bc.assetsAvailable === true) {
            try {
              const result = controller.equip(state.adjustmentCm);
              if (result && result.ok === true && result.changed === true) announcePresence();
            } catch (error) { /* ignore, snapshot reports actual state */ }
          }
          return;
        }
        if (bc.known === true && bc.wornAssetName && finiteNumber(bc.wornAdjustmentCm) !== null) {
          if (bc.wornAdjustmentCm !== state.adjustmentCm) {
            adoptExternalChange({
              kind: "selected",
              assetName: bc.wornAssetName,
              adjustmentCm: bc.wornAdjustmentCm,
              known: true
            });
          }
          return;
        }
        if (state.adjustmentCm !== 0) {
          adoptExternalChange({
            kind: bc.hasForeignItem === true ? "unknown" : "removed",
            assetName: bc.wornAssetName || null,
            adjustmentCm: null,
            known: false
          });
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
          try { if (typeof remove === "function") remove(); }
          catch (error) {
            console.error("[Puppet Client Puppet Size] Command cleanup failed:", error);
          }
        }
      }

      function cleanup() {
        if (closed) return;
        closed = true;
        unregisterAll();
        if (controller && typeof controller.destroy === "function") {
          try { controller.destroy(); }
          catch (error) {
            console.error("[Puppet Client Puppet Size] Controller cleanup failed:", error);
          }
        }
        controller = null;
        state = neutralState();
      }

      let modApi = null;
      try {
        modApi = ROOT.PuppetClientModSDK && ROOT.PuppetClientModSDK.api;
      } catch (error) { modApi = null; }

      controller = BC.create({
        modApi,
        wardrobe: ROOT.PuppetClientPuppetSizeWardrobe || null,
        getPolicy: () => ({
          adjustmentCm: state.adjustmentCm,
          lockEnabled: state.lockEnabled === true
        }),
        onExternalChange: change => {
          if (closed) return;
          adoptExternalChange(change);
        }
      });
      if (!controller ||
          typeof controller.read !== "function" ||
          typeof controller.equip !== "function" ||
          typeof controller.remove !== "function" ||
          typeof controller.destroy !== "function") {
        throw new Error("Puppet Size Bondage Club helper did not return a valid controller.");
      }

      // Adopt any worn recognized height asset once at startup, with the lock
      // off. This only seeds the in-memory logical state: never delete or
      // rewrite the item, and never rewrite imposed records here, because
      // Puppet-Core restorePersistedCommands() runs immediately after module
      // installation and must replay any enabled imposed record (including a
      // saved lock) from its original payload. A non-height Echo occupant or an
      // empty slot stays neutral.
      try {
        const initial = controller.read();
        if (initial && initial.known === true) {
          const adopted = SHARED.normaliseState({
            adjustmentCm: initial.wornAdjustmentCm,
            lockEnabled: false
          });
          if (adopted) state = cloneState(adopted);
        }
      } catch (error) {
        console.warn("[Puppet Client Puppet Size] Initial wardrobe read failed:", error);
      }

      try {
        unregisterCommands.push(Puppet.registerCommand(COMMAND_SET, payload => {
          if (closed) throw new Error(UNAVAILABLE_MESSAGE);
          return applyState(payload);
        }, {
          controlId: CONTROL_ID,
          action: "set",
          defaultPayload: neutralState()
        }));

        unregisterCommands.push(Puppet.registerCommand(COMMAND_CLEAR, () => {
          if (closed) throw new Error(UNAVAILABLE_MESSAGE);
          return resetState();
        }, {
          controlId: CONTROL_ID,
          action: "clear"
        }));

        unregisterCommands.push(Puppet.registerCommand(COMMAND_GET, () => {
          if (closed) throw new Error(UNAVAILABLE_MESSAGE);
          reconcile();
          return snapshot();
        }, {
          controlId: CONTROL_ID,
          action: "get"
        }));

        if (typeof Puppet.registerPresenceProvider === "function") {
          const remove = Puppet.registerPresenceProvider(() => ({ puppetSize: snapshot() }));
          if (typeof remove === "function") removePresence = remove;
        }
      } catch (error) {
        cleanup();
        throw error;
      }

      return cleanup;
    }
  });

  console.info("[Puppet Client Puppet Size] Puppet executor registered.");
})();
