# Distortion and Tunnel Vision / Focus Blur

Task 32 added two independent visual controls to Puppet Client DEV, and Task 33 expanded Tunnel Vision with Focus Blur (Task 34 removed Text Pulses):

- **Distortion** (`distortion`) changes how the game looks without hiding it.
- **Tunnel Vision** (`tunnel-vision`) restricts the visible area with either a dark mask (Tunnel Vision) or a blurred surround around a clear focus area (Focus Blur, a vision style inside the same control).

Both controls use the generic control-state, revision, persistence, role-swap and restore path. Both are separate from Blindness. Blindness remains unchanged and keeps its own layers, timers, payload and settings.

## Layers and ordering

`Core/Layers.js` is the single source for stacking values:

| Layer | Value | Purpose |
| --- | --- | --- |
| `GAME` | 0 | Game canvas and native UI |
| `DISTORTION` | 2147482800 | Distortion backdrop layers, noise, glitch and canvas filter |
| `TEXT_PULSES` | 2147483250 | Task 34 Text Pulses click-through overlay |
| `TUNNEL_VISION` | 2147482950 | Tunnel Vision dark mask and Focus Blur layer |
| `BLINDNESS` | 2147483000 | Existing Blur and Blackout |
| `WORDS` | 2147483100 | Existing Words presentation |
| `WATERMARK` | 2147483200 | Existing watermark |
| `PANEL` | 2147483300 | Puppet Client panel |
| `TEXT_OVERLAY` | 2147483360 | Text Overlay |
| `POPUP` | 2147483400 | Request popups |
| `TYPE_OVERLAY` | 2147483600 | Full-screen Type task |
| `ERROR_BADGE` | 2147483647 | Startup error badge |

Tunnel Vision (and Focus Blur) sits above Distortion and darkens or blurs what is below it. Text Pulses sits above the watermark and below the panel. Blindness Blur and Blackout sit above both, so a full Blackout still hides the game effects. All visual-effect layers use `pointer-events: none !important` and never capture game clicks.

## Controls and commands

| Control ID | Title | Command names | Command control ID |
| --- | --- | --- | --- |
| `distortion` | `Distortion` | `distortion.set`, `distortion.clear`, `distortion.get` | `distortion` |
| `tunnel-vision` | `Tunnel Vision` | `tunnel-vision.set`, `tunnel-vision.clear`, `tunnel-vision.get` | `tunnel-vision` |

Catalogue metadata (must match `Core/Control-Catalogue.js`, `Tests/Build.test.js` and control sources exactly):

```js
{
  id: "distortion",
  title: "Distortion",
  description: "Distort the Puppet's screen with visual interference effects.",
  keywords: ["distortion", "visual", "chromatic", "aberration", "warp", "static", "noise", "glitch", "haze", "blur", "colour", "color", "vignette", "screen", "effect", "effects"]
}
```

```js
{
  id: "tunnel-vision",
  title: "Tunnel Vision",
  description: "Restrict the Puppet's view to a configurable vision area.",
  keywords: ["tunnel", "vision", "tunnel vision", "mask", "radius", "cursor", "follow", "spotlight", "dark", "vignette", "screen", "view"]
}
```

Catalogue and bundle order place Distortion and Tunnel Vision after `blindness`, followed by the Task 34 controls `input-scrambler`, `chat-scrambler` and `text-pulses`, and then `type`. Focus Blur has no separate catalogue entry or bundle.

## Distortion configuration

Defaults, ranges and enums are owned by `window.PuppetClientVisualEffectsShared`.

