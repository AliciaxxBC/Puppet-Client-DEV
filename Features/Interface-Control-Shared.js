/* Puppet Client Interface Control shared model.
 * Pure schema, defaults and validation shared by the Interface Control
 * workspace, the Puppet executor coordinator and the three local restriction
 * controllers. No timers, no storage and no network access.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  if (ROOT.PuppetClientInterfaceControlShared) return;

  const CONTROL_ID = "interface-control";
  const FIELDS = Object.freeze([
    "blockLeaving",
    "blockWardrobe",
    "blockPlayerInteraction",
    "blockSelf"
  ]);

  function isObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function clone(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
  }

  function defaults() {
    return {
      blockLeaving: false,
      blockWardrobe: false,
      blockPlayerInteraction: false,
      blockSelf: false
    };
  }

  // Lenient conversion for saved state, restored records and UI drafts.
  // Only a real boolean true enables a restriction.
  function sanitiseInterfaceControl(value) {
    const source = isObject(value) ? value : {};
    return {
      blockLeaving: source.blockLeaving === true,
      blockWardrobe: source.blockWardrobe === true,
      blockPlayerInteraction: source.blockPlayerInteraction === true,
      blockSelf: source.blockSelf === true
    };
  }

  // Strict validation for commands. All four restrictions are required and
  // must be real booleans; unrelated extra keys are ignored.
  function normaliseInterfaceControl(value) {
    if (!isObject(value)) return null;
    for (const field of FIELDS) {
      if (!Object.prototype.hasOwnProperty.call(value, field)) return null;
      if (typeof value[field] !== "boolean") return null;
    }
    return {
      blockLeaving: value.blockLeaving === true,
      blockWardrobe: value.blockWardrobe === true,
      blockPlayerInteraction: value.blockPlayerInteraction === true,
      blockSelf: value.blockSelf === true
    };
  }

  function isLeavingBlocked(state) {
    return !!state && state.blockLeaving === true;
  }

  function isWardrobeBlocked(state) {
    return !!state && state.blockWardrobe === true;
  }

  function isPlayerInteractionBlocked(state, isSelf) {
    if (!state || state.blockPlayerInteraction !== true) return false;
    if (isSelf === true) return state.blockSelf === true;
    return true;
  }

  function isActive(state) {
    return isLeavingBlocked(state) ||
      isWardrobeBlocked(state) ||
      (!!state && state.blockPlayerInteraction === true);
  }

  ROOT.PuppetClientInterfaceControlShared = Object.freeze({
    CONTROL_ID,
    FIELDS,
    defaults,
    sanitise: sanitiseInterfaceControl,
    sanitiseInterfaceControl,
    normalise: normaliseInterfaceControl,
    normaliseInterfaceControl,
    clone,
    isActive,
    isLeavingBlocked,
    isWardrobeBlocked,
    isPlayerInteractionBlocked
  });

  console.info("[Puppet Client Interface Control] Shared model ready.");
})();
