/* Puppet Client Perception pose illusion helpers.
 * Pure pose snapshot/resolve helpers for the local presentation layer. Real
 * Player.ActivePose, Player.PoseMapping, Player.Appearance and server state
 * are never modified here; only a separate shadow character receives the
 * resolved pose before BC's PoseRefresh recomputes its mapping.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  if (ROOT.PuppetClientPerceptionPose) return;

  const SHARED = ROOT.PuppetClientPerceptionShared || null;
  if (!SHARED || typeof SHARED.capturePose !== "function" ||
      typeof SHARED.resolvePose !== "function" || typeof SHARED.readActivePose !== "function") {
    console.error("[Puppet Client Perception Pose] Shared model is unavailable.");
    return;
  }

  const DEFAULT_ACTIVE_POSE = Object.freeze(["BaseUpper", "BaseLower"]);

  function isObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function hasSnapshot(snapshot) {
    return isObject(snapshot) && Array.isArray(snapshot.activePose);
  }

  // Pose-dependent vertical presentation fields computed by BC's
  // CharacterAppearanceSetHeightModifiers. They must come from the frozen
  // pose, never from the real Player after a forced-pose change.
  function readVertical(character) {
    const out = {};
    if (!character || typeof character !== "object") return out;
    // Real BC characters expose uppercase HeightModifier/HeightRatio fields;
    // frozen pose snapshots store the same values under lowercase keys. Accept
    // both so capture, resolve and the shadow seed fallback all keep the
    // frozen vertical baseline (including explicit 0 values).
    const pickNumber = (primary, fallback) => {
      const value = primary !== undefined ? primary : fallback;
      return typeof value === "number" && Number.isFinite(value) ? value : undefined;
    };
    const heightModifier = pickNumber(character.HeightModifier, character.heightModifier);
    if (heightModifier !== undefined) out.heightModifier = heightModifier;
    const heightRatio = pickNumber(character.HeightRatio, character.heightRatio);
    if (heightRatio !== undefined) out.heightRatio = heightRatio;
    const heightRatioProportion = pickNumber(character.HeightRatioProportion, character.heightRatioProportion);
    if (heightRatioProportion !== undefined) out.heightRatioProportion = heightRatioProportion;
    return out;
  }

  function isFrozen(snapshots, state) {
    const snap = isObject(snapshots) ? snapshots : {};
    return SHARED.isRestraintActive(state) && hasSnapshot(snap.pose);
  }

  // Freeze the apparent pose and mapping strings at the moment restraint
  // perception is enabled. Returns null only when there is no character.
  function capture(character) {
    if (!character) return null;
    const snapshot = SHARED.capturePose(character);
    const mapping = {};
    if (isObject(snapshot.poseMapping)) {
      for (const key of Object.keys(snapshot.poseMapping)) {
        if (typeof snapshot.poseMapping[key] === "string") {
          mapping[key] = snapshot.poseMapping[key];
        }
      }
    }
    return Object.freeze({
      activePose: Object.freeze(snapshot.activePose.slice()),
      poseMapping: Object.freeze(mapping),
      ...readVertical(character)
    });
  }

  // Resolve the apparent pose for local presentation only. While restraints
  // are active and a valid pose snapshot exists, the frozen pose wins;
  // otherwise the real character's live pose is returned.
  function resolve(character, snapshots, state) {
    const snap = isObject(snapshots) ? snapshots : {};
    if (isFrozen(snap, state)) {
      const frozen = SHARED.resolvePose(character, snap, state);
      const mapping = {};
      if (isObject(frozen.poseMapping)) {
        for (const key of Object.keys(frozen.poseMapping)) {
          if (typeof frozen.poseMapping[key] === "string") {
            mapping[key] = frozen.poseMapping[key];
          }
        }
      }
      const vertical = readVertical(snap.pose);
      return {
        activePose: Array.isArray(frozen.activePose) ? frozen.activePose.slice() : [],
        poseMapping: mapping,
        frozen: true,
        ...vertical
      };
    }
    return {
      activePose: SHARED.readActivePose(character).slice(),
      poseMapping: {},
      frozen: false
    };
  }

  // Write only onto the shadow character. PoseRefresh(shadow) then rebuilds
  // PoseMapping from shadow.Appearance (frozen restraint layers) and the
  // shadow ActivePose, without touching the real character.
  function shadowPose(shadow, character, snapshots, state) {
    const resolved = resolve(character, snapshots, state);
    if (!shadow || typeof shadow !== "object") return resolved;
    const mapping = {
      BodyUpper: DEFAULT_ACTIVE_POSE[0],
      BodyLower: DEFAULT_ACTIVE_POSE[1]
    };
    if (resolved.frozen) {
      for (const key of Object.keys(resolved.poseMapping)) {
        mapping[key] = resolved.poseMapping[key];
      }
      // Seed the frozen vertical presentation values on the shadow. Real BC
      // CharacterRefresh recomputes them from the frozen pose; the seeded
      // values also keep the previous apparent position if a test or future
      // game path does not recompute. Never seed from the live Player here:
      // after a forced pose it already carries the forced height modifier.
      if (typeof resolved.heightModifier === "number") shadow.HeightModifier = resolved.heightModifier;
      if (typeof resolved.heightRatio === "number") shadow.HeightRatio = resolved.heightRatio;
      if (typeof resolved.heightRatioProportion === "number") shadow.HeightRatioProportion = resolved.heightRatioProportion;
    }
    shadow.PoseMapping = mapping;
    // Real BC exposes ActivePose as a getter/setter over ActivePoseMapping.
    // Clear the backing map first, then assign ActivePose last so the setter
    // rebuilds ActivePoseMapping from the resolved poses (plain objects just
    // store the array). Presentation repeats the assignment defensively.
    shadow.ActivePose = resolved.activePose.slice();
    return resolved;
  }

  ROOT.PuppetClientPerceptionPose = Object.freeze({
    DEFAULT_ACTIVE_POSE,
    capture,
    resolve,
    hasSnapshot,
    isFrozen,
    shadowPose
  });

  console.info("[Puppet Client Perception Pose] Pose helpers ready.");
})();
