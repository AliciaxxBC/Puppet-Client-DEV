"use strict";

// Seeded balance and randomized-duration coverage for the Tarot Cards engine.
// Complements Tests/TarotCards.test.js with larger deterministic simulations
// across 2 and 3 cards and several duration ranges. Pure Node VM test, no DOM.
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

function makeOffer(options) {
  const result = SHARED.generateOffer({
    minMinutes: 5,
    maxMinutes: 120,
    ...options,
    rng: SHARED.createSeededRng(options.seed)
  });
  assert.equal(result.ok, true, "generated offer seed " + options.seed + ": " + JSON.stringify(result.errors));
  return result.offer;
}

function profileCountBounds(difficulty) {
  const counts = SHARED.DIFFICULTY_PROFILES[difficulty].counts.map(entry => entry[0]);
  return { min: Math.min(...counts), max: Math.max(...counts) };
}

function assertValidGeneratedCard(card, difficulty, bounds) {
  const validation = SHARED.validateCard(card, bounds);
  assert.equal(validation.ok, true, "card valid: " + JSON.stringify(validation.errors));
  const profile = SHARED.DIFFICULTY_PROFILES[difficulty];
  const countBounds = profileCountBounds(difficulty);
  assert.ok(card.controls.length >= countBounds.min && card.controls.length <= countBounds.max,
    difficulty + " control count " + card.controls.length + " within " + countBounds.min + ".." + countBounds.max);
  const ids = card.controls.map(entry => entry.controlId);
  assert.equal(new Set(ids).size, ids.length, "no duplicate controls on a card");
  assert.equal(SHARED.controlsConflictForCard(card.controls), false, "no conflicting or over-limit combinations");
  let sensory = 0;
  for (const entry of card.controls) {
    assert.ok(SHARED.CONTROL_ORDER.includes(entry.controlId), "supported control " + entry.controlId);
    assert.ok(Number.isInteger(entry.severity) && entry.severity >= 1 && entry.severity <= 4, "severity 1..4");
    assert.equal(SHARED.validateControlPayload(entry.controlId, entry.payload), true,
      "valid payload for " + entry.controlId + " at " + difficulty);
    const described = SHARED.describeControl(entry.controlId, entry.payload);
    assert.ok(described.title && Array.isArray(described.lines) && described.lines.length >= 1,
      entry.controlId + " has visible description lines");
    if (SHARED.SENSORY_CONTROLS.includes(entry.controlId)) sensory += 1;
  }
  for (let i = 0; i < card.controls.length; i += 1) {
    for (let j = i + 1; j < card.controls.length; j += 1) {
      assert.equal(SHARED.entriesConflict(card.controls[i], card.controls[j]), false,
        "compatible pair " + card.controls[i].controlId + " + " + card.controls[j].controlId);
    }
  }
  assert.ok(sensory <= profile.maxSensory, "sensory control count respects profile max");
  assert.ok(sensory <= SHARED.MAX_SENSORY_PER_CARD, "sensory control count respects absolute cap");
}

function generatedControl(controlId, difficulty, predicate, seedBase) {
  for (let offset = 1; offset <= 600; offset += 1) {
    const offer = makeOffer({
      seed: seedBase + offset,
      cardCount: 2,
      difficulty,
      availableControls: [controlId]
    });
    for (const card of offer.cards) {
      for (const entry of card.controls) {
        if (!predicate || predicate(entry)) return clone(entry);
      }
    }
  }
  throw new Error("Could not generate fixture control " + controlId + " at " + difficulty);
}

function simulateDifficulty(cardCount, offersPerDifficulty) {
  const stats = {};
  for (let difficultyIndex = 0; difficultyIndex < SHARED.DIFFICULTIES.length; difficultyIndex += 1) {
    const difficulty = SHARED.DIFFICULTIES[difficultyIndex];
    const tierCounts = [0, 0, 0, 0, 0];
    const controlCountHistogram = {};
    let cards = 0;
    let controls = 0;
    let severityTotal = 0;
    let peakTotal = 0;
    let offerCount = 0;
    for (let index = 0; index < offersPerDifficulty; index += 1) {
      const seed = 100000 * (difficultyIndex + 1) + cardCount * 1000 + index + 1;
      const offer = makeOffer({
        seed,
        cardCount,
        difficulty,
        minMinutes: 5,
        maxMinutes: 120
      });
      assert.equal(offer.cards.length, cardCount, "offer respects requested card count");
      offerCount += 1;
      for (const card of offer.cards) {
        assertValidGeneratedCard(card, difficulty, { minMinutes: 5, maxMinutes: 120 });
        cards += 1;
        peakTotal += SHARED.cardSeverity(card);
        controls += card.controls.length;
        controlCountHistogram[card.controls.length] = (controlCountHistogram[card.controls.length] || 0) + 1;
        for (const entry of card.controls) {
          severityTotal += entry.severity;
          tierCounts[entry.severity] += 1;
        }
      }
    }
    stats[difficulty] = {
      offers: offerCount,
      cards,
      avgControls: controls / cards,
      avgSeverity: severityTotal / controls,
      avgPeak: peakTotal / cards,
      tierShare: [0, 1, 2, 3, 4].map(tier => (tier === 0 ? 0 : tierCounts[tier] / controls)),
      tierCounts,
      controlCountHistogram
    };
  }
  return stats;
}

