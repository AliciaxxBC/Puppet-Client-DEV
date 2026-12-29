"use strict";

// Focused coverage for the Tarot Cards shared model: weighted generation for
// all four difficulties, strict payload and lifecycle validation, human
// descriptions and time formatting. Pure engine tests with seeded RNGs only.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const sharedSource = read("Features/Tarot-Cards-Shared.js");

const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

function loadShared() {
  const window = { console: silentConsole };
  window.window = window;
  const context = vm.createContext({ window, console: silentConsole });
  vm.runInContext(sharedSource, context, { filename: "Features/Tarot-Cards-Shared.js" });
  assert.ok(window.PuppetClientTarotCardsShared, "shared model registered");
  return window.PuppetClientTarotCardsShared;
}

const SHARED = loadShared();
const clone = value => SHARED.clone(value);
const plain = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const VALID_SESSION = "tc-test-session-1";

function validOfferOptions(overrides = {}) {
  return {
    cardCount: 3,
    difficulty: "hard",
    minMinutes: 5,
    maxMinutes: 120,
    rng: SHARED.createSeededRng(99),
    ...overrides
  };
}

function makeOfferPayload(overrides = {}) {
  const result = SHARED.generateOffer(validOfferOptions(overrides));
  assert.equal(result.ok, true, "seed offer generated: " + JSON.stringify(result.errors));
  return { phase: "offer", sessionId: VALID_SESSION, ...result.offer };
}

function sampleControlPayload(controlId, difficulty = "hard", seed = 4242) {
  const result = SHARED.generateOffer({
    cardCount: 2,
    difficulty,
    minMinutes: 5,
    maxMinutes: 120,
    availableControls: [controlId],
    rng: SHARED.createSeededRng(seed + controlId.length)
  });
  assert.equal(result.ok, true, "sample for " + controlId + " generated");
  const entry = result.offer.cards[0].controls[0];
  assert.equal(entry.controlId, controlId);
  return clone(entry.payload);
}

function makeActivePayload(baseOverride = {}) {
  const offer = makeOfferPayload({ difficulty: "extreme", cardCount: 3, ...baseOverride });
  const selectedCard = offer.cards[1];
  const startedAt = 1700000000000;
  return {
    phase: "active",
    sessionId: "tc-active-session-1",
    difficulty: offer.difficulty,
    cardCount: offer.cardCount,
    minMinutes: offer.minMinutes,
    maxMinutes: offer.maxMinutes,
    selectedCardId: selectedCard.id,
    selectedCard: clone(selectedCard),
    startedAt,
    deadlineAt: startedAt + selectedCard.durationMs,
    durationMs: selectedCard.durationMs,
    applied: selectedCard.controls.map((entry, index) => ({
      controlId: entry.controlId,
      payload: clone(entry.payload),
      revision: 1,
      operationId: "tarot-op-" + index
    })),
    baselines: Object.fromEntries(selectedCard.controls.map(entry => [
      entry.controlId, { existed: false, enabled: false, payload: null }
    ])),
    failures: [],
    createdAt: startedAt - 60000,
    offerExpiresAt: startedAt + 240000
  };
}

// ---------------------------------------------------------------------------
// 1. Generation, validity and card counts
// ---------------------------------------------------------------------------

test("generates valid two-card and three-card offers for every difficulty", () => {
  for (const difficulty of SHARED.DIFFICULTIES) {
    const profile = SHARED.DIFFICULTY_PROFILES[difficulty];
    const minCount = Math.min(...profile.counts.map(entry => entry[0]));
    const maxCount = Math.max(...profile.counts.map(entry => entry[0]));
    for (const cardCount of SHARED.CARD_COUNTS) {
      const seed = 100 + difficulty.length * 7 + cardCount;
      const result = SHARED.generateOffer({
        cardCount,
        difficulty,
        minMinutes: 5,
        maxMinutes: 120,
        rng: SHARED.createSeededRng(seed)
      });
      assert.equal(result.ok, true, difficulty + "/" + cardCount + ": " + JSON.stringify(result.errors));
      const offer = result.offer;
      assert.equal(offer.difficulty, difficulty);
      assert.equal(offer.cardCount, cardCount);
      assert.equal(offer.minMinutes, 5);
      assert.equal(offer.maxMinutes, 120);
      assert.equal(offer.cards.length, cardCount);

      offer.cards.forEach((card, index) => {
        assert.equal(card.id, "card-" + (index + 1));
        assert.equal(typeof card.title, "string");
        assert.ok(card.title.trim().length > 0, "card title is present");
        assert.ok(Number.isInteger(card.durationMs));
        assert.equal(card.durationMs % 60000, 0, "duration is whole minutes");
        const minutes = card.durationMs / 60000;
        assert.ok(minutes >= 5 && minutes <= 120, "duration within the requested range");
        assert.ok(Array.isArray(card.controls) && card.controls.length >= 1);

        const controlIds = card.controls.map(entry => entry.controlId);
        assert.equal(new Set(controlIds).size, controlIds.length, "no duplicate controls on a card");
        assert.ok(card.controls.length >= minCount && card.controls.length <= maxCount,
          difficulty + " control count " + card.controls.length + " within profile " + minCount + ".." + maxCount);

        for (const entry of card.controls) {
          assert.ok(SHARED.SUPPORTED_CONTROLS.some(item => item.controlId === entry.controlId));
          assert.ok(Number.isInteger(entry.severity) && entry.severity >= 1 && entry.severity <= 4);
          assert.equal(SHARED.validateControlPayload(entry.controlId, entry.payload), true,
            "valid " + entry.controlId + " payload on " + difficulty);
          if (entry.controlId === "words") {
            assert.ok(Number.isInteger(entry.payload.limit) && entry.payload.limit >= 1);
          }
        }

        const byId = new Map(card.controls.map(entry => [entry.controlId, entry]));
        const sedate = byId.get("sedate");
        const blind = byId.get("blindness");
        const visual = byId.get("distortion") || byId.get("tunnel-vision");
        if (sedate && byId.has("words")) {
          assert.equal(sedate.payload.blockCommunication, false, "chat-blocked Sedate never pairs with Words");
        }
        if (blind && visual) {
          const heavy = blind.payload.blackoutEnabled === true &&
            (blind.payload.blackoutCoverage === "both" || blind.payload.blackoutOpacity >= 70);
          assert.equal(heavy, false, "heavy blackout Blindness never pairs with other visual overlays");
        }
        const sensory = card.controls.filter(entry => SHARED.SENSORY_CONTROLS.includes(entry.controlId)).length;
        assert.ok(sensory <= profile.maxSensory, "sensory control limit respected");

        const cardValidation = SHARED.validateCard(card, { minMinutes: 5, maxMinutes: 120 });
        assert.equal(cardValidation.ok, true, JSON.stringify(cardValidation.errors));
      });

      const payload = { phase: "offer", sessionId: VALID_SESSION, ...offer };
      const validated = SHARED.validateOfferPayload(payload);
      assert.equal(validated.ok, true, JSON.stringify(validated.errors));
      assert.deepEqual(plain(validated.offer), plain(payload));
      assert.ok(JSON.stringify(payload).length < SHARED.MAX_PAYLOAD_CHARS, "offer fits the control payload limit");
    }
  }
});

