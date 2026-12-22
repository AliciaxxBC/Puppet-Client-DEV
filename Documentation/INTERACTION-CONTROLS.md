# Interaction controls: Attention Spotlight, Key Confusion and Input Delay

Task 33 adds three independent controls to Puppet Client DEV:

- **Attention Spotlight** (`attention-spotlight`) illuminates a focused region while the surrounding screen darkens.
- **Key Confusion** (`key-confusion`) redirects supported movement keys on the Puppet's side.
- **Input Delay** (`input-delay`) delays supported movement keys and primary game-area clicks on the Puppet's side.

Focus Blur is not a separate control. It is the second vision style inside the existing **Tunnel Vision** workspace; see `Documentation/VISUAL-EFFECTS.md`.

All three controls use the generic control-state, revision, persistence, offline-save, role-swap and restore path. Each control is an independent lazy bundle, each executor is registered in `runtime-2`, and each owns its DOM, listeners, timers and cleanup. Disabling one feature never disables another.

## Layers and ordering

`Core/Layers.js` is the single source for stacking values:

| Layer | Value | Purpose |
| --- | --- | --- |
| `GAME` | 0 | Game canvas and native UI |
| `DISTORTION` | 2147482800 | Distortion layers and canvas filter |
| `SPOTLIGHT` | 2147482900 | Attention Spotlight light and shadow layers |
| `TUNNEL_VISION` | 2147482950 | Tunnel Vision dark mask and Focus Blur layer |
| `BLINDNESS` | 2147483000 | Existing Blur and Blackout |
| `WORDS` | 2147483100 | Existing Words presentation |
| `WATERMARK` | 2147483200 | Existing watermark |
| `PANEL` | 2147483300 | Puppet Client panel |
| `TEXT_OVERLAY` | 2147483360 | Text Overlay |
| `POPUP` | 2147483400 | Request popups |
| `TYPE_OVERLAY` | 2147483600 | Full-screen Type task |
| `ERROR_BADGE` | 2147483647 | Startup error badge |

Attention Spotlight sits above Distortion and below Tunnel Vision and Blindness. Its root and both child layers use `pointer-events: none !important`; disabling it removes only its own root. Key Confusion and Input Delay create no visual layer.

## Controls, commands and catalogue entries

| Control ID | Title | Commands | Executor |
| --- | --- | --- | --- |
| `attention-spotlight` | `Attention Spotlight` | `attention-spotlight.set`, `.clear`, `.get` | `Features/Executors/Attention-Spotlight.js` |
| `key-confusion` | `Key Confusion` | `key-confusion.set`, `.clear`, `.get` | `Features/Executors/Key-Confusion.js` |
| `input-delay` | `Input Delay` | `input-delay.set`, `.clear`, `.get` | `Features/Executors/Input-Delay.js` |

Catalogue metadata (must match `Core/Control-Catalogue.js`, `Tests/Build.test.js`, `Tests/InteractionUI.test.js` and control sources):

```js
{
  id: "attention-spotlight",
  title: "Attention Spotlight",
  description: "Illuminate a focused region while the surrounding screen darkens.",
  keywords: ["attention", "spotlight", "light", "illuminate", "focus", "cursor", "follow", "dark", "screen", "visual", "effect"]
}
```

```js
{
  id: "key-confusion",
  title: "Key Confusion",
  description: "Redirect supported movement keys to different actions.",
  keywords: ["key", "keys", "keyboard", "confusion", "remap", "mapping", "swap", "movement", "arrows", "input", "controls"]
}
```

```js
{
  id: "input-delay",
  title: "Input Delay",
  description: "Delay supported keyboard and mouse input on the Puppet.",
  keywords: ["input", "delay", "lag", "latency", "keyboard", "mouse", "timing", "response", "slow", "controls"]
}
```

Catalogue and lazy bundle order place `attention-spotlight`, `key-confusion` and `input-delay` after `tunnel-vision` and before `type`. There is no `focus-blur` catalogue entry.

## Shared input-hook helpers

`Features/Input-Hook-Shared.js` loads in `runtime-2` before the two input-control shared models and before their executors. Global: `window.PuppetClientInputShared` (frozen). It is pure, has no game state, storage or network access, and exports:

