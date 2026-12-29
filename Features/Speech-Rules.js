/* Puppet Client shared speech rules: normalisation, matching, replacement,
 * shouting, word and character limits, config validation and forced-speech
 * message validation. Pure functions only: no DOM, network, timers or storage.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;

  const LIMITS = Object.freeze({
    MAX_BLOCKED_WORDS: 100,
    MAX_REPLACEMENTS: 100,
    MAX_ENTRY_CHARS: 40,
    MIN_WORDS_MIN: 0,
    MAX_WORDS_MAX: 10000,
    MAX_CHARS_PER_WORD_MIN: 1,
    MAX_CHARS_PER_WORD_MAX: 200,
    SHOUTING_THRESHOLD_MIN: 50,
    SHOUTING_THRESHOLD_MAX: 100,
    DEFAULT_CHAT_LENGTH: 2500,
    REPLACEMENT_CHANCE_MIN: 0,
    REPLACEMENT_CHANCE_MAX: 100,
    DEFAULT_REPLACEMENT_CHANCE: 100,
    REPLACEMENT_EVERY_N_MIN: 1,
    REPLACEMENT_EVERY_N_MAX: 100,
    DEFAULT_REPLACEMENT_EVERY_N: 2
  });

  const DEFAULT_SHOUTING_THRESHOLD = 60;
  const REPLACEMENT_MODES = Object.freeze(["chance", "every"]);

  function isObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function clone(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
  }

  function codePointLength(value) {
    return Array.from(String(value || "")).length;
  }

  function defaultConfig() {
    return {
      enabled: true,
      blockedWords: [],
      replacements: [],
      shouting: { enabled: false, threshold: DEFAULT_SHOUTING_THRESHOLD },
      maxWords: { enabled: false, value: 10 },
      minWords: { enabled: false, value: 1 },
      maxCharsPerWord: { enabled: false, value: 12 },
      presets: defaultPresets()
    };
  }

  function cleanEntry(value) {
    return String(value == null ? "" : value)
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/\s+/gu, " ")
      .trim();
  }

  function hasControlChars(value) {
    return /[\u0000-\u001f\u007f]/u.test(String(value));
  }

  // Strict validation for payloads sent by the Puppeteer and for local Apply.
  function validateConfig(input) {
    const errors = [];
    if (!isObject(input)) {
      return { ok: false, errors: ["Speech Controls settings must be an object."], config: null };
    }
    const config = defaultConfig();

    if (input.enabled !== undefined) {
      if (typeof input.enabled !== "boolean") {
        errors.push("Speech Controls enabled must be true or false.");
      } else {
        config.enabled = input.enabled;
      }
    }

    if (input.blockedWords !== undefined) {
      if (!Array.isArray(input.blockedWords)) {
        errors.push("Blocked words must be a list.");
      } else {
        if (input.blockedWords.length > LIMITS.MAX_BLOCKED_WORDS) {
          errors.push("Blocked words cannot exceed " + LIMITS.MAX_BLOCKED_WORDS + " entries.");
        }
        const seen = new Set();
        for (const raw of input.blockedWords) {
          if (typeof raw !== "string") {
            errors.push("Each blocked word must be text.");
            continue;
          }
          if (hasControlChars(raw)) {
            errors.push("A blocked word contains control characters.");
            continue;
          }
          const entry = cleanEntry(raw);
          if (!entry) {
            errors.push("A blocked word cannot be empty.");
            continue;
          }
          if (codePointLength(entry) > LIMITS.MAX_ENTRY_CHARS) {
            errors.push("A blocked word cannot exceed " + LIMITS.MAX_ENTRY_CHARS + " characters.");
            continue;
          }
          const key = entry.toLocaleLowerCase();
          if (seen.has(key)) {
            errors.push("Duplicate blocked word: " + entry);
            continue;
          }
          seen.add(key);
          config.blockedWords.push(entry);
        }
      }
    }

    if (input.replacements !== undefined) {
      if (!Array.isArray(input.replacements)) {
        errors.push("Word replacements must be a list.");
      } else {
        if (input.replacements.length > LIMITS.MAX_REPLACEMENTS) {
          errors.push("Word replacements cannot exceed " + LIMITS.MAX_REPLACEMENTS + " entries.");
        }
        const seen = new Set();
        for (const raw of input.replacements) {
          let fromRaw = null;
          let toRaw = null;
          if (typeof raw === "string") {
            const index = raw.indexOf(":");
            if (index < 0) {
              errors.push("A replacement must use the format word:replacementword.");
              continue;
            }
            fromRaw = raw.slice(0, index);
            toRaw = raw.slice(index + 1);
          } else if (isObject(raw)) {
            fromRaw = raw.from;
            toRaw = raw.to;
          } else {
            errors.push("Each replacement must have a source and replacement word.");
            continue;
          }
          if (typeof fromRaw !== "string" || typeof toRaw !== "string") {
            errors.push("Each replacement must have a source and replacement word.");
            continue;
          }
          if (hasControlChars(fromRaw) || hasControlChars(toRaw)) {
            errors.push("A replacement contains control characters.");
            continue;
          }
          const from = cleanEntry(fromRaw);
          const to = cleanEntry(toRaw);
          if (!from || !to) {
            errors.push("A replacement cannot have an empty source or replacement word.");
            continue;
          }
          if (from.includes(":")) {
            errors.push("A replacement source cannot contain a colon.");
            continue;
          }
          if (codePointLength(from) > LIMITS.MAX_ENTRY_CHARS ||
              codePointLength(to) > LIMITS.MAX_ENTRY_CHARS) {
            errors.push("A replacement entry cannot exceed " + LIMITS.MAX_ENTRY_CHARS + " characters per side.");
            continue;
          }
          const key = from.toLocaleLowerCase();
          let mode = "chance";
          let chance = LIMITS.DEFAULT_REPLACEMENT_CHANCE;
          let everyN = LIMITS.DEFAULT_REPLACEMENT_EVERY_N;
          if (isObject(raw)) {
            if (raw.mode !== undefined) {
              if (raw.mode !== "chance" && raw.mode !== "every") {
                errors.push("Replacement mode must be chance or every.");
                continue;
              }
              mode = raw.mode;
            }
            if (raw.chance !== undefined) {
              if (typeof raw.chance !== "number" || !Number.isSafeInteger(raw.chance) ||
                  raw.chance < LIMITS.REPLACEMENT_CHANCE_MIN ||
                  raw.chance > LIMITS.REPLACEMENT_CHANCE_MAX) {
                errors.push("Replacement chance must be a whole number from 0 to 100.");
                continue;
              }
              chance = raw.chance;
            }
            if (raw.everyN !== undefined) {
              if (typeof raw.everyN !== "number" || !Number.isSafeInteger(raw.everyN) ||
                  raw.everyN < LIMITS.REPLACEMENT_EVERY_N_MIN ||
                  raw.everyN > LIMITS.REPLACEMENT_EVERY_N_MAX) {
                errors.push("Every-N occurrence must be a whole number from 1 to 100.");
                continue;
              }
              everyN = raw.everyN;
            }
          }
          if (seen.has(key)) {
            errors.push("Duplicate replacement for: " + from);
            continue;
          }
          seen.add(key);
          config.replacements.push({ from, to, mode, chance, everyN });
        }
      }
    }

    const numericFields = [
      ["shouting", "threshold", LIMITS.SHOUTING_THRESHOLD_MIN, LIMITS.SHOUTING_THRESHOLD_MAX, "Shouting threshold"],
      ["maxWords", "value", 1, LIMITS.MAX_WORDS_MAX, "Maximum words"],
      ["minWords", "value", LIMITS.MIN_WORDS_MIN, LIMITS.MAX_WORDS_MAX, "Minimum words"],
      ["maxCharsPerWord", "value", LIMITS.MAX_CHARS_PER_WORD_MIN, LIMITS.MAX_CHARS_PER_WORD_MAX, "Maximum characters per word"]
    ];
    for (const [group, field, min, max, label] of numericFields) {
      const raw = input[group];
      if (raw === undefined) continue;
      if (!isObject(raw)) {
        errors.push(label + " settings must be an object.");
        continue;
      }
      if (raw.enabled !== undefined) {
        if (typeof raw.enabled !== "boolean") {
          errors.push(label + " enabled must be true or false.");
        } else {
          config[group].enabled = raw.enabled;
        }
      }
      if (raw[field] !== undefined) {
        const value = raw[field];
        if (typeof value !== "number" || !Number.isSafeInteger(value)) {
          errors.push(label + " must be a whole number.");
        } else if (value < min || value > max) {
          errors.push(label + " must be between " + min + " and " + max + ".");
        } else {
          config[group][field] = value;
        }
      }
    }
    if (input.presets !== undefined) {
      if (!isObject(input.presets)) {
        errors.push("Speech presets settings must be an object.");
      } else {
        const raw = input.presets;
        if (raw.enabled !== undefined) {
          if (typeof raw.enabled !== "boolean") {
            errors.push("Speech presets enabled must be true or false.");
          } else {
            config.presets.enabled = raw.enabled;
          }
        }
        if (raw.animal !== undefined) {
          if (!isPresetAnimal(raw.animal)) {
            errors.push("Speech preset must be baby, cat, dog, cow, wolf, fox or mouse.");
          } else {
            config.presets.animal = raw.animal;
          }
        }
        if (raw.intensity !== undefined) {
          if (!isPresetIntensity(raw.intensity)) {
            errors.push("Speech preset intensity must be light, medium, strong or extreme.");
          } else {
            config.presets.intensity = raw.intensity;
          }
        }
      }
    }
    if (config.minWords.enabled && config.maxWords.enabled &&
        config.minWords.value > config.maxWords.value) {
      errors.push("Minimum words cannot be greater than maximum words.");
    }
    return errors.length
      ? { ok: false, errors, config: null }
      : { ok: true, errors: [], config };
  }

  // Lenient read for saved/older records. Invalid fields fall back to defaults.
  function sanitiseConfig(input) {
    const base = defaultConfig();
    if (!isObject(input)) return base;
    if (typeof input.enabled === "boolean") base.enabled = input.enabled;
    if (Array.isArray(input.blockedWords)) {
      const seen = new Set();
      for (const raw of input.blockedWords) {
        if (typeof raw !== "string") continue;
        const entry = cleanEntry(raw);
        if (!entry || entry.includes(":") || codePointLength(entry) > LIMITS.MAX_ENTRY_CHARS) continue;
        const key = entry.toLocaleLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        base.blockedWords.push(entry);
        if (base.blockedWords.length >= LIMITS.MAX_BLOCKED_WORDS) break;
      }
    }
    if (Array.isArray(input.replacements)) {
      const seen = new Set();
      for (const raw of input.replacements) {
        let fromRaw = null;
        let toRaw = null;
        if (typeof raw === "string") {
          const index = raw.indexOf(":");
          if (index < 0) continue;
          fromRaw = raw.slice(0, index);
          toRaw = raw.slice(index + 1);
        } else if (isObject(raw)) {
          fromRaw = raw.from;
          toRaw = raw.to;
        }
        if (typeof fromRaw !== "string" || typeof toRaw !== "string") continue;
        const from = cleanEntry(fromRaw);
        const to = cleanEntry(toRaw);
        if (!from || !to || from.includes(":")) continue;
        if (codePointLength(from) > LIMITS.MAX_ENTRY_CHARS ||
            codePointLength(to) > LIMITS.MAX_ENTRY_CHARS) continue;
        let mode = "chance";
        let chance = LIMITS.DEFAULT_REPLACEMENT_CHANCE;
        let everyN = LIMITS.DEFAULT_REPLACEMENT_EVERY_N;
        if (isObject(raw)) {
          if (raw.mode === "chance" || raw.mode === "every") mode = raw.mode;
          if (typeof raw.chance === "number" && Number.isFinite(raw.chance)) {
            chance = Math.round(Math.max(LIMITS.REPLACEMENT_CHANCE_MIN,
              Math.min(LIMITS.REPLACEMENT_CHANCE_MAX, raw.chance)));
          }
          if (typeof raw.everyN === "number" && Number.isFinite(raw.everyN)) {
            everyN = Math.round(Math.max(LIMITS.REPLACEMENT_EVERY_N_MIN,
              Math.min(LIMITS.REPLACEMENT_EVERY_N_MAX, raw.everyN)));
          }
        }
        const key = from.toLocaleLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        base.replacements.push({ from, to, mode, chance, everyN });
        if (base.replacements.length >= LIMITS.MAX_REPLACEMENTS) break;
      }
    }
    const groups = [
      ["shouting", "threshold", LIMITS.SHOUTING_THRESHOLD_MIN, LIMITS.SHOUTING_THRESHOLD_MAX],
      ["maxWords", "value", 1, LIMITS.MAX_WORDS_MAX],
      ["minWords", "value", LIMITS.MIN_WORDS_MIN, LIMITS.MAX_WORDS_MAX],
      ["maxCharsPerWord", "value", LIMITS.MAX_CHARS_PER_WORD_MIN, LIMITS.MAX_CHARS_PER_WORD_MAX]
    ];
    for (const [group, field, min, max] of groups) {
      const raw = input[group];
      if (!isObject(raw)) continue;
      if (typeof raw.enabled === "boolean") base[group].enabled = raw.enabled;
      if (typeof raw[field] === "number" && Number.isSafeInteger(raw[field])) {
        base[group][field] = Math.max(min, Math.min(max, raw[field]));
      }
    }
    base.presets = sanitisePresets(input.presets);
    if (base.minWords.enabled && base.maxWords.enabled &&
        base.minWords.value > base.maxWords.value) {
      base.minWords.enabled = false;
    }
    return base;
  }

  // ---- Normalisation -------------------------------------------------------

  const FORMAT_CHARS = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]/gu;
  const LEET = {
    "0": "o", "1": "i", "2": "z", "3": "e", "4": "a", "5": "s",
    "6": "g", "7": "t", "8": "b", "9": "g", "@": "a", "$": "s"
  };

  function collapseRepeats(value) {
    const chars = Array.from(String(value || ""));
    let out = "";
    let previous = null;
    for (const ch of chars) {
      if (ch !== previous) out += ch;
      previous = ch;
    }
    return out;
  }

  function normaliseWord(raw) {
    const text = String(raw == null ? "" : raw);
    // Fast path for plain ASCII words and leetspeak digits: identical output to
    // the full Unicode normalisation below, without NFKD and Unicode regexes.
    if (/^[A-Za-z]+$/.test(text)) return text.toLowerCase();
    if (/^[A-Za-z0-9]+$/.test(text)) {
      const lower = text.toLowerCase();
      let mapped = "";
      for (let index = 0; index < lower.length; index += 1) {
        const ch = lower.charAt(index);
        mapped += LEET[ch] || ch;
      }
      return mapped;
    }
    let value = text.replace(FORMAT_CHARS, "");
    try { value = value.normalize("NFKD"); } catch {}
    value = value.toLowerCase();
    value = value.replace(/\p{M}+/gu, "");
    value = value.replace(/[^\p{L}\p{N}]/gu, "");
    let mapped = "";
    for (const ch of Array.from(value)) mapped += LEET[ch] || ch;
    return mapped;
  }

  function normaliseText(raw) {
    return normaliseWord(raw);
  }

  // ---- Tokenising ----------------------------------------------------------

  const TOKEN_PATTERN = /[\p{L}\p{N}]+(?:['\u2019][\p{L}\p{N}]+)*/gu;

  function tokenize(text) {
    const source = String(text == null ? "" : text);
    const tokens = [];
    TOKEN_PATTERN.lastIndex = 0;
    let match;
    while ((match = TOKEN_PATTERN.exec(source))) {
      const raw = match[0];
      const norm = normaliseWord(raw);
      if (!norm) continue;
      tokens.push({
        raw,
        start: match.index,
        end: match.index + raw.length,
        norm,
        collapsed: collapseRepeats(norm)
      });
    }
    return { source, tokens };
  }

  function buildSegments(source, tokens) {
    const segments = tokens.map((token, index) => ({
      tokenStart: index,
      tokenEnd: index + 1,
      start: token.start,
      end: token.end,
      norm: token.norm,
      collapsed: token.collapsed
    }));

    function pushCluster(startIndex, endIndex) {
      if (endIndex <= startIndex) return;
      const first = tokens[startIndex];
      const last = tokens[endIndex - 1];
      // Normalise the concatenated raw tokens as one string. Context-sensitive
      // lowercasing (for example Greek final sigma) differs from joining the
      // per-token normalised forms, so this must stay a single cluster pass.
      let combinedRaw = "";
      for (let index = startIndex; index < endIndex; index += 1) {
        combinedRaw += tokens[index].raw;
      }
      const norm = normaliseWord(combinedRaw);
      segments.push({
        tokenStart: startIndex,
        tokenEnd: endIndex,
        start: first.start,
        end: last.end,
        norm,
        collapsed: collapseRepeats(norm)
      });
    }

    // Runs of single-character tokens: "f o r b i d d e n".
    let index = 0;
    while (index < tokens.length) {
      if (codePointLength(tokens[index].raw) !== 1) { index += 1; continue; }
      let end = index + 1;
      while (end < tokens.length && codePointLength(tokens[end].raw) === 1) end += 1;
      if (end - index >= 2) pushCluster(index, end);
      index = end;
    }

    // Adjacent tokens separated only by punctuation or hyphens with no space:
    // "f-o-r-b-i-d-d-e-n", "for-bidden", "f.o.r.b.i.d.d.e.n".
    index = 0;
    while (index < tokens.length) {
      let end = index + 1;
      while (end < tokens.length) {
        const between = source.slice(tokens[end - 1].end, tokens[end].start);
        if (!between || /\s/u.test(between)) break;
        end += 1;
      }
      if (end - index >= 2) pushCluster(index, end);
      index = end;
    }

    // Small sliding windows across adjacent tokens catch split obfuscation
    // such as "for bidden" or "for  bidden" without matching substrings
    // inside unrelated single words ("class" never matches "ass").
    for (let start = 0; start < tokens.length; start += 1) {
      for (let count = 2; count <= 4 && start + count <= tokens.length; count += 1) {
        const first = tokens[start];
        const last = tokens[start + count - 1];
        if (last.end - first.start > 80) break;
        pushCluster(start, start + count);
      }
    }
    return segments;
  }

  function levenshteinWithin(a, b, maxDistance) {
    if (a === b) return 0;
    const left = Array.from(a);
    const right = Array.from(b);
    if (Math.abs(left.length - right.length) > maxDistance) return maxDistance + 1;
    if (!left.length) return right.length;
    if (!right.length) return left.length;
    // Common prefix/suffix removal does not change edit distance. It makes
    // same-family entries (for example blockedwordax0 vs blockedwordbx1)
    // compare only their short differing middle with a banded DP.
    let prefix = 0;
    const shortest = Math.min(left.length, right.length);
    while (prefix < shortest && left[prefix] === right[prefix]) prefix += 1;
    if (prefix === left.length || prefix === right.length) {
      return Math.abs(left.length - right.length);
    }
    let leftEnd = left.length;
    let rightEnd = right.length;
    while (leftEnd > prefix && rightEnd > prefix &&
           left[leftEnd - 1] === right[rightEnd - 1]) {
      leftEnd -= 1;
      rightEnd -= 1;
    }
    const leftLength = leftEnd - prefix;
    const rightLength = rightEnd - prefix;
    if (Math.abs(leftLength - rightLength) > maxDistance) return maxDistance + 1;
    if (!leftLength) return rightLength;
    if (!rightLength) return leftLength;
    const unreachable = maxDistance + 1;
    let previous = new Array(rightLength + 1).fill(unreachable);
    for (let j = 0; j <= Math.min(rightLength, maxDistance); j += 1) previous[j] = j;
    for (let i = 1; i <= leftLength; i += 1) {
      const current = new Array(rightLength + 1).fill(unreachable);
      if (i <= maxDistance) current[0] = i;
      let rowMin = current[0];
      const startJ = Math.max(1, i - maxDistance);
      const endJ = Math.min(rightLength, i + maxDistance);
      const leftChar = left[prefix + i - 1];
      for (let j = startJ; j <= endJ; j += 1) {
        const cost = leftChar === right[prefix + j - 1] ? 0 : 1;
        const deletion = previous[j] + 1;
        const insertion = current[j - 1] + 1;
        const substitution = previous[j - 1] + cost;
        const value = Math.min(deletion, insertion, substitution);
        current[j] = value;
        if (value < rowMin) rowMin = value;
      }
      if (rowMin > maxDistance) return maxDistance + 1;
      previous = current;
    }
    return previous[rightLength];
  }

  // Conservative tolerance: exact, repeated-character collapse for words of
  // 4+ normalised letters, and one/two edits only for long entries that also
  // share the first letter. Short entries never use fuzzy matching.
  function matchesNormalised(candidate, rule) {
    if (candidate.norm === rule.norm) return true;
    if (rule.collapsed.length >= 4 && candidate.collapsed === rule.collapsed) return true;
    if (rule.collapsed.length >= 6 &&
        candidate.norm.charAt(0) === rule.norm.charAt(0) &&
        candidate.norm.charAt(0) === rule.collapsed.charAt(0)) {
      const maxDistance = rule.collapsed.length >= 12 ? 2 : 1;
      return levenshteinWithin(candidate.collapsed, rule.collapsed, maxDistance) <= maxDistance;
    }
    return false;
  }

  function compileRule(raw) {
    const tokenised = tokenize(raw);
    const parts = tokenised.tokens.map(token => ({
      norm: token.norm,
      collapsed: token.collapsed
    }));
    if (!parts.length) return null;
    const norm = parts.map(part => part.norm).join("");
    return {
      raw: String(raw),
      parts,
      tokenCount: parts.length,
      norm,
      collapsed: parts.map(part => part.collapsed).join("")
    };
  }

  function compileRules(list) {
    const compiled = [];
    for (const raw of list || []) {
      const rule = compileRule(raw);
      if (rule) compiled.push(rule);
    }
    return compiled;
  }

  function compileReplacements(list) {
    const compiled = [];
    (list || []).forEach((entry, order) => {
      if (!entry || typeof entry !== "object") return;
      const rule = compileRule(entry.from);
      if (!rule) return;
      const mode = entry.mode === "every" ? "every" : "chance";
      const chance = typeof entry.chance === "number" && Number.isFinite(entry.chance)
        ? Math.max(LIMITS.REPLACEMENT_CHANCE_MIN,
          Math.min(LIMITS.REPLACEMENT_CHANCE_MAX, Math.round(entry.chance)))
        : LIMITS.DEFAULT_REPLACEMENT_CHANCE;
      const everyN = typeof entry.everyN === "number" && Number.isFinite(entry.everyN)
        ? Math.max(LIMITS.REPLACEMENT_EVERY_N_MIN,
          Math.min(LIMITS.REPLACEMENT_EVERY_N_MAX, Math.round(entry.everyN)))
        : LIMITS.DEFAULT_REPLACEMENT_EVERY_N;
      compiled.push({
        ...rule, from: entry.from, to: entry.to, order, mode, chance, everyN
      });
    });
    // Longer source entries take precedence regardless of rule order.
    compiled.sort((a, b) => (b.norm.length - a.norm.length) || (a.order - b.order));
    return compiled;
  }

  // Deterministic per-occurrence random value for chance replacements. The
  // same seed (for example a Forced Speech operation ID) always gives the same
  // decision for the same rule and occurrence, so a transport retry cannot
  // change a transformed message.
  let fallbackSeedCounter = 0;
  function createFallbackSeed() {
    fallbackSeedCounter += 1;
    return "auto:" + Date.now().toString(36) + ":" + fallbackSeedCounter.toString(36) +
      ":" + Math.random().toString(36).slice(2);
  }

  function resolveSeed(options) {
    if (typeof options === "string" && options) return options;
    if (isObject(options) && typeof options.seed === "string" && options.seed) {
      return options.seed;
    }
    return createFallbackSeed();
  }

  function hashSeed(value) {
    const text = String(value);
    let hash = 2166136261 >>> 0;
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619) >>> 0;
    }
    hash ^= hash >>> 16;
    hash = Math.imul(hash, 2246822507) >>> 0;
    hash ^= hash >>> 13;
    hash = Math.imul(hash, 3266489909) >>> 0;
    hash ^= hash >>> 16;
    return hash >>> 0;
  }

  function deterministicUnit(seed, ruleKey, occurrenceIndex) {
    return hashSeed(String(seed) + "|" + String(ruleKey) + "|" + String(occurrenceIndex)) / 4294967296;
  }

  function replacementRuleKey(rule) {
    return String(rule.order) + ":" + String(rule.from).toLocaleLowerCase();
  }

  function pushIndex(map, key, index) {
    let list = map.get(key);
    if (!list) map.set(key, list = []);
    list.push(index);
  }

  function buildCandidateIndex(items) {
    const exact = new Map();
    const collapsed = new Map();
    const fuzzy = new Map();
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      const norm = item && item.norm || "";
      if (!norm) continue;
      pushIndex(exact, norm, index);
      const collapsedNorm = item.collapsed || "";
      if (collapsedNorm) {
        pushIndex(collapsed, collapsedNorm, index);
        // Fuzzy matching is only attempted for long entries that share the
        // same first letter; adjacent lengths only can be within 1-2 edits.
        pushIndex(fuzzy, collapsedNorm.charAt(0) + "|" + collapsedNorm.length, index);
      }
    }
    return { exact, collapsed, fuzzy };
  }

  function prepareText(text) {
    const { source, tokens } = tokenize(text);
    const segments = tokens.length ? buildSegments(source, tokens) : [];
    return {
      source,
      tokens,
      segments,
      tokenIndex: buildCandidateIndex(tokens),
      segmentIndex: buildCandidateIndex(segments)
    };
  }

  function addIndexedCandidate(candidates, map, key) {
    const list = map.get(key);
    if (!list) return;
    for (const index of list) candidates.add(index);
  }

  // Every candidate that matchesNormalised could possibly accept is returned
  // here in ascending position order. matchesNormalised still performs the
  // exact final check, so tolerances and false-positive protection are intact.
  function candidateIndicesForPart(part, index) {
    const candidates = new Set();
    addIndexedCandidate(candidates, index.exact, part.norm);
    const collapsedNorm = part.collapsed || "";
    if (collapsedNorm.length >= 4) {
      addIndexedCandidate(candidates, index.collapsed, collapsedNorm);
    }
    if (collapsedNorm.length >= 6 &&
        part.norm.charAt(0) === collapsedNorm.charAt(0)) {
      const maxDistance = collapsedNorm.length >= 12 ? 2 : 1;
      const first = collapsedNorm.charAt(0);
      for (let length = Math.max(1, collapsedNorm.length - maxDistance);
           length <= collapsedNorm.length + maxDistance; length += 1) {
        addIndexedCandidate(candidates, index.fuzzy, first + "|" + length);
      }
    }
    if (candidates.size <= 1) return [...candidates];
    return [...candidates].sort((a, b) => a - b);
  }

  function findMatchesPrepared(prepared, rules) {
    if (!rules || !rules.length || !prepared.tokens.length) return [];
    const { tokens, segments, tokenIndex, segmentIndex } = prepared;
    const matches = [];
    for (const rule of rules) {
      if (rule.tokenCount === 1) {
        const part = rule.parts[0];
        const candidates = candidateIndicesForPart(part, segmentIndex);
        for (const index of candidates) {
          const segment = segments[index];
          if (matchesNormalised(segment, part)) {
            matches.push({
              rule,
              start: segment.start,
              end: segment.end,
              tokenStart: segment.tokenStart,
              tokenEnd: segment.tokenEnd
            });
          }
        }
      } else {
        const firstPart = rule.parts[0];
        const candidates = candidateIndicesForPart(firstPart, tokenIndex);
        for (const i of candidates) {
          if (i + rule.tokenCount > tokens.length) continue;
          let all = true;
          for (let k = 1; k < rule.tokenCount; k += 1) {
            if (!matchesNormalised(tokens[i + k], rule.parts[k])) { all = false; break; }
          }
          if (all) {
            matches.push({
              rule,
              start: tokens[i].start,
              end: tokens[i + rule.tokenCount - 1].end,
              tokenStart: i,
              tokenEnd: i + rule.tokenCount
            });
          }
        }
      }
    }
    // Deduplicate matches that cover the same range for the same rule.
    const seen = new Set();
    return matches.filter(match => {
      const key = match.rule.raw + ":" + match.start + ":" + match.end;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function findMatches(text, rules) {
    if (!rules || !rules.length) return [];
    return findMatchesPrepared(prepareText(text), rules);
  }

  function findBlockedRulePrepared(prepared, compiledBlocked) {
    const matches = findMatchesPrepared(prepared, compiledBlocked);
    if (!matches.length) return null;
    matches.sort((a, b) => a.start - b.start || (b.rule.norm.length - a.rule.norm.length));
    return matches[0];
  }

  function findBlockedRule(text, compiledBlocked) {
    if (!compiledBlocked || !compiledBlocked.length) return null;
    return findBlockedRulePrepared(prepareText(text), compiledBlocked);
  }

  // ---- Case-preserving replacement ----------------------------------------

  function applyCase(matched, replacement) {
    const letters = String(matched || "").replace(/[^\p{L}]/gu, "");
    if (!letters) return replacement;
    const upper = letters.toUpperCase();
    const lower = letters.toLowerCase();
    if (letters.length > 1 && letters === upper && letters !== lower) {
      return replacement.toUpperCase();
    }
    if (letters[0] === upper[0] && letters.slice(1) === lower.slice(1)) {
      return replacement.charAt(0).toUpperCase() + replacement.slice(1);
    }
    return replacement;
  }

  // Replacement selection happens after overlap resolution (longest/earliest/
  // rule order), so probability and Every-N only see eligible applied
  // occurrences. options: { seed?, counters? }. When counters is a Map,
  // Every-N counters are updated for each eligible occurrence (even when that
  // occurrence is not replaced); chance rules never touch counters.
  function replaceWithRulesPrepared(prepared, compiledReplacements, options = {}) {
    const source = prepared.source;
    const matches = findMatchesPrepared(prepared, compiledReplacements);
    if (!matches.length) {
      return { text: source, changes: [], conflicts: [] };
    }
    const seed = resolveSeed(options);
    // Longest source first, then earliest, then rule order.
    matches.sort((a, b) =>
      a.start - b.start ||
      (b.end - b.start) - (a.end - a.start) ||
      (b.rule.norm.length - a.rule.norm.length) ||
      (a.rule.order - b.rule.order)
    );
    const eligible = [];
    const conflicts = [];
    let lastEnd = -1;
    for (const match of matches) {
      if (match.start < lastEnd) {
        const previous = eligible[eligible.length - 1];
        if (previous && previous.start === match.start && previous.end === match.end &&
            previous.rule.to !== match.rule.to) {
          conflicts.push({
            text: source.slice(match.start, match.end),
            kept: previous.rule.from,
            skipped: match.rule.from
          });
        }
        continue;
      }
      eligible.push(match);
      lastEnd = match.end;
    }
    const counterTarget = options && options.counters instanceof Map
      ? options.counters : null;
    const nextCounters = counterTarget ? new Map(counterTarget) : null;
    const occurrenceByRule = new Map();
    const changes = [];
    for (const match of eligible) {
      const rule = match.rule;
      const ruleKey = replacementRuleKey(rule);
      const occurrenceIndex = occurrenceByRule.get(ruleKey) || 0;
      occurrenceByRule.set(ruleKey, occurrenceIndex + 1);
      let replace = true;
      if (rule.mode === "every") {
        const total = (nextCounters ? (nextCounters.get(ruleKey) || 0) : 0) + 1;
        if (nextCounters) nextCounters.set(ruleKey, total);
        replace = total % rule.everyN === 0;
      } else if (rule.chance <= 0) {
        replace = false;
      } else if (rule.chance < 100) {
        replace = deterministicUnit(seed, ruleKey, occurrenceIndex) < rule.chance / 100;
      }
      if (replace) changes.push(match);
    }
    if (counterTarget && nextCounters && options.commit !== false) {
      counterTarget.clear();
      for (const [key, value] of nextCounters) counterTarget.set(key, value);
    }
    let output = source;
    const applied = [];
    for (let i = changes.length - 1; i >= 0; i -= 1) {
      const match = changes[i];
      const originalText = output.slice(match.start, match.end);
      const replacement = applyCase(originalText, match.rule.to);
      output = output.slice(0, match.start) + replacement + output.slice(match.end);
      applied.unshift({
        start: match.start,
        end: match.end,
        original: source.slice(match.start, match.end),
        replacement,
        from: match.rule.from,
        to: match.rule.to
      });
    }
    return { text: output, changes: applied, conflicts };
  }

  function replaceWithRules(text, compiledReplacements, options = {}) {
    if (!compiledReplacements || !compiledReplacements.length) {
      const source = String(text == null ? "" : text);
      return { text: source, changes: [], conflicts: [] };
    }
    return replaceWithRulesPrepared(prepareText(text), compiledReplacements, options);
  }

  // ---- Word and character counting ----------------------------------------

  function wordPieces(text) {
    const source = String(text == null ? "" : text);
    const found = source.match(/\S+/gu);
    return found ? found : [];
  }

  function hasWordContent(value) {
    return /[\p{L}\p{N}]/u.test(String(value || ""));
  }

  // A word is a whitespace-separated token that contains at least one letter
  // or number. Hyphenated expressions count as one word; emoji-only tokens
  // and punctuation-only tokens are not words.
  function countWords(text) {
    let count = 0;
    for (const piece of wordPieces(text)) {
      if (hasWordContent(piece)) count += 1;
    }
    return count;
  }

  let segmenter = null;
  try {
    if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
      segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    }
  } catch { segmenter = null; }

  function graphemeLength(value) {
    const text = String(value || "");
    if (!text) return 0;
    if (segmenter) {
      let count = 0;
      for (const _item of segmenter.segment(text)) count += 1;
      return count;
    }
    return Array.from(text).length;
  }

  // Surrounding punctuation and symbols are stripped. Hyphens split a
  // hyphenated expression into checked components.
  function wordSegments(text) {
    const segments = [];
    for (const piece of wordPieces(text)) {
      const parts = piece.split(/[-\u2010-\u2015\u2212]/u);
      for (const part of parts) {
        const cleaned = part
          .replace(/^[^\p{L}\p{N}\p{M}]+/u, "")
          .replace(/[^\p{L}\p{N}\p{M}]+$/u, "");
        if (cleaned && hasWordContent(cleaned)) segments.push(cleaned);
      }
    }
    return segments;
  }

  function maxWordLength(text) {
    let max = 0;
    for (const segment of wordSegments(text)) {
      const length = graphemeLength(segment);
      if (length > max) max = length;
    }
    return max;
  }

  // Word count and maximum word length in one scan of the text. The result
  // matches countWords() and maxWordLength() called separately.
  function wordStats(text) {
    let words = 0;
    let maxLength = 0;
    for (const piece of wordPieces(text)) {
      if (!hasWordContent(piece)) continue;
      words += 1;
      for (const part of piece.split(/[-\u2010-\u2015\u2212]/u)) {
        const cleaned = part
          .replace(/^[^\p{L}\p{N}\p{M}]+/u, "")
          .replace(/[^\p{L}\p{N}\p{M}]+$/u, "");
        if (cleaned && hasWordContent(cleaned)) {
          const length = graphemeLength(cleaned);
          if (length > maxLength) maxLength = length;
        }
      }
    }
    return { words, maxWordLength: maxLength };
  }

  // ---- Shouting ------------------------------------------------------------

  function shoutingStats(text, thresholdPercent) {
    const threshold = Number.isFinite(thresholdPercent)
      ? thresholdPercent : DEFAULT_SHOUTING_THRESHOLD;
    const { tokens } = tokenize(text);
    let totalLetters = 0;
    let upperLetters = 0;
    let countedWords = 0;
    for (const token of tokens) {
      const letters = token.raw.match(/\p{L}/gu);
      if (!letters || !letters.length) continue;
      let upperCount = 0;
      for (const ch of letters) {
        if (ch === ch.toUpperCase() && ch !== ch.toLowerCase()) upperCount += 1;
      }
      // Ignore short acronyms like UK, ID or OK.
      if (upperCount === letters.length && letters.length <= 3) continue;
      totalLetters += letters.length;
      upperLetters += upperCount;
      countedWords += 1;
    }
    const ratio = totalLetters > 0 ? (upperLetters / totalLetters) * 100 : 0;
    return {
      threshold,
      totalLetters,
      upperLetters,
      ratio,
      countedWords,
      shouting: totalLetters >= 4 && upperLetters >= 3 && ratio >= threshold
    };
  }

  function isShouting(text, thresholdPercent) {
    return shoutingStats(text, thresholdPercent).shouting;
  }

  // ---- Feedback wording ----------------------------------------------------

  function feedbackFor(reason, playerName, value) {
    const name = String(playerName || "Puppet");
    if (reason === "blocked-word") {
      return name + " tried to use a word forbidden by their Puppeteer.";
    }
    if (reason === "shouting") {
      return name + "'s Puppeteer forbids shouting.";
    }
    if (reason === "maxWords") {
      return name + "'s Puppeteer forbids messages longer than " + value + " words.";
    }
    if (reason === "minWords") {
      return name + "'s Puppeteer requires messages to contain at least " + value + " words.";
    }
    if (reason === "maxCharsPerWord") {
      return name + "'s Puppeteer forbids words longer than " + value + " characters.";
    }
    return name + "'s Puppeteer forbids that message.";
  }

  // ---- Forced speech validation -------------------------------------------

  function validateForcedMessage(input, maxLength) {
    if (typeof input !== "string") {
      return { ok: false, code: "INVALID_MESSAGE", error: "The message must be text." };
    }
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(input)) {
      return { ok: false, code: "INVALID_MESSAGE", error: "The message contains unsupported control characters." };
    }
    const text = input.replace(/[\r\n\t]+/g, " ").replace(/\s+/gu, " ").trim();
    if (!text) {
      return { ok: false, code: "INVALID_MESSAGE", error: "The message cannot be empty." };
    }
    if (/^[\/.!\*\(\[]/u.test(text) || /^[(（]/u.test(text)) {
      return {
        ok: false,
        code: "UNSUPPORTED_SYNTAX",
        error: "Forced Speech sends ordinary room chat only. Commands, emotes and OOC syntax are not allowed."
      };
    }
    const limit = Number.isSafeInteger(maxLength) && maxLength > 0
      ? maxLength : LIMITS.DEFAULT_CHAT_LENGTH;
    if (text.length > limit) {
      return {
        ok: false,
        code: "MESSAGE_TOO_LONG",
        error: "The message cannot exceed " + limit + " characters."
      };
    }
    return { ok: true, text };
  }

  // ---- Speech presets ------------------------------------------------------
  // Deterministic linguistic presets: tokenise, protect non-speech tokens,
  // apply phrase/word dictionaries, then preset-specific phonetics, then
  // context-aware expressions. Every rule set is static and compiled once.

  const PRESET_INTENSITY_IDS = Object.freeze(["light", "medium", "strong", "extreme"]);
  const DEFAULT_PRESET_ANIMAL = "cow";
  const DEFAULT_PRESET_INTENSITY = "medium";
  const PRESET_LEVEL_INDEX = Object.freeze({ light: 0, medium: 1, strong: 2, extreme: 3 });
  const PRESET_RULE_LEVEL = Object.freeze({ l: 0, m: 1, s: 2, x: 3 });

  const PRESET_ANIMALS = Object.freeze([
    Object.freeze({ id: "baby", label: "Baby", tagline: "Soft and little", sample: "Hewwo~" }),
    Object.freeze({ id: "cat", label: "Cat", tagline: "Playful and curious", sample: "Nya~" }),
    Object.freeze({ id: "dog", label: "Dog", tagline: "Enthusiastic and friendly", sample: "Woof!" }),
    Object.freeze({ id: "cow", label: "Cow", tagline: "Gentle and relaxed", sample: "Moo~" }),
    Object.freeze({ id: "wolf", label: "Wolf", tagline: "Wild and confident", sample: "Awoo~" }),
    Object.freeze({ id: "fox", label: "Fox", tagline: "Mischievous and clever", sample: "Yip~" }),
    Object.freeze({ id: "mouse", label: "Mouse", tagline: "Tiny and shy", sample: "Squeak~" })
  ]);

  const PRESET_ANIMAL_IDS = Object.freeze(PRESET_ANIMALS.map(entry => entry.id));

  const PRESET_INTENSITIES = Object.freeze([
    Object.freeze({ id: "light", label: "Light", description: "Subtle word and sound changes. Most of the original wording stays easy to read." }),
    Object.freeze({ id: "medium", label: "Medium", description: "Clear speech-style word changes and expressions at natural points." }),
    Object.freeze({ id: "strong", label: "Strong", description: "Widespread pronunciation and vocabulary changes with frequent expressions." }),
    Object.freeze({ id: "extreme", label: "Extreme", description: "The fullest speech style with strong pronunciation changes, repeated expressions and playful wording." })
  ]);

  // Shared primitives ---------------------------------------------------------

  const PRESET_ABBREVIATIONS = /^(?:mr|mrs|ms|dr|prof|sr|jr|st|mt|vs|etc|inc|ltd|dept|fig|vol|approx)$/i;
  const PRESET_SCAN_RE = /(?:https?:\/\/|www\.)\S+|[\w.+-]+@[\w.-]+\.\w+|`[^`]*`|[@#][A-Za-z0-9_]+|\d[\d:.,/-]*\d|\d|[A-Za-z]+(?:['\u2019][A-Za-z]+)*|[^\x00-\x7F]+/g;
  const PRESET_ADJACENT = /[A-Za-z0-9_\p{L}]/u;
  const PRESET_LOWER_WORD = /^[a-z]+(?:['\u2019][a-z]+)*$/;
  const PRESET_TITLE_WORD = /^[A-Z][a-z]+(?:['\u2019][a-z]+)*$/;
  const PRESET_I_WORD = /^I(?:['\u2019][a-z]+)?$/;
  const PRESET_ACRONYM = /^[A-Z]{2,}$/;
  const PRESET_ASCII_WORD = /^[A-Za-z]+(?:['\u2019][A-Za-z]+)*$/;
  const PRESET_SOUND_WORDS = new Set([
    "woof", "wuff", "ruff", "arf", "bark", "nya", "nyan", "mew", "meow",
    "mrrp", "prr", "moo", "mmm", "awoo", "howl", "grr", "rrr", "yip",
    "yip-yip", "kya", "eep", "eek", "squeak", "sque"
  ]);
  const PRESET_ROOM_CONTENT = "PuppetClient";

  function isOrdinarySpeechChat(text) {
    const value = String(text == null ? "" : text).trim();
    if (!value) return false;
    if (value === PRESET_ROOM_CONTENT) return false;
    // Slash commands, whispers, emotes, dot commands, exclamation commands,
    // OOC and bracket syntax are not ordinary room chat.
    if (/^[\/.!\*$\(\[]/u.test(value)) return false;
    return true;
  }

  function presetHash(value) {
    return hashSeed(String(value));
  }

  function presetRoll(seed, salt, mod) {
    return ((presetHash(seed + "|" + salt) >>> 8) % mod);
  }

  function pickPresetSound(list, seed, salt, used) {
    if (!list || !list.length) return "";
    if (list.length === 1) return list[0];
    const start = presetHash(seed + "|" + salt) % list.length;
    for (let offset = 0; offset < list.length; offset += 1) {
      const candidate = list[(start + offset) % list.length];
      if (!used.has(candidate)) {
        used.add(candidate);
        return candidate;
      }
    }
    return list[start];
  }

  function presetUrlEndAt(text, index) {
    const window = text.slice(index, index + 8).toLowerCase();
    let prefix = 0;
    if (window.startsWith("https://")) prefix = 8;
    else if (window.startsWith("http://")) prefix = 7;
    else if (window.startsWith("www.")) prefix = 4;
    if (!prefix) return index;
    if (index > 0 && /[A-Za-z0-9@._/-]/.test(text.charAt(index - 1))) return index;
    let cursor = index + prefix;
    while (cursor < text.length && !/\s/.test(text.charAt(cursor))) cursor += 1;
    return cursor;
  }

  function presetIsAbbreviation(source, dotIndex) {
    const match = /([A-Za-z][A-Za-z.]*)$/.exec(source.slice(0, dotIndex));
    if (!match) return false;
    const word = match[1];
    if (PRESET_ABBREVIATIONS.test(word)) return true;
    return /^[A-Z]$/.test(word);
  }

  function splitPresetSegments(source) {
    const segments = [];
    const length = source.length;
    let start = 0;
    let index = 0;
    const push = end => {
      if (end > start) segments.push(source.slice(start, end));
      start = end;
    };
    while (index < length) {
      const urlEnd = presetUrlEndAt(source, index);
      if (urlEnd > index) { index = urlEnd; continue; }
      const ch = source.charAt(index);
      if (ch === "\n" || ch === "\r") {
        if (index > start) { segments.push(source.slice(start, index)); start = index; }
        index += 1;
        continue;
      }
      if (ch === "." || ch === "!" || ch === "?") {
        let end = index + 1;
        while (end < length && /[.!?]/.test(source.charAt(end))) end += 1;
        while (end < length && /[)"'\]\u201d\u2019]/.test(source.charAt(end))) end += 1;
        if (end >= length || /\s/.test(source.charAt(end))) {
          if (ch === "." && !/\.{2,}/.test(source.slice(index, end)) &&
              presetIsAbbreviation(source, index)) {
            index = end;
            continue;
          }
          push(end);
          index = end;
          continue;
        }
        index = end;
        continue;
      }
      index += 1;
    }
    if (start < length) push(length);
    return segments;
  }

  function splitPresetSentence(raw) {
    let lead = "";
    let rest = raw;
    const leadMatch = /^\s+/.exec(rest);
    if (leadMatch) { lead = leadMatch[0]; rest = rest.slice(lead.length); }
    let trail = "";
    const trailMatch = /\s+$/.exec(rest);
    if (trailMatch) { trail = trailMatch[0]; rest = rest.slice(0, rest.length - trail.length); }
    const core = rest;
    let body = core;
    let terminal = "";
    if (core) {
      const terminalMatch = /[.!?\u2026]+[)"'\]\u201d\u2019]*$/u.exec(core);
      if (terminalMatch) {
        body = core.slice(0, terminalMatch.index);
        terminal = core.slice(terminalMatch.index);
      }
    }
    return { lead, core, trail, body, terminal };
  }

  function classifyPresetSentence(body, terminal) {
    const text = body.trim();
    const lower = text.toLowerCase();
    let words = 0;
    for (const piece of text.split(/\s+/u)) {
      if (piece && /[\p{L}\p{N}]/u.test(piece)) words += 1;
    }
    const startsQuestion = /^(?:who|what|where|when|why|how|do|does|did|can|could|will|would|should|is|are|was|were|am|have|has|may|might|shall)\b/i.test(text);
    const question = /^\?/u.test(terminal) || (startsQuestion && !/^!/u.test(terminal));
    const exclaim = /^!/u.test(terminal);
    const greeting = /^(?:hi|hiya|hello|hey|heya|greetings|good\s+(?:morning|afternoon|evening|night))\b/i.test(lower);
    const ack = words <= 3 && /^(?:yes|yeah|yep|yup|no|nope|nah|ok|okay|sure|thanks|thank\s+you|thx|mhm+|mm+|fine|alright|sorry|please|maybe|right|got\s+it)\b/i.test(lower);
    const uncertain = /\b(?:maybe|perhaps|i think|i guess|not sure|probably|um+|uh+|hmm+)\b/i.test(lower);
    return { words, question, exclaim, greeting, ack, uncertain };
  }

  function presetAdaptCase(replacement, token) {
    let text = String(replacement || "");
    if (!text) return text;
    if (token.raw.includes("\u2019") && text.includes("'")) {
      text = text.replace(/'/g, "\u2019");
    }
    if (token.style === "upper") return text.toUpperCase();
    if (token.style === "title" || token.style === "i") {
      return text.charAt(0).toUpperCase() + text.slice(1);
    }
    return text;
  }

  function tokenizePresetBody(body) {
    const tokens = [];
    PRESET_SCAN_RE.lastIndex = 0;
    let match;
    while ((match = PRESET_SCAN_RE.exec(body))) {
      const raw = match[0];
      const start = match.index;
      const end = start + raw.length;
      const before = start > 0 ? body.charAt(start - 1) : "";
      const after = end < body.length ? body.charAt(end) : "";
      const adjacent = (before && PRESET_ADJACENT.test(before)) ||
        (after && PRESET_ADJACENT.test(after));
      let style = "other";
      let protectedToken = false;
      let isWord = false;
      const first = raw.charAt(0);
      if (/^(?:https?:|www\.|[@#`]|[\w.+-]+@)/.test(raw)) {
        protectedToken = true;
      } else if (/^\d/.test(raw)) {
        protectedToken = true;
      } else if (!PRESET_ASCII_WORD.test(raw) && /[^\x00-\x7F]/.test(raw)) {
        protectedToken = true;
      } else if (/^[A-Za-z]/.test(raw)) {
        isWord = true;
        if (adjacent || /[\d_]/.test(raw)) {
          protectedToken = true;
        } else if (PRESET_I_WORD.test(raw)) {
          style = "i";
        } else if (PRESET_ACRONYM.test(raw)) {
          style = "upper";
        } else if (PRESET_LOWER_WORD.test(raw)) {
          style = "lower";
        } else if (PRESET_TITLE_WORD.test(raw)) {
          style = "title";
        } else {
          protectedToken = true;
          style = "mixed";
        }
        if (!protectedToken && style !== "i" && after === "." &&
            PRESET_ABBREVIATIONS.test(raw)) {
          protectedToken = true;
        }
      } else {
        protectedToken = true;
      }
      tokens.push({
        raw, start, end, isWord, protected: protectedToken, style,
        lower: raw.replace(/\u2019/g, "'").toLowerCase(),
        render: raw, skip: false
      });
    }
    return tokens;
  }

  // Preset-specific phonetic stages -------------------------------------------

  const RE_BABY_R = /r/g;
  const RE_BABY_L = /l/g;
  const RE_BABY_TH_END = /th$/;
  const RE_BABY_TH = /th/g;
  const RE_BABY_S_START = /^s(?!h)/;
  const RE_BABY_ING = /ing$/;

  function babyPhonetic(word, level) {
    let out = word.replace(RE_BABY_R, "w").replace(RE_BABY_L, "w");
    if (level >= 1) {
      out = out.replace(RE_BABY_TH_END, "f").replace(RE_BABY_TH, "d").replace(RE_BABY_S_START, "sh");
    }
    if (level >= 2) out = out.replace(RE_BABY_ING, "in");
    return out;
  }

  const RE_CAT_MA = /ma/g;
  const RE_CAT_NA = /na/g;
  const RE_CAT_VOWEL_START = /^[aeiou]/;
  const RE_CAT_NY = /^ny/;
  const RE_CAT_I = /^i(?:'|$)/;

  function catPhonetic(word, level) {
    if (!word.includes("'") && level >= 1 && RE_CAT_VOWEL_START.test(word) &&
        !RE_CAT_I.test(word) && !RE_CAT_NY.test(word)) {
      // Lingojam-style ny- prefix on vowel-initial words, growing in coverage:
      // Medium: 4+ letters, Strong: 2+ letters, Extreme: even single "a".
      const minLength = level >= 3 ? 1 : level === 2 ? 2 : 4;
      if (word.length >= minLength) return "ny" + word;
    }
    return word.replace(RE_CAT_MA, "mya").replace(RE_CAT_NA, "nya");
  }

  const RE_DOG_ING = /ing$/;
  const RE_DOG_FOR = /^for$/;
  const RE_DOG_ER_END = /er$/;
  const RE_DOG_OUGH = /ough/g;

  function dogPhonetic(word, level) {
    let out = word.replace(RE_DOG_ING, "in").replace(RE_DOG_FOR, "fur");
    if (level >= 1) out = out.replace(RE_DOG_ER_END, "ah");
    if (level >= 2) out = out.replace(RE_DOG_OUGH, "uff");
    return out;
  }

  const RE_COW_VOWEL = /[aeiou]/;
  const COW_STRETCH_LIMIT = [1, 2, 4, 8];

  function cowPhonetic(word, level, context) {
    const limit = COW_STRETCH_LIMIT[level];
    if (context.cowStretched >= limit) return word;
    if (!/^[a-z]+$/.test(word) || word.length < 4) return word;
    const match = RE_COW_VOWEL.exec(word);
    if (!match) return word;
    const vowel = match[0];
    if (word.includes(vowel + vowel + vowel)) return word;
    context.cowStretched += 1;
    return word.slice(0, match.index) + vowel + vowel + vowel + word.slice(match.index + 1);
  }

  const RE_WOLF_START_R = /^r/;
  const RE_WOLF_GR = /gr(?!r)/g;
  const RE_WOLF_OO = /oo/g;
  const RE_WOLF_END_R = /r$/;

  function wolfPhonetic(word, level) {
    let out = word;
    if (level >= 3) out = out.replace(RE_WOLF_START_R, "rrrr");
    else if (level >= 2) out = out.replace(RE_WOLF_START_R, "rrr");
    else if (level >= 0) out = out.replace(RE_WOLF_START_R, "rr");
    if (level >= 2) out = out.replace(RE_WOLF_GR, level >= 3 ? "grrr" : "grr");
    if (level >= 3) out = out.replace(RE_WOLF_OO, "ooooo").replace(RE_WOLF_END_R, "rrr");
    else if (level >= 2) out = out.replace(RE_WOLF_OO, "oooo").replace(RE_WOLF_END_R, "rrr");
    else if (level >= 1) out = out.replace(RE_WOLF_OO, "ooo").replace(RE_WOLF_END_R, "rr");
    return out;
  }

  const RE_FOX_ING = /ing$/;
  const RE_FOX_FOR = /^for$/;
  const RE_FOX_TO = /^to$/;
  const RE_FOX_IS = /^is$/;
  const RE_FOX_WAS = /^was$/;
  const RE_FOX_THIS = /^this$/;
  const RE_FOX_BECAUSE = /^because$/;
  const RE_FOX_S_END = /s$/;

  function foxPhonetic(word, level) {
    let out = word.replace(RE_FOX_ING, "in");
    if (level >= 1) {
      out = out.replace(RE_FOX_FOR, "fer").replace(RE_FOX_TO, "ta");
    }
    if (level >= 2) {
      out = out.replace(RE_FOX_IS, "iz").replace(RE_FOX_WAS, "waz")
        .replace(RE_FOX_THIS, "thiz").replace(RE_FOX_BECAUSE, "cuz");
    }
    if (level >= 3 && out.length >= 3 && !/ss$/.test(out) && !out.includes("'") &&
        RE_FOX_S_END.test(out) && !/^is$/.test(word) && !/^was$/.test(word) &&
        !/^this$/.test(word)) {
      out = out.slice(0, -1) + "z";
    }
    return out;
  }

  const RE_MOUSE_R = /r/g;
  const RE_MOUSE_ING = /ing$/;
  const RE_MOUSE_TH_END = /th$/;
  const RE_MOUSE_L = /l/g;

  function mousePhonetic(word, level) {
    let out = word.replace(RE_MOUSE_R, "w");
    if (level >= 1) out = out.replace(RE_MOUSE_ING, "in");
    if (level >= 2) out = out.replace(RE_MOUSE_TH_END, "f");
    if (level >= 3) out = out.replace(RE_MOUSE_L, "w");
    return out;
  }

  // Preset rule definitions ---------------------------------------------------

  const PRESET_DEFS = Object.freeze({
    baby: Object.freeze({
      phrases: [
        "l|thank you|tank yoo", "l|i love you|i wuv yoo", "l|good night|night-night",
        "m|going to|gonna", "m|want to|wanna", "m|don't know|dunno",
        "s|good morning|gud mowning", "m|good morning|gud morning"
      ],
      words: [
        "l|hello|hewwo", "l|hi|hii", "l|hey|hii", "l|sorry|sowwy", "l|thanks|tanks",
        "l|this|dis", "l|the|da", "l|you|yoo", "l|little|wittle", "l|love|wuv",
        "l|good|gud", "l|sleep|seep", "l|please|pwease", "l|yes|yesh", "l|is|ith",
        "l|are|aw", "l|am|amm", "l|don't|dun't", "l|do|doo",
        "m|that|dat", "m|with|wif", "m|what|wut", "m|when|wen", "m|where|wewe",
        "m|why|wy", "m|for|fow", "m|from|fwom", "m|friend|fwiend", "m|because|becuz",
        "m|okay|okie", "m|ok|okie", "m|mom|mama", "m|mommy|mama", "m|dad|dada",
        "m|daddy|dada", "m|milk|milkie", "m|play|pway", "m|pretty|pwetty", "m|want|wan",
        "s|tired|sweepy", "s|sleepy|sweepy", "s|hungry|hungy", "s|happy|happee",
        "s|sad|saddy", "s|scared|scawed", "s|baby|babby", "s|bed|beddy", "s|dog|doggy",
        "s|cat|kitty", "s|toy|toy-toy", "s|hug|huggie", "s|kiss|kissie", "s|cute|kyoot",
        "s|small|teeny", "s|eat|num-num",
        "x|hello|hewwo hewwo", "x|good|gud-gud", "x|love|wuv-wuv", "x|sleep|seep-seep",
        "x|okay|okie-dokie", "x|no|no-no", "x|dog|doggie", "x|please|pwease pwease",
        "x|yes|yesh yesh", "x|thanks|tanks tanks"
      ],
      phonetic: babyPhonetic,
      detect: /\b(?:hewwo|hii|sowwy|tanks?|tank yoo|dis|da|yoo|wittle|wuv|gud|seep|pwease|yesh|ith|aw|amm|dat|wif|wut|wen|wewe|fow|fwom|fwiend|becuz|okie|mama|dada|milkie|pway|pwetty|wan|wy|sweepy|hungy|happee|saddy|scawed|babby|beddy|doggy|doggie|kitty|toy-toy|huggie|kissie|kyoot|teeny|num-num|gonna|wanna|dunno|dun't|doo|no-no|night-night|okie-dokie|ba-ba|da-da|ma-ma|goo-goo|ga-ga|agu|guga|wee|ooh)\b/i,
      babble: ["ba-ba", "da-da", "ma-ma", "goo-goo", "ga-ga", "agu", "guga", "wee", "ooh"],
      babbleBudgets: [1, 2, 4, 8],
      sounds: null
    }),
    cat: Object.freeze({
      phrases: [
        "l|thank you|tank nyu", "l|good night|nyaight nyaight",
        "m|good morning|meowning", "m|goodbye|meowbye", "m|good bye|meowbye"
      ],
      words: [
        "l|hello|nyanayn", "l|hi|nyanayn", "l|hey|nyanayn", "l|you|nyu", "l|no|nyo",
        "l|the|nye", "l|what|meowhat", "l|how|meow", "l|now|maow", "l|night|nyight",
        "l|sorry|sowwy", "l|please|pwease", "l|okay|oki-doki", "l|ok|oki-doki",
        "l|happy|purr", "l|angry|hiss", "l|cute|kyute", "l|cat|nekyon", "l|can|nyan",
        "l|can't|nyan't", "l|me|mewn", "l|love|lurv",
        "m|not|mewot", "m|good|gud", "m|girl|gurl", "m|kid|kittyen", "m|kids|kittyens",
        "m|small|tinyi", "m|master|meowster", "m|mistress|meowstress", "m|mother|meowther",
        "m|hungry|wrrrao", "m|day|nayn", "m|month|meownth", "m|year|nyear",
        "m|perfect|puuurrfect", "m|stupid|snyupid", "m|enough|enyagh", "m|y'all|ny'all",
        "m|dying|nying", "m|died|nyied",
        "s|catgirl|nekyongurl", "s|catboy|nekyonboi", "s|child|kittyen", "s|children|kittyens",
        "s|fight|battle of the nyaa", "s|die|nyie", "s|pain|ouchy-nyaouchy",
        "x|hello|nyanayn nyanayn", "x|hi|nyanayn nyanayn", "x|you|nyu nyu", "x|love|lurv lurv"
      ],
      phonetic: catPhonetic,
      detect: /(?:\b(?:N(?:y+a+n*|y+a+)|M(?:e+w+|e+ow+|rr+p+)|P+r+)\s*[~!?]|\b(?:n(?:y+a+n*|y+a+)|m(?:e+w+|e+ow+|rr+p+)|p+r+)~|\bnyan!)/u,
      sounds: {
        open: ["Nya~", "Nyan~", "Mew~", "Mrrp~"],
        openStrong: ["Nyaaa~", "Nyaa~", "Mrrp~", "Nyan~"],
        openExtreme: ["Nya nya~", "Nyan nyan~", "Nyaaa~ mew~", "Mrrp~ nya~"],
        end: ["Nya~", "Mew~", "Mrrp~", "Nyan~", "Prr~"],
        endStrong: ["Nyan~", "Mew~", "Mrrp~", "Nya~"],
        endExtreme: ["Mew~ mrrp~ nyan~", "Nya nya~ mew~", "Nyaaa~ prr~ mew~", "Mrrp~ mew~ nyan~"],
        question: ["Nyan?", "Mew?", "Mrrp?", "Nya?"],
        excited: ["Nyan nyan!", "Nyaaa!", "Mew!", "Nyan~!"],
        soft: ["mew~", "mrrp~", "prr~"],
        light: ["Nya~", "Mew~", "Nyan~"]
      },
      budgets: [1, 4, 8, 14]
    }),
    dog: Object.freeze({
      phrases: [
        "l|thank you|thank ya", "m|going to|gonna", "m|want to|wanna",
        "m|don't know|dunno", "m|good morning|gud mornin", "m|good night|nighty night"
      ],
      words: [
        "l|hello|henlo", "l|hi|henlo", "l|hey|henlo", "l|you|ya", "l|your|yur",
        "l|you're|yur", "l|please|plez", "l|no|nope", "l|yes|yep", "l|what|wut",
        "l|sleep|snooze", "l|cute|pawsome", "l|thanks|thank ya",
        "m|friend|pup", "m|friends|pups", "m|dog|pup", "m|puppy|pup", "m|good|gud",
        "m|very|heckin", "m|really|heckin", "m|okay|okey", "m|ok|okey",
        "m|food|noms", "m|eat|nom", "m|because|cuz", "m|human|hooman", "m|walk|walkies",
        "m|ball|ballie", "m|doing|doin", "m|going|goin",
        "s|play|playtime", "s|tired|pooped", "s|small|smol", "s|big|big ol'",
        "s|doggo|pup", "s|doggy|pup", "s|something|somethin", "s|nothing|nothin",
        "x|hello|henlo pup", "x|hi|henlo pup", "x|friend|best pup", "x|yes|yep yep",
        "x|no|nope nope", "x|very|heckin", "x|really|heckin"
      ],
      phonetic: dogPhonetic,
      detect: /(?:\b(?:Woof|Wuff|Ruff|Arf|Bark)(?:\s+(?:woof|wuff|ruff|arf|bark))*\s*[!?]|\b(?:WOOF|RUFF|ARF)(?:\s+(?:WOOF|RUFF|ARF|woof))?[!?]|\b(?:woof|wuff)~)/,
      sounds: {
        open: ["Woof!", "Wuff!", "Arf!", "Ruff!"],
        openStrong: ["Ruff!", "Woof!", "Arf!", "Wuff!"],
        openExtreme: ["WOOF!", "RUFF!", "ARF ARF!", "WOOF WOOF!"],
        end: ["Woof!", "Wuff!", "Arf!", "Bark!"],
        endStrong: ["Woof woof!", "Ruff ruff!", "Arf arf!", "Bark bark!"],
        endExtreme: ["Arf arf!", "Woof woof woof!", "Ruff ruff!", "Bark bark woof!"],
        question: ["Woof?", "Wuff?", "Ruff?", "Arf?"],
        excited: ["Woof woof!", "Bark bark!", "Arf arf!", "Ruff!"],
        soft: ["woof~", "wuff~"],
        light: ["Woof!", "Wuff!", "Arf!"]
      },
      budgets: [1, 4, 8, 14]
    }),
    cow: Object.freeze({
      phrases: [
        "l|thank you|thank moo", "m|good morning|moo morning", "m|good night|sweet moo-night",
        "m|going to|gonna", "m|want to|wanna", "m|don't know|dunno"
      ],
      words: [
        "l|hello|mooo", "l|hi|moo", "l|hey|moo", "l|yes|mhmm", "l|no|mm-mm",
        "l|okay|mmkay", "l|ok|mmkay", "l|thanks|thank moo",
        "m|eat|graze", "m|food|grass", "m|friend|herdmate", "m|friends|herdmates",
        "m|morning|moo morning", "m|tired|weary", "m|walk|wander", "m|home|pasture",
        "s|happy|content", "s|meal|grazing", "s|field|pasture", "s|rest|laze",
        "s|slow|easygoing", "s|drink|sip", "s|love|adore",
        "x|hello|mooo mooo", "x|hi|mooo mooo", "x|thanks|thank moo moo",
        "x|yes|mhmm mhmm", "x|no|mm-mm mm-mm", "x|okay|mmkay mmkay"
      ],
      phonetic: cowPhonetic,
      detect: /\b(?:[Mm]{2,}[Oo]*|[Mm][Oo]{2,})\s*[~!?]|\bM+o{2,}(?=$|[\s,.!?;:])|\b(?:mmkay|mhmm|mm-mm|thank moo)\b/,
      sounds: {
        open: ["Moo~", "Mmm~", "Mooo~", "Mmmmoo~"],
        openStrong: ["Mmmmoo~", "Moooo~", "Mmmoo~"],
        openExtreme: ["Moooo~", "Mmmmmoo~", "Mmmoo moo~"],
        end: ["Moo~", "Mmm~", "Mooo~"],
        endStrong: ["Moo~", "Mmm~", "Mooo~"],
        endExtreme: ["Mmm~ moo moo~", "Moo moo~", "Mmmm~ moo~"],
        question: ["Moo?", "Mmm?", "Moo~?"],
        excited: ["Moo!", "Moo moo!", "Mooo!"],
        soft: ["mmm~", "moo~"],
        light: ["Moo~", "Mmm~", "Mooo~"]
      },
      budgets: [1, 4, 8, 12]
    }),
    wolf: Object.freeze({
      phrases: [
        "l|thank you|thank ye", "m|good night|good moon-night", "m|good morning|first light",
        "m|going to|bound to", "m|want to|seek to"
      ],
      words: [
        "l|hello|awoo", "l|hi|awoo", "l|hey|awoo", "l|you|ye", "l|your|yer",
        "l|know|ken", "l|no|nay", "l|wait|bide", "l|really|truly", "l|sleep|slumber",
        "l|thanks|thank ye",
        "m|friend|packmate", "m|friends|pack", "m|human|twolegs", "m|okay|fine",
        "m|yes|aye", "m|want|seek", "m|going|bound", "m|night|moon-night",
        "m|love|cherish", "m|group|pack", "m|home|den", "m|house|den",
        "s|leader|alpha", "s|hungry|famished", "s|tired|weary", "s|family|pack",
        "x|hello|awoo awoo", "x|hi|awoo awoo", "x|love|cherish", "x|friends|pack"
      ],
      phonetic: wolfPhonetic,
      detect: /(?:\b(?:A(?:wo+o*|WO+O*)|How+l+|Rr+|Gr+r*)\s*[~!?]|\b(?:a(?:wo+o*)|how+l+|r{2,}|gr+r*)\s*~)/,
      sounds: {
        open: ["Awoo~", "Awooo~", "Rrr~", "Grr~"],
        openStrong: ["Awooo~", "Rrrr~", "Grrr~", "Howl~"],
        openExtreme: ["AWOOOO~", "Awooo~ awoo~", "Rrrr~ awoo~", "Howl~ awoo~"],
        end: ["Awoo~", "Rrr~", "Grr~", "Howl~"],
        endStrong: ["Awoo~", "Rrr~", "Grr~", "Howl~"],
        endExtreme: ["Rrrr~ awoo awoo~", "Awoo awoo~", "Grr~ awooo~", "Howl~ awoo~"],
        question: ["Awoo?", "Rrr?", "Grr?", "Howl?"],
        excited: ["Awooo!", "Howl!", "Grr!", "Rrrr!"],
        soft: ["rrr~", "grr~", "awoo~"],
        light: ["Awoo~", "Rrr~", "Howl~"]
      },
      budgets: [1, 4, 8, 14]
    }),
    fox: Object.freeze({
      phrases: [
        "l|don't know|dunno", "l|thank you|thank ya", "m|good night|good night, hehe",
        "m|going to|gonna", "m|want to|wanna"
      ],
      words: [
        "l|hello|yip yip", "l|hi|yip", "l|hey|yip", "l|you|ya", "l|your|yer",
        "l|no|nah", "l|yes|yip", "l|please|pretty please", "l|cute|foxy",
        "l|really|awfully", "l|clever|sly", "l|smart|sly", "l|curious|snoopy",
        "l|okay|righto", "l|ok|righto", "l|thanks|thanks, hehe",
        "m|love|fancy", "m|come|scamper", "m|eat|snack",
        "m|food|snacks", "m|happy|delighted", "m|friend|accomplice",
        "s|plan|caper", "s|think|suss", "s|run|dash", "s|small|tiny",
        "x|hello|yip yip~", "x|hi|yip yip~", "x|yes|yip yip", "x|no|nah nah"
      ],
      phonetic: foxPhonetic,
      detect: /(?:\b(?:Y(?:i+p+|i+p+-i+p+)|K(?:y+a+)|E+e+p+)\s*[~!?]|\bH(?:e+he+)\s*[~?]|\b(?:y(?:i+p+|i+p+-i+p+)|k(?:y+a+)|e+e+p+)\s*[~!?]|\bhehe~)/,
      sounds: {
        open: ["Yip~", "Hehe~", "Kya~", "Yip-yip~"],
        openStrong: ["Hehe~", "Yip~", "Yip-yip~", "Kya~"],
        openExtreme: ["Yip yip~", "Hehe~ yip~", "Kya kya~", "Yip-yip yip~"],
        end: ["Yip~", "Yip-yip!", "Hehe~", "Kya~"],
        endStrong: ["Yip-yip!", "Hehe~", "Yip yip!", "Kya~"],
        endExtreme: ["Eep~ hehe~ yip!", "Yip yip~ eep!", "Hehe~ yip yip!", "Kya~ eep~ yip!"],
        question: ["Yip?", "Yip-yip?", "Kya?", "Hehe?"],
        excited: ["Yip-yip!", "Yip yip!", "Kya!", "Hehe~"],
        soft: ["yip~", "hehe~", "kya~"],
        light: ["Yip~", "Hehe~", "Kya~"]
      },
      budgets: [1, 4, 8, 14]
    }),
    mouse: Object.freeze({
      phrases: [
        "l|thank you|thankies ya", "m|good night|nighty night", "m|going to|gonna",
        "m|want to|wanna", "m|don't know|dunno"
      ],
      words: [
        "l|hello|eep hi", "l|hi|eep", "l|hey|eep", "l|you|y-you", "l|no|n-no",
        "l|please|p-please", "l|don't|d-don't", "l|what|w-what", "l|love|like-like",
        "l|thank|thankies", "l|thanks|thankies", "l|sleep|nap", "l|little|tiny",
        "l|small|tiny", "l|cute|cutesy", "l|eat|nibble", "l|food|nibbles",
        "l|snack|nibbles", "l|run|scurry", "l|say|squeak", "l|saying|squeaking",
        "l|said|squeaked", "l|scared|eepy", "l|afraid|eepy", "l|sorry|s-sorry",
        "m|want|w-want", "m|can|c-can", "m|could|c-could", "m|would|w-would",
        "m|okay|o-okay", "m|ok|o-okay", "m|yes|y-yes", "m|tiny|teeny",
        "m|friend|nestmate", "m|friends|nestmates", "m|tired|sleepy", "m|talk|squeak",
        "m|look|peek", "m|house|mouse hole",
        "s|sleep|nap", "s|hungry|peckish", "s|drink|sip", "s|hide|skitter",
        "s|come|skitter",
        "x|hello|eep eep", "x|hi|eep eep", "x|yes|y-yes", "x|no|n-no",
        "x|sleep|nap-nap", "x|want|w-want", "x|tiny|teeny-weeny"
      ],
      phonetic: mousePhonetic,
      detect: /\b(?:squ+e+a*k+|ee+k+|ee+p+|squ+e+)\s*[~!?]/i,
      sounds: {
        open: ["Squeak~", "Squeee~", "Eep~", "Squeak!"],
        openStrong: ["Squeak~", "Squeee~", "Squeeeak~", "Eep eep~"],
        openExtreme: ["Squeeeak~", "Squeak squeak~", "Squeak~ eep~", "Eeep~ squeak~"],
        end: ["Squeak~", "Eep~", "Eek!", "Squeak!"],
        endStrong: ["Eek!", "Squeak~", "Eep eep!", "Squee~"],
        endExtreme: ["Squeak eep!", "Squeak squeak!", "Eek eep!", "Squeeeak~ eek!"],
        question: ["Squeak?", "Eep?", "Eek?", "Squeak!?"],
        excited: ["Eek eep!", "Squeak squeak!", "Eeep!", "Eek!"],
        soft: ["squeak~", "eep~", "eek~"],
        light: ["Squeak~", "Eep~", "Squeee~"]
      },
      budgets: [1, 3, 7, 13]
    })
  });

  // Compile dictionaries and phrases once, cumulatively by intensity.
  const PRESET_RUNTIME = (() => {
    const runtime = {};
    const levels = ["light", "medium", "strong", "extreme"];
    for (const id of PRESET_ANIMAL_IDS) {
      const def = PRESET_DEFS[id];
      const words = levels.map(() => new Map());
      const phrases = levels.map(() => new Map());
      const parse = entry => {
        const parts = entry.split("|");
        return { min: PRESET_RULE_LEVEL[parts[0]], from: parts[1], to: parts[2] };
      };
      const wordRules = def.words.map(parse);
      const phraseRules = def.phrases.map(parse);
      for (let level = 0; level < levels.length; level += 1) {
        for (const rule of wordRules) {
          if (rule.min <= level) words[level].set(rule.from.replace(/\u2019/g, "'").toLowerCase(), rule.to);
        }
        for (const rule of phraseRules) {
          if (rule.min <= level) {
            phrases[level].set(rule.from.replace(/\s+/g, " ").toLowerCase(), rule.to);
          }
        }
      }
      const soundWords = new Set();
      if (def.sounds) {
        for (const list of Object.values(def.sounds)) {
          for (const sound of list) {
            const parts = String(sound).toLowerCase().replace(/[^a-z-]+/g, " ").split(/\s+/);
            for (const part of parts) if (part) soundWords.add(part);
          }
        }
      }
      runtime[id] = Object.freeze({ words, phrases, soundWords });
    }
    return Object.freeze(runtime);
  })();

  function presetSoundOnly(text, runtime) {
    const words = String(text).toLowerCase().replace(/[~!?.,]/g, " ").split(/\s+/).filter(Boolean);
    if (!words.length) return false;
    return words.every(word => runtime.soundWords.has(word) || PRESET_SOUND_WORDS.has(word) ||
      PRESET_SOUND_WORDS.has(word.replace(/([a-z])\1+/g, "$1")));
  }

  function presetAlreadyTransformed(text, animalKey, def) {
    if (!def.detect.test(text)) return false;
    if (animalKey === "baby") return true;
    // A natural leading exclamation ("Woof! I missed you.") is not generated
    // output. Generated multi-marker output has another marker later; Light
    // output only closes sentences at the end.
    const leading = /^(\s*)([^.!?]+[!?])\s+([\s\S]+)$/.exec(text);
    if (leading && presetSoundOnly(leading[2], PRESET_RUNTIME[animalKey]) &&
        !def.detect.test(leading[3])) {
      return false;
    }
    return true;
  }

  function isPresetAnimal(value) {
    return typeof value === "string" && PRESET_ANIMAL_IDS.includes(value);
  }

  function isPresetIntensity(value) {
    return typeof value === "string" && PRESET_INTENSITY_IDS.includes(value);
  }

  function defaultPresets() {
    return { enabled: false, animal: DEFAULT_PRESET_ANIMAL, intensity: DEFAULT_PRESET_INTENSITY };
  }

  function sanitisePresets(value) {
    const base = defaultPresets();
    if (!isObject(value)) return base;
    if (typeof value.enabled === "boolean") base.enabled = value.enabled;
    if (isPresetAnimal(value.animal)) base.animal = value.animal;
    if (isPresetIntensity(value.intensity)) base.intensity = value.intensity;
    return base;
  }

  // Translate one sentence body (no terminal punctuation) through the
  // protected-token tokenizer, phrase/word dictionaries, then phonetics.
  function translatePresetBody(body, animalId, level, context) {
    const tokens = tokenizePresetBody(body);
    let hasWord = false;
    for (const token of tokens) if (token.isWord) { hasWord = true; break; }
    if (!hasWord) return { text: body, changed: false, hasWord: false };
    const runtime = PRESET_RUNTIME[animalId];
    const words = runtime.words[level];
    const phrases = runtime.phrases[level];
    const def = PRESET_DEFS[animalId];
    let changed = false;

    // Phrase pass: adjacent non-protected word tokens separated by whitespace.
    for (let i = 0; i < tokens.length; i += 1) {
      const first = tokens[i];
      if (!first.isWord || first.protected || first.skip) continue;
      for (let count = 3; count >= 2; count -= 1) {
        if (i + count > tokens.length) continue;
        let valid = true;
        let gapOk = true;
        let last = first;
        const parts = [];
        for (let j = 0; j < count; j += 1) {
          const token = tokens[i + j];
          if (!token.isWord || token.protected || token.skip) { valid = false; break; }
          if (j > 0 && !/^\s+$/.test(body.slice(last.end, token.start))) { gapOk = false; break; }
          parts.push(token.lower);
          last = token;
        }
        if (!valid || !gapOk) continue;
        const phrase = phrases.get(parts.join(" "));
        if (phrase === undefined) continue;
        first.render = presetAdaptCase(phrase, first);
        first.end = last.end;
        first.fixed = true;
        for (let j = 1; j < count; j += 1) tokens[i + j].skip = true;
        changed = true;
        break;
      }
    }

    // Word and phonetic pass.
    for (const token of tokens) {
      if (!token.isWord || token.skip || token.fixed) continue;
      if (token.protected) continue;
      const replacement = words.get(token.lower);
      if (replacement !== undefined) {
        token.render = presetAdaptCase(replacement, token);
        if (token.render !== token.raw) changed = true;
        continue;
      }
      if (token.style !== "lower") continue; // protect Title-case names and I-forms
      const phonetic = def.phonetic(token.lower, level, context);
      if (phonetic && phonetic !== token.lower) {
        token.render = phonetic;
        changed = true;
      }
    }

    let out = "";
    let last = 0;
    for (const token of tokens) {
      if (token.skip) continue;
      out += body.slice(last, token.start) + token.render;
      last = token.end;
    }
    out += body.slice(last);
    return { text: out, changed, hasWord: true };
  }

  function presetCloseSentence(text, close) {
    if (!close) return text;
    if (/[.!?\u2026][)"'\]\u201d\u2019]*$/u.test(text)) return text + " " + close;
    if (/[,;:]$/.test(text)) return text + " " + close;
    return text + ", " + close;
  }

  function styleAnimalSentence(items, def, level, seed) {
    const sounds = def.sounds;
    const budgets = def.budgets;
    let budget = budgets[level];
    const used = new Set();
    let soundsAdded = 0;
    const total = items.filter(item => item.hasWord).length;
    let index = 0;

    for (const item of items) {
      if (!item.hasWord) continue;
      const kind = item.kind;
      const last = index === total - 1;
      let open = "";
      let close = "";
      if (level === 0) {
        if (index === 0 && budget > 0) {
          close = pickPresetSound(sounds.light, seed, "light", used);
          if (close) { budget -= 1; soundsAdded += 1; }
        }
      } else {
        if (budget > 0 && (level >= 2 || index === 0)) {
          const openList = level >= 3 ? (sounds.openExtreme || sounds.openStrong || sounds.open)
            : level === 2 ? (sounds.openStrong || sounds.open) : sounds.open;
          open = pickPresetSound(openList, seed, "s" + index + ":open", used);
          if (open) { budget -= 1; soundsAdded += 1; }
        }
        const wantsClose = kind.question || kind.exclaim || kind.greeting || kind.ack ||
          kind.uncertain || last || index > 0 || level >= 2;
        if (wantsClose && budget > 0) {
          let list;
          if (kind.question) list = sounds.question;
          else if (kind.exclaim || kind.greeting) list = sounds.excited;
          else if (kind.uncertain && !kind.ack) list = sounds.soft;
          else if (level >= 3) list = sounds.endExtreme || sounds.endStrong || sounds.end;
          else if (level === 2) list = sounds.endStrong || sounds.end;
          else list = sounds.end;
          close = pickPresetSound(list, seed, "s" + index + ":close", used);
          if (close) { budget -= 1; soundsAdded += 1; }
        }
      }
      item.open = open;
      item.close = close;
      index += 1;
    }

    // Extreme upgrades a single sentence with one extra expressive sound.
    if (level >= 3 && total === 1 && budget > 0) {
      const only = items.find(item => item.hasWord);
      if (only) {
        const extra = pickPresetSound(sounds.endExtreme || sounds.end, seed, "extra", used);
        if (extra) {
          only.close = only.close ? only.close + " " + extra : extra;
          budget -= 1;
          soundsAdded += 1;
        }
      }
    }

    // Never leave a transformable message without its vocal signature.
    if (soundsAdded === 0) {
      const first = items.find(item => item.hasWord);
      if (first) {
        const fallback = pickPresetSound(sounds.light, seed, "fallback", used);
        first.close = fallback;
        soundsAdded = 1;
      }
    }
    return soundsAdded;
  }

  function styleBabySentence(items, def, level, seed, lexicalChanged) {
    const total = items.filter(item => item.hasWord).length;
    if (!total) return 0;
    const budgets = def.babbleBudgets;
    let budget = budgets[level];
    const used = new Set();
    let added = 0;
    let index = 0;

    const addClose = (item, salt) => {
      if (budget <= 0) return;
      const babble = pickPresetSound(def.babble, seed, salt, used);
      if (!babble) return;
      const styled = (level >= 2 && presetHash(seed + "|" + salt + "|p") % 3 === 0)
        ? babble + "!" : babble + "~";
      item.close = item.close ? item.close + " " + styled : styled;
      budget -= 1;
      added += 1;
    };
    const addOpen = (item, salt) => {
      if (budget <= 0) return;
      const babble = pickPresetSound(def.babble, seed, salt, used);
      if (!babble) return;
      item.open = babble + "~";
      budget -= 1;
      added += 1;
    };

    for (const item of items) {
      if (!item.hasWord) continue;
      const kind = item.kind;
      const salt = "s" + index;
      if (level === 0) {
        // Very occasional at Light; always add one when nothing else changed.
        if (index === 0 && (lexicalChanged === 0 || presetRoll(seed, "l0", 5) === 0)) {
          addClose(item, salt + ":l");
        }
      } else if (level === 1) {
        if (budget > 0 && (kind.greeting || kind.question || kind.exclaim || kind.ack ||
            kind.uncertain)) {
          addClose(item, salt + ":m");
        } else if (budget > 0 && kind.words >= 4 && presetRoll(seed, salt + ":m", 2) === 0) {
          addClose(item, salt + ":m");
        }
      } else if (level === 2) {
        if (index === 0) addOpen(item, salt + ":so");
        if (budget > 0 && (kind.greeting || kind.question || kind.exclaim || kind.ack ||
            kind.uncertain || kind.words >= 3) && presetRoll(seed, salt + ":s", 3) !== 0) {
          addClose(item, salt + ":s");
        }
      } else {
        // Extreme gives every sentence an opening and closing babble while
        // the budget lasts, then extra babble on longer sentences.
        addOpen(item, salt + ":xo");
        addClose(item, salt + ":xc");
        if (budget > 0 && (kind.words >= 5 || kind.greeting || kind.exclaim ||
            kind.question || total === 1)) {
          addClose(item, salt + ":xe");
        }
      }
      index += 1;
    }
    // Only a message with no lexical change gets a mandatory gentle babble;
    // otherwise Light and Medium stay occasional.
    if (added === 0 && lexicalChanged === 0) {
      const first = items.find(item => item.hasWord);
      if (first) addClose(first, "fallback");
      if (added === 0) first.close = def.babble[0] + "~";
    }
    return added;
  }

  function applyPresetTransform(source, animalId, intensityId, options) {
    const text = String(source == null ? "" : source);
    if (!text || !text.trim()) return text;
    if (!isOrdinarySpeechChat(text)) return text;
    const animalKey = isPresetAnimal(animalId) ? animalId : DEFAULT_PRESET_ANIMAL;
    const levelKey = isPresetIntensity(intensityId) ? intensityId : DEFAULT_PRESET_INTENSITY;
    const level = PRESET_LEVEL_INDEX[levelKey];
    const def = PRESET_DEFS[animalKey];
    if (presetAlreadyTransformed(text, animalKey, def)) return text;
    const segments = splitPresetSegments(text);
    const items = segments.map(raw => {
      const parts = splitPresetSentence(raw);
      if (!parts.core || !hasWordContent(parts.core)) return { raw, hasWord: false };
      return {
        raw,
        hasWord: true,
        lead: parts.lead,
        body: parts.body,
        terminal: parts.terminal,
        trail: parts.trail,
        kind: classifyPresetSentence(parts.body, parts.terminal)
      };
    });
    let sentenceCount = 0;
    for (const item of items) if (item.hasWord) sentenceCount += 1;
    if (!sentenceCount) return text;
    const explicitSeed = typeof options === "string" && options
      ? options
      : isObject(options) && typeof options.seed === "string" && options.seed
        ? options.seed : null;
    const seed = explicitSeed || ("text:" + text);
    const context = { cowStretched: 0 };
    let lexicalChanged = 0;
    for (const item of items) {
      if (!item.hasWord) continue;
      const result = translatePresetBody(item.body, animalKey, level, context);
      item.body = result.text;
      item.hasWord = result.hasWord;
      if (result.changed) lexicalChanged += 1;
    }
    const translated = items.filter(item => item.hasWord).length;
    if (!translated) return text;
    if (animalKey === "baby") {
      styleBabySentence(items, def, level, seed, lexicalChanged);
    } else {
      styleAnimalSentence(items, def, level, seed);
    }
    const output = items.map(item => {
      if (!item.hasWord) return item.raw;
      let sentence = item.body + item.terminal;
      if (item.close) sentence = presetCloseSentence(sentence, item.close);
      if (item.open) sentence = item.open + " " + sentence;
      return item.lead + sentence + item.trail;
    });
    let result = output.join("");
    // Baby outputs that only changed through phonetics still need a detected
    // baby marker so repeated processing can never add more babble.
    if (animalKey === "baby" && result !== text && !def.detect.test(result)) {
      result = presetCloseSentence(result, def.babble[0] + "~");
    }
    return result;
  }

  function applySpeechPreset(text, presets, options) {
    const source = String(text == null ? "" : text);
    const preset = sanitisePresets(presets);
    if (!preset.enabled) return source;
    return applyPresetTransform(source, preset.animal, preset.intensity, options);
  }

  function previewSpeechPreset(text, animal, intensity) {
    return applyPresetTransform(
      String(text == null ? "" : text),
      isPresetAnimal(animal) ? animal : DEFAULT_PRESET_ANIMAL,
      isPresetIntensity(intensity) ? intensity : DEFAULT_PRESET_INTENSITY,
      null
    );
  }

  // ---- Compiled engine -----------------------------------------------------

  function createEngine(rawConfig) {
    const config = sanitiseConfig(rawConfig);
    // Disabling Speech Controls stops enforcement but preserves every saved
    // rule in config; re-enabling recompiles the unchanged config.
    const active = config.enabled !== false;
    const presetsActive = active && config.presets.enabled === true;
    const blocked = active ? compileRules(config.blockedWords) : [];
    const replacements = active ? compileReplacements(config.replacements) : [];
    // Every-N counters are only touched when at least one replacement uses
    // that mode; other configs skip the per-message Map snapshots entirely.
    const tracksCounters = replacements.some(rule => rule.mode === "every");
    // Bounded per-engine cache of tokenised/segmented message input. A new
    // engine is created whenever settings change, so stale rules can never be
    // reused across configs or accounts.
    const PREPARED_CACHE_LIMIT = 16;
    const preparedCache = new Map();
    // Every-N counters are scoped to this Puppet engine instance and one rule.
    // They reset when a new config is applied/cleared, on Puppet cleanup or
    // reload, and when the tether reset recreates the runtime. Duplicate
    // Forced Speech operations return the cached result before reaching here.
    const counters = new Map();

    function getPrepared(text) {
      if (typeof text !== "string") return prepareText(text);
      const cached = preparedCache.get(text);
      if (cached) {
        preparedCache.delete(text);
        preparedCache.set(text, cached);
        return cached;
      }
      const prepared = prepareText(text);
      if (preparedCache.size >= PREPARED_CACHE_LIMIT) {
        preparedCache.delete(preparedCache.keys().next().value);
      }
      preparedCache.set(text, prepared);
      return prepared;
    }

    function applyReplacements(text, options = {}) {
      return replaceWithRulesPrepared(getPrepared(text), replacements, {
        seed: resolveSeed(options),
        counters: tracksCounters ? counters : null,
        commit: true
      });
    }

    function findBlocked(text) {
      if (!blocked.length) return null;
      return findBlockedRulePrepared(getPrepared(text), blocked);
    }

    function snapshotCounters() {
      return new Map(counters);
    }

    function restoreCounters(snapshot) {
      counters.clear();
      if (!(snapshot instanceof Map)) return;
      for (const [key, value] of snapshot) counters.set(key, value);
    }

    function evaluate(text, options = {}) {
      const source = String(text == null ? "" : text);
      const prepared = getPrepared(source);
      const savedCounters = tracksCounters ? new Map(counters) : null;
      const replaced = replaceWithRulesPrepared(prepared, replacements, {
        seed: resolveSeed(options),
        counters: tracksCounters ? counters : null,
        commit: true
      });
      const transformed = replaced.text;
      function restoreCounters() {
        if (!savedCounters) return;
        counters.clear();
        for (const [key, value] of savedCounters) counters.set(key, value);
      }
      const counts = wordStats(transformed);
      const base = {
        output: transformed,
        changes: replaced.changes,
        conflicts: replaced.conflicts,
        counts
      };
      const blockedMatch = blocked.length
        ? findBlockedRulePrepared(getPrepared(transformed), blocked) : null;
      if (blockedMatch) {
        restoreCounters();
        return {
          ...base, ok: false, reason: "blocked-word",
          value: blockedMatch.rule.raw, rule: blockedMatch.rule.raw
        };
      }
      if (active && config.shouting.enabled &&
          isShouting(transformed, config.shouting.threshold)) {
        restoreCounters();
        return { ...base, ok: false, reason: "shouting", value: config.shouting.threshold };
      }
      if (active && config.maxWords.enabled && counts.words > config.maxWords.value) {
        restoreCounters();
        return { ...base, ok: false, reason: "maxWords", value: config.maxWords.value };
      }
      if (active && config.minWords.enabled && counts.words < config.minWords.value) {
        restoreCounters();
        return { ...base, ok: false, reason: "minWords", value: config.minWords.value };
      }
      if (active && config.maxCharsPerWord.enabled &&
          counts.maxWordLength > config.maxCharsPerWord.value) {
        restoreCounters();
        return { ...base, ok: false, reason: "maxCharsPerWord", value: config.maxCharsPerWord.value };
      }
      if (presetsActive) {
        // config.presets is already sanitised and enabled here, so call the
        // internal transform directly to avoid a second sanitise per message.
        const presetSeed = typeof options === "string" && options
          ? options
          : isObject(options) && typeof options.seed === "string" && options.seed
            ? options.seed : null;
        const maxLength = isObject(options) &&
          Number.isSafeInteger(options.maxLength) && options.maxLength > 0
          ? options.maxLength : 0;
        let output = applyPresetTransform(
          transformed, config.presets.animal, config.presets.intensity, presetSeed);
        // Preset sounds are optional styling: never let them push the final
        // message past the platform chat limit. Keep the replaced text instead.
        if (maxLength && output.length > maxLength) output = transformed;
        return { ...base, output, ok: true, reason: null, value: null };
      }
      return { ...base, ok: true, reason: null, value: null };
    }

    return Object.freeze({
      config: clone(config),
      evaluate,
      applyReplacements,
      findBlocked,
      snapshotCounters,
      restoreCounters
    });
  }

  // Expose pure helpers used by both the executor and the control workspace.
  ROOT.PuppetClientSpeechRules = Object.freeze({
    LIMITS,
    DEFAULT_SHOUTING_THRESHOLD,
    REPLACEMENT_MODES,
    defaultConfig,
    validateConfig,
    sanitiseConfig,
    normaliseWord,
    normaliseText,
    collapseRepeats,
    tokenize,
    matchesNormalised,
    compileRules,
    compileReplacements,
    findMatches,
    findBlockedRule,
    replaceWithRules,
    applyCase,
    countWords,
    wordPieces,
    wordSegments,
    graphemeLength,
    maxWordLength,
    shoutingStats,
    isShouting,
    feedbackFor,
    validateForcedMessage,
    PRESET_ANIMALS,
    PRESET_INTENSITIES,
    isOrdinarySpeechChat,
    isPresetAnimal,
    isPresetIntensity,
    defaultPresets,
    sanitisePresets,
    applySpeechPreset,
    previewSpeechPreset,
    createEngine
  });

  console.info("[Puppet Client Speech Rules] Shared speech rule engine ready.");
})();
