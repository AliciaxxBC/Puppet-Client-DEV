/* Puppet Client Position Controller transition planner.
 *
 * Pure helpers only: no DOM, network, timers or game globals.
 * Plans the ordered native PoseSetActive calls needed to reach a target pose
 * and reports whether the Puppet is already in that pose. Loaded in runtime-2
 * after Position-Controller-Shared.js and before the Position Controller
 * executor.
 *
 * Verified Bondage Club behaviour (PoseSetActive):
 * - A BodyFull pose replaces the whole ActivePoseMapping with that one pose.
 * - An individual pose clears BodyFull, invalid and non-menu entries, sets
 *   its own category, and restores missing BodyUpper/BodyLower defaults to
 *   BaseUpper/BaseLower.
 * - CharacterRefresh (and therefore the canvas redraw) runs only when the
 *   mapping actually changes. No ForceChange is needed for these plans.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const SHARED = ROOT.PuppetClientPositionShared;
  if (!SHARED) {
    console.error("[Puppet Client Position Controller] Shared model is unavailable for transition planning.");
    return;
  }

  function defaultIndividual() {
    return {
      upperPose: SHARED.DEFAULT_UPPER_POSE,
      lowerPose: SHARED.DEFAULT_LOWER_POSE,
      fullPose: null
    };
  }

  function effectiveIndividual(mapping) {
    const components = SHARED.componentsFromMapping(mapping);
    if (!components || components.fullPose) return null;
    return {
      upperPose: components.upperPose || SHARED.DEFAULT_UPPER_POSE,
      lowerPose: components.lowerPose || SHARED.DEFAULT_LOWER_POSE,
      fullPose: null
    };
  }

  function stateFromTarget(target) {
    if (!target) return null;
    if (typeof target === "string") return SHARED.resolveState(target);
    if (Object.prototype.hasOwnProperty.call(target, "fullPose") &&
        target.fullPose !== null && target.fullPose !== undefined) {
      return SHARED.resolveState({
        fullPose: target.fullPose,
        upperPose: null,
        lowerPose: null,
        lastUpperPose: target.lastUpperPose,
        lastLowerPose: target.lastLowerPose,
        lockEnabled: false
      });
    }
    if (target.upperPose !== undefined || target.lowerPose !== undefined) {
      return SHARED.resolveState({
        upperPose: target.upperPose === undefined ? SHARED.DEFAULT_UPPER_POSE : target.upperPose,
        lowerPose: target.lowerPose === undefined ? SHARED.DEFAULT_LOWER_POSE : target.lowerPose,
        fullPose: null
      });
    }
    return SHARED.resolveState(target);
  }

  // Plan the native PoseSetActive(poseName) calls that move from currentMapping
  // to target. Returns { alreadyCurrent, calls, targetMapping }.
  function planSet(currentMapping, target) {
    const state = stateFromTarget(target);
    if (!state) return { alreadyCurrent: false, calls: [], targetMapping: null };
    const current = SHARED.componentsFromMapping(currentMapping);
    const targetMapping = SHARED.expectedPoseMapping(state);

    if (state.fullPose) {
      if (current && current.fullPose === state.fullPose) {
        return { alreadyCurrent: true, calls: [], targetMapping };
      }
      return { alreadyCurrent: false, calls: [state.fullPose], targetMapping };
    }

    if (current && !current.fullPose) {
      const upper = current.upperPose || SHARED.DEFAULT_UPPER_POSE;
      const lower = current.lowerPose || SHARED.DEFAULT_LOWER_POSE;
      const calls = [];
      // Lower before upper (LSCG Assume Pose order) and only changed parts.
      if (lower !== state.lowerPose) calls.push(state.lowerPose);
      if (upper !== state.upperPose) calls.push(state.upperPose);
      return { alreadyCurrent: calls.length === 0, calls, targetMapping };
    }

    // Leaving BodyFull (or an unknown/full mapping): the first individual
    // PoseSetActive clears BodyFull and restores the default upper pose, so
    // an explicit BaseUpper call is unnecessary.
    const calls = [state.lowerPose];
    if (state.upperPose !== SHARED.DEFAULT_UPPER_POSE) calls.push(state.upperPose);
    return { alreadyCurrent: false, calls, targetMapping };
  }

  // Plan the calls that restore a raw previous ActivePoseMapping snapshot.
  // Raw BodyFull strings are preserved even when Shared does not support the
  // pose (for example Hogtied), so a failed command can still roll back.
  function planRestore(currentMapping, previousMapping) {
    if (!previousMapping || typeof previousMapping !== "object") {
      return { alreadyCurrent: true, calls: [], targetMapping: null };
    }
    if (typeof previousMapping.BodyFull === "string" && previousMapping.BodyFull) {
      const already = !!(currentMapping && typeof currentMapping === "object" &&
        currentMapping.BodyFull === previousMapping.BodyFull && !currentMapping.BodyUpper &&
        !currentMapping.BodyLower);
      return {
        alreadyCurrent: already,
        calls: already ? [] : [previousMapping.BodyFull],
        targetMapping: { BodyFull: previousMapping.BodyFull }
      };
    }
    const upper = typeof previousMapping.BodyUpper === "string" && SHARED.isUpperPose(previousMapping.BodyUpper)
      ? previousMapping.BodyUpper : SHARED.DEFAULT_UPPER_POSE;
    const lower = typeof previousMapping.BodyLower === "string" && SHARED.isLowerPose(previousMapping.BodyLower)
      ? previousMapping.BodyLower : SHARED.DEFAULT_LOWER_POSE;
    return planSet(currentMapping, {
      upperPose: upper,
      lowerPose: lower,
      fullPose: null
    });
  }

  function planReset(currentMapping) {
    return planSet(currentMapping, defaultIndividual());
  }

  function syncPayload(activePose) {
    return { Pose: Array.isArray(activePose) ? activePose.slice() : [] };
  }

  ROOT.PuppetClientPositionTransition = Object.freeze({
    planSet,
    planRestore,
    planReset,
    syncPayload,
    effectiveIndividual
  });
})();
