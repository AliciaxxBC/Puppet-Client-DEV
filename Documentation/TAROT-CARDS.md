# Tarot Cards

Tarot Cards is a control feature in the existing **Control** section. The Puppeteer configures a card count, difficulty and duration range, then presses **SEND TAROT CARDS**. The system generates two or three randomized cards, each with its own combination of existing controls, randomized settings and independent duration. The Puppet immediately receives a full-screen card-selection overlay directly over the game screen and chooses one card; only that card is applied, through the real existing control executors. The card timer starts when application succeeds. The Puppeteer monitors the selected card and remaining time in the Control workspace and Active, adjusts applied controls through their normal feature menus, and can end the card early. Ending or natural expiry restores only what the card owns.

Catalogue metadata lives in `Core/Control-Catalogue.js` (`tarot-cards`, title `Tarot Cards`, description `Send randomized Tarot Cards for the Puppet to choose from.`). Its lazy bundle `control-tarot-cards` contains only `Features/Controls/Tarot-Cards.js`.

## Modules and integration points

| Module | Load | Responsibility |
|---|---|---|
| `Features/Tarot-Cards-Shared.js` | runtime-2 (after Puppet Size) | Pure engine: constants, difficulty profiles, seeded RNG helpers, nine control builders, validation of offers/cards/control payloads/active state/baselines/commands, readable setting descriptions, formatting helpers, applied-state comparison. Exposes `window.PuppetClientTarotCardsShared`; no DOM, timers, network or storage. |
| `Features/Tarot-Cards-Overlay.js` | runtime-2 (after Shared) | Independent Puppet selection overlay (`window.PuppetClientTarotOverlay.mount`). Builds its DOM and scoped CSS on demand at the `POPUP` layer; no menu integration. |
| `Features/Executors/Tarot-Cards.js` | runtime-2 (after Overlay) | Registers the `tarot-cards` module with `PuppetClientPuppetFeatures`; owns session lifecycle, application, timers, restoration, persistence, presence and overlay ownership. |
| `Features/Controls/Tarot-Cards.js` | lazy `control-tarot-cards` | Puppeteer workspace and pinned mini: configuration, preview, **SEND TAROT CARDS**, awaiting/active/terminal views, countdown, adjusted markers, **END TAROT CARD** / **CANCEL OFFER**, presence sync. |
| `Core/Puppet-Core.js` | runtime-1 | Added `getControlInfo(controlId)` and `applyControlLocally(input)`; `controlContext` honours `options.isRestore`; persisted restore sorts `tarot-cards` records after the other controls they own. |
| `Core/Control-State.js` | runtime-1 | `effectiveEnabled("tarot-cards", data, action)` is true only for payload phases `offer`, `sent`, `awaiting-selection`, `applying`, `active`. |
| `Features/Active-Model.js` | runtime-2 | Treats a usable `tarot-cards` record as active only for the same live phases. |
| `Features/Active-Actions.js` | runtime-2 | Quick-off plan: `tarot-cards.set {phase:"end", sessionId}` when the payload has a valid session id, otherwise `tarot-cards.clear {}`. |
| `scripts/build-config.js` | build | Adds the optional control bundle and the runtime-2 order: Shared → Overlay → Executor appended after Puppet Size. |
| `Tests/TarotCards*.test.js` | tests | Engine/validation (`TarotCards`), core helpers/state (`TarotCardsCore`), lifecycle (`TarotCardsLifecycle`), UI/overlay (`TarotCardsUI`), performance/static checks (`TarotCardsPerformance`), real-executor payload compatibility (`TarotCardsControls`). |

No storage migration, protocol packet type, runtime hook, dependency or loader change is required. Tarot Cards reuses the generic imposed-control record, revision, history, presence and session authorization pathways.

## Randomization engine

`generateOffer({ cardCount, difficulty, minMinutes, maxMinutes, availableControls?, rng? })` validates inputs first, then builds complete cards. Inputs: `cardCount` 2 or 3; difficulty `easy`, `medium`, `hard` or `extreme`; whole-minute bounds 1–720 with `minMinutes <= maxMinutes` (defaults 5–120). Card titles come from a shuffled list of the 22 Major Arcana names; card ids are `card-1..n`; each card's duration is an independent uniform random whole-minute value in `[minMinutes, maxMinutes]` (exact when equal). An optional injected RNG enables deterministic tests.

