/* Puppet Client Puppet Size wardrobe assets.
 * Uses Echo Clothing Ext's existing shared Height Adjustment group
 * `额外身高_Luzi` (never a separate Puppet Client group) and guarantees one
 * coherent section of 24 height assets: -150..+80 cm in 10 cm steps.
 *
 * Echo already registers 8 height assets (-40..+40 cm) plus two utility assets
 * (`缩小地上`, `缩小浮空`) in that group. We adopt Echo's existing height assets
 * by name, add the 16 missing height assets, and keep Echo's utility assets
 * untouched. Because Echo's asset manager bypasses Mod SDK hooks (callOriginal)
 * and may register its own group after us, `ensureRegistered()` reconciles
 * duplicate groups/assets into one canonical group before Change Clothes reads
 * the group list. All 24 labels/order are restored through `AssetBuildDescription`
 * and previews for our 24 height tiles avoid non-existent preview PNGs.
 *
 * Receiver bootstrap: the five hooks below are installed when this module
 * loads in runtime-2 (before login), so BC's GameStart AssetLoadAll() reset and
 * later catalog passes cannot wipe the shared group before the executor
 * composes. The executor controller's wardrobe.install() adopts that handle
 * and its destroy() removes all five hooks while leaving assets registered.
 * Receivers must run Puppet Client to resolve and render the added sizes.
 *
 * No height math, lock, refresh, network, timers or observers live here.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const SHARED = ROOT && ROOT.PuppetClientPuppetSizeShared;
  if (!SHARED || !Array.isArray(SHARED.HEIGHT_ASSETS) ||
      typeof SHARED.ASSET_GROUP !== "string" || typeof SHARED.ASSET_FAMILY !== "string") {
    console.error("[Puppet Client Puppet Size] Shared model is unavailable; wardrobe assets were not registered.");
    return;
  }

  const FAMILY = SHARED.ASSET_FAMILY;
  const GROUP = SHARED.ASSET_GROUP;
  const GROUP_DESCRIPTION = typeof SHARED.GROUP_DESCRIPTION === "string" && SHARED.GROUP_DESCRIPTION
    ? SHARED.GROUP_DESCRIPTION : "🍔Height Adjustment";
  const HEIGHT_ASSETS = SHARED.HEIGHT_ASSETS;
  const EXPECTED_COUNT = HEIGHT_ASSETS.length;
  const HEIGHT_NAMES = Object.freeze(HEIGHT_ASSETS.map(entry => entry.assetName));
  const ECHO_EXTRA_NAMES = Object.freeze(["缩小地上", "缩小浮空"]);
  const HOOK_PRIORITY = 1000;

  const ENTRY_BY_NAME = new Map();
  const ENTRY_BY_CM = new Map();
  for (const entry of HEIGHT_ASSETS) {
    if (!entry || typeof entry.assetName !== "string") continue;
    ENTRY_BY_NAME.set(entry.assetName, entry);
    ENTRY_BY_CM.set(entry.adjustmentCm, entry);
  }

  let registering = false;
  let installed = null;

  function errorText(error) {
    return String(error && error.message ? error.message : error || "unknown error");
  }

  function listOf(name) {
    const value = ROOT[name];
    return Array.isArray(value) ? value : null;
  }

  function sortOverrideFor(entry) {
    if (typeof SHARED.sortOverrideForIndex === "function") {
      try {
        const value = SHARED.sortOverrideForIndex(entry.index);
        if (typeof value === "string" && value) return value;
      } catch (_) { /* fall back below */ }
    }
    return String(entry.index).padStart(2, "0") + ":";
  }

  // Echo-compatible group definition (Echo uses Priority 10, BodyCosplay true,
  // AllowNone/AllowCustomize default true).
  function groupDefinition() {
    return {
      Group: GROUP,
      AllowNone: true,
      AllowCustomize: true,
      AllowColorize: false,
      Category: "Appearance",
      Clothing: false,
      BodyCosplay: true,
      Default: false,
      Random: false,
      HasPreviewImages: false,
      Priority: 10,
      Asset: []
    };
  }

  function assetDefinition(entry) {
    return {
      Name: entry.assetName,
      // Bondage Club sorts Change Clothes tiles by
      // `${DialogSortOverride}${Description}` with numeric collation. A
      // two-digit index + separator keeps the 24 options in ascending order.
      DialogSortOverride: sortOverrideFor(entry),
      Value: 0,
      Visible: false,
      Random: false,
      Wear: true,
      AllowLock: false
    };
  }

  function isMissingGroupLabel(value) {
    return typeof value !== "string" || !value.trim() || value === GROUP ||
      value.indexOf("MISSING ASSETGROUP DESCRIPTION") === 0;
  }

  function normaliseGroupLabel(group) {
    if (isMissingGroupLabel(group.Description)) {
      group.Description = GROUP_DESCRIPTION;
    }
  }

  // Only fills what the shared section needs; existing Echo group settings
  // (name, priority, body cosplay, asset list order/config) stay intact.
  function ensureGroupShape(group) {
    if (!Array.isArray(group.Asset)) group.Asset = [];
    if (!group.Family) group.Family = FAMILY;
    if (group.Category == null) group.Category = "Appearance";
    if (group.AllowCustomize !== true) group.AllowCustomize = true;
    if (group.AllowNone !== true) group.AllowNone = true;
    normaliseGroupLabel(group);
  }

  // Structural inspection only (labels/order are checked in availability()).
  // Echo utility assets are allowed extras; any other non-height extra is kept
  // as well so unknown Echo items are never destroyed.
  function inspect() {
    const groupList = listOf("AssetGroup");
    const assetList = listOf("Asset");
    if (!groupList || !assetList) {
      return { state: "missing", reason: "Bondage Club asset catalog is not ready yet.", count: 0 };
    }
    const matches = [];
    for (const group of groupList) {
      if (group && group.Name === GROUP) matches.push(group);
    }
    if (matches.length === 0) {
      return { state: "missing", reason: "Height Adjustment wardrobe group is not registered yet.", count: 0 };
    }
    if (matches.length > 1) {
      return { state: "conflict", reason: "Duplicate Height Adjustment wardrobe groups were found.", count: matches.length };
    }
    const group = matches[0];
    if (group.Family && group.Family !== FAMILY) {
      return { state: "conflict", reason: "The Height Adjustment wardrobe group uses an unexpected asset family.", count: 0 };
    }
    if (group.Category != null && group.Category !== "Appearance") {
      return { state: "conflict", reason: "The Height Adjustment wardrobe group uses an unexpected category.", count: 0 };
    }
    const groupAssets = Array.isArray(group.Asset) ? group.Asset : null;
    if (!groupAssets) {
      return { state: "conflict", reason: "The Height Adjustment wardrobe group has no asset list.", count: 0 };
    }
    const catalog = new Set(assetList);
    const heights = [];
    const extras = [];
    const extraByName = new Map();
    let lastIndex = -1;
    for (const asset of groupAssets) {
      if (!asset || typeof asset.Name !== "string" || !asset.Name) {
        return { state: "conflict", reason: "The Height Adjustment wardrobe group contains an invalid asset.", count: 0 };
      }
      if (!asset.Group || asset.Group.Name !== GROUP || asset.Group !== group ||
          (asset.Group.Family && asset.Group.Family !== FAMILY) || !catalog.has(asset)) {
        return { state: "conflict", reason: "The Height Adjustment wardrobe assets are not live Bondage Club assets.", count: 0 };
      }
      const entry = ENTRY_BY_NAME.get(asset.Name);
      if (!entry) {
        if (extraByName.has(asset.Name)) {
          return { state: "conflict", reason: "A Height Adjustment wardrobe asset is duplicated.", count: groupAssets.length };
        }
        extraByName.set(asset.Name, asset);
        extras.push(asset);
        continue;
      }
      if (heights.some(item => item.asset.Name === asset.Name)) {
        return { state: "conflict", reason: "A Height Adjustment wardrobe height asset is duplicated.", count: groupAssets.length };
      }
      if (entry.index <= lastIndex) {
        return { state: "conflict", reason: "The Height Adjustment wardrobe height assets are out of order.", count: groupAssets.length };
      }
      lastIndex = entry.index;
      heights.push({ entry, asset });
    }
    if (heights.length !== EXPECTED_COUNT) {
      return {
        state: "conflict",
        reason: "The Height Adjustment wardrobe group does not contain the expected 24 height assets.",
        count: heights.length
      };
    }
    for (let index = 0; index < EXPECTED_COUNT; index += 1) {
      if (heights[index].entry.index !== index) {
        return { state: "conflict", reason: "The Height Adjustment wardrobe height assets are incomplete or out of order.", count: heights.length };
      }
    }
    const chosenByName = new Map(heights.map(item => [item.asset.Name, item.asset]));
    const groupAssetSet = new Set(groupAssets);
    const seenCatalog = new Set();
    for (const asset of assetList) {
      if (!asset || !asset.Group || asset.Group.Name !== GROUP) continue;
      if (asset.Group !== group) {
        return { state: "conflict", reason: "Unexpected extra assets occupy the Height Adjustment wardrobe group.", count: 0 };
      }
      if (seenCatalog.has(asset)) {
        return { state: "conflict", reason: "A Height Adjustment wardrobe asset is listed twice.", count: 0 };
      }
      seenCatalog.add(asset);
      if (ENTRY_BY_NAME.has(asset.Name)) {
        if (chosenByName.get(asset.Name) !== asset || !groupAssetSet.has(asset)) {
          return { state: "conflict", reason: "A Height Adjustment wardrobe height asset is duplicated.", count: 0 };
        }
      } else if (!groupAssetSet.has(asset)) {
        return { state: "conflict", reason: "Unexpected extra assets occupy the Height Adjustment wardrobe group.", count: 0 };
      }
    }
    for (const asset of groupAssets) {
      if (!seenCatalog.has(asset)) {
        return { state: "conflict", reason: "The Height Adjustment wardrobe assets are missing from the Bondage Club catalog.", count: 0 };
      }
    }
    // When Bondage Club lookups exist, they must resolve to the live objects;
    // stale map entries would break InventoryWear and appearance bundles.
    try {
      if (typeof ROOT.AssetGroupGet === "function" && ROOT.AssetGroupGet(FAMILY, GROUP) !== group) {
        return { state: "conflict", reason: "The Height Adjustment wardrobe group is not indexed by Bondage Club.", count: EXPECTED_COUNT };
      }
      if (typeof ROOT.AssetGet === "function") {
        for (const item of heights) {
          if (ROOT.AssetGet(FAMILY, GROUP, item.entry.assetName) !== item.asset) {
            return { state: "conflict", reason: "A Height Adjustment wardrobe asset is not indexed by Bondage Club.", count: EXPECTED_COUNT };
          }
        }
      }
    } catch (_) {
      return { state: "conflict", reason: "Bondage Club asset lookups could not verify the Height Adjustment wardrobe group.", count: 0 };
    }
    return {
      state: "ours",
      group,
      assets: heights.map(item => item.asset),
      extras,
      count: EXPECTED_COUNT
    };
  }

  // Restores readable labels/order after Bondage Club's CSV description pass or
  // Echo's asset manager refresh. Only touches the 24 height assets; Echo's
  // utility assets keep their own description and sort values.
  function restoreDescriptions() {
    try {
      const groupList = listOf("AssetGroup");
      if (!groupList) return false;
      let restored = false;
      for (const group of groupList) {
        if (!group || group.Name !== GROUP) continue;
        normaliseGroupLabel(group);
        if (!Array.isArray(group.Asset)) continue;
        let found = 0;
        for (const asset of group.Asset) {
          if (!asset || !asset.Group || asset.Group.Name !== GROUP) continue;
          const entry = typeof asset.Name === "string" ? ENTRY_BY_NAME.get(asset.Name) : null;
          if (!entry) continue;
          if (asset.Description !== entry.description) asset.Description = entry.description;
          const sortOverride = sortOverrideFor(entry);
          if (asset.DialogSortOverride !== sortOverride) asset.DialogSortOverride = sortOverride;
          found += 1;
        }
        if (found === EXPECTED_COUNT) restored = true;
      }
      return restored;
    } catch (_) {
      return false;
    }
  }

  function availability() {
    const current = inspect();
    if (current.state !== "ours") {
      return { ok: false, reason: current.reason, count: current.count || 0 };
    }
    const group = current.group;
    if (isMissingGroupLabel(group.Description)) {
      return { ok: false, reason: "Height Adjustment wardrobe group description is not restored yet.", count: EXPECTED_COUNT };
    }
    if (group.AllowCustomize !== true) {
      return { ok: false, reason: "The Height Adjustment wardrobe group is not available in Change Clothes.", count: EXPECTED_COUNT };
    }
    for (let index = 0; index < EXPECTED_COUNT; index += 1) {
      const entry = HEIGHT_ASSETS[index];
      const asset = current.assets[index];
      if (asset.Description !== entry.description) {
        return { ok: false, reason: "Height Adjustment wardrobe descriptions are not restored yet.", count: EXPECTED_COUNT };
      }
      if (asset.DialogSortOverride !== sortOverrideFor(entry)) {
        return { ok: false, reason: "Height Adjustment wardrobe sort order is not restored yet.", count: EXPECTED_COUNT };
      }
    }
    return { ok: true, reason: null, count: EXPECTED_COUNT };
  }

  // Steady-state guard for ensureRegistered(): availability() already proved
  // the 24 heights, live catalog membership, lookups, labels and sort. Check
  // the remaining group-shape invariants that full reconciliation repairs
  // (AllowNone, Family/Category, DynamicGroupName, extras-before-heights)
  // before skipping the rebuild.
  function isSteadyState(group) {
    if (!group || group.AllowNone !== true || group.AllowCustomize !== true) return false;
    if (group.Family !== FAMILY || group.Category !== "Appearance") return false;
    const assets = Array.isArray(group.Asset) ? group.Asset : null;
    if (!assets) return false;
    let seenHeight = false;
    for (const asset of assets) {
      if (!asset || asset.Group !== group || !asset.DynamicGroupName) return false;
      if (ENTRY_BY_NAME.has(asset.Name)) {
        seenHeight = true;
        continue;
      }
      if (seenHeight) return false;
      if (typeof ROOT.AssetGet === "function" && ROOT.AssetGet(FAMILY, GROUP, asset.Name) !== asset) return false;
    }
    return true;
  }

  function isAvailable() {
    return availability().ok;
  }

  // Removes only objects created by this registration attempt and a group this
  // attempt created. Echo's existing assets/groups are never rolled back here.
  function rollbackCreated(groupList, assetList, createdGroup, createdAssets) {
    try {
      const createdSet = new Set(Array.isArray(createdAssets) ? createdAssets : []);
      // Remove created asset objects from every group's Asset list, including
      // a pre-existing Echo group this attempt partially extended. Otherwise a
      // failed registration would leave non-live objects in Group.Asset and
      // later reconciliation attempts would keep selecting them.
      if (createdSet.size > 0) {
        for (const group of groupList) {
          if (!group || !Array.isArray(group.Asset) || group.Asset.length === 0) continue;
          for (let index = group.Asset.length - 1; index >= 0; index -= 1) {
            if (createdSet.has(group.Asset[index])) group.Asset.splice(index, 1);
          }
        }
      }
      if (createdGroup) {
        if (Array.isArray(createdGroup.Asset)) createdGroup.Asset.length = 0;
        for (let index = groupList.length - 1; index >= 0; index -= 1) {
          if (groupList[index] === createdGroup) groupList.splice(index, 1);
        }
        const groupMap = ROOT.AssetGroupMap;
        if (groupMap && typeof groupMap.get === "function" && typeof groupMap.delete === "function" &&
            groupMap.get(GROUP) === createdGroup) {
          groupMap.delete(GROUP);
        }
      }
      if (createdSet.size > 0) {
        for (let index = assetList.length - 1; index >= 0; index -= 1) {
          if (createdSet.has(assetList[index])) assetList.splice(index, 1);
        }
        const assetMap = ROOT.AssetMap;
        if (assetMap && typeof assetMap.get === "function" && typeof assetMap.delete === "function") {
          for (const entry of HEIGHT_ASSETS) {
            const key = GROUP + "/" + entry.assetName;
            const current = assetMap.get(key);
            if (createdSet.has(current)) assetMap.delete(key);
          }
        }
      }
    } catch (_) { /* best effort */ }
  }

  function ensureRegistered() {
    if (registering) {
      return { ok: false, registered: false, reason: "Height Adjustment wardrobe registration is already in progress.", count: 0 };
    }
    try {
      const groupList = listOf("AssetGroup");
      const assetList = listOf("Asset");
      if (!groupList || !assetList || groupList.length === 0) {
        return { ok: false, registered: false, reason: "Bondage Club asset catalog is not ready yet.", count: 0 };
      }
      if (typeof ROOT.AssetGroupAdd !== "function" || typeof ROOT.AssetAdd !== "function") {
        return { ok: false, registered: false, reason: "Bondage Club asset APIs are not ready yet.", count: 0 };
      }
      try {
        const ready = availability();
        if (ready.ok) {
          let currentGroup = null;
          try {
            if (typeof ROOT.AssetGroupGet === "function") currentGroup = ROOT.AssetGroupGet(FAMILY, GROUP);
          } catch (_) { currentGroup = null; }
          if (!currentGroup || currentGroup.Name !== GROUP || !groupList.includes(currentGroup)) {
            currentGroup = null;
            for (const candidate of groupList) {
              if (candidate && candidate.Name === GROUP) { currentGroup = candidate; break; }
            }
          }
          if (isSteadyState(currentGroup)) {
            return { ok: true, registered: true, reason: null, count: EXPECTED_COUNT };
          }
        }
      } catch (_) { /* fall through to full reconciliation */ }
      registering = true;
      let createdGroup = null;
      const createdAssets = [];
      try {
        // Canonical group: the group Bondage Club indexes for this name, else the
        // most recently added matching group (Echo's late-loaded group wins).
        let canonical = null;
        try {
          if (typeof ROOT.AssetGroupGet === "function") {
            const mapped = ROOT.AssetGroupGet(FAMILY, GROUP);
            if (mapped && mapped.Name === GROUP && groupList.includes(mapped)) canonical = mapped;
          }
        } catch (_) { /* fall back to list scan */ }
        if (!canonical) {
          for (let index = groupList.length - 1; index >= 0; index -= 1) {
            const candidate = groupList[index];
            if (candidate && candidate.Name === GROUP) {
              canonical = candidate;
              break;
            }
          }
        }
        if (canonical) {
          if (canonical.Family && canonical.Family !== FAMILY) {
            return { ok: false, registered: false, reason: "The Height Adjustment wardrobe group uses an unexpected asset family.", count: 0 };
          }
          if (canonical.Category != null && canonical.Category !== "Appearance") {
            return { ok: false, registered: false, reason: "The Height Adjustment wardrobe group uses an unexpected category.", count: 0 };
          }
        } else {
          const definition = groupDefinition();
          canonical = ROOT.AssetGroupAdd(FAMILY, definition);
          if (!canonical || canonical.Name !== GROUP) {
            throw new Error("AssetGroupAdd did not return the shared Height Adjustment group.");
          }
          createdGroup = canonical;
          canonical.Description = GROUP_DESCRIPTION;
        }
        ensureGroupShape(canonical);

        const duplicateGroups = [];
        for (const candidate of groupList) {
          if (candidate && candidate.Name === GROUP && candidate !== canonical) duplicateGroups.push(candidate);
        }

        // Collect one canonical asset per height name and keep every non-height
        // extra (Echo's 缩小地上 / 缩小浮空 or unknown add-ons) untouched.
        const heightByName = new Map();
        const extras = [];
        const extraByName = new Map();
        const chooseHeight = asset => {
          const entry = typeof asset.Name === "string" ? ENTRY_BY_NAME.get(asset.Name) : null;
          if (!entry || heightByName.has(asset.Name)) return;
          asset.Group = canonical;
          if (!asset.DynamicGroupName) asset.DynamicGroupName = GROUP;
          heightByName.set(asset.Name, asset);
        };
        const chooseExtra = asset => {
          if (!asset || typeof asset.Name !== "string" || !asset.Name) return;
          if (ENTRY_BY_NAME.has(asset.Name) || extraByName.has(asset.Name)) return;
          asset.Group = canonical;
          if (!asset.DynamicGroupName) asset.DynamicGroupName = GROUP;
          extraByName.set(asset.Name, asset);
          extras.push(asset);
        };

        // Canonical group first, then duplicate groups, then any live catalog
        // asset still tagged with the shared group name. Extras keep their
        // existing forward order. For height names the most recently appended
        // object wins, so if Echo's asset manager adds its own asset objects to
        // the canonical group after a partial reconcile, Echo's registry objects
        // stay live instead of being replaced by our earlier copies.
        const canonicalAssets = Array.isArray(canonical.Asset) ? canonical.Asset.slice() : [];
        for (const asset of canonicalAssets) {
          if (!asset || typeof asset.Name !== "string") continue;
          if (!ENTRY_BY_NAME.has(asset.Name)) chooseExtra(asset);
        }
        for (const duplicate of duplicateGroups) {
          for (const asset of (Array.isArray(duplicate.Asset) ? duplicate.Asset.slice() : [])) {
            if (!asset || typeof asset.Name !== "string") continue;
            if (!ENTRY_BY_NAME.has(asset.Name)) chooseExtra(asset);
          }
        }
        const liveAssets = assetList.slice();
        for (let index = canonicalAssets.length - 1; index >= 0; index -= 1) {
          const asset = canonicalAssets[index];
          if (asset && typeof asset.Name === "string" && ENTRY_BY_NAME.has(asset.Name)) chooseHeight(asset);
        }
        for (let d = duplicateGroups.length - 1; d >= 0; d -= 1) {
          const assets = Array.isArray(duplicateGroups[d].Asset) ? duplicateGroups[d].Asset.slice() : [];
          for (let index = assets.length - 1; index >= 0; index -= 1) {
            const asset = assets[index];
            if (asset && typeof asset.Name === "string" && ENTRY_BY_NAME.has(asset.Name)) chooseHeight(asset);
          }
        }
        for (let index = liveAssets.length - 1; index >= 0; index -= 1) {
          const asset = liveAssets[index];
          if (!asset || !asset.Group || asset.Group.Name !== GROUP || typeof asset.Name !== "string") continue;
          if (ENTRY_BY_NAME.has(asset.Name)) chooseHeight(asset);
        }
        for (const asset of liveAssets) {
          if (!asset || !asset.Group || asset.Group.Name !== GROUP || typeof asset.Name !== "string") continue;
          if (!ENTRY_BY_NAME.has(asset.Name)) chooseExtra(asset);
        }

        // Create only the missing height assets (16 on a clean install, 0 when
        // Echo already registered all of them).
        const addGroupDef = groupDefinition();
        for (const entry of HEIGHT_ASSETS) {
          if (heightByName.has(entry.assetName)) continue;
          const created = ROOT.AssetAdd(canonical, assetDefinition(entry), undefined, addGroupDef);
          if (!created || created.Name !== entry.assetName) {
            throw new Error("AssetAdd did not return " + entry.assetName + ".");
          }
          createdAssets.push(created);
          created.Group = canonical;
          if (!created.DynamicGroupName) created.DynamicGroupName = GROUP;
          heightByName.set(entry.assetName, created);
        }

        const orderedHeights = [];
        for (const entry of HEIGHT_ASSETS) {
          const asset = heightByName.get(entry.assetName);
          if (!asset) throw new Error("Missing Height Adjustment asset " + entry.assetName + ".");
          asset.Group = canonical;
          if (!asset.DynamicGroupName) asset.DynamicGroupName = GROUP;
          asset.Description = entry.description;
          asset.DialogSortOverride = sortOverrideFor(entry);
          orderedHeights.push(asset);
        }

        // One continuous section: Echo extras first, then the 24 height items
        // in ascending -150..+80 cm order.
        const finalAssets = extras.concat(orderedHeights);
        canonical.Asset.length = 0;
        for (const asset of finalAssets) canonical.Asset.push(asset);

        // Rebuild the live catalog entries for this group in place: keep one
        // copy of every canonical asset, drop duplicate group/height copies,
        // leave all unrelated assets untouched.
        const finalSet = new Set(finalAssets);
        const kept = [];
        const seen = new Set();
        for (const asset of assetList) {
          if (asset && asset.Group && asset.Group.Name === GROUP) {
            if (!finalSet.has(asset) || seen.has(asset)) continue;
            seen.add(asset);
          }
          kept.push(asset);
        }
        for (const asset of finalAssets) {
          if (!seen.has(asset)) {
            kept.push(asset);
            seen.add(asset);
          }
        }
        assetList.length = 0;
        for (const asset of kept) assetList.push(asset);

        // Remove duplicate groups (their assets were moved above).
        for (const duplicate of duplicateGroups) {
          if (Array.isArray(duplicate.Asset)) duplicate.Asset.length = 0;
        }
        for (let index = groupList.length - 1; index >= 0; index -= 1) {
          const candidate = groupList[index];
          if (candidate && candidate.Name === GROUP && candidate !== canonical) groupList.splice(index, 1);
        }

        // Restore Bondage Club lookup maps to the canonical objects.
        const groupMap = ROOT.AssetGroupMap;
        if (groupMap && typeof groupMap.set === "function") groupMap.set(GROUP, canonical);
        const assetMap = ROOT.AssetMap;
        if (assetMap && typeof assetMap.set === "function") {
          for (const asset of finalAssets) {
            if (asset && typeof asset.Name === "string") assetMap.set(GROUP + "/" + asset.Name, asset);
          }
        }
      } catch (error) {
        rollbackCreated(groupList, assetList, createdGroup, createdAssets);
        return {
          ok: false,
          registered: false,
          reason: "Height Adjustment wardrobe registration failed: " + errorText(error),
          count: 0
        };
      } finally {
        registering = false;
      }
      restoreDescriptions();
      const ready = availability();
      if (ready.ok) return { ok: true, registered: true, reason: null, count: EXPECTED_COUNT };
      const fallback = inspect();
      return {
        ok: false,
        registered: false,
        reason: ready.reason || fallback.reason || "Height Adjustment wardrobe is not ready.",
        count: ready.count || fallback.count || 0
      };
    } catch (error) {
      registering = false;
      return {
        ok: false,
        registered: false,
        reason: "Height Adjustment wardrobe registration failed: " + errorText(error),
        count: 0
      };
    }
  }

  function findItem(character) {
    try {
      const appearance = character && Array.isArray(character.Appearance) ? character.Appearance : null;
      if (!appearance) return null;
      for (const item of appearance) {
        const asset = item && item.Asset;
        const group = asset && asset.Group;
        if (!asset || !group || group.Name !== GROUP) continue;
        const assetName = typeof asset.Name === "string" ? asset.Name : "";
        const entry = assetName ? ENTRY_BY_NAME.get(assetName) : null;
        if (entry) {
          return { item, assetName, adjustmentCm: entry.adjustmentCm, index: entry.index, known: true };
        }
        return { item, assetName, adjustmentCm: null, index: null, known: false };
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  function asset(adjustmentCm) {
    try {
      const entry = ENTRY_BY_CM.get(adjustmentCm);
      if (!entry) return null;
      let current = inspect();
      if (current.state !== "ours") {
        try { ensureRegistered(); } catch (_) { /* reported by the next inspect */ }
        current = inspect();
      }
      if (current.state !== "ours") return null;
      const liveAsset = current.assets[entry.index];
      return liveAsset && liveAsset.Name === entry.assetName ? liveAsset : null;
    } catch (_) {
      return null;
    }
  }

  function previewHook(args, next) {
    const target = args && args[2];
    const group = target && target.Group;
    const entry = target && typeof target.Name === "string" ? ENTRY_BY_NAME.get(target.Name) : null;
    if (!entry || !group || group.Name !== GROUP) return next(args);
    if (typeof ROOT.DrawPreviewBox !== "function") return next(args);
    const source = args[3] && typeof args[3] === "object" ? args[3] : {};
    const options = {
      Background: source.Background,
      Foreground: source.Foreground,
      Vibrating: source.Vibrating,
      Border: source.Border,
      Hover: source.Hover,
      HoverBackground: source.HoverBackground,
      Disabled: source.Disabled,
      Icons: source.Icons,
      Width: source.Width,
      Height: source.Height
    };
    const description = typeof target.Description === "string" && target.Description === entry.description
      ? target.Description : entry.description;
    ROOT.DrawPreviewBox(args[0], args[1], "", description, options);
    return undefined;
  }

  // Echo's asset manager filters its custom assets from Change Clothes for
  // non-player targets that are not tagged with Echo. Its original 8 height
  // assets are in that registry, so restore any missing height asset of the
  // shared group here. Never duplicates; adds only our 24 height assets.
  function restoreDialogInventory(args) {
    if (!args || !args[0]) return;
    const character = args[0];
    const focus = args[1];
    const focusName = focus && typeof focus === "object" ? focus.Name : focus;
    if (focusName !== GROUP) return;
    if (args[3] === true) return; // lock picker
    if (typeof ROOT.DialogMenuMode === "string" && ROOT.DialogMenuMode === "permissions") return;
    const dialog = ROOT.DialogInventory;
    if (!Array.isArray(dialog)) return;
    const add = ROOT.DialogInventoryAdd;
    const appearanceItem = ROOT.AppearanceItem;
    if (typeof add !== "function" || !appearanceItem || typeof appearanceItem.fromAsset !== "function") return;
    const current = inspect();
    if (current.state !== "ours") return;
    let wornName = null;
    if (Array.isArray(character.Appearance)) {
      for (const row of character.Appearance) {
        const wornAsset = row && row.Asset;
        if (wornAsset && wornAsset.Group && wornAsset.Group.Name === GROUP) {
          wornName = typeof wornAsset.Name === "string" ? wornAsset.Name : null;
          break;
        }
      }
    }
    const present = new Set();
    for (const row of dialog) {
      const asset = row && row.Asset;
      if (asset && typeof asset.Name === "string") present.add(asset.Name);
    }
    let added = 0;
    for (const asset of current.assets) {
      if (!asset || present.has(asset.Name)) continue;
      let available = false;
      try {
        available = typeof ROOT.InventoryAvailable === "function"
          ? !!ROOT.InventoryAvailable(character, asset.Name, GROUP)
          : (asset.Value === 0 || asset.Value == null);
      } catch (_) {
        available = false;
      }
      if (!available) continue;
      try {
        const item = appearanceItem.fromAsset(asset);
        if (!item) continue;
        // Restored rows must keep the real worn flag (used by preview colour,
        // click/removal behaviour and list state for non-player targets).
        add(character, item, asset.Name === wornName);
        present.add(asset.Name);
        added += 1;
      } catch (_) { /* keep restoring the remaining items */ }
    }
    if (added > 0 && typeof ROOT.DialogInventorySort === "function") {
      try { ROOT.DialogInventorySort(); } catch (_) { /* sorting is best effort */ }
    }
  }

  function install(modApi) {
    const sdk = ROOT.PuppetClientModSDK && ROOT.PuppetClientModSDK.api;
    const api = modApi && typeof modApi.hookFunction === "function"
      ? modApi
      : (sdk && typeof sdk.hookFunction === "function" ? sdk : null);
    if (!api) {
      return { ok: false, reason: "Puppet Client Mod SDK is unavailable; wardrobe hooks were not installed.", destroy() {} };
    }
    if (installed) {
      if (installed.api === api) return installed.handle;
      try { installed.handle.destroy(); } catch (_) { /* ignore */ }
    }
    const removers = [];
    let destroyed = false;
    function addHook(name, hook) {
      const remove = api.hookFunction(name, HOOK_PRIORITY, hook);
      if (typeof remove !== "function") throw new Error("Mod SDK did not return a remover for " + name + ".");
      removers.push(remove);
    }
    const handle = {
      ok: true,
      reason: null,
      destroy() {
        if (destroyed) return;
        destroyed = true;
        while (removers.length > 0) {
          const remove = removers.pop();
          try { remove(); } catch (_) { /* ignore */ }
        }
        if (installed && installed.handle === handle) installed = null;
      }
    };
    try {
      addHook("AssetLoadAll", function (args, next) {
        const result = next(args);
        try { ensureRegistered(); } catch (_) { /* hooks must never throw */ }
        return result;
      });
      addHook("AssetBuildDescription", function (args, next) {
        const result = next(args);
        try { restoreDescriptions(); } catch (_) { /* hooks must never throw */ }
        return result;
      });
      addHook("DrawAssetPreview", previewHook);
      addHook("AppearanceLoad", function (args, next) {
        try { ensureRegistered(); } catch (_) { /* Change Clothes opens with whatever is live */ }
        return next(args);
      });
      addHook("DialogInventoryBuild", function (args, next) {
        const focus = args && args[1];
        if (focus && typeof focus === "object" && focus.Name === GROUP) {
          try { ensureRegistered(); } catch (_) { /* restore below uses whatever is live */ }
        }
        const result = next(args);
        try { restoreDialogInventory(args); } catch (_) { /* hooks must never throw */ }
        return result;
      });
    } catch (error) {
      while (removers.length > 0) {
        const remove = removers.pop();
        try { remove(); } catch (_) { /* ignore */ }
      }
      return {
        ok: false,
        reason: "Height Adjustment wardrobe hooks could not be installed: " + errorText(error),
        destroy() {}
      };
    }
    installed = { api, handle };
    try { ensureRegistered(); } catch (_) { /* catalog may not be ready yet */ }
    return handle;
  }

  ROOT.PuppetClientPuppetSizeWardrobe = Object.freeze({
    GROUP,
    FAMILY,
    GROUP_DESCRIPTION,
    ECHO_EXTRA_NAMES,
    HEIGHT_NAMES,
    ensureRegistered,
    isAvailable,
    availability,
    findItem,
    asset,
    restoreDescriptions,
    install
  });

  // Install the wardrobe hooks as soon as runtime-2 loads (pre-login) so the
  // shared group survives BC's GameStart AssetLoadAll() reset. If the Mod SDK
  // API is unavailable or hook installation fails, still attempt registration;
  // the executor controller reuses this handle and retries on compose.
  try {
    const sdk = ROOT.PuppetClientModSDK && ROOT.PuppetClientModSDK.api;
    const early = sdk && typeof sdk.hookFunction === "function" ? install(sdk) : null;
    if (!early || early.ok !== true) {
      try { ensureRegistered(); } catch (_) { /* hooks/lifecycle will retry */ }
    }
  } catch (_) {
    try { ensureRegistered(); } catch (_) { /* hooks/lifecycle will retry */ }
  }
})();
