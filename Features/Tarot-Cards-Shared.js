/* Puppet Client Tarot Cards shared model.
 * Pure, dependency-free definitions for the Tarot Cards feature:
 *  - weighted randomization engine for two or three cards, four difficulties
 *  - four severity tiers across existing supported controls
 *  - strict card, payload and lifecycle validation
 *  - human-readable descriptions and time formatting
 * No DOM, timers, storage or network access. Loaded once in runtime-2 and
 * reused by the lazy Puppeteer workspace and the Puppet executor.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  if (ROOT.PuppetClientTarotCardsShared) return;

  const CONTROL_ID = "tarot-cards";
  const VERSION = 1;
  const MAX_PAYLOAD_CHARS = 16000;
  const CARD_COUNTS = Object.freeze([2, 3]);
  const DIFFICULTIES = Object.freeze(["easy", "medium", "hard", "extreme"]);
  const DIFFICULTY_LABELS = Object.freeze({
    easy: "Easy", medium: "Medium", hard: "Hard", extreme: "Extreme"
  });
  const SEVERITY_LABELS = Object.freeze({
    1: "Mild", 2: "Moderate", 3: "Severe", 4: "Extreme"
  });
  const DURATION = Object.freeze({
    MIN_MINUTES: 1,
    MAX_MINUTES: 720,
    DEFAULT_MIN_MINUTES: 5,
    DEFAULT_MAX_MINUTES: 120
  });
  const OFFER_TTL_MS = 5 * 60 * 1000;
  const TRANSITION_CLOSE_MS = 1400;
  const FAILURE_CLOSE_MS = 2600;
  const SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,79}$/;
  const OPERATION_ID_PATTERN = /^[A-Za-z0-9._:-]{1,200}$/;
  const MAX_SENSORY_PER_CARD = 2;

  const PHASES = Object.freeze([
    "draft", "generated", "sent", "awaiting-selection", "selecting",
    "applying", "active", "ending", "ended", "expired", "cancelled", "failed"
  ]);
  const OFFER_PHASES = Object.freeze(["offer", "sent", "awaiting-selection"]);
  const TERMINAL_PHASES = Object.freeze(["ended", "expired", "cancelled", "failed"]);

  const CONTROL_ORDER = Object.freeze([
    "sedate", "speech-controls", "words", "interface-control",
    "blindness", "distortion", "tunnel-vision",
    "input-scrambler", "chat-scrambler"
  ]);
  const SENSORY_CONTROLS = Object.freeze(["blindness", "distortion", "tunnel-vision"]);
  const SUPPORTED_CONTROLS = Object.freeze([
    Object.freeze({ controlId: "sedate", label: "Sedate", description: "Escape, tying and chat restrictions" }),
    Object.freeze({ controlId: "speech-controls", label: "Speech Controls", description: "Speech rules and limits" }),
    Object.freeze({ controlId: "words", label: "Words", description: "Chat word allowance" }),
    Object.freeze({ controlId: "interface-control", label: "Interface Control", description: "Interface restrictions" }),
    Object.freeze({ controlId: "blindness", label: "Blindness", description: "Blur or blackout overlay" }),
    Object.freeze({ controlId: "distortion", label: "Distortion", description: "Visual interference effects" }),
    Object.freeze({ controlId: "tunnel-vision", label: "Tunnel Vision", description: "Restricted vision area" }),
    Object.freeze({ controlId: "input-scrambler", label: "Input Scrambler", description: "Scrambles typed letters" }),
    Object.freeze({ controlId: "chat-scrambler", label: "Chat Scrambler", description: "Scrambles displayed chat" })
  ]);
  const CONTROL_LABELS = Object.freeze(Object.fromEntries(
    SUPPORTED_CONTROLS.map(entry => [entry.controlId, entry.label])
  ));

  // Difficulty profiles. `tierWeights` map to severity tiers 1..4. `counts`
  // are [controlCount, weight] pairs. `maxSensory` limits simultaneous visual
  // controls. `bias` skews numeric rolls inside a tier toward the top of the
  // range (0 = uniform, 1 = strongly skewed high).
  const DIFFICULTY_PROFILES = Object.freeze({
    easy: Object.freeze({
      label: "Easy", bias: 0.1,
      tierWeights: Object.freeze([0.78, 0.20, 0.02, 0.00]),
      counts: Object.freeze([[1, 0.55], [2, 0.45]]),
      maxSensory: 1
    }),
    medium: Object.freeze({
      label: "Medium", bias: 0.35,
      tierWeights: Object.freeze([0.42, 0.40, 0.15, 0.03]),
      counts: Object.freeze([[1, 0.20], [2, 0.55], [3, 0.25]]),
      maxSensory: 2
    }),
    hard: Object.freeze({
      label: "Hard", bias: 0.65,
      tierWeights: Object.freeze([0.12, 0.32, 0.40, 0.16]),
      counts: Object.freeze([[2, 0.30], [3, 0.45], [4, 0.25]]),
      maxSensory: 2
    }),
    extreme: Object.freeze({
      label: "Extreme", bias: 1.0,
      tierWeights: Object.freeze([0.02, 0.13, 0.37, 0.48]),
      counts: Object.freeze([[3, 0.33], [4, 0.35], [5, 0.32]]),
      maxSensory: 2
    })
  });

  const TAROT_TITLES = Object.freeze([
    "The Fool", "The Magician", "The High Priestess", "The Empress",
    "The Emperor", "The Hierophant", "The Lovers", "The Chariot",
    "Strength", "The Hermit", "Wheel of Fortune", "Justice",
    "The Hanged Man", "Death", "Temperance", "The Devil",
    "The Tower", "The Star", "The Moon", "The Sun",
    "Judgement", "The World"
  ]);

  const isObject = value => !!value && typeof value === "object" && !Array.isArray(value);
  const isFiniteNumber = value => typeof value === "number" && Number.isFinite(value);
  const isInt = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
  const clone = value => (value == null ? value : JSON.parse(JSON.stringify(value)));
  const sameJSON = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const hasExactKeys = (value, keys) => {
    if (!isObject(value)) return false;
    const found = Object.keys(value);
    if (found.length !== keys.length) return false;
    return keys.every(key => Object.prototype.hasOwnProperty.call(value, key));
  };

  function rawRandom(rng) {
    const value = typeof rng === "function" ? Number(rng()) : Math.random();
    if (!Number.isFinite(value)) return 0;
    return Math.max(0, Math.min(0.999999999999, value));
  }

  // Deterministic PRNG for reproducible tests and previews. Production sends
  // use Math.random unless a caller injects another RNG.
  function createSeededRng(seed) {
    let state = (Number(seed) >>> 0) || 0x9e3779b9;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function createRollContext(rng, bias) {
    const strength = Math.max(0, Math.min(1, Number(bias) || 0));
    const exponent = 1 / (1 + strength * 3);
    return {
      raw: () => rawRandom(rng),
      chance(probability) { return rawRandom(rng) < probability; },
      pick(list) {
        if (!Array.isArray(list) || !list.length) return undefined;
        const index = Math.floor(rawRandom(rng) * list.length) % list.length;
        return list[index];
      },
      roll(min, max) {
        if (min === max) return min;
        const t = Math.pow(rawRandom(rng), exponent);
        return Math.max(min, Math.min(max, Math.floor(min + t * (max - min + 1))));
      }
    };
  }

  function pickWeighted(entries, raw) {
    let total = 0;
    for (const entry of entries) total += Math.max(0, Number(entry[1]) || 0);
    if (total <= 0) return entries.length ? entries[0][0] : null;
    let cursor = raw * total;
    for (const entry of entries) {
      cursor -= Math.max(0, Number(entry[1]) || 0);
      if (cursor < 0) return entry[0];
    }
    for (let i = entries.length - 1; i >= 0; i--) {
      if (entries[i][1] > 0) return entries[i][0];
    }
    return entries[0][0];
  }

  function pickTier(profile, raw) {
    const index = pickWeighted(
      profile.tierWeights.map((weight, i) => [i + 1, weight]),
      raw
    );
    return isInt(index, 1, 4) ? index : 1;
  }

  function shuffled(list, rng) {
    const copy = list.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const index = Math.floor(rawRandom(rng) * (i + 1));
      const temp = copy[i];
      copy[i] = copy[index];
      copy[index] = temp;
    }
    return copy;
  }

  // ---- Control payload builders ------------------------------------------

  const CHAT_STYLES = Object.freeze(["character", "partial", "words", "symbols", "progressive", "custom"]);
  const CHAT_PRESETS = Object.freeze(["subtle", "light", "unreadable", "glitched", "chaos", "custom"]);
  const CHAT_STYLE_LABELS = Object.freeze({
    character: "Character Distortion", partial: "Partial Corruption", words: "Word Scrambling",
    symbols: "Symbol Corruption", progressive: "Progressive Scrambling", custom: "Custom Symbols"
  });
  const SPEECH_ANIMALS = Object.freeze(["baby", "cat", "dog", "cow", "wolf", "fox", "mouse"]);
  const SPEECH_INTENSITIES = Object.freeze(["light", "medium", "strong", "extreme"]);

  function distortionDefaults() {
    return {
      enabled: true,
      preset: "custom",
      intensity: 30,
      speed: 100,
      effects: {
        chromatic: { enabled: true, separation: 30, intensity: 55, pulse: false },
        warp: { enabled: false, intensity: 45, scale: 45, speed: 40, direction: "both", animated: true },
        static: { enabled: false, intensity: 45, density: 45, frequency: 35, opacity: 35, bursts: false },
        glitch: { enabled: false, frequency: 40, duration: 260, intensity: 55, randomization: 45, burstProbability: 50 },
        haze: { enabled: true, blur: 30, opacity: 16, tint: "#b48cff", tintEnabled: false, edge: "soft" },
        color: { enabled: false, hue: 0, saturation: 100, contrast: 100, brightness: 100, tint: "#ff4fa3", tintEnabled: false, tintOpacity: 35 },
        vignette: { enabled: false, darkness: 55, radius: 52, feather: 45, shape: "ellipse" }
      }
    };
  }

  function tunnelDefaults() {
    return {
      enabled: true,
      viewMode: "tunnel",
      mode: "fixed",
      shape: "ellipse",
      radius: 55,
      darkness: 60,
      softness: 65,
      offsetX: 0,
      offsetY: 0,
      sensitivity: 100,
      smoothing: 60,
      lag: 40,
      minRadius: 35,
      maxRadius: 65,
      changeSpeed: 25,
      randomness: 10,
      breathing: false,
      breathingDepth: 10,
      transitionMs: 220,
      focusBlur: {
        intensity: 40, maxBlur: 8, softness: 70, falloff: 50, clarity: 70, variation: 10
      }
    };
  }

  function speechDefaults() {
    return {
      enabled: true,
      blockedWords: [],
      replacements: [],
      shouting: { enabled: false, threshold: 60 },
      maxWords: { enabled: false, value: 10 },
      minWords: { enabled: false, value: 1 },
      maxCharsPerWord: { enabled: false, value: 12 },
      presets: { enabled: false, animal: "cat", intensity: "light" }
    };
  }

  function buildBlindness(tier, ctx) {
    const base = {
      blurEnabled: false, blackoutEnabled: false,
      blurCoverage: "room", blackoutCoverage: "room",
      blurStrength: 30, blackoutOpacity: 40
    };
    if (tier === 1) {
      if (ctx.chance(0.25)) {
        return {
          ...base, blurEnabled: false, blackoutEnabled: true,
          blackoutCoverage: ctx.pick(["room", "chat"]),
          blackoutOpacity: ctx.roll(15, 32)
        };
      }
      return {
        ...base, blurEnabled: true, blackoutEnabled: false,
        blurCoverage: ctx.pick(["room", "chat"]),
        blurStrength: ctx.roll(15, 40)
      };
    }
    if (tier === 2) {
      const blackout = ctx.chance(0.35);
      return {
        ...base,
        blurEnabled: true,
        blackoutEnabled: blackout,
        blurCoverage: ctx.pick(["room", "chat", "both"]),
        blurStrength: ctx.roll(46, 68),
        blackoutCoverage: "room",
        blackoutOpacity: blackout ? ctx.roll(28, 48) : 40
      };
    }
    if (tier === 3) {
      return {
        ...base,
        blurEnabled: true,
        blackoutEnabled: true,
        blurCoverage: "both",
        blurStrength: ctx.roll(65, 85),
        blackoutCoverage: ctx.chance(0.45) ? "both" : "room",
        blackoutOpacity: ctx.roll(60, 82)
      };
    }
    return {
      ...base,
      blurEnabled: true,
      blackoutEnabled: true,
      blurCoverage: "both",
      blurStrength: ctx.roll(82, 100),
      blackoutCoverage: "both",
      blackoutOpacity: ctx.roll(84, 100)
    };
  }

  function buildSedate(tier, ctx) {
    if (tier === 1) {
      return ctx.chance(0.65)
        ? { blockSelfEscape: false, blockTyingOthers: true, blockCommunication: false }
        : { blockSelfEscape: true, blockTyingOthers: false, blockCommunication: false };
    }
    if (tier === 2) {
      const useCommunication = !ctx.chance(0.5);
      return {
        blockSelfEscape: !useCommunication,
        blockTyingOthers: true,
        blockCommunication: useCommunication
      };
    }
    if (tier === 3) {
      return {
        blockSelfEscape: true,
        blockTyingOthers: ctx.chance(0.65),
        blockCommunication: true
      };
    }
    return { blockSelfEscape: true, blockTyingOthers: true, blockCommunication: true };
  }

  function buildInterfaceControl(tier, ctx) {
    const base = {
      blockLeaving: false, blockWardrobe: false,
      blockPlayerInteraction: false, blockSelf: false
    };
    if (tier === 1) {
      return { ...base, blockWardrobe: true, blockSelf: ctx.chance(0.35) };
    }
    if (tier === 2) {
      return {
        ...base, blockWardrobe: true,
        blockLeaving: ctx.chance(0.5),
        blockPlayerInteraction: !ctx.chance(0.5) ? true : false,
        blockSelf: ctx.chance(0.3)
      };
    }
    if (tier === 3) {
      return {
        ...base,
        blockLeaving: true,
        blockPlayerInteraction: true,
        blockWardrobe: ctx.chance(0.55),
        blockSelf: ctx.chance(0.25)
      };
    }
    return { blockLeaving: true, blockWardrobe: true, blockPlayerInteraction: true, blockSelf: true };
  }

  function buildDistortion(tier, ctx) {
    const value = distortionDefaults();
    value.enabled = true;
    value.preset = "custom";
    const effects = value.effects;
    effects.chromatic = { enabled: true, separation: 25, intensity: 45, pulse: false };
    effects.haze = { enabled: false, blur: 30, opacity: 16, tint: "#b48cff", tintEnabled: false, edge: "soft" };
    effects.warp.enabled = false;
    effects.static.enabled = false;
    effects.glitch.enabled = false;
    effects.color.enabled = false;
    effects.vignette.enabled = false;
    if (tier === 1) {
      value.intensity = ctx.roll(15, 35);
      value.speed = ctx.roll(80, 140);
      effects.chromatic = { enabled: true, separation: ctx.roll(10, 35), intensity: ctx.roll(15, 40), pulse: false };
      effects.haze = { enabled: true, blur: ctx.roll(15, 35), opacity: ctx.roll(8, 18), tint: "#b48cff", tintEnabled: false, edge: "soft" };
      return value;
    }
    if (tier === 2) {
      value.intensity = ctx.roll(35, 58);
      value.speed = ctx.roll(90, 150);
      effects.chromatic = { enabled: true, separation: ctx.roll(30, 55), intensity: ctx.roll(40, 65), pulse: ctx.chance(0.4) };
      effects.haze = { enabled: true, blur: ctx.roll(30, 55), opacity: ctx.roll(16, 28), tint: "#b48cff", tintEnabled: false, edge: "soft" };
      if (ctx.chance(0.5)) {
        effects.vignette = { enabled: true, darkness: ctx.roll(30, 50), radius: ctx.roll(55, 70), feather: ctx.roll(45, 70), shape: "ellipse" };
      } else {
        effects.warp = {
          enabled: true, intensity: ctx.roll(25, 45), scale: ctx.roll(25, 45), speed: ctx.roll(30, 55),
          direction: ctx.pick(["horizontal", "vertical", "both"]), animated: true
        };
      }
      return value;
    }
    if (tier === 3) {
      value.intensity = ctx.roll(58, 80);
      value.speed = ctx.roll(100, 170);
      effects.chromatic = { enabled: true, separation: ctx.roll(50, 78), intensity: ctx.roll(60, 85), pulse: ctx.chance(0.5) };
      effects.warp = {
        enabled: true, intensity: ctx.roll(35, 65), scale: ctx.roll(35, 65), speed: ctx.roll(35, 65),
        direction: ctx.pick(["both", "diagonal"]), animated: true
      };
      if (ctx.chance(0.6)) {
        effects.glitch = {
          enabled: true, frequency: ctx.roll(35, 60), duration: ctx.roll(180, 380),
          intensity: ctx.roll(50, 72), randomization: ctx.roll(40, 65), burstProbability: ctx.roll(40, 65)
        };
      } else {
        effects.static = {
          enabled: true, intensity: ctx.roll(45, 70), density: ctx.roll(40, 65), frequency: ctx.roll(40, 70),
          opacity: ctx.roll(25, 45), bursts: ctx.chance(0.5)
        };
      }
      effects.vignette = { enabled: true, darkness: ctx.roll(45, 70), radius: ctx.roll(38, 58), feather: ctx.roll(35, 60), shape: "ellipse" };
      return value;
    }
    value.intensity = ctx.roll(82, 100);
    value.speed = ctx.roll(120, 190);
    effects.chromatic = { enabled: true, separation: ctx.roll(70, 100), intensity: ctx.roll(80, 100), pulse: true };
    effects.warp = {
      enabled: true, intensity: ctx.roll(68, 100), scale: ctx.roll(65, 95), speed: ctx.roll(65, 100),
      direction: "both", animated: true
    };
    effects.glitch = {
      enabled: true, frequency: ctx.roll(65, 100), duration: ctx.roll(320, 700),
      intensity: ctx.roll(78, 100), randomization: ctx.roll(65, 100), burstProbability: ctx.roll(70, 100)
    };
    effects.vignette = { enabled: true, darkness: ctx.roll(78, 100), radius: ctx.roll(26, 45), feather: ctx.roll(20, 45), shape: "ellipse" };
    return value;
  }

  function buildTunnelVision(tier, ctx) {
    const value = tunnelDefaults();
    value.enabled = true;
    let blur;
    if (tier === 1) {
      value.viewMode = ctx.pick(["tunnel", "focus-blur"]);
      value.mode = ctx.pick(["fixed", "cursor", "offset"]);
      value.shape = ctx.pick(["circle", "ellipse"]);
      value.radius = ctx.roll(48, 70);
      value.darkness = ctx.roll(45, 68);
      value.softness = ctx.roll(50, 78);
      value.offsetX = ctx.roll(-15, 15);
      value.offsetY = ctx.roll(-15, 15);
      value.sensitivity = ctx.roll(80, 130);
      value.smoothing = ctx.roll(45, 75);
      value.lag = ctx.roll(20, 90);
      value.minRadius = ctx.roll(28, 42);
      value.maxRadius = ctx.roll(55, 75);
      value.changeSpeed = ctx.roll(15, 35);
      value.randomness = ctx.roll(0, 20);
      value.breathing = false;
      value.breathingDepth = ctx.roll(6, 12);
      value.transitionMs = ctx.roll(180, 320);
      blur = { intensity: ctx.roll(25, 50), maxBlur: ctx.roll(5, 10), softness: ctx.roll(50, 75), falloff: ctx.roll(40, 65), clarity: ctx.roll(55, 80), variation: ctx.roll(5, 20) };
    } else if (tier === 2) {
      value.viewMode = ctx.chance(0.25) ? "focus-blur" : "tunnel";
      value.mode = ctx.pick(["cursor", "offset", "fixed"]);
      value.shape = ctx.pick(["circle", "ellipse"]);
      value.radius = ctx.roll(34, 50);
      value.darkness = ctx.roll(66, 82);
      value.softness = ctx.roll(35, 58);
      value.offsetX = ctx.roll(-25, 25);
      value.offsetY = ctx.roll(-25, 25);
      value.sensitivity = ctx.roll(85, 140);
      value.smoothing = ctx.roll(45, 80);
      value.lag = ctx.roll(15, 70);
      value.minRadius = ctx.roll(18, 32);
      value.maxRadius = ctx.roll(42, 60);
      value.changeSpeed = ctx.roll(20, 45);
      value.randomness = ctx.roll(12, 38);
      value.breathing = ctx.chance(0.3);
      value.breathingDepth = ctx.roll(8, 16);
      value.transitionMs = ctx.roll(140, 260);
      blur = { intensity: ctx.roll(45, 70), maxBlur: ctx.roll(10, 18), softness: ctx.roll(35, 60), falloff: ctx.roll(45, 70), clarity: ctx.roll(45, 70), variation: ctx.roll(15, 40) };
    } else if (tier === 3) {
      value.viewMode = "tunnel";
      value.mode = ctx.pick(["dynamic", "cursor"]);
      value.shape = ctx.pick(["circle", "ellipse"]);
      value.radius = ctx.roll(22, 35);
      value.darkness = ctx.roll(82, 94);
      value.softness = ctx.roll(20, 42);
      value.offsetX = ctx.roll(-30, 30);
      value.offsetY = ctx.roll(-30, 30);
      value.sensitivity = ctx.roll(95, 160);
      value.smoothing = ctx.roll(40, 75);
      value.lag = ctx.roll(5, 50);
      value.minRadius = ctx.roll(12, 24);
      value.maxRadius = ctx.roll(30, 45);
      value.changeSpeed = ctx.roll(35, 65);
      value.randomness = ctx.roll(30, 65);
      value.breathing = true;
      value.breathingDepth = ctx.roll(12, 25);
      value.transitionMs = ctx.roll(80, 180);
      blur = { intensity: ctx.roll(60, 82), maxBlur: ctx.roll(14, 24), softness: ctx.roll(25, 45), falloff: ctx.roll(50, 78), clarity: ctx.roll(38, 62), variation: ctx.roll(30, 65) };
    } else {
      value.viewMode = "tunnel";
      value.mode = ctx.pick(["dynamic", "cursor"]);
      value.shape = "ellipse";
      value.radius = ctx.roll(10, 22);
      value.darkness = ctx.roll(94, 100);
      value.softness = ctx.roll(8, 24);
      value.offsetX = ctx.roll(-35, 35);
      value.offsetY = ctx.roll(-35, 35);
      value.sensitivity = ctx.roll(105, 175);
      value.smoothing = ctx.roll(30, 65);
      value.lag = ctx.roll(0, 30);
      value.minRadius = ctx.roll(5, 12);
      value.maxRadius = ctx.roll(18, 28);
      value.changeSpeed = ctx.roll(55, 90);
      value.randomness = ctx.roll(55, 100);
      value.breathing = true;
      value.breathingDepth = ctx.roll(20, 35);
      value.transitionMs = ctx.roll(40, 120);
      blur = { intensity: ctx.roll(82, 100), maxBlur: ctx.roll(24, 36), softness: ctx.roll(15, 35), falloff: ctx.roll(60, 85), clarity: ctx.roll(35, 60), variation: ctx.roll(50, 90) };
    }
    value.focusBlur = blur;
    return value;
  }

  function buildSpeechControls(tier, ctx) {
    const value = speechDefaults();
    if (tier === 1) {
      const pick = ctx.pick(["shouting", "chars", "preset"]);
      if (pick === "shouting") value.shouting = { enabled: true, threshold: ctx.roll(65, 85) };
      else if (pick === "chars") value.maxCharsPerWord = { enabled: true, value: ctx.roll(10, 18) };
      else value.presets = { enabled: true, animal: ctx.pick(SPEECH_ANIMALS), intensity: "light" };
      return value;
    }
    if (tier === 2) {
      value.maxWords = { enabled: true, value: ctx.roll(5, 10) };
      if (ctx.chance(0.55)) value.shouting = { enabled: true, threshold: ctx.roll(55, 75) };
      else value.presets = { enabled: true, animal: ctx.pick(SPEECH_ANIMALS), intensity: "medium" };
      if (ctx.chance(0.35)) value.maxCharsPerWord = { enabled: true, value: ctx.roll(8, 14) };
      return value;
    }
    if (tier === 3) {
      value.maxWords = { enabled: true, value: ctx.roll(2, 4) };
      value.maxCharsPerWord = { enabled: true, value: ctx.roll(5, 9) };
      value.presets = { enabled: true, animal: ctx.pick(SPEECH_ANIMALS), intensity: "strong" };
      if (ctx.chance(0.6)) value.shouting = { enabled: true, threshold: ctx.roll(50, 60) };
      return value;
    }
    value.maxWords = { enabled: true, value: ctx.roll(1, 2) };
    value.maxCharsPerWord = { enabled: true, value: ctx.roll(2, 4) };
    value.presets = { enabled: true, animal: ctx.pick(SPEECH_ANIMALS), intensity: "extreme" };
    value.shouting = { enabled: true, threshold: ctx.roll(50, 54) };
    return value;
  }

  function buildInputScrambler(tier, ctx) {
    const ranges = [[8, 20], [20, 40], [40, 65], [65, 95]];
    const range = ranges[tier - 1] || ranges[0];
    return { enabled: true, chance: ctx.roll(range[0], range[1]) };
  }

  function buildChatScrambler(tier, ctx) {
    const presets = [
      { styles: ["character", "partial"], intensity: [10, 25] },
      { styles: ["partial", "words"], intensity: [25, 50] },
      { styles: ["symbols", "progressive"], intensity: [50, 78] },
      { styles: ["symbols", "progressive", "character"], intensity: [78, 100] }
    ];
    const preset = presets[tier - 1] || presets[0];
    return {
      enabled: true,
      style: ctx.pick(preset.styles),
      intensity: ctx.roll(preset.intensity[0], preset.intensity[1]),
      preset: "custom",
      customSymbols: "!@#$%&?*"
    };
  }

  function buildWords(tier, ctx) {
    const ranges = [[60, 120], [25, 60], [8, 25], [3, 10]];
    const range = ranges[tier - 1] || ranges[0];
    return { limit: ctx.roll(range[0], range[1]) };
  }

  function buildControlPayload(controlId, tier, ctx) {
    if (controlId === "blindness") return buildBlindness(tier, ctx);
    if (controlId === "sedate") return buildSedate(tier, ctx);
    if (controlId === "interface-control") return buildInterfaceControl(tier, ctx);
    if (controlId === "distortion") return buildDistortion(tier, ctx);
    if (controlId === "tunnel-vision") return buildTunnelVision(tier, ctx);
    if (controlId === "speech-controls") return buildSpeechControls(tier, ctx);
    if (controlId === "input-scrambler") return buildInputScrambler(tier, ctx);
    if (controlId === "chat-scrambler") return buildChatScrambler(tier, ctx);
    if (controlId === "words") return buildWords(tier, ctx);
    return null;
  }

  // ---- Strict payload validation -----------------------------------------

  const SPEECH_CONFIG_KEYS = Object.freeze([
    "enabled", "blockedWords", "replacements", "shouting", "maxWords",
    "minWords", "maxCharsPerWord", "presets"
  ]);
  const TUNNEL_LEGACY_KEYS = Object.freeze([
    "enabled", "mode", "shape", "radius", "darkness", "softness", "offsetX", "offsetY",
    "sensitivity", "smoothing", "lag", "minRadius", "maxRadius", "changeSpeed", "randomness",
    "breathing", "breathingDepth", "transitionMs"
  ]);
  const TUNNEL_ALLOWED_KEYS = Object.freeze(TUNNEL_LEGACY_KEYS.concat(["viewMode", "focusBlur"]));
  const TUNNEL_RANGES = Object.freeze({
    radius: [5, 85], darkness: [0, 100], softness: [0, 100], offsetX: [-50, 50], offsetY: [-50, 50],
    sensitivity: [25, 200], smoothing: [0, 100], lag: [0, 300], minRadius: [5, 85], maxRadius: [5, 85],
    changeSpeed: [5, 100], randomness: [0, 100], breathingDepth: [0, 40], transitionMs: [0, 1000]
  });
  const FOCUS_BLUR_KEYS = Object.freeze(["intensity", "maxBlur", "softness", "falloff", "clarity", "variation"]);
  const FOCUS_BLUR_RANGES = Object.freeze({
    intensity: [0, 100], maxBlur: [0, 40], softness: [0, 100], falloff: [0, 100], clarity: [0, 100], variation: [0, 100]
  });
  const DISTORTION_EFFECT_KEYS = Object.freeze({
    chromatic: ["enabled", "separation", "intensity", "pulse"],
    warp: ["enabled", "intensity", "scale", "speed", "direction", "animated"],
    static: ["enabled", "intensity", "density", "frequency", "opacity", "bursts"],
    glitch: ["enabled", "frequency", "duration", "intensity", "randomization", "burstProbability"],
    haze: ["enabled", "blur", "opacity", "tint", "tintEnabled", "edge"],
    color: ["enabled", "hue", "saturation", "contrast", "brightness", "tint", "tintEnabled", "tintOpacity"],
    vignette: ["enabled", "darkness", "radius", "feather", "shape"]
  });
  const DISTORTION_RANGES = Object.freeze({
    chromatic: { separation: [0, 100], intensity: [0, 100] },
    warp: { intensity: [0, 100], scale: [0, 100], speed: [0, 100] },
    static: { intensity: [0, 100], density: [0, 100], frequency: [0, 100], opacity: [0, 100] },
    glitch: { frequency: [0, 100], duration: [100, 1200], intensity: [0, 100], randomization: [0, 100], burstProbability: [0, 100] },
    haze: { blur: [0, 100], opacity: [0, 100] },
    color: { hue: [-180, 180], saturation: [0, 200], contrast: [50, 200], brightness: [50, 200], tintOpacity: [0, 100] },
    vignette: { darkness: [0, 100], radius: [10, 90], feather: [0, 100] }
  });
  const DISTORTION_ENUMS = Object.freeze({
    preset: ["subtle", "unsettling", "glitched", "hazy", "disorienting", "extreme", "custom"],
    warpDirection: ["horizontal", "vertical", "diagonal", "both"],
    hazeEdge: ["full", "soft", "vignette"],
    vignetteShape: ["ellipse", "circle"]
  });

  function numberInRange(value, min, max) {
    return isFiniteNumber(value) && value >= min && value <= max;
  }

  function isHexColor(value) {
    return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
  }

  function validateBlindnessPayload(value) {
    const keys = ["blurEnabled", "blackoutEnabled", "blurCoverage", "blackoutCoverage", "blurStrength", "blackoutOpacity"];
    if (!hasExactKeys(value, keys)) return false;
    if (typeof value.blurEnabled !== "boolean" || typeof value.blackoutEnabled !== "boolean") return false;
    if (!value.blurEnabled && !value.blackoutEnabled) return false;
    if (!["room", "chat", "both"].includes(value.blurCoverage)) return false;
    if (!["room", "chat", "both"].includes(value.blackoutCoverage)) return false;
    if (!numberInRange(value.blurStrength, 0, 100) || !numberInRange(value.blackoutOpacity, 0, 100)) return false;
    return true;
  }

  function validateSedatePayload(value) {
    if (!hasExactKeys(value, ["blockSelfEscape", "blockTyingOthers", "blockCommunication"])) return false;
    if (typeof value.blockSelfEscape !== "boolean" || typeof value.blockTyingOthers !== "boolean" ||
        typeof value.blockCommunication !== "boolean") return false;
    return value.blockSelfEscape || value.blockTyingOthers || value.blockCommunication;
  }

  function validateInterfacePayload(value) {
    if (!hasExactKeys(value, ["blockLeaving", "blockWardrobe", "blockPlayerInteraction", "blockSelf"])) return false;
    for (const key of ["blockLeaving", "blockWardrobe", "blockPlayerInteraction", "blockSelf"]) {
      if (typeof value[key] !== "boolean") return false;
    }
    return value.blockLeaving || value.blockWardrobe || value.blockPlayerInteraction;
  }

  function validateInputScramblerPayload(value) {
    if (!hasExactKeys(value, ["enabled", "chance"])) return false;
    if (value.enabled !== true) return false;
    return isInt(value.chance, 1, 100);
  }

  function validateChatScramblerPayload(value) {
    if (!hasExactKeys(value, ["enabled", "style", "intensity", "preset", "customSymbols"])) return false;
    if (value.enabled !== true) return false;
    if (!CHAT_STYLES.includes(value.style)) return false;
    if (!isInt(value.intensity, 1, 100)) return false;
    if (!CHAT_PRESETS.includes(value.preset)) return false;
    if (typeof value.customSymbols !== "string") return false;
    const chars = Array.from(value.customSymbols);
    if (chars.length < 1 || chars.length > 32) return false;
    if (chars.some(ch => /[\s\u0000-\u001f\u007f]/.test(ch))) return false;
    return true;
  }

  function validateWordsPayload(value) {
    if (!hasExactKeys(value, ["limit"])) return false;
    return isInt(value.limit, 0, 1000000);
  }

  function validateDistortionPayload(value) {
    if (!hasExactKeys(value, ["enabled", "preset", "intensity", "speed", "effects"])) return false;
    if (value.enabled !== true) return false;
    if (!DISTORTION_ENUMS.preset.includes(value.preset)) return false;
    if (!numberInRange(value.intensity, 0, 100) || !numberInRange(value.speed, 25, 200)) return false;
    if (!isObject(value.effects)) return false;
    const effects = value.effects;
    const names = Object.keys(DISTORTION_EFFECT_KEYS);
    if (!hasExactKeys(effects, names)) return false;
    for (const name of names) {
      const effect = effects[name];
      if (!hasExactKeys(effect, DISTORTION_EFFECT_KEYS[name])) return false;
      if (typeof effect.enabled !== "boolean") return false;
    }
    const e = effects;
    if (typeof e.chromatic.pulse !== "boolean") return false;
    if (!numberInRange(e.chromatic.separation, 0, 100) || !numberInRange(e.chromatic.intensity, 0, 100)) return false;
    if (typeof e.warp.animated !== "boolean" || !DISTORTION_ENUMS.warpDirection.includes(e.warp.direction)) return false;
    if (!numberInRange(e.warp.intensity, 0, 100) || !numberInRange(e.warp.scale, 0, 100) || !numberInRange(e.warp.speed, 0, 100)) return false;
    if (typeof e.static.bursts !== "boolean") return false;
    for (const key of ["intensity", "density", "frequency", "opacity"]) {
      if (!numberInRange(e.static[key], 0, 100)) return false;
    }
    if (!Number.isInteger(e.glitch.duration) || e.glitch.duration < 100 || e.glitch.duration > 1200) return false;
    for (const key of ["frequency", "intensity", "randomization", "burstProbability"]) {
      if (!numberInRange(e.glitch[key], 0, 100)) return false;
    }
    if (typeof e.haze.tintEnabled !== "boolean" || !isHexColor(e.haze.tint)) return false;
    if (!DISTORTION_ENUMS.hazeEdge.includes(e.haze.edge)) return false;
    if (!numberInRange(e.haze.blur, 0, 100) || !numberInRange(e.haze.opacity, 0, 100)) return false;
    if (typeof e.color.tintEnabled !== "boolean" || !isHexColor(e.color.tint)) return false;
    if (!numberInRange(e.color.hue, -180, 180) || !numberInRange(e.color.saturation, 0, 200) ||
        !numberInRange(e.color.contrast, 50, 200) || !numberInRange(e.color.brightness, 50, 200) ||
        !numberInRange(e.color.tintOpacity, 0, 100)) return false;
    if (!DISTORTION_ENUMS.vignetteShape.includes(e.vignette.shape)) return false;
    if (!numberInRange(e.vignette.darkness, 0, 100) || !numberInRange(e.vignette.radius, 10, 90) ||
        !numberInRange(e.vignette.feather, 0, 100)) return false;
    const anyEffect = names.some(name => e[name].enabled === true);
    return anyEffect;
  }

  function validateTunnelVisionPayload(value) {
    if (!isObject(value)) return false;
    const keys = Object.keys(value);
    if (keys.some(key => !TUNNEL_ALLOWED_KEYS.includes(key))) return false;
    for (const key of TUNNEL_LEGACY_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) return false;
    }
    if (value.enabled !== true) return false;
    if (!["fixed", "cursor", "offset", "dynamic"].includes(value.mode)) return false;
    if (!["circle", "ellipse"].includes(value.shape)) return false;
    if (typeof value.breathing !== "boolean") return false;
    for (const key of Object.keys(TUNNEL_RANGES)) {
      const range = TUNNEL_RANGES[key];
      if (!numberInRange(value[key], range[0], range[1])) return false;
    }
    if (value.minRadius > value.maxRadius) return false;
    if (value.viewMode !== undefined && !["tunnel", "focus-blur"].includes(value.viewMode)) return false;
    if (value.focusBlur !== undefined) {
      if (!hasExactKeys(value.focusBlur, FOCUS_BLUR_KEYS)) return false;
      for (const key of FOCUS_BLUR_KEYS) {
        const range = FOCUS_BLUR_RANGES[key];
        if (!numberInRange(value.focusBlur[key], range[0], range[1])) return false;
      }
    }
    return true;
  }

  function validateSpeechPayload(value) {
    if (!hasExactKeys(value, SPEECH_CONFIG_KEYS)) return false;
    if (value.enabled !== true) return false;
    if (!Array.isArray(value.blockedWords) || !Array.isArray(value.replacements)) return false;
    if (value.blockedWords.length > 100 || value.replacements.length > 100) return false;
    const blockedSeen = new Set();
    for (const raw of value.blockedWords) {
      if (typeof raw !== "string") return false;
      if (/[\u0000-\u001f\u007f]/u.test(raw)) return false;
      const entry = raw.trim();
      if (!entry || Array.from(entry).length > 40) return false;
      const key = entry.toLocaleLowerCase();
      if (blockedSeen.has(key)) return false;
      blockedSeen.add(key);
    }
    const replacementSeen = new Set();
    for (const raw of value.replacements) {
      if (!isObject(raw)) return false;
      if (!hasExactKeys(raw, ["from", "to", "mode", "chance", "everyN"])) return false;
      if (typeof raw.from !== "string" || typeof raw.to !== "string") return false;
      const from = raw.from.trim();
      const to = raw.to.trim();
      if (!from || !to || from.includes(":") || Array.from(from).length > 40 || Array.from(to).length > 40) return false;
      if (raw.mode !== "chance" && raw.mode !== "every") return false;
      if (!isInt(raw.chance, 0, 100) || !isInt(raw.everyN, 1, 100)) return false;
      const key = from.toLocaleLowerCase();
      if (replacementSeen.has(key)) return false;
      replacementSeen.add(key);
    }
    const groups = [
      ["shouting", "threshold", 50, 100],
      ["maxWords", "value", 1, 10000],
      ["minWords", "value", 0, 10000],
      ["maxCharsPerWord", "value", 1, 200]
    ];
    for (const [group, field, min, max] of groups) {
      const raw = value[group];
      if (!isObject(raw) || !hasExactKeys(raw, ["enabled", field])) return false;
      if (typeof raw.enabled !== "boolean") return false;
      if (!isInt(raw[field], min, max)) return false;
    }
    const presets = value.presets;
    if (!isObject(presets) || !hasExactKeys(presets, ["enabled", "animal", "intensity"])) return false;
    if (typeof presets.enabled !== "boolean") return false;
    if (!SPEECH_ANIMALS.includes(presets.animal) || !SPEECH_INTENSITIES.includes(presets.intensity)) return false;
    if (value.minWords.enabled && value.maxWords.enabled && value.minWords.value > value.maxWords.value) return false;
    return value.blockedWords.length > 0 || value.replacements.length > 0 ||
      value.shouting.enabled || value.maxWords.enabled || value.minWords.enabled ||
      value.maxCharsPerWord.enabled || presets.enabled;
  }

  function validateControlPayload(controlId, payload) {
    if (!isObject(payload)) return false;
    if (controlId === "blindness") return validateBlindnessPayload(payload);
    if (controlId === "sedate") return validateSedatePayload(payload);
    if (controlId === "interface-control") return validateInterfacePayload(payload);
    if (controlId === "input-scrambler") return validateInputScramblerPayload(payload);
    if (controlId === "chat-scrambler") return validateChatScramblerPayload(payload);
    if (controlId === "words") return validateWordsPayload(payload);
    if (controlId === "distortion") return validateDistortionPayload(payload);
    if (controlId === "tunnel-vision") return validateTunnelVisionPayload(payload);
    if (controlId === "speech-controls") return validateSpeechPayload(payload);
    return false;
  }

  // ---- Combination rules --------------------------------------------------

  function isHeavyBlindness(payload) {
    return isObject(payload) && payload.blackoutEnabled === true &&
      (payload.blackoutCoverage === "both" || Number(payload.blackoutOpacity) >= 70);
  }

  function sedateBlocksCommunication(payload) {
    return isObject(payload) && payload.blockCommunication === true;
  }

  function isSensoryControl(controlId) {
    return SENSORY_CONTROLS.includes(controlId);
  }

  function entriesConflict(first, second) {
    if (!first || !second) return false;
    if (first.controlId === second.controlId) return true;
    const firstHeavyBlind = first.controlId === "blindness" && isHeavyBlindness(first.payload);
    const secondHeavyBlind = second.controlId === "blindness" && isHeavyBlindness(second.payload);
    if (firstHeavyBlind && (second.controlId === "distortion" || second.controlId === "tunnel-vision")) return true;
    if (secondHeavyBlind && (first.controlId === "distortion" || first.controlId === "tunnel-vision")) return true;
    if (first.controlId === "sedate" && sedateBlocksCommunication(first.payload) && second.controlId === "words") return true;
    if (second.controlId === "sedate" && sedateBlocksCommunication(second.payload) && first.controlId === "words") return true;
    return false;
  }

  function controlsConflictForCard(controls) {
    const seen = new Set();
    let sensory = 0;
    for (const entry of controls) {
      if (seen.has(entry.controlId)) return true;
      seen.add(entry.controlId);
      if (isSensoryControl(entry.controlId)) sensory += 1;
    }
    if (sensory > MAX_SENSORY_PER_CARD) return true;
    for (let i = 0; i < controls.length; i++) {
      for (let j = i + 1; j < controls.length; j++) {
        if (entriesConflict(controls[i], controls[j])) return true;
      }
    }
    return false;
  }

  // ---- Randomization engine ------------------------------------------------

  function validateOfferInput(options) {
    const input = isObject(options) ? options : {};
    const errors = [];
    if (!CARD_COUNTS.includes(input.cardCount)) errors.push("Card count must be 2 or 3.");
    if (!DIFFICULTIES.includes(input.difficulty)) errors.push("Difficulty must be Easy, Medium, Hard or Extreme.");
    if (!isInt(input.minMinutes, DURATION.MIN_MINUTES, DURATION.MAX_MINUTES)) {
      errors.push("Minimum duration must be a whole number from 1 to 720 minutes.");
    }
    if (!isInt(input.maxMinutes, DURATION.MIN_MINUTES, DURATION.MAX_MINUTES)) {
      errors.push("Maximum duration must be a whole number from 1 to 720 minutes.");
    }
    if (isInt(input.minMinutes, DURATION.MIN_MINUTES, DURATION.MAX_MINUTES) &&
        isInt(input.maxMinutes, DURATION.MIN_MINUTES, DURATION.MAX_MINUTES) &&
        input.minMinutes > input.maxMinutes) {
      errors.push("Minimum duration cannot be longer than maximum duration.");
    }
    if (errors.length) return { ok: false, errors, config: null };
    return {
      ok: true,
      errors: [],
      config: {
        cardCount: input.cardCount,
        difficulty: input.difficulty,
        minMinutes: input.minMinutes,
        maxMinutes: input.maxMinutes
      }
    };
  }

  function resolveAvailableControls(available) {
    if (available === undefined || available === null) return CONTROL_ORDER.slice();
    if (!Array.isArray(available)) return [];
    const seen = new Set();
    const result = [];
    for (const raw of available) {
      const id = String(raw || "");
      if (!CONTROL_ORDER.includes(id) || seen.has(id)) continue;
      seen.add(id);
      result.push(id);
    }
    return result;
  }

  function generateCardControls(profile, pool, targetInput, ctx) {
    const target = Math.max(1, Math.min(targetInput, pool.length));
    const remaining = pool.slice();
    const chosen = [];
    const tiers = [1, 2, 3, 4];
    let guard = 0;
    while (chosen.length < target && remaining.length && guard < 120) {
      guard++;
      const pickIndex = Math.floor(ctx.raw() * remaining.length) % remaining.length;
      const controlId = remaining.splice(pickIndex, 1)[0];
      const rolledTier = pickTier(profile, ctx.raw());
      // Fallback tiers only run when the rolled tier conflicts with the
      // current combination; the injected RNG keeps ordering deterministic.
      const order = [rolledTier].concat(
        tiers.filter(tier => tier !== rolledTier)
          .map(tier => ({ tier, key: ctx.raw() }))
          .sort((a, b) => a.key - b.key)
          .map(item => item.tier)
      );
      for (const tier of order) {
        const payload = buildControlPayload(controlId, tier, ctx);
        if (!payload || !validateControlPayload(controlId, payload)) continue;
        const candidate = { controlId, payload, severity: tier };
        const sensoryCount = chosen.filter(entry => isSensoryControl(entry.controlId)).length +
          (isSensoryControl(controlId) ? 1 : 0);
        if (sensoryCount > profile.maxSensory) continue;
        if (chosen.some(entry => entriesConflict(entry, candidate))) continue;
        chosen.push(candidate);
        break;
      }
    }
    return chosen;
  }

  function chooseControlCount(profile, poolSize, raw) {
    if (poolSize <= 0) return 0;
    const choices = profile.counts
      .map(entry => [Math.max(1, Math.min(entry[0], poolSize)), entry[1]]);
    if (!choices.length) return Math.min(1, poolSize);
    const picked = pickWeighted(choices, raw);
    return Math.max(1, Math.min(Number(picked) || 1, poolSize));
  }

  function rollDurationMinutes(minMinutes, maxMinutes, rng) {
    if (minMinutes >= maxMinutes) return minMinutes;
    const raw = rawRandom(rng);
    return Math.max(minMinutes, Math.min(maxMinutes, minMinutes + Math.floor(raw * (maxMinutes - minMinutes + 1))));
  }

  function generateOffer(options = {}) {
    const validated = validateOfferInput(options);
    if (!validated.ok) return { ok: false, errors: validated.errors, offer: null };
    const config = validated.config;
    const profile = DIFFICULTY_PROFILES[config.difficulty];
    const pool = resolveAvailableControls(options.availableControls);
    if (!pool.length) {
      return { ok: false, errors: ["No eligible controls are available for Tarot Cards."], offer: null };
    }
    const rng = typeof options.rng === "function" ? options.rng : Math.random;
    const ctx = createRollContext(rng, profile.bias);
    const titles = shuffled(TAROT_TITLES, rng);
    const cards = [];
    for (let i = 0; i < config.cardCount; i++) {
      let minutes = rollDurationMinutes(config.minMinutes, config.maxMinutes, rng);
      const targetCount = chooseControlCount(profile, pool.length, ctx.raw());
      const controls = generateCardControls(profile, pool, targetCount, ctx);
      if (!controls.length) {
        return { ok: false, errors: ["Could not generate a valid Tarot Card from the available controls."], offer: null };
      }
      if (minutes === undefined) minutes = config.minMinutes;
      cards.push({
        id: "card-" + (i + 1),
        title: titles[i % titles.length],
        durationMs: minutes * 60000,
        controls
      });
    }
    const offer = {
      difficulty: config.difficulty,
      cardCount: config.cardCount,
      minMinutes: config.minMinutes,
      maxMinutes: config.maxMinutes,
      cards
    };
    const bounds = { minMinutes: config.minMinutes, maxMinutes: config.maxMinutes };
    const errors = [];
    for (const card of cards) {
      const result = validateCard(card, bounds);
      if (!result.ok) errors.push(...result.errors);
    }
    if (JSON.stringify(offer).length + 1024 > MAX_PAYLOAD_CHARS) {
      errors.push("Generated Tarot Cards exceed the safe payload size.");
    }
    if (errors.length) return { ok: false, errors, offer: null };
    return { ok: true, errors: [], offer: clone(offer) };
  }

  // ---- Card / command validation -----------------------------------------

  function validateCard(card, bounds) {
    const errors = [];
    if (!isObject(card)) return { ok: false, errors: ["Tarot Card must be an object."] };
    if (!hasExactKeys(card, ["id", "title", "durationMs", "controls"])) {
      errors.push("Tarot Card has unexpected or missing fields.");
      return { ok: false, errors };
    }
    if (typeof card.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,23}$/.test(card.id)) {
      errors.push("Tarot Card id is invalid.");
    }
    if (typeof card.title !== "string" || !card.title.trim() || card.title.length > 48 ||
        /[\u0000-\u001f\u007f]/.test(card.title)) {
      errors.push("Tarot Card title is invalid.");
    }
    if (!Number.isInteger(card.durationMs) || card.durationMs < 60000 ||
        card.durationMs % 60000 !== 0) {
      errors.push("Tarot Card duration must be a whole number of minutes.");
    } else if (bounds && isObject(bounds)) {
      if (Number.isInteger(bounds.minMinutes) && card.durationMs < bounds.minMinutes * 60000) {
        errors.push("Tarot Card duration is shorter than the minimum.");
      }
      if (Number.isInteger(bounds.maxMinutes) && card.durationMs > bounds.maxMinutes * 60000) {
        errors.push("Tarot Card duration is longer than the maximum.");
      }
    }
    if (!Array.isArray(card.controls) || card.controls.length < 1 ||
        card.controls.length > CONTROL_ORDER.length) {
      errors.push("Tarot Card must contain at least one valid control.");
      return { ok: errors.length === 0, errors };
    }
    const normalized = [];
    const seen = new Set();
    for (const entry of card.controls) {
      if (!isObject(entry) || !hasExactKeys(entry, ["controlId", "payload", "severity"])) {
        errors.push("Tarot Card control entry is invalid.");
        continue;
      }
      if (!CONTROL_ORDER.includes(entry.controlId)) {
        errors.push("Tarot Card contains an unsupported control: " + String(entry.controlId));
        continue;
      }
      if (seen.has(entry.controlId)) {
        errors.push("Tarot Card contains duplicate control: " + entry.controlId);
        continue;
      }
      seen.add(entry.controlId);
      if (!isInt(entry.severity, 1, 4)) {
        errors.push("Tarot Card severity is invalid for " + entry.controlId);
        continue;
      }
      if (!validateControlPayload(entry.controlId, entry.payload)) {
        errors.push("Tarot Card payload is invalid for " + entry.controlId);
        continue;
      }
      normalized.push(entry);
    }
    if (normalized.length && controlsConflictForCard(normalized)) {
      errors.push("Tarot Card contains incompatible settings.");
    }
    return { ok: errors.length === 0, errors };
  }

  function validateOfferPayload(payload) {
    const errors = [];
    const allowed = ["phase", "sessionId", "difficulty", "cardCount", "minMinutes", "maxMinutes", "cards"];
    if (!isObject(payload) || !hasExactKeys(payload, allowed)) {
      return { ok: false, errors: ["Tarot offer payload has unexpected or missing fields."], offer: null };
    }
    if (payload.phase !== "offer") errors.push("Tarot offer phase is invalid.");
    if (typeof payload.sessionId !== "string" || !SESSION_ID_PATTERN.test(payload.sessionId)) {
      errors.push("Tarot session id is invalid.");
    }
    const inputResult = validateOfferInput({
      cardCount: payload.cardCount,
      difficulty: payload.difficulty,
      minMinutes: payload.minMinutes,
      maxMinutes: payload.maxMinutes
    });
    if (!inputResult.ok) errors.push(...inputResult.errors);
    if (!Array.isArray(payload.cards) || payload.cards.length !== payload.cardCount) {
      errors.push("Tarot card count does not match the cards.");
    } else if (inputResult.ok) {
      const ids = new Set();
      const bounds = { minMinutes: payload.minMinutes, maxMinutes: payload.maxMinutes };
      payload.cards.forEach((card, index) => {
        const result = validateCard(card, bounds);
        if (!result.ok) {
          for (const error of result.errors) errors.push("Card " + (index + 1) + ": " + error);
          return;
        }
        if (ids.has(card.id)) errors.push("Card " + (index + 1) + ": duplicate card id.");
        ids.add(card.id);
        if (card.id !== "card-" + (index + 1)) errors.push("Card " + (index + 1) + ": card id must match its position.");
      });
    }
    if (errors.length) return { ok: false, errors, offer: null };
    if (JSON.stringify(payload).length > MAX_PAYLOAD_CHARS) {
      return { ok: false, errors: ["Tarot offer exceeds the safe payload size."], offer: null };
    }
    return { ok: true, errors: [], offer: clone(payload) };
  }

  function validateEndPayload(payload) {
    if (!isObject(payload) || !hasExactKeys(payload, ["phase", "sessionId"])) {
      return { ok: false, errors: ["Tarot end payload has unexpected or missing fields."] };
    }
    if (payload.phase !== "end") return { ok: false, errors: ["Tarot end phase is invalid."] };
    if (typeof payload.sessionId !== "string" || !SESSION_ID_PATTERN.test(payload.sessionId)) {
      return { ok: false, errors: ["Tarot session id is invalid."] };
    }
    return { ok: true, errors: [], sessionId: payload.sessionId };
  }

  function validateCommandPayload(payload) {
    if (!isObject(payload)) return { ok: false, errors: ["Tarot command payload must be an object."], kind: null };
    if (payload.phase === "offer") {
      const result = validateOfferPayload(payload);
      return result.ok
        ? { ok: true, errors: [], kind: "offer", offer: result.offer }
        : { ok: false, errors: result.errors, kind: null };
    }
    if (payload.phase === "end") {
      const result = validateEndPayload(payload);
      return result.ok
        ? { ok: true, errors: [], kind: "end", sessionId: result.sessionId }
        : { ok: false, errors: result.errors, kind: null };
    }
    return { ok: false, errors: ["Unsupported Tarot Cards command phase."], kind: null };
  }

  function validateBaseline(entry) {
    if (!isObject(entry) || !hasExactKeys(entry, ["existed", "enabled", "payload"])) return false;
    if (typeof entry.existed !== "boolean" || typeof entry.enabled !== "boolean") return false;
    if (!entry.existed) return entry.enabled === false && entry.payload === null;
    return isObject(entry.payload);
  }

  function validateActivePayload(payload) {
    const errors = [];
    const keys = [
      "phase", "sessionId", "difficulty", "cardCount", "minMinutes", "maxMinutes",
      "selectedCardId", "selectedCard", "startedAt", "deadlineAt", "durationMs",
      "applied", "baselines", "failures", "createdAt", "offerExpiresAt"
    ];
    if (!isObject(payload) || !hasExactKeys(payload, keys)) {
      return { ok: false, errors: ["Tarot active payload has unexpected or missing fields."] };
    }
    if (payload.phase !== "active") errors.push("Tarot active phase is invalid.");
    if (typeof payload.sessionId !== "string" || !SESSION_ID_PATTERN.test(payload.sessionId)) {
      errors.push("Tarot session id is invalid.");
    }
    const inputResult = validateOfferInput({
      cardCount: payload.cardCount,
      difficulty: payload.difficulty,
      minMinutes: payload.minMinutes,
      maxMinutes: payload.maxMinutes
    });
    if (!inputResult.ok) errors.push(...inputResult.errors);
    const cardResult = validateCard(payload.selectedCard, inputResult.ok
      ? { minMinutes: payload.minMinutes, maxMinutes: payload.maxMinutes } : null);
    if (!cardResult.ok) errors.push(...cardResult.errors);
    if (payload.selectedCardId !== payload.selectedCard?.id) errors.push("Selected card id mismatch.");
    if (!Number.isInteger(payload.durationMs) || payload.durationMs !== payload.selectedCard?.durationMs) {
      errors.push("Active duration does not match the selected card.");
    }
    if (!Number.isSafeInteger(payload.startedAt) || payload.startedAt <= 0 ||
        !Number.isSafeInteger(payload.deadlineAt) ||
        payload.deadlineAt - payload.startedAt !== payload.durationMs) {
      errors.push("Active deadline is invalid.");
    }
    if (!Number.isSafeInteger(payload.createdAt) || !Number.isSafeInteger(payload.offerExpiresAt) ||
        payload.offerExpiresAt <= payload.createdAt) {
      errors.push("Offer timestamps are invalid.");
    }
    const cardControls = Array.isArray(payload.selectedCard?.controls) ? payload.selectedCard.controls : [];
    const cardById = new Map(cardControls.map(entry => [entry.controlId, entry]));
    if (!Array.isArray(payload.applied) || payload.applied.length < 1) {
      errors.push("Active Tarot Card has no applied controls.");
    } else {
      const seen = new Set();
      for (const entry of payload.applied) {
        if (!isObject(entry) || !hasExactKeys(entry, ["controlId", "payload", "revision", "operationId"])) {
          errors.push("Applied control entry is invalid.");
          continue;
        }
        const cardEntry = cardById.get(entry.controlId);
        if (!cardEntry) {
          errors.push("Applied control is not part of the selected card: " + String(entry.controlId));
          continue;
        }
        if (seen.has(entry.controlId)) errors.push("Duplicate applied control: " + entry.controlId);
        seen.add(entry.controlId);
        if (!sameJSON(entry.payload, cardEntry.payload)) {
          errors.push("Applied control payload differs from the selected card: " + entry.controlId);
        }
        if (!isInt(entry.revision, 1, 1000000)) errors.push("Applied control revision is invalid.");
        if (typeof entry.operationId !== "string" || !OPERATION_ID_PATTERN.test(entry.operationId)) {
          errors.push("Applied control operation id is invalid.");
        }
      }
    }
    if (!isObject(payload.baselines)) {
      errors.push("Tarot baselines are missing.");
    } else {
      for (const [controlId, baseline] of Object.entries(payload.baselines)) {
        if (!cardById.has(controlId)) errors.push("Baseline references an unknown control: " + controlId);
        if (!validateBaseline(baseline)) errors.push("Baseline is invalid for " + controlId);
      }
    }
    if (!Array.isArray(payload.failures)) {
      errors.push("Tarot failures must be a list.");
    } else {
      for (const failure of payload.failures) {
        if (!isObject(failure) || !hasExactKeys(failure, ["controlId", "message"])) {
          errors.push("Tarot failure entry is invalid.");
          continue;
        }
        if (!cardById.has(failure.controlId)) errors.push("Failure references an unknown control.");
        if (typeof failure.message !== "string" || !failure.message || failure.message.length > 240) {
          errors.push("Tarot failure message is invalid.");
        }
      }
    }
    if (errors.length) return { ok: false, errors };
    if (JSON.stringify(payload).length > MAX_PAYLOAD_CHARS) {
      return { ok: false, errors: ["Tarot active payload exceeds the safe payload size."] };
    }
    return { ok: true, errors: [], active: clone(payload) };
  }

  // ---- Descriptions and formatting ---------------------------------------

  function describeBlindness(payload) {
    const coverage = { room: "room", chat: "chat", both: "room & chat" };
    const lines = [];
    if (payload.blurEnabled) lines.push("Blur " + payload.blurStrength + "% (" + (coverage[payload.blurCoverage] || payload.blurCoverage) + ")");
    if (payload.blackoutEnabled) lines.push("Blackout " + payload.blackoutOpacity + "% (" + (coverage[payload.blackoutCoverage] || payload.blackoutCoverage) + ")");
    return lines;
  }

  function describeSedate(payload) {
    const lines = [];
    if (payload.blockSelfEscape) lines.push("Cannot escape restraints");
    if (payload.blockTyingOthers) lines.push("Cannot tie others");
    if (payload.blockCommunication) lines.push("Outgoing chat blocked");
    return lines;
  }

  function describeInterface(payload) {
    const lines = [];
    if (payload.blockLeaving) lines.push("Leaving blocked");
    if (payload.blockWardrobe) lines.push("Wardrobe blocked");
    if (payload.blockPlayerInteraction) lines.push("Player interaction blocked");
    if (payload.blockSelf) lines.push("Self-selection blocked");
    return lines;
  }

  function describeDistortion(payload) {
    const lines = ["Overall intensity " + payload.intensity + "% · speed " + payload.speed + "%"];
    const effects = payload.effects;
    if (effects.chromatic.enabled) {
      lines.push("Chromatic aberration: separation " + effects.chromatic.separation + "% · intensity " +
        effects.chromatic.intensity + "%" + (effects.chromatic.pulse ? " · pulsing" : ""));
    }
    if (effects.warp.enabled) {
      lines.push("Screen warp: intensity " + effects.warp.intensity + "% · scale " + effects.warp.scale +
        "% · speed " + effects.warp.speed + "% · " + effects.warp.direction +
        (effects.warp.animated ? " · animated" : ""));
    }
    if (effects.static.enabled) {
      lines.push("Static noise: intensity " + effects.static.intensity + "% · density " + effects.static.density +
        "% · frequency " + effects.static.frequency + "% · opacity " + effects.static.opacity + "%" +
        (effects.static.bursts ? " · bursts" : ""));
    }
    if (effects.glitch.enabled) {
      lines.push("Glitch bursts: frequency " + effects.glitch.frequency + "% · duration " + effects.glitch.duration +
        " ms · intensity " + effects.glitch.intensity + "% · randomization " + effects.glitch.randomization +
        "% · burst chance " + effects.glitch.burstProbability + "%");
    }
    if (effects.haze.enabled) {
      lines.push("Haze: blur " + effects.haze.blur + "% · opacity " + effects.haze.opacity + "% · " +
        effects.haze.edge + " edge · tint " + (effects.haze.tintEnabled ? effects.haze.tint : "none"));
    }
    if (effects.color.enabled) {
      lines.push("Colour shift: hue " + effects.color.hue + "° · saturation " + effects.color.saturation +
        "% · contrast " + effects.color.contrast + "% · brightness " + effects.color.brightness + "% · tint " +
        (effects.color.tintEnabled ? effects.color.tint + " at " + effects.color.tintOpacity + "%" : "none"));
    }
    if (effects.vignette.enabled) {
      lines.push("Vignette: darkness " + effects.vignette.darkness + "% · radius " + effects.vignette.radius +
        "% · feather " + effects.vignette.feather + "% · " + effects.vignette.shape);
    }
    return lines;
  }

  function describeTunnel(payload) {
    const modeLabels = { fixed: "Fixed", cursor: "Follows cursor", offset: "Offset", dynamic: "Dynamic drift" };
    const lines = [];
    lines.push(payload.viewMode === "focus-blur" ? "Focus Blur view · " + payload.shape + " shape" : "Tunnel view · " + payload.shape + " shape");
    lines.push("Vision radius " + payload.radius + "% · darkness " + payload.darkness + "% · soft edge " + payload.softness + "%");
    lines.push("Motion: " + (modeLabels[payload.mode] || payload.mode) + " · transition " + payload.transitionMs + " ms" +
      (payload.breathing ? " · breathing ±" + payload.breathingDepth + "%" : " · breathing off (depth " + payload.breathingDepth + "%)"));
    lines.push("Offsets " + payload.offsetX + ", " + payload.offsetY + " · sensitivity " + payload.sensitivity +
      " · smoothing " + payload.smoothing + " · lag " + payload.lag);
    lines.push("Drift radius " + payload.minRadius + "–" + payload.maxRadius + "% · change speed " +
      payload.changeSpeed + " · randomness " + payload.randomness);
    if (payload.focusBlur) {
      const blur = payload.focusBlur;
      lines.push("Focus Blur settings: intensity " + blur.intensity + "% · max " + blur.maxBlur + "% · softness " +
        blur.softness + "% · falloff " + blur.falloff + "% · clarity " + blur.clarity + "% · variation " + blur.variation + "%");
    }
    return lines;
  }

  function describeSpeech(payload) {
    const lines = [];
    if (payload.shouting.enabled) lines.push("Shouting filter at " + payload.shouting.threshold + "%");
    if (payload.maxWords.enabled) lines.push("Maximum " + payload.maxWords.value + " word" + (payload.maxWords.value === 1 ? "" : "s") + " per message");
    if (payload.minWords.enabled) lines.push("Minimum " + payload.minWords.value + " word" + (payload.minWords.value === 1 ? "" : "s") + " per message");
    if (payload.maxCharsPerWord.enabled) lines.push("Words over " + payload.maxCharsPerWord.value + " characters restricted");
    if (payload.presets.enabled) {
      const animal = String(payload.presets.animal || "cat");
      const intensity = String(payload.presets.intensity || "light");
      lines.push("Speech preset: " + animal.charAt(0).toUpperCase() + animal.slice(1) + " (" + intensity + ")");
    }
    if (payload.blockedWords.length) lines.push(payload.blockedWords.length + " blocked word" + (payload.blockedWords.length === 1 ? "" : "s"));
    if (payload.replacements.length) lines.push(payload.replacements.length + " word replacement" + (payload.replacements.length === 1 ? "" : "s"));
    return lines;
  }

  function describeControl(controlId, payload) {
    const title = CONTROL_LABELS[controlId] || String(controlId || "Control");
    if (!isObject(payload)) return { title, lines: [] };
    let lines = [];
    if (controlId === "blindness") lines = describeBlindness(payload);
    else if (controlId === "sedate") lines = describeSedate(payload);
    else if (controlId === "interface-control") lines = describeInterface(payload);
    else if (controlId === "distortion") lines = describeDistortion(payload);
    else if (controlId === "tunnel-vision") lines = describeTunnel(payload);
    else if (controlId === "speech-controls") lines = describeSpeech(payload);
    else if (controlId === "input-scrambler" && payload.enabled) lines = ["Typed letters scrambled (" + payload.chance + "% chance)"];
    else if (controlId === "chat-scrambler" && payload.enabled) {
      lines = [
        "Chat display: " + (CHAT_STYLE_LABELS[payload.style] || payload.style) + " · " + payload.intensity + "% intensity",
        "Custom symbols: " + payload.customSymbols
      ];
    } else if (controlId === "words") lines = ["Chat allowance: " + payload.limit + " word" + (payload.limit === 1 ? "" : "s")];
    return { title, lines };
  }

  function formatDuration(ms) {
    const totalSeconds = Math.max(0, Math.round((Number(ms) || 0) / 1000));
    const totalMinutes = Math.floor(totalSeconds / 60);
    if (totalSeconds > 0 && totalMinutes === 0) {
      return totalSeconds + " second" + (totalSeconds === 1 ? "" : "s");
    }
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours > 0) {
      return hours + " hour" + (hours === 1 ? "" : "s") +
        (minutes > 0 ? " " + minutes + " minute" + (minutes === 1 ? "" : "s") : "");
    }
    return minutes + " minute" + (minutes === 1 ? "" : "s");
  }

  function formatRange(minMinutes, maxMinutes) {
    return formatDuration(minMinutes * 60000) + " to " + formatDuration(maxMinutes * 60000);
  }

  function formatCountdown(ms) {
    const total = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    const pad = value => String(value).padStart(2, "0");
    return hours > 0 ? hours + ":" + pad(minutes) + ":" + pad(seconds) : pad(minutes) + ":" + pad(seconds);
  }

  function createSessionId(rng) {
    const random = typeof rng === "function" ? rng : Math.random;
    let suffix = "";
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
    for (let i = 0; i < 8; i++) {
      suffix += alphabet[Math.floor(rawRandom(random) * alphabet.length) % alphabet.length];
    }
    return "tc-" + Date.now().toString(36) + "-" + suffix;
  }

  function isActivePhase(phase) {
    return phase === "active";
  }

  function isOfferPhase(phase) {
    return OFFER_PHASES.includes(phase);
  }

  function isTerminalPhase(phase) {
    return TERMINAL_PHASES.includes(phase);
  }

  // Executors may canonicalise a stored payload by adding fields (for example
  // Blindness stores timer/timerState alongside the visual fields). Compare
  // only the fields the Tarot Card applied; extra handler fields are ignored.
  function valueMatchesApplied(appliedValue, liveValue) {
    if (Array.isArray(appliedValue) || Array.isArray(liveValue)) {
      if (!Array.isArray(appliedValue) || !Array.isArray(liveValue)) return false;
      if (appliedValue.length !== liveValue.length) return false;
      for (let i = 0; i < appliedValue.length; i++) {
        if (!valueMatchesApplied(appliedValue[i], liveValue[i])) return false;
      }
      return true;
    }
    if (isObject(appliedValue) || isObject(liveValue)) {
      if (!isObject(appliedValue) || !isObject(liveValue)) return false;
      for (const key of Object.keys(appliedValue)) {
        if (!Object.prototype.hasOwnProperty.call(liveValue, key)) return false;
        if (!valueMatchesApplied(appliedValue[key], liveValue[key])) return false;
      }
      return true;
    }
    return appliedValue === liveValue;
  }

  function payloadMatchesApplied(appliedPayload, livePayload) {
    return valueMatchesApplied(appliedPayload, livePayload);
  }

  function appliedRecordMatches(applied, liveRecord, relationshipId) {
    if (!isObject(applied) || !isObject(liveRecord)) return false;
    if (relationshipId != null && String(liveRecord.relationshipId || "") !== String(relationshipId)) return false;
    if (liveRecord.enabled !== true) return false;
    if (Number(liveRecord.revision) !== Number(applied.revision)) return false;
    if (String(liveRecord.operationId || "") !== String(applied.operationId || "")) return false;
    return payloadMatchesApplied(applied.payload, liveRecord.payload);
  }

  function isAppliedControlAdjusted(applied, liveRecord) {
    return !appliedRecordMatches(applied, liveRecord, null);
  }

  function cardSeverity(card) {
    let highest = 0;
    for (const entry of Array.isArray(card?.controls) ? card.controls : []) {
      if (isInt(entry?.severity, 1, 4) && entry.severity > highest) highest = entry.severity;
    }
    return highest || 1;
  }

  ROOT.PuppetClientTarotCardsShared = Object.freeze({
    CONTROL_ID,
    VERSION,
    MAX_PAYLOAD_CHARS,
    CARD_COUNTS,
    DIFFICULTIES,
    DIFFICULTY_LABELS,
    SEVERITY_LABELS,
    DURATION,
    OFFER_TTL_MS,
    TRANSITION_CLOSE_MS,
    FAILURE_CLOSE_MS,
    SESSION_ID_PATTERN,
    OPERATION_ID_PATTERN,
    MAX_SENSORY_PER_CARD,
    PHASES,
    OFFER_PHASES,
    TERMINAL_PHASES,
    CONTROL_ORDER,
    SENSORY_CONTROLS,
    SUPPORTED_CONTROLS,
    CONTROL_LABELS,
    DIFFICULTY_PROFILES,
    TAROT_TITLES,
    clone,
    sameJSON,
    createSeededRng,
    generateOffer,
    validateOfferInput,
    validateControlPayload,
    validateCard,
    validateOfferPayload,
    validateEndPayload,
    validateCommandPayload,
    validateActivePayload,
    validateBaseline,
    entriesConflict,
    controlsConflictForCard,
    describeControl,
    formatDuration,
    formatRange,
    formatCountdown,
    createSessionId,
    isActivePhase,
    isOfferPhase,
    isTerminalPhase,
    isAppliedControlAdjusted,
    appliedRecordMatches,
    payloadMatchesApplied,
    cardSeverity
  });
})();