```js
{
  SUPPORTED_KEYS,        // frozen [{ code, key, keyCode, label, action }]
  SUPPORTED_KEY_CODES,
  normalizeCode(value),  // accepts code strings and key descriptor objects
  keyDescriptor(value),
  isSupportedKey(value),
  codeForEvent(event),
  isEditableTarget(target),
  isInteractiveTarget(target),
  isPcUiTarget(target),
  isGameAreaTarget(target),
  isSafetyKeyEvent(event),
  isSyntheticEvent(event),
  markSynthetic(event),
  shouldPassThrough(event, options),
  createKeyboardEvent(type, descriptorOrCode, source),
  createClickEvent(source),
  dispatchEventTo(target, event),
  formatDelay(ms)
}
```

Supported keys are the eight movement keys only: `ArrowUp`, `ArrowDown`, `ArrowLeft`, `ArrowRight`, `KeyW`, `KeyA`, `KeyS` and `KeyD`. Input handling always passes through when:

- the event is already marked synthetic (`__pcInputSynthetic` plus a `WeakSet` marker);
- the event is already `defaultPrevented`;
- a keyboard event's target is inside an editable element (`INPUT`, `TEXTAREA`, `SELECT`, `OPTION`, `#InputChat`, `contenteditable`, or a `textbox`/`searchbox`/`combobox` role);
- a keyboard event's target is inside an interactive or ARIA widget (`BUTTON`, `A`, `SUMMARY`, `LABEL`, or `button`/`link`/`checkbox`/`menuitem`/`menuitemcheckbox`/`menuitemradio`/`option`/`tab`/`slider`/`radio`/`switch`/`treeitem` roles), so arrow-key navigation and other widget keyboard behaviour stay intact;
- the target is inside Puppet Client UI (`id` starting with `pc-`, known popup/feature classes or `data-pc-safety` / `data-pc-no-input-effect` / `data-pc-no-key-confusion` / `data-pc-no-input-delay` attributes);
- a keyboard event uses `Escape`, `Tab`, `Enter`, `NumpadEnter`, `F5`, `F12`, `ContextMenu`, `Control`, `Alt`, `Meta`, `Shift`, `CapsLock`, `Dead` or `Process`, has Ctrl/Meta/Alt modifiers, or is composing/IME (`isComposing` or `keyCode 229`);
- a mouse event is not a primary click (`button !== 0`), has a modifier, or is not in the game area (`CANVAS`, `#MainCanvas` or `#room`, excluding interactive, editable and Puppet Client UI targets).

Synthetic keyboard and click events are marked as synthetic before dispatch so the executors ignore their own replacements; a mapping can never trigger another mapping repeatedly. `createKeyboardEvent` sets `key`, `code`, `keyCode`, `which`, repeat and modifier flags; `createClickEvent` copies button-0 click coordinates, detail and modifiers.

## Attention Spotlight

### Configuration

```js
{
  enabled: false,
  mode: "center",       // "center" | "fixed" | "cursor"
  shape: "circle",      // "circle" | "ellipse"
  x: 50,                // 0..100 fixed-position percent (fixed mode)
  y: 50,                // 0..100 fixed-position percent (fixed mode)
  offsetX: 0,           // -50..50 percent of viewport from base focus (center/fixed)
  offsetY: 0,           // -50..50 percent of viewport from base focus (center/fixed)
  radius: 30,           // 5..85 percent of shorter screen edge (circle)
  width: 56,            // 10..100 percent of viewport width (ellipse only)
  height: 44,           // 10..100 percent of viewport height (ellipse only)
  brightness: 35,       // 0..100 lit-area brightness boost
  darkness: 82,         // 0..100 surrounding darkness
  softness: 45,         // 0..100 edge softness
  falloff: 55,          // 0..100 light falloff
  tint: "#ffb3d5",      // "#rrggbb"
  tintEnabled: false,
  tintOpacity: 18,      // 0..100
  sensitivity: 100,     // 25..200 cursor travel from centre percent
  smoothing: 55,        // 0..100 cursor-following smoothing
  lag: 0,               // 0..300 ms cursor lag
  breathing: false,
  breathingDepth: 12,   // 0..40 percent radius pulse
  drift: false,
  driftAmount: 4,       // 0..20 percent of shorter screen edge
  driftSpeed: 30,       // 5..100
  brightnessVariation: 0, // 0..100
  variationSpeed: 30,   // 5..100
  transitionMs: 220     // 0..1000 fade on activate/deactivate
}
```