test("cards vary across a session and across seeded generation", () => {
  const signatures = new Set();
  const durations = new Set();
  for (let seed = 1; seed <= 12; seed++) {
    const result = SHARED.generateOffer({
      cardCount: 3,
      difficulty: "hard",
      minMinutes: 5,
      maxMinutes: 120,
      rng: SHARED.createSeededRng(seed * 31)
    });
    assert.equal(result.ok, true);
    for (const card of result.offer.cards) {
      signatures.add(card.controls.map(entry => entry.controlId + ":" + entry.severity).join("|"));
      durations.add(card.durationMs);
    }
  }
  assert.ok(signatures.size >= 8, "generated control combinations vary");
  assert.ok(durations.size >= 8, "generated durations vary");
});

test("duration range respects boundaries and identical ranges stay exact", () => {
  const fixed = SHARED.generateOffer({
    cardCount: 3,
    difficulty: "medium",
    minMinutes: 45,
    maxMinutes: 45,
    rng: SHARED.createSeededRng(3)
  });
  assert.equal(fixed.ok, true);
  for (const card of fixed.offer.cards) {
    assert.equal(card.durationMs, 45 * 60000, "equal min/max returns the exact duration");
  }

  const wide = SHARED.generateOffer({
    cardCount: 3,
    difficulty: "extreme",
    minMinutes: 1,
    maxMinutes: 720,
    rng: SHARED.createSeededRng(5)
  });
  assert.equal(wide.ok, true, JSON.stringify(wide.errors));
  for (const card of wide.offer.cards) {
    const minutes = card.durationMs / 60000;
    assert.ok(Number.isInteger(minutes) && minutes >= 1 && minutes <= 720);
  }

  const observed = new Set();
  for (let seed = 1; seed <= 40; seed++) {
    const result = SHARED.generateOffer({
      cardCount: 2,
      difficulty: "easy",
      minMinutes: 5,
      maxMinutes: 12,
      rng: SHARED.createSeededRng(seed * 13)
    });
    assert.equal(result.ok, true);
    for (const card of result.offer.cards) {
      const minutes = card.durationMs / 60000;
      assert.ok(minutes >= 5 && minutes <= 12, "duration inside inclusive range");
      observed.add(minutes);
    }
  }
  assert.ok(observed.size >= 4, "duration range produces multiple values");
});

test("generation is reproducible with an injected seeded RNG", () => {
  const options = {
    cardCount: 3,
    difficulty: "extreme",
    minMinutes: 5,
    maxMinutes: 120,
    availableControls: ["blindness", "words", "interface-control", "speech-controls", "distortion"]
  };
  const first = SHARED.generateOffer({ ...options, rng: SHARED.createSeededRng(777) });
  const second = SHARED.generateOffer({ ...options, rng: SHARED.createSeededRng(777) });
  const other = SHARED.generateOffer({ ...options, rng: SHARED.createSeededRng(778) });
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(other.ok, true);
  assert.deepEqual(first.offer, second.offer, "same seed gives identical cards");
  assert.notDeepEqual(first.offer, other.offer, "a different seed gives different cards");

  let calls = 0;
  const counted = SHARED.generateOffer({
    ...options,
    rng: () => {
      calls += 1;
      return 0.42;
    }
  });
  assert.equal(counted.ok, true);
  assert.ok(calls > 10, "engine draws randomness only through the supplied RNG");
});

// ---------------------------------------------------------------------------
// 2. Difficulty distributions and randomized values
// ---------------------------------------------------------------------------

function distributionStats(difficulty, seed, offers = 80) {
  const rng = SHARED.createSeededRng(seed);
  const stats = {
    cards: 0, controls: 0, severityTotal: 0,
    tierCounts: { 1: 0, 2: 0, 3: 0, 4: 0 }
  };
  for (let i = 0; i < offers; i++) {
    const result = SHARED.generateOffer({
      cardCount: 2,
      difficulty,
      minMinutes: 5,
      maxMinutes: 120,
      rng
    });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    for (const card of result.offer.cards) {
      stats.cards += 1;
      stats.controls += card.controls.length;
      for (const entry of card.controls) {
        stats.severityTotal += entry.severity;
        stats.tierCounts[entry.severity] += 1;
      }
    }
  }
  stats.avgControls = stats.controls / stats.cards;
  stats.avgSeverity = stats.severityTotal / stats.controls;
  return stats;
}

test("difficulty raises control count and severity with weighted tier distributions", () => {
  const stats = {
    easy: distributionStats("easy", 1234 + "easy".length, 80),
    medium: distributionStats("medium", 1234 + "medium".length, 80),
    hard: distributionStats("hard", 1234 + "hard".length, 80),
    extreme: distributionStats("extreme", 1234 + "extreme".length, 80)
  };
  assert.ok(stats.easy.avgControls < stats.medium.avgControls - 0.25,
    "medium adds more controls than easy: " + stats.easy.avgControls + " vs " + stats.medium.avgControls);
  assert.ok(stats.medium.avgControls < stats.hard.avgControls - 0.35,
    "hard adds more controls than medium");
  assert.ok(stats.hard.avgControls < stats.extreme.avgControls - 0.35,
    "extreme adds more controls than hard");
  assert.ok(stats.easy.avgControls < 1.7 && stats.extreme.avgControls > 3.4);

  assert.ok(stats.easy.avgSeverity < stats.medium.avgSeverity - 0.15,
    "medium is more severe than easy: " + stats.easy.avgSeverity + " vs " + stats.medium.avgSeverity);
  assert.ok(stats.medium.avgSeverity < stats.hard.avgSeverity - 0.25);
  assert.ok(stats.hard.avgSeverity < stats.extreme.avgSeverity - 0.25);
  assert.ok(stats.easy.avgSeverity < 1.55 && stats.extreme.avgSeverity > 2.9);

  assert.ok(stats.easy.tierCounts[1] > stats.easy.tierCounts[2], "easy strongly favours mild tiers");
  assert.ok(stats.easy.tierCounts[2] > stats.easy.tierCounts[3], "easy makes severe tiers uncommon");
  assert.equal(stats.easy.tierCounts[4], 0, "easy never generates extreme-tier settings");
  assert.ok(stats.extreme.tierCounts[4] > stats.extreme.tierCounts[1], "extreme heavily favours tier 4");
  assert.ok(stats.extreme.tierCounts[4] > stats.extreme.tierCounts[2]);
  assert.ok(stats.extreme.tierCounts[4] > stats.easy.tierCounts[4] + 200);
  assert.ok(stats.hard.tierCounts[3] + stats.hard.tierCounts[4] > stats.easy.tierCounts[3] + stats.easy.tierCounts[4]);

  // Difficulty weight tables are explicit, normalised distributions.
  for (const difficulty of SHARED.DIFFICULTIES) {
    const weights = SHARED.DIFFICULTY_PROFILES[difficulty].tierWeights;
    assert.equal(weights.length, 4);
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    assert.ok(Math.abs(total - 1) < 1e-9, difficulty + " tier weights sum to 1");
    assert.ok(weights.every(weight => weight >= 0 && weight <= 1));
  }
});

