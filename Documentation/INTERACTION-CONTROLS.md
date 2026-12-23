# Input Scrambler, Chat Scrambler and Text Pulses

Task 34 (app `0.26.0`, DEV loader `0.22.0`) removed Attention Spotlight, Input Delay and the old manual Key Confusion mapping system completely, and added three independent controls with lazy workspaces and local Puppet-side execution:

- **Input Scrambler** (`input-scrambler`): probability-based replacement of eligible typed letters in the game chat input.
- **Chat Scrambler** (`chat-scrambler`): local visual scrambling of displayed Bondage Club chat messages.
- **Text Pulses** (`text-pulses`): scheduled random text and coloured pulse events around the middle of the Puppet's screen.

All three use the existing control-state, revision, permission, persistence, role-swap, restore and `PUPPET/1` transport paths. Local preview buttons stay usable without a verified tether; configuration edits stay locked until a Puppet tether is verified. Only configuration is transmitted (`<id>.set`, `<id>.get`, `<id>.clear`); per-keystroke decisions, per-message scrambling and per-pulse events stay local on the Puppet.

## Removal record

- Attention Spotlight: control, executor, shared model, CSS (`.ve-spotlight-*`), catalogue entry, `LAYERS.SPOTLIGHT`, bundle `dist/Puppet-Client.control-attention-spotlight.js` and tests removed.
- Input Delay: control, executor, shared model, CSS (`.ve-id-*`), catalogue entry, bundle `dist/Puppet-Client.control-input-delay.js` and tests removed.
- Key Confusion: manual mapping editor, executor, shared model, CSS (`.ve-kc-*`, `.ve-key-chip`), catalogue entry, bundle `dist/Puppet-Client.control-key-confusion.js` and tests removed; the feature identity is now `input-scrambler`, not `key-confusion`.
- `Features/Input-Hook-Shared.js` was used only by Key Confusion and Input Delay and is removed.

## Command and control summary

| Control ID | Command names | Command control ID | Workspace bundle |
|---|---|---|---|
| `input-scrambler` | `input-scrambler.set`, `input-scrambler.get`, `input-scrambler.clear` | `input-scrambler` | `dist/Puppet-Client.control-input-scrambler.js` |
| `chat-scrambler` | `chat-scrambler.set`, `chat-scrambler.get`, `chat-scrambler.clear` | `chat-scrambler` | `dist/Puppet-Client.control-chat-scrambler.js` |
| `text-pulses` | `text-pulses.set`, `text-pulses.get`, `text-pulses.clear` | `text-pulses` | `dist/Puppet-Client.control-text-pulses.js` |

Each executor is registered in `runtime-2`; each control workspace is loaded on demand by the Control catalogue. Shared pure modules live in `runtime-2`:

- `Features/Input-Scrambler-Shared.js`
- `Features/Chat-Scrambler-Shared.js`
- `Features/Text-Pulses-Shared.js`

Catalogue order places the three controls between `tunnel-vision` and `type`.

## Input Scrambler

### Configuration

```js
{
  enabled: false,
  chance: 10, // integer 0..100, default 10
  // plus standard control record fields: revision, updatedAt, etc.
}
```

- The workspace has one ON/OFF toggle, one percentage slider (0–100), a live explanation of the current percentage, and a small preview using the same probability function.
- There is no manual key mapping, key chip editor or advanced remapping panel.
- `chance: 0` leaves every character unchanged; `chance: 100` replaces every eligible letter. Intermediate values replace each eligible letter independently with probability `chance / 100`.

### Executor behaviour

- Attaches document capture listeners for `input`, `focusin`, `compositionstart` and `compositionend` only while the feature is enabled.
- Only the game chat input (`textarea#InputChat`) is eligible. Puppet Client settings, panels, forms, password-like inputs and unrelated browser inputs are never touched.
- IME composition is skipped (`isComposing`, `keyCode 229`, composition input types). `historyUndo`/`historyRedo` input types are skipped.
- On a normal input event, the executor compares the new value with the seeded baseline and identifies inserted characters. For each inserted ASCII letter (`A-Z`, `a-z`), it rolls `rng() * 100 < chance`. A successful roll substitutes a random letter from the ASCII alphabet, preserving the original case.
- The substituted value is written back to the input's value and a synthetic `input` event is dispatched, marked so the executor never processes its own write (no loops, no duplicate characters).
- Non-letter characters, spaces, punctuation, digits and control keys pass through unchanged. Enter, Backspace, Delete, arrows, Tab, Escape, shortcuts, paste, undo/redo and IME keep their normal game handling; chat submission is never blocked or modified after send.
- Cleanup removes all listeners, restores normal typing immediately and resets local state. Re-enabling or reconnecting seeds a fresh baseline, so listeners are never duplicated and stale state is not reused.

