/* Puppet Client Puppet Size — Bondage Club custom height asset adapter.
 *
 * Puppet Size owns a dedicated hidden appearance group ("PuppetClient_Height")
 * with 24 Puppet Client height assets (-150..+80 cm in 10 cm steps, including
 * zero). The group and asset names are unique to Puppet Client and never touch
 * Echo's "额外身高_Luzi" group, inventory entries or registrations.
 *
 * Verified against current Bondage Club R135:
 * - AssetGroupAdd(Family, GroupDef) creates a group and AssetAdd(Group,
 *   AssetDef, ExtendedConfig, GroupDef) requires the fourth GroupDef argument
 *   for custom groups. AssetAdd clamps AssetDef.Zoom to 0.90..1.00, so the
 *   hidden definitions omit Zoom and carry no native height side effects.
 * - CharacterGetHeight still reads only the native Height group. Puppet Client
 *   applies its own authoritative delta ratio in one Mod SDK hook on
 *   CharacterAppearanceSetHeightModifiers (priority 1000), after BC/other hooks.
 *   The hook runs only for characters wearing a recognized PC height asset,
 *   reads their native baseline, adds the table delta after next(), clamps to
 *   the visual safety range and never writes appearance or sends messages.
 * - Bondage Club sends custom items as normal appearance bundles. Clients with
 *   Puppet Client recognize and render them; clients without it safely drop the
 *   unknown group item without corrupting other appearance entries.
 * - Asset registration happens once at module load (before login appearance
 *   validation). If BC assets are not ready yet, one temporary AssetLoadAll
 *   hook registers the group right after BC finishes loading, then removes
 *   itself. Registration is idempotent and fails closed.
 *
 * Applying a locked selection wears exactly one PC height asset (including the
 * zero asset for locked 0 cm) and sends one CharacterRefresh, one
 * ServerPlayerAppearanceSync and one ChatRoomCharacterItemUpdate. Unlocking or
 * resetting removes only Puppet Client's own group item. Repeated identical
 * state performs no writes, refreshes, syncs or hook installs.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const SHARED = ROOT.PuppetClientPuppetSizeShared || null;
  if (!SHARED ||
      typeof SHARED.defaults !== "function" ||
      typeof SHARED.sanitise !== "function" ||
      typeof SHARED.heightAssetForAdjustment !== "function" ||
      typeof SHARED.adjustmentForHeightAsset !== "function" ||
      typeof SHARED.isOwnedHeightAsset !== "function" ||
      typeof SHARED.createAssetDefinitions !== "function" ||
      typeof SHARED.createGroupDefinition !== "function" ||
      typeof SHARED.ASSET_FAMILY !== "string" ||
      typeof SHARED.ASSET_GROUP !== "string" ||
      !Array.isArray(SHARED.HEIGHT_ASSETS) ||
      !Array.isArray(SHARED.ASSET_NAMES) ||
      SHARED.HEIGHT_ASSETS.length !== 24 ||
      SHARED.ASSET_NAMES.length !== 24 ||
      !Number.isFinite(SHARED.RATIO_PER_CM) ||
      !Number.isFinite(SHARED.MIN_VISUAL_RATIO) ||
      !Number.isFinite(SHARED.MAX_VISUAL_RATIO)) {
    console.error("[Puppet Client Puppet Size] Shared model is unavailable or incompatible.");
    return;
  }

  const FAMILY = SHARED.ASSET_FAMILY;
  const GROUP = SHARED.ASSET_GROUP;
  const ASSET_NAMES = Object.freeze(SHARED.ASSET_NAMES.slice());
  const RATIO_PER_CM = SHARED.RATIO_PER_CM;
  const MIN_RATIO = SHARED.MIN_VISUAL_RATIO;
  const MAX_RATIO = SHARED.MAX_VISUAL_RATIO;
  const HOOK_NAME = "CharacterAppearanceSetHeightModifiers";
  const HOOK_PRIORITY = 1000;
  const ASSET_LOAD_HOOK_NAME = "AssetLoadAll";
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

  // AssetLoadAll resets BC's live AssetGroup/Asset arrays but does not clear
  // AssetGroupMap/AssetMap. Validate against the live arrays when present so a
  // stale map entry can never be mistaken for a registered group or asset.
  function liveGroup(groupName) {
    const group = safeGroupGet(groupName);
    if (!group) return null;
    if (Array.isArray(ROOT.AssetGroup) && !ROOT.AssetGroup.includes(group)) return null;
    return group;
  }

  // AssetLoadAll replaces the live group object, so checking the live group's
  // own Asset array is both O(24) and rejects stale AssetMap entries whose
  // Group still points at the old group object.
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

  function removeAssetLoadHook() {
    const remover = assetLoadHookRemover;
    assetLoadHookRemover = null;
    if (typeof remover !== "function") return;
    try { remover(); }
    catch (error) { /* best effort */ }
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
          catch (error) { /* ensureAssets never throws for registration */ }
          removeAssetLoadHook();
        }
        return result;
      });
      if (typeof remover === "function") {
        assetLoadHookRemover = remover;
        return true;
      }
    } catch (error) {
      return false;
    }
    return false;
  }

  // Register once, idempotently, after BC's built-in catalog exists. Never
  // throws: capability failures are reported through assetsAvailable/reason.
  function ensureAssets(modApi, options) {
    const settings = options && typeof options === "object" ? options : {};
    const installHook = settings.installHook !== false;
    const api = modApi && typeof modApi.hookFunction === "function" ? modApi : sdkModApi();

    if (typeof ROOT.AssetGet !== "function") {
      assetsAvailable = false;
      assetsReason = REASON_API_UNAVAILABLE;
      assetsMode = null;
      return currentCapability();
    }

    if (assetsAvailable) {
      // Validate all 24 live assets, not just the first one: a partial live
      // catalog must fail closed instead of reporting supported while other
      // selections cannot be written or rendered.
      if (allAssetsPresent()) return currentCapability();
      assetsAvailable = false;
      assetsMode = null;
    }

    if (!baseAssetsReady()) {
      assetsAvailable = false;
      assetsReason = REASON_NOT_READY;
      assetsMode = null;
      if (installHook) installAssetLoadHook(api);
      return currentCapability();
    }

    if (allAssetsPresent()) {
      assetsAvailable = true;
      assetsReason = null;
      assetsMode = REGISTRATION_MODE;
      removeAssetLoadHook();
      return currentCapability();
    }

    if (typeof ROOT.AssetGroupAdd !== "function" || typeof ROOT.AssetAdd !== "function") {
      assetsAvailable = false;
      assetsReason = REASON_REGISTRATION_API;
      assetsMode = null;
      removeAssetLoadHook();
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
          removeAssetLoadHook();
          return currentCapability();
        }
      } else {
        if (anyOwnedPresent) {
          assetsAvailable = false;
          assetsReason = REASON_INCOMPLETE;
          assetsMode = null;
          removeAssetLoadHook();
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
      removeAssetLoadHook();
    } catch (error) {
      assetsAvailable = false;
      assetsReason = REASON_REGISTRATION_FAILED;
      assetsMode = null;
      removeAssetLoadHook();
    }

    return currentCapability();
  }

  function create(options) {
    const settings = options && typeof options === "object" ? options : {};
    const injectedApi = settings.modApi && typeof settings.modApi.hookFunction === "function"
      ? settings.modApi : null;

    let destroyed = false;
    let renderHookRemover = null;
    let ownedItemName = null;
    let localApplied = false;
    let lastSyncOk = false;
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
      if (currentName !== name && assetName(written && written.Asset) !== name) {
        throw new Error(APPEARANCE_ERROR_MESSAGE);
      }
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

    function refreshAndSync(character, sync) {
      if (typeof ROOT.CharacterRefresh !== "function") throw new Error(UNAVAILABLE_MESSAGE);
      ROOT.CharacterRefresh(character, false, false);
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
        const item = readPCItem(character);
        if (!item) return result;
        const name = assetName(item.Asset);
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

    function removeRenderHook() {
      const remover = renderHookRemover;
      renderHookRemover = null;
      if (typeof remover !== "function") return;
      try { remover(); }
      catch (error) {
        console.warn("[Puppet Client Puppet Size] Height hook cleanup failed.", error);
      }
    }

    function ensureRenderHook() {
      if (typeof renderHookRemover === "function") return true;
      const api = modApi();
      if (!api || !hasHeightFunction()) return false;
      try {
        const remover = api.hookFunction(HOOK_NAME, HOOK_PRIORITY, sizeHook);
        if (typeof remover === "function") {
          renderHookRemover = remover;
          return true;
        }
      } catch (error) {
        return false;
      }
      return false;
    }

    function restoreTracking(previous) {
      currentState = previous.state;
      ownedItemName = previous.ownedItemName;
      localApplied = previous.localApplied;
      lastSyncOk = previous.lastSyncOk;
    }

    function snapshotTracking() {
      return {
        state: currentState,
        ownedItemName,
        localApplied,
        lastSyncOk
      };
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
        if (player && typeof ROOT.CharacterRefresh === "function") {
          ROOT.CharacterRefresh(player, false, false);
        }
      } catch (rollbackError) {
        // If BC's refresh or write is the failing API, restore the ratio that
        // matches the previous recognized appearance item (never native when
        // a previous Puppet Size item was restored).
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

    function cleanupWithoutAssets(desired) {
      removeRenderHook();
      let removed = false;
      let refreshed = false;
      try {
        const player = playerCharacter();
        const raw = player ? readPCItem(player) : null;
        const name = raw ? assetName(raw.Asset) : null;
        if (player && name && isOwnedAssetName(name)) {
          removePCItem(player);
          removed = true;
          if (typeof ROOT.CharacterRefresh === "function") {
            ROOT.CharacterRefresh(player, false, false);
            refreshed = true;
          }
          bestEffortSync(player);
        }
      } catch (error) {
        // Best-effort cleanup only; never disturb an unknown item.
      }
      currentState = desired;
      resetTracking();
      lastResult = makeResult({
        applied: false,
        synchronised: false,
        refreshed,
        restored: removed,
        assetsAvailable: false,
        assetsReason: assetsReason || REASON_NOT_READY,
        assetsMode: null
      });
      return lastResult;
    }

    function cleanupWithoutRuntime(desired) {
      removeRenderHook();
      let removed = false;
      let refreshed = false;
      try {
        const player = playerCharacter();
        const raw = player ? readPCItem(player) : null;
        const name = raw ? assetName(raw.Asset) : null;
        if (player && name && isOwnedAssetName(name) &&
            (typeof ROOT.InventoryRemove === "function" ||
              typeof ROOT.CharacterAppearanceSetItem === "function")) {
          removePCItem(player);
          removed = true;
          if (typeof ROOT.CharacterRefresh === "function") {
            try { ROOT.CharacterRefresh(player, false, false); refreshed = true; }
            catch (error) { /* best effort */ }
          }
          bestEffortSync(player);
        }
      } catch (error) { /* best effort */ }
      currentState = desired;
      resetTracking();
      lastResult = makeResult({
        applied: false,
        synchronised: false,
        refreshed,
        restored: removed
      });
      return lastResult;
    }

    function applyInternal(state) {
      if (destroyed) return makeResult();
      const desired = SHARED.sanitise(state);
      const wantLocked = desired.lockEnabled === true;
      const previous = snapshotTracking();
      const capability = ensureAssets(modApi(), { installHook: false });

      if (!capability.available) {
        if (wantLocked) {
          throw new Error(ASSETS_UNAVAILABLE_MESSAGE + " (" +
            (capability.reason || REASON_NOT_READY) + ")");
        }
        return cleanupWithoutAssets(desired);
      }

      const api = modApi();
      const player = playerCharacter();
      const runtimeOk = !!(api && hasHeightFunction() && hasSyncFunctions() &&
        hasAppearanceWriteApis() && hasAppearanceRemoveApis() && player);
      if (!runtimeOk) {
        if (wantLocked) throw new Error(UNAVAILABLE_MESSAGE);
        return cleanupWithoutRuntime(desired);
      }

      const currentRaw = readPCItem(player);
      const currentName = currentRaw ? assetName(currentRaw.Asset) : null;

      // Unknown items in our namespaced group are never overwritten or removed.
      if (currentName && !isOwnedAssetName(currentName)) {
        if (wantLocked) throw new Error(CONFLICT_MESSAGE);
        currentState = desired;
        resetTracking();
        lastResult = makeResult({ applied: false, synchronised: false, refreshed: false, restored: false });
        return lastResult;
      }

      if (!ensureRenderHook()) {
        if (wantLocked) throw new Error(UNAVAILABLE_MESSAGE);
        // Unlocked cleanup can still proceed without a render hook; snapshot
        // reports supported:false while hookActive is false.
      }

      if (!wantLocked) {
        if (!currentName) {
          currentState = desired;
          resetTracking();
          lastResult = makeResult({ applied: false, synchronised: false, refreshed: false, restored: false });
          return lastResult;
        }

        const previousItem = captureRecognizedItem(currentRaw);
        try {
          removePCItem(player);
          currentState = desired;
          resetTracking();
          refreshAndSync(player, true);
          lastResult = makeResult({ applied: false, synchronised: true, refreshed: true, restored: true });
          return lastResult;
        } catch (error) {
          rollbackAppearance(player, previousItem, previous, true);
          throw new Error(APPEARANCE_ERROR_MESSAGE);
        }
      }

      const entry = SHARED.heightAssetForAdjustment(desired.adjustmentCm);
      if (!entry || typeof entry.assetName !== "string") {
        throw new Error("Puppet Size settings are invalid.");
      }
      const wantedName = entry.assetName;
      const asset = liveAsset(GROUP, wantedName);
      if (!asset) {
        throw new Error(ASSETS_UNAVAILABLE_MESSAGE + " (" + (assetsReason || REASON_NOT_READY) + ")");
      }

      // Identical locked state: no write, refresh, sync or hook churn.
      if (localApplied && ownedItemName === wantedName && currentName === wantedName) {
        currentState = desired;
        lastSyncOk = true;
        lastResult = makeResult({ applied: true, synchronised: true, refreshed: false, restored: false });
        return lastResult;
      }

      // A matching recognized item already on the Player (not written by this
      // controller instance): adopt it, refresh locally, no network sync needed
      // because the appearance already matches what the server has.
      if (!localApplied && currentName === wantedName) {
        try {
          currentState = desired;
          ownedItemName = wantedName;
          localApplied = true;
          lastSyncOk = true;
          ROOT.CharacterRefresh(player, false, false);
          lastResult = makeResult({ applied: true, synchronised: true, refreshed: true, restored: false });
          return lastResult;
        } catch (error) {
          restoreTracking(previous);
          try {
            if (typeof ROOT.CharacterRefresh === "function") ROOT.CharacterRefresh(player, false, false);
          } catch (refreshError) {
            try { player.HeightRatio = round6(nativeBaseRatio(player)); } catch (ratioError) { /* best effort */ }
          }
          bestEffortSync(player);
          throw new Error(APPEARANCE_ERROR_MESSAGE);
        }
      }

      const previousItem = captureRecognizedItem(currentRaw);
      try {
        if (currentName !== wantedName) writeItem(player, wantedName, null);
        // Ownership/state must be live before CharacterRefresh runs so the
        // render hook and snapshot observe the intended locked selection.
        currentState = desired;
        ownedItemName = wantedName;
        localApplied = true;
        lastSyncOk = false;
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
      // applyInternal rolls back appearance and tracking before throwing, so
      // let failures propagate instead of misreporting an applied item as gone.
      return applyInternal(SHARED.defaults());
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      currentState = SHARED.defaults();
      // Remove the owned hook first so the cleanup refresh computes BC's real
      // appearance with no Puppet Size rendering.
      removeRenderHook();
      try {
        const player = playerCharacter();
        const raw = player ? readPCItem(player) : null;
        const name = raw ? assetName(raw.Asset) : null;
        if (player && name && isOwnedAssetName(name)) {
          removePCItem(player);
          if (typeof ROOT.CharacterRefresh === "function") ROOT.CharacterRefresh(player, false, false);
          bestEffortSync(player);
        }
      } catch (error) {
        // Best-effort cleanup; leave unknown items untouched.
      }
      resetTracking();
    }

    function snapshot() {
      const capability = ensureAssets(modApi(), { installHook: false });
      let player = null;
      try { player = playerCharacter(); }
      catch (error) { player = null; }
      const hookActive = typeof renderHookRemover === "function";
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
      const wantLocked = currentState.lockEnabled === true;
      const entry = SHARED.heightAssetForAdjustment(currentState.adjustmentCm);
      const selectedName = entry && typeof entry.assetName === "string" ? entry.assetName : null;
      const wantedName = wantLocked ? selectedName : null;
      let playerItem = null;
      try { playerItem = player ? readPCItem(player) : null; }
      catch (error) { playerItem = null; }
      const wornName = playerItem ? assetName(playerItem.Asset) : null;

      const applied = !!(supported && wantLocked && selectedName &&
        localApplied && ownedItemName === selectedName && wornName === selectedName);
      const synchronised = !!(applied && lastSyncOk);

      let appliedRatio = baseRatio;
      let appliedAdjustmentCm = 0;
      if (applied && entry && Number.isFinite(entry.deltaRatio)) {
        const expected = round6(clamp(baseRatio + entry.deltaRatio, MIN_RATIO, MAX_RATIO));
        const observed = finiteNumber(player && player.HeightRatio, null);
        const actual = observed === null ? expected : round6(clamp(observed, 0, 2));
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
        assetName: selectedName,
        localItem: ownedItemName || null
      };
    }

    try {
      ensureAssets(modApi(), { installHook: true });
      const initialCapability = currentCapability();
      if (initialCapability.available && runtimeSupported()) ensureRenderHook();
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