test("seeded simulation separates all four difficulties by controls, severity, peak and high-tier share", () => {
  for (const cardCount of SHARED.CARD_COUNTS) {
    const stats = simulateDifficulty(cardCount, 250);
    for (const difficulty of SHARED.DIFFICULTIES) {
      assert.equal(stats[difficulty].offers, 250);
      assert.equal(stats[difficulty].cards, 250 * cardCount);
    }

    assert.ok(stats.easy.avgControls <= stats.medium.avgControls - 0.3,
      cardCount + "-card medium adds controls over easy: " + stats.easy.avgControls.toFixed(2) + " vs " + stats.medium.avgControls.toFixed(2));
    assert.ok(stats.medium.avgControls <= stats.hard.avgControls - 0.5,
      cardCount + "-card hard adds controls over medium: " + stats.medium.avgControls.toFixed(2) + " vs " + stats.hard.avgControls.toFixed(2));
    assert.ok(stats.hard.avgControls <= stats.extreme.avgControls - 0.6,
      cardCount + "-card extreme adds controls over hard: " + stats.hard.avgControls.toFixed(2) + " vs " + stats.extreme.avgControls.toFixed(2));
    assert.ok(stats.easy.avgControls < 1.7 && stats.extreme.avgControls > 3.4);

    assert.ok(stats.easy.avgSeverity <= stats.medium.avgSeverity - 0.25,
      cardCount + "-card medium raises average severity: " + stats.easy.avgSeverity.toFixed(2) + " vs " + stats.medium.avgSeverity.toFixed(2));
    assert.ok(stats.medium.avgSeverity <= stats.hard.avgSeverity - 0.4);
    assert.ok(stats.hard.avgSeverity <= stats.extreme.avgSeverity - 0.35);
    assert.ok(stats.easy.avgSeverity < 1.55 && stats.extreme.avgSeverity > 2.9);

    assert.ok(stats.easy.avgPeak <= stats.medium.avgPeak - 0.4,
      cardCount + "-card peak severity increases from easy to medium");
    assert.ok(stats.medium.avgPeak <= stats.hard.avgPeak - 0.5);
    assert.ok(stats.hard.avgPeak <= stats.extreme.avgPeak - 0.3);
    assert.ok(stats.easy.avgPeak < 1.7 && stats.extreme.avgPeak > 3.5);

    assert.ok(stats.easy.tierShare[4] < 0.005, "Easy almost never rolls tier 4");
    assert.ok(stats.medium.tierShare[4] < stats.hard.tierShare[4] - 0.05, "Hard raises tier-4 share over Medium");
    assert.ok(stats.hard.tierShare[4] < stats.extreme.tierShare[4] - 0.15, "Extreme raises tier-4 share over Hard");
    assert.ok(stats.extreme.tierShare[4] > 0.3, "Extreme strongly favours tier 4");
    assert.ok(stats.easy.tierShare[1] > stats.easy.tierShare[2], "Easy favours mild settings");
    assert.ok(stats.extreme.tierShare[4] > stats.extreme.tierShare[1], "Extreme favours severe settings");
    assert.ok(stats.easy.tierCounts[4] === 0, "Easy never uses tier 4 with valid combinations");

    const countKeys = difficulty => Object.keys(stats[difficulty].controlCountHistogram).map(Number);
    assert.ok(Math.min(...countKeys("extreme")) >= 3, "Extreme starts at three or more settings");
    assert.ok(Math.max(...countKeys("easy")) <= 2, "Easy stops at two settings");
  }
});

