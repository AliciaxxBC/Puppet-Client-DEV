/* Puppet Client Perception shared model.
 * Pure schema, appearance snapshot composition and chat classification shared
 * by the Perception workspace, the Puppet executor, the local presentation
 * layer and the chat filter. No DOM, no storage, no network and no game hooks.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  if (ROOT.PuppetClientPerceptionShared) return;

  const CONTROL_ID = "perception";
  const COMMAND_SET = "perception.set";
  const COMMAND_CLEAR = "perception.clear";
  const COMMAND_GET = "perception.get";
  const FIELDS = Object.freeze(["clothing", "restraints"]);
  const COSMETIC_GROUPS = Object.freeze(["EyeShadow", "Decals"]);
  const DEFAULT_POSE = Object.freeze(["BaseUpper", "BaseLower"]);

  function isObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function clone(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
  }

  // Appearance items hold plain state (Color, Property, Craft) plus references
  // to large shared game objects (Asset, Group). Clone only the mutable plain
  // state so snapshots stay small and never mutate live character data.
  function cloneValue(value, depth, seen) {
    if (value == null || typeof value !== "object") return value;
    if (depth > 6) return value;
    if (seen.has(value)) return value;
    if (Array.isArray(value)) {
      seen.add(value);
      const out = value.map(entry => cloneValue(entry, depth + 1, seen));
      seen.delete(value);
      return out;
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null &&
        Object.prototype.toString.call(value) !== "[object Object]") {
      return value;
    }
    seen.add(value);
    const out = {};
    for (const key of Object.keys(value)) {
      if (key === "Asset" || key === "Group") {
        out[key] = value[key];
        continue;
      }
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || descriptor.get || descriptor.set) continue;
      out[key] = cloneValue(value[key], depth + 1, seen);
    }
    seen.delete(value);
    return out;
  }

  function cloneItem(item) {
    if (!isObject(item)) return null;
    return cloneValue(item, 0, new Set());
  }

  function defaults() {
    return { clothing: false, restraints: false };
  }

  // Lenient conversion for saved drafts and restored records. Only a real
  // boolean true enables an option.
  function sanitisePerception(value) {
    const source = isObject(value) ? value : {};
    return {
      clothing: source.clothing === true,
      restraints: source.restraints === true
    };
  }

  // Strict validation for commands. Both option booleans are required. "Both"
  // is always derived from the two options and never stored separately.
  function normalisePerception(value) {
    if (!isObject(value)) return null;
    for (const field of FIELDS) {
      if (!Object.prototype.hasOwnProperty.call(value, field)) return null;
      if (typeof value[field] !== "boolean") return null;
    }
    return {
      clothing: value.clothing === true,
      restraints: value.restraints === true
    };
  }

  function isClothingActive(state) {
    return !!state && state.clothing === true;
  }

  function isRestraintActive(state) {
    return !!state && state.restraints === true;
  }

  function isBoth(state) {
    return isClothingActive(state) && isRestraintActive(state);
  }

  function isActive(state) {
    return isClothingActive(state) || isRestraintActive(state);
  }

  function sameState(a, b) {
    const left = sanitisePerception(a);
    const right = sanitisePerception(b);
    return left.clothing === right.clothing && left.restraints === right.restraints;
  }

  // Pure update helper for the workspace and mini controls.
  function applyChoice(state, key, value) {
    const next = sanitisePerception(state);
    const on = value === true;
    if (key === "clothing") next.clothing = on;
    else if (key === "restraints") next.restraints = on;
    else if (key === "both") {
      next.clothing = on;
      next.restraints = on;
    }
    return next;
  }

  function setBoth(state, value) {
    return applyChoice(state, "both", value);
  }

  // ---- Group classification ------------------------------------------------

  function resolveGroup(entry) {
    if (!entry || typeof entry !== "object") return null;
    if (entry.Category !== undefined || entry.Clothing !== undefined ||
        entry.IsRestraint !== undefined) return entry;
    if (entry.Asset && typeof entry.Asset === "object" &&
        entry.Asset.Group && typeof entry.Asset.Group === "object") {
      return entry.Asset.Group;
    }
    if (entry.Group && typeof entry.Group === "object") return entry.Group;
    if (typeof entry.Name === "string" && entry.Name) return entry;
    return null;
  }

  function groupName(entry) {
    const group = resolveGroup(entry);
    if (group) {
      if (typeof group.Name === "string" && group.Name) return group.Name;
      if (typeof group.Group === "string" && group.Group) return group.Group;
    }
    if (entry && typeof entry === "object") {
      if (typeof entry.Group === "string" && entry.Group) return entry.Group;
      if (typeof entry.GroupName === "string" && entry.GroupName) return entry.GroupName;
    }
    return "";
  }

  function groupIsItem(entry) {
    const group = resolveGroup(entry);
    if (!group) return false;
    return group.Category === "Item" || group.IsRestraint === true || group.Restraint === true;
  }

  function groupIsCosmetic(entry) {
    const group = resolveGroup(entry);
    const names = [];
    if (group) {
      if (typeof group.Name === "string") names.push(group.Name);
      if (typeof group.Group === "string") names.push(group.Group);
    }
    if (entry && typeof entry === "object") {
      if (typeof entry.Group === "string") names.push(entry.Group);
      if (typeof entry.GroupName === "string") names.push(entry.GroupName);
    }
    if (names.some(name => COSMETIC_GROUPS.includes(name))) return true;
    return !!group && group.Cosmetic === true;
  }

  function groupIsClothing(entry) {
    const group = resolveGroup(entry);
    if (!group) return false;
    if (group.Clothing !== true) return false;
    if (groupIsItem(entry)) return false;
    if (groupIsCosmetic(entry)) return false;
    return true;
  }

  function groupIsRestraint(entry) {
    return groupIsItem(entry);
  }

  function classifyGroup(entry) {
    if (groupIsItem(entry)) return "restraint";
    if (groupIsClothing(entry)) return "clothing";
    if (groupIsCosmetic(entry)) return "cosmetic";
    return null;
  }

  function isClothingItem(item) {
    return groupIsClothing(item);
  }

  function isRestraintItem(item) {
    return groupIsRestraint(item);
  }

  // ---- Appearance snapshots ------------------------------------------------

  function appearanceOf(character) {
    return character && Array.isArray(character.Appearance) ? character.Appearance : [];
  }

  function captureClothing(character) {
    const items = [];
    for (const item of appearanceOf(character)) {
      if (groupIsClothing(item)) {
        const copy = cloneItem(item);
        if (copy) items.push(copy);
      }
    }
    return items;
  }

  function captureRestraints(character) {
    const items = [];
    for (const item of appearanceOf(character)) {
      if (groupIsRestraint(item)) {
        const copy = cloneItem(item);
        if (copy) items.push(copy);
      }
    }
    return items;
  }

  function readActivePose(character) {
    if (!character || !Array.isArray(character.ActivePose)) return [];
    return character.ActivePose.filter(pose => typeof pose === "string");
  }

  function capturePose(character) {
    const mapping = {};
    if (character && isObject(character.PoseMapping)) {
      for (const key of Object.keys(character.PoseMapping)) {
        const value = character.PoseMapping[key];
        if (typeof value === "string") mapping[key] = value;
      }
    }
    return {
      activePose: readActivePose(character),
      poseMapping: mapping
    };
  }

  function snapshotReady(snapshots, state) {
    const snap = isObject(snapshots) ? snapshots : {};
    const settings = sanitisePerception(state);
    return {
      clothing: settings.clothing && Array.isArray(snap.clothing),
      restraints: settings.restraints && Array.isArray(snap.restraints)
    };
  }

  function hasActiveIllusion(state, snapshots) {
    const ready = snapshotReady(snapshots, state);
    return ready.clothing || ready.restraints;
  }

  // Compose the local-only shadow appearance: live body and cosmetic layers
  // stay live; an active option replaces its whole category with the frozen
  // snapshot (an empty snapshot hides all clothing / restraint layers). When
  // the option is off (or has no snapshot yet), that category stays live.
  function composeAppearance(realAppearance, snapshots, state) {
    const live = Array.isArray(realAppearance) ? realAppearance : [];
    const snap = isObject(snapshots) ? snapshots : {};
    const ready = snapshotReady(snap, state);
    const out = [];
    const seen = new Set();

    for (const item of live) {
      if (!item || typeof item !== "object") continue;
      if (ready.clothing && groupIsClothing(item)) continue;
      if (ready.restraints && groupIsRestraint(item)) continue;
      const name = groupName(item);
      if (name && seen.has(name)) continue;
      if (name) seen.add(name);
      out.push(item);
    }

    const appendSnapshot = list => {
      if (!Array.isArray(list)) return;
      for (const item of list) {
        if (!item || typeof item !== "object") continue;
        const name = groupName(item);
        if (name && seen.has(name)) continue;
        if (name) seen.add(name);
        out.push(item);
      }
    };

    if (ready.clothing) appendSnapshot(snap.clothing);
    if (ready.restraints) appendSnapshot(snap.restraints);
    return out;
  }

  // Resolve the apparent pose. While Restraint Perception has a pose snapshot,
  // the frozen pose is used for local presentation only.
  function resolvePose(character, snapshots, state) {
    const settings = sanitisePerception(state);
    const snap = isObject(snapshots) ? snapshots : {};
    if (settings.restraints && isObject(snap.pose)) {
      const activePose = Array.isArray(snap.pose.activePose)
        ? snap.pose.activePose.filter(pose => typeof pose === "string").slice()
        : [];
      const mapping = {};
      if (isObject(snap.pose.poseMapping)) {
        for (const key of Object.keys(snap.pose.poseMapping)) {
          if (typeof snap.pose.poseMapping[key] === "string") {
            mapping[key] = snap.pose.poseMapping[key];
          }
        }
      }
      return { activePose, poseMapping: mapping, frozen: true };
    }
    return {
      activePose: readActivePose(character).slice(),
      poseMapping: {},
      frozen: false
    };
  }

  // ---- Chat classification -------------------------------------------------

  function itemSlot(entry) {
    const group = resolveGroup(entry);
    if (entry && entry.IsRestraint === true) return true;
    if (!group) return false;
    return group.Category === "Item" || group.IsRestraint === true || group.Restraint === true;
  }

  // Build a longest-first lookup table from BC's extended-item data tables.
  // Accepts an array of tables or a single table object. Shared labels that
  // disagree between clothing and restraint are dropped so unclear messages
  // stay visible.
  function buildSettingPrefixes(tables) {
    const list = Array.isArray(tables) ? tables : (tables ? [tables] : []);
    const byLabel = new Map();
    for (const table of list) {
      if (!table || typeof table !== "object") continue;
      for (const data of Object.values(table)) {
        if (!data || typeof data !== "object") continue;
        const prefix = data.dialogPrefix && data.dialogPrefix.chat;
        if (typeof prefix !== "string" || prefix.length < 4) continue;
        const group = data.asset && data.asset.Group;
        let category = null;
        if (itemSlot(data.asset) || groupIsRestraint(group)) category = "restraint";
        else if (groupIsClothing(group)) category = "clothing";
        if (!category) continue;
        const previous = byLabel.get(prefix);
        byLabel.set(prefix, previous && previous !== category ? "mixed" : category);
      }
    }
    const prefixes = [];
    for (const [prefix, category] of byLabel) {
      if (category !== "mixed") prefixes.push([prefix, category]);
    }
    prefixes.sort((a, b) => b[0].length - a[0].length);
    return prefixes;
  }

  function mergeCategories(categories) {
    const distinct = new Set(categories);
    if (distinct.size === 0) return null;
    if (distinct.size === 1) return categories[0];
    if (distinct.size > 1) return "mixed";
    return null;
  }

  function classifyContent(content, settingPrefixes) {
    if (typeof content !== "string" || !content) return null;
    if (!Array.isArray(settingPrefixes) || settingPrefixes.length === 0) return null;
    for (const entry of settingPrefixes) {
      if (!Array.isArray(entry) || entry.length < 2) continue;
      const prefix = entry[0];
      const category = entry[1];
      if (typeof prefix !== "string" || !prefix) continue;
      if (category !== "clothing" && category !== "restraint") continue;
      if (content.startsWith(prefix)) return category;
    }
    return null;
  }

  // Classify an Action message as "clothing", "restraint", "mixed" or null.
  // Never classifies Chat, Whisper, Emote, Activity or Hidden messages.
  function classifyMessageCategory(data, metadata, settingPrefixes) {
    if (!data || typeof data !== "object") return null;
    if (data.Type !== "Action") return null;
    const meta = isObject(metadata) ? metadata : {};

    const assets = [];
    if (meta.Assets) {
      if (Array.isArray(meta.Assets)) assets.push(...meta.Assets);
      else if (typeof meta.Assets === "object") assets.push(...Object.values(meta.Assets));
    }
    if (assets.length > 0) {
      const categories = [];
      for (const asset of assets) {
        if (!asset) continue;
        const group = asset.Group || (asset.Asset && asset.Asset.Group);
        if (itemSlot(asset) || groupIsRestraint(group)) categories.push("restraint");
        else if (groupIsClothing(group)) categories.push("clothing");
      }
      if (categories.length > 0) return mergeCategories(categories);
      // Asset metadata exists but names only body, cosmetic or unknown
      // slots: preserve the message instead of guessing from its content.
      return null;
    }

    if (meta.FocusGroup) {
      const category = classifyGroup(meta.FocusGroup);
      if (category === "restraint") return "restraint";
      if (category === "clothing") return "clothing";
      // A known body or cosmetic focus group is not a clothing/restraint change.
      if (category === "cosmetic" || resolveGroup(meta.FocusGroup)) return null;
    }

    if (meta.Groups) {
      const groups = Array.isArray(meta.Groups)
        ? meta.Groups
        : (typeof meta.Groups === "object" ? Object.values(meta.Groups).flat() : []);
      const categories = [];
      for (const group of groups) {
        const category = classifyGroup(group);
        if (category === "restraint" || category === "clothing") categories.push(category);
      }
      if (categories.length > 0) return mergeCategories(categories);
    }

    const content = typeof data.Content === "string" ? data.Content : "";
    if (content === "ChangeClothes") return "clothing";
    return classifyContent(content, settingPrefixes);
  }

  function ownMemberNumber(metadata, data) {
    const meta = isObject(metadata) ? metadata : {};
    if (meta.TargetMemberNumber != null) return Number(meta.TargetMemberNumber);
    if (meta.TargetCharacter != null) {
      const target = meta.TargetCharacter;
      if (typeof target === "object" && target.MemberNumber != null) return Number(target.MemberNumber);
      if (typeof target === "number" || typeof target === "string") return Number(target);
    }
    if (data && Array.isArray(data.Dictionary)) {
      for (const entry of data.Dictionary) {
        if (!entry || typeof entry !== "object") continue;
        const tag = entry.Tag;
        if ((tag === "TargetCharacter" || tag === "TargetCharacterName" ||
             tag === "DestinationCharacter" || tag === "DestinationCharacterName") &&
            entry.MemberNumber != null) return Number(entry.MemberNumber);
        if (tag === "TargetCharacter" && entry.TargetCharacter != null) return Number(entry.TargetCharacter);
        if (tag === "DestinationCharacter" && entry.DestinationCharacter != null) {
          return Number(entry.DestinationCharacter);
        }
      }
    }
    return null;
  }

  // True only when an Action message describes a change made to the player.
  // Messages sent by the player themselves are never treated as remote changes.
  function messageTargetsPlayer(data, metadata, playerMemberNumber) {
    if (!data || typeof data !== "object") return false;
    const own = Number(playerMemberNumber);
    if (!Number.isFinite(own) || own <= 0) return false;
    if (data.Sender != null && Number(data.Sender) === own) return false;
    const target = ownMemberNumber(metadata, data);
    if (Number.isFinite(target)) return target === own;
    const meta = isObject(metadata) ? metadata : {};
    if (meta.TargetMemberNumber === undefined && meta.TargetCharacter === undefined &&
        Array.isArray(data.Dictionary)) {
      for (const entry of data.Dictionary) {
        if (!entry || typeof entry !== "object") continue;
        const values = [entry.TargetCharacter, entry.DestinationCharacter,
          entry.TargetMemberNumber, entry.MemberNumber];
        for (const value of values) {
          if (value != null && Number(value) === own) return true;
        }
      }
    }
    return false;
  }

  function shouldSuppressMessage(data, metadata, state, options) {
    const settings = sanitisePerception(state);
    if (!settings.clothing && !settings.restraints) return false;
    if (!data || data.Type !== "Action") return false;
    const opts = isObject(options) ? options : {};
    if (!messageTargetsPlayer(data, metadata, opts.playerMemberNumber)) return false;
    const category = classifyMessageCategory(data, metadata, opts.settingPrefixes);
    if (category === "clothing") return settings.clothing === true;
    if (category === "restraint") return settings.restraints === true;
    if (category === "mixed") return settings.clothing === true && settings.restraints === true;
    return false;
  }

  ROOT.PuppetClientPerceptionShared = Object.freeze({
    CONTROL_ID,
    COMMAND_SET,
    COMMAND_CLEAR,
    COMMAND_GET,
    FIELDS,
    COSMETIC_GROUPS,
    DEFAULT_POSE,
    defaults,
    sanitise: sanitisePerception,
    sanitisePerception,
    normalise: normalisePerception,
    normalisePerception,
    clone,
    cloneItem,
    isClothingActive,
    isRestraintActive,
    isBoth,
    isActive,
    sameState,
    applyChoice,
    setBoth,
    resolveGroup,
    groupName,
    isItemGroup: groupIsItem,
    isRestraintGroup: groupIsRestraint,
    isClothingGroup: groupIsClothing,
    isCosmeticGroup: groupIsCosmetic,
    classifyGroup,
    isClothingItem,
    isRestraintItem,
    captureClothing,
    captureRestraints,
    readActivePose,
    capturePose,
    snapshotReady,
    hasActiveIllusion,
    composeAppearance,
    resolvePose,
    buildSettingPrefixes,
    classifyContent,
    classifyMessageCategory,
    classifyMessage: classifyMessageCategory,
    messageTargetsPlayer,
    shouldSuppressMessage
  });

  console.info("[Puppet Client Perception] Shared model ready.");
})();
