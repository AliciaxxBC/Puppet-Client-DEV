/* Puppet Client Perception restraint audio suppression.
 * Local-only: while Restraint Perception is enabled, mutes restraint-related
 * audio that would reveal remote restraint changes made to the Puppet. It
 * never changes AudioSettings, volume, preferences, game/server state, or
 * what other players hear.
 *
 * Verified Bondage Club pathways (master c2fb4dc7, 2026-12-21):
 * - Scripts/Audio.js: AudioPlaySoundForChatMessage(data, sender, msg, metadata)
 *   -> AudioActions / AudioGetSoundFromChatMessage
 *   -> AudioPlaySoundEffect(soundEffect, volumeModifier) -> AudioPlayInstantSound.
 * - Scripts/Struggle.js: AudioPlaySoundForAsset(character, asset) uses
 *   AudioGetSoundFromAsset -> AudioPlaySoundEffect when a struggle starts.
 * - Scripts/Notification.js, Property.js and other callers use
 *   AudioPlayInstantSound/AudioPlaySoundEffect for notifications, shocks and
 *   other effects; those are not restraint chat/asset sounds and pass through.
 * - BCX v1.1.26 has no audio playback hooks (only settings/UI rules).
 *
 * Hook set (installed only while active, priority 0, removed immediately on
 * disable/destroy; all non-suppressed calls chain to next(args)):
 * - AudioPlaySoundForChatMessage: classifies remote Action messages that
 *   target the local Player. Confirmed restraint actions (BC metadata names a
 *   restraint group/asset, or verified restraint action content) suppress
 *   every sound effect played for that message call. Unknown Action messages
 *   suppress only verified restraint-exclusive sound names. Unrelated Action
 *   types, self-sent actions and actions targeting other characters pass.
 * - AudioPlaySoundEffect: enforces the short chat-audio context above.
 * - AudioPlaySoundForAsset: suppresses only the local Player's restraint
 *   asset sounds (own struggle). Returns true when suppressed so BC's
 *   Struggle fallback does not play another asset's sound instead.
 *
 * Boundary: addons that play audio outside BC's funnels, or that wrap
 * AudioPlaySoundForChatMessage at a higher priority and play restraint audio
 * before/after calling next(), are outside this priority-0 context. The
 * puppet's own sent actions stay audible by design.
 *
 * Deliberately excluded from the unknown-action sound fallback: sounds shared
 * with clothing or other interactions (for example RopeShort is also used by
 * the clothing NecklaceRope, Buckle and LeatherCreak/LeatherStretching1 are
 * used by clothing, SciFiConfigure by futuristic items, vibration/shock cues
 * and beeps are unrelated effects). Those sounds are still suppressed when the
 * message metadata or verified restraint action content confirms restraint.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  if (ROOT.PuppetClientPerceptionAudio) return;

  const SHARED = ROOT.PuppetClientPerceptionShared || null;
  if (!SHARED ||
      typeof SHARED.messageTargetsPlayer !== "function" ||
      typeof SHARED.classifyGroup !== "function" ||
      typeof SHARED.isRestraintItem !== "function") {
    console.error("[Puppet Client Perception] Shared model is unavailable; restraint audio suppression cannot start.");
    return;
  }

  const HOOK_PRIORITY = 0;

  // Exact Action contents from BC Scripts/Audio.js AudioActions restraint
  // entries (lock/unlock/pick/futuristic collar/portal link/kennel) plus
  // restraint-specific extended item actions verified in Assets/.
  const CONFIRMED_ACTIONS = new Set([
    "ActionAddLock",
    "ActionUnlock",
    "ActionPick",
    "ActionUnlockAndRemove",
    "ActionLock",
    "FuturisticCollarTriggerLockdown",
    "FuturisticCollarTriggerUnlock",
    "PortalLinkFunctionLock",
    "PortalLinkFunctionUnlock",
    "ItemDevicesKennelSetd0",
    "ItemDevicesKennelSetd1"
  ]);

  const CONFIRMED_PREFIXES = Object.freeze([
    "TimerRelease"
  ]);

  // Verified restraint action fragments from BC AudioActions and BC extended
  // item chat prefixes. RopeSet is scoped to the four restraint rope prefixes
  // so the clothing NecklaceRope chat (NecklaceNecklaceRopeSet*) is not
  // misclassified; BarrelCorsetSet is scoped to its Item* restraint groups.
  const CONFIRMED_CONTAINS = Object.freeze([
    "ArmsRopeSet",
    "FeetRopeSet",
    "LegRopeSet",
    "PelvisRopeSet",
    "ChainSet",
    "CeilingShacklesSet",
    "ShacklesRestrain",
    "FuturisticCuffsRestrain",
    "FuturisticLegCuffsRestrain",
    "FuturisticAnkleCuffsRestrain",
    "FuturisticArmbinderSet",
    "FuturisticChastityBeltSetClosed",
    "FuturisticChastityBeltSetOpen",
    "FuturisticTrainingBeltSet",
    "FuturisticCrateSet",
    "InteractiveVisorSet",
    "ItemDevicesKennelSet",
    "ItemDevicesExclusiveWaitressSet",
    "ItemHoodHalloIIISet",
    "ItemDevicesLeatherCageSet",
    "ItemDevicesGiantJarSet",
    "SteelBeltSet",
    "MCuffCollarSet",
    "ItemPelvisSciFiPleasurePantiesSet",
    "ItemBreastFuturisticBraSet",
    "FuturisticHeelsSet",
    "ItemMouthFuturisticPanelGagSet",
    "ItemMouthFuturisticHarnessGagSet",
    "ItemMouthFuturisticHarnessBallGagSet",
    "ItemMouthButterflyGagSet",
    "InflatableBodyBagSet",
    "InflatableVibratingPanties",
    "ItemButtInflVibeButtPlug",
    "ItemHoodBalloonSet",
    "ItemTorsoBarrelCorsetSet",
    "ItemTorso2BarrelCorsetSet",
    "ItemLegsBarrelCorsetSet",
    "PersonalCageHeightSet"
  ]);

  // Sounds used only by restraint/item assets or restraint AudioActions in
  // current BC (verified against Assets/Female3DCG.js and Scripts/Audio.js).
  // RopeShort (clothing NecklaceRope), Buckle, LeatherCreak*,
  // LeatherStretching1, SciFiConfigure, vibration/shock cues and beeps are
  // intentionally excluded because they are shared or unrelated.
  const RESTRAINT_SOUND_NAMES = new Set([
    "RopeLong",
    "ChainLong",
    "ChainShort",
    "CuffsMetal",
    "MetalCuffs",
    "ZipTie",
    "WoodenCuffs",
    "LockSmall",
    "LockLarge",
    "Unlock",
    "HydraulicLock",
    "HydraulicUnlock",
    "CageClose",
    "CageOpen",
    "CageEquip",
    "CageStruggle",
    "MetalStraps",
    "MetalClose",
    "DuctTape",
    "DuctTapeRoll",
    "DuctTapeRollShort",
    "FuturisticApply"
  ]);

  function isObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function categoryOf(value) {
    if (!isObject(value)) return null;
    let category = null;
    try {
      category = SHARED.classifyGroup(value);
    } catch (_) {
      return null;
    }
    if (category === "restraint") return "restraint";
    if (category === "clothing" || category === "cosmetic") return "other";
    // Known groups that are neither item nor clothing/cosmetic (body,
    // appearance) are non-restraint; unknown shapes stay unclassified.
    try {
      if (typeof SHARED.resolveGroup === "function") {
        const group = SHARED.resolveGroup(value);
        if (group && typeof group === "object") return "other";
      }
    } catch (_) {}
    return null;
  }

  // Classify BC chat metadata (FocusGroup / Assets / Groups) as
  // "restraint", "other" (known non-restraint) or null (unknown).
  function metadataCategory(metadata) {
    if (!isObject(metadata)) return null;
    let other = false;
    const consider = value => {
      const category = categoryOf(value);
      if (category === "restraint") return true;
      if (category === "other") other = true;
      return false;
    };
    if (consider(metadata.FocusGroup)) return "restraint";
    if (metadata.Assets && typeof metadata.Assets === "object") {
      const assets = Array.isArray(metadata.Assets)
        ? metadata.Assets
        : Object.values(metadata.Assets);
      for (const asset of assets) {
        if (Array.isArray(asset)) {
          for (const entry of asset) {
            if (consider(entry)) return "restraint";
          }
        } else if (consider(asset)) {
          return "restraint";
        }
      }
    }
    if (metadata.Groups && typeof metadata.Groups === "object") {
      const groups = Array.isArray(metadata.Groups)
        ? metadata.Groups
        : Object.values(metadata.Groups);
      for (const group of groups) {
        if (Array.isArray(group)) {
          for (const entry of group) {
            if (consider(entry)) return "restraint";
          }
        } else if (consider(group)) {
          return "restraint";
        }
      }
    }
    return other ? "other" : null;
  }

  function isConfirmedRestraintContent(content) {
    if (typeof content !== "string" || !content) return false;
    if (CONFIRMED_ACTIONS.has(content)) return true;
    for (const prefix of CONFIRMED_PREFIXES) {
      if (content.startsWith(prefix)) return true;
    }
    for (const part of CONFIRMED_CONTAINS) {
      if (content.includes(part)) return true;
    }
    return false;
  }

  function soundNameOf(soundEffect) {
    if (typeof soundEffect === "string") return soundEffect;
    if (Array.isArray(soundEffect) && typeof soundEffect[0] === "string") {
      return soundEffect[0];
    }
    return null;
  }

  function isOwnCharacter(character, root) {
    if (!character || typeof character !== "object") return false;
    const player = root && root.Player;
    if (player && character === player) return true;
    try {
      return typeof character.IsPlayer === "function" && character.IsPlayer() === true;
    } catch (_) {
      return false;
    }
  }

  function isRestraintAsset(asset) {
    if (!asset || typeof asset !== "object") return false;
    try {
      if (asset.IsRestraint === true) return true;
      if (SHARED.isRestraintItem(asset)) return true;
      return SHARED.classifyGroup(asset) === "restraint";
    } catch (_) {
      return false;
    }
  }

  function create(env) {
    const options = env && typeof env === "object" ? env : {};
    const root = options.root || ROOT;
    const modApi = options.modApi;
    if (!modApi || typeof modApi.hookFunction !== "function") {
      throw new Error("Puppet Client Mod SDK is unavailable; Perception audio suppression cannot start.");
    }

    let destroyed = false;
    let active = false;
    let context = null;
    let hookRemovers = [];
    let cleanupErrorReported = false;

    function installHooks() {
      if (hookRemovers.length > 0) return;
      const installed = [];
      const add = (path, callback) => {
        const remove = modApi.hookFunction(path, HOOK_PRIORITY, callback);
        if (typeof remove !== "function") {
          throw new Error("The hook for " + path + " did not return a cleanup function.");
        }
        installed.push(remove);
      };
      try {
        // Runs around BC's chat audio handler (and any addon wrappers that
        // chain through it). Every non-suppressed call returns next(args).
        add("AudioPlaySoundForChatMessage", (args, next) => {
          if (destroyed || !active) return next(args);
          let mode = 0;
          try {
            if (Array.isArray(args) && args.length > 0) {
              const data = args[0];
              if (data && typeof data === "object" && data.Type === "Action") {
                const metadata = args[3];
                const player = root.Player;
                const own = player && player.MemberNumber != null
                  ? Number(player.MemberNumber) : NaN;
                if (SHARED.messageTargetsPlayer(data, metadata, own)) {
                  const category = metadataCategory(metadata);
                  if (category === "restraint") {
                    mode = 2;
                  } else if (category === "other") {
                    mode = 0;
                  } else if (isConfirmedRestraintContent(data.Content)) {
                    mode = 2;
                  } else {
                    mode = 1;
                  }
                }
              }
            }
          } catch (_) {
            // Fail open: a classifier error never mutes unrelated audio.
            mode = 0;
          }
          if (mode === 0) return next(args);
          const previous = context;
          context = { mode };
          try {
            return next(args);
          } finally {
            context = previous;
          }
        });
        add("AudioPlaySoundEffect", (args, next) => {
          if (destroyed || !active || !context) return next(args);
          try {
            const name = soundNameOf(args && args[0]);
            if (context.mode === 2) return false;
            if (context.mode === 1 && name && RESTRAINT_SOUND_NAMES.has(name)) {
              return false;
            }
          } catch (_) {}
          return next(args);
        });
        add("AudioPlaySoundForAsset", (args, next) => {
          if (destroyed || !active) return next(args);
          try {
            const character = args && args[0];
            const asset = args && args[1];
            if (isOwnCharacter(character, root) && isRestraintAsset(asset)) {
              // Tell BC Struggle.js's NextItem -> PrevItem fallback that the
              // restraint asset sound was handled, without playing audio.
              return true;
            }
          } catch (_) {}
          return next(args);
        });
      } catch (error) {
        while (installed.length) {
          try { installed.pop()(); } catch (_) {}
        }
        throw error;
      }
      hookRemovers = installed;
    }

    function removeHooks() {
      context = null;
      while (hookRemovers.length) {
        const remove = hookRemovers.pop();
        try {
          remove();
        } catch (error) {
          if (!cleanupErrorReported) {
            cleanupErrorReported = true;
            try {
              console.warn("[Puppet Client Perception] Audio suppression hook cleanup failed:", error);
            } catch (_) {}
          }
        }
      }
    }

    function apply(nextActive) {
      if (destroyed) return;
      const wanted = nextActive === true;
      if (wanted === active) return;
      if (!wanted) {
        active = false;
        removeHooks();
        return;
      }
      active = true;
      try {
        installHooks();
      } catch (error) {
        active = false;
        removeHooks();
        throw error;
      }
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      active = false;
      removeHooks();
      cleanupErrorReported = false;
    }

    return Object.freeze({ apply, destroy });
  }

  ROOT.PuppetClientPerceptionAudio = Object.freeze({ create });

  console.info("[Puppet Client Perception] Restraint audio suppression ready.");
})();