test("durations are whole-minute, within range, independently varied, and a softer card can last longer", () => {
  const ranges = [[5, 120], [1, 720], [30, 30]];
  for (const [minMinutes, maxMinutes] of ranges) {
    const bounds = { minMinutes, maxMinutes };
    let offersWithRange = 0;
    let offersWithDifferentCardDurations = 0;
    const seenMinutes = [];
    for (let difficultyIndex = 0; difficultyIndex < SHARED.DIFFICULTIES.length; difficultyIndex += 1) {
      const difficulty = SHARED.DIFFICULTIES[difficultyIndex];
      for (const cardCount of SHARED.CARD_COUNTS) {
        for (let index = 0; index < 50; index += 1) {
          const seed = 777000 + difficultyIndex * 10000 + cardCount * 1000 + index + 1;
          const offer = makeOffer({ seed, cardCount, difficulty, minMinutes, maxMinutes });
          assert.equal(offer.cards.length, cardCount);
          const minutes = [];
          for (const card of offer.cards) {
            assert.ok(Number.isInteger(card.durationMs), "duration is an integer number of milliseconds");
            assert.equal(card.durationMs % 60000, 0, "duration is whole minutes");
            const cardMinutes = card.durationMs / 60000;
            assert.ok(cardMinutes >= minMinutes && cardMinutes <= maxMinutes,
              "duration " + cardMinutes + " inside " + minMinutes + ".." + maxMinutes);
            assert.equal(SHARED.validateCard(card, bounds).ok, true);
            minutes.push(cardMinutes);
            seenMinutes.push(cardMinutes);
          }
          if (minMinutes === maxMinutes) {
            assert.ok(minutes.every(value => value === minMinutes), "exact range stays exact");
          } else {
            offersWithRange += 1;
            if (new Set(minutes).size > 1) offersWithDifferentCardDurations += 1;
          }
        }
      }
    }
    if (minMinutes === maxMinutes) {
      assert.equal(offersWithRange, 0);
      assert.ok(seenMinutes.every(value => value === minMinutes));
    } else {
      const differingShare = offersWithDifferentCardDurations / offersWithRange;
      assert.ok(differingShare > 0.85,
        "cards in a session usually get different durations (" + minMinutes + ".." + maxMinutes + ": " + differingShare.toFixed(3) + ")");
    }
    if (minMinutes === 1 && maxMinutes === 720) {
      assert.ok(Math.min(...seenMinutes) <= 24, "wide ranges produce low durations");
      assert.ok(Math.max(...seenMinutes) >= 690, "wide ranges produce high durations");
    }
  }

  // Seeded fixture: the higher-severity card is deliberately shorter.
  const lowerLongerOffer = makeOffer({ seed: 3, cardCount: 2, difficulty: "medium", minMinutes: 5, maxMinutes: 120 });
  const [higherCard, lowerCard] = lowerLongerOffer.cards;
  assert.ok(SHARED.cardSeverity(higherCard) > SHARED.cardSeverity(lowerCard), "fixture has a more severe first card");
  assert.ok(lowerCard.durationMs > higherCard.durationMs, "softer card can legitimately last longer");
  assert.equal(higherCard.durationMs, 101 * 60000);
  assert.equal(lowerCard.durationMs, 118 * 60000);

  // Seeded fixture: three cards can each receive a different duration.
  const distinctOffer = makeOffer({ seed: 2, cardCount: 3, difficulty: "medium", minMinutes: 5, maxMinutes: 120 });
  assert.deepEqual(plain(distinctOffer.cards.map(card => card.durationMs / 60000)), [12, 59, 110]);
});

test("every generated card uses supported schemas and valid combinations across counts and ranges", () => {
  const seenControls = new Set();
  let offersChecked = 0;
  let cardsChecked = 0;
  for (const [minMinutes, maxMinutes] of [[5, 120], [1, 720], [60, 60]]) {
    const bounds = { minMinutes, maxMinutes };
    for (let difficultyIndex = 0; difficultyIndex < SHARED.DIFFICULTIES.length; difficultyIndex += 1) {
      const difficulty = SHARED.DIFFICULTIES[difficultyIndex];
      for (const cardCount of SHARED.CARD_COUNTS) {
        for (let index = 0; index < 30; index += 1) {
          const seed = 310000 + difficultyIndex * 10000 + cardCount * 1000 + index + 1;
          const offer = makeOffer({ seed, cardCount, difficulty, minMinutes, maxMinutes });
          assert.deepEqual(Object.keys(offer).sort(), [
            "cardCount", "cards", "difficulty", "maxMinutes", "minMinutes"
          ]);
          assert.equal(offer.cardCount, cardCount);
          assert.equal(offer.difficulty, difficulty);
          assert.equal(offer.cards.length, cardCount);
          const payloadResult = SHARED.validateOfferPayload({
            phase: "offer", sessionId: "tc-balance-offer-01", ...offer
          });
          assert.equal(payloadResult.ok, true, "generated offer payload validates: " + JSON.stringify(payloadResult.errors));
          offersChecked += 1;
          for (const card of offer.cards) {
            assertValidGeneratedCard(card, difficulty, bounds);
            cardsChecked += 1;
            for (const entry of card.controls) seenControls.add(entry.controlId);
          }
        }
      }
    }
  }
  assert.equal(offersChecked, 3 * 4 * 2 * 30);
  assert.equal(cardsChecked, 1800, "checked every card in the sample");
  assert.deepEqual([...seenControls].sort(), [...SHARED.CONTROL_ORDER].sort(),
    "every supported control appears in generated cards");
});

