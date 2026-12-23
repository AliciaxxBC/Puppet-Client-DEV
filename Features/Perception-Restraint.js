/* Puppet Client Perception restraint layer.
 * Pure snapshot and local presentation helpers for restraint / item-slot
 * concealment. Restraints are every Category "Item" or IsRestraint group
 * (cuffs, ropes, armbinders, leg restraints, gags, collars, blindfolds,
 * vibrators and other bondage item slots). Ordinary clothing, cosmetics and
 * body layers are never captured or selected here. No hooks, timers or DOM.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  if (ROOT.PuppetClientPerceptionRestraint) return;

  const SHARED = ROOT.PuppetClientPerceptionShared;
  if (!SHARED ||
      typeof SHARED.isRestraintActive !== "function" ||
      typeof SHARED.isRestraintItem !== "function" ||
      typeof SHARED.cloneItem !== "function" ||
      typeof SHARED.resolveGroup !== "function" ||
      typeof SHARED.classifyGroup !== "function") {
    console.error("[Puppet Client Perception] Shared model is unavailable for restraint helpers.");
    return;
  }

  function isActive(state) {
    return SHARED.isRestraintActive(state);
  }

  function hasSnapshot(snapshot) {
    return Array.isArray(snapshot);
  }

  function canOverride(state, snapshot) {
    return isActive(state) && hasSnapshot(snapshot);
  }

  // Capture the visible restraint / item-slot items from the real character.
  // Returns null only when no character is available; an empty Appearance
  // array is a valid empty snapshot (the puppet was wearing no restraints).
  function capture(character) {
    if (!character) return null;
    const live = Array.isArray(character.Appearance) ? character.Appearance : [];
    const items = [];
    for (const item of live) {
      if (!item || typeof item !== "object") continue;
      if (!SHARED.isRestraintItem(item)) continue;
      const copy = SHARED.cloneItem(item);
      if (copy) items.push(copy);
    }
    return items;
  }

  // Restraint layer for the local shadow appearance. When Restraint Perception
  // is active with a snapshot, every live item-slot layer is suppressed and the
  // snapshot items are used instead (application, removal, replacement,
  // adjustment and locking of restraints stay invisible). Otherwise the live
  // restraint items are returned unchanged.
  function select(realAppearance, snapshot, state) {
    if (canOverride(state, snapshot)) {
      const frozen = [];
      for (const item of snapshot) {
        if (!item || typeof item !== "object") continue;
        if (!SHARED.isRestraintItem(item)) continue;
        frozen.push(item);
      }
      return frozen;
    }
    const live = Array.isArray(realAppearance) ? realAppearance : [];
    const items = [];
    for (const item of live) {
      if (!item || typeof item !== "object") continue;
      if (SHARED.isRestraintItem(item)) items.push(item);
    }
    return items;
  }

  // Classify an asset, item or group for lock / setting-change messages.
  // Any Category "Item" or IsRestraint flag is always a restraint.
  function classifyAsset(assetOrItem) {
    if (!assetOrItem || typeof assetOrItem !== "object") return null;
    if (assetOrItem.IsRestraint === true) return "restraint";
    let group = null;
    if (assetOrItem.Asset && typeof assetOrItem.Asset === "object" &&
        assetOrItem.Asset.Group && typeof assetOrItem.Asset.Group === "object") {
      group = assetOrItem.Asset.Group;
    } else if (assetOrItem.Group && typeof assetOrItem.Group === "object") {
      group = assetOrItem.Group;
    } else {
      group = assetOrItem;
    }
    if (group && (group.Category === "Item" ||
                  group.IsRestraint === true ||
                  group.Restraint === true)) {
      return "restraint";
    }
    if (group) {
      const names = [group.Name, group.Group, assetOrItem.Group, assetOrItem.GroupName];
      if (group.Cosmetic === true ||
          names.some(name => name === "EyeShadow" || name === "Decals")) {
        return "cosmetic";
      }
    }
    const category = SHARED.classifyGroup(group || assetOrItem);
    if (category === "clothing" || category === "cosmetic" || category === "restraint") {
      return category;
    }
    return null;
  }

  ROOT.PuppetClientPerceptionRestraint = Object.freeze({
    capture,
    select,
    isActive,
    hasSnapshot,
    canOverride,
    classifyAsset
  });

  console.info("[Puppet Client Perception] Restraint helpers ready.");
})();