- `sanitiseAttentionSpotlight(value)` is lenient for stored state and UI drafts; missing or invalid fields get defaults, numbers clamp/round.
- `normaliseAttentionSpotlight(value)` is strict for commands: every field is required, unknown keys and invalid values return `null`; payload size is capped at 16,000 characters.
- Fixed centre uses the viewport centre; Fixed position uses `x`/`y`; Cursor following uses the Puppet's own local pointer, sensitivity from centre and clamps to the viewport. Offset is applied in centre and fixed modes.

### Shared plan and API

`Features/Attention-Spotlight-Shared.js` (global `window.PuppetClientAttentionSpotlightShared`, frozen, pure) exports `SPOTLIGHT_MODES`, `SPOTLIGHT_SHAPES`, `MAX_CONFIG_CHARS`, `spotlightDefaults`, `sanitiseAttentionSpotlight`, `normaliseAttentionSpotlight`, `spotlightFixedFocus(config, width, height)`, `spotlightCursorTarget(config, width, height, clientX, clientY)`, `spotlightSmoothingAlpha(smoothing, dtMs)` and `spotlightPlan(config, width, height, timeMs, focus, options)`.

`spotlightPlan` returns `{ active, animated, hasVisibleEffect, mode, shape, focus: { x, y }, radiusPx, radiusX, radiusY, outerRadiusX, outerRadiusY, innerStop, midStop, outerStop: 100, light: { visible, style }, shadow: { visible, style } }`.

- `light.style` is a full-viewport masked layer using `backdropFilter: brightness(...)` (and optional colour tint) with a radial-gradient `maskImage` / `-webkit-mask-image`.
- `shadow.style` is a full-viewport radial-gradient darkness layer.
- Both styles include complete positioning and `pointerEvents: "none"`.
- Breathing, slow drift and brightness variation animate only when enabled, active and not reduced-motion. `reducedMotion: true` freezes them; visible brightness/darkness still render once.
- Cursor mode receives the locally computed focus; no cursor coordinates are part of the configuration or transport payload.

### Puppet execution

`Features/Executors/Attention-Spotlight.js` registers module `attention-spotlight` with a single root (`#pc-attention-spotlight-root`, z-index `LAYERS.SPOTLIGHT || 2147482900`) containing reusable light and shadow nodes. It validates `set` with the strict normaliser, supports `get` and `clear`, and fails soft when shared helpers are missing. Cursor mode attaches one passive window `pointermove` listener and tracks the SUB's local pointer; it removes the listener when leaving cursor mode, disabling, clearing or unmounting. Smoothing uses a rAF loop only while moving or while an animated effect is active; non-cursor animations are throttled, hidden tabs stop frames, resize is debounced 120 ms, and `prefers-reduced-motion` changes are observed live. Disable fades for `transitionMs`, clears timers and removes the root; re-enable during the fade keeps the root and restores listeners. All listeners, timers, rAF work and owned DOM are removed on cleanup.

### Control UI

`Features/Controls/Attention-Spotlight.js` is a lazy bundle using the shared `.ve-*` builders and styles. Cards are ordered as: activation and target status; live preview; Position and movement (Fixed centre, Fixed position, Cursor following with contextual position/offset/sensitivity/smoothing/lag controls); Spotlight appearance (Circular/Elliptical with contextual radius or width/height, brightness, surrounding darkness, edge softness, falloff and colour tint with a compact swatch and strength); collapsed Advanced settings (breathing/depth, slow drift/distance/speed, brightness variation/speed, transition speed); status and Reset to defaults.

The preview uses the executor's shared plan, shows the configured appearance even while disabled (`Preview — not active`), accepts direct pointer movement locally in cursor mode, updates immediately on slider input, sends on slider change/toggles, and displays a live caption with mode, shape and radius. The tint swatch uses a stronger scoped selector so the core input style cannot stretch it. No pointer positions are sent through Puppet Client messages.

## Key Confusion

### Configuration and presets

```js
{
  enabled: false,
  preset: "light", // "light" | "reversed" | "custom"
  mappings: [
    { id: "light-1", from: "ArrowLeft", to: "ArrowRight", enabled: true },
    { id: "light-2", from: "ArrowRight", to: "ArrowLeft", enabled: true }
  ]
}
```

