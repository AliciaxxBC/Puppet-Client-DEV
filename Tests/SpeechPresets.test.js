"use strict";

// Focused tests for Speech Presets: deterministic linguistic translators in
// Features/Speech-Rules.js. Node VM tests over the real shared module.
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

const ANIMAL_IDS = ["baby", "cat", "dog", "cow", "wolf", "fox", "mouse"];
const INTENSITY_IDS = ["light", "medium", "strong", "extreme"];
const CORPUS = [
  "Hello, how are you?",
  "Can you come here?",
  "I love you.",
  "I don't know what to do.",
  "Thank you very much.",
  "No, I don't want that.",
  "What are you doing?",
  "I'm going to sleep now.",
  "Please wait for me.",
  "That is really cute!"
];

// Sound/babble patterns used only to measure how much of the output is extra
// expressions rather than translated wording.
const SOUND_PATTERNS = {
  baby: /\b(?:ba-ba|da-da|ma-ma|goo-goo|ga-ga|agu|guga|wee|ooh)[~!?]*/gi,
  cat: /\b(?:Nya+|Nyan+|Nyaa+|Mew+|Meow+|Mrrp+|Prr+)(?:\s+(?:nya+|nyan+|mew+|mrrp+))?[~!?]+/gi,
  dog: /\b(?:Woof|Wuff|Ruff|Arf|Bark|WOOF|RUFF|ARF)(?:\s+[A-Za-z]+)*[!?~]+|\b(?:woof|wuff)~/g,
  cow: /\b(?:[Mm]{2,}[Oo]*|[Mm][Oo]{2,})(?:\s+(?:moo+|mmm+|Moo+|Mmm+))*\s*[~!?]+/g,
  wolf: /\b(?:Awoo+|AWOO+|Rrr+|Grr+|Howl+)(?:\s+(?:awoo+|Awoo+|Rrr+|Grr+))*[~!?]+/gi,
  fox: /\b(?:Yip(?:-yip)?|Hehe|Kya+|Eep+)(?:\s+(?:yip+|hehe|kya|eep))?[~!?]+/gi,
  mouse: /\b(?:Squeak+|Squeeeak+|Squeee+|Eep+|Eeep+|Eek+)(?:\s+(?:squeak+|eep+|eek))?[~!?]+/gi
};

const SIGNATURES = {
  baby: /hewwo|hii|\baw\b|yoo|wuv|pwease|sowwy|tank|dun't|\bdoo\b|\bith\b|weawwy|seep|yesh|ba-ba|da-da|ma-ma|goo-goo|ga-ga|\bagu\b|guga|\bwee\b|\booh\b|gonna|wanna|dunno|\bwut\b|\bdat\b|\bwif\b|kyoot|okie|sweepy|hewe|fow/i,
  cat: /nya|nyu|nyo|nye|meow|maow|nyight|pwease|sowwy|oki-doki|kyute|nekyon|purr|hiss|lurv|mewn|tank nyu/i,
  dog: /henlo|\bya\b|\byur\b|plez|nope|\byep\b|wut|snooze|pawsome|woof|wuff|ruff|arf|bark|heckin|pup|\bgoin\b|\bdoin\b/i,
  cow: /mo{2,}|mhmm|mm-mm|mmkay|oo{2,}|aa{2,}|ee{2,}|uu{2,}/i,
  wolf: /awoo|howl|rrr|grr|\bye\b|\byer\b|\bken\b|\bnay\b|\bbide\b|truly|slumber|thank ye|pack|moon/i,
  fox: /yip|hehe|kya|\bya\b|\byer\b|\bnah\b|pretty please|foxy|awfully|dunno|sly|snoopy|righto|\bgoin\b|\bdoin\b/i,
  mouse: /squ+e|eep|eek|y-you|w-what|p-please|d-don't|n-no|like-like|thankies|\bnap\b|weally|cutesy|hewe|skitter/i
};

const FORBIDDEN_MARKERS = {
  baby: /\bny[a-z]|meow|mrrp|purr|kyute|woof|wuff|ruff|\barf\b|\bbark\b|awoo|howl|\bgrr+\b|rrr|moo|squeak|\beek\b/i,
  cat: /hewwo|sowwy|wittle|\bwuv\b|\byoo\b|ba-ba|goo-goo|ga-ga|woof|wuff|ruff|awoo|squeak|\bmoo\b/i,
  cow: /\bny[a-z]|meow|woof|wuff|ruff|\barf\b|bark|awoo|howl|\bgrr|rrr|squeak|\beek\b|yip|hehe|hewwo|wittle|\bwuv\b|ba-ba|goo-goo/i,
  dog: /\bawoo|howl|rrr|grr|\bpack\b|\bken\b|\bye\b|nyan|nyu|meow|squeak|\bmoo\b/i,
  wolf: /\bwoof|wuff|ruff|\barf\b|\bbark|henlo|pup|nya|moo|squeak/i,
  fox: /\bsqueak|squeak|\beek\b|\bthankies\b|y-you|w-what|p-please|woof|wuff|ruff|\barf\b|bark|awoo|howl|\bmoo\b|nyan|nyu/i,
  mouse: /\byip|hehe|kya|foxy|woof|wuff|ruff|\barf\b|bark|awoo|howl|\bmoo\b|nyan|nyu|meow/i
};