Nine existing controls are supported, in application order: `sedate`, `speech-controls`, `words`, `interface-control`, `blindness`, `distortion`, `tunnel-vision`, `input-scrambler`, `chat-scrambler`. `availableControls` filters this pool (unknown ids and duplicates are ignored); an empty pool fails generation. Each card selects a unique subset of controls with no duplicate control ids.

### Difficulty profiles

| Difficulty | Tier weights (T1/T2/T3/T4) | Control-count weights | `bias` | Max sensory controls |
|---|---|---|---|---|
| Easy | 0.78 / 0.20 / 0.02 / 0.00 | 1: 0.55, 2: 0.45 | 0.10 | 1 |
| Medium | 0.42 / 0.40 / 0.15 / 0.03 | 1: 0.20, 2: 0.55, 3: 0.25 | 0.35 | 2 |
| Hard | 0.12 / 0.32 / 0.40 / 0.16 | 2: 0.30, 3: 0.45, 4: 0.25 | 0.65 | 2 |
| Extreme | 0.02 / 0.13 / 0.37 / 0.48 | 3: 0.33, 4: 0.35, 5: 0.32 | 1.00 | 2 |

Counts are clamped to the available pool size. Tier choice is weighted; `bias` additionally raises numeric rolls for higher difficulties. Each chosen control starts at its rolled tier; if that tier breaks a combination rule (or fails validation), the engine tries the other tiers in deterministic RNG-shuffled order so it can still produce a sensible card.

### Severity tiers and control ranges

- **Blindness** (`tier 1..4`): T1 blur 15–40 or light blackout 15–32; T2 blur 46–68 plus optional blackout 28–48; T3 blur 65–85 + blackout 60–82; T4 blur 82–100 + blackout 84–100. Higher tiers move toward `both` coverage.
- **Sedate**: T1 one mild restriction (tying others or self escape); T2 tying + escape or communication; T3 escape + communication (tying often); T4 all three (`blockSelfEscape`, `blockTyingOthers`, `blockCommunication`).
- **Speech Controls**: T1 one of shouting threshold, max chars per word, or a light animal preset; T2 max words 5–10 plus medium preset or shouting; T3 max words 2–4, chars 5–9, strong preset, optional shouting; T4 max words 1–2, chars 2–4, extreme preset and shouting. Uses the real preset animals/intensities and rule schema.
- **Words**: chat allowance limits 60–120 (T1), 25–60 (T2), 8–25 (T3), 3–10 (T4).
- **Interface Control**: T1 wardrobe (+ optional self); T2 wardrobe + optional leaving/interaction/self; T3 leaving + interaction (+ optional wardrobe/self); T4 all four blocks.
- **Distortion**: T1 intensity 15–35 with chromatic + haze; T2 35–58 with chromatic + haze + warp or vignette; T3 58–80 with stronger combined effects; T4 highest supported intensities and effects. Built from the shared distortion defaults.
- **Tunnel Vision**: `tunnel`/`focus-blur` modes and `fixed`/`cursor`/`offset` positioning with radius/darkness/softness/focus-blur ranges tightened per tier; T4 has the smallest radius and strongest blur/darkness.
- **Input Scrambler**: chance 8–20 (T1), 20–40 (T2), 40–65 (T3), 65–95 (T4).
- **Chat Scrambler**: style(s) and intensity 10–25 (T1), 25–50 (T2), 50–78 (T3), 78–100 (T4), using supported styles (`character`, `partial`, `words`, `symbols`, `progressive`).

Every generated payload is validated by `validateControlPayload` using the real constraints of the owning feature.

### Combination rules

A card is invalid if it repeats a control id, exceeds the profile's `maxSensory` (sensory controls are Blindness, Distortion, Tunnel Vision; absolute cap 2 per card), or contains a conflicting pair:

- Heavy Blindness (`blackoutEnabled` with `blackoutCoverage === "both"` or `blackoutOpacity >= 70`) conflicts with Distortion and Tunnel Vision.
- Sedate with `blockCommunication: true` conflicts with Words (chat is already blocked).

Offer payloads are capped at 16,000 serialized characters. `validateOfferPayload`, `validateCard`, `validateEndPayload`, `validateCommandPayload`, `validateActivePayload` and `validateBaseline` fail closed on missing/extra keys, invalid ids, non-integer durations, out-of-range values, duplicate card ids, tampered control payloads or over-size payloads.

## Commands, payloads and phases