- `light` (Light Confusion) swaps Left and Right arrows.
- `reversed` (Reversed) swaps all four arrow keys.
- `custom` starts with an empty mapping list and is used for manual edits.
- Presets fill real mappings; the Puppeteer can edit, disable, remove or add mappings afterwards. Manual edits update the selected preset label to Custom when the mappings no longer match a built-in preset.
- Each mapping has a unique id (`[a-z0-9][a-z0-9-]{0,31}`), a supported `from` code, a supported `to` code and an `enabled` flag. Maximum 8 mappings. `from` must be unique; `from === to` is rejected. `to` may be reused so two physical keys can map to the same action.
- `sanitiseKeyConfusion` is lenient; `normaliseKeyConfusion` is strict (unknown keys, duplicate ids/from keys, invalid codes, self-mappings, more than 8 mappings and payloads over 16,000 characters return `null`).

### Shared API

`Features/Key-Confusion-Shared.js` (global `window.PuppetClientKeyConfusionShared`, frozen) exports `PRESET_NAMES`, `PRESETS` (`label`, `description`), `MAX_MAPPINGS`, `keyConfusionDefaults`, `sanitiseKeyConfusion`, `normaliseKeyConfusion`, `matchKeyConfusionPreset`, `applyKeyConfusionPreset`, `resolveCode(config, physicalCode)`, `mappingDescription(from, to)` and `buildPresetMappings`. It requires the shared input helpers for the supported-key list.

### Puppet execution and safety

`Features/Executors/Key-Confusion.js` registers module `key-confusion` and commands `key-confusion.set`, `.clear`, `.get`. Capture-phase window `keydown` and `keyup` listeners exist only while the feature is enabled with at least one active mapping. Chat typing, text fields, popups, interactive elements, Escape/Enter/Tab/function keys, modifiers, browser shortcuts and IME composition pass through unchanged because they are rejected by the shared safety filters before mapping.

When a supported physical key matches an active mapping:

- the original event is prevented and stopped from reaching the game;
- a marked synthetic `keydown` with the replacement key's `code`, `key`, `keyCode`, repeat and modifier flags is dispatched to the original target;
- auto-repeat repeats the synthetic keydown only while the physical key is still held;
- key-up is checked against held replacements before target safety filters, so it always releases the matching synthetic `keyup` even if focus moved to chat or another form control; the synthetic keyup is dispatched to the original keydown target (`entry.target || event.target`) so scoped game listeners see the matching release;
- duplicate physical keydowns release the old replacement first; emitted counts prevent one replacement release from cancelling another physical key that holds the same action.

Applying a new configuration releases held replacements whose mapping no longer applies. Blur, hidden tab, pagehide, browser `offline`/disconnect, clear, disable and unmount release all held keys and remove listeners and commands, so no key stays stuck and old handlers cannot duplicate after reconnect or re-composition. While `navigator.onLine === false`, new physical keys pass through unmodified.

**Combined precedence with Input Delay:** the Key Confusion executor registers before the Input Delay executor (`scripts/build-config.js`), and Key Confusion stops the original physical event before dispatching a marked synthetic replacement. Input Delay deliberately ignores marked synthetic events (`shouldPassThrough` returns true), so a mapped key is remapped immediately and is not delayed or remapped a second time; unmapped supported keys remain delayed by Input Delay. This fixed precedence prevents double transformation and remap/delay loops and is covered by `Tests/InteractionCore.test.js`.

### Control UI

`Features/Controls/Key-Confusion.js` provides: activation; Preset (Light Confusion, Reversed, Custom) with plain-language description; Mappings list with original → replacement chips, per-row Active toggle, Edit and Remove actions; an Add/Edit mapping form with plain-language Original key and Replacement key selects and clear duplicate/conflict feedback (`role="alert"`); an interactive preview with eight key buttons (and keyboard input while the preview is focused) that shows the resolved mapping and states that preview only and does not execute game actions; a collapsed Safety and supported keys section; status and Reset to defaults. Unsupported or self mappings and duplicate original keys are rejected inline before saving. The control sends validated settings through the selected bonded Puppet; offline changes save locally with a clear status.

## Input Delay

### Configuration

```js
{
  enabled: false,
  mode: "fixed",       // "fixed" | "variable" | "progressive"
  delayMs: 200,        // 0..2000 fixed base delay
  variationMs: 0,      // 0..1000 random +/- variation for fixed/progressive
  minDelayMs: 80,      // 0..2000 variable minimum
  maxDelayMs: 320,     // 0..2000 variable maximum, must be >= minDelayMs
  startDelayMs: 60,    // 0..2000 progressive start
  endDelayMs: 600,     // 0..2000 progressive end
  rampSeconds: 20,     // 1..300 seconds
  categories: {
    keyboard: true,
    mouse: false
  }
}
```