test("difficulty raises numeric intensities for supported numeric controls", () => {
  const order = ["easy", "medium", "hard", "extreme"];
  const seedFor = difficulty => 700 + difficulty.length + (difficulty === "easy" ? 1 : 0);
  const metrics = {};

  for (const difficulty of order) {
    const rng = SHARED.createSeededRng(seedFor(difficulty));
    const blindValues = [];
    const wordLimits = [];
    const restrictionCounts = [];
    for (let i = 0; i < 40; i++) {
      const blindOffer = SHARED.generateOffer({
        cardCount: 2, difficulty, minMinutes: 5, maxMinutes: 120,
        availableControls: ["blindness"], rng
      });
      assert.equal(blindOffer.ok, true);
      for (const card of blindOffer.offer.cards) {
        for (const entry of card.controls) {
          const payload = entry.payload;
          assert.ok(payload.blurStrength >= 0 && payload.blurStrength <= 100);
          assert.ok(payload.blackoutOpacity >= 0 && payload.blackoutOpacity <= 100);
          blindValues.push(Math.max(
            payload.blurEnabled ? payload.blurStrength : 0,
            payload.blackoutEnabled ? payload.blackoutOpacity : 0
          ));
        }
      }

      const wordOffer = SHARED.generateOffer({
        cardCount: 2, difficulty, minMinutes: 5, maxMinutes: 120,
        availableControls: ["words"], rng
      });
      assert.equal(wordOffer.ok, true);
      for (const card of wordOffer.offer.cards) {
        for (const entry of card.controls) {
          assert.ok(Number.isInteger(entry.payload.limit) && entry.payload.limit >= 1 && entry.payload.limit <= 1000000);
          wordLimits.push(entry.payload.limit);
        }
      }

      const restrictionsOffer = SHARED.generateOffer({
        cardCount: 2, difficulty, minMinutes: 5, maxMinutes: 120,
        availableControls: ["sedate", "interface-control"], rng
      });
      assert.equal(restrictionsOffer.ok, true);
      for (const card of restrictionsOffer.offer.cards) {
        for (const entry of card.controls) {
          if (entry.controlId === "sedate") {
            restrictionCounts.push(
              Number(entry.payload.blockSelfEscape) + Number(entry.payload.blockTyingOthers) +
              Number(entry.payload.blockCommunication)
            );
          } else {
            restrictionCounts.push(
              Number(entry.payload.blockLeaving) + Number(entry.payload.blockWardrobe) +
              Number(entry.payload.blockPlayerInteraction) + Number(entry.payload.blockSelf)
            );
          }
        }
      }
    }
    const average = list => list.reduce((sum, value) => sum + value, 0) / list.length;
    metrics[difficulty] = {
      blindness: average(blindValues),
      words: average(wordLimits),
      restrictions: average(restrictionCounts)
    };
  }

  assert.ok(metrics.easy.blindness + 8 < metrics.medium.blindness, "medium blindness intensity is higher than easy");
  assert.ok(metrics.medium.blindness + 8 < metrics.hard.blindness, "hard blindness intensity is higher than medium");
  assert.ok(metrics.hard.blindness + 5 < metrics.extreme.blindness, "extreme blindness intensity is higher than hard");
  assert.ok(metrics.extreme.blindness > 75, "extreme rolls high blindness intensity");
  assert.ok(metrics.easy.words > metrics.medium.words + 8, "medium word allowance is lower than easy");
  assert.ok(metrics.medium.words > metrics.hard.words + 8, "hard word allowance is lower than medium");
  assert.ok(metrics.hard.words > metrics.extreme.words + 8, "extreme word allowance is lower than hard");
  assert.ok(metrics.easy.restrictions + 0.25 < metrics.medium.restrictions);
  assert.ok(metrics.hard.restrictions + 0.15 < metrics.extreme.restrictions);
});

test("numeric and schema ranges hold for every generated supported control", () => {
  const seen = new Set();
  for (const difficulty of SHARED.DIFFICULTIES) {
    const rng = SHARED.createSeededRng(8800 + difficulty.length);
    for (let i = 0; i < 30; i++) {
      const result = SHARED.generateOffer({
        cardCount: 3, difficulty, minMinutes: 5, maxMinutes: 240, rng
      });
      assert.equal(result.ok, true);
      for (const card of result.offer.cards) {
        for (const entry of card.controls) {
          seen.add(entry.controlId);
          assert.equal(SHARED.validateControlPayload(entry.controlId, entry.payload), true,
            "valid " + entry.controlId + " at " + difficulty);
          if (entry.controlId === "input-scrambler") {
            assert.ok(entry.payload.enabled === true);
            assert.ok(entry.payload.chance >= 1 && entry.payload.chance <= 100);
          }
          if (entry.controlId === "chat-scrambler") {
            assert.ok(entry.payload.enabled === true);
            assert.ok(entry.payload.intensity >= 1 && entry.payload.intensity <= 100);
            assert.ok(entry.payload.customSymbols.length >= 1 && entry.payload.customSymbols.length <= 32);
          }
          if (entry.controlId === "tunnel-vision") {
            assert.equal(entry.payload.enabled, true);
            assert.ok(entry.payload.radius >= 5 && entry.payload.radius <= 85);
            assert.ok(entry.payload.darkness >= 0 && entry.payload.darkness <= 100);
            assert.ok(entry.payload.minRadius <= entry.payload.maxRadius);
          }
          if (entry.controlId === "distortion") {
            assert.equal(entry.payload.enabled, true);
            assert.ok(entry.payload.intensity >= 0 && entry.payload.intensity <= 100);
            const effects = entry.payload.effects;
            assert.ok(Object.values(effects).some(effect => effect.enabled === true));
          }
          if (entry.controlId === "speech-controls") {
            assert.equal(entry.payload.enabled, true);
            assert.ok(entry.payload.maxWords.value >= 1);
            assert.ok(entry.payload.minWords.value <= 10000);
            assert.ok(!(entry.payload.minWords.enabled && entry.payload.maxWords.enabled) ||
              entry.payload.minWords.value <= entry.payload.maxWords.value);
          }
        }
      }
    }
  }
  assert.deepEqual([...seen].sort(), [...SHARED.CONTROL_ORDER].sort(),
    "the full supported control pool is reachable across difficulties");
});

// ---------------------------------------------------------------------------
// 3. Available control pool handling
// ---------------------------------------------------------------------------