```js
{
  enabled: false,
  preset: "subtle", // "subtle" | "unsettling" | "glitched" | "hazy" | "disorienting" | "extreme" | "custom"
  intensity: 50,    // 0..100 overall strength multiplier
  speed: 100,       // 25..200 animation speed percentage
  effects: {
    chromatic: { enabled: true,  separation: 35, intensity: 70, pulse: false }, // separation/intensity 0..100
    warp:      { enabled: false, intensity: 45, scale: 45, speed: 40, direction: "both", animated: true },
    // warp: intensity/scale/speed 0..100; direction "horizontal" | "vertical" | "diagonal" | "both"
    static:    { enabled: false, intensity: 45, density: 45, frequency: 35, opacity: 35, bursts: false },
    // static: all numbers 0..100; bursts boolean
    glitch:    { enabled: false, frequency: 40, duration: 260, intensity: 55, randomization: 45, burstProbability: 50 },
    // glitch: frequency/intensity/randomization/burstProbability 0..100; duration integer 100..1200 ms
    haze:      { enabled: true, blur: 45, opacity: 22, tint: "#b48cff", tintEnabled: false, edge: "soft" },
    // haze: blur/opacity 0..100; edge "full" | "soft" | "vignette"; tint "#rrggbb"
    color:     { enabled: false, hue: 0, saturation: 100, contrast: 100, brightness: 100, tint: "#ff4fa3", tintEnabled: false, tintOpacity: 35 },
    // color: hue -180..180; saturation 0..200; contrast/brightness 50..200; tintOpacity 0..100
    vignette:  { enabled: false, darkness: 55, radius: 52, feather: 45, shape: "ellipse" }
    // vignette: darkness/feather 0..100; radius 10..90; shape "ellipse" | "circle"
  }
}
```

The default configuration equals the `subtle` preset with `enabled: false`. Presets:

- `subtle` (Subtle): chromatic + light haze. Default values above.
- `unsettling` (Unsettling): animated warp, pulsing chromatic aberration, soft vignette.
- `glitched` (Glitched): static bursts, glitch bursts, chromatic aberration.
- `hazy` (Hazy): blur haze with violet tint, mild colour treatment.
- `disorienting` (Disorienting): animated warp, strong colour distortion, pulsing chromatic aberration, vignette.
- `extreme` (Extreme): all effects enabled at high values, higher overall intensity and speed.
- `custom` (Custom): no preset values; manual edits mark the configuration as Custom.

`applyDistortionPreset(name)` returns a full sanitised configuration with `enabled: false` and `preset: name`. Selecting a preset in the UI preserves the current `enabled` value. Manual edits change `preset` through `matchDistortionPreset(config)`.

Validation rules:

- `sanitiseDistortion(value)` is lenient for storage and incoming state: missing or invalid fields get safe defaults, numbers are clamped/rounded to the ranges above, unknown enums fall back to defaults, colours are lowercased `#rrggbb`.
- `normaliseDistortion(value)` is strict for commands: wrong types, missing required fields, non-finite values, out-of-range values, unknown enums, invalid colours and `duration` outside 100..1200 return `null`. It returns a complete sanitised object on success.
- `matchDistortionPreset(config)` returns a known preset name when intensity, speed and all effect fields equal that preset (ignoring `enabled` and `preset`), otherwise `"custom"`.
- Payloads must remain far below the 16,000-character control payload limit.

## Tunnel Vision configuration

```js
{
  enabled: false,
  viewMode: "tunnel",  // "tunnel" | "focus-blur" (Task 33; keep both appearance settings)
  mode: "fixed",       // "fixed" | "cursor" | "offset" | "dynamic"
  shape: "ellipse",    // "ellipse" | "circle"
  radius: 34,          // 5..85, percent of min(width, height); used by fixed/cursor/offset
  darkness: 88,        // 0..100
  softness: 45,        // 0..100
  offsetX: 0,          // -50..50 percent of viewport width from centre (offset mode)
  offsetY: 0,          // -50..50 percent of viewport height from centre (offset mode)
  sensitivity: 100,    // 25..200 percent cursor travel from centre (cursor mode)
  smoothing: 60,       // 0..100
  lag: 0,              // 0..300 ms added cursor delay
  minRadius: 20,       // 5..85 (dynamic mode)
  maxRadius: 48,       // 5..85, must be >= minRadius (dynamic mode)
  changeSpeed: 35,     // 5..100 (dynamic mode)
  randomness: 20,      // 0..100 (dynamic mode)
  breathing: false,    // any mode
  breathingDepth: 12,  // 0..40 percent radius pulse
  transitionMs: 220,   // 0..1000 fade on activate/deactivate
  focusBlur: {         // Task 33 independent Focus Blur appearance (0..100 unless noted)
    intensity: 72,     // 0..100 blur strength multiplier
    maxBlur: 18,       // 0..40 pixels at intensity 100
    softness: 55,      // 0..100 blur edge softness
    falloff: 50,       // 0..100 blur falloff
    clarity: 60,       // 0..100 clear focus-area size
    variation: 15      // 0..100 optional subtle blur variation
  }
}
```

