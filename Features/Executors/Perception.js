/* Puppet Client Perception executor.
 * Owns the perception control state, independent clothing / restraint
 * snapshots and the local-only presentation lifecycle:
 *   - perception.set / perception.clear / perception.get commands
 *     (controlId "perception"; only the two independent options are stored).
 *   - While Perception is active, blocked Leave Room / Wardrobe-Change Clothes
 *     (BC Dress) / Kneel top-menu buttons keep their normal white local
 *     appearance through a presentation-only controller. Real restrictions
 *     and their disabled state remain untouched.
 *   - While Restraint Perception is active, the restraint/tie status indicator
 *     is hidden locally for room characters and restraint-related audio from
 *     remote Action changes to the Puppet is suppressed through narrow,
 *     chained hooks owned by the indicators and audio controllers.
 *   - Snapshots are captured on a false -> true transition only and are never
 *     overwritten by later remote changes or repeated set commands. Disabling
 *     one option releases only that option's snapshot(s).
 *   - Presentation renders a local shadow of the Puppet's own character while
 *     the real Player.Appearance / ActivePose / PoseMapping and server state
 *     remain untouched. Chat filtering uses BC's message handler pipeline.
 *   - Snapshot lifecycle:
 *       * Enable while already changed or restrained: captures the currently
 *         visible real character as the frozen reference.
 *       * Disable: releases that option's snapshot; the real character is
 *         visible on the next draw immediately. Clearing releases everything.
 *       * Room transition (ChatRoomLeave / ChatRoomSync): stale snapshots are
 *         released immediately (the real character shows while the options
 *         stay saved). Fresh snapshots are captured from the next
 *         CharacterRefresh(Player), or when ChatRoomSync resolves (BC skips
 *         that refresh when the Puppet's character data is unchanged). A
 *         failed sync (ChatRoomData not set) stays released.
 *       * Reconnect / character reload / runtime teardown: cleanup removes
 *         commands, hooks, the chat handler and the shadow; Puppet-Core
 *         restore invokes perception.set with the persisted payload on the
 *         new runtime, which captures fresh snapshots from the current state.
 *       * If the Puppet is enabling while Player is not loaded yet, no empty
 *         snapshot is stored; a lightweight CharacterRefresh(Player) listener
 *         is installed only while active snapshots are missing and removed as
 *         soon as the fresh snapshots have been captured.
 *   - Performance: event-driven only. No timers, polling, mutation observers,
 *     DOM scans, storage writes, serialization on render, or extra network
 *     messages. Room lifecycle hooks and the draw/chat interception exist
 *     only while the feature is active; disabled Perception has zero idle
 *     overhead.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const FEATURES = ROOT.PuppetClientPuppetFeatures || null;
  const SHARED = ROOT.PuppetClientPerceptionShared || null;

  if (!FEATURES) {
    console.error("[Puppet Client Perception] Puppet composer is unavailable.");
    return;
  }
  if (!SHARED) {
    console.error("[Puppet Client Perception] Shared model is unavailable.");
    return;
  }

  function emptySnapshots() {
    return { clothing: null, restraints: null, pose: null };
  }

  function errorDetail(error) {
    return String(error && error.message ? error.message : error || "Unknown error.");
  }

  ROOT.PuppetClientPuppetFeatures.registerModule({
    id: "perception",

    register(Puppet) {
      if (!Puppet || typeof Puppet.registerCommand !== "function") {
        throw new Error("A valid Puppet Client PUPPET puppet is required.");
      }

      const modApi = ROOT.PuppetClientModSDK && ROOT.PuppetClientModSDK.api;
      if (!modApi || typeof modApi.hookFunction !== "function") {
        throw new Error("Puppet Client Mod SDK is unavailable; Perception hooks cannot be installed.");
      }

      const CLOTHING = ROOT.PuppetClientPerceptionClothing || null;
      const RESTRAINT = ROOT.PuppetClientPerceptionRestraint || null;
      const POSE = ROOT.PuppetClientPerceptionPose || null;
      const PRESENTATION = ROOT.PuppetClientPerceptionPresentation || null;
      const BUTTONS = ROOT.PuppetClientPerceptionButtons || null;
      const INDICATORS = ROOT.PuppetClientPerceptionIndicators || null;
      const AUDIO = ROOT.PuppetClientPerceptionAudio || null;
      const CHAT = ROOT.PuppetClientPerceptionChat || null;

      if (!CLOTHING || typeof CLOTHING.capture !== "function") {
        throw new Error("Perception clothing helpers are unavailable.");
      }
      if (!RESTRAINT || typeof RESTRAINT.capture !== "function") {
        throw new Error("Perception restraint helpers are unavailable.");
      }
      if (!POSE || typeof POSE.capture !== "function") {
        throw new Error("Perception pose helpers are unavailable.");
      }
      if (!PRESENTATION || typeof PRESENTATION.create !== "function") {
        throw new Error("Perception presentation layer is unavailable.");
      }
      if (!BUTTONS || typeof BUTTONS.create !== "function") {
        throw new Error("Perception blocked-button presentation is unavailable.");
      }
      if (!INDICATORS || typeof INDICATORS.create !== "function") {
        throw new Error("Perception indicator suppression is unavailable.");
      }
      if (!AUDIO || typeof AUDIO.create !== "function") {
        throw new Error("Perception audio suppression is unavailable.");
      }
      if (!CHAT || typeof CHAT.create !== "function") {
        throw new Error("Perception chat filter is unavailable.");
      }

      let closed = false;
      let state = SHARED.defaults();
      let snapshots = emptySnapshots();
      let pendingRoomReset = false;
      let roomHookRemovers = [];
      let recaptureHookRemover = null;
      let renderer = null;
      let buttons = null;
      let indicators = null;
      let audio = null;
      let chat = null;
      const unregisterCommands = [];

      function getPlayer() {
        const player = ROOT.Player;
        return player && typeof player === "object" ? player : null;
      }

      function updateRoomHooks() {
        if (!SHARED.isActive(state)) {
          removeRoomHooks();
          return;
        }
        if (roomHookRemovers.length > 0) return;
        const installed = [];
        const addHook = (path, callback) => {
          const remove = modApi.hookFunction(path, 0, callback);
          if (typeof remove !== "function") {
            throw new Error("The hook for " + path + " did not return a cleanup function.");
          }
          installed.push(remove);
        };
        try {
          addHook("ChatRoomLeave", (args, next) => {
            releaseForRoomTransition();
            return next(args);
          });
          addHook("ChatRoomSync", (args, next) => {
            releaseForRoomTransition();
            const result = next(args);
            // BC ChatRoomSync is async. When the Puppet's character data is
            // unchanged, CharacterLoadOnline skips CharacterRefresh(Player),
            // so recapture after the sync resolves as well as on refresh.
            if (result && typeof result.then === "function") {
              return result.then(value => {
                finalizeRoomSync();
                return value;
              });
            }
            finalizeRoomSync();
            return result;
          });
        } catch (error) {
          while (installed.length) {
            const remove = installed.pop();
            try { remove(); } catch (_) {}
          }
          throw error;
        }
        roomHookRemovers = installed;
      }

      function removeRoomHooks() {
        while (roomHookRemovers.length) {
          const remove = roomHookRemovers.pop();
          try { remove(); } catch (error) {
            console.warn("[Puppet Client Perception] Room lifecycle hook cleanup failed:", error);
          }
        }
      }

      function removeRecaptureHook() {
        if (!recaptureHookRemover) return;
        const remove = recaptureHookRemover;
        recaptureHookRemover = null;
        try { remove(); } catch (error) {
          console.warn("[Puppet Client Perception] Recapture hook cleanup failed:", error);
        }
      }

      function needsRecapture() {
        if (closed || !SHARED.isActive(state)) return false;
        if (pendingRoomReset) return true;
        return !SHARED.hasActiveIllusion(state, snapshots);
      }

      // While an active option has no snapshots yet (for example a room
      // transition or a Puppet that was not loaded at enable time), the
      // presentation hooks are intentionally inactive. This narrow listener
      // exists only for that gap and is removed as soon as capture succeeds,
      // so it never overlaps the presentation layer's own refresh hook.
      function updateRecaptureHook() {
        if (!needsRecapture()) {
          removeRecaptureHook();
          return;
        }
        if (recaptureHookRemover) return;
        const remove = modApi.hookFunction("CharacterRefresh", 0, (args, next) => {
          const result = next(args);
          try {
            if (closed || !SHARED.isActive(state)) return result;
            const player = getPlayer();
            const character = Array.isArray(args) ? args[0] : null;
            if (player && character === player) handleRealRefresh();
          } catch (error) {
            console.warn("[Puppet Client Perception] Snapshot recapture failed:", error);
          }
          return result;
        });
        if (typeof remove !== "function") {
          throw new Error("The hook for CharacterRefresh did not return a cleanup function.");
        }
        recaptureHookRemover = remove;
      }

      function applyRuntime() {
        if (SHARED.isActive(state)) updateRoomHooks();
        else removeRoomHooks();
        removeRecaptureHook();
        renderer.apply({ state, snapshots });
        buttons.apply(SHARED.isActive(state));
        indicators.apply(SHARED.isRestraintActive(state));
        audio.apply(SHARED.isRestraintActive(state));
        updateRecaptureHook();
      }

      function releaseSnapshots() {
        snapshots = emptySnapshots();
      }

      function releaseForRoomTransition() {
        if (closed || !SHARED.isActive(state)) return;
        // Leave -> Sync often happens back-to-back: do not tear down and
        // reinstall the temporary recapture listener when already released.
        if (pendingRoomReset && !SHARED.hasActiveIllusion(state, snapshots) && recaptureHookRemover) return;
        pendingRoomReset = true;
        releaseSnapshots();
        try {
          applyRuntime();
        } catch (error) {
          console.warn("[Puppet Client Perception] Room transition presentation update failed:", error);
        }
      }

      // BC exposes ChatRoomData as a top-level lexical binding. When it is
      // available, only re-arm after a sync that actually entered a room; a
      // failed/duplicate sync leaves ChatRoomData null and stays released.
      function roomSyncSucceeded() {
        try {
          if (ROOT && Object.prototype.hasOwnProperty.call(ROOT, "ChatRoomData")) {
            return !!ROOT.ChatRoomData;
          }
        } catch (_) {}
        try {
          if (typeof ChatRoomData !== "undefined") return !!ChatRoomData;
        } catch (_) {}
        return true;
      }

      function finalizeRoomSync() {
        if (closed || !SHARED.isActive(state) || !pendingRoomReset) return;
        if (!roomSyncSucceeded()) return;
        try {
          handleRealRefresh();
        } catch (error) {
          console.warn("[Puppet Client Perception] Room sync snapshot recapture failed:", error);
        }
      }

      function captureMissing(player) {
        const next = {
          clothing: snapshots.clothing,
          restraints: snapshots.restraints,
          pose: snapshots.pose
        };
        if (state.clothing && !Array.isArray(next.clothing)) {
          next.clothing = CLOTHING.capture(player);
        }
        if (state.restraints) {
          if (!Array.isArray(next.restraints)) next.restraints = RESTRAINT.capture(player);
          if (!next.pose) next.pose = POSE.capture(player);
        }
        return next;
      }

      function handleRealRefresh() {
        if (closed || !SHARED.isActive(state)) return;
        if (!pendingRoomReset && SHARED.hasActiveIllusion(state, snapshots)) return;
        const player = getPlayer();
        if (!player) return;
        const previousSnapshots = snapshots;
        const previousPending = pendingRoomReset;
        const nextSnapshots = captureMissing(player);
        pendingRoomReset = false;
        snapshots = nextSnapshots;
        if (!SHARED.hasActiveIllusion(state, snapshots)) return;
        try {
          applyRuntime();
        } catch (error) {
          snapshots = previousSnapshots;
          pendingRoomReset = previousPending;
          try { applyRuntime(); } catch (_) {}
          throw error;
        }
      }

      // Applies a validated state. Enable transitions capture fresh snapshots;
      // repeated set calls keep the existing frozen snapshots.
      function applyState(next) {
        const previousState = state;
        const previousSnapshots = snapshots;
        const previousPending = pendingRoomReset;
        const player = getPlayer();
        const nextSnapshots = {
          clothing: snapshots.clothing,
          restraints: snapshots.restraints,
          pose: snapshots.pose
        };

        if (next.clothing && previousState.clothing !== true) {
          nextSnapshots.clothing = player ? CLOTHING.capture(player) : null;
        }
        if (!next.clothing) nextSnapshots.clothing = null;

        if (next.restraints && previousState.restraints !== true) {
          nextSnapshots.restraints = player ? RESTRAINT.capture(player) : null;
          nextSnapshots.pose = player ? POSE.capture(player) : null;
        }
        if (!next.restraints) {
          nextSnapshots.restraints = null;
          nextSnapshots.pose = null;
        }

        // Cover an option whose snapshot is still missing (for example a
        // retry after Player was unavailable) without replacing valid ones.
        if (player) {
          if (next.clothing && !Array.isArray(nextSnapshots.clothing)) {
            nextSnapshots.clothing = CLOTHING.capture(player);
          }
          if (next.restraints && !Array.isArray(nextSnapshots.restraints)) {
            nextSnapshots.restraints = RESTRAINT.capture(player);
            if (!nextSnapshots.pose) nextSnapshots.pose = POSE.capture(player);
          }
        }

        let nextPending = previousPending && SHARED.isActive(next);
        if (nextPending && SHARED.hasActiveIllusion(next, nextSnapshots)) nextPending = false;

        state = next;
        snapshots = nextSnapshots;
        pendingRoomReset = nextPending;

        try {
          applyRuntime();
          chat.apply(state);
        } catch (error) {
          state = previousState;
          snapshots = previousSnapshots;
          pendingRoomReset = previousPending;
          try { applyRuntime(); } catch (rollbackError) {
            console.error("[Puppet Client Perception] Presentation rollback failed:", rollbackError);
          }
          try { chat.apply(state); } catch (rollbackError) {
            console.error("[Puppet Client Perception] Chat rollback failed:", rollbackError);
          }
          throw error;
        }
      }

      function unregisterAll() {
        while (unregisterCommands.length) {
          const remove = unregisterCommands.pop();
          try { remove?.(); } catch (error) {
            console.error("[Puppet Client Perception] Command cleanup failed:", error);
          }
        }
      }

      function cleanup() {
        if (closed) return;
        closed = true;
        unregisterAll();
        removeRecaptureHook();
        removeRoomHooks();
                try {
          renderer?.destroy?.();
        } catch (error) {
          console.error("[Puppet Client Perception] Presentation cleanup failed:", error);
        }
        try {
          buttons?.destroy?.();
        } catch (error) {
          console.error("[Puppet Client Perception] Button presentation cleanup failed:", error);
        }
        try {
          indicators?.destroy?.();
        } catch (error) {
          console.error("[Puppet Client Perception] Indicator suppression cleanup failed:", error);
        }
        try {
          audio?.destroy?.();
        } catch (error) {
          console.error("[Puppet Client Perception] Audio suppression cleanup failed:", error);
        }
        try {
          chat?.destroy?.();
        } catch (error) {
          console.error("[Puppet Client Perception] Chat filter cleanup failed:", error);
        }
        renderer = null;
        buttons = null;
        indicators = null;
        audio = null;
        chat = null;
        pendingRoomReset = false;
        releaseSnapshots();
        state = SHARED.defaults();
      }

      try {
        renderer = PRESENTATION.create({
          modApi,
          root: ROOT,
          onRealRefresh: handleRealRefresh
        });
        if (!renderer || typeof renderer.apply !== "function" ||
            typeof renderer.destroy !== "function") {
          throw new Error("Perception presentation layer did not return apply/destroy.");
        }
        buttons = BUTTONS.create({ modApi, root: ROOT });
        if (!buttons || typeof buttons.apply !== "function" ||
            typeof buttons.destroy !== "function") {
          throw new Error("Perception blocked-button presentation did not return apply/destroy.");
        }
        indicators = INDICATORS.create({ modApi, root: ROOT });
        if (!indicators || typeof indicators.apply !== "function" ||
            typeof indicators.destroy !== "function") {
          throw new Error("Perception indicator suppression did not return apply/destroy.");
        }
        audio = AUDIO.create({ modApi, root: ROOT });
        if (!audio || typeof audio.apply !== "function" ||
            typeof audio.destroy !== "function") {
          throw new Error("Perception audio suppression did not return apply/destroy.");
        }
        chat = CHAT.create({ root: ROOT });
        if (!chat || typeof chat.apply !== "function" ||
            typeof chat.destroy !== "function") {
          throw new Error("Perception chat filter did not return apply/destroy.");
        }

        unregisterCommands.push(Puppet.registerCommand("perception.set", payload => {
          if (closed) throw new Error("Perception is unavailable.");
          const next = SHARED.normalise(payload);
          if (!next) throw new TypeError("Perception settings are invalid.");
          applyState(next);
          return SHARED.clone(state);
        }, {
          controlId: SHARED.CONTROL_ID,
          action: "set",
          defaultPayload: SHARED.defaults()
        }));

        unregisterCommands.push(Puppet.registerCommand("perception.clear", () => {
          if (closed) throw new Error("Perception is unavailable.");
          const next = SHARED.defaults();
          applyState(next);
          return SHARED.clone(state);
        }, {
          controlId: SHARED.CONTROL_ID,
          action: "clear"
        }));

        unregisterCommands.push(Puppet.registerCommand("perception.get", () => {
          if (closed) throw new Error("Perception is unavailable.");
          return SHARED.clone(state);
        }, {
          controlId: SHARED.CONTROL_ID,
          action: "get"
        }));
      } catch (error) {
        console.error("[Puppet Client Perception] Executor setup failed:", errorDetail(error));
        cleanup();
        throw error;
      }

      return cleanup;
    }
  });

  console.info("[Puppet Client Perception] Puppet executor registered.");
})();