test("availableControls filters the pool, ignores unknown ids and handles empty pools", () => {
  const pool = ["sedate", "words", "blindness"];
  for (let seed = 1; seed <= 12; seed++) {
    const result = SHARED.generateOffer({
      cardCount: 3,
      difficulty: "hard",
      minMinutes: 5,
      maxMinutes: 60,
      availableControls: [...pool, "not-a-control", "sedate"],
      rng: SHARED.createSeededRng(seed * 17)
    });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    for (const card of result.offer.cards) {
      for (const entry of card.controls) {
        assert.ok(pool.includes(entry.controlId), "only eligible controls are generated: " + entry.controlId);
      }
      const validation = SHARED.validateCard(card, { minMinutes: 5, maxMinutes: 60 });
      assert.equal(validation.ok, true, JSON.stringify(validation.errors));
    }
  }

  const empty = SHARED.generateOffer({
    cardCount: 2, difficulty: "medium", minMinutes: 5, maxMinutes: 30, availableControls: []
  });
  assert.equal(empty.ok, false);
  assert.equal(empty.offer, null);
  assert.ok(empty.errors.length >= 1 && /no eligible controls/i.test(empty.errors.join(" ")));

  const invalidPool = SHARED.generateOffer({
    cardCount: 2, difficulty: "medium", minMinutes: 5, maxMinutes: 30, availableControls: "sedate"
  });
  assert.equal(invalidPool.ok, false);

  // Conflicting controls still produce valid cards (never placed together when incompatible).
  for (const difficulty of SHARED.DIFFICULTIES) {
    const result = SHARED.generateOffer({
      cardCount: 3,
      difficulty,
      minMinutes: 5,
      maxMinutes: 60,
      availableControls: ["sedate", "words"],
      rng: SHARED.createSeededRng(9 + difficulty.length)
    });
    assert.equal(result.ok, true, difficulty + ": " + JSON.stringify(result.errors));
    for (const card of result.offer.cards) {
      const sedate = card.controls.find(entry => entry.controlId === "sedate");
      const words = card.controls.find(entry => entry.controlId === "words");
      assert.equal(!!(sedate && words && sedate.payload.blockCommunication), false);
      assert.equal(SHARED.validateCard(card, { minMinutes: 5, maxMinutes: 60 }).ok, true);
    }
  }
});

// ---------------------------------------------------------------------------
// 4. Input and payload validation
// ---------------------------------------------------------------------------

test("validateOfferInput rejects malformed ranges, counts and difficulties", () => {
  const valid = SHARED.validateOfferInput({
    cardCount: 3, difficulty: "hard", minMinutes: 5, maxMinutes: 120
  });
  assert.equal(valid.ok, true);
  assert.deepEqual(plain(valid.config), { cardCount: 3, difficulty: "hard", minMinutes: 5, maxMinutes: 120 });

  const invalid = [
    { cardCount: 1 }, { cardCount: 4 }, { cardCount: "2" }, { cardCount: undefined },
    { difficulty: "normal" }, { difficulty: "" }, { difficulty: undefined },
    { minMinutes: 0 }, { minMinutes: 721 }, { minMinutes: 2.5 }, { minMinutes: "5" },
    { maxMinutes: 0 }, { maxMinutes: 721 }, { maxMinutes: "120" },
    { minMinutes: 30, maxMinutes: 10 }, { minMinutes: 5, maxMinutes: 4 }
  ];
  for (const override of invalid) {
    const input = { cardCount: 2, difficulty: "easy", minMinutes: 5, maxMinutes: 120, ...override };
    const result = SHARED.validateOfferInput(input);
    assert.equal(result.ok, false, "invalid input rejected: " + JSON.stringify(override));
    assert.ok(Array.isArray(result.errors) && result.errors.length > 0);
    const generated = SHARED.generateOffer({ ...input, rng: SHARED.createSeededRng(1) });
    assert.equal(generated.ok, false, "generateOffer refuses invalid input: " + JSON.stringify(override));
    assert.equal(generated.offer, null);
    assert.ok(generated.errors.length > 0);
  }
  assert.equal(SHARED.validateOfferInput(null).ok, false);
  assert.equal(SHARED.validateOfferInput("bad").ok, false);
});

test("validateOfferPayload accepts a valid offer and rejects tampered offers", () => {
  const base = makeOfferPayload({ difficulty: "hard", cardCount: 3 });
  assert.equal(SHARED.validateOfferPayload(base).ok, true);
  assert.equal(SHARED.validateOfferPayload(null).ok, false);
  assert.equal(SHARED.validateOfferPayload([]).ok, false);

  const cases = {
    "wrong phase": payload => { payload.phase = "active"; },
    "bad session id characters": payload => { payload.sessionId = "bad id with spaces"; },
    "short session id": payload => { payload.sessionId = "short"; },
    "missing session id": payload => { delete payload.sessionId; },
    "cardCount mismatch": payload => { payload.cardCount = 4; },
    "extra top-level key": payload => { payload.unexpected = true; },
    "extra card key": payload => { payload.cards[0].extra = true; },
    "swapped card ids": payload => {
      const first = payload.cards[0].id;
      payload.cards[0].id = payload.cards[1].id;
      payload.cards[1].id = first;
    },
    "unknown control id": payload => {
      payload.cards[0].controls[0].controlId = "luck";
      payload.cards[0].controls[0].payload = {};
    },
    "duplicate control": payload => {
      payload.cards[0].controls.push(clone(payload.cards[0].controls[0]));
    },
    "empty control list": payload => { payload.cards[0].controls = []; },
    "invalid card title": payload => { payload.cards[0].title = "   "; },
    "invalid control severity": payload => { payload.cards[0].controls[0].severity = 5; },
    "control entry extra key": payload => { payload.cards[0].controls[0].extra = 1; }
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const payload = clone(base);
    mutate(payload);
    const result = SHARED.validateOfferPayload(payload);
    assert.equal(result.ok, false, name + " is rejected");
    assert.ok(result.errors.length > 0, name + " reports an error");
  }

  // Duration bounds, minute granularity and payload-level validation.
  const bounded = makeOfferPayload({ difficulty: "medium", cardCount: 2, minMinutes: 30, maxMinutes: 60, rng: SHARED.createSeededRng(31) });
  assert.equal(SHARED.validateOfferPayload(bounded).ok, true);
  for (const [name, durationMs] of [
    ["below minimum", 29 * 60000],
    ["above maximum", 61 * 60000],
    ["not a whole minute", 90000],
    ["not an integer", 600000.5]
  ]) {
    const payload = clone(bounded);
    payload.cards[0].durationMs = durationMs;
    assert.equal(SHARED.validateOfferPayload(payload).ok, false, "duration " + name + " is rejected");
  }

  const blindnessOffer = makeOfferPayload({
    difficulty: "easy", cardCount: 2, availableControls: ["blindness"], rng: SHARED.createSeededRng(5)
  });
  assert.equal(SHARED.validateOfferPayload(blindnessOffer).ok, true);
  const noBlindness = clone(blindnessOffer);
  noBlindness.cards[0].controls[0].payload = {
    blurEnabled: false, blackoutEnabled: false,
    blurCoverage: "room", blackoutCoverage: "room",
    blurStrength: 50, blackoutOpacity: 50
  };
  assert.equal(SHARED.validateOfferPayload(noBlindness).ok, false, "inactive blindness payload is rejected");
  const extraBlindness = clone(blindnessOffer);
  extraBlindness.cards[0].controls[0].payload.extra = true;
  assert.equal(SHARED.validateOfferPayload(extraBlindness).ok, false, "extra blindness key is rejected");

  const wordsOffer = makeOfferPayload({
    difficulty: "easy", cardCount: 2, availableControls: ["words"], rng: SHARED.createSeededRng(6)
  });
  const negativeWords = clone(wordsOffer);
  negativeWords.cards[0].controls[0].payload.limit = -1;
  assert.equal(SHARED.validateOfferPayload(negativeWords).ok, false, "negative word limit is rejected");
  const extraWords = clone(wordsOffer);
  extraWords.cards[0].controls[0].payload.enabled = true;
  assert.equal(SHARED.validateOfferPayload(extraWords).ok, false, "extra word payload key is rejected");

  const tunnelPayload = sampleControlPayload("tunnel-vision", "hard", 51);
  assert.equal(SHARED.validateControlPayload("tunnel-vision", tunnelPayload), true);
  const swappedRadius = { ...tunnelPayload, minRadius: 80, maxRadius: 20 };
  const tunnelOffer = clone(base);
  tunnelOffer.cards[0].controls = [{ controlId: "tunnel-vision", payload: swappedRadius, severity: 3 }];
  assert.equal(SHARED.validateOfferPayload(tunnelOffer).ok, false, "minRadius > maxRadius is rejected");

  const speechPayload = sampleControlPayload("speech-controls", "hard", 52);
  assert.equal(SHARED.validateControlPayload("speech-controls", speechPayload), true);
  const invalidSpeech = clone(speechPayload);
  invalidSpeech.minWords = { enabled: true, value: 50 };
  invalidSpeech.maxWords = { enabled: true, value: 5 };
  const speechOffer = clone(base);
  speechOffer.cards[0].controls = [{ controlId: "speech-controls", payload: invalidSpeech, severity: 3 }];
  assert.equal(SHARED.validateOfferPayload(speechOffer).ok, false, "minWords > maxWords is rejected");

  const heavyBlindness = {
    blurEnabled: true, blackoutEnabled: true, blurCoverage: "both",
    blackoutCoverage: "both", blurStrength: 95, blackoutOpacity: 96
  };
  const distortionPayload = sampleControlPayload("distortion", "extreme", 53);
  assert.equal(SHARED.validateControlPayload("blindness", heavyBlindness), true);
  assert.equal(SHARED.validateControlPayload("distortion", distortionPayload), true);
  const visualClash = clone(base);
  visualClash.cards[0].controls = [
    { controlId: "blindness", payload: heavyBlindness, severity: 4 },
    { controlId: "distortion", payload: distortionPayload, severity: 4 }
  ];
  assert.equal(SHARED.validateOfferPayload(visualClash).ok, false, "heavy blackout plus distortion is rejected");

  const sedateConflict = clone(base);
  sedateConflict.cards[0].controls = [
    {
      controlId: "sedate",
      payload: { blockSelfEscape: true, blockTyingOthers: true, blockCommunication: true },
      severity: 4
    },
    { controlId: "words", payload: { limit: 10 }, severity: 3 }
  ];
  assert.equal(SHARED.validateOfferPayload(sedateConflict).ok, false, "chat-blocking Sedate plus Words is rejected");
});

