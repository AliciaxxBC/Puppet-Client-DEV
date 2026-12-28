/* Puppet Client Puppet Size wardrobe assets.
 * Owns the real Bondage Club appearance group `PuppetClient_Height` and its
 * 24 selectable height assets (-150..+80 cm in 10 cm steps). Registration is
 * idempotent and is repeated after every native `AssetLoadAll` reset through a
 * persistent post-hook; a post-`AssetBuildDescription` hook restores the short
 * descriptors that Bondage Club's CSV loader overwrites with placeholder text.
 * `DrawAssetPreview` is intercepted only for our assets so Change Clothes
 * never requests non-existent preview PNGs. No height math, lock, refresh,
 * network, timers or observers live here.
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
    ? SHARED.GROUP_DESCRIPTION : "Puppet Size";
  const HEIGHT_ASSETS = SHARED.HEIGHT_ASSETS;
  const EXPECTED_COUNT = HEIGHT_ASSETS.length;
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

  function groupDefinition() {
    return {
      Group: GROUP,
      AllowNone: true,
      AllowCustomize: true,
      AllowColorize: false,
      Category: "Appearance",
      Clothing: false,
      BodyCosplay: false,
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
      Description: entry.description,
      // Bondage Club sorts Change Clothes tiles by `${DialogSortOverride}${Description}`
      // with numeric collation. A two-digit index + separator keeps the 24
      // options in ascending -150..+80 order (plain "-10 cm"/"+10 cm"/"0 cm"
      // text would otherwise sort out of order).
      DialogSortOverride: String(entry.index).padStart(2, "0") + ":",
      Value: 0,
      Visible: false,
      Random: false,
      Wear: true,
      AllowLock: false
    };
  }

  function hasOursName(asset) {
    if (!asset) return false;
    const entry = ENTRY_BY_NAME.get(asset.Name);
    return !!entry && asset.Group && asset.Group.Name === GROUP;
  }

  // Structural inspection only (descriptions are restored separately because
  // Bondage Club's CSV description build overwrites them).
  function inspect() {
    const groupList = listOf("AssetGroup");
    const assetList = listOf("Asset");
    if (!groupList || !assetList) {
      return { state: "missing", reason: "Bondage Club asset catalog is not ready yet.", count: 0 };
    }
    const catalog = new Set(assetList);
    const matches = [];
    for (const group of groupList) {
      if (group && group.Name === GROUP) matches.push(group);
    }
    if (matches.length === 0) {
      return { state: "missing", reason: "Puppet Size wardrobe group is not registered yet.", count: 0 };
    }
    if (matches.length > 1) {
      return { state: "conflict", reason: "Duplicate Puppet Size wardrobe groups were found.", count: matches.length };
    }
    const group = matches[0];
    if (group.Family && group.Family !== FAMILY) {
      return { state: "conflict", reason: "The Puppet Size wardrobe group uses an unexpected asset family.", count: 0 };
    }
    const groupAssets = Array.isArray(group.Asset) ? group.Asset : null;
    if (!groupAssets || groupAssets.length !== EXPECTED_COUNT) {
      return {
        state: "conflict",
        reason: "The Puppet Size wardrobe group does not contain the expected 24 assets.",
        count: groupAssets ? groupAssets.length : 0
      };
    }
    const byName = new Map();
    for (let index = 0; index < EXPECTED_COUNT; index += 1) {
      const entry = HEIGHT_ASSETS[index];
      const asset = groupAssets[index];
      if (!entry || !asset || asset.Name !== entry.assetName) {
        return { state: "conflict", reason: "The Puppet Size wardrobe assets are incomplete or out of order.", count: groupAssets.length };
      }
      const assetGroup = asset.Group;
      if (!assetGroup || assetGroup.Name !== GROUP || (assetGroup.Family && assetGroup.Family !== FAMILY) ||
          assetGroup !== group || !catalog.has(asset)) {
        return { state: "conflict", reason: "The Puppet Size wardrobe assets are not live Bondage Club assets.", count: 0 };
      }
      if (byName.has(asset.Name)) {
        return { state: "conflict", reason: "A Puppet Size wardrobe asset is duplicated.", count: groupAssets.length };
      }
      byName.set(asset.Name, asset);
    }
    let ownInCatalog = 0;
    for (const asset of assetList) {
      if (!asset || !asset.Group || asset.Group.Name !== GROUP) continue;
      ownInCatalog += 1;
      if (!byName.has(asset.Name) || byName.get(asset.Name) !== asset || asset.Group !== group) {
        return { state: "conflict", reason: "Unexpected extra assets occupy the Puppet Size wardrobe group.", count: ownInCatalog };
      }
    }
    if (ownInCatalog !== EXPECTED_COUNT) {
      return { state: "conflict", reason: "The Puppet Size wardrobe assets are missing from the Bondage Club catalog.", count: ownInCatalog };
    }
    // When Bondage Club lookups exist, they must resolve to the live objects;
    // stale map entries would break InventoryWear and appearance bundles.
    try {
      if (typeof ROOT.AssetGroupGet === "function" && ROOT.AssetGroupGet(FAMILY, GROUP) !== group) {
        return { state: "conflict", reason: "The Puppet Size wardrobe group is not indexed by Bondage Club.", count: EXPECTED_COUNT };
      }
      if (typeof ROOT.AssetGet === "function") {
        for (let index = 0; index < EXPECTED_COUNT; index += 1) {
          const asset = groupAssets[index];
          if (ROOT.AssetGet(FAMILY, GROUP, asset.Name) !== asset) {
            return { state: "conflict", reason: "A Puppet Size wardrobe asset is not indexed by Bondage Club.", count: EXPECTED_COUNT };
          }
        }
      }
    } catch (_) {
      return { state: "conflict", reason: "Bondage Club asset lookups could not verify the Puppet Size wardrobe group.", count: 0 };
    }
    return { state: "ours", group, assets: groupAssets, count: EXPECTED_COUNT };
  }

  // Restores readable group/asset labels after Bondage Club's CSV description
  // pass. Only touches live structures that structurally match our 24 assets.
  function restoreDescriptions() {
    try {
      const groupList = listOf("AssetGroup");
      if (!groupList) return false;
      const matches = [];
      for (const group of groupList) {
        if (group && group.Name === GROUP) matches.push(group);
      }
      if (matches.length !== 1) return false;
      const group = matches[0];
      const groupAssets = Array.isArray(group.Asset) ? group.Asset : null;
      if (!groupAssets || groupAssets.length !== EXPECTED_COUNT) return false;
      for (let index = 0; index < EXPECTED_COUNT; index += 1) {
        const entry = HEIGHT_ASSETS[index];
        const asset = groupAssets[index];
        if (!entry || !asset || asset.Name !== entry.assetName ||
            !asset.Group || asset.Group.Name !== GROUP || asset.Group !== group) return false;
      }
      if (group.Description !== GROUP_DESCRIPTION) group.Description = GROUP_DESCRIPTION;
      for (let index = 0; index < EXPECTED_COUNT; index += 1) {
        const entry = HEIGHT_ASSETS[index];
        const asset = groupAssets[index];
        if (asset.Description !== entry.description) asset.Description = entry.description;
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function availability() {
    const current = inspect();
    if (current.state !== "ours") {
      return { ok: false, reason: current.reason, count: current.count || 0 };
    }
    if (current.group.Description !== GROUP_DESCRIPTION) {
      return { ok: false, reason: "Puppet Size wardrobe group description is not restored yet.", count: EXPECTED_COUNT };
    }
    for (let index = 0; index < EXPECTED_COUNT; index += 1) {
      const entry = HEIGHT_ASSETS[index];
      if (current.assets[index].Description !== entry.description) {
        return { ok: false, reason: "Puppet Size wardrobe descriptions are not restored yet.", count: EXPECTED_COUNT };
      }
    }
    return { ok: true, reason: null, count: EXPECTED_COUNT };
  }

  function isAvailable() {
    return availability().ok;
  }

  function rollbackRegistration(groupList, assetList, groupCountBefore, group) {
    try {
      for (let index = assetList.length - 1; index >= 0; index -= 1) {
        const asset = assetList[index];
        if (asset && ((group && asset.Group === group) || hasOursName(asset))) {
          assetList.splice(index, 1);
        }
      }
      for (let index = groupList.length - 1; index >= groupCountBefore; index -= 1) {
        const candidate = groupList[index];
        if (candidate && (candidate === group || candidate.Name === GROUP)) groupList.splice(index, 1);
      }
      if (group && Array.isArray(group.Asset)) group.Asset.length = 0;
      // AssetGroupAdd/AssetAdd also populate BC's lookup maps; drop only entries
      // that still point at our rolled-back group/assets so AssetGet cannot
      // resolve a half-registered object after a failed attempt.
      const assetMap = ROOT.AssetMap;
      if (assetMap && typeof assetMap.get === "function" && typeof assetMap.delete === "function") {
        for (let index = 0; index < EXPECTED_COUNT; index += 1) {
          const key = GROUP + "/" + HEIGHT_ASSETS[index].assetName;
          const current = assetMap.get(key);
          if (current && ((group && current.Group === group) || hasOursName(current))) assetMap.delete(key);
        }
      }
      const groupMap = ROOT.AssetGroupMap;
      if (groupMap && typeof groupMap.get === "function" && typeof groupMap.delete === "function") {
        const current = groupMap.get(GROUP);
        if (current && (current === group || current.Name === GROUP)) groupMap.delete(GROUP);
      }
    } catch (_) { /* best effort */ }
  }

  function ensureRegistered() {
    if (registering) {
      return { ok: false, registered: false, reason: "Puppet Size wardrobe registration is already in progress.", count: 0 };
    }
    try {
      const current = inspect();
      if (current.state === "conflict") {
        return { ok: false, registered: false, reason: current.reason, count: current.count || 0 };
      }
      if (current.state === "ours") {
        restoreDescriptions();
        const ready = availability();
        if (ready.ok) return { ok: true, registered: true, reason: null, count: EXPECTED_COUNT };
        return { ok: false, registered: false, reason: ready.reason, count: ready.count };
      }
      const groupList = listOf("AssetGroup");
      const assetList = listOf("Asset");
      if (!groupList || !assetList || groupList.length === 0 ||
          typeof ROOT.AssetGroupAdd !== "function" || typeof ROOT.AssetAdd !== "function") {
        return { ok: false, registered: false, reason: "Bondage Club asset catalog is not ready yet.", count: 0 };
      }
      registering = true;
      const groupCountBefore = groupList.length;
      let group = null;
      try {
        const definition = groupDefinition();
        group = ROOT.AssetGroupAdd(FAMILY, definition);
        if (!group || group.Name !== GROUP) {
          throw new Error("AssetGroupAdd did not return the Puppet Size group.");
        }
        for (const entry of HEIGHT_ASSETS) {
          const asset = ROOT.AssetAdd(group, assetDefinition(entry), undefined, definition);
          if (!asset || asset.Name !== entry.assetName) {
            throw new Error("AssetAdd did not return " + entry.assetName + ".");
          }
        }
      } catch (error) {
        rollbackRegistration(groupList, assetList, groupCountBefore, group);
        return {
          ok: false,
          registered: false,
          reason: "Puppet Size wardrobe registration failed: " + errorText(error),
          count: 0
        };
      } finally {
        registering = false;
      }
      restoreDescriptions();
      const ready = availability();
      if (ready.ok) return { ok: true, registered: true, reason: null, count: EXPECTED_COUNT };
      return { ok: false, registered: false, reason: ready.reason, count: ready.count };
    } catch (error) {
      registering = false;
      return {
        ok: false,
        registered: false,
        reason: "Puppet Size wardrobe registration failed: " + errorText(error),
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
      const current = inspect();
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
    } catch (error) {
      while (removers.length > 0) {
        const remove = removers.pop();
        try { remove(); } catch (_) { /* ignore */ }
      }
      return {
        ok: false,
        reason: "Puppet Size wardrobe hooks could not be installed: " + errorText(error),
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
    ensureRegistered,
    isAvailable,
    availability,
    findItem,
    asset,
    restoreDescriptions,
    install
  });

  try { ensureRegistered(); } catch (_) { /* hooks/lifecycle will retry */ }
})();