## Chat Scrambler

### Configuration

Chat Scrambler schema fields (validated strictly; safe defaults applied for missing appearance values in lenient paths):

- `enabled`: boolean.
- `style`: one of `character`, `partial`, `words`, `symbols`, `progressive`, `custom`.
- `intensity`: 0–100.
- `preset`: `subtle`, `light`, `unreadable`, `glitched`, `chaos`, `custom` (presets set real style/intensity values; manual edits switch to `custom`).
- Custom tuning fields are part of the shared schema and validated to bounded ranges.

### Scrambling styles

- **Character Distortion**: per-character substitutions with visually similar/random characters.
- **Partial Corruption**: only a fraction of words or characters is corrupted.
- **Word Scrambling**: word order and/or word-internal characters are scrambled.
- **Symbol Corruption**: letters are replaced with symbols and punctuation noise.
- **Progressive Scrambling**: corruption increases progressively across the message text.
- **Custom**: user-tuned behaviour from the custom fields.

All scrambling logic is pure and shared with the preview, so preview and Puppet rendering use the same functions.

### DOM handling and restoration

- The executor observes `#TextAreaChatLog` with an efficient `MutationObserver` (`childList`, `subtree`, `characterData`) and a shallow body observer that attaches when the chat log appears later. There is no full-chat polling.
- It targets message content in `#TextAreaChatLog .ChatMessage` entries, skipping separators, local/server system messages, enter/leave lines, popups, replies and originals, and preserving sender names (`button.ChatMessageName`), metadata (`chat-room-metadata`) and interactive elements.
- Existing messages are processed on enable; newly added, restored or re-rendered messages are processed on mutation. Own writes are ignored to prevent mutation loops and repeated processing.
- For each eligible text node the executor stores `{ original, scrambled, signature }`. It restores the original only when the current node value is still the scrambled value; if the game re-rendered new content, that content becomes the new original.
- Disabling restores all originals, disconnects observers, clears stored records and removes listeners; re-enabling or reconnecting starts cleanly with no duplicate observers.
- The transformation changes only the local DOM. It never alters chat input, sent messages, server data or other players' displays. Nodes that cannot be transformed safely are skipped.

### Workspace

The control provides style selection, intensity slider, preset buttons, and a live preview with example text showing original versus scrambled output. Presets change the actual style and intensity values used by the executor.

## Text Pulses

### Configuration

The strict schema covers:

- Pool: array of `{ id, text, enabled }` entries. Defaults contain a few editable examples.
- Scheduling: interval value + unit (`seconds` or `minutes`) with sensible bounds and human-readable summary.
- Selection: `allowRepeats` toggle; random enabled entry selection; avoids immediate repeats where alternatives exist when repeats are disabled.
- Burst: burst mode toggle, pulse count per burst, delay between pulses inside a burst, intervals/presets Double, Triple, Rapid Burst and Custom; distinct-entry and new-position options; overlap/queue choice.
- Placement: horizontal spread, vertical spread, central bias, minimum edge distance.
- Appearance: text size, colour, opacity, weight, shadow, outline, display duration, entrance animation, exit animation.
- Pulse: pulse colour, intensity, size/spread, duration, fade-out speed, number of visual pulses per event.

Validation enforces bounded text length, non-empty trimmed entries and reasonable numeric ranges; invalid payloads fail closed.

### Workspace

The workspace is organised into clearly separated sections:

1. **Text pool**: add/edit/remove/enable/disable entries, clear pool, restore example entries, multi-line paste where each non-empty line becomes an entry.
2. **Scheduling**: interval with seconds/minutes.
3. **Burst settings**: shown/relevant when burst mode is enabled, with clear distinction between time between bursts and delay between pulses inside a burst, plus Double/Triple/Rapid/Custom presets.
4. **Appearance**: text appearance and coloured pulse controls.
5. **Preview**: live sample area with buttons for a single sample, a burst and a triple pulse, using the same shared planning/rendering logic. Preview events never touch the real Puppet schedule.

### Executor behaviour