test("validateControlPayload covers every control with strict rejection cases", () => {
  for (const entry of SHARED.SUPPORTED_CONTROLS) {
    const payload = sampleControlPayload(entry.controlId, "hard", 610);
    assert.equal(SHARED.validateControlPayload(entry.controlId, payload), true,
      "sampled payload valid for " + entry.controlId);
    assert.equal(SHARED.validateControlPayload(entry.controlId, clone(payload)), true);
  }
  assert.equal(SHARED.validateControlPayload("unknown-control", { enabled: true }), false);
  assert.equal(SHARED.validateControlPayload("blindness", null), false);
  assert.equal(SHARED.validateControlPayload("words", []), false);
  assert.equal(SHARED.validateControlPayload("words", {}), false);
  assert.equal(SHARED.validateControlPayload("sedate", {
    blockSelfEscape: false, blockTyingOthers: false, blockCommunication: false
  }), false, "inactive Sedate payload is not a valid card setting");
  assert.equal(SHARED.validateControlPayload("interface-control", {
    blockLeaving: false, blockWardrobe: false, blockPlayerInteraction: false, blockSelf: true
  }), false, "interface payload needs an effective restriction");
  assert.equal(SHARED.validateControlPayload("input-scrambler", { enabled: false, chance: 50 }), false);
  assert.equal(SHARED.validateControlPayload("input-scrambler", { enabled: true, chance: 0 }), false);
  assert.equal(SHARED.validateControlPayload("input-scrambler", { enabled: true, chance: 50.5 }), false);
  assert.equal(SHARED.validateControlPayload("chat-scrambler", {
    enabled: true, style: "symbols", intensity: 50, preset: "custom", customSymbols: "bad symbols"
  }), false);

  const distortion = sampleControlPayload("distortion", "hard", 620);
  assert.equal(SHARED.validateControlPayload("distortion", { ...distortion, enabled: false }), false);
  const noEffects = clone(distortion);
  for (const effect of Object.values(noEffects.effects)) effect.enabled = false;
  assert.equal(SHARED.validateControlPayload("distortion", noEffects), false);
  const badHue = clone(distortion);
  badHue.effects.color.hue = 999;
  assert.equal(SHARED.validateControlPayload("distortion", badHue), false);

  const tunnel = sampleControlPayload("tunnel-vision", "hard", 630);
  assert.equal(SHARED.validateControlPayload("tunnel-vision", { ...tunnel, enabled: false }), false);
  assert.equal(SHARED.validateControlPayload("tunnel-vision", { ...tunnel, minRadius: 90, maxRadius: 10 }), false);
  assert.equal(SHARED.validateControlPayload("tunnel-vision", { ...tunnel, focusBlur: { intensity: 10 } }), false);

  const speech = sampleControlPayload("speech-controls", "hard", 640);
  assert.equal(SHARED.validateControlPayload("speech-controls", { ...speech, enabled: false }), false);
  const inactiveSpeech = clone(speech);
  for (const key of ["blockedWords", "replacements"]) delete inactiveSpeech[key];
  assert.equal(SHARED.validateControlPayload("speech-controls", inactiveSpeech), false);
  const duplicateBlocked = clone(speech);
  duplicateBlocked.blockedWords = ["Word", "word"];
  assert.equal(SHARED.validateControlPayload("speech-controls", duplicateBlocked), false);
});

// ---------------------------------------------------------------------------
// 5. End / command / active payload validation
// ---------------------------------------------------------------------------

