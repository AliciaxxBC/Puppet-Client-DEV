/* Puppet Client Position Controller stickman illustrations.
 * Accurate, lightweight SVG figures matching Bondage Club's real poses.
 * Pure data-URI generator: no DOM reads, no external assets, no animation.
 * Every data URI is built once and cached for reuse by mounted workspaces.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const VIEWBOX = "0 0 64 64";
  const PALETTE = "#ffe0ee";
  const STROKE_WIDTH = "4.2";

  function svgUri(body) {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + VIEWBOX +
      '" width="64" height="64" fill="none">' +
      '<g stroke="' + PALETTE + '" stroke-width="' + STROKE_WIDTH +
      '" stroke-linecap="round" stroke-linejoin="round">' + body + '</g></svg>';
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  }

  // Front-view upper-body figures: highlighted arms over a shared torso/legs.
  // The head is centred at (32, 12), shoulders around y=23 and hips at y=38.
  const upperBodies = Object.freeze({
    // Arms hang at the sides with hands folded together in front of the pelvis.
    BaseUpper: '<path d="M27 23 L22 31 L29 36 M37 23 L42 31 L35 36 M29 36 L35 36"/>',
    // Elbows bend out and down; forearms rise vertically with hands beside the head.
    Yoked: '<path d="M27 24 L16 32 L16 10 M37 24 L48 32 L48 10"/>' +
      '<path d="M13 10 L19 10 M45 10 L51 10" opacity=".55"/>',
    // Arms rise past flared elbows and meet above the crown of the head.
    OverTheHead: '<path d="M27 23 C21 21 16 17 17 11 C18 6 25 3 32 3 ' +
      'M37 23 C43 21 48 17 47 11 C46 6 39 3 32 3"/>',
    // Upper arms hang at the sides, elbows slightly out; forearms fold behind
    // the torso and the hands are hidden from the front.
    BackBoxTie: '<path d="M27 23 L20 31 M37 23 L44 31"/>' +
      '<path d="M20 31 L29 35 M44 31 L35 35 M29 35 L35 35" opacity=".35"/>',
    // Arms stay close and go down behind the back with wrists cuffed low.
    BackCuffs: '<path d="M27 23 L24 34 M37 23 L40 34"/>' +
      '<path d="M24 34 L29 41 M40 34 L35 41" opacity=".5"/>' +
      '<path d="M29 41 L35 41"/>' +
      '<circle cx="32" cy="41" r="2.2" fill="' + PALETTE + '" stroke="none"/>'
  });

  // Front-view lower-body figures: highlighted legs under a dimmed upper body.
  const lowerBodies = Object.freeze({
    // Standing with feet slightly apart.
    BaseLower: '<path d="M30 38 L25 56 M34 38 L39 56"/>',
    // Standing with legs together.
    LegsClosed: '<path d="M30 38 L30 57 M34 38 L34 57"/>',
    // Kneeling with knees close together and lower legs folded back.
    Kneel: '<path d="M30 38 L28 47 L21 51 M34 38 L36 47 L43 51"/>',
    // Kneeling with knees wide apart and lower legs folded back.
    KneelingSpread: '<path d="M29 38 L17 48 L8 50 M35 38 L47 48 L56 50"/>'
  });

  // Side-view full-body All Fours figure facing left: head, horizontal torso,
  // straight front arms on the ground and folded rear legs on the ground.
  const fullBodies = Object.freeze({
    AllFours: '<circle cx="13" cy="24" r="5" fill="' + PALETTE + '" stroke="none"/>' +
      '<path d="M17 25 L22 27 L44 32"/>' +
      '<path d="M22 28 L20 51"/>' +
      '<path d="M26 29 L25 51" opacity=".5"/>' +
      '<path d="M44 32 L45 51 L59 52"/>' +
      '<path d="M40 32 L39 50 L54 51" opacity=".45"/>'
  });

  const cache = Object.create(null);

  function upperSvg(pose) {
    if (!Object.prototype.hasOwnProperty.call(upperBodies, pose)) return null;
    const body = upperBodies[pose];
    if (!body) return null;
    return svgUri('<circle cx="32" cy="12" r="5" fill="' + PALETTE + '" stroke="none"/>' +
      '<path d="M32 22 L32 38"/>' + body +
      '<path d="M30 38 L29 56 M34 38 L35 56" opacity=".35"/>');
  }

  function lowerSvg(pose) {
    if (!Object.prototype.hasOwnProperty.call(lowerBodies, pose)) return null;
    const body = lowerBodies[pose];
    if (!body) return null;
    return svgUri('<circle cx="32" cy="12" r="5" fill="' + PALETTE + '" stroke="none" opacity=".45"/>' +
      '<path d="M32 22 L32 38" opacity=".35"/>' +
      '<path d="M28 22 L22 36 M36 22 L42 36" opacity=".35"/>' + body);
  }

  function fullSvg(pose) {
    if (!Object.prototype.hasOwnProperty.call(fullBodies, pose)) return null;
    const body = fullBodies[pose];
    if (!body) return null;
    return svgUri(body);
  }

  function cached(key, factory) {
    if (Object.prototype.hasOwnProperty.call(cache, key)) return cache[key];
    const value = factory();
    cache[key] = value;
    return value;
  }

  function forUpper(pose) {
    return cached("upper:" + pose, () => upperSvg(pose));
  }

  function forLower(pose) {
    return cached("lower:" + pose, () => lowerSvg(pose));
  }

  function forFull(pose) {
    return cached("full:" + pose, () => fullSvg(pose));
  }

  function warm() {
    for (const pose of Object.keys(upperBodies)) forUpper(pose);
    for (const pose of Object.keys(lowerBodies)) forLower(pose);
    for (const pose of Object.keys(fullBodies)) forFull(pose);
    return true;
  }

  ROOT.PuppetClientPositionIcons = Object.freeze({
    forUpper,
    forLower,
    forFull,
    warm
  });
})();
