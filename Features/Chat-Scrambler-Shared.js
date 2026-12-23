/* Puppet Client Chat Scrambler shared model.
 * Pure schema, presets, validation, scrambling styles and chat-DOM helpers
 * shared by the Chat Scrambler control preview and the Puppet-side executor.
 * No timers, no storage and no network access. Everything here is local to the
 * displayed chat: transmitted messages are never touched.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  if (ROOT.PuppetClientChatScramblerShared) return;

  const CONTROL_ID = "chat-scrambler";
  const CHAT_LOG_ID = "TextAreaChatLog";
  const MAX_INTENSITY = 100;
  const MAX_CUSTOM_SYMBOLS = 32;
  const MAX_CONFIG_CHARS = 4000;
  const DEFAULT_CUSTOM_SYMBOLS = "!@#$%&?*";

  const STYLES = Object.freeze([
    "character", "partial", "words", "symbols", "progressive", "custom"
  ]);

  const STYLE_META = Object.freeze({
    character: Object.freeze({
      label: "Character Distortion",
      description: "Each letter or digit is replaced independently with a random lookalike character."
    }),
    partial: Object.freeze({
      label: "Partial Corruption",
      description: "Scattered runs of the message are corrupted while the rest stays readable."
    }),
    words: Object.freeze({
      label: "Word Scrambling",
      description: "Words have their letters shuffled, keeping the first and last letter of longer words."
    }),
    symbols: Object.freeze({
      label: "Symbol Corruption",
      description: "Letters and digits become random symbols, keeping the message shape."
    }),
    progressive: Object.freeze({
      label: "Progressive Scrambling",
      description: "The message starts readable and becomes more corrupted toward the end."
    }),
    custom: Object.freeze({
      label: "Custom",
      description: "Characters are replaced with your own custom symbols."
    })
  });

  const PRESETS = Object.freeze([
    "subtle", "light", "unreadable", "glitched", "chaos", "custom"
  ]);

  const PRESET_META = Object.freeze({
    subtle: Object.freeze({
      label: "Subtle",
      description: "A light touch of character distortion at 20% intensity.",
      style: "character",
      intensity: 20
    }),
    light: Object.freeze({
      label: "Light Corruption",
      description: "Short corrupted runs leave most words readable.",
      style: "partial",
      intensity: 40
    }),
    unreadable: Object.freeze({
      label: "Unreadable",
      description: "Dense symbol corruption hides almost every character.",
      style: "symbols",
      intensity: 85
    }),
    glitched: Object.freeze({
      label: "Glitched",
      description: "Messages decay into corruption toward the end.",
      style: "progressive",
      intensity: 65
    }),
    chaos: Object.freeze({
      label: "Complete Chaos",
      description: "Every eligible character is distorted at full intensity.",
      style: "character",
      intensity: 100
    }),
    custom: Object.freeze({
      label: "Custom",
      description: "Your own style and intensity.",
      style: null,
      intensity: null
    })
  });

  const NAMED_PRESETS = Object.freeze(["subtle", "light", "unreadable", "glitched", "chaos"]);

  const GLYPHS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789@#$%&*+=?";
  const SYMBOLS = "!@#$%^&*()_+-=[]{};:'\",.<>/?~`|\\░▒▓█▄▀■□◆◇※";
  // Constant pools are parsed once; randomGlyph previously rebuilt (and
  // re-allocated) the complete character array for every corrupted character.
  const GLYPH_CHARS = Object.freeze(Array.from(GLYPHS));
  const SYMBOL_CHARS = Object.freeze(Array.from(SYMBOLS));

  function isObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function charArray(text) {
    return Array.from(String(text == null ? "" : text));
  }

  function clampInt(value, min, max, fallback) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return fallback;
    return Math.round(Math.max(min, Math.min(max, numeric)));
  }

  function sanitiseCustomSymbols(value, fallback) {
    const base = typeof fallback === "string" && fallback ? fallback : DEFAULT_CUSTOM_SYMBOLS;
    if (typeof value !== "string") return base;
    // Fast path for the common valid value: no array allocation, no filtering.
    if (value.length > 0 && value.length <= MAX_CUSTOM_SYMBOLS &&
        !/[\s\u0000-\u001f\u007f]/.test(value)) {
      return value;
    }
    const cleaned = charArray(value)
      .filter(ch => !/[\s\u0000-\u001f\u007f]/.test(ch))
      .slice(0, MAX_CUSTOM_SYMBOLS)
      .join("");
    return cleaned || base;
  }

  function chatScramblerDefaults() {
    return {
      enabled: false,
      style: "character",
      intensity: 35,
      preset: "custom",
      customSymbols: DEFAULT_CUSTOM_SYMBOLS
    };
  }

  function matchNamedPreset(style, intensity) {
    for (const name of NAMED_PRESETS) {
      const meta = PRESET_META[name];
      if (meta.style === style && meta.intensity === intensity) return name;
    }
    return "custom";
  }

  // Lenient conversion for saved state, restored records and UI drafts.
  function sanitiseChatScrambler(value) {
    const base = chatScramblerDefaults();
    const source = isObject(value) ? value : {};
    const style = STYLES.includes(source.style) ? source.style : base.style;
    const intensity = clampInt(source.intensity, 0, MAX_INTENSITY, base.intensity);
    const customSymbols = sanitiseCustomSymbols(source.customSymbols, base.customSymbols);
    const requested = typeof source.preset === "string" && PRESETS.includes(source.preset)
      ? source.preset : null;
    let preset = "custom";
    if (requested && requested !== "custom") {
      const meta = PRESET_META[requested];
      if (meta.style === style && meta.intensity === intensity) preset = requested;
    }
    if (preset === "custom" && requested !== "custom") {
      preset = matchNamedPreset(style, intensity);
    }
    return {
      enabled: source.enabled === true,
      style,
      intensity,
      preset,
      customSymbols
    };
  }

  // Strict validation for commands. Every field is required and must be valid.
  function normaliseChatScrambler(value) {
    if (!isObject(value)) return null;
    const keys = Object.keys(value);
    const allowed = ["enabled", "style", "intensity", "preset", "customSymbols"];
    if (keys.length !== allowed.length || !allowed.every(key => Object.prototype.hasOwnProperty.call(value, key))) {
      return null;
    }
    if (typeof value.enabled !== "boolean") return null;
    if (typeof value.style !== "string" || !STYLES.includes(value.style)) return null;
    if (typeof value.intensity !== "number" || !Number.isInteger(value.intensity) ||
        value.intensity < 0 || value.intensity > MAX_INTENSITY) return null;
    if (typeof value.preset !== "string" || !PRESETS.includes(value.preset)) return null;
    if (typeof value.customSymbols !== "string") return null;
    const symbolChars = charArray(value.customSymbols);
    if (symbolChars.length < 1 || symbolChars.length > MAX_CUSTOM_SYMBOLS) return null;
    if (symbolChars.some(ch => /[\s\u0000-\u001f\u007f]/.test(ch))) return null;
    const result = sanitiseChatScrambler(value);
    return JSON.stringify(result).length <= MAX_CONFIG_CHARS ? result : null;
  }

  function applyPreset(state, name) {
    const base = sanitiseChatScrambler(state);
    if (typeof name !== "string" || !PRESETS.includes(name)) return base;
    if (name === "custom") {
      return { ...base, preset: "custom" };
    }
    const meta = PRESET_META[name];
    return {
      ...base,
      style: meta.style,
      intensity: meta.intensity,
      preset: name
    };
  }

  // ---- Scrambling engine ------------------------------------------------
  function isAsciiLetter(ch) {
    return ch.length === 1 && ((ch >= "A" && ch <= "Z") || (ch >= "a" && ch <= "z"));
  }

  function isAsciiDigit(ch) {
    return ch.length === 1 && ch >= "0" && ch <= "9";
  }

  function isWhitespace(ch) {
    // ASCII text is the common case; avoid a regex test for every character.
    if (ch.length === 1) {
      const code = ch.charCodeAt(0);
      if (code === 32 || (code >= 9 && code <= 13)) return true;
      if (code < 128) return false;
    }
    return /\s/.test(ch) || ch === "\u00a0";
  }

  function randomIndex(length, rng) {
    if (length <= 0) return 0;
    const roll = Number(rng());
    const value = Number.isFinite(roll) ? Math.min(0.999999999, Math.max(0, roll)) : 0;
    return Math.floor(value * length);
  }

  function randomGlyph(pool, original, rng) {
    const chars = Array.isArray(pool) ? pool : charArray(pool);
    if (!chars.length) return original;
    let pick = chars[randomIndex(chars.length, rng)];
    if (pick === original && chars.length > 1) {
      pick = chars[(chars.indexOf(pick) + 1) % chars.length];
    }
    return pick;
  }

  function scrambleCharacters(chars, intensity, rng) {
    return chars.map(ch => {
      if (!isAsciiLetter(ch) && !isAsciiDigit(ch)) return ch;
      if (rng() * 100 >= intensity) return ch;
      return randomGlyph(GLYPH_CHARS, ch, rng);
    });
  }

  function scrambleSymbols(chars, intensity, rng) {
    return chars.map(ch => {
      if (isWhitespace(ch)) return ch;
      if (rng() * 100 >= intensity) return ch;
      return randomGlyph(SYMBOL_CHARS, ch, rng);
    });
  }

  function scramblePartial(chars, intensity, rng) {
    const positions = [];
    for (let i = 0; i < chars.length; i += 1) {
      if (!isWhitespace(chars[i])) positions.push(i);
    }
    const total = positions.length;
    const target = Math.round(total * intensity / 100);
    if (target <= 0) return chars.slice();
    const output = chars.slice();
    const corrupted = new Set();
    const maxRun = Math.max(1, Math.min(6, Math.ceil(total * 0.2)));
    let attempts = 0;
    while (corrupted.size < target && attempts < total * 6 + 8) {
      attempts += 1;
      const start = randomIndex(total, rng);
      const runLength = 1 + randomIndex(maxRun, rng);
      for (let offset = 0; offset < runLength && corrupted.size < target; offset += 1) {
        const order = (start + offset) % total;
        const charIndex = positions[order];
        if (corrupted.has(charIndex)) continue;
        corrupted.add(charIndex);
        output[charIndex] = randomGlyph(SYMBOL_CHARS, chars[charIndex], rng);
      }
    }
    return output;
  }

  function scrambleWord(word, rng) {
    const chars = charArray(word);
    if (chars.length < 2) return word;
    const shuffle = list => {
      const copy = list.slice();
      for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = randomIndex(i + 1, rng);
        const temp = copy[i];
        copy[i] = copy[j];
        copy[j] = temp;
      }
      return copy;
    };
    let result;
    if (chars.length <= 3) {
      result = shuffle(chars);
    } else {
      const middle = shuffle(chars.slice(1, -1));
      result = [chars[0], ...middle, chars[chars.length - 1]];
    }
    if (result.join("") === word) {
      result = shuffle(chars);
    }
    return result.join("");
  }

  function scrambleWords(chars, intensity, rng) {
    const text = chars.join("");
    const parts = text.split(/(\s+)/);
    const output = [];
    for (const part of parts) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        output.push(part);
        continue;
      }
      const wordChars = charArray(part);
      if (wordChars.length < 2 || rng() * 100 >= intensity) {
        output.push(part);
        continue;
      }
      output.push(scrambleWord(part, rng));
    }
    return output.join("");
  }

  function scrambleProgressive(chars, intensity, rng) {
    const n = chars.length;
    return chars.map((ch, index) => {
      if (isWhitespace(ch)) return ch;
      const ratio = n > 1 ? index / (n - 1) : 0.5;
      const chance = intensity * Math.pow(ratio, 1.15);
      if (rng() * 100 >= chance) return ch;
      return randomGlyph(SYMBOL_CHARS, ch, rng);
    });
  }

  function scrambleCustom(chars, intensity, rng, pool) {
    const symbols = charArray(sanitiseCustomSymbols(pool, DEFAULT_CUSTOM_SYMBOLS));
    return chars.map(ch => {
      if (isWhitespace(ch)) return ch;
      if (rng() * 100 >= intensity) return ch;
      return randomGlyph(symbols, ch, rng);
    });
  }

  // Scramble one displayed message string with the configured style. The
  // result has the same character count as the input and keeps all whitespace.
  function scrambleText(text, config, rng) {
    if (typeof text !== "string" || !text) return typeof text === "string" ? text : "";
    const state = sanitiseChatScrambler(config);
    if (state.intensity <= 0) return text;
    const random = typeof rng === "function" ? rng : Math.random;
    const chars = charArray(text);
    let output;
    if (state.style === "partial") {
      output = scramblePartial(chars, state.intensity, random).join("");
    } else if (state.style === "words") {
      output = scrambleWords(chars, state.intensity, random);
    } else if (state.style === "symbols") {
      output = scrambleSymbols(chars, state.intensity, random).join("");
    } else if (state.style === "progressive") {
      output = scrambleProgressive(chars, state.intensity, random).join("");
    } else if (state.style === "custom") {
      output = scrambleCustom(chars, state.intensity, random, state.customSymbols).join("");
    } else {
      output = scrambleCharacters(chars, state.intensity, random).join("");
    }
    return output;
  }

  // ---- Chat DOM helpers -------------------------------------------------
  const EXCLUDED_TAGS = Object.freeze([
    "BUTTON", "A", "SCRIPT", "STYLE", "TEXTAREA", "INPUT", "SELECT", "OPTION"
  ]);
  const EXCLUDED_CLASSES = Object.freeze([
    "chat-room-metadata", "ChatMessageName", "chat-room-message-popup",
    "chat-room-message-reply", "chat-room-message-original", "ReplyButton",
    "chat-room-sep-div", "chat-room-sep-header", "chat-room-sep-collapse",
    "chat-room-time", "chat-room-sender"
  ]);
  const INELIGIBLE_ROW_CLASSES = Object.freeze([
    "chat-room-sep", "ChatMessageLocalMessage", "ChatMessageServerMessage",
    "ChatMessageEnterLeave", "ChatMessageHidden"
  ]);
  const SKIPPED_TEXT = new Set(["WhisperTo", "WhisperFrom"]);

  function tagNameOf(node) {
    return String(node && node.tagName || "").toUpperCase();
  }

  function classTextOf(node) {
    if (!node) return "";
    try {
      const className = node.className;
      if (typeof className === "string") return className;
    } catch {}
    try {
      if (node.classList && typeof node.classList.contains === "function") {
        const names = [];
        if (typeof node.classList.length === "number") {
          for (let i = 0; i < node.classList.length; i += 1) names.push(node.classList.item(i));
        }
        if (names.length) return names.join(" ");
      }
    } catch {}
    return "";
  }

  function classListOf(node) {
    const text = classTextOf(node);
    if (text) return text.split(/\s+/).filter(Boolean);
    try {
      if (node && node.classList && typeof node.classList.length === "number") {
        const names = [];
        for (let i = 0; i < node.classList.length; i += 1) names.push(node.classList.item(i));
        return names;
      }
    } catch {}
    return [];
  }

  function hasClass(node, name) {
    if (!node) return false;
    try {
      if (node.classList && typeof node.classList.contains === "function") {
        return node.classList.contains(name);
      }
    } catch {}
    return classListOf(node).includes(name);
  }

  function isElement(node) {
    if (!node || typeof node !== "object") return false;
    if (node.nodeType === 1) return true;
    if (node.nodeType === 3) return false;
    return typeof node.tagName === "string" && node.tagName.length > 0;
  }

  function isTextNode(node) {
    return !!node && typeof node === "object" && node.nodeType === 3 &&
      typeof node.nodeValue === "string";
  }

  function isExcludedElement(node) {
    if (!isElement(node)) return false;
    if (EXCLUDED_TAGS.includes(tagNameOf(node))) return true;
    // Read and split the class list once instead of once per excluded class.
    const tokens = classListOf(node);
    for (const name of EXCLUDED_CLASSES) {
      if (tokens.includes(name)) return true;
    }
    return false;
  }

  function findChatLog(doc) {
    if (!doc) return null;
    try {
      if (typeof doc.getElementById === "function") {
        const byId = doc.getElementById(CHAT_LOG_ID);
        if (byId) return byId;
      }
    } catch {}
    try {
      if (typeof doc.querySelector === "function") {
        return doc.querySelector("#" + CHAT_LOG_ID) || null;
      }
    } catch {}
    return null;
  }

  function isEligibleMessageRow(row) {
    if (!isElement(row)) return false;
    const tokens = classListOf(row);
    if (!tokens.includes("ChatMessage")) return false;
    for (const name of INELIGIBLE_ROW_CLASSES) {
      if (tokens.includes(name)) return false;
    }
    const tag = tagNameOf(row);
    if (tag === "SCRIPT" || tag === "STYLE") return false;
    return true;
  }

  function isEligibleTextContent(value) {
    const trimmed = String(value == null ? "" : value).trim();
    if (!trimmed) return false;
    if (/^[\s:]+$/.test(trimmed)) return false;
    if (SKIPPED_TEXT.has(trimmed)) return false;
    return true;
  }

  // Walk an element subtree in document order. Excluded elements are skipped
  // together with all of their children so names, buttons, links and
  // timestamps are never collected.
  function walkTextNodes(root, options) {
    const opts = options || {};
    const stopAt = opts.stopAt || null;
    const result = [];
    let reachedStop = false;
    function visit(node, guard) {
      if (!node || guard > 120) return;
      if (stopAt && node === stopAt) {
        reachedStop = true;
        return;
      }
      if (isTextNode(node)) {
        if ((!stopAt || reachedStop) && isEligibleTextContent(node.nodeValue)) result.push(node);
        return;
      }
      if (!isElement(node)) return;
      if (isExcludedElement(node)) return;
      // Iterate childNodes directly; no per-node temporary array is needed.
      const children = node.childNodes;
      if (children && typeof children.length === "number") {
        for (let index = 0; index < children.length; index += 1) {
          visit(children[index], guard + 1);
        }
      }
    }
    const rootChildren = root && root.childNodes;
    if (rootChildren && typeof rootChildren.length === "number") {
      for (let index = 0; index < rootChildren.length; index += 1) {
        visit(rootChildren[index], 0);
      }
    }
    return result;
  }

  function findElements(root, className, out) {
    const result = out || [];
    function visit(node, guard) {
      if (!node || guard > 120 || !isElement(node)) return;
      if (hasClass(node, className)) result.push(node);
      const children = node.childNodes;
      if (children && typeof children.length === "number") {
        for (let index = 0; index < children.length; index += 1) {
          visit(children[index], guard + 1);
        }
      }
    }
    visit(root, 0);
    return result;
  }

  function collectMessageTextNodes(row) {
    if (!isEligibleMessageRow(row)) return [];
    const contentElements = findElements(row, "chat-room-message-content");
    if (contentElements.length) {
      const seen = new Set();
      const nodes = [];
      for (const content of contentElements) {
        for (const node of walkTextNodes(content)) {
          if (seen.has(node)) continue;
          seen.add(node);
          nodes.push(node);
        }
      }
      return nodes;
    }
    const nameElements = findElements(row, "ChatMessageName");
    const stopAt = nameElements.length ? nameElements[0] : null;
    if (stopAt) {
      return walkTextNodes(row, { stopAt });
    }
    return walkTextNodes(row);
  }

  // Fast eligibility check for one text node inside a known message row.
  // Returns true/false, or null when only the full collector can decide
  // (legacy rows with a name boundary but no content wrapper).
  function isMessageTextNode(row, node) {
    if (!isEligibleMessageRow(row) || !isTextNode(node)) return false;
    if (!isEligibleTextContent(node.nodeValue)) return false;
    let current = node.parentNode || node.parentElement || null;
    let inContent = false;
    let guard = 0;
    while (current && guard < 120) {
      if (current === row) break;
      if (isElement(current)) {
        if (isExcludedElement(current)) return false;
        if (hasClass(current, "chat-room-message-content")) inContent = true;
      }
      current = current.parentNode || current.parentElement || null;
      guard += 1;
    }
    if (current !== row) return false;
    if (inContent) return true;
    if (findElements(row, "chat-room-message-content").length > 0) return false;
    if (findElements(row, "ChatMessageName").length > 0) return null;
    return true;
  }

  ROOT.PuppetClientChatScramblerShared = Object.freeze({
    CONTROL_ID,
    CHAT_LOG_ID,
    STYLES,
    STYLE_META,
    PRESETS,
    PRESET_META,
    NAMED_PRESETS,
    MAX_INTENSITY,
    MAX_CUSTOM_SYMBOLS,
    MAX_CONFIG_CHARS,
    DEFAULT_CUSTOM_SYMBOLS,
    defaults: chatScramblerDefaults,
    chatScramblerDefaults,
    sanitise: sanitiseChatScrambler,
    sanitiseChatScrambler,
    normalise: normaliseChatScrambler,
    normaliseChatScrambler,
    matchNamedPreset,
    applyPreset,
    scrambleText,
    findChatLog,
    isEligibleMessageRow,
    isEligibleTextContent,
    isMessageTextNode,
    collectMessageTextNodes
  });

  console.info("[Puppet Client Chat Scrambler] Shared model ready.");
})();