test("validateEndPayload and validateCommandPayload classify commands strictly", () => {
  const validEnd = { phase: "end", sessionId: VALID_SESSION };
  assert.deepEqual(plain(SHARED.validateEndPayload(validEnd)), { ok: true, errors: [], sessionId: VALID_SESSION });
  for (const bad of [
    null,
    {},
    { phase: "end" },
    { phase: "end", sessionId: "short" },
    { phase: "end", sessionId: "bad id" },
    { phase: "offer", sessionId: VALID_SESSION },
    { phase: "end", sessionId: VALID_SESSION, extra: true }
  ]) {
    const result = SHARED.validateEndPayload(bad);
    assert.equal(result.ok, false, "invalid end payload rejected: " + JSON.stringify(bad));
    assert.ok(result.errors.length > 0);
  }

  const offer = makeOfferPayload({ difficulty: "medium", cardCount: 2 });
  const classifiedOffer = SHARED.validateCommandPayload(offer);
  assert.equal(classifiedOffer.ok, true);
  assert.equal(classifiedOffer.kind, "offer");
  assert.deepEqual(plain(classifiedOffer.offer), plain(offer));

  const classifiedEnd = SHARED.validateCommandPayload(validEnd);
  assert.equal(classifiedEnd.ok, true);
  assert.equal(classifiedEnd.kind, "end");
  assert.equal(classifiedEnd.sessionId, VALID_SESSION);

  for (const invalid of [
    null, {}, { phase: "activate" }, { phase: "active" },
    { phase: "offer", sessionId: VALID_SESSION },
    { phase: "end", sessionId: "bad" }
  ]) {
    const result = SHARED.validateCommandPayload(invalid);
    assert.equal(result.ok, false, "unsupported command payload rejected");
    assert.equal(result.kind, null);
    assert.ok(result.errors.length > 0);
  }
});

test("validateActivePayload accepts a valid active session and rejects tampering", () => {
  const active = makeActivePayload();
  const valid = SHARED.validateActivePayload(active);
  assert.equal(valid.ok, true, JSON.stringify(valid.errors));
  assert.deepEqual(plain(valid.active), plain(active));
  assert.equal(SHARED.validateActivePayload(null).ok, false);

  const cases = {
    "wrong phase": payload => { payload.phase = "offer"; },
    "selected card id mismatch": payload => { payload.selectedCardId = "card-99"; },
    "duration mismatch": payload => { payload.durationMs = payload.durationMs + 60000; },
    "deadline mismatch": payload => { payload.deadlineAt = payload.startedAt + payload.durationMs - 1000; },
    "invalid timestamps": payload => { payload.offerExpiresAt = payload.createdAt; },
    "extra top-level key": payload => { payload.extra = true; },
    "missing applied controls": payload => { payload.applied = []; },
    "tampered applied payload": payload => { payload.applied[0].payload = { limit: 999999 }; },
    "applied control unknown": payload => { payload.applied[0].controlId = "not-in-card"; },
    "applied revision invalid": payload => { payload.applied[0].revision = 0; },
    "applied operation invalid": payload => { payload.applied[0].operationId = "bad operation id"; },
    "duplicate applied control": payload => { payload.applied.push(clone(payload.applied[0])); },
    "baseline wrong shape": payload => { payload.baselines[payload.applied[0].controlId] = { existed: "yes" }; },
    "baseline invalid payload": payload => {
      payload.baselines[payload.applied[0].controlId] = { existed: true, enabled: true, payload: "bad" };
    },
    "baseline unknown control": payload => {
      payload.baselines["not-in-card"] = { existed: false, enabled: false, payload: null };
    },
    "failure invalid message": payload => { payload.failures = [{ controlId: "not-in-card", message: "" }]; },
    "failure extra key": payload => {
      payload.failures = [{ controlId: payload.applied[0].controlId, message: "x", extra: true }];
    }
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const payload = clone(active);
    mutate(payload);
    const result = SHARED.validateActivePayload(payload);
    assert.equal(result.ok, false, name + " is rejected");
    assert.ok(result.errors.length > 0, name + " reports an error");
  }

  const withBaseline = clone(active);
  withBaseline.baselines[withBaseline.applied[0].controlId] = {
    existed: true, enabled: true, payload: { limit: 50 }
  };
  withBaseline.failures = [{ controlId: withBaseline.applied[0].controlId, message: "Handler failed" }];
  assert.equal(SHARED.validateActivePayload(withBaseline).ok, true, "valid baseline and failure lists accepted");

  assert.equal(SHARED.validateBaseline({ existed: false, enabled: false, payload: null }), true);
  assert.equal(SHARED.validateBaseline({ existed: false, enabled: true, payload: null }), false);
  assert.equal(SHARED.validateBaseline({ existed: true, enabled: false, payload: {} }), true);
  assert.equal(SHARED.validateBaseline({ existed: true, enabled: true, payload: null }), false);
  assert.equal(SHARED.validateBaseline({ existed: true, enabled: true, payload: {}, extra: true }), false);
});

// ---------------------------------------------------------------------------
// 6. Combination rules and helper predicates
// ---------------------------------------------------------------------------

test("combination rules detect real conflicts without rejecting compatible pairs", () => {
  const heavy = {
    controlId: "blindness",
    payload: { blurEnabled: true, blackoutEnabled: true, blurCoverage: "both", blackoutCoverage: "both", blurStrength: 90, blackoutOpacity: 95 }
  };
  const mildBlind = {
    controlId: "blindness",
    payload: { blurEnabled: true, blackoutEnabled: false, blurCoverage: "room", blackoutCoverage: "room", blurStrength: 30, blackoutOpacity: 40 }
  };
  const distortion = { controlId: "distortion", payload: sampleControlPayload("distortion", "easy", 71) };
  const tunnel = { controlId: "tunnel-vision", payload: sampleControlPayload("tunnel-vision", "medium", 72) };
  const chatSedate = {
    controlId: "sedate",
    payload: { blockSelfEscape: true, blockTyingOthers: true, blockCommunication: true }
  };
  const escapeSedate = {
    controlId: "sedate",
    payload: { blockSelfEscape: true, blockTyingOthers: false, blockCommunication: false }
  };
  const words = { controlId: "words", payload: { limit: 20 } };

  assert.equal(SHARED.entriesConflict(heavy, distortion), true);
  assert.equal(SHARED.entriesConflict(heavy, tunnel), true);
  assert.equal(SHARED.entriesConflict(distortion, heavy), true);
  assert.equal(SHARED.entriesConflict(mildBlind, distortion), false);
  assert.equal(SHARED.entriesConflict(chatSedate, words), true);
  assert.equal(SHARED.entriesConflict(words, chatSedate), true);
  assert.equal(SHARED.entriesConflict(escapeSedate, words), false);
  assert.equal(SHARED.entriesConflict(escapeSedate, escapeSedate), true);

  assert.equal(SHARED.controlsConflictForCard([heavy, distortion]), true);
  assert.equal(SHARED.controlsConflictForCard([mildBlind, distortion]), false);
  assert.equal(SHARED.controlsConflictForCard([words, words]), true, "duplicate controls conflict");
  assert.equal(SHARED.controlsConflictForCard([
    mildBlind, distortion, tunnel, { controlId: "words", payload: { limit: 5 } }
  ]), true, "more than two sensory controls are rejected");
});