Lifecycle phases are `draft`, `generated`, `sent`, `awaiting-selection`, `selecting`, `applying`, `active`, `ending`, `ended`, `expired`, `cancelled`, `failed`. Offer phases are `offer`, `sent`, `awaiting-selection`; terminal phases are `ended`, `expired`, `cancelled`, `failed`. Offer TTL is 5 minutes (`OFFER_TTL_MS`).

- `tarot-cards.set` with `{ phase: "offer", sessionId, difficulty, cardCount, minMinutes, maxMinutes, cards }` (exact keys on the network command) sends a generated offer. The executor validates it, checks every card control has a registered `set` executor, opens the overlay, and persists the offer record with exact keys `{ phase: "awaiting-selection", sessionId, difficulty, cardCount, minMinutes, maxMinutes, cards, createdAt, offerExpiresAt }`.
- `tarot-cards.set` with `{ phase: "end", sessionId }` cancels an awaiting offer or ends the matching active card early.
- `tarot-cards.clear` clears/ends on normal command; with `context.isRestore === true` (release, Safeword, role swap, reset) it only aborts/cleans overlay, timers and session state without restoring baselines locally.
- Persisted active record keys: `phase: "active"`, `sessionId`, `difficulty`, `cardCount`, `minMinutes`, `maxMinutes`, `selectedCardId`, `selectedCard`, `startedAt`, `deadlineAt`, `durationMs`, `applied` (`[{ controlId, payload, revision, operationId }]`, with the original shown payload), `baselines` (`{ controlId: { existed, enabled, payload } }`), `failures` (`[{ controlId, message }]`), `createdAt`, `offerExpiresAt`.
- Terminal summary shape: `{ phase, outcome, sessionId, selectedCardId, selectedTitle, difficulty, cardCount, minMinutes, maxMinutes, durationMs, startedAt, deadlineAt, endedAt, restored, skipped, restoreFailures, failures }`.

The executor persists tarot records directly through `PuppetClientAccountStore.saveImposedControlWithHistory` (falling back to `saveImposedControl` + `appendControlHistory`) with `source: "puppeteer"`, monotonic revision, status `active`/`disabled`, and operation ids prefixed `tarot-<sessionId>-...`. Writes check the current record revision, relationship and session first; a newer session or revision makes the write stale instead of overwriting.

## Puppet selection overlay

`PuppetClientTarotOverlay.mount({ overlay: { difficulty, cards }, onSelect(cardId), onClosed })` returns `{ element, cards, close(), showExpired(message?), isOpen(), getSelectedCardId() }`. The executor calls it automatically when a valid offer arrives (including after reconnect/restore) — the Puppet never opens a menu.

- Mounted on `document.body` at `PuppetClientLayers.POPUP`, fixed and centred over the game, with a CSS radial-gradient vignette darkening corners/edges most strongly at Extreme (Easy subtle → Medium → Hard → Extreme darkest plus a pink under-glow). No animation loop or canvas.
- Two- or three-card responsive grid; cards are large, scroll-safe and show title, arcana index, difficulty, setting count, peak severity, every control's readable setting lines, and duration prominently. Nothing important is tooltip-hidden.
- Four reusable difficulty variants (CSS `data-difficulty` + SVG crest): Easy soft diamond/lines; Medium arcs and star; Hard crown/peaks; Extreme demonic horn/wing crest with darker framing and stronger glow. Styles use the dark aubergine/purple and raspberry/pink identity and reduced-motion media query.
- Clicking a card locks selection (`choosing`), disables all cards, marks the selected card as applying, dismisses the others visually, and awaits `onSelect`. Duplicate clicks, other cards, and closed overlays are ignored. Success shows `Applied` optionally with issue count and auto-closes after 1,400 ms; expired shows an expired state and closes after 1,200 ms; failure shows the error and closes after 2,600 ms. `showExpired()` marks the overlay expired and closes.
- `close()` is idempotent and removes all DOM nodes, its `<style>`, click listeners, auto-close timer and active-overlay reference.

## Applying the selected card

