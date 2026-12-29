# Active Workspace

The **Active** workspace is a native Puppet Client workspace that shows a compact live list of every feature currently enabled for the selected Puppet. Each row contains exactly three things: the feature name, a quick ON/OFF switch, and a shortcut to the feature's existing full control workspace. It is an overview and quick off-switch, not a second configuration screen.

## Navigation and lifecycle

- **Active** is registered through the existing `PuppetClientPuppeteer.registerFeature` mechanism with id `active`, title `Active`, a `mount` function and an `activate` hook. It uses the existing sidebar, selection, focus, transitions and Dom-block hiding (only Tethering remains available while Dom-blocked).
- `Core/Puppeteer-Core.js` adds no Active-specific navigation CSS. Active uses only the shared `.pc-nav-button`, `:hover`, `.active`, `:focus-visible` and narrow-window rules, so its label, text-only icon treatment (like the other entries), typography, row height, padding, alignment, background, hover, selected, focus, border, spacing and transitions match Dashboard, Tethering, Control and Logs. There is no dot, badge, replacement decoration or glow.
- Existing workspaces are preserved. `UI/Tethering-Panel.js` registers before `UI/Control-Panel.js`, so inserting Active between Control and Logs gives the actual left-nav order: **Dashboard, Tethering, Control, Active, Logs**.
- Like other workspaces it mounts lazily on first activation, stays mounted while hidden, and is driven by `activate()` when reopened. `openFeature("active")` restores a minimised panel.
- The four new files are added to the existing `runtime-2` bundle in `scripts/build-config.js`, all between `UI/Control-Panel.js` and `UI/Logs-Panel.js` in dependency order, so the `active` panel registers after Control and before Logs while every Active global already exists:

  1. `Features/Active-Model.js` -> `window.PuppetClientActiveModel`
  2. `Features/Active-Actions.js` -> `window.PuppetClientActiveActions`
  3. `Features/Active-Sync.js` -> `window.PuppetClientActiveSync`
  4. `UI/Active-Panel.js` -> registers the `active` workspace

  No new bundle, manifest field, loader change, storage schema change, protocol change or dependency is introduced.

## Feature discovery

`PuppetClientActiveModel.describe(catalogue?)` derives rows from the authoritative `Core/Control-Catalogue.js` entries (`window.PuppetClientControlCatalogue`), validates ids/titles, removes duplicates and sorts by title with `localeCompare`. A new catalogue control automatically gets a row and uses the generic fallback predicate described below; no second hand-maintained feature list exists.

The 16 catalogue controls are: Speech Controls, Luck, Sedate, Blindness, Distortion, Tunnel Vision, Input Scrambler, Chat Scrambler, Text Pulses, Type, Words, Text Overlay, Orgasm Controller, Position Controller, Interface Control and Perception.

**Watermark** is the one independently activated extra window in the existing architecture (`text-overlay-watermark`, own command id and own mini window). It is derived into discovery only while the catalogue contains `text-overlay`, with title `Watermark`, workspace `text-overlay` and section `watermark`. Removed features (Attention Spotlight, Input Delay, Key Confusion, Safemode) are never listed. **Focus Blur** is a vision style inside Tunnel Vision, not a separate row; **Forced Orgasm** is a one-shot action, not a persistent active state.

## Active and inactive rules

`PuppetClientActiveModel.isActive(id, snapshot)` is pure, defensive and fails closed. The snapshot is read fresh from the selected Puppet's existing control state and settings; no separate feature-state copy exists.

