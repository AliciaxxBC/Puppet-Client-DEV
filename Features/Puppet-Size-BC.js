/* Puppet Client Puppet Size — Bondage Club custom height asset adapter.
 *
 * Verified against current Bondage Club source (R136 alpha, commit 28690bd):
 * - AssetGroupAdd(Family, GroupDef) defaults AllowCustomize to true; the
 *   Change Clothes wardrobe filters g.IsAppearance() && g.AllowCustomize, so
 *   the PuppetClient_Height group must explicitly allow customization.
 * - AssetAdd(Group, AssetDef, ExtendedConfig, GroupDef) initializes Description
 *   from the asset name and stores assets with Value:0 (free/available) while
 *   Visible:false only suppresses drawing. BC's async AssetLoadDescription /
 *   AssetBuildDescription later overwrites custom descriptions with
 *   "MISSING ASSET DESCRIPTION"; a persistent post-hook restores the labels.
 * - AssetLoadAll replaces live Asset/AssetGroup arrays; a persistent hook
 *   re-registers the 24 assets after any reload. No polling or timers exist.
 * - CharacterAppearanceSetHeightModifiers runs during CharacterLoadCanvas;
 *   HeightRatio is a linear visual scale. One priority-1000 hook adds the
 *   selected asset's delta once, for any character wearing a recognized asset.
 *   The hook is installed without requiring Player or write/sync APIs so
 *   passive receivers render remote Puppet Size items after login.
 * - CharacterLoadCanvas(Player) runs for every local appearance change path
 *   (CharacterRefresh, Change Clothes Cancel/Restore and direct redraws; BC's
 *   CharacterAppearanceExit only calls CharacterAppearanceRestore then
 *   CharacterLoadCanvas). A guarded post-hook adopts wardrobe selections while
 *   unlocked, sends the missing ChatRoomCharacterItemUpdate, and re-asserts
 *   the selected asset while Lock is enabled.
 *
 * Selection always wears one of the 24 PC assets (including the real 0 cm
 * asset). Lock only controls enforcement. Reset uses clear() and removes only
 * the PC group item. Destroy/cleanup only removes hooks (no logout churn).
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const SHARED = ROOT.PuppetClientPuppetSizeShared || null;
  if (!SHARED ||
      typeof SHARED.defaults !== "function" || typeof SHARED.sanitise !== "function" ||
      typeof SHARED.heightAssetForAdjustment !== "function" ||
      typeof SHARED.adjustmentForHeightAsset !== "function" ||
      typeof SHARED.isOwnedHeightAsset !== "function" ||
      typeof SHARED.createAssetDefinitions !== "function" ||
      typeof SHARED.createGroupDefinition !== "function" ||
      typeof SHARED.ASSET_FAMILY !== "string" || typeof SHARED.ASSET_GROUP !== "string" ||
      !Array.isArray(SHARED.HEIGHT_ASSETS) || !Array.isArray(SHARED.ASSET_NAMES) ||
      SHARED.HEIGHT_ASSETS.length !== 24 || SHARED.ASSET_NAMES.length !== 24 ||
      !Number.isFinite(SHARED.RATIO_PER_CM) ||
      !Number.isFinite(SHARED.MIN_VISUAL_RATIO) ||
      !Number.isFinite(SHARED.MAX_VISUAL_RATIO)) {
    console.error("[Puppet Client Puppet Size] Shared model is unavailable or incompatible.");
    return;
  }

  const FAMILY = SHARED.ASSET_FAMILY;
  const GROUP = SHARED.ASSET_GROUP;
  const GROUP_DESCRIPTION = SHARED.GROUP_DESCRIPTION || "Puppet Size";
  const ASSET_NAMES = Object.freeze(SHARED.ASSET_NAMES.slice());
  const RATIO_PER_CM = SHARED.RATIO_PER_CM;
  const MIN_RATIO = SHARED.MIN_VISUAL_RATIO;
  const MAX_RATIO = SHARED.MAX_VISUAL_RATIO;
  const HOOK_NAME = "CharacterAppearanceSetHeightModifiers";
  const REFRESH_HOOK_NAME = "CharacterLoadCanvas";
  const PREVIEW_HOOK_NAME = "DrawAssetPreview";
  const ASSET_LOAD_HOOK_NAME = "AssetLoadAll";
  const DESCRIPTION_HOOK_NAME = "AssetBuildDescription";
  const HOOK_PRIORITY = 1000;
  const REGISTRATION_MODE = "puppet-client-assets";

  const REASON_NOT_READY = "Bondage Club assets are not ready.";
  const REASON_API_UNAVAILABLE = "Bondage Club asset API is unavailable.";
  const REASON_REGISTRATION_API = "Bondage Club asset registration is unavailable.";
  const REASON_CONFLICT = "Puppet Size height asset group conflicts with an existing group.";
  const REASON_INCOMPLETE = "Puppet Size height assets are incomplete.";
  const REASON_REGISTRATION_FAILED = "Puppet Size height assets could not be registered.";

  const ASSETS_UNAVAILABLE_MESSAGE = "Puppet Size height assets are unavailable; the selection was not applied.";
  const UNAVAILABLE_MESSAGE = "Bondage Club height controls are unavailable; Puppet Size was not applied.";
  const CONFLICT_MESSAGE = "The Puppet Size height group contains an unrecognized item; it was left unchanged.";
  const APPEARANCE_ERROR_MESSAGE = "Puppet Size could not update the appearance; the previous appearance was restored.";

  let assetsAvailable = false;
  let assetsReason = REASON_NOT_READY;
  let assetsMode = null;
  let assetLoadHookRemover = null;
  let descriptionHookRemover = null;
  let windowLoadListener = null;
  let ownedGroup = null;

  function finiteNumber(value, fallback) {
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function round6(value) {
    const rounded = Math.round(value * 1000000) / 1000000;
    return rounded === 0 ? 0 : rounded;
  }

  function normaliseZero(value) {
    return Object.is(value, -0) || value === 0 ? 0 : value;
  }

  function cloneValue(value) {
    if (value === undefined || value === null) return value;
    try { return JSON.parse(JSON.stringify(value)); }
    catch (error) { return null; }
  }

  function isObject(value) {
    return !!value && typeof value === "object";
  }

  function assetGroupName(asset) {
    const group = asset && typeof asset === "object" ? asset.Group : null;
    return group && typeof group === "object" && typeof group.Name === "string"
      ? group.Name : null;
  }

  function assetName(asset) {
    return asset && typeof asset === "object" && typeof asset.Name === "string" && asset.Name.trim()
      ? asset.Name.trim() : null;
  }

  function sdkModApi() {
    const sdk = ROOT.PuppetClientModSDK;
    const api = sdk && typeof sdk === "object" ? sdk.api : null;
    return api && typeof api.hookFunction === "function" ? api : null;
  }

  function safeAssetGet(groupName, name) {
    if (typeof ROOT.AssetGet !== "function") return null;
    try { return ROOT.AssetGet(FAMILY, groupName, name) || null; }
    catch (error) { return null; }
  }

  function safeGroupGet(groupName) {
    if (typeof ROOT.AssetGroupGet !== "function") return null;
    try { return ROOT.AssetGroupGet(FAMILY, groupName) || null; }
    catch (error) { return null; }
  }

  function liveGroup(groupName) {
    const group = safeGroupGet(groupName);
    if (!group) return null;
    if (Array.isArray(ROOT.AssetGroup) && !ROOT.AssetGroup.includes(group)) return null;
    return group;
  }

  function liveAsset(groupName, name, knownGroup) {
    const group = knownGroup === undefined ? liveGroup(groupName) : knownGroup;
    if (!group) return null;
    const asset = safeAssetGet(groupName, name);
    if (!asset || assetGroupName(asset) !== groupName) return null;
    if (Array.isArray(group.Asset) && !group.Asset.includes(asset)) return null;
    return asset;
  }

  function baseAssetsReady() {
    if (liveGroup("Height")) return true;
    return !!liveAsset("Height", "H0950");
  }

  function allAssetsPresent() {
    const group = liveGroup(GROUP);
    if (!group) return false;
    for (const name of ASSET_NAMES) {
      if (!liveAsset(GROUP, name, group)) return false;
    }
    return true;
  }

  function currentCapability() {
    return {
      available: assetsAvailable === true,
      reason: assetsAvailable ? null : (assetsReason || REASON_NOT_READY),
      mode: assetsAvailable ? (assetsMode || REGISTRATION_MODE) : null
    };
  }

  // Restore human-readable labels and wardrobing flags after BC's async
  // description builder or an AssetLoadAll refresh touches our live objects.
  function decorateAssets() {
    try {
      const group = liveGroup(GROUP);
      if (!group) return;
      group.Description = GROUP_DESCRIPTION;
      group.AllowCustomize = true;
      group.AllowColorize = false;
      for (const name of ASSET_NAMES) {
        const asset = liveAsset(GROUP, name, group);
        if (!asset) continue;
        const cm = SHARED.adjustmentForHeightAsset(name);
        const description = SHARED.assetDescriptionForCm
          ? SHARED.assetDescriptionForCm(cm)
          : (cm === null ? name : (cm > 0 ? "+" + cm : String(cm)) + " cm");
        asset.Description = description;
      }
    } catch (error) { /* decoration must never break BC */ }
  }

  function installAssetLoadHook(api) {
    if (typeof assetLoadHookRemover === "function") return true;
    if (!api || typeof api.hookFunction !== "function") return false;
    if (typeof ROOT.AssetLoadAll !== "function") return false;
    try {
      const remover = api.hookFunction(ASSET_LOAD_HOOK_NAME, HOOK_PRIORITY, function assetLoadHook(args, next) {
        let result;
        try {
          result = typeof next === "function" ? next(args) : undefined;
        } finally {
          try { ensureAssets(api, { installHook: false }); }
          catch (error) { /* ensureAssets fails closed */ }
          try { decorateAssets(); } catch (error) { /* best effort */ }
        }
        return result;
      });
      if (typeof remover === "function") {
        assetLoadHookRemover = remover;
        return true;
      }
    } catch (error) { /* fall through */ }
    return false;
  }

  function installDescriptionHook(api) {
    if (typeof descriptionHookRemover === "function") return true;
    if (!api || typeof api.hookFunction !== "function") return false;
    if (typeof ROOT[DESCRIPTION_HOOK_NAME] !== "function") return false;
    try {
      const remover = api.hookFunction(DESCRIPTION_HOOK_NAME, HOOK_PRIORITY, function descriptionHook(args, next) {
        let result;
        try {
          result = typeof next === "function" ? next(args) : undefined;
        } finally {
          try { decorateAssets(); } catch (error) { /* best effort */ }
        }
        return result;
      });
      if (typeof remover === "function") {
        descriptionHookRemover = remover;
        return true;
      }
    } catch (error) { /* fall through */ }
    return false;
  }

  function installWindowLoadRecovery(api) {
    if (windowLoadListener) return;
    if (typeof ROOT.addEventListener !== "function") return;
    const onLoad = function onPuppetSizeWindowLoad() {
      try { ROOT.removeEventListener?.("load", onLoad); } catch (error) { /* best effort */ }
      windowLoadListener = null;
      try { ensureAssets(api, { installHook: true }); }
      catch (error) { /* fails closed */ }
    };
    try {
      ROOT.addEventListener("load", onLoad, { once: true });
      windowLoadListener = onLoad;
    } catch (error) { /* ignore */ }
  }

  // Register idempotently after BC's catalog exists. Never throws: capability
  // failures are reported through assetsAvailable/reason.
  function ensureAssets(modApi, options) {
    const settings = options && typeof options === "object" ? options : {};
    const installHook = settings.installHook !== false;
    const api = modApi && typeof modApi.hookFunction === "function" ? modApi : sdkModApi();

    if (installHook) {
      installAssetLoadHook(api);
      installDescriptionHook(api);
    }

    if (typeof ROOT.AssetGet !== "function") {
      assetsAvailable = false;
      assetsReason = REASON_API_UNAVAILABLE;
      assetsMode = null;
      if (installHook) installWindowLoadRecovery(api);
      return currentCapability();
    }

    if (assetsAvailable) {
      if (allAssetsPresent()) {
        decorateAssets();
        return currentCapability();
      }
      assetsAvailable = false;
      assetsMode = null;
    }

    if (!baseAssetsReady()) {
      assetsAvailable = false;
      assetsReason = REASON_NOT_READY;
      assetsMode = null;
      return currentCapability();
    }

    if (allAssetsPresent()) {
      assetsAvailable = true;
      assetsReason = null;
      assetsMode = REGISTRATION_MODE;
      decorateAssets();
      return currentCapability();
    }

    if (typeof ROOT.AssetGroupAdd !== "function" || typeof ROOT.AssetAdd !== "function") {
      assetsAvailable = false;
      assetsReason = REASON_REGISTRATION_API;
      assetsMode = null;
      return currentCapability();
    }

    try {
      const groupDefinition = SHARED.createGroupDefinition();
      if (!isObject(groupDefinition) || groupDefinition.Group !== GROUP) {
        throw new Error("Invalid Puppet Size group definition.");
      }
      const existingGroup = liveGroup(GROUP);
      const anyOwnedPresent = ASSET_NAMES.some(name => !!liveAsset(GROUP, name, existingGroup || null));
      let group = existingGroup;

      if (group) {
        if (!anyOwnedPresent && group !== ownedGroup) {
          assetsAvailable = false;
          assetsReason = REASON_CONFLICT;
          assetsMode = null;
          return currentCapability();
        }
      } else {
        if (anyOwnedPresent) {
          assetsAvailable = false;
          assetsReason = REASON_INCOMPLETE;
          assetsMode = null;
          return currentCapability();
        }
        group = ROOT.AssetGroupAdd(FAMILY, groupDefinition);
        if (!isObject(group)) throw new Error("AssetGroupAdd did not return a group.");
        ownedGroup = group;
      }

      const definitions = SHARED.createAssetDefinitions();
      if (!Array.isArray(definitions) || definitions.length !== ASSET_NAMES.length) {
        throw new Error("Invalid Puppet Size asset definitions.");
      }
      for (let index = 0; index < definitions.length; index += 1) {
        const definition = definitions[index];
        const expectedName = ASSET_NAMES[index];
        if (!isObject(definition) || definition.Name !== expectedName) {
          throw new Error("Mismatched Puppet Size asset definition.");
        }
        if (!liveAsset(GROUP, expectedName, group)) {
          ROOT.AssetAdd(group, definition, undefined, groupDefinition);
        }
      }

      if (!allAssetsPresent()) throw new Error("Puppet Size asset verification failed.");
      ownedGroup = group;
      assetsAvailable = true;
      assetsReason = null;
      assetsMode = REGISTRATION_MODE;
      decorateAssets();
    } catch (error) {
      assetsAvailable = false;
      assetsReason = REASON_REGISTRATION_FAILED;
      assetsMode = null;
    }

    return currentCapability();
  }

  function create(options) {
    const settings = options && typeof options === "object" ? options : {};
    const injectedApi = settings.modApi && typeof settings.modApi.hookFunction === "function"
      ? settings.modApi : null;
    const onPlayerAppearanceChange = typeof settings.onPlayerAppearanceChange === "function"
      ? settings.onPlayerAppearanceChange : null;

    let destroyed = false;
    let heightHookRemover = null;
    let previewHookRemover = null;
    let refreshHookRemover = null;
    let selfRefreshDepth = 0;
    let ownedItemName = null;
    let localApplied = false;
    let lastSyncOk = false;
    let observationInitialized = false;
    let lastObservedName = null;
    let currentState = SHARED.defaults();
    let lastResult = makeResult();

    function makeResult(overrides) {
      const base = {
        applied: false,
        synchronised: false,
        refreshed: false,
        restored: false,
        assetsAvailable: assetsAvailable === true,
        assetsReason: assetsAvailable ? null : (assetsReason || null),
        assetsMode: assetsAvailable ? (assetsMode || null) : null
      };
      return overrides && typeof overrides === "object" ? { ...base, ...overrides } : base;
    }

    function modApi() {
      if (injectedApi) return injectedApi;
      return sdkModApi();
    }

    function playerCharacter() {
      const player = ROOT.Player;
      return player && typeof player === "object" ? player : null;
    }

    function hasHeightFunction() {
      return typeof ROOT[HOOK_NAME] === "function";
    }

    function hasSyncFunctions() {
      return typeof ROOT.CharacterRefresh === "function" &&
        typeof ROOT.ServerPlayerAppearanceSync === "function" &&
        typeof ROOT.ChatRoomCharacterItemUpdate === "function";
    }

    function hasAppearanceWriteApis() {
      return typeof ROOT.InventoryWear === "function" ||
        typeof ROOT.CharacterAppearanceSetItem === "function";
    }

    function hasAppearanceRemoveApis() {
      return typeof ROOT.InventoryRemove === "function" ||
        typeof ROOT.CharacterAppearanceSetItem === "function";
    }

    function runtimeSupported(player) {
      try {
        const target = player === undefined ? playerCharacter() : player;
        const api = modApi();
        return !!(api && hasHeightFunction() && hasSyncFunctions() &&
          hasAppearanceWriteApis() && hasAppearanceRemoveApis() && target);
      } catch (error) {
        return false;
      }
    }

    function forceFullHeightFor(character) {
      const viewer = ROOT.Player && typeof ROOT.Player === "object" ? ROOT.Player.VisualSettings : null;
      if (viewer && typeof viewer === "object" && viewer.ForceFullHeight === true) return true;
      const own = character && typeof character === "object" ? character.VisualSettings : null;
      return !!(own && typeof own === "object" && own.ForceFullHeight === true);
    }

    function readGroupItem(character, groupName) {
      if (!character || typeof character !== "object") return null;
      if (Array.isArray(character.Appearance)) {
        for (const candidate of character.Appearance) {
          if (!candidate || typeof candidate !== "object") continue;
          if (assetGroupName(candidate.Asset) === groupName) return candidate;
        }
        return null;
      }
      if (typeof ROOT.InventoryGet === "function") {
        try {
          const item = ROOT.InventoryGet(character, groupName);
          if (item && assetGroupName(item.Asset) === groupName) return item;
        } catch (error) { /* no item */ }
      }
      return null;
    }

    function readPCItem(character) {
      return readGroupItem(character, GROUP);
    }

    function readNative(character) {
      const item = readGroupItem(character, "Height");
      const asset = item && typeof item === "object" ? item.Asset : null;
      const name = assetName(asset);
      const rawZoom = asset && asset.ZoomModifier !== undefined && asset.ZoomModifier !== null
        ? asset.ZoomModifier : 1;
      const numericZoom = finiteNumber(rawZoom, null);
      const ratio = round6(numericZoom === null ? 1 : clamp(numericZoom, 0, 1));
      return { available: name != null, assetName: name, ratio };
    }

    function nativeBaseRatio(character) {
      return forceFullHeightFor(character) ? 1 : readNative(character).ratio;
    }

    function isOwnedAssetName(name) {
      if (typeof name !== "string" || !name) return false;
      try {
        if (SHARED.isOwnedHeightAsset(name) === true) return true;
      } catch (error) { /* fall back to the table */ }
      return ASSET_NAMES.includes(name);
    }

    function readObserved(character) {
      const raw = character ? readPCItem(character) : null;
      const rawName = raw ? assetName(raw.Asset) : null;
      const owned = rawName ? isOwnedAssetName(rawName) : false;
      return {
        raw,
        rawName,
        owned,
        name: owned ? rawName : null,
        adjustmentCm: owned ? SHARED.adjustmentForHeightAsset(rawName) : null,
        unknown: !!(rawName && !owned)
      };
    }

    function initObservation() {
      if (observationInitialized) return;
      try {
        const observed = readObserved(playerCharacter());
        lastObservedName = observed.owned ? observed.name : null;
        observationInitialized = true;
      } catch (error) { /* keep uninitialized until Player exists */ }
    }

    function captureRecognizedItem(item) {
      if (!item || typeof item !== "object" || !item.Asset) return null;
      const name = assetName(item.Asset);
      if (!name || !isOwnedAssetName(name)) return null;
      const assetDifficulty = finiteNumber(item.Asset.Difficulty, 0);
      const difficulty = finiteNumber(item.Difficulty, assetDifficulty);
      return {
        assetName: name,
        color: Array.isArray(item.Color) ? item.Color.slice() : (item.Color ?? null),
        difficulty: round6(difficulty - assetDifficulty),
        property: item.Property === undefined ? undefined : cloneValue(item.Property)
      };
    }

    function writeItem(character, name, capture) {
      if (!character) throw new Error(UNAVAILABLE_MESSAGE);
      if (!name) {
        removePCItem(character);
        return null;
      }
      if (!isOwnedAssetName(name)) throw new Error(CONFLICT_MESSAGE);
      const asset = liveAsset(GROUP, name);
      if (!asset) {
        throw new Error(ASSETS_UNAVAILABLE_MESSAGE + " (" + (assetsReason || REASON_NOT_READY) + ")");
      }
      const color = capture && Array.isArray(capture.color) ? capture.color.slice() : null;
      const difficulty = capture && Number.isFinite(capture.difficulty) ? capture.difficulty : null;
      let written = null;
      if (typeof ROOT.InventoryWear === "function") {
        written = ROOT.InventoryWear(character, name, GROUP, color, difficulty, null, null, false);
      } else if (typeof ROOT.CharacterAppearanceSetItem === "function") {
        written = ROOT.CharacterAppearanceSetItem(
          character, GROUP, asset,
          { color, difficultyFactor: difficulty, initExtendedItem: false }
        );
      } else {
        throw new Error(UNAVAILABLE_MESSAGE);
      }
      const current = readPCItem(character);
      const currentName = current ? assetName(current.Asset) : null;
      if (currentName !== name) throw new Error(APPEARANCE_ERROR_MESSAGE);
      if (capture && capture.property !== undefined) {
        const target = current && current.Asset ? current : written;
        if (target) {
          try { target.Property = cloneValue(capture.property); }
          catch (error) { /* best effort */ }
        }
      }
      return current || written;
    }

    function removePCItem(character) {
      if (!character) throw new Error(UNAVAILABLE_MESSAGE);
      if (typeof ROOT.InventoryRemove === "function") {
        ROOT.InventoryRemove(character, GROUP, false);
      } else if (typeof ROOT.CharacterAppearanceSetItem === "function") {
        ROOT.CharacterAppearanceSetItem(character, GROUP, null);
      } else {
        throw new Error(UNAVAILABLE_MESSAGE);
      }
      if (readPCItem(character)) throw new Error(APPEARANCE_ERROR_MESSAGE);
    }

    function quietRefresh(character) {
      if (typeof ROOT.CharacterRefresh !== "function") return false;
      selfRefreshDepth += 1;
      try {
        ROOT.CharacterRefresh(character, false, false);
        return true;
      } finally {
        selfRefreshDepth -= 1;
      }
    }

    function refreshAndSync(character, sync) {
      if (typeof ROOT.CharacterRefresh !== "function") throw new Error(UNAVAILABLE_MESSAGE);
      quietRefresh(character);
      if (sync === false) return { refreshed: true, synchronised: false };
      if (typeof ROOT.ServerPlayerAppearanceSync !== "function" ||
          typeof ROOT.ChatRoomCharacterItemUpdate !== "function") {
        throw new Error(UNAVAILABLE_MESSAGE);
      }
      ROOT.ServerPlayerAppearanceSync();
      ROOT.ChatRoomCharacterItemUpdate(character, GROUP);
      return { refreshed: true, synchronised: true };
    }

    function bestEffortSync(character) {
      try {
        if (typeof ROOT.ServerPlayerAppearanceSync === "function") ROOT.ServerPlayerAppearanceSync();
      } catch (error) { /* best effort */ }
      try {
        if (character && typeof ROOT.ChatRoomCharacterItemUpdate === "function") {
          ROOT.ChatRoomCharacterItemUpdate(character, GROUP);
        }
      } catch (error) { /* best effort */ }
    }

    function resetTracking() {
      ownedItemName = null;
      localApplied = false;
      lastSyncOk = false;
    }

    // Hot render path. One Appearance scan per unrelated character, then exit
    // when no PC height item is worn. Runs after BC/other hooks so BC has reset
    // HeightRatio to the native baseline; the PC delta is added once, clamped,
    // and never triggers writes, refreshes or network updates.
    function sizeHook(args, next) {
      const result = typeof next === "function" ? next(args) : undefined;
      try {
        const character = args && args[0];
        if (!character || typeof character !== "object") return result;
        const raw = readPCItem(character);
        if (!raw) return result;
        const name = assetName(raw.Asset);
        const adjustmentCm = name ? SHARED.adjustmentForHeightAsset(name) : null;
        if (adjustmentCm === null || !Number.isFinite(adjustmentCm)) return result;
        const entry = SHARED.heightAssetForAdjustment(adjustmentCm);
        if (!entry || !Number.isFinite(entry.deltaRatio)) return result;
        let current = finiteNumber(character.HeightRatio, null);
        if (current === null) current = nativeBaseRatio(character);
        const target = round6(clamp(current + entry.deltaRatio, MIN_RATIO, MAX_RATIO));
        if (character.HeightRatio !== target) character.HeightRatio = target;
      } catch (error) {
        // Rendering must never break because a height item is malformed.
      }
      return result;
    }

    // Empty-path preview for our custom group: BC normally requests missing
    // Preview/<Asset>.png files. Draw the labeled box without an image request.
    function previewHook(args, next) {
      try {
        const asset = args && args[2];
        if (asset && assetGroupName(asset) === GROUP && typeof ROOT.DrawPreviewBox === "function") {
          const drawOptions = args[3] && typeof args[3] === "object" ? args[3] : {};
          const description = drawOptions.Description != null
            ? drawOptions.Description
            : (typeof asset.Description === "string" && asset.Description
              ? asset.Description
              : (assetName(asset) || GROUP_DESCRIPTION));
          ROOT.DrawPreviewBox(args[0], args[1], "", description, drawOptions);
          return undefined;
        }
      } catch (error) { /* fall through to BC's default preview */ }
      return typeof next === "function" ? next(args) : undefined;
    }

    function callExternalChange(change) {
      if (!onPlayerAppearanceChange) return;
      try { onPlayerAppearanceChange(change); }
      catch (error) {
        console.warn("[Puppet Client Puppet Size] External appearance reconciliation failed:", error);
      }
    }

    function reassertLocked(player, desiredName) {
      if (!desiredName) return;
      const previousRaw = readPCItem(player);
      const previousName = previousRaw ? assetName(previousRaw.Asset) : null;
      const previousItem = captureRecognizedItem(previousRaw);
      try {
        // InventoryWear replaces the same-group item directly, so there is no
        // remove/write failure window for a recognized external PC asset.
        writeItem(player, desiredName, null);
        refreshAndSync(player, true);
        currentState = { adjustmentCm: currentState.adjustmentCm, lockEnabled: true };
        ownedItemName = desiredName;
        localApplied = true;
        lastSyncOk = true;
        lastObservedName = desiredName;
        lastResult = makeResult({ applied: true, synchronised: true, refreshed: true, restored: false });
      } catch (error) {
        // Restore the externally worn recognized item without a refresh so the
        // observer leaves lastObservedName unchanged and retries later.
        try {
          if (previousName && isOwnedAssetName(previousName)) {
            writeItem(player, previousName, previousItem);
          } else {
            const current = readPCItem(player);
            const currentName = current ? assetName(current.Asset) : null;
            if (currentName && isOwnedAssetName(currentName)) removePCItem(player);
          }
        } catch (restoreError) { /* retry remains armed */ }
        lastSyncOk = false;
        lastResult = makeResult({ applied: false, synchronised: false, refreshed: false, restored: false });
        throw error;
      }
    }

    // Guarded post-CharacterLoadCanvas observer. Runs only for the local
    // Player after BC's canvas load has completed (CharacterRefresh, Change
    // Clothes Cancel/Restore and direct redraws) and not for controller-
    // initiated refreshes. Handles wardrobe selection/removal and Lock
    // enforcement.
    function afterPlayerRefresh() {
      if (destroyed) return;
      if (selfRefreshDepth > 0) return;
      const player = playerCharacter();
      if (!player) return;
      const observed = readObserved(player);
      if (!observationInitialized) {
        lastObservedName = observed.owned ? observed.name : null;
        observationInitialized = true;
        return;
      }
      // Never touch or interpret a foreign/unrecognized item in our group.
      if (observed.unknown) return;
      const nextObserved = observed.owned ? observed.name : null;
      if (nextObserved === lastObservedName) return;
      const desiredEntry = SHARED.heightAssetForAdjustment(currentState.adjustmentCm);
      const desiredName = desiredEntry ? desiredEntry.assetName : null;

      if (currentState.lockEnabled === true) {
        if (nextObserved === desiredName) {
          lastObservedName = nextObserved;
          return;
        }
        try {
          reassertLocked(player, desiredName);
        } catch (error) {
          // Keep lastObservedName unchanged so the next appearance redraw or
          // CharacterRefresh retries enforcement instead of silently locking
          // in the escape selection.
        }
        return;
      }

      const nextCm = nextObserved === null ? 0 : SHARED.adjustmentForHeightAsset(nextObserved);
      if (nextCm === null || nextCm === undefined) return;
      const nextState = SHARED.sanitise({ adjustmentCm: nextCm, lockEnabled: false });
      if (nextState.adjustmentCm === currentState.adjustmentCm && nextObserved === lastObservedName) return;

      currentState = nextState;
      ownedItemName = nextObserved;
      localApplied = nextObserved !== null;
      lastSyncOk = true;
      lastObservedName = nextObserved;
      let synchronised = false;
      try {
        if (typeof ROOT.ChatRoomCharacterItemUpdate === "function") {
          ROOT.ChatRoomCharacterItemUpdate(player, GROUP);
          synchronised = true;
        }
      } catch (error) { /* best effort room update */ }
      lastResult = makeResult({
        applied: nextObserved !== null,
        synchronised,
        refreshed: false,
        restored: false
      });
      callExternalChange({
        state: { ...currentState },
        external: true,
        removed: nextObserved === null,
        assetName: nextObserved,
        synchronised
      });
    }

    function refreshHook(args, next) {
      const result = typeof next === "function" ? next(args) : undefined;
      try {
        if (selfRefreshDepth > 0) return result;
        const character = args && args[0];
        const player = playerCharacter();
        if (player && character === player) afterPlayerRefresh();
      } catch (error) { /* never break CharacterLoadCanvas */ }
      return result;
    }

    function removeHook(remover, label) {
      if (typeof remover !== "function") return;
      try { remover(); }
      catch (error) {
        console.warn("[Puppet Client Puppet Size] " + label + " cleanup failed.", error);
      }
    }

    function removeRenderHook() {
      removeHook(heightHookRemover, "Height hook");
      heightHookRemover = null;
      removeHook(previewHookRemover, "Preview hook");
      previewHookRemover = null;
    }

    function removeRefreshHook() {
      removeHook(refreshHookRemover, "Canvas observer");
      refreshHookRemover = null;
    }

    function ensureRenderHook() {
      const api = modApi();
      if (!api) return false;
      if (typeof heightHookRemover !== "function") {
        if (!hasHeightFunction()) return false;
        try {
          const remover = api.hookFunction(HOOK_NAME, HOOK_PRIORITY, sizeHook);
          if (typeof remover === "function") heightHookRemover = remover;
        } catch (error) { /* fail below */ }
      }
      if (typeof previewHookRemover !== "function" &&
          typeof ROOT.DrawAssetPreview === "function" &&
          typeof ROOT.DrawPreviewBox === "function") {
        try {
          const remover = api.hookFunction(PREVIEW_HOOK_NAME, HOOK_PRIORITY, previewHook);
          if (typeof remover === "function") previewHookRemover = remover;
        } catch (error) { /* optional */ }
      }
      if (typeof refreshHookRemover !== "function" && typeof ROOT.CharacterLoadCanvas === "function") {
        try {
          const remover = api.hookFunction(REFRESH_HOOK_NAME, HOOK_PRIORITY, refreshHook);
          if (typeof remover === "function") refreshHookRemover = remover;
        } catch (error) { /* optional */ }
      }
      return typeof heightHookRemover === "function";
    }

    function snapshotTracking() {
      return {
        state: currentState,
        ownedItemName,
        localApplied,
        lastSyncOk,
        lastObservedName,
        observationInitialized,
        lastResult
      };
    }

    function restoreTracking(previous) {
      currentState = previous.state;
      ownedItemName = previous.ownedItemName;
      localApplied = previous.localApplied;
      lastSyncOk = previous.lastSyncOk;
      lastObservedName = previous.lastObservedName;
      observationInitialized = previous.observationInitialized;
      lastResult = previous.lastResult;
    }

    function rollbackAppearance(player, previousItem, previous, hadChanged) {
      restoreTracking(previous);
      try {
        if (previousItem && previousItem.assetName && isOwnedAssetName(previousItem.assetName) &&
            safeAssetGet(GROUP, previousItem.assetName)) {
          writeItem(player, previousItem.assetName, previousItem);
        } else if (hadChanged) {
          const raw = player ? readPCItem(player) : null;
          const name = raw ? assetName(raw.Asset) : null;
          if (name && isOwnedAssetName(name)) removePCItem(player);
        }
        if (player && typeof ROOT.CharacterRefresh === "function") quietRefresh(player);
      } catch (rollbackError) {
        try {
          if (player) {
            const raw = readPCItem(player);
            const name = raw ? assetName(raw.Asset) : null;
            let target = nativeBaseRatio(player);
            if (name) {
              const cm = SHARED.adjustmentForHeightAsset(name);
              const entry = cm === null ? null : SHARED.heightAssetForAdjustment(cm);
              if (entry && Number.isFinite(entry.deltaRatio)) {
                target = clamp(target + entry.deltaRatio, MIN_RATIO, MAX_RATIO);
              }
            }
            player.HeightRatio = round6(target);
          }
        } catch (ratioError) { /* best effort */ }
      }
      bestEffortSync(player);
    }

    function applyInternal(state) {
      if (destroyed) return makeResult();
      const desired = SHARED.sanitise(state);
      const previous = snapshotTracking();
      const capability = ensureAssets(modApi(), { installHook: false });
      if (!capability.available) {
        throw new Error(ASSETS_UNAVAILABLE_MESSAGE + " (" +
          (capability.reason || REASON_NOT_READY) + ")");
      }
      const player = playerCharacter();
      if (!runtimeSupported(player)) throw new Error(UNAVAILABLE_MESSAGE);
      if (!ensureRenderHook()) throw new Error(UNAVAILABLE_MESSAGE);

      const currentRaw = readPCItem(player);
      const currentName = currentRaw ? assetName(currentRaw.Asset) : null;
      if (currentName && !isOwnedAssetName(currentName)) throw new Error(CONFLICT_MESSAGE);

      const entry = SHARED.heightAssetForAdjustment(desired.adjustmentCm);
      if (!entry || typeof entry.assetName !== "string") {
        throw new Error("Puppet Size settings are invalid.");
      }
      const wantedName = entry.assetName;
      const asset = liveAsset(GROUP, wantedName);
      if (!asset) {
        throw new Error(ASSETS_UNAVAILABLE_MESSAGE + " (" + (assetsReason || REASON_NOT_READY) + ")");
      }

      observationInitialized = true;
      // Matching worn asset: adopt/toggle lock without any write, refresh or
      // network update (selection and lock are independent).
      if (currentName === wantedName) {
        currentState = desired;
        ownedItemName = wantedName;
        localApplied = true;
        lastSyncOk = true;
        lastObservedName = wantedName;
        let refreshed = false;
        const base = nativeBaseRatio(player);
        const expected = round6(clamp(base + entry.deltaRatio, MIN_RATIO, MAX_RATIO));
        const observedRatio = finiteNumber(player.HeightRatio, null);
        if (observedRatio === null || Math.abs(observedRatio - expected) > 0.000001) {
          try { refreshed = quietRefresh(player); } catch (error) { /* snapshot reports observed */ }
        }
        lastResult = makeResult({ applied: true, synchronised: true, refreshed, restored: false });
        return lastResult;
      }

      const previousItem = captureRecognizedItem(currentRaw);
      try {
        writeItem(player, wantedName, null);
        currentState = desired;
        ownedItemName = wantedName;
        localApplied = true;
        lastSyncOk = false;
        lastObservedName = wantedName;
        refreshAndSync(player, true);
        lastSyncOk = true;
        lastResult = makeResult({ applied: true, synchronised: true, refreshed: true, restored: false });
        return lastResult;
      } catch (error) {
        rollbackAppearance(player, previousItem, previous, currentName !== wantedName);
        throw new Error(APPEARANCE_ERROR_MESSAGE);
      }
    }

    function apply(state) {
      if (destroyed) return makeResult();
      return applyInternal(state);
    }

    function clear() {
      if (destroyed) return lastResult;
      const previous = snapshotTracking();
      const previousState = currentState;
      currentState = SHARED.defaults();
      let removed = false;
      let refreshed = false;
      let synchronised = false;
      let previousItem = null;
      try {
        const player = playerCharacter();
        if (!player) {
          resetTracking();
          lastObservedName = null;
          observationInitialized = true;
          lastResult = makeResult({ applied: false, synchronised: false, refreshed: false, restored: false });
          return lastResult;
        }
        const observed = readObserved(player);
        previousItem = captureRecognizedItem(observed.raw);
        if (observed.unknown) {
          // Leave unrecognized items untouched; Reset still clears PC state.
          lastObservedName = null;
          setResetTracking();
          lastResult = makeResult({ applied: false, synchronised: false, refreshed: false, restored: false });
          return lastResult;
        }
        if (!observed.owned) {
          lastObservedName = null;
          observationInitialized = true;
          setResetTracking();
          lastResult = makeResult({ applied: false, synchronised: false, refreshed: false, restored: false });
          return lastResult;
        }
        if (!hasAppearanceRemoveApis()) {
          lastObservedName = null;
          setResetTracking();
          lastResult = makeResult({ applied: false, synchronised: false, refreshed: false, restored: false });
          return lastResult;
        }
        removePCItem(player);
        removed = true;
        lastObservedName = null;
        observationInitialized = true;
        setResetTracking();
        refreshed = quietRefresh(player);
        let accountSynced = false;
        let roomSynced = false;
        if (typeof ROOT.ServerPlayerAppearanceSync === "function") {
          try { ROOT.ServerPlayerAppearanceSync(); accountSynced = true; } catch (error) { /* best effort */ }
        }
        if (typeof ROOT.ChatRoomCharacterItemUpdate === "function") {
          try { ROOT.ChatRoomCharacterItemUpdate(player, GROUP); roomSynced = true; } catch (error) { /* best effort */ }
        }
        synchronised = accountSynced && roomSynced;
        lastResult = makeResult({
          applied: false,
          synchronised,
          refreshed,
          restored: removed
        });
        return lastResult;
      } catch (error) {
        restoreTracking(previous);
        currentState = previousState;
        try {
          const rollbackPlayer = playerCharacter();
          if (rollbackPlayer && previousItem && previousItem.assetName &&
              isOwnedAssetName(previousItem.assetName)) {
            writeItem(rollbackPlayer, previousItem.assetName, previousItem);
            quietRefresh(rollbackPlayer);
          }
        } catch (rollbackError) { /* best effort restore */ }
        throw new Error(APPEARANCE_ERROR_MESSAGE);
      }

      function setResetTracking() {
        ownedItemName = null;
        localApplied = false;
        lastSyncOk = false;
      }
    }

    // Lifecycle cleanup removes hooks/listeners only. Appearance belongs to the
    // account and must survive transient logout/runtime teardown; explicit
    // Reset/clear and Puppet-Core role-swap cleanup remove the item.
    function destroy() {
      if (destroyed) return;
      destroyed = true;
      removeRenderHook();
      removeRefreshHook();
      resetTracking();
      lastObservedName = null;
    }

    function snapshot() {
      const capability = ensureAssets(modApi(), { installHook: false });
      const hookActive = ensureRenderHook();
      initObservation();
      let player = null;
      try { player = playerCharacter(); }
      catch (error) { player = null; }
      const supported = capability.available === true && hookActive && runtimeSupported(player);
      const forceFullHeight = (() => {
        try { return forceFullHeightFor(player); }
        catch (error) { return false; }
      })();
      const native = (() => {
        try { return readNative(player); }
        catch (error) { return { available: false, assetName: null, ratio: 1 }; }
      })();
      const nativeRatio = round6(native.ratio);
      const baseRatio = round6(forceFullHeight ? 1 : nativeRatio);
      const entry = SHARED.heightAssetForAdjustment(currentState.adjustmentCm);
      const selectedName = entry && typeof entry.assetName === "string" ? entry.assetName : null;
      const observed = (() => {
        try { return readObserved(player); }
        catch (error) { return { raw: null, rawName: null, owned: false, name: null, adjustmentCm: null, unknown: false }; }
      })();
      const wornName = observed.owned ? observed.name : null;
      const applied = !!(capability.available && hookActive && selectedName && wornName === selectedName);
      const synchronised = !!(applied && lastSyncOk);

      let appliedRatio = baseRatio;
      let appliedAdjustmentCm = 0;
      if (applied && entry && Number.isFinite(entry.deltaRatio)) {
        const expected = round6(clamp(baseRatio + entry.deltaRatio, MIN_RATIO, MAX_RATIO));
        const observedRatio = finiteNumber(player && player.HeightRatio, null);
        const actual = observedRatio === null ? expected : round6(clamp(observedRatio, 0, 2));
        appliedRatio = actual;
        appliedAdjustmentCm = normaliseZero(Math.round((actual - baseRatio) / RATIO_PER_CM));
      }

      return {
        nativeHeightAsset: native.assetName,
        nativeHeightRatio: nativeRatio,
        forceFullHeight,
        baseRatio,
        hookActive,
        supported,
        assetsAvailable: capability.available === true,
        assetsReason: capability.available ? null : (capability.reason || REASON_NOT_READY),
        assetsMode: capability.available ? (capability.mode || REGISTRATION_MODE) : null,
        applied,
        synchronised,
        appliedRatio,
        appliedAdjustmentCm,
        lockEnabled: currentState.lockEnabled === true,
        assetName: selectedName,
        localItem: ownedItemName || wornName || null,
        wornAssetName: wornName,
        wornAdjustmentCm: observed.owned ? observed.adjustmentCm : null
      };
    }

    try {
      ensureAssets(modApi(), { installHook: true });
      // Passive receivers need the render hook even before Player exists; it
      // depends only on Mod SDK and BC's height function.
      ensureRenderHook();
      initObservation();
    } catch (error) {
      // Controller creation must not break Puppet Client startup.
    }
    lastResult = makeResult();

    return Object.freeze({
      apply,
      clear,
      snapshot,
      destroy
    });
  }

  // Module-load registration must happen before login appearance validation.
  try { ensureAssets(sdkModApi(), { installHook: true }); }
  catch (error) { /* fail closed below */ }

  ROOT.PuppetClientPuppetSizeBC = Object.freeze({ create });
  console.info("[Puppet Client Puppet Size] BC custom-asset appearance adapter ready.");
})();