- **Fixed delay** waits `delayMs`, optionally plus or minus `variationMs` random variation.
- **Variable delay** picks a random value between `minDelayMs` and `maxDelayMs` for each input.
- **Progressive delay** moves linearly from `startDelayMs` to `endDelayMs` over `rampSeconds` from activation, with optional `variationMs` jitter.
- All delays are clamped to 0..3000 ms. `formatDelay` shows milliseconds and a seconds equivalent (`200 ms (0.20 s)`, `2 s` style for whole seconds).
- `sanitiseInputDelay` is lenient (orders reversed min/max, fills defaults); `normaliseInputDelay` is strict (every field required, integers in range, `minDelayMs <= maxDelayMs`, exact category keys, payload capped at 8,000 characters).

### Shared API

`Features/Input-Delay-Shared.js` (global `window.PuppetClientInputDelayShared`, frozen) exports `MODES`, `RANGES`, `MAX_CONFIG_CHARS`, `MAX_RESULT_MS`, `inputDelayDefaults`, `sanitiseInputDelay`, `normaliseInputDelay`, `delayForInput(config, elapsedMs, randomValue)` and `formatDelay`. It requires the shared input-hook helpers for key metadata; the shared model itself has no DOM, timers or network.

### Puppet execution and safety

`Features/Executors/Input-Delay.js` registers module `input-delay` and commands `input-delay.set`, `.clear`, `.get`. It adds capture-phase `keydown`/`keyup` window listeners only when keyboard targeting is enabled, a capture-phase `click` listener only when mouse targeting is enabled, and blur/visibilitychange/pagehide safety flushers only while enabled.

Keyboard handling:

- supported unmodified movement keys outside editable/PC UI targets are intercepted and scheduled;
- auto-repeat never queues extra keydowns: repeats are swallowed while the physical key owns a pending or held entry;
- a key released before its delayed keydown fires is cancelled and its keyup swallowed, so it never executes later;
- a key still held when its keydown fires gets a delayed keyup; the pending map keeps one entry per physical key until release;
- key-up ownership is checked before the pass-through filters: if focus moved to chat or a panel while a key was pending or held, the physical keyup still cancels an undelivered press or schedules the release of a delivered key on the original keydown target, so no key sticks and no press replays;
- when the bounded queue is full, the original event passes through unmodified instead of accumulating;
- every configuration change cancels all pending work and releases any synthetic key that was already delivered. Disable, clear, window blur, hidden tab, pagehide, browser `offline`/disconnect and unmount flush the same way; while `navigator.onLine === false` new inputs pass through unmodified and nothing is scheduled, so no delayed action fires after deactivation, disconnection or reconnect.
- **Combined precedence with Key Confusion:** mapped-key replacements are marked synthetic by Key Confusion and pass through Input Delay unchanged; only unmapped supported keys are delayed. This precedence is intentional and tested.

Mouse handling delays only primary (`button 0`) unmodified `click` events targeted at the game area (`CANVAS`, `#MainCanvas` or `#room`), excluding interactive, editable and Puppet Client UI targets. Pointerdown, pointerup, drag, right/middle clicks, links, buttons, inputs and panels are untouched. The delayed click is a marked synthetic click dispatched to the original target so it cannot be delayed again. The combined pending map count is capped at 24 entries. Escape, chat typing, panels and safety controls are never delayed or blocked.

### Control UI

`Features/Controls/Input-Delay.js` provides: activation; a Delay preview card with a live readout, a 2-second timeline with Input and Delayed markers, a Send test input button, and keyboard input while the preview is focused; contextual Delay timing controls for Fixed, Variable and Progressive modes; Input targets toggles for Keyboard actions and Mouse clicks with a safety note; collapsed Advanced settings for Random variation; status and Reset to defaults. The preview is a local timing simulation that never sends game input. It uses at most two scheduled preview timers per run, cancels stale runs, resets after delivery, respects reduced motion, and cleans up timers on changes/unmount. The timeline labels override the shared 12 px circle-marker geometry so labels remain readable pills.

## UI/UX and performance