function stripExpressions(text, preset) {
  return String(text)
    .replace(new RegExp(SOUND_PATTERNS[preset].source, SOUND_PATTERNS[preset].flags), " ")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.!?;:])/g, "$1")
    .trim();
}

function wordTokens(text) {
  return String(text).toLowerCase().match(/[a-z]+(?:'[a-z]+)*/g) || [];
}

function changedWordCount(original, output, preset) {
  const stripped = stripExpressions(output, preset);
  const remaining = new Set(wordTokens(stripped));
  let changed = 0;
  for (const word of wordTokens(original)) {
    if (!remaining.has(word)) changed += 1;
  }
  return changed;
}

function markerCount(text, preset) {
  const matches = String(text).match(new RegExp(SOUND_PATTERNS[preset].source, SOUND_PATTERNS[preset].flags));
  return matches ? matches.length : 0;
}

test("preset metadata, defaults, validation and lenient sanitising are stable", () => {
  assert.deepEqual(plain(RULES.PRESET_ANIMALS.map(entry => entry.id)), ANIMAL_IDS);
  assert.deepEqual(plain(RULES.PRESET_ANIMALS.map(entry => entry.label)),
    ["Baby", "Cat", "Dog", "Cow", "Wolf", "Fox", "Mouse"]);
  for (const entry of RULES.PRESET_ANIMALS) {
    assert.equal(typeof entry.tagline, "string");
    assert.ok(entry.tagline.length > 4);
    assert.equal(typeof entry.sample, "string");
    assert.ok(entry.sample.length > 1);
  }
  assert.deepEqual(plain(RULES.PRESET_INTENSITIES.map(entry => entry.id)), INTENSITY_IDS);
  assert.deepEqual(plain(RULES.PRESET_INTENSITIES.map(entry => entry.label)),
    ["Light", "Medium", "Strong", "Extreme"]);
  for (const entry of RULES.PRESET_INTENSITIES) {
    assert.ok(typeof entry.description === "string" && entry.description.length > 20);
  }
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
  assert.equal(RULES.validateConfig({}).config.presets.enabled, false);
  assert.deepEqual(plain(RULES.validateConfig({
    presets: { enabled: true, animal: "baby", intensity: "extreme" }
  }).config.presets), { enabled: true, animal: "baby", intensity: "extreme" });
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
  const badAnimal = RULES.validateConfig({ presets: { animal: "dragon" } });
  assert.match(badAnimal.errors.join(" "), /baby.*cat.*dog.*cow.*wolf.*fox.*mouse/i);

  // Lenient saved-data read keeps valid fields and falls back safely.
  assert.deepEqual(plain(RULES.sanitiseConfig({}).presets),
    { enabled: false, animal: "cow", intensity: "medium" });
  assert.deepEqual(plain(RULES.sanitiseConfig({ presets: "broken" }).presets),
    { enabled: false, animal: "cow", intensity: "medium" });
  assert.deepEqual(plain(RULES.sanitiseConfig({
    presets: { enabled: "true", animal: "baby", intensity: "nonsense" }
  }).presets), { enabled: false, animal: "baby", intensity: "medium" });
  assert.deepEqual(plain(RULES.sanitiseConfig({
    presets: { enabled: true, animal: "nonsense", intensity: "light" }
  }).presets), { enabled: true, animal: "cow", intensity: "light" });
  const legacy = RULES.validateConfig({
    enabled: true, blockedWords: ["bad"], replacements: ["a:b"],
    shouting: { enabled: true, threshold: 70 }
  });
  assert.equal(legacy.ok, true);
  assert.deepEqual(plain(legacy.config.presets),
    { enabled: false, animal: "cow", intensity: "medium" });
});

test("all seven presets translate the full corpus at every intensity without losing meaning", () => {
  for (const preset of ANIMAL_IDS) {
    for (const intensity of INTENSITY_IDS) {
      for (const input of CORPUS) {
        const label = preset + "/" + intensity + ": " + input;
        const output = RULES.previewSpeechPreset(input, preset, intensity);
        assert.notEqual(output, input, label + " must change the message");
        const stripped = stripExpressions(output, preset);
        assert.notEqual(stripped.toLowerCase(), input.toLowerCase(),
          label + " must translate words, not only add expressions: " + output);
        assert.ok(SIGNATURES[preset].test(output),
          label + " shows its preset vocabulary: " + output);
        assert.equal(FORBIDDEN_MARKERS[preset].test(output), false,
          label + " must not use another preset's markers: " + output);
        if (input.includes("?")) assert.ok(output.includes("?"), label + " keeps question mark: " + output);
        if (input.includes("!")) assert.ok(output.includes("!"), label + " keeps exclamation: " + output);
        if (/\b(?:no|don't|not)\b/i.test(input)) {
          assert.match(output, /\b(?:no|nyo|nope|nay|nah|mm-mm|n-no)\b|don['’]?t|d-don['’]t|dunno|dun't/i,
            label + " keeps negation: " + output);
        }
        assert.ok(wordTokens(stripped).length >= wordTokens(input).length - 1,
          label + " keeps the words of the message: " + output);
        assert.equal(output.includes("undefined") || output.includes("[object"), false,
          label + " has no broken output: " + output);
        assert.equal(/wanna that/i.test(output), false,
          label + " keeps want + noun grammatical: " + output);
      }
    }
  }
});

test("phrase dictionaries apply atomically and are not overwritten by word or phonetic rules", () => {
  const phraseCases = [
    ["baby", "thank you very much", "tank yoo", ["light", "medium", "strong", "extreme"]],
    ["baby", "i don't know what to do", "dunno", ["medium", "strong", "extreme"]],
    ["baby", "good night", "night-night", ["light", "medium", "strong", "extreme"]],
    ["cat", "thank you very much", "tank nyu", ["light", "medium", "strong", "extreme"]],
    ["cat", "good night", "nyaight nyaight", ["light", "medium", "strong", "extreme"]],
    ["cat", "good morning", "meowning", ["medium", "strong", "extreme"]],
    ["dog", "don't know what to do", "dunno", ["medium", "strong", "extreme"]],
    ["cow", "thank you very much", "thank moo", ["light", "medium", "strong", "extreme"]],
    ["wolf", "thank you very much", "thank ye", ["light", "medium", "strong", "extreme"]],
    ["fox", "i don't know what to do", "dunno", ["light", "medium", "strong", "extreme"]],
    ["mouse", "thank you very much", "thankies ya", ["light", "medium", "strong", "extreme"]]
  ];
  for (const [preset, input, phrase, levels] of phraseCases) {
    for (const intensity of levels) {
      const output = RULES.previewSpeechPreset(input, preset, intensity);
      assert.ok(output.toLowerCase().includes(phrase),
        preset + "/" + intensity + " keeps phrase \"" + phrase + "\": " + output);
    }
  }
  const babyUnknown = RULES.previewSpeechPreset("I don't know what to do.", "baby", "strong");
  assert.ok(babyUnknown.includes("dunno") && babyUnknown.includes("wut"),
    "phrase and word rules combine without losing words: " + babyUnknown);
  assert.equal(/dun't wut|dun't to\b/.test(babyUnknown), false,
    "baby phrase output is not overwritten by the word pass: " + babyUnknown);
  for (const intensity of INTENSITY_IDS) {
    const morning = RULES.previewSpeechPreset("good morning friend", "baby", intensity);
    if (intensity !== "light" && intensity !== "medium") {
      assert.ok(morning.includes("gud mowning") || morning.includes("gud morning"),
        "lower-case phrase is translated atomically: " + morning);
    }
  }
});

test("natural leading animal exclamations still translate and stay idempotent", () => {
  const cases = [
    ["baby", "Woof! I missed you."],
    ["cat", "Mew! I missed you."],
    ["cat", "Meow! I missed you."],
    ["dog", "Woof! I missed you."],
    ["dog", "Bark! I missed you."],
    ["cow", "Moo! I missed you, friend."],
    ["wolf", "Howl! I missed you."],
    ["fox", "Yip! I missed you."],
    ["mouse", "Eek! I saw a spider."]
  ];
  for (const [preset, input] of cases) {
    const leading = input.slice(0, input.indexOf("!") + 1);
    for (const intensity of INTENSITY_IDS) {
      const output = RULES.previewSpeechPreset(input, preset, intensity);
      const label = preset + "/" + intensity + ": " + input;
      assert.notEqual(output, input, label + " must still translate");
      assert.ok(output.includes(leading), label + " keeps the natural exclamation: " + output);
      assert.ok(changedWordCount(input, output, preset) >= 1,
        label + " must change words after the exclamation, not only add sounds: " + output);
      assert.equal(RULES.previewSpeechPreset(output, preset, intensity), output,
        label + " transformed output is a fixed point: " + output);
    }
  }
});

test("all-caps dictionary words translate with case preserved while acronyms stay protected", () => {
  const expected = {
    baby: /HEWWO/, cat: /NYANAYN/, dog: /HENLO/, cow: /MOOO/,
    wolf: /AWOO/, fox: /YIP/, mouse: /EEP/
  };
  for (const preset of ANIMAL_IDS) {
    for (const intensity of INTENSITY_IDS) {
      const input = "HELLO, PLEASE WAIT FOR ME";
      const output = RULES.previewSpeechPreset(input, preset, intensity);
      const label = preset + "/" + intensity;
      assert.notEqual(output, input, label + " changes all-caps words");
      assert.match(output, expected[preset], label + " translates a dictionary word in upper case: " + output);
      assert.equal(RULES.previewSpeechPreset(output, preset, intensity), output,
        label + " upper-case output is idempotent: " + output);
    }
  }
  const acronyms = RULES.previewSpeechPreset("NASA BCX ALICE at 12:30", "cat", "extreme");
  for (const piece of ["NASA", "BCX", "ALICE", "12:30"]) {
    assert.ok(acronyms.includes(piece), "unknown acronym or name stays protected: " + acronyms);
  }
});

test("Cat vowel-initial ny- phonetics grow by intensity without consonant corruption", () => {
  const sample = "well are a cat animal here";
  const light = RULES.previewSpeechPreset(sample, "cat", "light");
  const medium = RULES.previewSpeechPreset(sample, "cat", "medium");
  const strong = RULES.previewSpeechPreset(sample, "cat", "strong");
  const extreme = RULES.previewSpeechPreset(sample, "cat", "extreme");
  assert.ok(light.includes("are a nekyon"));
  assert.equal(light.includes("nyanimal"), false, "light has no long vowel-prefix rule: " + light);
  assert.ok(medium.includes("nyanimal") && medium.includes("are a"), "medium prefixes 4+ letter vowel words: " + medium);
  assert.equal(medium.includes("nyare"), false, "medium leaves short vowel words: " + medium);
  assert.ok(strong.includes("nyare") && strong.includes("nyanimal"), "strong prefixes 2+ letter vowel words: " + strong);
  assert.ok(extreme.includes("nyare nya nekyon nyanimal"), "extreme prefixes even single 'a': " + extreme);
  for (const [intensity, output] of [["light", light], ["medium", medium], ["strong", strong], ["extreme", extreme]]) {
    assert.equal(RULES.previewSpeechPreset(output, "cat", intensity), output,
      "cat/" + intensity + " phonetic output is idempotent: " + output);
  }
  const can = RULES.previewSpeechPreset("Can you come here?", "cat", "extreme");
  assert.equal(/\bny(?:come|here|know|to|for|do)\b/i.test(can), false,
    "cat does not prefix consonant words with ny-: " + can);
});

test("curly-apostrophe contractions use word and phrase rules safely", () => {
  const input = "I don’t know what to do, please don’t worry.";
  for (const preset of ANIMAL_IDS) {
    for (const intensity of INTENSITY_IDS) {
      const output = RULES.previewSpeechPreset(input, preset, intensity);
      const label = preset + "/" + intensity;
      assert.equal(output.includes("''") || output.includes("undefined"), false,
        label + " curly contraction is not corrupted: " + output);
      assert.ok(output.includes("don’t") || output.includes("dun’t") || output.includes("dunno") ||
        output.includes("d-don’t") || output.includes("d-dunno"),
        label + " curly contraction is handled as a contraction: " + output);
      assert.equal(RULES.previewSpeechPreset(output, preset, intensity), output,
        label + " curly contraction output is idempotent: " + output);
    }
  }
  assert.match(RULES.previewSpeechPreset("please don’t worry", "baby", "light"),
    /pwease dun’t wowwy/);
  assert.match(RULES.previewSpeechPreset("please don’t worry", "mouse", "light"),
    /p-please d-don’t wowwy/);
  assert.match(RULES.previewSpeechPreset("I don’t know what to do.", "baby", "medium"),
    /dunno wut to do/);
  assert.match(RULES.previewSpeechPreset("I’m sure", "baby", "medium"), /^I’m /);
});

test("preview and apply leave excluded chat types unchanged like outgoing chat", () => {
  const excluded = [
    "/me waves", "/whisper secret", "(ooc hello)", ".help", "!command arg",
    "*waves*", "[b]bold[/b]", "$note", "PuppetClient"
  ];
  for (const preset of ANIMAL_IDS) {
    for (const intensity of INTENSITY_IDS) {
      for (const text of excluded) {
        assert.equal(RULES.previewSpeechPreset(text, preset, intensity), text,
          preset + "/" + intensity + " preview leaves excluded chat unchanged: " + text);
        assert.equal(RULES.applySpeechPreset(text, { enabled: true, animal: preset, intensity }), text,
          preset + "/" + intensity + " apply leaves excluded chat unchanged: " + text);
      }
    }
  }
  assert.equal(RULES.isOrdinarySpeechChat("hello there"), true);
  assert.equal(RULES.isOrdinarySpeechChat("  /me waves"), false);
  assert.equal(RULES.isOrdinarySpeechChat("PuppetClient"), false);
  assert.equal(RULES.isOrdinarySpeechChat("   "), false);
});

test("the seven presets are recognisably different at every intensity", () => {
  const sample = "Can you come here?";
  for (const intensity of INTENSITY_IDS) {
    const outputs = new Map();
    for (const preset of ANIMAL_IDS) {
      const output = RULES.previewSpeechPreset(sample, preset, intensity);
      outputs.set(preset, output);
      assert.ok(SIGNATURES[preset].test(output), preset + "/" + intensity + ": " + output);
      assert.equal(FORBIDDEN_MARKERS[preset].test(output), false,
        preset + "/" + intensity + " stays distinct: " + output);
    }
    assert.equal(new Set(outputs.values()).size, ANIMAL_IDS.length,
      "all seven outputs are unique at " + intensity + ": " + JSON.stringify([...outputs.entries()]));
  }

  // Baby is a baby-talk translator, not Cat with uwu sounds.
  const baby = RULES.previewSpeechPreset("I love you, little one.", "baby", "medium");
  const cat = RULES.previewSpeechPreset("I love you, little one.", "cat", "medium");
  assert.match(baby, /wuv|yoo|wittle|hewwo|ba-ba|ma-ma|goo-goo|gud/i);
  assert.equal(/ny[a-z]|meow|mrrp|purr|kyute/i.test(baby), false, "baby is not cat: " + baby);
  assert.match(cat, /nyu|nyan|meow|lurv|mewn|nya/i);
  assert.equal(/hewwo|wittle|wuv|yoo|ba-ba|goo-goo/i.test(cat), false, "cat is not baby: " + cat);

  // Dog and Wolf use different canine families.
  const dog = RULES.previewSpeechPreset("Hello friend, can you come here?", "dog", "medium");
  const wolf = RULES.previewSpeechPreset("Hello friend, can you come here?", "wolf", "medium");
  assert.match(dog, /henlo|\bya\b|pup|woof|wuff|ruff|arf|bark/i);
  assert.equal(/awoo|howl|\bgrr|rrr|\bpack\b|\bken\b|\bye\b/i.test(dog), false, "dog has no wolf markers: " + dog);
  assert.match(wolf, /awoo|howl|rrr|grr|\bye\b|\bken\b|pack|moon/i);
  assert.equal(/woof|wuff|ruff|\barf\b|\bbark|henlo|\bpup\b/i.test(wolf), false, "wolf has no dog markers: " + wolf);

  // Fox and Mouse are separate small-creature styles.
  const fox = RULES.previewSpeechPreset("Please wait for me, little one.", "fox", "medium");
  const mouse = RULES.previewSpeechPreset("Please wait for me, little one.", "mouse", "medium");
  assert.match(fox, /yip|hehe|kya|pretty please|foxy|ya\b|eep/i);
  assert.equal(/squeak|\beek\b|thankies|y-you|w-what|p-please/i.test(fox), false, "fox has no mouse markers: " + fox);
  assert.match(mouse, /squeak|\beep\b|\beek\b|p-please|y-you|tiny|cutesy/i);
  assert.equal(/yip|hehe|kya|foxy|pretty please/i.test(mouse), false, "mouse has no fox markers: " + mouse);
});

test("intensity changes translation coverage, wording and expressions", () => {
  const corpusTotals = new Map();
  for (const preset of ANIMAL_IDS) {
    const rows = [];
    for (const intensity of INTENSITY_IDS) {
      let changed = 0;
      let length = 0;
      for (const input of CORPUS) {
        const output = RULES.previewSpeechPreset(input, preset, intensity);
        changed += changedWordCount(input, output, preset);
        length += output.length;
      }
      rows.push({ intensity, changed, length });
    }
    corpusTotals.set(preset, rows);
    for (let i = 1; i < rows.length; i += 1) {
      assert.ok(rows[i].changed >= rows[i - 1].changed,
        preset + ": changed words must not drop from " + rows[i - 1].intensity +
        " to " + rows[i].intensity + " (" + JSON.stringify(rows) + ")");
    }
    assert.ok(rows[3].changed >= rows[2].changed, preset + ": extreme translates at least as much as strong");
    assert.ok(rows[3].length > rows[2].length,
      preset + ": extreme output is longer and more expressive than strong (" + JSON.stringify(rows) + ")");
  }

  for (const preset of ANIMAL_IDS) {
    const sample = "Can you come here?";
    const light = RULES.previewSpeechPreset(sample, preset, "light");
    const medium = RULES.previewSpeechPreset(sample, preset, "medium");
    const strong = RULES.previewSpeechPreset(sample, preset, "strong");
    const extreme = RULES.previewSpeechPreset(sample, preset, "extreme");
    assert.equal(new Set([light, medium, strong, extreme]).size, 4, preset + " has four distinct intensities");
    assert.ok(extreme.length > strong.length, preset + ": extreme is more pronounced than strong");
    const strongMarkers = markerCount(strong, preset);
    const extremeMarkers = markerCount(extreme, preset);
    assert.ok(extremeMarkers > strongMarkers,
      preset + ": extreme has more expressions than strong (" + strongMarkers + " vs " + extremeMarkers + ")");
    assert.ok(changedWordCount(sample, strong, preset) >= changedWordCount(sample, medium, preset),
      preset + ": strong translates at least as much as medium");
    assert.ok(changedWordCount(sample, extreme, preset) >= changedWordCount(sample, strong, preset),
      preset + ": extreme translates at least as much as strong");
    assert.equal(RULES.previewSpeechPreset(sample, preset, "extreme"), extreme, "deterministic");
  }
});

test("names, numbers, URLs, identifiers and Unicode survive every preset and intensity", () => {
  const message = "Ask Alice at 12:30 to visit https://example.com/a?b=2, email bob@example.com, call 555-1234 or ping @user. Dr. Smith met Mr. Jones at 3.14 p.m. in Paris with café 你好 😀 and iPhone NASA. Ask `code_here`.";
  const protectedPieces = [
    "Alice", "12:30", "https://example.com/a?b=2", "bob@example.com", "555-1234",
    "@user", "Dr. Smith", "Mr. Jones", "3.14", "p.m.", "Paris", "café", "你好",
    "😀", "iPhone", "NASA", "`code_here`"
  ];
  for (const preset of ANIMAL_IDS) {
    for (const intensity of INTENSITY_IDS) {
      const output = RULES.previewSpeechPreset(message, preset, intensity);
      for (const piece of protectedPieces) {
        assert.ok(output.includes(piece),
          preset + "/" + intensity + " preserves " + piece + ": " + output);
      }
    }
  }
  // Title-case names at sentence start are also preserved unless they are a rule word.
  for (const preset of ANIMAL_IDS) {
    const output = RULES.previewSpeechPreset("Alice is here with Bob.", preset, "medium");
    assert.ok(output.includes("Alice") && output.includes("Bob"),
      preset + " keeps sentence-start and mid-sentence names: " + output);
  }
});

test("empty, wordless, short, long, multi-line and contraction cases are safe", () => {
  for (const preset of ANIMAL_IDS) {
    for (const intensity of INTENSITY_IDS) {
      for (const text of ["", "   ", "?!", "!!!", "😀😀", "...", "https://example.com/only"]) {
        assert.equal(RULES.previewSpeechPreset(text, preset, intensity), text,
          preset + "/" + intensity + " leaves wordless text unchanged: " + JSON.stringify(text));
      }
      const yes = RULES.previewSpeechPreset("Yes", preset, intensity);
      assert.ok(yes.length > 3 && SIGNATURES[preset].test(yes), preset + "/" + intensity + " short ack: " + yes);
      const hi = RULES.previewSpeechPreset("Hi!", preset, intensity);
      assert.ok(hi.includes("!") && hi.includes("?" ) === false, preset + "/" + intensity + " keeps Hi! punctuation: " + hi);
      assert.match(hi, new RegExp(SIGNATURES[preset].source, "i"));

      const lines = RULES.previewSpeechPreset("First line\nSecond line", preset, intensity);
      assert.ok(lines.includes("\n"), "newlines are preserved");
      assert.ok(lines.includes("First") && lines.includes("Second"), "multi-line words survive: " + lines);

      const contraction = RULES.previewSpeechPreset("I'm sure you're fine, can't complain.", preset, intensity);
      assert.notEqual(contraction, "");
      assert.equal(contraction.includes("''") || contraction.includes("undefined"), false,
        "contractions are not corrupted: " + contraction);
      assert.equal(RULES.previewSpeechPreset(contraction, preset, intensity), contraction,
        "contractions remain idempotent: " + preset + "/" + intensity);
    }

    const long = [
      "First sentence has several words for testing the translator.",
      "Second sentence asks you a question about the little friend?",
      "Third sentence is shorter and cheerful!",
      "Fourth sentence ends the long message with a smile."
    ].join(" ");
    for (const intensity of INTENSITY_IDS) {
      const output = RULES.previewSpeechPreset(long, preset, intensity);
      assert.ok(output.length > long.length, preset + "/" + intensity + " translates the long message");
      assert.ok(output.length < long.length * 3.5, preset + "/" + intensity + " growth stays bounded");
      assert.ok(output.includes("?") && output.includes("!"), "long punctuation survives");
      assert.equal(RULES.previewSpeechPreset(output, preset, intensity), output,
        preset + "/" + intensity + " long message is idempotent");
    }
  }
});

test("transformation is deterministic, varied, idempotent and does not suppress natural sentences", () => {
  const sample = "Can you come here?";
  const outputsAcrossSeeds = new Set();
  for (let seed = 0; seed < 24; seed += 1) {
    const presets = { enabled: true, animal: "cat", intensity: "strong" };
    const first = RULES.applySpeechPreset(sample, presets, { seed: "seed-" + seed });
    const repeated = RULES.applySpeechPreset(sample, presets, { seed: "seed-" + seed });
    assert.equal(first, repeated, "same seed gives identical expression choice");
    outputsAcrossSeeds.add(first);
  }
  assert.ok(outputsAcrossSeeds.size >= 2, "different seeds vary the expression vocabulary");

  for (const preset of ANIMAL_IDS) {
    for (const intensity of INTENSITY_IDS) {
      const presets = { enabled: true, animal: preset, intensity };
      for (const text of [
        ...CORPUS,
        "Hello, my friend! Can you come here? I am not sure, maybe later.",
        "Yes", "Hi!", "Call Bob at 555-1234 or see https://example.com/page now.",
        "Dr. Smith met Mr. Jones at 3.14 p.m. in Paris."
      ]) {
        const once = RULES.applySpeechPreset(text, presets);
        const twice = RULES.applySpeechPreset(once, presets);
        const thrice = RULES.applySpeechPreset(twice, presets);
        assert.equal(twice, once,
          preset + "/" + intensity + " repeated processing must not compound: " + text + " => " + once + " => " + twice);
        assert.equal(thrice, once);
        assert.equal(RULES.previewSpeechPreset(once, preset, intensity), once);
      }
    }
  }

  // Generated vocalisations / baby markers are not processed again.
  assert.equal(RULES.applySpeechPreset("Moo~ hello", { enabled: true, animal: "cow", intensity: "extreme" }),
    "Moo~ hello");
  assert.equal(RULES.applySpeechPreset("Nya~ hello", { enabled: true, animal: "cat", intensity: "strong" }),
    "Nya~ hello");
  assert.equal(RULES.applySpeechPreset("Hewwo fwiend", { enabled: true, animal: "baby", intensity: "medium" }),
    "Hewwo fwiend");

  // Natural sentences mentioning animal sounds still translate at every intensity.
  for (const [preset, sentence] of [
    ["baby", "My mother said hello."],
    ["cat", "My cat said meow today"],
    ["dog", "Please do not bark at my dog."],
    ["cow", "mm I will be there soon"],
    ["wolf", "I heard a wolf howl last night."],
    ["fox", "My fox said yip today"],
    ["mouse", "Eek I saw a spider"]
  ]) {
    for (const intensity of INTENSITY_IDS) {
      const presets = { enabled: true, animal: preset, intensity };
      const once = RULES.applySpeechPreset(sentence, presets);
      assert.notEqual(once, sentence,
        preset + "/" + intensity + " still translates natural text: " + sentence);
      assert.equal(RULES.applySpeechPreset(once, presets), once,
        preset + "/" + intensity + " is idempotent on transformed natural text");
    }
  }
});

test("preview and applySpeechPreset are pure and use the same engine", () => {
  const input = "Can you come here?";
  assert.equal(RULES.applySpeechPreset(input), input);
  assert.equal(RULES.applySpeechPreset(input, null), input);
  assert.equal(RULES.applySpeechPreset(input, { enabled: false, animal: "baby", intensity: "extreme" }), input);
  assert.equal(RULES.applySpeechPreset(null, { enabled: true, animal: "baby", intensity: "light" }), "");
  for (const preset of ANIMAL_IDS) {
    for (const intensity of INTENSITY_IDS) {
      const enabled = { enabled: true, animal: preset, intensity };
      const expected = RULES.previewSpeechPreset(input, preset, intensity);
      assert.equal(RULES.applySpeechPreset(input, enabled), expected);
      assert.equal(RULES.applySpeechPreset(input, enabled, { seed: "op-1" }),
        RULES.applySpeechPreset(input, enabled, { seed: "op-1" }));
      assert.ok(SIGNATURES[preset].test(expected), preset + "/" + intensity + " translates the sample: " + expected);
      if (preset !== "baby" || intensity !== "light") {
        assert.ok(markerCount(expected, preset) >= 1,
          preset + "/" + intensity + " has an expression: " + expected);
      }
    }
  }
  assert.equal(RULES.previewSpeechPreset(input, "invalid-animal", "invalid-intensity"),
    RULES.previewSpeechPreset(input, "cow", "medium"), "invalid preview ids fall back safely");
  const config = { enabled: false, animal: "mouse", intensity: "light" };
  const snapshot = plain(config);
  RULES.previewSpeechPreset(input, config.animal, config.intensity);
  assert.deepEqual(plain(config), snapshot, "preview does not mutate config");
  const prefix = RULES.previewSpeechPreset("Hello there, my friend.", "cat", "light");
  const suffix = RULES.previewSpeechPreset("Hello there, my friend.", "cat", "extreme");
  assert.notEqual(prefix, suffix, "preview shows meaningful intensity difference");
});

test("engine pipeline keeps replacements, checks, limits and length guards intact", () => {
  const plainEngine = RULES.createEngine(configWith({}));
  assert.equal(plainEngine.evaluate("I hate this room").output, "I hate this room",
    "disabled presets leave output unchanged");

  const dormant = RULES.createEngine(configWith({
    presets: { enabled: false, animal: "baby", intensity: "extreme" }
  }));
  assert.equal(dormant.evaluate("I hate this room").output, "I hate this room");

  const replacementThenPreset = RULES.createEngine(configWith({
    replacements: [{ from: "hate", to: "love", mode: "chance", chance: 100 }],
    presets: { enabled: true, animal: "cat", intensity: "medium" }
  }));
  const replaced = replacementThenPreset.evaluate("I hate this room");
  assert.equal(replaced.ok, true);
  assert.ok(replaced.output.includes("lurv") || replaced.output.includes("love"),
    "replacement runs before the preset: " + replaced.output);
  assert.ok(!replaced.output.includes("hate"));

  const blocked = RULES.createEngine(configWith({
    blockedWords: ["bad"],
    presets: { enabled: true, animal: "dog", intensity: "extreme" }
  }));
  const blockedOutcome = blocked.evaluate("this is bad");
  assert.equal(blockedOutcome.ok, false);
  assert.equal(blockedOutcome.reason, "blocked-word");
  assert.equal(blockedOutcome.output, "this is bad", "blocked output has no preset wording");

  const replacementBlocked = RULES.createEngine(configWith({
    blockedWords: ["bad"],
    replacements: [{ from: "hate", to: "bad" }],
    presets: { enabled: true, animal: "fox", intensity: "strong" }
  }));
  assert.equal(replacementBlocked.evaluate("I hate this").reason, "blocked-word");

  // Rule checks count the user's replaced text; preset additions never reject it.
  const limited = RULES.createEngine(configWith({
    maxWords: { enabled: true, value: 4 },
    minWords: { enabled: true, value: 2 },
    maxCharsPerWord: { enabled: true, value: 4 },
    presets: { enabled: true, animal: "baby", intensity: "strong" }
  }));
  const within = limited.evaluate("Come here");
  assert.equal(within.ok, true, "preset wording does not trigger word limits: " + within.output);
  assert.equal(limited.evaluate("One two three four five").reason, "maxWords");
  assert.equal(limited.evaluate("One").reason, "minWords");
  assert.equal(limited.evaluate("Large word").reason, "maxCharsPerWord");

  const shouting = RULES.createEngine(configWith({
    shouting: { enabled: true, threshold: 60 },
    presets: { enabled: true, animal: "wolf", intensity: "extreme" }
  }));
  assert.equal(shouting.evaluate("STOP THAT NOW").reason, "shouting");
  const calm = shouting.evaluate("hello there friend");
  assert.equal(calm.ok, true, "normal text passes shouting before upper-case sounds");

  // Seed keeps retried Forced Speech deterministic and already-transformed text fixed.
  const seeded = RULES.createEngine(configWith({
    presets: { enabled: true, animal: "baby", intensity: "extreme" }
  }));
  const one = seeded.evaluate("Can you come here?", { seed: "op-1" });
  const two = seeded.evaluate("Can you come here?", { seed: "op-1" });
  assert.equal(one.output, two.output);
  assert.equal(seeded.evaluate(one.output, { seed: "op-1" }).output, one.output);

  // Output length guard skips presets rather than overflowing chat.
  const longEngine = RULES.createEngine(configWith({
    presets: { enabled: true, animal: "mouse", intensity: "extreme" }
  }));
  const text = "Can you come here?";
  const unlimited = longEngine.evaluate(text, { maxLength: 300 });
  assert.ok(unlimited.output.length > text.length);
  const capped = longEngine.evaluate(text, { maxLength: text.length });
  assert.equal(capped.ok, true);
  assert.equal(capped.output, text, "presets skipped when sounds would exceed maxLength");
  assert.equal(longEngine.evaluate(text, { maxLength: 0 }).output, unlimited.output);
});