Validation rules:

- `sanitiseTunnelVision(value)` is lenient; numbers clamp to the ranges above. If `minRadius > maxRadius`, the two values are ordered (`min` becomes the lower value, `max` the higher value).
- `normaliseTunnelVision(value)` is strict and returns `null` for any invalid field, including `minRadius > maxRadius`. Legacy payloads with only the original Tunnel Vision fields remain valid: missing `viewMode` becomes `"tunnel"` and missing `focusBlur` gets the safe Focus Blur defaults. A supplied `viewMode` must be `"tunnel"` or `"focus-blur"`; a supplied `focusBlur` must contain all six valid keys (partial, extra or invalid blur objects return `null`). `viewMode: "focus-blur"` without `focusBlur` fills defaults.
- All numeric values in the schemas are finite; normalised values are rounded to sensible whole numbers (no decimals are needed).

## Shared module API

File: `Features/Visual-Effects-Shared.js`. Global: `window.PuppetClientVisualEffectsShared` (frozen). It is pure JavaScript with no DOM calls and is loaded in `runtime-2` before both executors. It also works inside a Node VM with only `window`, `console`, `JSON`, `Math`, `Object`, `Array`, `String`, `Number`, `Map`, `Set` and `encodeURIComponent`.

Exports:

```js
{
  DISTORTION_EFFECT_KEYS: ["chromatic", "warp", "static", "glitch", "haze", "color", "vignette"],
  DISTORTION_PRESET_NAMES: ["subtle", "unsettling", "glitched", "hazy", "disorienting", "extreme", "custom"],
  DISTORTION_PRESETS, // all 7 names: { [name]: { label, config } }, custom.config === null
  DISTORTION_EDGE_MODES: ["full", "soft", "vignette"],
  DISTORTION_WARP_DIRECTIONS: ["horizontal", "vertical", "diagonal", "both"],
  DISTORTION_VIGNETTE_SHAPES: ["ellipse", "circle"],
  TUNNEL_VISION_MODES: ["fixed", "cursor", "offset", "dynamic"],
  TUNNEL_VISION_SHAPES: ["circle", "ellipse"],
  TUNNEL_VISION_VIEW_MODES: ["tunnel", "focus-blur"],

  distortionDefaults(),
  sanitiseDistortion(value),
  normaliseDistortion(value),
  matchDistortionPreset(config),
  applyDistortionPreset(name),

  focusBlurDefaults(),
  sanitiseFocusBlur(value, base),
  tunnelVisionDefaults(),
  sanitiseTunnelVision(value),
  normaliseTunnelVision(value),

  tunnelVisionFixedFocus(config, width, height), // -> { x, y } in pixels for fixed/offset/dynamic
  tunnelVisionCursorTarget(config, width, height, clientX, clientY), // -> { x, y } in pixels, sensitivity applied and clamped
  tunnelVisionSmoothingAlpha(smoothing, dtMs), // -> 0..1 exponential coefficient; smoothing 0 returns 1
  distortionPlan(config, width, height, timeMs, options),
  tunnelVisionPlan(config, width, height, timeMs, focus, options)
}
```

`options` is optional: `{ idPrefix: "pc-distortion", reducedMotion: false }`.

### `distortionPlan(config, width, height, timeMs, options)` return shape