- All three workspaces use the shared `Features/Visual-Effects-UI.js` builders and `.ve-*` styles loaded once in `runtime-2`; each lazy control bundle contains only its workspace. They keep the existing dark aubergine, pink and raspberry design tokens, sheen, radii, shadows, focus rings, cards and button hierarchy.
- Progressive disclosure: advanced movement/appearance/effects are inside collapsed `Advanced settings`, and Key Confusion safety details are collapsed. Contextual controls show only relevant fields for the selected spotlight mode/shape, delay mode, or Focus Blur/Tunnel Vision style.
- Immediate feedback: sliders update previews live and send on change; toggles, presets and segmented controls send immediately; interactive previews (spotlight pointer, key mapping, delay timeline) explain locally what will happen.
- Responsive/reduced motion/accessibility: `.ve-*` rules include narrow-width breakpoints (480/560/420 px), forced-colors focus fallbacks, reduced-motion transition removal, labelled inputs, `aria-pressed` segments, live regions for preview/status, keyboard-operable preview boxes and clear focus styles. Headless checks at 760 px and 496 px content width showed no horizontal overflow for all four workspaces.
- Performance: no continuous cursor streaming; spotlight and Focus Blur follow the Puppet's local pointer and only send configuration. Executors reuse DOM nodes, use passive pointer listeners, rAF/throttled animation only while active, stop on hidden tabs/reduced motion, and remove listeners/timers/rAF on cleanup. Key Confusion uses map lookups and no listeners when inactive. Input Delay uses bounded maps (24 entries), one timer per pending entry, no polling and full timer cancellation on change/disable. Lazy control bundles keep all three workspaces out of startup JS.

## Task 33 integration, verification and limitations

- App `0.25.0`, DEV loader `0.21.0`, manifest format 2, minimum loader `0.21.0`, 18 bundles (3 required startup, branding, 14 lazy controls). `runtime-2` adds `Features/Input-Hook-Shared.js`, `Features/Attention-Spotlight-Shared.js`, `Features/Key-Confusion-Shared.js`, `Features/Input-Delay-Shared.js` and the three executors; the lazy bundles are `control-attention-spotlight` (22,687 bytes), `control-key-confusion` (18,912 bytes) and `control-input-delay` (20,798 bytes). Build `0.25.0` / `a385a9686bab6a85`; full suite `npm test` = 549 pass / 0 fail across 55 files.
- Focused suites: `Tests/AttentionSpotlight.test.js` (5 tests), `Tests/KeyConfusion.test.js` (7), `Tests/InputDelay.test.js` (17), `Tests/InteractionUI.test.js` (4), `Tests/InteractionCore.test.js` (17) and `Tests/ControlPersistence.test.js` Task 33 persistence/restore/tombstone coverage cover schema/validation, spotlight plan/positioning/cursor/motion/reduced-motion/executor cleanup/control persistence, key mapping/presets/duplicates/chat typing pass-through/safety/no mapping loops/held-key release/cleanup, input delay modes/variation/progressive/bounded queue/key lifecycle/mouse game-area targeting/cancel/purge/safety/cleanup, catalogue metadata/CSS scoping/preview helpers, layers/effective-enabled/activity labels/restored executors, and lint-level fail-soft loading.
- A temporary local headless-Edge harness (outside the repo) loaded the real source shared/UI/control browser code with the actual core design-token CSS and a mock Puppeteer context: it verified all four workspaces mount without console/page errors, spotlight preview/cursor following/elliptical mask/tint and validated send, Key Confusion preset/preview/conflict/enable send, Input Delay timing simulation/mode switch/readout/mouse target send, Focus Blur quick switch/contextual blur controls/shared-setting preservation/enable send, and no horizontal overflow at 760 px and 496 px content width. Two CSS defects found by this pass were fixed: the stretched Attention Spotlight tint input and the overlapping Input Delay timeline labels. The harness uses a local rAF timer shim (headless page frames do not run continuously) and synthetic events; it is not live Bondage Club.
- **NOT TESTED** live in Bondage Club: real game key handling and movement response, real mouse click delivery inside the game canvas, IME/keyboard hardware, two-account synchronisation, CSP/backdrop-filter rendering on the live game, BCX/BC+ coexistence, real pointer hardware smoothness, long-session performance and CacheStorage. All executors are implemented and covered by Node VM/mocked tests; no live Puppet session was run.
- **Audit hardening (single read-only `freebuff-auditor` pass):** fixed key-up ownership after focus moves, keyup release on the original target, offline/disconnect flush/release in both input executors, interactive/ARIA widget keyboard pass-through and the Tunnel Vision header copy for Focus Blur; added regression tests for each plus combined precedence and real Puppet-Core persistence/restore/tombstone coverage for the three new controls. Refactors proposed by the audit (shared overlay lifecycle, shared control-sync helper, test-harness consolidation and removing legacy inline fallbacks) were not actioned to keep Task 33 scope controlled; no re-audit was performed.