| Feature | Active when |
| --- | --- |
| Speech Controls | Top-level `enabled !== false` and the effective config has at least one non-empty blocked word, valid replacement, enabled shouting / max-words / min-words / word-length rule, or `presets.enabled === true`. Preserved rules with `enabled: false` are inactive; an empty default config is inactive. |
| Luck | `enabled === true`. |
| Sedate | Any of `blockSelfEscape`, `blockTyingOthers`, `blockCommunication` is `true`. |
| Blindness | `blurEnabled === true` or `blackoutEnabled === true`. Timer settings alone are not an active visual layer. |
| Distortion | `enabled === true` (legacy `record.enabled === true` when the payload has no boolean `enabled`). |
| Tunnel Vision | `enabled === true`; this includes the Focus Blur vision style (`viewMode: "focus-blur"`). |
| Input Scrambler | `enabled === true`. |
| Chat Scrambler | `enabled === true`. |
| Text Pulses | `enabled === true` (legacy record fallback like Distortion). |
| Type | Requested control record has `enabled === true` (an active typing task). A saved `draft` alone is inactive. |
| Words | Requested control record has `enabled === true`; when no record exists, live `peer.metadata.words.enabled === true`. A saved `draft` alone is inactive. |
| Text Overlay | Effective overlay state has `enabled === true` or any `overlays[]` item with `enabled === true`. Saved library templates are ignored. |
| Watermark | Independent `text-overlay-watermark` effective state has `enabled === true`. |
| Orgasm Controller | `lockEnabled === true`, `timer.enabled === true`, or `permissionMode` is not `"none"`. |
| Position Controller | `lockEnabled === true` or `locked === true`. A pose change without Position Lock is not listed. |
| Interface Control | Any of `blockLeaving`, `blockWardrobe`, `blockPlayerInteraction` is `true`. `blockSelf` alone is not active. |
| Perception | `clothing === true` or `restraints === true`. |
| Future catalogue control | Generic fallback: effective payload boolean `enabled === true`, else requested record `enabled === true`; otherwise inactive. |

Effective state is read from the requested control record payload, saved control setting (`state`) and confirmed state (`confirmedState`) as appropriate for each control. A non-empty confirmed requested record payload is authoritative; saved state is the fallback. Drafts (`draft`) are never read for activity: Type and Words need an active control record (or live Words metadata). An explicit confirmed clear record (`enabled: false`, empty payload) suppresses stale saved settings/metadata, except that legacy empty Speech Controls clear records preserve the saved rules with `enabled: false` in `readSettings` instead of hiding them. A requested record with `status: "failed"` did not apply: the model ignores its payload, clear marker and legacy `record.enabled` value and falls back to restored saved state (or live Words metadata). A requested record with `status: "pending"` is desired state only, not confirmed runtime state: the model ignores it as well, and Sync reads the raw `savedState` while a state-based record is pending so a sent disable never drops the row or activates a still-disabled feature. `readSettings` in `Core/Puppeteer-Core.js` exposes the raw saved configuration as `savedState`, keeps saved `state` instead of a failed payload when saved state exists, preserves saved Speech rules as `{ ...saved, enabled: false }` for legacy empty clear records, while still exposing `controlStatus`, `controlError` and `controlApplied`. Malformed snapshots and missing selected Puppets return `false`.

For multi-option controls (Speech Controls, Sedate, Interface Control, Perception, Orgasm Controller, Text Overlay), a single row means “this feature is active” when any independent option is running. The row intentionally does not show which sub-option, percentage, intensity or mode; the full workspace remains the place for that detail.

## Quick toggles

Each active row has one compact `.pc-toggle` checkbox reflecting ON. Because the list contains only genuinely active features, activating the row toggle turns the whole feature **off** through its real existing command pathway; the row disappears when the authoritative state becomes inactive. Enabling a feature happens in its full workspace or pinned mini control, and the row appears automatically once enabled. There is no separate Active-only activation system.

`PuppetClientActiveActions.planDisable(id, snapshot)` mirrors each feature's own disable path, preserving configuration where that feature supports it:

| Feature | Disable command and behaviour |
| --- | --- |
| Speech Controls | `speech-controls.set` with the complete preserved config sanitised by `PuppetClientSpeechRules.sanitiseConfig` and top-level `enabled: false`. Blocked words, replacements, shouting threshold, all word limits and the Speech Presets style/intensity selection (including Baby) are preserved; the runtime stops blocking, replacing, yelling checks, limits, preset speech transformations and Forced Speech. No clear command and no empty payload are sent. |
| Luck | `luck.set` with `enabled: false`, preserving and clamping `luck`. |
| Sedate | `sedate.set` with all three restrictions `false`. |
| Blindness | `blindness.set` with blur/blackout disabled, `timer: null`, preserving coverage, strength and opacity. |
| Distortion, Tunnel Vision, Input Scrambler, Chat Scrambler, Text Pulses | `<id>.set` with `enabled: false`, preserving their settings (preset, intensity, style, view mode, pool, intervals, appearance, etc.). |
| Type | `type.clear` with `{}`; the saved typing draft is preserved. |
| Words | `words.clear` with `{}`; the saved allowance draft is preserved. |
| Text Overlay | `textOverlay.set` with every overlay item `enabled: false` and top-level `enabled: false`, preserving message text/styling. |
| Watermark | `textOverlay.watermark.set` with `enabled: false`, preserving watermark styling and position. |
| Orgasm Controller | `orgasmController.set` with lock off, permission `"none"`, timer disabled/stopped; the timer interval is preserved. |
| Position Controller | `positionController.set` with `{ lockEnabled: false }`; the pose snapshot is preserved in local/published state. |
| Interface Control | `interface-control.set` with all three blocks and `blockSelf` false. |
| Perception | `perception.set` with `clothing: false, restraints: false`. |
| Future control | `<id>.set` with `enabled: false` when the effective payload has a boolean `enabled`, otherwise `<id>.clear` with `{}`. |