```js
{
  active,            // config.enabled && hasVisibleEffect
  animated,          // enabled effect changes with time and reducedMotion is false
  hasVisibleEffect,  // at least one effect can visibly render
  canvas: {
    active,          // chromatic or warp active and overall intensity > 0
    id,              // sanitised filter id
    styleValue,      // "url(#id)" or "none"
    svg              // "" or complete <svg ...><defs><filter id="id">...</filter></defs></svg>
  },
  layers: {
    haze:      { visible, style }, // absolute inset 0 pointer-events none; backdrop blur + optional tint + edge mask
    color:     { visible, style }, // absolute inset 0 pointer-events none; backdrop hue/saturation/contrast/brightness
    colorTint: { visible, style }, // absolute inset 0 pointer-events none; colour tint overlay
    noise:     { visible, style }, // absolute inset 0 pointer-events none; cached SVG noise data URL background
    vignette:  { visible, style }  // absolute inset 0 pointer-events none; radial-gradient darkness
  },
  glitch: {
    visible, active,
    bands: [ { style } ], // 0..5 band style objects with absolute positioning, top/left/width/height/transform/backgroundColor/opacity/display
    flash: { visible, style } // absolute inset 0 pointer-events none; brief RGB flash
  }
}
```

Every `style` object is complete for `Object.assign(node.style, style)` and always includes `display` (`"none"` when invisible), positioning and `pointerEvents: "none"`. Haze/colour layers include `"backdropFilter"` and `"-webkit-backdrop-filter"`; mask layers include `"maskImage"` and `"-webkit-mask-image"`. Noise background is cached by configuration signature (bounded cache, no unbounded growth). `glitch.bands` is empty when no glitch burst is active.

`reducedMotion: true` freezes pulsing, warp animation, static flicker/bursts, glitch bursts and noise movement; visible static effects still render once. Warp and chromatic aberration use one reusable SVG filter with `feColorMatrix`/`feOffset`/`feBlend` for RGB separation and `feTurbulence`/`feDisplacementMap` for warping. Chromatic separation and warp amplitude scale with overall intensity and viewport size so the preview stays proportional. `animated` is true when any enabled effect uses time; the executors/controls use it to decide whether a throttled animation loop is needed.

### `tunnelVisionPlan(config, width, height, timeMs, focus, options)` return shape

```js
{
  active,        // config.enabled === true
  animated,      // dynamic or breathing motion and reducedMotion is false
  style: {
    position: "absolute", inset: "0", width: "100%", height: "100%",
    display, // "block" or "none"
    pointerEvents: "none",
    backgroundImage, // full-viewport radial-gradient mask, or "none"
    backgroundColor: "transparent"
  },
  focus: { x, y }, // pixels; cursor mode uses the supplied focus, otherwise computed from mode/offsets
  radiusPx,      // effective base radius in pixels for min(width, height)
  innerStop,     // inner transparent stop (percent of gradient ending shape)
  outerStop,     // outer full-dark stop (100)
  shape
}
```

The mask uses a radial gradient that fills the whole layer, with no gaps at the edges. Circle uses the base radius; ellipse uses horizontal radius `1.35 * base`. Softness moves the transparent-to-dark stops apart; `darkness` controls the alpha of the dark outer stop. Fixed mode centres the mask; offset mode moves the focus by `offsetX`/`offsetY` percent from centre; cursor mode uses the supplied `focus` (pixels, clamped); dynamic mode fluctuates smoothly between `minRadius` and `maxRadius` using `changeSpeed`, `randomness` and deterministic smooth functions. `breathing` adds a smooth pulse of `breathingDepth` percent around the current radius. `reducedMotion: true` freezes dynamic/breathing movement at a stable mid value while keeping the selected radius/shape/darkness visible.

## Puppet execution

Files: `Features/Executors/Distortion.js` and `Features/Executors/Tunnel-Vision.js`. Both register through `window.PuppetClientPuppetFeatures.registerModule` with ids `distortion` and `tunnel-vision` and fail soft when the composer or shared module is missing. Each owns one root layer, reuses its DOM nodes, has `pointer-events: none`, and implements `set` / `clear` / `get` commands with `controlId`/`action` metadata and `defaultPayload` equal to its defaults. `set` validates through the strict normaliser and throws on invalid input. `clear` restores defaults, removes layers, timers/listeners and rAF work immediately. Disabling via `set` removes the effect (Tunnel Vision may fade out for `transitionMs`, with the timer cleaned up). Cleanup restores any game canvas inline filter it changed, only when its own value is still present. All timers, rAF loops, `resize`/visibility/matchMedia listeners, pointer listeners and exit timers are removed on disable, unmount, composer stop and reconnect re-install. Repeated compose must not duplicate layers, listeners or commands.