test("phase helpers, adjustment detection and card severity behave correctly", () => {
  assert.equal(SHARED.isActivePhase("active"), true);
  assert.equal(SHARED.isActivePhase("awaiting-selection"), false);
  for (const phase of ["offer", "sent", "awaiting-selection"]) {
    assert.equal(SHARED.isOfferPhase(phase), true);
    assert.equal(SHARED.isActivePhase(phase), false);
  }
  for (const phase of ["active", "ended", "expired", "cancelled", "failed", "selecting"]) {
    assert.equal(SHARED.isOfferPhase(phase), false);
  }
  for (const phase of SHARED.TERMINAL_PHASES) assert.equal(SHARED.isTerminalPhase(phase), true);
  for (const phase of ["offer", "awaiting-selection", "active", "ending", "applying"]) {
    assert.equal(SHARED.isTerminalPhase(phase), false);
  }

  const applied = { controlId: "words", payload: { limit: 25 }, revision: 2, operationId: "op-1" };
  const live = { enabled: true, payload: { limit: 25 }, revision: 2, operationId: "op-1" };
  assert.equal(SHARED.isAppliedControlAdjusted(applied, live), false);
  assert.equal(SHARED.isAppliedControlAdjusted(applied, { ...live, enabled: false }), true);
  assert.equal(SHARED.isAppliedControlAdjusted(applied, { ...live, revision: 3 }), true);
  assert.equal(SHARED.isAppliedControlAdjusted(applied, { ...live, operationId: "op-2" }), true);
  assert.equal(SHARED.isAppliedControlAdjusted(applied, { ...live, payload: { limit: 26 } }), true);
  assert.equal(SHARED.isAppliedControlAdjusted(applied, { ...live, payload: null }), true);
  assert.equal(SHARED.isAppliedControlAdjusted(applied, null), true);
  assert.equal(SHARED.isAppliedControlAdjusted(null, live), true);

  assert.equal(SHARED.cardSeverity({ controls: [{ severity: 1 }, { severity: 4 }, { severity: 2 }] }), 4);
  assert.equal(SHARED.cardSeverity({ controls: [{ severity: 2 }, { severity: 3 }] }), 3);
  assert.equal(SHARED.cardSeverity({ controls: [] }), 1);
  assert.equal(SHARED.cardSeverity({}), 1);
  assert.equal(SHARED.cardSeverity(null), 1);
});

// ---------------------------------------------------------------------------
// 7. Descriptions, formatting, ids and purity
// ---------------------------------------------------------------------------

test("describeControl returns readable settings for every supported control", () => {
  const seen = new Set();
  for (const difficulty of SHARED.DIFFICULTIES) {
    const rng = SHARED.createSeededRng(5150 + difficulty.length);
    for (let i = 0; i < 24; i++) {
      const result = SHARED.generateOffer({
        cardCount: 3, difficulty, minMinutes: 5, maxMinutes: 120, rng
      });
      assert.equal(result.ok, true);
      for (const card of result.offer.cards) {
        for (const entry of card.controls) {
          seen.add(entry.controlId);
          const description = SHARED.describeControl(entry.controlId, entry.payload);
          assert.equal(typeof description.title, "string");
          assert.ok(description.title.length > 0);
          assert.ok(Array.isArray(description.lines) && description.lines.length > 0,
            entry.controlId + " produces visible description lines");
          assert.ok(description.lines.every(line => typeof line === "string" && line.length > 0));
        }
      }
    }
  }
  assert.deepEqual([...seen].sort(), [...SHARED.CONTROL_ORDER].sort());

  assert.deepEqual(plain(SHARED.describeControl("blindness", {
    blurEnabled: true, blackoutEnabled: false, blurCoverage: "room",
    blackoutCoverage: "room", blurStrength: 35, blackoutOpacity: 40
  })), { title: "Blindness", lines: ["Blur 35% (room)"] });
  assert.deepEqual(plain(SHARED.describeControl("blindness", {
    blurEnabled: false, blackoutEnabled: true, blurCoverage: "room",
    blackoutCoverage: "both", blurStrength: 35, blackoutOpacity: 80
  }).lines), ["Blackout 80% (room & chat)"]);
  assert.deepEqual(plain(SHARED.describeControl("blindness", {
    blurEnabled: true, blackoutEnabled: true, blurCoverage: "both",
    blackoutCoverage: "chat", blurStrength: 60, blackoutOpacity: 70
  }).lines), ["Blur 60% (room & chat)", "Blackout 70% (chat)"]);

  assert.deepEqual(plain(SHARED.describeControl("sedate", {
    blockSelfEscape: true, blockTyingOthers: true, blockCommunication: true
  }).lines), ["Cannot escape restraints", "Cannot tie others", "Outgoing chat blocked"]);
  assert.deepEqual(plain(SHARED.describeControl("sedate", {
    blockSelfEscape: false, blockTyingOthers: true, blockCommunication: false
  }).lines), ["Cannot tie others"]);

  assert.deepEqual(plain(SHARED.describeControl("interface-control", {
    blockLeaving: true, blockWardrobe: true, blockPlayerInteraction: true, blockSelf: true
  }).lines), ["Leaving blocked", "Wardrobe blocked", "Player interaction blocked", "Self-selection blocked"]);

  assert.deepEqual(plain(SHARED.describeControl("words", { limit: 12 })), {
    title: "Words", lines: ["Chat allowance: 12 words"]
  });
  assert.deepEqual(plain(SHARED.describeControl("words", { limit: 1 }).lines), ["Chat allowance: 1 word"]);

  assert.deepEqual(plain(SHARED.describeControl("input-scrambler", { enabled: true, chance: 40 })), {
    title: "Input Scrambler", lines: ["Typed letters scrambled (40% chance)"]
  });
  assert.deepEqual(plain(SHARED.describeControl("chat-scrambler", {
    enabled: true, style: "symbols", intensity: 60, preset: "custom", customSymbols: "!@#"
  }).lines), ["Chat display: Symbol Corruption · 60% intensity", "Custom symbols: !@#"]);

  const speech = {
    enabled: true,
    blockedWords: ["badword"],
    replacements: [{ from: "hello", to: "hi", mode: "chance", chance: 100, everyN: 2 }],
    shouting: { enabled: true, threshold: 55 },
    maxWords: { enabled: true, value: 4 },
    minWords: { enabled: false, value: 1 },
    maxCharsPerWord: { enabled: true, value: 7 },
    presets: { enabled: true, animal: "wolf", intensity: "strong" }
  };
  assert.equal(SHARED.validateControlPayload("speech-controls", speech), true);
  const speechDescription = SHARED.describeControl("speech-controls", speech);
  assert.equal(speechDescription.title, "Speech Controls");
  for (const expected of [
    "Shouting filter at 55%", "Maximum 4 words per message",
    "Words over 7 characters restricted", "Speech preset: Wolf (strong)",
    "1 blocked word", "1 word replacement"
  ]) {
    assert.ok(speechDescription.lines.includes(expected), "speech description includes: " + expected);
  }

  for (const difficulty of SHARED.DIFFICULTIES) {
    for (let seed = 1; seed <= 8; seed++) {
      const distortion = sampleControlPayload("distortion", difficulty, 80 + seed);
      const distortionText = SHARED.describeControl("distortion", distortion).lines.join(" | ");
      assert.ok(distortionText.includes("Overall intensity " + distortion.intensity + "%"));
      assert.ok(distortionText.includes("speed " + distortion.speed + "%"));
      const effects = distortion.effects;
      if (effects.chromatic.enabled) {
        assert.ok(distortionText.includes("separation " + effects.chromatic.separation + "%"));
        assert.ok(distortionText.includes("intensity " + effects.chromatic.intensity + "%"));
      }
      if (effects.warp.enabled) {
        assert.ok(distortionText.includes("scale " + effects.warp.scale + "%"));
        assert.ok(distortionText.includes("direction") || distortionText.includes(effects.warp.direction));
        assert.ok(distortionText.includes(effects.warp.direction));
      }
      if (effects.static.enabled) {
        assert.ok(distortionText.includes("density " + effects.static.density + "%"));
        assert.ok(distortionText.includes("frequency " + effects.static.frequency + "%"));
      }
      if (effects.glitch.enabled) {
        assert.ok(distortionText.includes("duration " + effects.glitch.duration + " ms"));
        assert.ok(distortionText.includes("randomization " + effects.glitch.randomization + "%"));
        assert.ok(distortionText.includes("burst chance " + effects.glitch.burstProbability + "%"));
      }
      if (effects.haze.enabled) {
        assert.ok(distortionText.includes("blur " + effects.haze.blur + "%"));
        assert.ok(distortionText.includes("opacity " + effects.haze.opacity + "%"));
      }
      if (effects.vignette.enabled) {
        assert.ok(distortionText.includes("radius " + effects.vignette.radius + "%"));
        assert.ok(distortionText.includes("feather " + effects.vignette.feather + "%"));
      }

      const tunnel = sampleControlPayload("tunnel-vision", difficulty, 90 + seed);
      const tunnelDescription = SHARED.describeControl("tunnel-vision", tunnel);
      const tunnelText = tunnelDescription.lines.join(" | ");
      assert.equal(tunnelDescription.title, "Tunnel Vision");
      assert.match(tunnelDescription.lines[0], /^(Tunnel view|Focus Blur view) · (circle|ellipse) shape$/);
      for (const value of [
        tunnel.radius, tunnel.darkness, tunnel.softness, tunnel.offsetX, tunnel.offsetY,
        tunnel.sensitivity, tunnel.smoothing, tunnel.lag, tunnel.minRadius, tunnel.maxRadius,
        tunnel.changeSpeed, tunnel.randomness, tunnel.breathingDepth, tunnel.transitionMs,
        tunnel.focusBlur.intensity, tunnel.focusBlur.maxBlur, tunnel.focusBlur.softness,
        tunnel.focusBlur.falloff, tunnel.focusBlur.clarity, tunnel.focusBlur.variation
      ]) {
        assert.ok(tunnelText.includes(String(value)), "tunnel description shows randomized value " + value);
      }
      assert.ok(tunnelText.includes("Offsets " + tunnel.offsetX + ", " + tunnel.offsetY));
      assert.ok(tunnelText.includes("breathing ±" + tunnel.breathingDepth + "%") ||
        tunnelText.includes("breathing off (depth " + tunnel.breathingDepth + "%)"));
    }
  }

  assert.equal(SHARED.describeControl("blindness", null).title, "Blindness");
  assert.deepEqual(plain(SHARED.describeControl("blindness", null).lines), []);
  assert.deepEqual(plain(SHARED.describeControl("not-real", {})), { title: "not-real", lines: [] });
});