test("seeded generation is reproducible and tampered or conflicting generated cards are rejected", () => {
  const options = { cardCount: 3, difficulty: "hard", minMinutes: 5, maxMinutes: 120 };
  const first = makeOffer({ ...options, seed: 12345 });
  const same = makeOffer({ ...options, seed: 12345 });
  const different = makeOffer({ ...options, seed: 12346 });
  assert.deepEqual(plain(first), plain(same), "same seed reproduces the exact offer");
  assert.notDeepEqual(plain(first), plain(different), "a different seed produces a different offer");

  const wordsOffer = makeOffer({
    seed: 2222, cardCount: 2, difficulty: "hard", minMinutes: 5, maxMinutes: 120,
    availableControls: ["words"]
  });
  const card = clone(wordsOffer.cards[0]);
  const bounds = { minMinutes: 5, maxMinutes: 120 };
  assert.equal(SHARED.validateCard(card, bounds).ok, true);
  assert.equal(card.controls[0].controlId, "words");

  const fractional = clone(card);
  fractional.durationMs += 30000;
  assert.equal(SHARED.validateCard(fractional, bounds).ok, false, "non-whole-minute duration is rejected");

  const tooShort = clone(card);
  tooShort.durationMs = 4 * 60000;
  assert.equal(SHARED.validateCard(tooShort, bounds).ok, false, "duration below minimum is rejected");

  const badPayload = clone(card);
  badPayload.controls[0].payload.limit = -1;
  assert.equal(SHARED.validateCard(badPayload, bounds).ok, false, "out-of-range payload is rejected");

  const unknown = clone(card);
  unknown.controls[0].controlId = "not-a-control";
  assert.equal(SHARED.validateCard(unknown, bounds).ok, false, "unknown control is rejected");

  const duplicate = clone(card);
  duplicate.controls.push(clone(duplicate.controls[0]));
  assert.equal(SHARED.validateCard(duplicate, bounds).ok, false, "duplicate control is rejected");

  const offerPayload = { phase: "offer", sessionId: "tc-balance-session-01", ...plain(wordsOffer) };
  assert.equal(SHARED.validateOfferPayload(offerPayload).ok, true);
  const duplicateOffer = clone(offerPayload);
  duplicateOffer.cards[1].id = duplicateOffer.cards[0].id;
  assert.equal(SHARED.validateOfferPayload(duplicateOffer).ok, false, "duplicate card id is rejected");

  // Build real generated payloads, then combine them into invalid cards.
  const heavyBlindness = generatedControl("blindness", "extreme",
    entry => entry.payload.blackoutEnabled === true &&
      (entry.payload.blackoutCoverage === "both" || entry.payload.blackoutOpacity >= 70), 410000);
  const distortion = generatedControl("distortion", "extreme", null, 420000);
  const heavyMix = {
    id: "card-1", title: "Heavy Blindness Mix", durationMs: 300000,
    controls: [heavyBlindness, distortion]
  };
  const heavyValidation = SHARED.validateCard(heavyMix, bounds);
  assert.equal(heavyValidation.ok, false, "heavy Blindness with Distortion is rejected");
  assert.match(heavyValidation.errors.join(" "), /incompatible/);

  const sedateCommunication = generatedControl("sedate", "extreme",
    entry => entry.payload.blockCommunication === true, 430000);
  const words = generatedControl("words", "extreme", null, 440000);
  const communicationMix = {
    id: "card-1", title: "Blocked Communication", durationMs: 300000,
    controls: [sedateCommunication, words]
  };
  const communicationValidation = SHARED.validateCard(communicationMix, bounds);
  assert.equal(communicationValidation.ok, false, "Sedate blockCommunication with Words is rejected");
  assert.match(communicationValidation.errors.join(" "), /incompatible/);

  const mildBlindness = generatedControl("blindness", "easy", null, 450000);
  const mildDistortion = generatedControl("distortion", "easy", null, 460000);
  const mildTunnel = generatedControl("tunnel-vision", "easy", null, 470000);
  const tripleSensory = {
    id: "card-1", title: "Three Sensory Controls", durationMs: 300000,
    controls: [mildBlindness, mildDistortion, mildTunnel]
  };
  const sensoryValidation = SHARED.validateCard(tripleSensory, bounds);
  assert.equal(sensoryValidation.ok, false, "three sensory controls on one card are rejected");
  assert.match(sensoryValidation.errors.join(" "), /incompatible/);
});