Distortion applies its SVG filter to the main game canvas (`#MainCanvas`, falling back to the first `canvas`) when Chromatic Aberration or Screen Warping is active; it saves and restores the canvas's previous inline filter and reacquires the canvas on render/resize if the game replaces it. It never touches game state or sends game commands. The canvas SVG filter affects only the game canvas, while the overlay layers (noise, glitch, haze, colour distortion, vignette) cover the full viewport including game DOM. The preview matches this split: the SVG filter is applied to the mock game world (`.ve-preview-world`) and not the mock chat, while the overlay layers cover the whole preview stage.

Tunnel Vision listens for pointer movement only while enabled in cursor mode, uses passive listeners, clamps and smooths focus with the shared helpers, honours optional lag, and never calls `preventDefault` or captures clicks. Re-enabling during the exit fade keeps the mounted root and reattaches the listeners that `beginExit` detached; the stale exit callback cannot remove the re-enabled root.

The Task 33 executor reuses the same root, focus state and pointer tracking for both vision styles. It owns a reusable `#pc-ve-tunnel-mask` dark-mask node and a reusable `#pc-ve-focus-blur` backdrop-blur node; each render applies the shared plan's `style` and `blurStyle` so only the active style is visible. Focus Blur uses `backdrop-filter: blur(...)` masked by a radial-gradient from transparent (clear focus area) to opaque (blurred surround), with `-webkit-backdrop-filter` and `-webkit-mask-image` prefixes. Reduced motion freezes blur variation, dynamic radius and breathing at stable values; disable/clear/unmount removes both nodes, listeners, timers, rAF work and commands.

## Control UI

Files: `Features/Controls/Distortion.js` and `Features/Controls/Tunnel-Vision.js`. `Features/Visual-Effects-UI.js` is loaded once in `runtime-2` (before both executors and before any control workspace), so each lazy control bundle contains only its workspace. Controls are lazy loaded through the existing control panel and catalogue. Each control:

- registers its exact catalogue metadata;
- keeps one state object, saves it with `context.setSetting("state", clone, p.id)`, and restores from `context.getControlState(id, p.id)` when available, then the saved setting, then defaults;
- sends `distortion.set` / `tunnel-vision.set` to the selected bonded Puppet; offline changes save locally and show a clear status;
- handles `ok`, queued/pending and error responses, ignores stale responses from another Puppet or superseded request, disables inputs without a bonded Puppet, and cleans up rAF/timers/listeners on unmount;
- shows a live preview using the shared plan functions (no separate visual model), animates only when needed, and respects `prefers-reduced-motion`;
- never calls `preventDefault` on game input and does not create game commands.

Distortion UI: activation toggle; preset buttons/select (all seven, including Custom); overall intensity and speed sliders; live preview showing the mock scene with the configured effects even while Distortion is disabled (the caption says `Preview — not active`); seven effect cards, each with an enable toggle and only its relevant controls, using progressive disclosure. Manual edits mark Custom. It sends on toggles/selects/presets immediately, updates preview on every slider input, and sends on slider `change`.

Tunnel Vision UI: activation toggle; a prominent Vision style quick switch (Tunnel Vision / Focus Blur) with a live preview and direct pointer movement in cursor mode; mode buttons (Fixed centre, Cursor following, Offset vision, Dynamic vision); contextual settings for shared shape/radius and shared mode fields (offset X/Y; sensitivity/smoothing/lag; min/max radius/change speed/smoothing/random variation). Tunnel Vision appearance shows outer darkness and edge softness; Focus Blur appearance shows blur intensity, maximum blur, edge softness, blur falloff, focus clarity and subtle blur variation, and hides the dark-mask controls. Switching styles keeps shared focus position, mode, shape and radius and preserves each style's appearance settings. The movement-smoothing and Dynamic smoothing sliders both edit `state.smoothing` and stay in sync. Collapsible Advanced settings cover breathing, breathing depth and transition speed. The preview has both mask and blur nodes and switches instantly. Custom selects send immediately; sliders update preview live and send on `change`. Unsolicited or stale `ok`/error responses with no pending request are ignored.