`PuppetClientActiveActions.applyDisable(id, { puppeteer, peerId, snapshot })` is synchronous but **send-only**: it validates the request, calls `puppeteer.sendCommand(command, payload, peerId, "control")` and returns `{ ok, committed: false, requestId, plan }`. It does not write settings, publish mini events or optimistically remove the row. `commitDisable(id, { puppeteer, peerId, plan })` is the only code that writes the disabled `settingKey` via `puppeteer.setControlSetting` and publishes both local `PuppetClientMiniShared.publish` events (`source: "workspace"` for pinned minis, then `source: "mini"` for already-open feature workspaces); it runs only after the Puppet confirms the exact operation (or for a rare synchronous confirmed transport result). Every command uses the Control workspace's `featureApi("control")` response channel so open workspaces receive Active command responses through their existing `onResponse` listener; alias command names (`textOverlay`, `textOverlay.watermark`, `orgasmController`, `positionController`) come from `PuppetClientControls.commandForControl` with a built-in fallback map. It refuses missing/unverified tethers, mismatched selected peers, malformed input and features without a safe plan. If `sendCommand` throws, no setting is written or published and the error is returned; the row stays active. `clampInt`/`clampNumber` treat `null`, `undefined` and `""` as missing and use the documented fallback. The Sync controller's `busy` set blocks rapid duplicate/re-entrant commands, and toggle/shortcut are separate native controls so neither triggers the other.

This mirrors the existing local saved/requested control-state model used by the Control workspace and pinned minis. It is not a live remote probe of the Puppet; updates arrive through the existing control records, responses and participant metadata.

## Full-controls shortcut

Each row's `↗` button calls the existing `PuppetClientMiniControls.openFullControls(row.id)`. That reuses the native Control workspace opener (`puppeteer.openFeature("control")` plus `PuppetClientControlPanel.open`), lazy bundle loading, panel restore and the existing `text-overlay-watermark` -> `text-overlay` + `watermark` section mapping. It does not create another workspace, window, control panel or duplicate feature surface. Opening controls does not change feature state or toggle the row.

## Live synchronisation

`PuppetClientActiveSync.create({ onChange, onError, isVisible, puppeteer? })` returns a controller with `start`, `stop`, `activate`, `refresh`, `toggleOff`, `getRows` and `isBusy`.

Rows are computed on demand from the selected Puppet's current state via `puppeteer.getSelectedParticipant()`, `puppeteer.getControlState(id, peerId)` and `puppeteer.getControlSetting(id, key, null, peerId)`, then passed to the model predicates. Only the keys a control's predicate uses are read (for example, confirmed state only for Speech Controls, Text Overlay and Watermark; Type and Words skip saved state and drafts). The controller keeps only the currently derived row descriptors, never feature payload copies.

Event sources:

