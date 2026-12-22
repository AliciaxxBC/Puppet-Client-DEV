/* Puppet Client Key Confusion shared model.
 * Pure schema, presets, validation and mapping resolution for the standalone
 * Key Confusion control. Uses the shared input-hook key list so the control,
 * preview and Puppet executor all describe the same supported movement keys.
 * No DOM access and no dependencies.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  if (ROOT.PuppetClientKeyConfusionShared) return;

  const INPUT = ROOT.PuppetClientInputShared || null;
  if (!INPUT || typeof INPUT.keyDescriptor !== "function" ||
      typeof INPUT.isSupportedKey !== "function" ||
      !Array.isArray(INPUT.SUPPORTED_KEYS)) {
    console.error("[Puppet Client Key Confusion] Shared input-hook helpers are unavailable.");
    return;
  }

  const PRESET_NAMES = Object.freeze(["light", "reversed", "custom"]);
  const MAX_MAPPINGS = 8;
  const MAX_CONFIG_CHARS = 16000;
  const MAPPING_ID = /^[a-z0-9][a-z0-9-]{0,31}$/i;

  const COPY_BY_CODE = Object.freeze({
    ArrowUp: "Up arrow — move up",
    ArrowDown: "Down arrow — move down",
    ArrowLeft: "Left arrow — move left",
    ArrowRight: "Right arrow — move right",
    KeyW: "W — move up",
    KeyA: "A — move left",
    KeyS: "S — move down",
    KeyD: "D — move right"
  });

  const isObject = value => !!value && typeof value === "object" && !Array.isArray(value);
  const hasOnlyKeys = (value, allowed) => {
    if (!isObject(value)) return false;
    const keys = Object.keys(value);
    return keys.every(key => allowed.includes(key)) &&
      allowed.every(key => Object.prototype.hasOwnProperty.call(value, key));
  };

  const supportedCodes = () => INPUT.SUPPORTED_KEYS.map(item => item.code);
  const isSupportedCode = value => typeof value === "string" &&
    supportedCodes().includes(value) &&
    typeof INPUT.keyDescriptor(value) === "object";

  function mappingDefinitions(name) {
    if (name === "light") {
      return [
        { from: "ArrowLeft", to: "ArrowRight", enabled: true },
        { from: "ArrowRight", to: "ArrowLeft", enabled: true }
      ];
    }
    if (name === "reversed") {
      return [
        { from: "ArrowLeft", to: "ArrowRight", enabled: true },
        { from: "ArrowRight", to: "ArrowLeft", enabled: true },
        { from: "ArrowUp", to: "ArrowDown", enabled: true },
        { from: "ArrowDown", to: "ArrowUp", enabled: true }
      ];
    }
    return [];
  }

  function buildPresetMappings(name) {
    return mappingDefinitions(name).map((item, index) => ({
      id: name + "-" + (index + 1),
      from: item.from,
      to: item.to,
      enabled: item.enabled === true
    }));
  }

  const PRESET_META = Object.freeze({
    light: Object.freeze({
      label: "Light Confusion",
      description: "Swap the left and right arrow keys only."
    }),
    reversed: Object.freeze({
      label: "Reversed",
      description: "Reverse all four arrow keys."
    }),
    custom: Object.freeze({
      label: "Custom",
      description: "Your own mapping list."
    })
  });

  function keyConfusionDefaults() {
    return {
      enabled: false,
      preset: "light",
      mappings: buildPresetMappings("light")
    };
  }

  function nextGeneratedId(seen) {
    let index = 1;
    let candidate = "m" + index;
    while (seen.has(candidate)) {
      index += 1;
      candidate = "m" + index;
    }
    return candidate;
  }

  function sanitiseMappings(value) {
    if (!Array.isArray(value)) return [];
    const seenFrom = new Set();
    const seenIds = new Set();
    const result = [];
    for (const entry of value) {
      if (result.length >= MAX_MAPPINGS) break;
      if (!isObject(entry)) continue;
      const fromDescriptor = INPUT.keyDescriptor(entry.from);
      const toDescriptor = INPUT.keyDescriptor(entry.to);
      if (!fromDescriptor || !toDescriptor) continue;
      const from = fromDescriptor.code;
      const to = toDescriptor.code;
      if (from === to) continue;
      if (seenFrom.has(from)) continue;
      let id = typeof entry.id === "string" && MAPPING_ID.test(entry.id) ? entry.id : "";
      if (!id || seenIds.has(id)) {
        id = nextGeneratedId(seenIds);
      }
      seenFrom.add(from);
      seenIds.add(id);
      result.push({
        id,
        from,
        to,
        enabled: entry.enabled !== false
      });
    }
    return result;
  }

  // Lenient conversion for stored state, restored records and UI drafts.
  function sanitiseKeyConfusion(value) {
    const base = keyConfusionDefaults();
    const source = isObject(value) ? value : {};
    const preset = typeof source.preset === "string" && PRESET_NAMES.includes(source.preset)
      ? source.preset : base.preset;
    let mappings;
    if (Array.isArray(source.mappings)) {
      mappings = sanitiseMappings(source.mappings);
    } else {
      mappings = preset === "custom" ? [] : buildPresetMappings(preset);
    }
    return {
      enabled: source.enabled === true,
      preset,
      mappings
    };
  }

  // Strict validation for commands. Every mapping field is required.
  function normaliseKeyConfusion(value) {
    if (!hasOnlyKeys(value, ["enabled", "preset", "mappings"])) return null;
    if (typeof value.enabled !== "boolean") return null;
    if (typeof value.preset !== "string" || !PRESET_NAMES.includes(value.preset)) return null;
    if (!Array.isArray(value.mappings) || value.mappings.length > MAX_MAPPINGS) return null;
    const seenFrom = new Set();
    const seenIds = new Set();
    for (const entry of value.mappings) {
      if (!hasOnlyKeys(entry, ["id", "from", "to", "enabled"])) return null;
      if (typeof entry.id !== "string" || !MAPPING_ID.test(entry.id) || seenIds.has(entry.id)) return null;
      if (!isSupportedCode(entry.from) || !isSupportedCode(entry.to)) return null;
      if (entry.from === entry.to) return null;
      if (seenFrom.has(entry.from)) return null;
      if (typeof entry.enabled !== "boolean") return null;
      seenFrom.add(entry.from);
      seenIds.add(entry.id);
    }
    const result = {
      enabled: value.enabled,
      preset: value.preset,
      mappings: value.mappings.map(entry => ({
        id: entry.id,
        from: entry.from,
        to: entry.to,
        enabled: entry.enabled
      }))
    };
    return JSON.stringify(result).length <= MAX_CONFIG_CHARS ? result : null;
  }

  function mappingSignature(mappings) {
    return (Array.isArray(mappings) ? mappings : [])
      .map(item => [item.from, item.to, item.enabled === true ? "1" : "0"].join(">"))
      .sort()
      .join("|");
  }

  function presetSignature(name) {
    if (!PRESET_NAMES.includes(name) || name === "custom") return "";
    return mappingSignature(mappingDefinitions(name).map(item => ({
      from: item.from, to: item.to, enabled: item.enabled === true
    })));
  }

  function matchKeyConfusionPreset(config) {
    const state = sanitiseKeyConfusion(config);
    const current = mappingSignature(state.mappings);
    if (!current) return "custom";
    for (const name of PRESET_NAMES) {
      if (name === "custom") continue;
      if (presetSignature(name) === current) return name;
    }
    return "custom";
  }

  function applyKeyConfusionPreset(name) {
    if (typeof name === "string" && name !== "custom" && PRESET_NAMES.includes(name)) {
      return {
        enabled: false,
        preset: name,
        mappings: buildPresetMappings(name)
      };
    }
    return {
      enabled: false,
      preset: "custom",
      mappings: []
    };
  }

  // Resolve one physical key code to its mapped replacement code. Returns null
  // when the feature or the matching mapping is inactive.
  function resolveCode(config, value) {
    if (!isObject(config) || config.enabled !== true) return null;
    if (!Array.isArray(config.mappings)) return null;
    const descriptor = INPUT.keyDescriptor(value);
    if (!descriptor) return null;
    for (const mapping of config.mappings) {
      if (!isObject(mapping) || mapping.enabled === false) continue;
      const fromDescriptor = INPUT.keyDescriptor(mapping.from);
      if (!fromDescriptor || fromDescriptor.code !== descriptor.code) continue;
      const toDescriptor = INPUT.keyDescriptor(mapping.to);
      if (!toDescriptor || toDescriptor.code === descriptor.code) return null;
      return toDescriptor.code;
    }
    return null;
  }

  function mappingDescription(from, to) {
    const a = INPUT.keyDescriptor(from);
    const b = INPUT.keyDescriptor(to);
    if (!a || !b) return "";
    return (COPY_BY_CODE[a.code] || a.label) + " → " + (COPY_BY_CODE[b.code] || b.label);
  }

  const PRESETS = {};
  for (const name of PRESET_NAMES) {
    PRESETS[name] = Object.freeze({
      label: PRESET_META[name].label,
      description: PRESET_META[name].description
    });
  }
  Object.freeze(PRESETS);

  ROOT.PuppetClientKeyConfusionShared = Object.freeze({
    PRESET_NAMES,
    PRESETS,
    MAX_MAPPINGS,
    MAX_CONFIG_CHARS,
    keyConfusionDefaults,
    sanitiseKeyConfusion,
    normaliseKeyConfusion,
    applyKeyConfusionPreset,
    matchKeyConfusionPreset,
    resolveCode,
    mappingDescription,
    mappingSignature
  });

  console.info("[Puppet Client Key Confusion] Shared model ready.");
})();
