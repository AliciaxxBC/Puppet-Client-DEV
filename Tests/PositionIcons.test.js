"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const iconSource = fs.readFileSync(path.join(root, "Features/Position-Icons.js"), "utf8");

function createIcons() {
  const window = { console };
  window.window = window;
  const context = vm.createContext({ window, console, encodeURIComponent });
  vm.runInContext(iconSource, context, { filename: "Features/Position-Icons.js" });
  return { icons: window.PuppetClientPositionIcons, window };
}

function decodeSvg(src) {
  const match = /^data:image\/svg\+xml;charset=utf-8,(.*)$/s.exec(String(src || ""));
  assert.ok(match, "expected a UTF-8 SVG data URI");
  return decodeURIComponent(match[1]);
}

test("active stickman icons are present, distinct, well-formed and cached", () => {
  const { icons } = createIcons();
  assert.ok(icons, "icon module must expose PuppetClientPositionIcons");
  assert.deepEqual(Object.keys(icons).sort(), ["forFull", "forLower", "forUpper", "warm"]);

  const upper = ["BaseUpper", "Yoked", "OverTheHead", "BackBoxTie", "BackCuffs"];
  const lower = ["BaseLower", "LegsClosed", "Kneel", "KneelingSpread"];
  const all = [...upper.map(pose => ["upper", pose]), ...lower.map(pose => ["lower", pose]), ["full", "AllFours"]];

  const seen = new Set();
  for (const [kind, pose] of all) {
    const src = kind === "upper" ? icons.forUpper(pose)
      : (kind === "lower" ? icons.forLower(pose) : icons.forFull(pose));
    assert.equal(typeof src, "string", kind + " " + pose + " must return a data URI");
    assert.ok(src.startsWith("data:image/svg+xml;charset=utf-8,"), pose + " uses the inline SVG URI format");
    assert.equal(seen.has(src), false, pose + " must have a distinct illustration");
    seen.add(src);

    const svg = decodeSvg(src);
    assert.ok(svg.startsWith("<svg ") && svg.endsWith("</svg>"), pose + " decodes to an SVG");
    assert.ok(svg.includes('viewBox="0 0 64 64"'), pose + " keeps the 64x64 view box");
    assert.ok(svg.includes('width="64" height="64"'), pose + " keeps the 64x64 display size");
    assert.ok(svg.includes('stroke="#ffe0ee"'), pose + " keeps the pink stickman stroke");
    assert.ok(svg.includes('stroke-width="4.2"'), pose + " keeps the shared line thickness");
    assert.ok(svg.includes('stroke-linecap="round" stroke-linejoin="round"'), pose + " keeps round strokes");
    assert.equal(/<image|<animate|https?:\/\//i.test(svg.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/, "")), false,
      pose + " must not use external images or animation");
  }

  // Cache identity: repeated lookups return the exact same string, and warm()
  // is idempotent and does not replace cached values.
  assert.equal(icons.forUpper("Yoked"), icons.forUpper("Yoked"));
  assert.equal(icons.forLower("Kneel"), icons.forLower("Kneel"));
  assert.equal(icons.forFull("AllFours"), icons.forFull("AllFours"));
  assert.equal(icons.warm(), true);
  assert.equal(icons.warm(), true);

  // Removed pose and unknown values fail safely with null instead of a generic figure.
  assert.equal(icons.forUpper("BackElbowTouch"), null, "removed BackElbowTouch option has no illustration");
  assert.equal(icons.forUpper("UnknownPose"), null);
  assert.equal(icons.forLower("Spread"), null);
  assert.equal(icons.forFull("Hogtied"), null);
  assert.equal(icons.forUpper("__proto__"), null);
  assert.equal(icons.forLower("constructor"), null);
  assert.equal(iconSource.includes("document."), false, "icon module must not read the DOM");
});