### Shared UI helper API

File: `Features/Visual-Effects-UI.js`. Global: `window.PuppetClientVisualEffectsUI` (frozen; idempotent if loaded twice). It provides shared `.ve-*` styling using the existing dark aubergine/pink/raspberry CSS variables and reusable DOM builders so both workspaces look native to Puppet Client.

```js
{
  createStyleNode(), // -> <style> with all .ve-* rules; caller appends it to its root/workspace
  make(tag, className, text),
  card({ title, description, className }), // -> { section, body }
  toggle({ label, description, checked, onChange, ariaLabel }), // -> { row, input, setDisabled(disabled) }
  slider({ label, value, min, max, step, decimals, unit, onInput, onChange, ariaLabel }),
  // -> { wrap, range, number, set(value), setDisabled(disabled) }; callbacks receive a number
  segmented({ label, options, value, onChange, ariaLabel }),
  // options: [{ value, label, title? }]; -> { wrap, group, buttons, set(value), setDisabled(disabled) }
  // buttons: [{ button, value }]
  select({ label, options, value, onChange, ariaLabel }),
  // options: [{ value, label }]; -> { wrap, select, set(value), setDisabled(disabled) }
  details({ summary, children, open }), // -> { details, body }
  button({ label, onClick, variant, title, type }), // -> button; variant "primary" | "secondary"
  previewStage({ label, caption }), // -> { section, stage, scene, world, focus, captionEl }
  // stage: relative 16:9 clipped `.ve-preview-stage`; scene: mock room `.ve-preview-scene`;
  // world: `.ve-preview-world` mock game world that receives the canvas SVG filter (chat stays outside it);
  // focus: `.ve-preview-focus` hidden by default; stage children are pointer-events:none so pointer events land on stage
  status(), // -> { node, set(text, tone) }; tone "neutral" | "pending" | "error"
  info(text) // -> paragraph `.ve-info`
}
```

Stage previews must contain the same effect layers in the same order as the executor so the visual model matches. Preview layers must never affect the real game page.

Performance boundaries: no automatic hardware-tier detection or frame-time downgrade is implemented. The heaviest presets (notably Extreme, with warping, static, glitch, haze and colour together) rely on browser-composited SVG/backdrop filters; reduced motion freezes animated effects, hidden tabs pause frames, and each effect can be disabled independently. Real-browser GPU/paint profiling and long-session measurement are **NOT TESTED**.

## Compatibility rules

- No new dependencies.
- Do not edit Stable or `Puppet-Client.user.js`. Build output (`dist/`) is generated only through `npm run build:bundles` after source edits; version, loader and docs changes are coordinated by the lead integrator.
- Keep existing Blindness behavior, layers, timers and saved state unchanged.
- Respect `prefers-reduced-motion` and `prefers` in CSS/JS where applicable; pause animations when hidden; no unbounded animation loops.
- Keep styles scoped to `.ve-*`/the new root ids and preserve the existing design system (dark aubergine, pink/raspberry accents, sheen, radii, shadows, focus rings). Do not add semantic green/orange/red status systems.

## Task 32 integration and verification

