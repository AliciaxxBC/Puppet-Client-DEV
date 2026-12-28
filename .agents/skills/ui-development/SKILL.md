---
name: ui-development
description: "Use when editing Puppet Client UI: control workspaces, panels, popups, pinned mini controls, shared tokens or styles and accessibility, while preserving the established visual identity and architecture."
metadata:
  category: engineering
---

# UI development

## When to use

- Any change to panels (`UI/`), control workspaces (`Features/Controls/`), shared tokens or styles (`Core/Puppeteer-Core.js`), visual-effect helpers (`Features/Visual-Effects-UI.js`), mini controls (`Features/Mini-Controls-UI.js`, `Features/Mini-Controls.js`) or Active rows (`UI/Active-Panel.js`).

## Existing UI architecture

- `Core/Puppeteer-Core.js` owns the panel shell, navigation, design tokens and reusable `.pc-*` component CSS in its scoped `pc-core-style` style element. Feature modules add only layout-specific CSS and never inject unscoped global styles.
- Current identity: dark aubergine/plum surfaces with berry/raspberry-rose accents ("Ink Aubergine & Raspberry Lacquer", recorded in `AI_STATE.txt`). Use the existing `--pc-*` tokens (surfaces, text, accent, semantic success/warning/danger, spacing, radius, control heights, rings, shadows) instead of new raw hex values.
- Shared components include `.pc-button` (with `--primary`, `--danger`, `--ghost`, `--compact`, `--icon`), `.pc-input`, `.pc-select`, `.pc-textarea`, `.pc-range`, `.pc-toggle`, `.pc-field`, `.pc-card`, `.pc-panel`, `.pc-pill` (with `--ok/warn/danger/accent/muted`), `.pc-notice--*`, `.pc-empty`, `.pc-feature-*`, `.pc-page-*` and `.pc-control-*`.
- Workspaces mount lazily on first activation and stay alive. Each `mount(context, workspace)` returns a cleanup function. Bind listeners once, reuse DOM rows and cards incrementally, refresh only changed text/disabled states, and clean up listeners, styles and nodes on unmount/stop.
- Pinned minis: the workspace's `mini: { title, read, normalise, apply, controls }` definition mirrors the full workspace state and sends the same commands through the shared `PuppetClientMiniShared` bus. Minis are event-driven (no timers, observers, polls or DOM scans) and render in `#pc-mini-layer` at `Layers.MINI_WINDOWS`.
- Stacking: `Core/Layers.js` is the only source of layer priorities. Do not hardcode z-index outside the layer constants: game < Distortion < Tunnel Vision < Blindness < Words < Watermark < Text Pulses < Panel < Mini windows < Text Overlay < Popup < Type overlay < Error badge.
- Active workspace rows contain exactly the feature name, a quick toggle and a `↗` shortcut (no percentages, modes, timers or extra status labels). Reuse rows and preserve keyboard focus when a focused row disappears.

## Visual identity to preserve

- Do not redesign unless the user asks. Preserve the dark aubergine/rose identity, the typography scale (body 13px, meta/labels >= 11.5px, pills >= 10.5px), 32px default and 28px compact control heights, restrained 120ms transitions, quiet surfaces and restrained accent use.
- Interface Control blocked buttons use the exact opaque `#FFADF2` marker implemented with inset `box-shadow` in `Features/Interface-Control-Marker.js`. Never replace `background`/`background-image`, use `filter`, invert icons or add animation/transition; keep the shared marker helper.
- Write text with `textContent` and DOM APIs, never `innerHTML` with user or game content. Keep existing popups modal with `aria-modal`, `aria-labelledby`/`aria-describedby`, focus trap and restore, background `inert`/`aria-hidden`, and full tab/tabpanel ARIA where already used.

## Accessibility and responsiveness

- Give every control a programmatic label (`<label for>`, `aria-label` or `aria-labelledby`). Toggles, ranges and number inputs keep visible value text and full keyboard operation.
- Preserve visible `:focus-visible` rings and logical tab order; keep interactive targets at least 28px.
- Existing responsive rules: at <= 560px the navigation becomes a horizontal strip and panels widen to 96vw; at <= 380px headings shrink and action rows become full-width. Check narrow and short layouts when changing layout.
- Honour `prefers-reduced-motion` (disable or freeze transitions and animations).
- Never rely on colour alone for status: use text labels or pills. Keep error messages outside row DOM where the Active/feature pattern requires it.

## Method and tests

1. Find the closest existing workspace or component and follow its structure, tokens and ARIA instead of inventing new CSS.
2. Change styles only in scoped selectors and reuse shared classes first. Prefix any feature-specific class with the feature name.
3. Run relevant Node VM UI tests: `node --test Tests/UI.test.js`, `Tests/Core-DomBlock.test.js`, `Tests/MiniControlsUI.test.js`, `Tests/ActiveWorkspace.test.js`, `Tests/BlockedIndicatorVisuals.test.js`, `Tests/PuppetSizeUI.test.js` or the feature-specific `Tests/<Feature>UI.test.js`. Then run `npm run build:bundles`, full `npm test` and `git diff --exit-code -- dist`.
4. For layout, spacing or contrast changes, use an existing browser harness only if one is available. Otherwise state clearly that visual browser review is **NOT TESTED**.

## Common mistakes

- Unscoped CSS that leaks into Bondage Club; new hex colours instead of tokens; one-off copies of shared components.
- Rebuilding whole lists on each update, attaching duplicate listeners on remount, or leaving timers/observers after unmount.
- Adding a separate mini implementation instead of the workspace `mini` definition, or letting mini and workspace state/commands drift apart.
- Hidden status text or extra rows in Active; changing established visuals without an explicit request.

## Completion criteria

- UI uses shared tokens/classes and scoped styles; labels, keyboard, focus and reduced motion are preserved; responsive breakpoints still hold.
- Workspace and mini stay in sync, cleanup works, relevant UI tests pass, and build, full tests and dist check pass.
- Visual review status is reported honestly (viewed in a browser versus **NOT TESTED**).