1. The Puppet click calls the executor's `selectCard(currentSession, cardId)`. It rejects closed/unknown sessions, wrong card ids, expired offers, non-awaiting phases (duplicate/already selected), and records that are disabled, stale or for another session. A bad offer expires immediately.
2. Selection is authenticated by the envelope/Puppeteer authorization already enforced by `Puppet-Core`, the active tether relationship id, and the session id. Card definitions are validated when received and cannot be altered later; the executor applies the exact stored payloads.
3. Before applying, baselines are captured for every control on the chosen card: `{ existed: true, enabled, payload }` when the Puppet already has a record for the same relationship, otherwise `{ existed: false, enabled: false, payload: null }`.
4. Controls are applied in `CONTROL_ORDER` via `Puppet.applyControlLocally({ controlId, action: "set", payload, puppeteerId, operationId, requestId })`, which invokes the real registered control handler with `isRestore: false`, writes the generic control record revision/history with atomic storage, checks live Puppeteer authorization, tether/role epoch and rolls back on handler or persistence failure. Tarot Cards does not duplicate any control implementation or settings. Selection also re-checks authorization before applying; if authorization was revoked after the offer, the offer is cancelled with a failed summary and nothing is applied. Restore calls pass `isRestore: true` and stay exempt so offline expiry and release cleanup still work.
5. Failures are collected per control; remaining controls still run. If zero controls apply, a `failed` summary tombstone is saved and the overlay shows the failure. If at least one applies, `startedAt = Date.now()` and `deadlineAt = startedAt + card.durationMs`; the duration starts only after application succeeds and the active record passes validation and saves. If validation fails or the active record cannot be saved, applied controls are restored, a `failed` tombstone is written and the overlay reports failure. A cancel/clear/release during application aborts the loop and rolls back applied controls where safe.
6. On success the overlay shows Applied (and issue details if some controls failed). The active record is saved directly at offer revision + 1, presence is announced, the active status chip appears and timers start.

## Duration, countdown, expiry and restoration

Timers exist only while needed:

- **Awaiting offer:** one timeout until `offerExpiresAt`. Expiry saves a disabled `expired` summary at revision + 1, closes the overlay and announces presence. Selecting at/after expiry does the same and returns `{ ok:false, expired:true }`.
- **Active card:** one exact timeout for `deadlineAt - now`, one 1 s interval updating the Puppet status chip `Tarot Cards — mm:ss remaining`, and a `visibilitychange` check that expires immediately if the deadline passed while hidden. All are cleared on end, expiry, reset or cleanup. Deadline is authoritative; the browser countdown is only display.
- **Puppeteer workspace:** while an active view is mounted, one 1 s interval updates `Tarot Cards — mm:ss remaining` in the workspace; it stops at deadline (`Tarot Cards — time expired — confirming…`), on view change or unmount. Presence/command responses drive updates; there is no permanent polling.

Early end (`phase: "end"` or `tarot-cards.clear`) and natural expiry use the same restoration:

1. Iterate `applied` in reverse order. For each control, read the live imposed record. If the live record's relationship, `enabled: true`, revision, `operationId` and payload no longer match the applied entry (payload comparison is a recursive subset match so handler-added fields such as Blindness `timer`/`timerState` do not count as changes), the control was adjusted/removed by another pathway: skip it with `{ controlId, reason: "changed" }` and leave the newer state untouched.
2. Otherwise restore from the baseline: if it existed with a non-empty payload, apply that baseline payload via the real control handler with `isRestore: true`; if not and the control has a `clear` executor, clear it; if not and the control has a `set` executor with a `defaultPayload`, set that default; otherwise record `{ controlId, message }` in `restoreFailures`. Each restore goes through `applyControlLocally` so it gets a new revision, history and rollback.
3. Controls that were not part of the card are never touched. Manual changes made after activation through normal feature menus (for example changing Blindness from 35% to 50%, toggling a Sedate restriction, adjusting Interface Control blocks, or disabling it in its menu) are preserved; the timer keeps running independently because adjustments do not touch the tarot record or deadline.
4. Build the terminal summary (`ended`, `expired`, `cancelled` with `restored`, `skipped`, `restoreFailures`, `failures`), save it as a disabled tombstone (or let `Puppet-Core` save it in restore contexts), clean overlay/timers/chip as appropriate, set control applied false, and announce presence so the Puppeteer updates.

Terminal handling is idempotent: repeated end/clear commands return the existing summary. If an expiry is already restoring when an end command arrives, the end command awaits it and owns the tombstone save; expiry avoids a concurrent direct tombstone write. Offer cancellation does not restore anything because nothing was applied.

## Live adjustments and Puppeteer UI

`Features/Controls/Tarot-Cards.js` registers `Tarot Cards` with the Control panel and a compact pinned mini with **SEND TAROT CARDS** and status.

