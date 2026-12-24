/* Puppet Client Perception local presentation layer.
 * Renders the Puppet's own character from a separate, local-only shadow
 * character whose appearance combines live body/cosmetic layers with the
 * frozen clothing and restraint snapshots and the frozen pre-restraint pose.
 * The real Player character, its Appearance, ActivePose and PoseMapping are
 * never written here; other players and the server keep seeing the real one.
 *
 * Integration points (verified against upstream Bondage Club):
 * - DrawCharacter(C, X, Y, Zoom, ...) in Scripts/Drawing.js is the single
 *   draw funnel. It is hooked at priority 10 and substitutes the shadow only
 *   when args[0] === Player. Current BC passes an options object as arg 5
 *   (drawAvatar/drawName/drawStatusBubble/drawArousalMeter/drawOverlay/...);
 *   the options object is preserved unchanged for the substituted draw and the
 *   legacy positional signature still passes through.
 * - CharacterRefresh(C, Push, RefreshDialog) in Scripts/Character.js is
 *   hooked at priority 0 to mark the shadow dirty after a real Player refresh
 *   and notify the executor (env.onRealRefresh). Rebuilding the shadow calls
 *   CharacterRefresh(shadow, false, false) with Push=false, so no server
 *   appearance sync or dialog refresh is triggered.
 * - DrawArousalMeter(C, X, Y, Zoom, canvas) in Scripts/Drawing.js is the
 *   meter funnel. It is hooked at the highest priority (METER_PRIORITY) while
 *   Perception is active. When DrawCharacter calls it for the local shadow,
 *   the hook replaces only args[0] with the real Player object and chains all
 *   other hooks and BC's stock DrawArousalMeter unchanged. BC's own privacy
 *   and permission checks and every chained addon/BCX/BC+ meter hook
 *   therefore see the real Player (strict C === Player, live
 *   Player.ArousalSettings, Player.ID === 0) at the original call site inside
 *   DrawCharacter. The shadow never draws its own meter, no duplicate meter
 *   is created, and caller options are never cloned or forced. BC/BCX
 *   visibility rules (Force-hide/eye-toggle, Secret orgasm, Arousal meter
 *   settings, room permissions) stay authoritative with Perception on or off.
 * - Draw-time identity lending still provides the live status/name fields
 *   needed by DrawStatus and DrawCharacter paths (ArousalSettings,
 *   ArousalZoom, AllowItem, ID, MemberNumber, Status, StatusTimer, Name,
 *   Nickname, LabelColor, BlinkFactor, FixedImage, AssetFamily and
 *   IsPlayer = () => true). All lent fields are restored exactly in finally.
 *   Height/pose/appearance fields are never lent.
 * - Presentation hooks (DrawCharacter priority 10 and DrawArousalMeter highest
 *   priority) are installed lazily while either Perception option is active
 *   (SHARED.isActive). Shadow substitution and the CharacterRefresh hook remain
 *   snapshot-gated (SHARED.hasActiveIllusion). Without an active shadow the
 *   hooks pass every call through untouched. All hooks are removed immediately
 *   when Perception is disabled or destroyed. While inactive there is zero
 *   draw interception and zero idle overhead. No timers, polling, observers,
 *   DOM scans, storage or network calls exist.
 * - Shadow rebuilds happen lazily on the next draw, only when dirty after an
 *   apply()/CharacterRefresh(Player), or when Player.Appearance reference
 *   changed. No deep cloning or serialization occurs per render.
 * - Character.ActivePose on real BC characters is an accessor stored in
 *   ActivePoseMapping. POSE.shadowPose prepares the shadow pose; assigning
 *   shadow.ActivePose again afterwards keeps the resolved pose under that
 *   accessor before PoseRefresh recomputes the shadow mapping from the frozen
 *   Appearance and ActivePose.
 * - Vertical position is also preserved locally. BC's DrawCharacter computes
 *   YOffset from C.HeightModifier, C.HeightRatio and C.HeightRatioProportion,
 *   and CharacterRefresh(shadow) recomputes them from the shadow's frozen pose
 *   mapping. HeightModifier/HeightRatio are intentionally NOT lent from the
 *   live Player: doing so overwrote the standing shadow height with the real
 *   forced kneeling/all-fours/hogtie height during the draw and moved the
 *   rendered character downwards.
 * - Shadow cleanup uses an exact-identity splice of our own Character entry
 *   (with AnimationPurge when available). CharacterDelete is deliberately not
 *   used: upstream matches characters by C.ID and clears a CSV cache derived
 *   from CurrentModule/CurrentScreen, which is broader than removing our own
 *   private shadow.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  if (ROOT.PuppetClientPerceptionPresentation) return;

  const SHARED = ROOT.PuppetClientPerceptionShared || null;
  const POSE = ROOT.PuppetClientPerceptionPose || null;
  if (!SHARED || typeof SHARED.composeAppearance !== "function" ||
      typeof SHARED.hasActiveIllusion !== "function" ||
      typeof SHARED.isActive !== "function" ||
      typeof SHARED.snapshotReady !== "function" ||
      typeof SHARED.sanitise !== "function" ||
      !POSE || typeof POSE.shadowPose !== "function") {
    console.error("[Puppet Client Perception] Shared presentation helpers are unavailable.");
    return;
  }

  const SHADOW_ID = "PuppetClientPerceptionShadow";
  const DRAW_PRIORITY = 10;
  const REFRESH_PRIORITY = 0;
  // Run before every other DrawArousalMeter hook so addon self-meter hooks and
  // BC's own checks receive the real Player object instead of the shadow.
  const METER_PRIORITY = Number.MAX_SAFE_INTEGER;
  // Never lend HeightRatio or HeightModifier/RatioProportion from the live
  // Player: DrawCharacter uses them for vertical positioning, so lending the
  // real forced-pose values would move the frozen-pose shadow down. The
  // shadow keeps its own values computed from its frozen pose and visible
  // appearance snapshot. Status/identity fields below are draw-time only;
  // they are restored in finally after every draw.
  const LENT_FIELDS = Object.freeze([
    "Name",
    "Nickname",
    "LabelColor",
    "BlinkFactor",
    "FixedImage",
    "AssetFamily",
    "ArousalSettings",
    "ArousalZoom",
    "AllowItem",
    "ID",
    "MemberNumber",
    "Status",
    "StatusTimer"
  ]);

  // Classic BC scripts expose globals as window properties; VM tests may also
  // provide them as context globals. Resolve both without caching across a
  // reconnect or reload.
  function readGame(root, name) {
    if (root && root[name] !== undefined) return root[name];
    switch (name) {
      case "Player": return typeof Player !== "undefined" ? Player : undefined;
      case "Character": return typeof Character !== "undefined" ? Character : undefined;
      case "CharacterLoadSimple":
        return typeof CharacterLoadSimple !== "undefined" ? CharacterLoadSimple : undefined;
      case "CharacterRefresh":
        return typeof CharacterRefresh !== "undefined" ? CharacterRefresh : undefined;
      case "DrawCharacter":
        return typeof DrawCharacter !== "undefined" ? DrawCharacter : undefined;
      case "AnimationPurge":
        return typeof AnimationPurge !== "undefined" ? AnimationPurge : undefined;
      default: return undefined;
    }
  }

  function normaliseSnapshots(value) {
    const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    return {
      clothing: Array.isArray(source.clothing) ? source.clothing : null,
      restraints: Array.isArray(source.restraints) ? source.restraints : null,
      pose: source.pose && typeof source.pose === "object" && !Array.isArray(source.pose)
        ? source.pose : null
    };
  }

  function lendIdentity(target, player) {
    const saved = [];
    for (const key of LENT_FIELDS) {
      if (!player || player[key] === undefined) continue;
      const entry = {
        key,
        hadOwn: Object.prototype.hasOwnProperty.call(target, key),
        value: target[key]
      };
      saved.push(entry);
      try {
        target[key] = player[key];
      } catch (_) {
        saved.pop();
      }
    }
    saved.push({
      key: "IsPlayer",
      hadOwn: Object.prototype.hasOwnProperty.call(target, "IsPlayer"),
      value: target.IsPlayer
    });
    target.IsPlayer = () => true;
    return saved;
  }

  function restoreLent(target, saved) {
    if (!target || !Array.isArray(saved)) return;
    for (let index = saved.length - 1; index >= 0; index -= 1) {
      const entry = saved[index];
      if (!entry) continue;
      try {
        if (entry.hadOwn) target[entry.key] = entry.value;
        else delete target[entry.key];
      } catch (_) {}
    }
  }

  ROOT.PuppetClientPerceptionPresentation = Object.freeze({
    SHADOW_ID,
    create(env) {
      const options = env && typeof env === "object" ? env : {};
      const root = options.root || ROOT;
      const modApi = options.modApi;
      if (!modApi || typeof modApi.hookFunction !== "function") {
        throw new Error("Puppet Client Mod SDK is unavailable; Perception presentation hooks cannot be installed.");
      }

      let destroyed = false;
      let active = false;
      let meterActive = false;
      let rebuilding = false;
      let dirty = false;
      let state = SHARED.defaults();
      let snapshots = normaliseSnapshots(null);
      let shadow = null;
      let cachedAppearance = null;
      let meterHookRemovers = [];
      let refreshHookRemover = null;
      let drawErrorReported = false;
      let callbackErrorReported = false;

      function gamePlayer() {
        const player = readGame(root, "Player");
        return player && typeof player === "object" ? player : null;
      }

      function canDrawMeter(character) {
        return !!character && typeof character.IsPlayer === "function" &&
          !!character.ArousalSettings && typeof character.ArousalSettings === "object";
      }

      function reportDrawError(error) {
        if (drawErrorReported) return;
        drawErrorReported = true;
        try {
          console.error("[Puppet Client Perception] Local presentation draw fell back to the real character:", error);
        } catch (_) {}
      }

      function reportCallbackError(error) {
        if (callbackErrorReported) return;
        callbackErrorReported = true;
        try {
          console.warn("[Puppet Client Perception] Character refresh notification failed:", error);
        } catch (_) {}
      }

      function requireGameApi() {
        const loadSimple = readGame(root, "CharacterLoadSimple");
        const refresh = readGame(root, "CharacterRefresh");
        if (typeof loadSimple !== "function") {
          throw new Error("Bondage Club CharacterLoadSimple is unavailable; Perception presentation cannot start.");
        }
        if (typeof refresh !== "function") {
          throw new Error("Bondage Club CharacterRefresh is unavailable; Perception presentation cannot start.");
        }
        if (typeof readGame(root, "DrawCharacter") !== "function") {
          throw new Error("Bondage Club DrawCharacter is unavailable; Perception presentation cannot start.");
        }
      }

      function ensureShadow() {
        if (shadow) return shadow;
        requireGameApi();
        const loadSimple = readGame(root, "CharacterLoadSimple");
        const created = loadSimple(SHADOW_ID);
        const player = gamePlayer();
        if (!created || typeof created !== "object") {
          throw new Error("Bondage Club did not return a shadow character for Perception.");
        }
        if (player && created === player) {
          throw new Error("Perception shadow character collided with the player character.");
        }
        shadow = created;
        dirty = true;
        cachedAppearance = null;
        return shadow;
      }

      function disposeShadow() {
        const target = shadow;
        shadow = null;
        cachedAppearance = null;
        if (!target) return;
        try {
          target.Appearance = [];
          target.Canvas = null;
          target.CanvasBlink = null;
        } catch (_) {}
        try {
          const list = readGame(root, "Character");
          if (Array.isArray(list)) {
            const purge = readGame(root, "AnimationPurge");
            if (typeof purge === "function") {
              try { purge(target, true); } catch (_) {}
            }
            const index = list.lastIndexOf(target);
            if (index !== -1) list.splice(index, 1);
          }
        } catch (_) {}
      }

      function refreshShadow(player) {
        if (!shadow || !player || typeof player !== "object") return false;
        if (player.CharacterID && player.CharacterID === SHADOW_ID) {
          throw new Error("Perception shadow character collided with the player character.");
        }
        const refresh = readGame(root, "CharacterRefresh");
        if (typeof refresh !== "function") {
          throw new Error("Bondage Club CharacterRefresh is unavailable; Perception presentation cannot rebuild.");
        }
        rebuilding = true;
        try {
          shadow.AssetFamily = player.AssetFamily || shadow.AssetFamily || "Female3DCG";
          shadow.Appearance = SHARED.composeAppearance(player.Appearance, snapshots, state);
          const resolved = POSE.shadowPose(shadow, player, snapshots, state);
          if (resolved && Array.isArray(resolved.activePose)) {
            // Real BC Character.ActivePose is an accessor backed by
            // ActivePoseMapping. Reassign after POSE.shadowPose so the frozen
            // pose survives; on plain objects this simply sets the property.
            shadow.ActivePose = resolved.activePose.slice();
          }
          refresh(shadow, false, false);
          // CharacterRefresh already loaded the shadow canvas; avoid a second
          // CharacterLoadCanvas pass inside DrawCharacter.
          shadow.MustDraw = false;
          cachedAppearance = player.Appearance;
          dirty = false;
          drawErrorReported = false;
          return true;
        } finally {
          rebuilding = false;
        }
      }

      function ensureFreshShadow(player) {
        if (!shadow) return false;
        if (!dirty && cachedAppearance === player.Appearance) return true;
        return refreshShadow(player);
      }

      function drawHook(args, next) {
        if (destroyed || !meterActive || !Array.isArray(args)) return next(args);
        const player = gamePlayer();
        if (!player || args[0] !== player || !active || !shadow) return next(args);
        let lent = null;
        try {
          if (!ensureFreshShadow(player)) return next(args);
          lent = lendIdentity(shadow, player);
        } catch (error) {
          reportDrawError(error);
          return next(args);
        }
        try {
          return next([shadow, ...args.slice(1)]);
        } catch (error) {
          // A shadow-specific draw failure falls back to the real Player once.
          reportDrawError(error);
          restoreLent(shadow, lent);
          lent = null;
          return next(args);
        } finally {
          restoreLent(shadow, lent);
        }
      }

      // BC's DrawCharacter calls DrawArousalMeter(C, X, Y, Zoom, destCanvas)
      // for the local shadow. Present the real Player object there so BC's own
      // checks and every chained meter hook see genuine Player identity and
      // live state, exactly as with Perception off. Only the shadow is
      // redirected; all other calls pass through unchanged.
      function meterHook(args, next) {
        if (destroyed || !meterActive || !active || !shadow || !Array.isArray(args)) {
          return next(args);
        }
        if (args[0] !== shadow) return next(args);
        const player = gamePlayer();
        if (!player || !canDrawMeter(player)) return next(args);
        return next([player, ...args.slice(1)]);
      }

      function refreshHook(args, next) {
        const result = next(args);
        try {
          if (active && !destroyed && !rebuilding && Array.isArray(args)) {
            const player = gamePlayer();
            if (player && args[0] === player) {
              dirty = true;
              if (typeof options.onRealRefresh === "function") options.onRealRefresh();
            }
          }
        } catch (error) {
          reportCallbackError(error);
        }
        return result;
      }

      function installMeterHooks() {
        if (meterHookRemovers.length > 0) return;
        const installed = [];
        const add = (path, priority, callback) => {
          const remove = modApi.hookFunction(path, priority, callback);
          if (typeof remove !== "function") {
            throw new Error("The hook for " + path + " did not return a cleanup function.");
          }
          installed.push(remove);
        };
        try {
          add("DrawCharacter", DRAW_PRIORITY, drawHook);
          add("DrawArousalMeter", METER_PRIORITY, meterHook);
        } catch (error) {
          while (installed.length) {
            const remove = installed.pop();
            try { remove(); } catch (_) {}
          }
          throw error;
        }
        meterHookRemovers = installed;
      }

      function removeMeterHooks() {
        while (meterHookRemovers.length) {
          const remove = meterHookRemovers.pop();
          try { remove(); } catch (error) {
            try {
              console.warn("[Puppet Client Perception] Presentation hook cleanup failed:", error);
            } catch (_) {}
          }
        }
      }

      function installRefreshHook() {
        if (refreshHookRemover) return;
        const remove = modApi.hookFunction("CharacterRefresh", REFRESH_PRIORITY, refreshHook);
        if (typeof remove !== "function") {
          throw new Error("The hook for CharacterRefresh did not return a cleanup function.");
        }
        refreshHookRemover = remove;
      }

      function removeRefreshHook() {
        if (!refreshHookRemover) return;
        const remove = refreshHookRemover;
        refreshHookRemover = null;
        try { remove(); } catch (error) {
          try {
            console.warn("[Puppet Client Perception] Presentation hook cleanup failed:", error);
          } catch (_) {}
        }
      }

      function removeHooks() {
        removeRefreshHook();
        removeMeterHooks();
      }

      function clearShadowDisplay() {
        if (!shadow) return;
        try {
          shadow.Appearance = [];
          shadow.Canvas = null;
          shadow.CanvasBlink = null;
          shadow.MustDraw = false;
        } catch (_) {}
      }

      function deactivate() {
        active = false;
        meterActive = false;
        dirty = false;
        state = SHARED.defaults();
        snapshots = normaliseSnapshots(null);
        cachedAppearance = null;
        removeHooks();
        clearShadowDisplay();
      }

      // view = { state: { clothing, restraints }, snapshots: { clothing, restraints, pose } }
      function apply(view) {
        if (destroyed) throw new Error("Perception presentation is destroyed.");
        const input = view && typeof view === "object" ? view : {};
        const nextState = SHARED.sanitise(input.state);
        const nextSnapshots = normaliseSnapshots(input.snapshots);
        const wantMeter = SHARED.isActive(nextState);
        const wantIllusion = SHARED.hasActiveIllusion(nextState, nextSnapshots);
        if (!wantMeter) {
          if (active || meterActive || meterHookRemovers.length > 0 || refreshHookRemover) deactivate();
          state = SHARED.defaults();
          snapshots = normaliseSnapshots(null);
          cachedAppearance = null;
          return;
        }
        try {
          if (wantIllusion) ensureShadow();
          installMeterHooks();
          if (wantIllusion) installRefreshHook();
          else removeRefreshHook();
        } catch (error) {
          deactivate();
          throw error;
        }
        state = nextState;
        snapshots = nextSnapshots;
        const wasActive = active;
        active = wantIllusion;
        meterActive = true;
        dirty = true;
        if (active) drawErrorReported = false;
        else if (wasActive) clearShadowDisplay();
      }

      function destroy() {
        if (destroyed) return;
        destroyed = true;
        deactivate();
        disposeShadow();
        callbackErrorReported = false;
      }

      return Object.freeze({ apply, destroy });
    }
  });

  console.info("[Puppet Client Perception] Presentation layer ready.");
})();
