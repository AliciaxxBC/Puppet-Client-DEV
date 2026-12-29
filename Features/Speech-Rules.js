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
            errors.push("Animal preset must be cow, cat, dog, wolf, fox or mouse.");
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

  const PRESET_ANIMAL_IDS = Object.freeze(["cow", "cat", "dog", "wolf", "fox", "mouse"]);
  const PRESET_INTENSITY_IDS = Object.freeze(["light", "medium", "strong", "extreme"]);
  const DEFAULT_PRESET_ANIMAL = "cow";
  const DEFAULT_PRESET_INTENSITY = "medium";

  const PRESET_ANIMALS = Object.freeze([
    Object.freeze({ id: "cow", label: "Cow", tagline: "Gentle and relaxed", sample: "Moo~" }),
    Object.freeze({ id: "cat", label: "Cat", tagline: "Playful and curious", sample: "Nya~" }),
    Object.freeze({ id: "dog", label: "Dog", tagline: "Enthusiastic and friendly", sample: "Woof!" }),
    Object.freeze({ id: "wolf", label: "Wolf", tagline: "Wild and confident", sample: "Awoo~" }),
    Object.freeze({ id: "fox", label: "Fox", tagline: "Mischievous and clever", sample: "Yip~" }),
    Object.freeze({ id: "mouse", label: "Mouse", tagline: "Tiny and shy", sample: "Squeak~" })
  ]);

  const PRESET_INTENSITIES = Object.freeze([
    Object.freeze({ id: "light", label: "Light", description: "Adds an occasional gentle sound. The message stays almost unchanged." }),
    Object.freeze({ id: "medium", label: "Medium", description: "Adds clear animal sounds at sentence starts and ends." }),
    Object.freeze({ id: "strong", label: "Strong", description: "Adds frequent sounds, expressive wording and occasional drawn-out words." }),
    Object.freeze({ id: "extreme", label: "Extreme", description: "Adds the fullest animal voice with repeated sounds and playful punctuation." })
  ]);

  const PRESET_DATA = Object.freeze({
    cow: Object.freeze({
      open: ["Moo~", "Mooo~", "Mmm~", "Moo"],
      strongOpen: ["Mmmmoo~", "Moooo~", "Mmmoo~"],
      extremeOpen: ["Moooo~", "Mmmmmoo~", "Mmmoo moo~"],
      end: ["Moo~", "Mmm~", "Mooo~", "Moo"],
      strongEnd: ["Moo~", "Mmm~", "Mooo~"],
      extremeEnd: ["Mmm~ moo moo~", "Moo moo~", "Mmmm~ moo~"],
      excited: ["Moo!", "Moo moo!", "Mooo!"],
      question: ["Moo?", "Mmm?", "Moo~?"],
      soft: ["mmm~", "moo~"],
      light: ["Moo~", "Mmm~", "Mooo~"],
      // Match generated vocalisations, not ordinary words like "mm" or "moo".
      detect: /\b(?:[Mm]{2,}[Oo]*|[Mm][Oo]{2,})\s*[~!?]|\bM+o{2,}(?=$|[\s,.!?;:])/,
      energetic: false,
      inlineQuestion: false
    }),
    cat: Object.freeze({
      open: ["Nya~", "Nyan~", "Mew~", "Mrrp~"],
      strongOpen: ["Nyaaa~", "Nyaa~", "Nyan~", "Mrrp~"],
      extremeOpen: ["Nya nya~", "Nyan nyan~", "Nyaaa~ mew~", "Mrrp~ nya~"],
      end: ["Nya~", "Mew~", "Mrrp~", "Prr~", "Nyan~"],
      strongEnd: ["Nya~", "Mew~", "Nyan~", "Mrrp~"],
      extremeEnd: ["Mew~ mrrp~ nyan!", "Nya nya~ mew~", "Mrrp~ mew~ nyan~", "Nyaaa~ prr~ mew~"],
      excited: ["Nya!", "Mew!", "Nyan nyan!", "Meow!"],
      question: ["Nyan?", "Mew?", "Mrrp?", "Nya?"],
      soft: ["mew~", "mrrp~", "meow~", "prr~"],
      light: ["Nya~", "Mew~", "Nyan~"],
      detect: /(?:\b(?:N(?:y+a+n*|y+a+)|M(?:e+w+|e+ow+|rr+p+)|P+r+)\s*[~!?]|\b(?:n(?:y+a+n*|y+a+)|m(?:e+w+|e+ow+|rr+p+)|p+r+)~|\bnyan!)/u,
      energetic: false,
      inlineQuestion: true
    }),
    dog: Object.freeze({
      open: ["Woof!", "Wuff!", "Arf!", "Ruff!"],
      strongOpen: ["Ruff!", "Woof!", "Arf!", "Wuff!"],
      extremeOpen: ["WOOF!", "RUFF!", "ARF ARF!", "WOOF WOOF!"],
      end: ["Woof!", "Wuff!", "Arf!", "Bark!"],
      strongEnd: ["Woof woof!", "Ruff ruff!", "Arf arf!", "Bark bark!"],
      extremeEnd: ["Arf arf!", "Woof woof woof!", "Ruff ruff!", "Bark bark woof!"],
      excited: ["Woof woof!", "Bark bark!", "Arf arf!", "Woof!"],
      question: ["Woof?", "Wuff?", "Ruff?", "Arf?"],
      soft: ["woof~", "wuff~"],
      light: ["Woof!", "Wuff!", "Arf!"],
      detect: /(?:\b(?:Woof|Wuff|Ruff|Arf|Bark)(?:\s+(?:woof|wuff|ruff|arf|bark))*\s*[!?]|\b(?:WOOF|RUFF|ARF)(?:\s+(?:WOOF|RUFF|ARF|woof))?[!?]|\b(?:woof|wuff)~)/,
      energetic: true,
      inlineQuestion: false
    }),
    wolf: Object.freeze({
      open: ["Awoo~", "Awooo~", "Rrr~", "Grr~"],
      strongOpen: ["Awooo~", "Awoo~", "Rrrr~", "Grrr~"],
      extremeOpen: ["AWOOOO~", "Awooo~ awoo~", "Rrrr~ awoo~"],
      end: ["Awoo~", "Rrr~", "Grr~", "Howl~"],
      strongEnd: ["Awoo~", "Rrr~", "Grr~", "Howl~"],
      extremeEnd: ["Rrrr~ awoo awoo~", "Awoo awoo~", "Grr~ awooo~", "Howl~ awoo~"],
      excited: ["Awoo!", "Howl!", "Grr!", "Rrrr!"],
      question: ["Awoo?", "Rrr?", "Grr?", "Howl?"],
      soft: ["rrr~", "grr~", "awoo~"],
      light: ["Awoo~", "Rrr~", "Howl~"],
      detect: /(?:\b(?:A(?:wo+o*|WO+O*)|How+l+|Rr+|Gr+r*)\s*[~!?]|\b(?:a(?:wo+o*)|how+l+|r{2,}|gr+r*)\s*~)/,
      energetic: true,
      inlineQuestion: false
    }),
    fox: Object.freeze({
      open: ["Yip~", "Hehe~", "Kya~", "Yip-yip~"],
      strongOpen: ["Hehe~", "Yip~", "Yip-yip~", "Kya~"],
      extremeOpen: ["Yip yip~", "Hehe~ yip~", "Kya kya~", "Yip-yip yip~"],
      end: ["Yip~", "Yip-yip!", "Hehe~", "Kya~"],
      strongEnd: ["Yip-yip!", "Hehe~", "Yip yip!", "Kya~"],
      extremeEnd: ["Eep~ hehe~ yip!", "Yip yip~ eep!", "Hehe~ yip yip!", "Kya~ eep~ yip!"],
      excited: ["Yip-yip!", "Yip yip!", "Hehe!", "Kya!"],
      question: ["Yip?", "Yip-yip?", "Kya?", "Hehe?"],
      soft: ["yip~", "hehe~", "kya~"],
      light: ["Yip~", "Hehe~", "Kya~"],
      detect: /(?:\b(?:Y(?:i+p+|i+p+-i+p+)|K(?:y+a+)|E+e+p+)\s*[~!?]|\bH(?:e+he+)\s*[~?]|\b(?:y(?:i+p+|i+p+-i+p+)|k(?:y+a+)|e+e+p+)\s*[~!?]|\bhehe~)/,
      energetic: true,
      inlineQuestion: true
    }),
    mouse: Object.freeze({
      open: ["Squeak~", "Squeee~", "Eek!", "Squeak!"],
      strongOpen: ["Squeak~", "Squeee~", "Squeeeak~", "Squeak!"],
      extremeOpen: ["Squeeeak~", "Squeak squeak~", "Squeak~ eep~", "Eeep~ squeak~"],
      end: ["Squeak~", "Eep~", "Eek!", "Squeak!"],
      strongEnd: ["Eek!", "Squeak~", "Eep eep!", "Squee~"],
      extremeEnd: ["Squeak eep!", "Squeak squeak!", "Eek eep!", "Squeeeak~ eek!"],
      excited: ["Eek!", "Squeak!", "Eep eep!", "Squeeeak!"],
      question: ["Squeak?", "Eek?", "Squee?", "Squeak!?"],
      soft: ["squeak~", "eep~", "eek~"],
      light: ["Squeak~", "Eek!", "Squeee~"],
      detect: /\b(?:squ+e+a*k+|ee+k+|ee+p+|squ+e+)\s*[~!?]/i,
      energetic: true,
      inlineQuestion: false
    })
  });

  const PRESET_LEVELS = Object.freeze({
    light: Object.freeze({ budget: 1 }),
    medium: Object.freeze({ budget: 6 }),
    strong: Object.freeze({ budget: 10 }),
    extreme: Object.freeze({ budget: 16 })
  });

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

  const PRESET_ABBREVIATIONS = /^(?:mr|mrs|ms|dr|prof|sr|jr|st|mt|vs|etc|inc|ltd|co|no|dept|fig|vol|approx|e\.g|i\.e|a\.m|p\.m)$/i;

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
        if (index > start) {
          segments.push(source.slice(start, index));
          start = index;
        }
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

  function presetUrlRanges(text) {
    const ranges = [];
    const pattern = /(?:https?:\/\/|www\.)\S+/gi;
    let match;
    while ((match = pattern.exec(text))) ranges.push([match.index, match.index + match[0].length]);
    return ranges;
  }

  function elongatePresetWord(word) {
    const match = /[aeiou]+/.exec(word);
    if (!match) return word;
    const vowel = match[0];
    // Keep digraphs and diphthongs intact: "friend" -> "frieend", not "frieind".
    const last = vowel.charAt(vowel.length - 1);
    const stretched = vowel.length === 1 ? vowel + vowel + vowel : vowel + last + last;
    return word.slice(0, match.index) + stretched + word.slice(match.index + vowel.length);
  }

  const PRESET_WORD_NEIGHBOUR = /[\p{L}\p{N}\p{M}_'\u2019@:.\/-]/u;

  function elongatePresetBody(body, seed, salt, maxCount) {
    if (!(maxCount > 0)) return body;
    const ranges = presetUrlRanges(body);
    const candidates = [];
    const pattern = /[A-Za-z]+/g;
    let match;
    while ((match = pattern.exec(body))) {
      const start = match.index;
      const end = start + match[0].length;
      const word = match[0];
      if (!/^[a-z]{4,}$/.test(word)) continue;
      if (!/[aeiou]/.test(word) || /(.)\1\1/.test(word)) continue;
      if (!body.slice(0, start).trim()) continue;
      if (ranges.some(range => start < range[1] && end > range[0])) continue;
      const before = start > 0 ? body.charAt(start - 1) : "";
      const after = end < body.length ? body.charAt(end) : "";
      // Unicode-aware boundaries: never stretch a word next to "café" or CJK text.
      if (before && PRESET_WORD_NEIGHBOUR.test(before)) continue;
      if (after && PRESET_WORD_NEIGHBOUR.test(after)) continue;
      candidates.push({ start, end, word });
    }
    if (!candidates.length) return body;
    const count = Math.min(maxCount, candidates.length);
    const chosen = new Set();
    for (let slot = 0; slot < count; slot += 1) {
      let index = hashSeed(seed + "|" + salt + "|" + slot) % candidates.length;
      let tries = 0;
      while (chosen.has(index) && tries < candidates.length) {
        index = (index + 1) % candidates.length;
        tries += 1;
      }
      if (!chosen.has(index)) chosen.add(index);
    }
    let out = body;
    const items = [...chosen].map(index => candidates[index]).sort((a, b) => b.start - a.start);
    for (const item of items) {
      out = out.slice(0, item.start) + elongatePresetWord(item.word) + out.slice(item.end);
    }
    return out;
  }

  function presetCommaIndex(body) {
    const ranges = presetUrlRanges(body);
    const pattern = /,\s+/g;
    let match;
    while ((match = pattern.exec(body))) {
      if (!body.slice(match.index + match[0].length).trim()) continue;
      if (ranges.some(range => match.index >= range[0] && match.index < range[1])) continue;
      return match.index;
    }
    return -1;
  }

  function insertPresetCommaSound(body, sound) {
    const index = presetCommaIndex(body);
    if (index < 0) return body;
    const match = /^,\s+/.exec(body.slice(index));
    if (!match) return body;
    return body.slice(0, index) + ", " + sound + " " + body.slice(index + match[0].length);
  }

  function pickPresetSound(list, seed, salt, used) {
    if (!list || !list.length) return "";
    if (list.length === 1) return list[0];
    const start = hashSeed(seed + "|" + salt) % list.length;
    for (let offset = 0; offset < list.length; offset += 1) {
      const candidate = list[(start + offset) % list.length];
      if (!used.has(candidate)) {
        used.add(candidate);
        return candidate;
      }
    }
    return list[start];
  }

  function applyPresetTransform(source, animalId, intensityId, options) {
    const text = String(source == null ? "" : source);
    if (!text || !text.trim()) return text;
    const animalKey = isPresetAnimal(animalId) ? animalId : DEFAULT_PRESET_ANIMAL;
    const levelKey = isPresetIntensity(intensityId) ? intensityId : DEFAULT_PRESET_INTENSITY;
    const animal = PRESET_DATA[animalKey];
    if (animal.detect.test(text)) return text;
    const segments = splitPresetSegments(text);
    const items = segments.map(raw => {
      const parts = splitPresetSentence(raw);
      if (!parts.core || !hasWordContent(parts.core)) return { raw, transformable: false };
      return {
        raw,
        transformable: true,
        ...parts,
        kind: classifyPresetSentence(parts.body, parts.terminal)
      };
    });
    let sentenceCount = 0;
    for (const item of items) if (item.transformable) sentenceCount += 1;
    if (!sentenceCount) return text;
    const explicitSeed = typeof options === "string" && options
      ? options
      : isObject(options) && typeof options.seed === "string" && options.seed
        ? options.seed : null;
    const seed = explicitSeed || ("text:" + text);
    const level = PRESET_LEVELS[levelKey];
    let budget = level.budget;
    let sentenceIndex = 0;
    let changed = false;
    const used = new Set();
    const output = [];
    for (const item of items) {
      if (!item.transformable) { output.push(item.raw); continue; }
      const ti = sentenceIndex;
      sentenceIndex += 1;
      const last = ti === sentenceCount - 1;
      const kind = item.kind;
      const salt = "s" + ti;
      let body = item.body;
      let terminal = item.terminal;
      let open = "";
      let close = "";
      let inlineQuestion = "";
      let commaSound = "";
      let terminalOverride = null;
      let elongCount = 0;

      if (levelKey === "light") {
        if (ti === 0 && budget > 0) {
          close = pickPresetSound(animal.light, seed, salt + ":light", used);
          if (close) budget -= 1;
        }
      } else if (levelKey === "medium") {
        if (ti === 0 && budget > 0) {
          open = pickPresetSound(animal.open, seed, salt + ":open", used);
          if (open) budget -= 1;
        }
        const wantsClose = kind.question || kind.exclaim || kind.greeting || kind.ack ||
          last || ti > 0;
        if (wantsClose && budget > 0) {
          const list = kind.exclaim || kind.greeting
            ? animal.excited
            : kind.question ? animal.question
              : kind.uncertain ? animal.soft : animal.end;
          close = pickPresetSound(list, seed, salt + ":close", used);
          if (close) budget -= 1;
        }
      } else if (levelKey === "strong") {
        if (kind.words >= 4) elongCount = 1;
        if (budget > 0 && (ti === 0 || budget >= 2)) {
          open = pickPresetSound(animal.strongOpen, seed, salt + ":sopen", used);
          if (open) budget -= 1;
        }
        if (budget > 0) {
          if ((kind.exclaim || kind.greeting) && !kind.question) {
            close = pickPresetSound(animal.excited, seed, salt + ":sclose", used);
          } else if (kind.question) {
            if (animal.inlineQuestion) {
              inlineQuestion = pickPresetSound(animal.soft, seed, salt + ":sq", used).replace(/~+$/u, "");
            } else {
              close = pickPresetSound(animal.question, seed, salt + ":sclose", used);
            }
          } else if (kind.uncertain && !kind.ack) {
            close = pickPresetSound(animal.soft, seed, salt + ":sclose", used);
          } else {
            close = pickPresetSound(animal.strongEnd, seed, salt + ":sclose", used);
          }
          if (close || inlineQuestion) budget -= 1;
        }
      } else {
        if (kind.words >= 7) elongCount = 2;
        else if (kind.words >= 3) elongCount = 1;
        if (budget > 0) {
          open = pickPresetSound(animal.extremeOpen, seed, salt + ":eopen", used);
          if (open) budget -= 1;
        }
        if (kind.question) {
          if (animal.energetic) {
            terminalOverride = terminal.startsWith("?")
              ? "?!" + terminal.slice(1)
              : (terminal ? terminal : "?!");
          }
        } else if (!terminal && animal.energetic) {
          terminalOverride = "!";
        }
        if (kind.words >= 4 && budget > 2 && presetCommaIndex(body) >= 0) {
          commaSound = pickPresetSound(animal.soft, seed, salt + ":ecomma", used);
          if (commaSound) budget -= 1;
        }
        if (budget > 0) {
          // Short acknowledgements get a lighter close than full sentences.
          const endList = kind.ack && kind.words <= 2 ? animal.end : animal.extremeEnd;
          close = pickPresetSound(endList, seed, salt + ":eclose", used);
          if (close) budget -= 1;
        }
      }

      if (elongCount > 0) body = elongatePresetBody(body, seed, salt + ":elong", elongCount);
      if (terminalOverride !== null) terminal = terminalOverride;
      if (commaSound) body = insertPresetCommaSound(body, commaSound);
      if (open || close || inlineQuestion || commaSound || elongCount > 0) changed = true;

      let rendered = body;
      if (inlineQuestion) {
        const trimmed = rendered.replace(/\s+$/u, "");
        const separator = /[,;:]$/u.test(trimmed) ? " " : ", ";
        rendered = trimmed + separator + inlineQuestion;
      }
      let sentence = (open ? open + " " : "") + rendered + terminal;
      if (close) {
        if (terminal) sentence += " " + close;
        else sentence += ", " + close;
      }
      output.push(item.lead + sentence + item.trail);
    }
    if (!changed) return text;
    return output.join("");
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