- Configuration card: Card Count (Two Cards / Three Cards), Difficulty (Easy / Medium / Hard / Extreme), Duration Range (minimum and maximum whole minutes, 1–720, validation message), live range preview and a summary preview of target Puppet, card count, difficulty and duration range. Settings are saved per Puppet via the panel setting store; defaults 3 cards, Medium, 5–120 minutes.
- **SEND TAROT CARDS** generates a validated offer with `generateOffer`, creates a session id, sends `tarot-cards.set` `{ phase: "offer", sessionId, ...offer }`, and shows queued/sent/error status. It is disabled when no verified Puppet is selected, no generator is available, or a request is pending.
- Awaiting view lists the sent cards and durations, shows saved/queued or sent status, and offers **CANCEL OFFER** (`phase: "end"`).
- Active view shows selected card title, difficulty, original duration, the countdown `Tarot Cards — mm:ss remaining`, and each applied setting with its original values. It compares each entry against the live imposed record using `isAppliedControlAdjusted`/`appliedRecordMatches`: unchanged entries show **Active**; changed ones show **Adjusted**, the live description prefixed `Now:` (or `Turned off in its control menu.` / unavailable text). Partial failures appear under **Not Applied**. The note directs the Puppeteer to adjust settings in the owning feature menus. **END TAROT CARD** sends `{ phase: "end", sessionId }`.
- Terminal view shows the outcome, selected card, duration, restored control names, **Kept Newer Changes** for skipped controls, **Could Not Restore** details, and **Not Applied** failures.
- Live updates: the workspace derives state from the requested/imposed `tarot-cards` record and announced `metadata.tarotCards` presence. When the presence signature `sessionId|phase|revision|selectedCardId|deadlineAt` changes, it calls `PuppetClientControls.sync(peerId)`; command responses, other control responses, participant status and selection changes refresh or reconcile the view. Failed end responses also request sync to recover revision conflicts. If the record has a valid session id but no presence yet, the view shows a syncing state.
- Overlay card details: every applied control shows every non-default randomized value used by its payload. Distortion lists overall intensity/speed and each enabled effect's fields (chromatic, warp, static, glitch, haze, colour, vignette); Tunnel Vision lists view/shape, radius/darkness/softness, motion/transition/breathing depth, offsets/sensitivity/smoothing/lag, drift radius/change speed/randomness and all Focus Blur settings; Chat Scrambler lists style, intensity and custom symbols. The overlay root is an `aria-modal` dialog with an accessible label, blocks background pointer events while choosing, focuses the first card, shows partial and zero-applied failure details, and removes everything on close.
- Live-state precedence: a presence snapshot from a newer session (higher `revision` and different `sessionId`) overrides a stale terminal/offer record and shows the syncing/applying view until the requested record catches up.
- Mini: custom compact renderer with **SEND TAROT CARDS** and phase-aware responses (offer sent, selecting/applying, active, terminal outcome, cleared), using saved config and guarded optional mini shared publish on end response.

## Reconnect, restore and offline expiry

`Puppet-Core.restorePersistedCommands` replays saved controls on attach/reconnect and calls the `tarot-cards.set` handler with `context.isRestore === true` (the handler also treats missing/false restore flags as live commands). `tarot-cards` records are sorted last per peer so individual controls replay first.

- **Valid awaiting offer:** validate the saved payload; reset any stale UI/session; if the Puppeteer is no longer authorized, save a failed summary and mark the record inactive; otherwise re-mount the overlay automatically and re-arm the offer expiry timer for the remaining TTL; no reapply.
- **Expired awaiting offer:** produce an expired summary, mutate `context.controlPayload` to that summary and call `context.markControlInactive`, so `Puppet-Core` saves a disabled tombstone at the next revision.
- **Valid active card before deadline:** reconstruct the active session from persisted `selectedCard`/`applied`/`baselines`, show the chip, re-arm the exact deadline timer, ticker and visibility check; do not reapply controls or restart the duration.
- **Active card whose deadline passed while offline/disconnected:** restore baselines through the same owned-control restoration (skipping controls changed since activation), mutate the restore payload to the expired summary, mark inactive so the core writes the disabled tombstone, clean UI and announce presence. Thus effects do not remain permanently after a participant was offline.
- **Corrupt/invalid saved payload or missing overlay/store:** fail closed with a `failed` summary and disabled tombstone instead of leaving an active broken record.
- **Disconnect/room changes:** Session/Transport journaling and presence reconciliation handle delivery; the Puppet's persisted active record and deadline are authoritative, so reconnect after deadline triggers offline expiry and reconnect before deadline resumes the same timer. If the Puppet is unreachable when the Puppeteer sends, Session queues the offer; when it arrives after its 5-minute offer TTL the offer expires instead of being shown stale.
- **Release, Safeword, role swap, account detach/reset:** `Puppet-Core.resetControlRuntime`/clear invokes `tarot-cards.clear` with `isRestore: true`; the executor aborts pending work, closes overlay, clears timers/chip and drops the session without touching controls locally. Existing release restoration replays the pre-tarot baselines/clears of individual controls; unrelated and newer state is preserved by the standard restore pipeline. Presence then omits or replaces tarot metadata.
- **Duplicate/replayed/stale commands:** duplicate offer for the same session while awaiting returns the existing offer summary without re-mounting; a different offer while live is rejected (`An active Tarot Card session already exists`). Stale selection clicks, wrong-session end commands, older revisions/operation ids and already-terminal sessions return errors or terminal summaries without applying anything. `Puppet-Core` response cache/idempotency and revision checks add the usual transport-level protection.

