"use strict";

// Focused tests for Speech Presets: pure shared model in Features/Speech-Rules.js.
// These are Node VM tests over the real shared module (no DOM or game runtime).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "Features/Speech-Rules.js"), "utf8");
const context = vm.createContext({ window: { console }, console, Intl });
vm.runInContext(source, context, { filename: "Features/Speech-Rules.js" });
const RULES = context.window.PuppetClientSpeechRules;

function plain(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function configWith(overrides = {}) {
  return { ...RULES.defaultConfig(), ...overrides };
}

function presetConfig(animal, intensity, enabled = true) {
  return { presets: { enabled, animal, intensity } };
}

const PRESET_PATTERNS = {
  cow: /\b(?:m{2,}o*|mo{2,})\b/gi,
  cat: /\b(?:ny+a+n*|me+w+|me+ow+|mrr+p+|pr+r+)\b/gi,
  dog: /\b(?:wo+f+|wu+f+|ru+f+|ar+f+|ba+rk+)\b/gi,
  wolf: /\b(?:a+wo+o*|how+l+|r{2,}|gr+r*)\b/gi,
  fox: /\b(?:yi+p+|he+he+|kya+|ee+p+)\b/gi,
  mouse: /\b(?:squ+e+a*k+|ee+k+|ee+p+|squ+e+)\b/gi
};

const ANIMAL_IDS = ["cow", "cat", "dog", "wolf", "fox", "mouse"];
const INTENSITY_IDS = ["light", "medium", "strong", "extreme"];

function presetSounds(text, animalId) {
  const pattern = new RegExp(PRESET_PATTERNS[animalId].source, "gi");
  const matches = String(text).match(pattern);
  return matches ? matches : [];
}

function soundCount(text, animalId) {
  return presetSounds(text, animalId).length;
}

function collapseVowels(text) {
  return String(text).replace(/([aeiou])\1+/gi, "$1");
}

test("preset metadata, defaults, validation and lenient sanitising are stable", () => {
  assert.deepEqual(plain(RULES.PRESET_ANIMALS.map(entry => entry.id)), ANIMAL_IDS);
  assert.deepEqual(plain(RULES.PRESET_ANIMALS.map(entry => entry.label)),
    ["Cow", "Cat", "Dog", "Wolf", "Fox", "Mouse"]);
  assert.deepEqual(plain(RULES.PRESET_ANIMALS.map(entry => entry.tagline)), [
    "Gentle and relaxed", "Playful and curious", "Enthusiastic and friendly",
    "Wild and confident", "Mischievous and clever", "Tiny and shy"
  ]);
  assert.deepEqual(plain(RULES.PRESET_ANIMALS.map(entry => entry.sample)),
    ["Moo~", "Nya~", "Woof!", "Awoo~", "Yip~", "Squeak~"]);
  assert.deepEqual(plain(RULES.PRESET_INTENSITIES.map(entry => entry.id)), INTENSITY_IDS);
  assert.deepEqual(plain(RULES.PRESET_INTENSITIES.map(entry => entry.label)),
    ["Light", "Medium", "Strong", "Extreme"]);
  for (const entry of RULES.PRESET_INTENSITIES) {
    assert.equal(typeof entry.description, "string");
    assert.ok(entry.description.length > 10, "intensity has a useful description");
  }
  assert.equal(Object.isFrozen(RULES.PRESET_ANIMALS), true);
  assert.equal(Object.isFrozen(RULES.PRESET_ANIMALS[0]), true);
  assert.equal(Object.isFrozen(RULES.PRESET_INTENSITIES), true);
  assert.equal(Object.isFrozen(RULES.PRESET_INTENSITIES[0]), true);
  for (const id of ANIMAL_IDS) assert.equal(RULES.isPresetAnimal(id), true);
  for (const id of INTENSITY_IDS) assert.equal(RULES.isPresetIntensity(id), true);
  for (const bad of [null, undefined, "", "dragon", "CAT", 3, {}]) {
    assert.equal(RULES.isPresetAnimal(bad), false, "rejects animal id " + String(bad));
  }
  for (const bad of [null, undefined, "", "max", "Strong", 3, {}]) {
    assert.equal(RULES.isPresetIntensity(bad), false, "rejects intensity " + String(bad));
  }

  assert.deepEqual(plain(RULES.defaultConfig().presets),
    { enabled: false, animal: "cow", intensity: "medium" });
  assert.equal(RULES.defaultConfig().enabled, true);
  assert.equal(RULES.validateConfig({}).config.presets.enabled, false);
  assert.deepEqual(plain(RULES.validateConfig({
    presets: { enabled: true, animal: "fox", intensity: "extreme" }
  }).config.presets), { enabled: true, animal: "fox", intensity: "extreme" });
  assert.deepEqual(plain(RULES.validateConfig({
    presets: { animal: "mouse" }
  }).config.presets), { enabled: false, animal: "mouse", intensity: "medium" });

  for (const bad of [
    { presets: null },
    { presets: [] },
    { presets: "cow" },
    { presets: { enabled: "yes" } },
    { presets: { animal: "dragon" } },
    { presets: { animal: "Cat" } },
    { presets: { intensity: "max" } },
    { presets: { intensity: 2 } }
  ]) {
    const result = RULES.validateConfig(bad);
    assert.equal(result.ok, false, "rejects malformed presets: " + JSON.stringify(bad));
    assert.ok(result.errors.length > 0);
  }

  // Lenient saved-data read keeps valid fields and falls back safely.
  assert.deepEqual(plain(RULES.sanitiseConfig({}).presets),
    { enabled: false, animal: "cow", intensity: "medium" });
  assert.deepEqual(plain(RULES.sanitiseConfig({ presets: "broken" }).presets),
    { enabled: false, animal: "cow", intensity: "medium" });
  assert.deepEqual(plain(RULES.sanitiseConfig({
    presets: { enabled: "true", animal: "wolf", intensity: "nonsense" }
  }).presets), { enabled: false, animal: "wolf", intensity: "medium" });
  assert.deepEqual(plain(RULES.sanitiseConfig({
    presets: { enabled: true, animal: "nonsense", intensity: "light" }
  }).presets), { enabled: true, animal: "cow", intensity: "light" });
  // Legacy records without presets keep the empty default disabled state.
  const legacy = RULES.validateConfig({
    enabled: true, blockedWords: ["bad"], replacements: ["a:b"],
    shouting: { enabled: true, threshold: 70 }
  });
  assert.equal(legacy.ok, true);
  assert.deepEqual(plain(legacy.config.presets),
    { enabled: false, animal: "cow", intensity: "medium" });
  assert.equal(plain(legacy.config.blockedWords)[0], "bad");
});

test("all six animals have distinct personalities and characteristic sounds at every intensity", () => {
  const sample = "Can you come here?";
  for (const intensity of INTENSITY_IDS) {
    const outputs = new Map();
    for (const animal of ANIMAL_IDS) {
      const output = RULES.previewSpeechPreset(sample, animal, intensity);
      outputs.set(animal, output);
      assert.ok(soundCount(output, animal) >= 1,
        animal + "/" + intensity + " adds its own sound: " + output);
      assert.ok(collapseVowels(output).includes("Can you come here"),
        animal + "/" + intensity + " keeps the original wording: " + output);
    }
    assert.equal(new Set(outputs.values()).size, ANIMAL_IDS.length,
      "each animal has a unique output at " + intensity + ": " +
      JSON.stringify([...outputs.entries()]));
    const primary = {
      cow: /moo|mmm/i, cat: /nya|mew|meow|mrrp|prr/i, dog: /woof|wuff|ruff|arf|bark/i,
      wolf: /awoo|howl|rrr|grr/i, fox: /yip|hehe|kya/i, mouse: /squeak|sque/i
    };
    for (const animal of ANIMAL_IDS) {
      assert.ok(primary[animal].test(outputs.get(animal)),
        animal + " uses its own vocabulary at " + intensity + ": " + outputs.get(animal));
    }
  }
  // Context-sensitive patterns: questions, greetings and exclamations keep meaning.
  for (const animal of ANIMAL_IDS) {
    const question = RULES.previewSpeechPreset("Where are you going?", animal, "strong");
    assert.match(question, /\?/, animal + " keeps question punctuation");
    assert.ok(soundCount(question, animal) >= 1);
    const greeting = RULES.previewSpeechPreset("Hello there!", animal, "medium");
    assert.ok(greeting.includes("Hello there!"), animal + " keeps the greeting");
    assert.ok(soundCount(greeting, animal) >= 1);
    const ack = RULES.previewSpeechPreset("Yes", animal, "medium");
    assert.ok(ack.includes("Yes"), animal + " keeps a short acknowledgement");
    assert.ok(soundCount(ack, animal) >= 1);
    const uncertain = RULES.previewSpeechPreset("Maybe later", animal, "medium");
    assert.ok(uncertain.includes("Maybe later"));
    assert.ok(soundCount(uncertain, animal) >= 1);
  }
});

test("intensity levels increase expressiveness without destroying the message", () => {
  const sample = "Can you come here?";
  for (const animal of ANIMAL_IDS) {
    const light = RULES.previewSpeechPreset(sample, animal, "light");
    const medium = RULES.previewSpeechPreset(sample, animal, "medium");
    const strong = RULES.previewSpeechPreset(sample, animal, "strong");
    const extreme = RULES.previewSpeechPreset(sample, animal, "extreme");
    const counts = [light, medium, strong, extreme].map(text => soundCount(text, animal));
    assert.ok(counts[0] <= counts[1], animal + " light <= medium: " + counts.join(","));
    assert.ok(counts[1] <= counts[2], animal + " medium <= strong: " + counts.join(","));
    assert.ok(counts[2] < counts[3],
      animal + " extreme must be more pronounced than strong: " + counts.join(","));
    assert.ok(light.length < extreme.length, animal + " extreme is longer than light");
    assert.notEqual(light, medium);
    assert.notEqual(medium, strong);
    assert.notEqual(strong, extreme);
    assert.equal(counts[0], 1, animal + " light adds only one gentle sound");
    assert.ok(extreme.split(/\s+/u).length > strong.split(/\s+/u).length,
      animal + " extreme adds more words than strong");
    // Strong introduces an occasional drawn-out word; extreme keeps it.
    assert.notEqual(collapseVowels(strong), strong,
      animal + " strong draws out an eligible word: " + strong);
    assert.ok(collapseVowels(extreme).includes("Can you come here"),
      animal + " extreme keeps the original words: " + extreme);
    // Repeating the same level must be deterministic.
    assert.equal(RULES.previewSpeechPreset(sample, animal, "strong"), strong);
    assert.equal(RULES.previewSpeechPreset(sample, animal, "extreme"), extreme);
  }
});

test("names, numbers, URLs and Unicode survive every animal and intensity", () => {
  const message = "Ask Alice at 12:30 to visit https://example.com/a?b=2 and call 555-1234. Café 😀 你好!";
  for (const animal of ANIMAL_IDS) {
    for (const intensity of INTENSITY_IDS) {
      const output = RULES.previewSpeechPreset(message, animal, intensity);
      assert.ok(output.includes("Alice"), animal + "/" + intensity + " keeps the name: " + output);
      assert.ok(output.includes("12:30"), animal + "/" + intensity + " keeps the time: " + output);
      assert.ok(output.includes("555-1234"), animal + "/" + intensity + " keeps the number: " + output);
      assert.ok(output.includes("https://example.com/a?b=2"),
        animal + "/" + intensity + " keeps the URL intact: " + output);
      assert.ok(output.includes("Café"), animal + "/" + intensity + " keeps accented text: " + output);
      assert.ok(output.includes("😀"), animal + "/" + intensity + " keeps emoji: " + output);
      assert.ok(output.includes("你好"), animal + "/" + intensity + " keeps CJK text: " + output);
      assert.ok(soundCount(output, animal) >= 1);
    }
  }
  const withTitles = "Dr. Smith met Mr. Jones at 3.14 p.m. in Paris.";
  for (const animal of ANIMAL_IDS) {
    for (const intensity of INTENSITY_IDS) {
      const output = RULES.previewSpeechPreset(withTitles, animal, intensity);
      assert.ok(output.includes("Dr. Smith"), animal + "/" + intensity + " keeps titles: " + output);
      assert.ok(output.includes("Mr. Jones"), animal + "/" + intensity + " keeps titles: " + output);
      assert.ok(output.includes("3.14"), animal + "/" + intensity + " keeps decimals: " + output);
      assert.ok(output.includes("Paris"), animal + "/" + intensity + " keeps names: " + output);
    }
  }
});

test("empty, punctuation-only, short and long messages behave safely", () => {
  for (const animal of ANIMAL_IDS) {
    for (const intensity of INTENSITY_IDS) {
      for (const text of ["", "   ", "?!", "!!!", "😀😀", "..."]) {
        assert.equal(RULES.previewSpeechPreset(text, animal, intensity), text,
          animal + "/" + intensity + " leaves wordless text unchanged");
      }
      assert.equal(RULES.previewSpeechPreset("Yes", animal, intensity).includes("Yes"), true);
      assert.equal(RULES.previewSpeechPreset("Hi!", animal, intensity).includes("Hi!"), true);
      const lines = RULES.previewSpeechPreset("First line\nSecond line", animal, intensity);
      assert.ok(lines.includes("\n"), "newlines are preserved");
      assert.ok(lines.includes("First line") && lines.includes("Second line"));
    }
    const long = [
      "First sentence has several words for testing.",
      "Second sentence asks you a question?",
      "Third sentence is shorter!",
      "Fourth sentence ends the long message."
    ].join(" ");
    const output = RULES.previewSpeechPreset(long, animal, "extreme");
    for (const fragment of ["First sentence", "Second sentence", "Third sentence", "Fourth sentence"]) {
      assert.ok(collapseVowels(output).includes(fragment),
        animal + " long extreme keeps " + fragment + ": " + output);
    }
    assert.ok(soundCount(output, animal) >= 3, animal + " long extreme adds sounds");
    assert.ok(output.length < long.length * 2.5, animal + " long message growth stays bounded");
    assert.ok(soundCount(output, animal) <= 40, animal + " sound additions are capped");
  }
});

test("transformation is deterministic, varied and idempotent (no compounding)", () => {
  const sample = "Can you come here?";
  const outputsAcrossSeeds = new Set();
  for (let seed = 0; seed < 24; seed += 1) {
    const presets = { enabled: true, animal: "cat", intensity: "strong" };
    const first = RULES.applySpeechPreset(sample, presets, { seed: "seed-" + seed });
    const repeated = RULES.applySpeechPreset(sample, presets, { seed: "seed-" + seed });
    assert.equal(first, repeated, "same seed is deterministic");
    outputsAcrossSeeds.add(first);
  }
  assert.ok(outputsAcrossSeeds.size >= 2, "different seeds vary the vocabulary");

  for (const animal of ANIMAL_IDS) {
    for (const intensity of INTENSITY_IDS) {
      const presets = { enabled: true, animal, intensity };
      for (const text of [
        sample, "Hello, my friend! Can you come here? I am not sure, maybe later.",
        "Yes", "Hi!", "Call Bob at 555-1234 or see https://example.com/page now.",
        "Dr. Smith met Mr. Jones at 3.14 p.m. in Paris."
      ]) {
        const once = RULES.applySpeechPreset(text, presets);
        const twice = RULES.applySpeechPreset(once, presets);
        const thrice = RULES.applySpeechPreset(twice, presets);
        assert.equal(twice, once,
          animal + "/" + intensity + " repeated processing must not compound: " + text);
        assert.equal(thrice, once);
        assert.equal(RULES.previewSpeechPreset(once, animal, intensity), once);
      }
    }
  }
  // Generated vocalisations are detected and not wrapped again.
  assert.equal(RULES.applySpeechPreset("Moo~ hello", { enabled: true, animal: "cow", intensity: "extreme" }),
    "Moo~ hello");
  assert.equal(RULES.applySpeechPreset("Nya~ hello", { enabled: true, animal: "cat", intensity: "strong" }),
    "Nya~ hello");
  // Ordinary sentences that mention animals or their sounds are still transformed.
  for (const [animal, sentence] of [
    ["cow", "mm I will be there soon"],
    ["cat", "My cat said meow today"],
    ["dog", "Please do not bark at my dog."],
    ["wolf", "I heard a wolf howl last night."],
    ["fox", "My fox said yip today"],
    ["mouse", "Eek I saw a spider"]
  ]) {
    for (const intensity of INTENSITY_IDS) {
      const presets = { enabled: true, animal, intensity };
      const once = RULES.applySpeechPreset(sentence, presets);
      assert.notEqual(once, sentence,
        animal + "/" + intensity + " still transforms natural text: " + sentence);
      assert.equal(RULES.applySpeechPreset(once, presets), once,
        animal + "/" + intensity + " is idempotent on transformed natural text");
    }
  }
  // Multi-sentence messages vary vocabulary instead of repeating one filler.
  for (const animal of ANIMAL_IDS) {
    const multi = RULES.previewSpeechPreset("One two three four five. Six seven eight nine ten! Eleven twelve thirteen.", animal, "extreme");
    const unique = new Set(presetSounds(multi, animal).map(token => token.toLowerCase()));
    assert.ok(unique.size >= 2, animal + " varies its sounds within a message: " + multi);
  }
});

test("elongation is readable and the output length guard skips presets safely", () => {
  const presets = { enabled: true, animal: "cow", intensity: "strong" };
  const friend = RULES.applySpeechPreset("Please say friend now", presets);
  assert.ok(friend.includes("frieeend"), "digraph stays intact: " + friend);
  assert.equal(friend.includes("frieind"), false);
  assert.equal(collapseVowels(friend).includes("Please say friend now"), true);
  const loudly = RULES.applySpeechPreset("Please say loudly now", presets);
  assert.ok(loudly.includes("louuudly"), "diphthong stays intact: " + loudly);
  assert.equal(loudly.includes("louodly"), false);
  const unicode = RULES.applySpeechPreset("Please say caféhello now", presets);
  assert.ok(unicode.includes("caféhello"), "word next to non-ASCII text is not stretched: " + unicode);

  const engine = RULES.createEngine(configWith({
    presets: { enabled: true, animal: "mouse", intensity: "extreme" }
  }));
  const text = "Can you come here?";
  const unlimited = engine.evaluate(text, { maxLength: 200 });
  assert.ok(unlimited.output.length > text.length && unlimited.output !== text);
  const capped = engine.evaluate(text, { maxLength: text.length });
  assert.equal(capped.ok, true, "limit fallback does not reject the user's message");
  assert.equal(capped.output, text, "presets are skipped when their sounds would exceed maxLength");
  assert.equal(engine.evaluate(text, { maxLength: 0 }).output, unlimited.output,
    "invalid maxLength is ignored");
});

test("engine pipeline applies presets after replacements and keeps existing rules intact", () => {
  const plainEngine = RULES.createEngine(configWith({}));
  assert.equal(plainEngine.evaluate("I hate this room").output, "I hate this room",
    "disabled presets leave output unchanged");

  const dormant = RULES.createEngine(configWith({
    presets: { enabled: false, animal: "dog", intensity: "extreme" }
  }));
  assert.equal(dormant.evaluate("I hate this room").output, "I hate this room",
    "a saved but disabled preset is inactive");
  assert.equal(dormant.evaluate("I hate this room").ok, true);

  const replacementThenPreset = RULES.createEngine(configWith({
    replacements: [{ from: "hate", to: "love", mode: "chance", chance: 100 }],
    presets: { enabled: true, animal: "cat", intensity: "medium" }
  }));
  const replaced = replacementThenPreset.evaluate("I hate this room");
  assert.equal(replaced.ok, true);
  assert.ok(replaced.output.includes("I love this room"),
    "replacement runs before the preset: " + replaced.output);
  assert.ok(!replaced.output.includes("hate"));
  assert.ok(soundCount(replaced.output, "cat") >= 1, "preset transformation runs: " + replaced.output);

  // Blocked words and shouting are still checked on the replaced text before presets.
  const blocked = RULES.createEngine(configWith({
    blockedWords: ["bad"],
    presets: { enabled: true, animal: "dog", intensity: "extreme" }
  }));
  const blockedOutcome = blocked.evaluate("this is bad");
  assert.equal(blockedOutcome.ok, false);
  assert.equal(blockedOutcome.reason, "blocked-word");
  assert.equal(blockedOutcome.output, "this is bad", "blocked output has no animal sounds");
  const replacementBlocked = RULES.createEngine(configWith({
    blockedWords: ["bad"],
    replacements: [{ from: "hate", to: "bad" }],
    presets: { enabled: true, animal: "fox", intensity: "strong" }
  }));
  assert.equal(replacementBlocked.evaluate("I hate this").reason, "blocked-word");

  // Limits count the replaced text, never the added animal sounds.
  const limited = RULES.createEngine(configWith({
    maxWords: { enabled: true, value: 4 },
    minWords: { enabled: true, value: 2 },
    maxCharsPerWord: { enabled: true, value: 4 },
    presets: { enabled: true, animal: "dog", intensity: "extreme" }
  }));
  const within = limited.evaluate("Come here");
  assert.equal(within.ok, true, "sounds do not trigger word-length limits: " + within.output);
  assert.ok(soundCount(within.output, "dog") >= 1);
  assert.equal(limited.evaluate("One two three four five").reason, "maxWords");
  assert.equal(limited.evaluate("One").reason, "minWords");
  assert.equal(limited.evaluate("Large word").reason, "maxCharsPerWord");

  // Shouting checks happen before dog's uppercase extreme sounds are added.
  const shouting = RULES.createEngine(configWith({
    shouting: { enabled: true, threshold: 60 },
    presets: { enabled: true, animal: "dog", intensity: "extreme" }
  }));
  assert.equal(shouting.evaluate("STOP THAT NOW").reason, "shouting");
  const calm = shouting.evaluate("hello there friend");
  assert.equal(calm.ok, true, "normal text passes shouting check before uppercase sounds");
  assert.ok(calm.output.includes("WOOF!") || /[A-Z]{2,}/.test(calm.output),
    "extreme dog can still add uppercase sounds after the check: " + calm.output);

  // Forced Speech-style seed makes the preset output deterministic across retries.
  const seeded = RULES.createEngine(configWith({
    presets: { enabled: true, animal: "wolf", intensity: "strong" }
  }));
  const one = seeded.evaluate("Can you come here?", { seed: "op-1" });
  const two = seeded.evaluate("Can you come here?", { seed: "op-1" });
  assert.equal(one.output, two.output);
  assert.ok(soundCount(one.output, "wolf") >= 1);
  assert.equal(seeded.evaluate(one.output, { seed: "op-1" }).output, one.output,
    "already-transformed output is not enhanced again");
});

test("applySpeechPreset and previewSpeechPreset are pure and preview always transforms", () => {
  const input = "Can you come here?";
  assert.equal(RULES.applySpeechPreset(input), input);
  assert.equal(RULES.applySpeechPreset(input, null), input);
  assert.equal(RULES.applySpeechPreset(input, { enabled: false, animal: "cat", intensity: "strong" }), input);
  assert.equal(RULES.applySpeechPreset(null, { enabled: true, animal: "cow", intensity: "light" }), "");
  const enabled = { enabled: true, animal: "cat", intensity: "strong" };
  assert.equal(RULES.applySpeechPreset(input, enabled), RULES.previewSpeechPreset(input, "cat", "strong"));
  assert.equal(RULES.previewSpeechPreset(input, "invalid-animal", "invalid-intensity"),
    RULES.previewSpeechPreset(input, "cow", "medium"), "invalid preview ids fall back safely");
  assert.ok(soundCount(RULES.previewSpeechPreset(input, "cat", "strong"), "cat") >= 1);
  assert.ok(collapseVowels(RULES.previewSpeechPreset(input, "dog", "extreme")).includes("Can you come here"));
  // Preview has no side effects on the supplied config object.
  const config = { enabled: false, animal: "mouse", intensity: "light" };
  const snapshot = plain(config);
  RULES.previewSpeechPreset(input, config.animal, config.intensity);
  assert.deepEqual(plain(config), snapshot);
  // Disabled configs never produce sounds through the engine/preview path.
  assert.equal(RULES.previewSpeechPreset("", "cat", "strong"), "");
});