test("formatDuration, formatRange and formatCountdown match the UI contract", () => {
  assert.equal(SHARED.formatDuration(0), "0 minutes");
  assert.equal(SHARED.formatDuration(30000), "30 seconds");
  assert.equal(SHARED.formatDuration(60000), "1 minute");
  assert.equal(SHARED.formatDuration(120000), "2 minutes");
  assert.equal(SHARED.formatDuration(1500000), "25 minutes");
  assert.equal(SHARED.formatDuration(3600000), "1 hour");
  assert.equal(SHARED.formatDuration(6300000), "1 hour 45 minutes");
  assert.equal(SHARED.formatDuration(7200000), "2 hours");
  assert.equal(SHARED.formatDuration(3660000), "1 hour 1 minute");

  assert.equal(SHARED.formatRange(5, 120), "5 minutes to 2 hours");
  assert.equal(SHARED.formatRange(1, 1), "1 minute to 1 minute");
  assert.equal(SHARED.formatRange(45, 90), "45 minutes to 1 hour 30 minutes");

  assert.equal(SHARED.formatCountdown(1122000), "18:42");
  assert.equal(SHARED.formatCountdown(0), "00:00");
  assert.equal(SHARED.formatCountdown(-500), "00:00");
  assert.equal(SHARED.formatCountdown(3600000), "1:00:00");
  assert.equal(SHARED.formatCountdown(3661000), "1:01:01");
  assert.equal(SHARED.formatCountdown(59999), "01:00");
});

test("createSessionId produces valid unique ids", () => {
  const rng = SHARED.createSeededRng(7);
  const first = SHARED.createSessionId(rng);
  const second = SHARED.createSessionId(rng);
  assert.equal(typeof first, "string");
  assert.match(first, SHARED.SESSION_ID_PATTERN);
  assert.match(second, SHARED.SESSION_ID_PATTERN);
  assert.notEqual(first, second);
  assert.match(SHARED.createSessionId(() => 0.123456), SHARED.SESSION_ID_PATTERN);
  assert.match(SHARED.createSessionId(() => 0), SHARED.SESSION_ID_PATTERN);
});

test("shared model stays pure and offers stay small enough for control payloads", () => {
  assert.equal(/\bdocument\s*\./.test(sharedSource), false, "shared model does not touch the DOM");
  assert.equal(/\bwindow\s*\./.test(sharedSource), false, "shared model reads only the injected root");
  assert.equal(/\bsetTimeout\s*\(/.test(sharedSource), false, "shared model schedules no timers");
  assert.equal(/\bsetInterval\s*\(/.test(sharedSource), false, "shared model schedules no intervals");
  assert.equal(/\brequestAnimationFrame\s*\(/.test(sharedSource), false, "shared model uses no animation loop");
  assert.equal(/\bfetch\s*\(/.test(sharedSource), false, "shared model performs no network access");
  assert.equal(/\bXMLHttpRequest\b/.test(sharedSource), false);

  const bigOffer = makeOfferPayload({
    difficulty: "extreme", cardCount: 3, minMinutes: 5, maxMinutes: 240,
    rng: SHARED.createSeededRng(123456)
  });
  const payload = { phase: "offer", sessionId: VALID_SESSION, ...bigOffer };
  assert.equal(SHARED.validateOfferPayload(payload).ok, true);
  assert.ok(JSON.stringify(payload).length < SHARED.MAX_PAYLOAD_CHARS,
    "extreme offer remains below the 16,000 character control payload limit");
  assert.equal(SHARED.CONTROL_ID, "tarot-cards");
  assert.equal(SHARED.CARD_COUNTS.includes(2) && SHARED.CARD_COUNTS.includes(3), true);
  assert.equal(SHARED.DIFFICULTIES.length, 4);
});