## Performance, safety and limits

- Lazy loading: the Control bundle contains only the workspace. Shared engine, overlay and executor are small additions to runtime-2, appended after Puppet Size; no new bundle or loader version is needed and the startup bundle count is unchanged.
- No idle work: zero timers/observers/listeners when idle; one offer timer while awaiting; one deadline timeout + 1 s ticker + `visibilitychange` while active; one 1 s workspace countdown ticker while an active view is mounted. Everything is cleared on end/expiry/reset/unmount. No `requestAnimationFrame`, polling, DOM scans or per-frame JS.
- CSS-only vignette/card effects with scoped classes and reduced-motion support; DOM is built with `createElement`/`textContent`/`setAttribute` (no `innerHTML`, no `eval`); all player/remote text is set via `textContent`.
- Security: strict payload schemas and exact key sets; offer/card/session validation before display and before apply; live Puppeteer authorization and relationship checks remain in `Puppet-Core`/Session/Bond Engine and are re-checked at selection and around local applies; no secrets, no new storage schema, no new protocol packet type. Card definitions are frozen in the persisted offer and selected exactly as shown.
- Simulation boundary: all automated tests use Node `node:test` + `node:vm` with mocked game/DOM/SDK/storage/network environments. Real Bondage Club rendering, real two-account transport, ExtensionSettings server sync, BCX/BC+ coexistence and live browser layout/animation are **NOT TESTED** unless explicitly observed in the live game.
- Application is sequential and best-effort: a partially failing card still activates its successfully applied controls and records failures; if none apply or the active record cannot be saved, applied controls are rolled back and the card fails. Restoration reports `restoreFailures` honestly when a baseline cannot be replayed.

## Verification evidence

- Focused Tarot suites (`node --test Tests/TarotCards*.test.js`) → 84 tests pass, 0 fail: 19 engine/validation, 12 core helpers/state, 16 lifecycle integration (stand-in handlers through real Core/Storage, including authorization revoked between offer and selection), 12 workspace/overlay UI (including modal dialog semantics, zero-applied failure details and newer-presence precedence), 13 performance/static checks, 12 real-executor compatibility tests (392 generated payload applications accepted by all nine real control handlers plus restore baselines and a real Sedate + Interface Control + Words orchestration).
- Real-executor tests use Node VM stubs for DOM/game/ModSDK; Interface Control subcontrollers were stubbed at the factory boundary while its real coordinator/commands/normalisation ran. Blindness timer was not exercised because Tarot cards never include timers. Live Bondage Club/BCX/BC+ remain **NOT TESTED**.
- Existing suites updated for bundle/catalogue counts and loader lists: `Tests/Build.test.js`, `Tests/MiniControlsFeatures.test.js`, `Tests/ActiveWorkspace.test.js`, `Tests/InteractionUI.test.js`, `Tests/FeatureRegression.test.js`, `Tests/Loader.test.js`; all six `TarotCards*.test.js` files are listed in `package.json` `scripts.test`.
- Build and delivery verification: `npm run build:bundles` → 22 bundles (startup 1,044,663 bytes, all bundles 1,572,926 bytes; lazy `control-tarot-cards` 39,827 bytes), build ID `bf1f9ea0445e22f7`; full `npm test` → 100 test files, 981 tests pass, 0 fail; `node scripts/check-ai-infra.js` passes; `git diff --exit-code -- dist` is clean after the delivery commit and rebuild. One independent audit ran before delivery; the lead fixed its authorization, card-detail, dialog, presence-precedence and failure-message findings and re-verified.
