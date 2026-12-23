/* Puppet Client Perception clothing layer helpers.
 * Pure clothing snapshot capture and local layer selection for Clothing
 * Perception. A snapshot is an immutable copy of the visible clothing items
 * (Clothing:true groups, excluding Item/restraint groups and the EyeShadow and
 * Decals cosmetics). Body layers, cosmetics, restraints and every live game
 * object stay untouched; while the option is active the presentation layer
 * shows snapshot clothing instead of live clothing, and disabling it returns
 * to the live clothing immediately. No DOM, timers, hooks or network access.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  if (ROOT.PuppetClientPerceptionClothing) return;

  const SHARED = ROOT.PuppetClientPerceptionShared;
  if (!SHARED || typeof SHARED.captureClothing !== "function" ||
      typeof SHARED.isClothingItem !== "function" ||
      typeof SHARED.isClothingActive !== "function") {
    console.error("[Puppet Client Perception] Shared clothing helpers are unavailable.");
    return;
  }

  // Capture the puppet's current visible clothing. A real character with an
  // empty Appearance gives a valid empty snapshot (all clothing hidden later);
  // only a missing character returns null so no empty snapshot is invented.
  function capture(character) {
    if (!character) return null;
    return SHARED.captureClothing(character);
  }

  // Choose the clothing items for local presentation. When Clothing
  // Perception is on and a snapshot exists, live clothing is replaced by the
  // frozen snapshot items; otherwise live clothing is used unchanged.
  function select(realAppearance, snapshot, state) {
    if (state && state.clothing === true && Array.isArray(snapshot)) {
      const items = [];
      for (const item of snapshot) {
        if (item && typeof item === "object" && SHARED.isClothingItem(item)) items.push(item);
      }
      return items;
    }
    const live = Array.isArray(realAppearance) ? realAppearance : [];
    const items = [];
    for (const item of live) {
      if (item && typeof item === "object" && SHARED.isClothingItem(item)) items.push(item);
    }
    return items;
  }

  function isActive(state) {
    return SHARED.isClothingActive(state);
  }

  function hasSnapshot(snapshot) {
    return Array.isArray(snapshot);
  }

  function canOverride(state, snapshot) {
    return !!(state && state.clothing === true && Array.isArray(snapshot));
  }

  ROOT.PuppetClientPerceptionClothing = Object.freeze({
    capture,
    select,
    isActive,
    hasSnapshot,
    canOverride
  });

  console.info("[Puppet Client Perception] Clothing helpers ready.");
})();