- Schedules locally on the Puppet with tracked `setTimeout` chains (no polling, no per-event hidden messages); burst follow-up timers are tracked separately and the next interval is scheduled from the last trigger.
- Selects a random enabled entry, computes a safe random central position from the placement settings (clamped inside the viewport with minimum edge distance), renders text and composited coloured pulse layers inside `#pc-text-pulses-layer` with `#pc-text-pulses-style`, and removes temporary nodes when each pulse completes.
- Reuses node pools (bounded) and uses composited CSS transforms/opacity rather than full-screen expensive rendering.
- Configuration updates, disable, clear, reconnect and unmount cancel all timers, remove active nodes, remove the layer and style node, and clear commands. Disabling removes the overlay completely so no stale pulse remains.
- Long text wraps/scales within the viewport; text is rendered via `textContent` and whitelisted style values.

## Layers and UI

- `Core/Layers.js` no longer defines `SPOTLIGHT`; it adds `TEXT_PULSES = 2147483250`, between `WATERMARK (2147483200)` and `PANEL (2147483300)`.
- Stacking order: game < Distortion < Tunnel Vision / Focus Blur < Blindness < Words < Watermark < Text Pulses < menu < active Text Overlay < request popup; Type overlay and error badge remain highest.
- New workspaces use the shared `Features/Visual-Effects-UI.js` `.ve-*` builders and styles (dark aubergine cards, pink/raspberry accents, focus rings, responsive layouts) plus the existing core design tokens. No semantic green/orange/red status colours are introduced.
- `Core/Activity-Log.js` includes labels for `input-scrambler`, `chat-scrambler` and `text-pulses`; `Core/Control-State.js` and `Core/Puppet-Core.js` include the three ids in `effectiveEnabled`; `Core/Control-Catalogue.js` exposes the three cards.

## Performance and transport

- Only control configuration is sent through the existing hidden-message transport. No per-key decision, per-message scrambling, per-pulse event or animation frame is transmitted.
- Input Scrambler does no polling and uses only local input events while enabled.
- Chat Scrambler uses event-driven mutation observation and skips own writes; no full-chat scans.
- Text Pulses uses bounded timers and node reuse, with all pending work cancelled on disable.
- Bundles remain independently loadable and lazy; required startup JS decreased versus Task 33.

## Verification boundary

Automated Node VM/mocked tests cover the shared models, executors, previews, persistence, command registration, cleanup, observer behaviour, scheduling, burst separation, safe placement and catalogue/UI integration. New workspaces were **NOT** visually inspected in a real browser or tested in the live Bondage Club game in this environment. Real chat DOM timing, IME/mobile keyboards, real input event ordering, live visual appearance, backdrop/filter rendering and two-account behaviour remain **NOT TESTED**.

## Task 38 performance update (app 0.30.0)

- **Text Pulses workspace:** slider `input` events now mutate local state and update only the immediate readout; the state commit occurs once on `change` with selective modes (`interval`, `burst`, `schedule`). A committed-state key suppresses duplicate sends/saves for unchanged state, including trim-only edits, reset-at-defaults and no-op toggles. Pool rows use a keyed map (`poolRows`) and are updated/reordered/removed in place instead of rebuilt; only the affected row and summary refresh. Shared `Features/Visual-Effects-UI.js` widget setters skip unchanged DOM writes, so unrelated controls are not touched per edit. Automation (`Tests/TextPulsesPerformance.test.js`, `Tests/PerformanceQA.test.js`) verifies slider input causes 0 text/attribute writes and 0 sends, a real change causes one send/setSetting/publish, unchanged commits send and save nothing, and pool edits keep existing row nodes. This is a behaviour change only for truly unchanged commits, which no longer produce redundant state traffic.
- **Chat Scrambler:** shared DOM collection reads class lists once, avoids temporary arrays and per-character allocations, and the executor's `characterData`/added-text paths use a single-node eligibility fast path (`isMessageTextNode`) with a `null` fallback to the full collector for legacy `ChatMessageName`-boundary rows. No new observers, timers or polls were added.
- **Shared visual UI:** `Features/Visual-Effects-UI.js` setters avoid redundant text/attribute/property writes; `UI/Control-Panel.js` and `Features/Mini-Controls-Drag.js` likewise skip unchanged target/pin/transform writes.
- **Verification:** full `npm test` is 712 pass / 0 fail across 75 files; live browser responsiveness and in-game chat DOM timing remain **NOT TESTED**.