- `PuppetClientMiniShared.subscribe(controlId, ...)` for every discovered row id: full-workspace saves (including their automatic publish) and pinned-mini changes update Active immediately. Events for other Puppets are ignored; a selected-Puppet event re-reads and re-evaluates only that one control. A publish from the controller's own in-flight toggle or deferred confirmation commit is suppressed (`suppressMini`/`busy`), and `toggleOff`/settlement refresh that row explicitly. A local publish from another control surface drops any older pending quick-toggle for that control and wins as the newer user action.
- `puppeteer.onSelectionChange`: switching/releasing/removing the selected Puppet recomputes all rows.
- `puppeteer.onParticipantStatus`: selected-Puppet status, reconnect/disconnect (`canToggle`) and metadata changes (Words/Orgasm/Position) refresh rows; unrelated participants' frequent updates are ignored. When selection is unchanged and the selected peer's activity key (id, bonded, Words, Orgasm lock/timer/permission, Position lock/locked) is unchanged, the refresh is skipped, so the core's `lastResponse` status echo after a targeted response update does not cause a second full read.
- `puppeteer.onResponse`: only responses from the selected Puppet for a discovered control (matched by `controlId` or command prefix, including the Text Overlay/Watermark/Orgasm/Position command aliases) re-evaluate that control. Responses for unrelated commands are ignored. `controlState.get`/`control-sync` snapshots reconcile pending quick-toggles for that Puppet too. A pending quick-toggle settles in `settlePendingForControl` from the latest requested record and response: `ok`/`confirmed` for the exact request commits once and removes the row; `queued`/`pending` keep the row busy; `error`/`failed` keep the row active and show the existing error status; `timeout` marks the in-memory operation timed out so the row stays visible and the toggle becomes available for retry; a duplicate ack after settlement is ignored; a newer revision, different operation, confirmed enabled record, newer local mini publish or newer workspace action supersedes the old operation without committing or overwriting anything. Delayed acknowledgements for a timed-out request settle it when no newer request exists. Disconnect/reconnect keeps the row visible and unconfirmed until the snapshot/response resolves it, and `stop()` clears all pending tracking.
- Workspace `activate()` seeds rows on first start. When visible and clean it skips a duplicate read (for example the activation hook immediately after mount); first start while hidden or any relevant event received while hidden marks it dirty, so reopening recomputes from current authoritative state.

A failed or pending requested record does not drop a row by itself: state-based controls fall back to restored saved state/`savedState` through the model, Sync retains the previous active row for Type/Words while the record remains unsettled, and unconfirmed quick-toggles keep their pending row override until settled. While a quick-toggle is pending, `isBusy(id)` is true and `toggleOff` rejects duplicate/rapid re-entry; after a timeout the operation is still tracked for late acknowledgement but the toggle is no longer blocked, so a retry sends a newer request and the old acknowledgement is ignored; the stored pending row authorises the retry even for controls whose active state depends on the requested record (for example Type, which has no saved state). Pending state is in-memory only (`pendingOff`) and is not a second feature-state database.

While the workspace is hidden, `isVisible()` makes the controller mark itself dirty and skip reading/emitting; it does no visual work. Reopening recomputes, reconciles pending operations and emits only when the row signature changed. Identical row sets are deduplicated by a signature over id, title, workspace/workspace section and `canToggle`. `stop()` releases every core and MiniShared subscription and clears busy, pending, suppressMini, dedupe and row state; restarting re-subscribes without duplicates. Mini changes from another control use the same bus, so there is no second feature-state system to drift.

## Performance and lightweight architecture

- Event-driven only. The Active modules add no `setTimeout`/`setInterval`, polling, `requestAnimationFrame` loop, `MutationObserver`, `ResizeObserver`, DOM scans, global `document`/`window` listeners, network requests, hidden messages or direct storage access.
- The model, action adapter and sync controller are DOM-free. The UI reads state only when an event/activation occurs; the raw modules total one small lazy-mounted workspace in the existing `runtime-2` bundle, with no new bundle or dependency.
- A mini-bus event evaluates one affected control instead of enumerating the catalogue; full refresh reads at most 17 descriptors today. The first mount seeds rows once, and the immediate activation hook does not duplicate that read. Rows are updated incrementally: existing row DOM nodes are reused, only added/removed rows are attached/detached, and order changes move only nodes that are actually out of place (using `insertBefore`, with a fallback for minimal test DOMs). There is no whole-list rebuild on a single feature change.
- The workspace mounts on first activation, keeps listeners while mounted, skips work while hidden and removes all listeners, style and DOM on unmount. No permanent animation or timers are installed.

## Accessibility, row content and edge cases

- Every feature row has exactly three element children: `.pc-active-name` (feature title), the native checkbox `.pc-toggle` (checked ON, `aria-label="Turn off <Feature>"`), and the native button `.pc-active-open` (`↗`, `aria-label="Open <Feature> controls"`, `title="Open full controls"`). There are no percentages, intensity values, modes, timers, descriptions, badges or extra status labels in rows. Row text is only the feature name plus the `↗` glyph.
- Rows are not clickable as a whole; the toggle does not navigate and the shortcut does not toggle. Keyboard focus uses the shared focus ring; reduced-motion, forced-colors and narrow-width (<= 420 px) rules are present. Toggles are disabled with a tooltip when the selected tether is not verified. If the focused row itself disappears, focus moves to the next remaining row's toggle (or shortcut if that toggle is disabled), or to the empty state when the list becomes empty.
- Empty state copy: **Nothing active right now** / **Your active features will appear here when enabled.** It is compact, is an accessible live status region, and is hidden as soon as one row exists. One row renders cleanly with the same columns; many rows stay compact, scroll naturally with the workspace stage and never overflow horizontally. Long names truncate with ellipsis and keep the full name in the text/title.
- Errors from a failed toggle or unavailable full controls appear in one compact `role="status"` line outside the rows, never inside a row. The error stays readable through unrelated row reconciliation and clears when the user starts another action or that action succeeds. A missing Sync module fails closed with a compact unavailable notice and console error instead of a fake workspace.