- App version `0.24.0`, DEV loader `0.20.0`, manifest format 2, minimum loader `0.20.0`, 15 bundles (3 required startup, branding, 11 lazy control bundles). `runtime-2` contains `Features/Visual-Effects-Shared.js`, `Features/Visual-Effects-UI.js`, `Features/Executors/Distortion.js` and `Features/Executors/Tunnel-Vision.js`; the lazy bundles `control-distortion` and `control-tunnel-vision` contain only their workspace.
- Final build: `0.24.0` build `2ec07f7f778db96a`; runtime-2 396,010 bytes, control-distortion 17,879, control-tunnel-vision 18,649; required startup JS 640,544 bytes (+64,426 / +11.2% vs 0.23.1), optional JS 314,591 bytes (+36,528 / +13.1%), total JS 955,135 bytes (+100,954 / +11.8% vs 854,181). No new dependencies.
- Automated tests: `npm test` = 505 pass, 0 fail (49 files), including `Tests/VisualEffects.test.js` (11 tests): schema/presets/strict validation, all seven Distortion effects and combinations, all four Tunnel Vision modes/shapes, Distortion/Tunnel executors, serialized canvas-filter restoration, Tunnel Vision fade re-entry listener restoration, combined Blindness + Distortion + Tunnel Vision isolation/cleanup, real Puppet-Core persistence/restore/stale rejection, shared UI helper, Dynamic Smoothing control presence and mounted control commands including unsolicited Tunnel Vision response rejection.
- Headless Edge harness (temporary, outside the repo) loaded the actual shared/UI/control/executor modules with a synthetic game canvas and mock room. It checked control workspace rendering at desktop width, live Distortion previews for Subtle/Hazy/Disoriented/Extreme and preset selection, Tunnel Vision fixed/cursor/offset/dynamic/circular previews with pointer following, all executor overlay/filter/mask output, simultaneous Blindness + Distortion + Tunnel Vision, canvas filter restoration on disable/clear, and pointer click-through and z-index. After the audit fixes it was re-run for Tunnel Vision Dynamic vision (Smoothing slider visible in the tall capture, mask gradient/focal marker computed) and Distortion Extreme (computed SVG filter on `.ve-preview-world`, overlays active). Earlier coverage fixed the Distortion preview so configured effects remain visible while inactive, and canvas filter restoration when browsers serialize `url(#id)` as `url("#id")`.
- Independent audit: one read-only `freebuff-auditor` pass (SPEC 7/10, DESIGN 6/10, CORRECTNESS 6/10, QUALITY 6/10) found no blockers and confirmed the 505-test suite, manifest and Stable isolation. Lead fixed the actionable findings: (1) re-enabling Tunnel Vision during its exit fade now reattaches detached resize/visibility/matchMedia listeners and the stale exit timer cannot remove the re-enabled root (regression assertion); (2) Dynamic Vision now has its own Smoothing slider bound to `state.smoothing` and synced with cursor smoothing (mount assertion); (3) Tunnel Vision ignores unsolicited/stale responses when no request is pending (mount assertion); (4) Distortion glitch duration slider step is 10 ms so the Extreme preset value 450 ms is representable without snapping to 460; (5) the preview SVG filter now targets `.ve-preview-world` so the mock chat stays outside the canvas-only filter, matching the executor; (6) the absence of automatic hardware/frame-time degradation and of real-browser profiling is now documented above. Lower-priority structural observations (duplicated executor/control plumbing, large shared model, duplicated schema validation) were not actioned to keep the delivered change focused; this was the single audit pass, not re-audited.
- **NOT TESTED** live in Bondage Club: real in-game layout/CSP, two-account synchronisation, BCX/BC+ coexistence, real pointer hardware, CacheStorage, long-session performance and automatic weak-hardware degradation. Headless Edge verification is synthetic and not a live game session.

## Task 33 — Focus Blur inside Tunnel Vision (0.25.0)

> Task 34 removed Text Pulses; Chat Scrambler and Text Pulses were replaced by Input Scrambler, Chat Scrambler and Text Pulses (see `INTERACTION-CONTROLS.md`). The Task 33 notes below are historical; Focus Blur remains inside Tunnel Vision.

