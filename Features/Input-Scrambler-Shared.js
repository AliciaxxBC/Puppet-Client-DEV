/* Puppet Client Input Scrambler shared model.
 * Pure schema, strict/lenient validation, probability helpers and typed-change
 * detection shared by the Input Scrambler control, preview and Puppet executor.
 * No DOM mutation, no timers, no storage and no network access.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  if (ROOT.PuppetClientInputScramblerShared) return;

  const CONTROL_ID = "input-scrambler";
  const MIN_CHANCE = 0;
  const MAX_CHANCE = 100;
  const DEFAULT_CHANCE = 10;
  const LETTERS = Object.freeze("abcdefghijklmnopqrstuvwxyz".split(""));
  const PC_UI_CLASSES = Object.freeze([
    "pc-feature", "pc-puppeteer", "pc-tether-popup", "pc-error-badge",
    "pc-orgasm-popup", "pc-type-overlay", "pc-bubble", "pc-popup"
  ]);
  const EDITABLE_TAGS = Object.freeze(["TEXTAREA", "INPUT"]);

  function isObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function hasExactKeys(value, keys) {
    if (!isObject(value)) return false;
    const found = Object.keys(value);
    if (found.length !== keys.length) return false;
    return keys.every(key => Object.prototype.hasOwnProperty.call(value, key));
  }

  function inputScramblerDefaults() {
    return { enabled: false, chance: DEFAULT_CHANCE };
  }

  function clampChance(value) {
    if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_CHANCE;
    return Math.round(Math.max(MIN_CHANCE, Math.min(MAX_CHANCE, value)));
  }

  // Lenient conversion for saved state, restored records and UI drafts.
  function sanitiseInputScrambler(value) {
    const source = isObject(value) ? value : {};
    return {
      enabled: source.enabled === true,
      chance: source.chance === undefined ? DEFAULT_CHANCE : clampChance(source.chance)
    };
  }

  // Strict validation for commands. Both fields are required and exact.
  function normaliseInputScrambler(value) {
    if (!hasExactKeys(value, ["enabled", "chance"])) return null;
    if (typeof value.enabled !== "boolean") return null;
    if (typeof value.chance !== "number" || !Number.isFinite(value.chance) ||
        !Number.isInteger(value.chance) ||
        value.chance < MIN_CHANCE || value.chance > MAX_CHANCE) return null;
    return { enabled: value.enabled, chance: value.chance };
  }

  function chanceExplanation(value) {
    const chance = clampChance(typeof value === "number" ? value : Number(value));
    if (chance === 0) {
      return "0% chance: Eligible letters are not changed.";
    }
    if (chance === 100) {
      return "100% chance: Every eligible letter is replaced with a random letter.";
    }
    if (chance === 50) {
      return "50% chance: Approximately half of eligible letters are replaced with a random letter.";
    }
    if (chance === 10) {
      return "10% chance: Approximately one out of every ten eligible letters is replaced with a random letter.";
    }
    return chance + "% chance: About " + chance + " out of every 100 eligible letters are replaced with a random letter.";
  }

  function randomValue(rng) {
    const next = typeof rng === "function" ? Number(rng()) : Math.random();
    if (!Number.isFinite(next)) return 0;
    return Math.max(0, Math.min(0.999999999999, next));
  }

  function shouldReplace(chance, rng) {
    const percent = clampChance(typeof chance === "number" ? chance : Number(chance));
    if (percent <= 0) return false;
    if (percent >= 100) return true;
    return randomValue(rng) * 100 < percent;
  }

  function isAsciiLetter(char) {
    return typeof char === "string" && char.length === 1 && /^[A-Za-z]$/.test(char);
  }

  // Pick a random letter that differs from the original. Case is preserved.
  function randomReplacementLetter(original, rng) {
    const source = isAsciiLetter(original) ? original : "a";
    const upper = source >= "A" && source <= "Z";
    const lower = source.toLowerCase();
    const candidates = LETTERS.filter(letter => letter !== lower);
    const index = Math.min(candidates.length - 1, Math.floor(randomValue(rng) * candidates.length));
    const picked = candidates[index];
    return upper ? picked.toUpperCase() : picked;
  }

  // Independent probability decision per eligible ASCII letter.
  function scrambleInputText(text, chance, rng) {
    if (typeof text !== "string" || !text.length) return typeof text === "string" ? text : "";
    if (clampChance(typeof chance === "number" ? chance : Number(chance)) <= 0) return text;
    let output = "";
    for (const char of text) {
      if (isAsciiLetter(char) && shouldReplace(chance, rng)) {
        output += randomReplacementLetter(char, rng);
      } else {
        output += char;
      }
    }
    return output;
  }

  // Compare the previous and next input values. Only newly inserted text is
  // eligible for scrambling; deletions, undo history and unchanged values pass
  // through untouched. prefix/suffix are lengths; inserted/scrambled are text.
  function scrambleTypedChange(previousValue, nextValue, chance, rng) {
    const previous = typeof previousValue === "string" ? previousValue : "";
    const next = typeof nextValue === "string" ? nextValue : "";
    if (next === previous) {
      return { changed: false, value: next, prefix: 0, inserted: "", scrambled: "", suffix: 0 };
    }
    let prefix = 0;
    const maxPrefix = Math.min(previous.length, next.length);
    while (prefix < maxPrefix && previous[prefix] === next[prefix]) prefix += 1;
    let suffix = 0;
    const maxSuffix = Math.min(previous.length - prefix, next.length - prefix);
    while (suffix < maxSuffix &&
           previous[previous.length - 1 - suffix] === next[next.length - 1 - suffix]) {
      suffix += 1;
    }
    const inserted = next.slice(prefix, next.length - suffix);
    const suffixText = suffix > 0 ? next.slice(next.length - suffix) : "";
    if (!inserted.length) {
      return { changed: false, value: next, prefix, inserted, scrambled: inserted, suffix };
    }
    const scrambled = scrambleInputText(inserted, chance, rng);
    const changed = scrambled !== inserted;
    if (!changed) {
      return { changed: false, value: next, prefix, inserted, scrambled, suffix };
    }
    return {
      changed: true,
      value: next.slice(0, prefix) + scrambled + suffixText,
      prefix,
      inserted,
      scrambled,
      suffix
    };
  }

  function attrOf(node, name) {
    if (!node) return null;
    try {
      if (typeof node.getAttribute === "function") {
        const value = node.getAttribute(name);
        return value === undefined || value === null ? null : String(value);
      }
    } catch (_) {}
    return null;
  }

  function idOf(node) {
    if (!node) return "";
    try {
      if (typeof node.id === "string" && node.id) return node.id;
    } catch (_) {}
    return attrOf(node, "id") || "";
  }

  function classTextOf(node) {
    if (!node) return "";
    try {
      if (typeof node.className === "string") return node.className;
      if (node.classList && typeof node.classList.contains === "function") {
        return Array.from(node.classList).join(" ");
      }
    } catch (_) {}
    return "";
  }

  function parentOf(node) {
    if (!node) return null;
    try {
      if (node.parentNode) return node.parentNode;
      if (node.parentElement) return node.parentElement;
    } catch (_) {}
    return null;
  }

  function hasNoScramblerMarker(node) {
    if (!node) return false;
    const attr = attrOf(node, "data-pc-no-input-scrambler");
    if (attr !== null) return true;
    try {
      if (node.dataset && typeof node.dataset === "object" &&
          Object.prototype.hasOwnProperty.call(node.dataset, "pcNoInputScrambler")) {
        return true;
      }
    } catch (_) {}
    try {
      if (typeof node.hasAttribute === "function" &&
          node.hasAttribute("data-pc-no-input-scrambler")) return true;
    } catch (_) {}
    return false;
  }

  // Only the game chat input is eligible. Puppet Client controls, settings
  // inputs, password-like fields and unrelated browser inputs are excluded.
  function isEligibleChatInput(target) {
    if (!target || typeof target !== "object") return false;
    if (idOf(target) !== "InputChat") return false;
    const tag = String(target.tagName || target.nodeName || "").toUpperCase();
    if (tag && !EDITABLE_TAGS.includes(tag)) return false;
    const type = String(target.type || attrOf(target, "type") || "").toLowerCase();
    if (type === "password" || type === "hidden") return false;
    if (target.disabled === true || target.readOnly === true) return false;
    let current = target;
    let depth = 0;
    while (current && depth < 80) {
      const id = idOf(current);
      if (id && id.startsWith("pc-")) return false;
      const classes = classTextOf(current).split(/\s+/).filter(Boolean);
      if (PC_UI_CLASSES.some(name => classes.includes(name))) return false;
      if (hasNoScramblerMarker(current)) return false;
      current = parentOf(current);
      depth += 1;
    }
    return true;
  }

  function isComposingEvent(event) {
    if (!event || typeof event !== "object") return false;
    return event.isComposing === true || Number(event.keyCode) === 229 ||
      Number(event.which) === 229;
  }

  ROOT.PuppetClientInputScramblerShared = Object.freeze({
    CONTROL_ID,
    MIN_CHANCE,
    MAX_CHANCE,
    DEFAULT_CHANCE,
    LETTERS,
    inputScramblerDefaults,
    defaults: inputScramblerDefaults,
    sanitiseInputScrambler,
    sanitise: sanitiseInputScrambler,
    normaliseInputScrambler,
    normalise: normaliseInputScrambler,
    chanceExplanation,
    shouldReplace,
    isAsciiLetter,
    randomReplacementLetter,
    scrambleInputText,
    scrambleTypedChange,
    isEligibleChatInput,
    isComposingEvent
  });

  console.info("[Puppet Client Input Scrambler] Shared model ready.");
})();
