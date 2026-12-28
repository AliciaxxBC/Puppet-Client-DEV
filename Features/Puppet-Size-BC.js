/* Puppet Client Puppet Size — Bondage Club / Echo appearance adapter.
 *
 * Verified against Bondage Club master 28690bd9 (2026-12-27, R135) and Echo
 * Clothing Ext main 4087c47 / release 201c3c88:
 * - Only the native Height group affects CharacterGetHeight (asset
 *   ZoomModifier 0.90..1.00). CharacterAppearanceGetCurrentValue is deprecated
 *   and has no callers, so Echo's old height hook does not render.
 * - Echo registers the hidden group "额外身高_Luzi" with step assets
 *   "身高减40cm".."身高减10cm" and "身高加10cm".."身高加40cm". Each 10 cm
 *   is 0.02 ratio (0.002 per cm). Stock Echo items therefore cover only
 *   -40..+40 cm. "缩小地上/缩小浮空" are Echo's separate features and are not
 *   used or changed here.
 * - Echo exposes no public height API. The only stable observation is asset
 *   registration via AssetGet("Female3DCG", "额外身高_Luzi", name).
 *
 * Multiplayer representation:
 * - The sender wears one owned Echo hidden step item (or none for zero).
 * - BC synchronises it as a normal appearance item with
 *   CharacterRefresh(Player, false, false) + ServerPlayerAppearanceSync() +
 *   ChatRoomCharacterItemUpdate(Player, "额外身高_Luzi").
 * - One Mod SDK hook on CharacterAppearanceSetHeightModifiers (priority 1000)
 *   runs after BC/other hooks for any character wearing one of the eight step
 *   items and sets HeightRatio from that character's native baseline + Echo
 *   delta. This lets any Puppet Client + Echo receiver render the adjustment
 *   for Player and for remote characters. Without Puppet Client, current
 *   stock Echo cannot render these items; receivers without Echo drop them.
 * - The hook is installed only while all eight Echo step assets exist and is
 *   removed on destroy. It does no work when no character wears a step item
 *   and never sends updates on the receiving path.
 * - An existing user item in Echo's group is captured before the first write
 *   and restored exactly when unlocking/resetting/destroying. Repeated
 *   identical applies do not touch appearance or send network updates.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const SHARED = ROOT.PuppetClientPuppetSizeShared || null;
  if (!SHARED || typeof SHARED.sanitise !== "function" ||
      typeof SHARED.clampToEchoRange !== "function" ||
      typeof SHARED.echoItemForAdjustment !== "function" ||
      typeof SHARED.adjustmentForEchoItem !== "function" ||
      typeof SHARED.ECHO_GROUP !== "string" ||
      !SHARED.ECHO_ITEMS ||
      !Number.isFinite(SHARED.RATIO_PER_CM) ||
      !Number.isFinite(SHARED.MIN_VISUAL_RATIO) ||
      !Number.isFinite(SHARED.MAX_VISUAL_RATIO)) {
    console.error("[Puppet Client Puppet Size] Shared model is unavailable.");
    return;
  }

  const HOOK_NAME = "CharacterAppearanceSetHeightModifiers";
  const HOOK_PRIORITY = 1000;
  const ECHO_GROUP = SHARED.ECHO_GROUP;
  const ECHO_ITEM_NAMES = Object.freeze(Object.values(SHARED.ECHO_ITEMS));
  const RATIO_PER_CM = SHARED.RATIO_PER_CM;
  const MIN_RATIO = SHARED.MIN_VISUAL_RATIO;
  const MAX_RATIO = SHARED.MAX_VISUAL_RATIO;
  const DEFAULT_REASON = "Echo Clothing Ext height items were not found.";
  const ECHO_UNAVAILABLE_MESSAGE = "Echo size support is unavailable; Puppet Size was not applied.";
  const UNAVAILABLE_MESSAGE = "Bondage Club height controls are unavailable; Puppet Size was not applied.";
  const APPEARANCE_ERROR_MESSAGE = "Echo height appearance could not be updated; the previous appearance was restored.";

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

  function cloneValue(value) {
    if (value === undefined || value === null) return value;
    try { return JSON.parse(JSON.stringify(value)); }
    catch (error) { return null; }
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

  function create(options) {
    const settings = options && typeof options === "object" ? options : {};
    const injectedApi = settings.modApi || null;

    let destroyed = false;
    let renderHookRemover = null;
    let ownedItemName = null;
    let priorCaptured = false;
    let priorItem = null;
    let localApplied = false;
    let localAdjustmentCm = 0;
    let lastSyncOk = false;
    let observedBaseRatio = null;
    let currentState = SHARED.defaults();
    let lastResult = {
      applied: false,
      synchronised: false,
      refreshed: false,
      restored: false,
      echoAvailable: false
    };

    function playerCharacter() {
      const player = ROOT.Player;
      return player && typeof player === "object" ? player : null;
    }

    function modApi() {
      if (injectedApi && typeof injectedApi.hookFunction === "function") return injectedApi;
      const sdk = ROOT.PuppetClientModSDK;
      const api = sdk && typeof sdk === "object" ? sdk.api : null;
      return api && typeof api.hookFunction === "function" ? api : null;
    }

    function hasHeightFunction() {
      return typeof ROOT[HOOK_NAME] === "function";
    }

    function hasRefreshFunction() {
      return typeof ROOT.CharacterRefresh === "function";
    }

    function normaliseCapability(value) {
      if (value === true) {
        return { available: true, reason: null, mode: "echo-items" };
      }
      if (value === false || value == null) {
        return { available: false, reason: DEFAULT_REASON, mode: null };
      }
      if (typeof value !== "object") {
        return { available: false, reason: "Echo capability probe returned an invalid result.", mode: null };
      }
      const available = value.available === true;
      const reason = typeof value.reason === "string" && value.reason.trim()
        ? value.reason.trim().slice(0, 240)
        : (available ? null : DEFAULT_REASON);
      const mode = typeof value.mode === "string" && value.mode.trim()
        ? value.mode.trim().slice(0, 64) : (available ? "echo-items" : null);
      return { available, reason, mode };
    }

    function defaultCapability() {
      if (typeof ROOT.AssetGet !== "function") {
        return { available: false, reason: DEFAULT_REASON, mode: null };
      }
      if (typeof ROOT.AssetGroupGet === "function") {
        try {
          if (!ROOT.AssetGroupGet("Female3DCG", ECHO_GROUP)) {
            return { available: false, reason: "Echo height group was not found.", mode: null };
          }
        } catch (error) {
          return { available: false, reason: "Echo height group could not be checked.", mode: null };
        }
      }
      for (const name of ECHO_ITEM_NAMES) {
        let asset = null;
        try { asset = ROOT.AssetGet("Female3DCG", ECHO_GROUP, name); }
        catch (error) { asset = null; }
        if (!asset) {
          return {
            available: false,
            reason: "Echo height items were not found or are incompatible.",
            mode: null
          };
        }
      }
      return { available: true, reason: null, mode: "echo-items" };
    }

    function probeEcho() {
      try {
        const configured = settings.echoCapability !== undefined
          ? settings.echoCapability : settings.echoProbe;
        if (configured !== undefined && configured !== null) {
          if (typeof configured === "function") return normaliseCapability(configured());
          if (typeof configured === "object" && typeof configured.capability === "function") {
            return normaliseCapability(configured.capability());
          }
          if (typeof configured === "object" && typeof configured.isAvailable === "function") {
            const available = configured.isAvailable() === true;
            return normaliseCapability({
              available,
              reason: typeof configured.reason === "string" ? configured.reason : null,
              mode: typeof configured.mode === "string" ? configured.mode : null
            });
          }
          return normaliseCapability(configured);
        }
        const adapter = ROOT.PuppetClientPuppetSizeEcho;
        if (adapter && typeof adapter === "object") {
          if (typeof adapter.capability === "function") return normaliseCapability(adapter.capability());
          if (typeof adapter.getCapability === "function") return normaliseCapability(adapter.getCapability());
          if (typeof adapter.isAvailable === "function") {
            return normaliseCapability({ available: adapter.isAvailable() === true, reason: adapter.reason, mode: adapter.mode });
          }
          if (typeof adapter.available === "boolean") {
            return normaliseCapability({ available: adapter.available, reason: adapter.reason, mode: adapter.mode });
          }
        }
        return normaliseCapability(defaultCapability());
      } catch (error) {
        return { available: false, reason: "Echo capability check failed.", mode: null };
      }
    }

    function runtimeSupported(player, api) {
      try {
        const target = player === undefined ? playerCharacter() : player;
        const sdk = api === undefined ? modApi() : api;
        return !!(sdk && hasHeightFunction() && hasRefreshFunction() && target);
      } catch (error) {
        return false;
      }
    }

    function forceFullHeightFor(character) {
      const own = character && typeof character === "object" ? character.VisualSettings : null;
      if (own && typeof own === "object" && own.ForceFullHeight === true) return true;
      const viewer = ROOT.Player && typeof ROOT.Player === "object" ? ROOT.Player.VisualSettings : null;
      return !!(viewer && typeof viewer === "object" && viewer.ForceFullHeight === true);
    }

    function readHeightRaw(character) {
      if (!character || typeof character !== "object") return null;
      if (character === ROOT.Player && Array.isArray(character.Appearance)) {
        for (const candidate of character.Appearance) {
          if (!candidate || typeof candidate !== "object") continue;
          if (assetGroupName(candidate.Asset) === "Height") return candidate;
        }
      }
      if (typeof ROOT.InventoryGet === "function") {
        try {
          const item = ROOT.InventoryGet(character, "Height");
          if (item) return item;
        } catch (error) { /* fall through to the appearance scan */ }
      }
      if (Array.isArray(character.Appearance)) {
        for (const candidate of character.Appearance) {
          if (!candidate || typeof candidate !== "object") continue;
          if (assetGroupName(candidate.Asset) === "Height") return candidate;
        }
      }
      return null;
    }

    function readNative(character) {
      const target = character === undefined ? playerCharacter() : character;
      const item = readHeightRaw(target);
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

    // Scan Appearance first: BC always keeps it on a Character and it avoids a
    // second scan in the hot draw path. Fall back to InventoryGet for mocks.
    function readEchoGroupItem(character) {
      if (!character || typeof character !== "object") return null;
      if (Array.isArray(character.Appearance)) {
        for (const candidate of character.Appearance) {
          if (!candidate || typeof candidate !== "object") continue;
          if (assetGroupName(candidate.Asset) === ECHO_GROUP) return candidate;
        }
        return null;
      }
      if (typeof ROOT.InventoryGet === "function") {
        try {
          const item = ROOT.InventoryGet(character, ECHO_GROUP);
          if (item && assetGroupName(item.Asset) === ECHO_GROUP) return item;
        } catch (error) { /* no item */ }
      }
      return null;
    }

    function readEchoStep(character) {
      const item = readEchoGroupItem(character);
      const name = item ? assetName(item.Asset) : null;
      if (!name) return null;
      const adjustmentCm = SHARED.adjustmentForEchoItem(name);
      if (adjustmentCm === null) return null;
      return {
        name,
        adjustmentCm,
        delta: round6(adjustmentCm * RATIO_PER_CM),
        item
      };
    }

    function echoAsset(name) {
      if (!name || typeof ROOT.AssetGet !== "function") return null;
      try { return ROOT.AssetGet("Female3DCG", ECHO_GROUP, name) || null; }
      catch (error) { return null; }
    }

    function captureItem(item) {
      if (!item || typeof item !== "object" || !item.Asset) return null;
      const name = assetName(item.Asset);
      if (!name) return null;
      const assetDifficulty = finiteNumber(item.Asset.Difficulty, 0);
      const difficulty = finiteNumber(item.Difficulty, assetDifficulty);
      return {
        assetName: name,
        color: Array.isArray(item.Color) ? item.Color.slice() : (item.Color ?? null),
        difficulty: round6(difficulty - assetDifficulty),
        property: item.Property === undefined ? undefined : cloneValue(item.Property)
      };
    }

    function writeEchoGroupItem(character, name, capture) {
      if (!character) throw new Error(UNAVAILABLE_MESSAGE);
      if (!name) {
        if (typeof ROOT.InventoryRemove === "function") {
          ROOT.InventoryRemove(character, ECHO_GROUP, false);
          return null;
        }
        if (typeof ROOT.CharacterAppearanceSetItem === "function") {
          ROOT.CharacterAppearanceSetItem(character, ECHO_GROUP, null);
          return null;
        }
        throw new Error(UNAVAILABLE_MESSAGE);
      }
      const asset = echoAsset(name);
      if (!asset) {
        throw new Error(ECHO_UNAVAILABLE_MESSAGE + " (" + DEFAULT_REASON + ")");
      }
      let written = null;
      const color = capture && Array.isArray(capture.color) ? capture.color.slice() : null;
      const difficulty = capture && Number.isFinite(capture.difficulty) ? capture.difficulty : null;
      if (typeof ROOT.InventoryWear === "function") {
        written = ROOT.InventoryWear(character, name, ECHO_GROUP, color, difficulty, null, null, false);
      } else if (typeof ROOT.CharacterAppearanceSetItem === "function") {
        written = ROOT.CharacterAppearanceSetItem(
          character, ECHO_GROUP, asset,
          { color, difficultyFactor: difficulty, initExtendedItem: false }
        );
      } else {
        throw new Error(UNAVAILABLE_MESSAGE);
      }
      if (!written) throw new Error(APPEARANCE_ERROR_MESSAGE);
      if (capture && capture.property !== undefined) {
        const current = readEchoGroupItem(character) || written;
        const target = current && current.Asset ? current : written;
        try { target.Property = cloneValue(capture.property); } catch (error) { /* best effort */ }
      }
      return written;
    }

    function refreshAndSync(character, sync) {
      if (typeof ROOT.CharacterRefresh === "function") {
        ROOT.CharacterRefresh(character, false, false);
      }
      if (sync === false) return { refreshed: true, synchronised: false };
      if (typeof ROOT.ServerPlayerAppearanceSync === "function") {
        ROOT.ServerPlayerAppearanceSync();
      }
      if (typeof ROOT.ChatRoomCharacterItemUpdate === "function") {
        ROOT.ChatRoomCharacterItemUpdate(character, ECHO_GROUP);
      }
      return { refreshed: true, synchronised: true };
    }

    // Hot render path: one Appearance scan per CharacterAppearanceSetHeightModifiers
    // call, then exit when no Echo step item is worn. Runs after inner hooks so
    // BC has already computed height modifiers and the native HeightRatio.
    function sizeHook(args, next) {
      const result = typeof next === "function" ? next(args) : undefined;
      try {
        const character = args && args[0];
        if (!character || typeof character !== "object") return result;
        const step = readEchoStep(character);
        if (!step) return result;
        // For the local Player while Puppet Size is locked, only our owned
        // appearance item may scale them. A pre-existing Echo item that was
        // restored or that the user still wears must not defeat a locked-zero
        // selection; it becomes visible again on unlock.
        if (character === ROOT.Player && currentState.lockEnabled === true &&
            !(localApplied && ownedItemName === step.name)) {
          return result;
        }
        const nativeBase = nativeBaseRatio(character);
        const current = finiteNumber(character.HeightRatio, null);
        const expectedFromEcho = round6(clamp(nativeBase + step.delta, MIN_RATIO, MAX_RATIO));
        if (current !== null && Math.abs(current - expectedFromEcho) <= 0.0000005) {
          // A future/updated Echo or another mod already applied this exact
          // Echo delta. Do not double-apply it.
          if (character === ROOT.Player) observedBaseRatio = nativeBase;
          return result;
        }
        const currentBase = current === null ? nativeBase : current;
        const target = round6(clamp(currentBase + step.delta, MIN_RATIO, MAX_RATIO));
        character.HeightRatio = target;
        if (character === ROOT.Player) observedBaseRatio = round6(currentBase);
      } catch (error) {
        // Rendering must never break because a size item is malformed.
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

    function resetOwnedTracking() {
      ownedItemName = null;
      priorCaptured = false;
      priorItem = null;
      localApplied = false;
      localAdjustmentCm = 0;
      lastSyncOk = false;
      observedBaseRatio = null;
    }

    function currentOwnedWorn(character) {
      if (!ownedItemName) return false;
      const item = readEchoGroupItem(character);
      return !!item && assetName(item.Asset) === ownedItemName;
    }

    function restoreOwned(character, sync, finalState) {
      const item = readEchoGroupItem(character);
      const name = item ? assetName(item.Asset) : null;
      if (!ownedItemName || name !== ownedItemName) {
        resetOwnedTracking();
        return { changed: false, refreshed: false, synchronised: false };
      }
      const restore = priorCaptured ? priorItem : null;
      if (restore && restore.assetName && echoAsset(restore.assetName)) {
        writeEchoGroupItem(character, restore.assetName, restore);
      } else {
        writeEchoGroupItem(character, null, null);
      }
      // Switch state and ownership to the final condition BEFORE the refresh
      // so the render hook gates on the state that is actually intended:
      // unlocked renders any restored user Echo item; locked-zero suppresses
      // it; clear/destroy behave as unlocked/default. This prevents the
      // previous owned selection from being reapplied during the restore draw.
      if (finalState !== undefined) currentState = SHARED.sanitise(finalState);
      resetOwnedTracking();
      const outcome = refreshAndSync(character, sync);
      return {
        changed: true,
        refreshed: outcome.refreshed === true,
        synchronised: outcome.synchronised === true
      };
    }

    function bestEffortSync(player) {
      // Compensate when an appearance sync succeeded but a later room update
      // failed: try once to bring the server/room back to the restored item.
      try {
        if (typeof ROOT.ServerPlayerAppearanceSync === "function") ROOT.ServerPlayerAppearanceSync();
      } catch (error) { /* best effort */ }
      try {
        if (player && typeof ROOT.ChatRoomCharacterItemUpdate === "function") {
          ROOT.ChatRoomCharacterItemUpdate(player, ECHO_GROUP);
        }
      } catch (error) { /* best effort */ }
    }

    function cleanupOwnedBestEffort(sync) {
      try {
        const player = playerCharacter();
        if (!player) return;
        if (currentOwnedWorn(player)) {
          restoreOwned(player, sync);
        } else {
          resetOwnedTracking();
        }
      } catch (error) {
        resetOwnedTracking();
      }
    }

    function failWithoutEcho(capability) {
      removeRenderHook();
      cleanupOwnedBestEffort(false);
      // If a pre-existing Echo step item was rendered by our hook, removing
      // the hook must not leave its old scaled ratio behind on the Player.
      try {
        const player = playerCharacter();
        if (player && typeof ROOT.CharacterRefresh === "function") {
          const hadStep = !!readEchoStep(player);
          if (hadStep && !currentOwnedWorn(player)) ROOT.CharacterRefresh(player, false, false);
        }
      } catch (error) { /* best effort */ }
      localApplied = false;
      localAdjustmentCm = 0;
      lastSyncOk = false;
      observedBaseRatio = null;
      lastResult = {
        applied: false,
        synchronised: false,
        refreshed: false,
        restored: false,
        echoAvailable: false,
        echoReason: capability && capability.reason ? capability.reason : DEFAULT_REASON,
        echoMode: null
      };
      return lastResult;
    }

    function applyInternal(state) {
      const desired = SHARED.sanitise(state);
      const previousState = currentState;
      currentState = desired;
      const wantLocked = desired.lockEnabled === true;
      const desiredCm = SHARED.clampToEchoRange(desired.adjustmentCm);
      const desiredItem = wantLocked && desiredCm !== 0
        ? SHARED.echoItemForAdjustment(desiredCm) : null;
      const capability = probeEcho();

      if (destroyed) {
        return { applied: false, synchronised: false, refreshed: false, restored: false, echoAvailable: capability.available };
      }

      if (!capability.available) {
        return failWithoutEcho(capability);
      }

      const api = modApi();
      const player = playerCharacter();
      if (!api || !hasHeightFunction() || !hasRefreshFunction() || !player) {
        if (!wantLocked && !desiredItem) {
          // Unlocked idle state does not need BC height APIs. Report the
          // runtime as unsupported without breaking Puppet Client startup.
          localApplied = false;
          localAdjustmentCm = 0;
          lastSyncOk = false;
          observedBaseRatio = null;
          lastResult = {
            applied: false,
            synchronised: false,
            refreshed: false,
            restored: false,
            echoAvailable: true
          };
          return lastResult;
        }
        throw new Error(UNAVAILABLE_MESSAGE);
      }
      const hookWasActive = typeof renderHookRemover === "function";
      if (!ensureRenderHook()) {
        throw new Error(UNAVAILABLE_MESSAGE);
      }
      const hookArmedNow = !hookWasActive && typeof renderHookRemover === "function";

      if (!desiredItem) {
        // Unlocked or locked at zero: no Puppet Size appearance override.
        // Restore any user Echo item captured before our first write.
        const unlockPrevious = {
          ownedItemName,
          priorCaptured,
          priorItem,
          localApplied,
          localAdjustmentCm,
          lastSyncOk
        };
        const currentBeforeRestore = readEchoGroupItem(player);
        const previousAppearance = captureItem(currentBeforeRestore);
        try {
          const restored = restoreOwned(player, true, desired);
          localApplied = false;
          localAdjustmentCm = 0;
          lastSyncOk = false;
          observedBaseRatio = null;
          let refreshed = restored.refreshed === true;
          const lockChanged = previousState.lockEnabled !== wantLocked;
          const stepWorn = !!readEchoStep(player);
          if (!restored.changed && stepWorn && (lockChanged || hookArmedNow) &&
              typeof ROOT.CharacterRefresh === "function") {
            // Toggling the lock or arming the receiver hook can change whether
            // a pre-existing Echo step item is rendered for the local Player
            // (locked-zero suppresses it). Rebuild the canvas locally only;
            // the appearance did not change, so no network sync is sent.
            ROOT.CharacterRefresh(player, false, false);
            refreshed = true;
          }
          lastResult = {
            applied: wantLocked,
            synchronised: restored.synchronised === true,
            refreshed,
            restored: restored.changed === true,
            echoAvailable: true
          };
          return lastResult;
        } catch (error) {
          // Restore state and ownership bookkeeping before refreshing the
          // rollback so the render hook recognises the previous condition.
          currentState = previousState;
          ownedItemName = unlockPrevious.ownedItemName;
          priorCaptured = unlockPrevious.priorCaptured;
          priorItem = unlockPrevious.priorItem;
          localApplied = unlockPrevious.localApplied;
          localAdjustmentCm = unlockPrevious.localAdjustmentCm;
          lastSyncOk = unlockPrevious.lastSyncOk;
          try {
            if (previousAppearance && previousAppearance.assetName && echoAsset(previousAppearance.assetName)) {
              writeEchoGroupItem(player, previousAppearance.assetName, previousAppearance);
            } else {
              writeEchoGroupItem(player, null, null);
            }
            if (typeof ROOT.CharacterRefresh === "function") ROOT.CharacterRefresh(player, false, false);
          } catch (rollbackError) {
            try { player.HeightRatio = round6(nativeBaseRatio(player)); } catch (ratioError) { /* best effort */ }
          }
          bestEffortSync(player);
          throw new Error(APPEARANCE_ERROR_MESSAGE);
        }
      }

      const currentRaw = readEchoGroupItem(player);
      const currentName = currentRaw ? assetName(currentRaw.Asset) : null;
      const alreadyOwned = localApplied && ownedItemName === desiredItem && currentName === desiredItem;
      if (alreadyOwned) {
        localAdjustmentCm = desiredCm;
        lastSyncOk = true;
        lastResult = {
          applied: true,
          synchronised: true,
          refreshed: false,
          restored: false,
          echoAvailable: true
        };
        return lastResult;
      }

      const previous = {
        ownedItemName,
        priorCaptured,
        priorItem,
        localApplied,
        localAdjustmentCm,
        lastSyncOk
      };
      const previousAppearance = captureItem(currentRaw);

      try {
        if (!priorCaptured) {
          priorItem = previousAppearance;
          priorCaptured = true;
        }
        let changed = false;
        if (currentName !== desiredItem) {
          writeEchoGroupItem(player, desiredItem, null);
          changed = true;
        }
        // Ownership must be live before CharacterRefresh runs so the render
        // hook recognises our own item while the Player's lock is enabled.
        ownedItemName = desiredItem;
        localApplied = true;
        localAdjustmentCm = desiredCm;
        observedBaseRatio = null;
        let outcome = { refreshed: false, synchronised: false };
        // A matching pre-existing item may be visually suppressed by a prior
        // locked-zero state even though the appearance item name did not
        // change. Rebuild once if the local ratio is not the expected one.
        const expectedRatio = round6(clamp(
          nativeBaseRatio(player) + desiredCm * RATIO_PER_CM, MIN_RATIO, MAX_RATIO
        ));
        const currentRatio = finiteNumber(player.HeightRatio, null);
        const ratioNeedsRefresh = currentRatio === null ||
          Math.abs(currentRatio - expectedRatio) > 0.0000005;
        if (changed || ratioNeedsRefresh) {
          outcome = refreshAndSync(player, true);
        }
        lastSyncOk = (changed || ratioNeedsRefresh) ? outcome.synchronised === true : true;
        lastResult = {
          applied: true,
          synchronised: lastSyncOk,
          refreshed: outcome.refreshed === true,
          restored: false,
          echoAvailable: true
        };
        return lastResult;
      } catch (error) {
        // Restore state and ownership bookkeeping before refreshing the
        // rollback so the render hook recognises the previous condition.
        currentState = previousState;
        ownedItemName = previous.ownedItemName;
        priorCaptured = previous.priorCaptured;
        priorItem = previous.priorItem;
        localApplied = previous.localApplied;
        localAdjustmentCm = previous.localAdjustmentCm;
        lastSyncOk = previous.lastSyncOk;
        try {
          if (previousAppearance && previousAppearance.assetName && echoAsset(previousAppearance.assetName)) {
            writeEchoGroupItem(player, previousAppearance.assetName, previousAppearance);
          } else {
            writeEchoGroupItem(player, null, null);
          }
          if (typeof ROOT.CharacterRefresh === "function") ROOT.CharacterRefresh(player, false, false);
        } catch (rollbackError) {
          // If BC's refresh is the failing API, still restore a safe ratio.
          try { player.HeightRatio = round6(nativeBaseRatio(player)); } catch (ratioError) { /* best effort */ }
        }
        bestEffortSync(player);
        throw new Error(APPEARANCE_ERROR_MESSAGE);
      }
    }

    function apply(state) {
      if (destroyed) {
        const capability = probeEcho();
        return { applied: false, synchronised: false, refreshed: false, restored: false, echoAvailable: capability.available };
      }
      return applyInternal(state);
    }

    function reconcile(state) {
      return apply(state);
    }

    function clear() {
      if (destroyed) return lastResult;
      const cleared = SHARED.defaults();
      try {
        const capability = probeEcho();
        currentState = cleared;
        if (!capability.available) {
          removeRenderHook();
          cleanupOwnedBestEffort(false);
          lastResult = { applied: false, synchronised: false, refreshed: false, restored: false, echoAvailable: false };
          return lastResult;
        }
        const api = modApi();
        const player = playerCharacter();
        if (api && hasHeightFunction() && player) ensureRenderHook();
        const restored = api && player
          ? restoreOwned(player, true, cleared)
          : { changed: false, refreshed: false, synchronised: false };
        lastResult = {
          applied: false,
          synchronised: restored.synchronised === true,
          refreshed: restored.refreshed === true,
          restored: restored.changed === true,
          echoAvailable: capability.available
        };
        return lastResult;
      } catch (error) {
        currentState = cleared;
        resetOwnedTracking();
        return lastResult;
      }
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      const cleared = SHARED.defaults();
      currentState = cleared;
      // Remove the owned hook first so the restore refresh computes BC's real
      // appearance with no Puppet Size rendering. Then restore the prior
      // Echo item (if any), refresh locally and sync it once.
      removeRenderHook();
      const capability = probeEcho();
      if (capability.available) {
        try {
          const player = playerCharacter();
          if (player && ownedItemName) {
            if (currentOwnedWorn(player)) restoreOwned(player, true, cleared);
            else resetOwnedTracking();
          }
        } catch (error) { /* best effort cleanup */ }
      } else {
        cleanupOwnedBestEffort(false);
      }
      resetOwnedTracking();
    }

    function snapshot() {
      let player = null;
      try { player = playerCharacter(); }
      catch (error) { player = null; }
      const capability = probeEcho();
      const runtimeOk = runtimeSupported(player);
      const supported = capability.available && runtimeOk;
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
      const wantedCm = SHARED.clampToEchoRange(currentState.adjustmentCm);
      const wantedItem = wantLocked && wantedCm !== 0
        ? SHARED.echoItemForAdjustment(wantedCm) : null;
      const item = player ? readEchoGroupItem(player) : null;
      const wornName = item ? assetName(item.Asset) : null;
      const hookActive = typeof renderHookRemover === "function";
      let applied = false;
      if (supported && wantLocked) {
        if (wantedCm === 0) applied = !ownedItemName;
        else applied = !!(localApplied && ownedItemName === wantedItem && wornName === wantedItem);
      }
      const synchronised = !!(applied && (wantedCm === 0 || lastSyncOk));
      let appliedAdjustmentCm = 0;
      let appliedRatio = baseRatio;
      if (applied && wantedCm !== 0) {
        const observed = finiteNumber(observedBaseRatio, baseRatio);
        appliedRatio = round6(clamp(observed + wantedCm * RATIO_PER_CM, MIN_RATIO, MAX_RATIO));
        appliedAdjustmentCm = normaliseAdjustment(Math.round((appliedRatio - baseRatio) / RATIO_PER_CM));
      }
      return {
        nativeHeightAsset: native.assetName,
        nativeHeightRatio: nativeRatio,
        forceFullHeight,
        baseRatio,
        nativeBaseRatio: baseRatio,
        hookActive,
        supported,
        echoAvailable: capability.available === true,
        echoReason: capability.reason || null,
        echoMode: capability.mode || null,
        applied,
        synchronised,
        appliedRatio,
        appliedAdjustmentCm,
        pending: false,
        localItem: ownedItemName,
        echoClamped: wantedCm !== currentState.adjustmentCm
      };
    }

    function normaliseAdjustment(value) {
      const rounded = Math.round(value);
      return rounded === 0 ? 0 : rounded;
    }

    return Object.freeze({
      apply,
      clear,
      reconcile,
      snapshot,
      destroy
    });
  }

  ROOT.PuppetClientPuppetSizeBC = Object.freeze({ create });
  console.info("[Puppet Client Puppet Size] BC/Echo appearance adapter ready.");
})();