test("upper-body illustrations match the real Bondage Club arm positions", () => {
  const { icons } = createIcons();
  const svg = pose => decodeSvg(icons.forUpper(pose));

  const armsDown = svg("BaseUpper");
  assert.ok(armsDown.includes("M27 23 L22 31 L29 36"), "Arms Down: left arm hangs down and bends inward");
  assert.ok(armsDown.includes("M37 23 L42 31 L35 36"), "Arms Down: right arm mirrors it");
  assert.ok(armsDown.includes("M29 36 L35 36"), "Arms Down: hands fold together low in front");
  assert.ok(armsDown.includes('opacity=".35"'), "Arms Down: legs stay dimmed behind the highlighted arms");

  const handsUp = svg("Yoked");
  assert.ok(handsUp.includes("M27 24 L16 32 L16 10"), "Hands Up: left elbow is out at waist height and forearm rises");
  assert.ok(handsUp.includes("M37 24 L48 32 L48 10"), "Hands Up: right side mirrors the pose");
  assert.equal(/L16 22 L16 10/.test(handsUp), false, "Hands Up must not collapse into a horizontal T-pose");
  assert.ok(handsUp.includes("M13 10 L19 10") && handsUp.includes("M45 10 L51 10"),
    "Hands Up: raised hands sit beside the head");

  const overHead = svg("OverTheHead");
  assert.ok(overHead.includes("M27 23 C21 21 16 17 17 11 C18 6 25 3 32 3"),
    "Arms Over Head: left arm rises past a flared elbow and curves inward");
  assert.ok(overHead.includes("M37 23 C43 21 48 17 47 11 C46 6 39 3 32 3"),
    "Arms Over Head: right arm meets the left above the crown");
  assert.ok(overHead.includes('<circle cx="32" cy="12" r="5"'), "Arms Over Head: head stays below the joined hands");

  const boxTie = svg("BackBoxTie");
  assert.ok(boxTie.includes("M27 23 L20 31 M37 23 L44 31"),
    "Box Tie: upper arms hang down with elbows slightly out");
  assert.ok(boxTie.includes('d="M20 31 L29 35 M44 31 L35 35 M29 35 L35 35" opacity=".35"'),
    "Box Tie: forearms fold behind the torso and are dimmed (hidden from front)");
  assert.equal(/cy="41"/.test(boxTie), false, "Box Tie: no low cuff marker or front hands");
  assert.equal(boxTie.includes("M27 23 L22 31"), false, "Box Tie must differ from Arms Down arms at the sides");
  assert.equal(boxTie.includes("L29 36"), false, "Box Tie must differ from Arms Down hands in front");

  const backCuffs = svg("BackCuffs");
  assert.ok(backCuffs.includes("M27 23 L24 34") && backCuffs.includes("M37 23 L40 34"),
    "Back Cuffs: arms go straight down close to the torso");
  assert.ok(backCuffs.includes("M24 34 L29 41") && backCuffs.includes("M40 34 L35 41"),
    "Back Cuffs: hidden wrists angle inward low behind the back");
  assert.ok(backCuffs.includes("M29 41 L35 41") && backCuffs.includes('<circle cx="32" cy="41" r="2.2"'),
    "Back Cuffs: wrists are joined low by a cuff marker");
  assert.ok(backCuffs.includes('opacity=".5"'), "Back Cuffs: behind-back segments are dimmed");
  assert.notEqual(boxTie, backCuffs, "Box Tie and Back Cuffs must not share the same silhouette");
});

test("lower-body and All Fours illustrations show the real poses", () => {
  const { icons } = createIcons();
  const lower = pose => decodeSvg(icons.forLower(pose));

  const legsApart = lower("BaseLower");
  assert.ok(legsApart.includes("M30 38 L25 56 M34 38 L39 56"), "Standing: legs angle apart");
  assert.ok(legsApart.includes('opacity=".45"') && legsApart.includes('opacity=".35"'),
    "Standing: upper body and arms stay dimmed");

  const closed = lower("LegsClosed");
  assert.ok(closed.includes("M30 38 L30 57 M34 38 L34 57"), "Legs Closed: legs go straight down together");

  const kneel = lower("Kneel");
  assert.ok(kneel.includes("M30 38 L28 47 L21 51") && kneel.includes("M34 38 L36 47 L43 51"),
    "Kneeling: knees stay close and lower legs fold back");
  assert.equal(kneel.includes("L17 48"), false, "Kneeling must not use the wide-spread knee shape");

  const spread = lower("KneelingSpread");
  assert.ok(spread.includes("M29 38 L17 48 L8 50") && spread.includes("M35 38 L47 48 L56 50"),
    "Knees Spread: thighs angle wide and lower legs fold back");
  assert.notEqual(kneel, spread, "Kneeling and Knees Spread must stay visually distinct");

  const allFours = decodeSvg(icons.forFull("AllFours"));
  assert.ok(allFours.includes('<circle cx="13" cy="24" r="5"'), "All Fours: head is forward at the left");
  assert.ok(allFours.includes("M17 25 L22 27 L44 32"), "All Fours: torso is horizontal from shoulders to hips");
  assert.ok(allFours.includes("M22 28 L20 51") && allFours.includes("M26 29 L25 51"),
    "All Fours: front arms go straight down to hands on the ground");
  assert.ok(allFours.includes("M44 32 L45 51 L59 52"), "All Fours: thigh drops to a knee with the shin along the ground");
  assert.ok(allFours.includes("M40 32 L39 50 L54 51"), "All Fours: the second leg is shown slightly behind");
  assert.ok(allFours.includes('opacity=".5"') && allFours.includes('opacity=".45"'),
    "All Fours: far limbs stay dimmed for depth");
  assert.equal(allFours.includes("M32 38"), false, "All Fours must not reuse the standing torso icon");
});