- Tunnel Vision now has `viewMode: "tunnel" | "focus-blur"` and an independent `focusBlur` appearance object (`intensity` 0..100, `maxBlur` 0..40 px, `softness` 0..100, `falloff` 0..100, `clarity` 0..100, `variation` 0..100; defaults 72/18/55/50/60/15). Shared focus settings (mode, shape, radius, offsets, sensitivity, smoothing, lag, dynamic radius, breathing, transition) remain single fields used by both styles. Tunnel Vision's existing `darkness` and `softness` remain untouched when Focus Blur is selected, and Focus Blur settings remain stored while Tunnel Vision is selected.
- Legacy saved configurations and payloads without `viewMode` or `focusBlur` stay valid and normalise to `viewMode: "tunnel"` plus the default `focusBlur` object, so existing users keep their current dark-mask behaviour. Invalid `viewMode`/`focusBlur` values are rejected by the strict normaliser; the lenient sanitiser repairs them with defaults.
- `tunnelVisionPlan(...)` now returns `viewMode` plus, in Focus Blur mode, `blurStyle` (complete full-viewport masked backdrop-blur style with `display: "none"` when inactive/zero blur) and `style` hidden, while dark-mask mode keeps the existing `style` and hides `blurStyle`. The effective blur is `maxBlur * intensity/100 * variationScale` (clamped 0..40 px); focus clarity controls the clear inner stop, softness and falloff widen the transition, and subtle variation animates only when not reduced-motion. `clearStop`, `blurPx`, `blurOuterStop`, `blurFalloff` and `animated` are included in the plan.
- The control adds a prominent `.ve-vision-mode-switch` quick selector at the top with explanatory copy. Switching style is immediate, preserves the focus position, movement mode, shape and radius, keeps both appearance configurations, shows only the relevant appearance controls (Tunnel Vision darkness/edge or Focus Blur intensity/max blur/edge/falloff/clarity/variation) and updates both mask and blur preview nodes. The preview shares the executor plan and supports direct pointer movement in cursor mode. The lazy control bundle grew from 18,649 to 22,670 bytes.
- The executor reuses the existing Tunnel Vision root and pointer/resize/visibility/matchMedia/rAF lifecycle and adds a reusable Focus Blur layer (`#pc-ve-focus-blur`) beside the dark mask inside the same root. Only one style is visible at a time; both are click-through. Cleanup removes the whole root, both layers, listeners, timers and rAF work. Focus Blur is not a separate control, catalogue entry, feature card or bundle.
- Automated coverage: `Tests/VisualEffects.test.js` adds Focus Blur schema, legacy migration, plan/blur rendering, executor switching and control quick-switch/contextual-control checks. The full Task 33 suite is 564 pass / 0 fail across 54 files. A temporary headless-Edge harness with real shared/UI/control code verified quick switching, contextual controls, shared appearance preservation, live preview blur display and send payload at 760 px and 496 px content width with no horizontal overflow or console errors. **NOT TESTED** live in Bondage Club: real backdrop-filter/mask rendering and frame cost in the live game, two-account sync, BCX/BC+ coexistence, CacheStorage and long-session performance.

## Task 38 — cursor tracking smoothness and shared visual UI performance (0.30.0)

- **Tunnel Vision / Focus Blur executor (`Features/Executors/Tunnel-Vision.js`):** passive `pointermove` now records only the latest client coordinates and requests at most one `requestAnimationFrame`; `applyPointerTarget`/`tunnelVisionPlan` run once per frame instead of per pointer event. CSS is applied through `applyStyleValues` diffing so unchanged properties are not rewritten, the lag delay uses one throttled timer, hidden documents record pointer position without running frames, reduced motion does not spin a loop, and frames stop once the focus has settled. Listeners, rAF handles and timers are removed on disable/clear/reconnect/unmount. `lockPointerEvents` is applied once when the root is created; plan styles keep explicit `display` values so cached style restoration remains correct.
- **Tunnel Vision / Focus Blur workspace (`Features/Controls/Tunnel-Vision.js`):** direct preview pointer movement is coalesced through one rAF, cursor listeners attach only in cursor mode, and preview/caption/style writes skip unchanged values.
- **Schema, styles, layers and rendering rules are unchanged.** No new timers, observers, polling or network traffic were added; the cursor path remains event-driven, with animation frames only while focus is moving.
- **Automated coverage:** `Tests/CursorTrackingPerformance.test.js`, the updated `Tests/VisualEffects.test.js` preview/cursor test and `Tests/PerformanceQA.test.js` cover coalescing, one plan/frame, unchanged-style skipping, hidden pause, reduced motion and cleanup. Live browser frame time and real pointer smoothness remain **NOT TESTED**.