## Verification boundary and known limits

- Automated coverage lives in `Tests/ActiveWorkspace.test.js` (38 tests; Node `node:test` + `node:vm` with fake Puppeteer/MiniShared/DOM) plus real-Core `readSettings` legacy-clear/full-disable regressions in `Tests/ControlSync.test.js`, Speech configuration/enable-flag and workspace stale-ack correlation coverage in `Tests/SpeechRules.test.js`/`Tests/SpeechControls.test.js`, and the vendored-SDK Perception test in `Tests/PerceptionMeter.test.js`: discovery, every active predicate, failed/pending model fallbacks, every disable plan including preserved Speech config, send-only `applyDisable` and confirmation-only `commitDisable`, async confirmation/rejection, duplicate acks, queued/timeout/delayed ack/retry (including timed-out Type retry), newer-surface supersede, mini reversal, disconnect/reconnect and control-sync reconciliation, Control response-channel/dual-source delivery, targeted event-driven sync, status-echo dedupe, hidden/reopen behaviour, listener cleanup, rapid duplicate guard, toggle/shortcut interactions, exact three-element rows, empty/long/many-row rendering, focus preservation, fail-closed errors, static lightweight checks and runtime-2 wiring. The full suite is **833 pass / 0 fail across 87 files** (Task 48; 817 at Task 47).
- One read-only `freebuff-auditor` pass scored the integrated first draft SPEC 7/10, DESIGN 6/10, CORRECTNESS 5/10 and QUALITY 5/10. It reproduced a failed-send row drop, found that Active responses/publications did not reach already-open workspaces, found a redundant status-triggered full refresh, and flagged the temporary split runtime-2 load order. All four were fixed with regression tests: failed-record saved-state retention and failed-row fallback; the `"control"` response channel and dual `"workspace"`/`"mini"` publish; selected-peer activity-key status dedupe; and one contiguous dependency-ordered load block. Non-blocking quality notes (the added minified size and the test-harness fakes) remain as stated here.
- Validation here is Node VM / mocked DOM only. Current Task 48 build `133bba2b674c895c` (app 0.32.0, 20 bundles): `runtime-2` 620,858 bytes (+6,240 vs Task 47), `runtime-1` 240,567 bytes (+402 vs Task 47), required startup 869,918 bytes (+6,642), total bundles 1,319,886 bytes (+7,743, +0.59%), `control-speech-controls` 41,972 bytes (+1,101), all other lazy control bundles unchanged including `control-perception` 12,151 bytes. Full `npm test` 833 pass / 0 fail across 87 files; focused Active tests 38/38. Live Bondage Club verification (real browser rendering, real Puppet responses, real multi-account flows, real control of the game screen) is **NOT TESTED**; visual appearance in the live panel was not screenshotted.
- The Active toggle is intentionally one-way (only active rows exist): it turns a running feature off; enabling starts in that feature's workspace or pinned mini.
- Speech Controls now has a persisted top-level `enabled` boolean in its existing config state (default `true`). Active and the workspace disable it with the complete preserved config and `enabled: false`; `speech-controls.say` rejects with `DISABLED` while the runtime rules are inactive, and re-enabling restores every blocked word, replacement and limit. The legacy `speech-controls.clear` command remains a destructive reset for older role-swap/test paths and is no longer used by Active.
- Position Controller is listed only while Position Lock is active; applied poses without lock are not an ongoing active state. Forced orgasm is one-shot and not listed as a persistent feature. Focus Blur is represented by the Tunnel Vision row. Watermark has its own row because it has its own independent activation and mini window.
- State is the client's saved/requested control state (the same source each workspace and mini displays), not a live remote inspection of the Puppet's current screen.
- Known limit: for Type/Words (which use requested records rather than saved `state`), a failed clear row is retained while the controller holds its previous active row; after a full stop/restart or selection switch before a new Puppet snapshot arrives, the failed record alone does not carry the previous active payload. Other state-based controls fall back to saved state and are not affected.
