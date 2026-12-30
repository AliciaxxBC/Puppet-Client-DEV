---
name: multiplayer
description: "Use when a change affects two accounts, control commands, tethering, permissions, presence, packet handling, synchronisation, or how other players see a Puppet; covers PUPPET/1, Session, Bond-Engine and control-state consistency."
metadata:
  category: engineering
---

# Multiplayer

## When to use

- Changes to `Core/Transport.js`, `Core/Session.js`, `Core/Bond-Engine.js`, `Core/Puppet-Core.js`, `Core/Puppeteer-Core.js`, `Core/Control-State.js`, `Core/Activity-Log.js` or presence/command payloads.
- Any feature that sends commands, persists requested/imposed records, reads another player's state or must not affect other players' screens.

## Multiplayer model (verified)

- Every player installs the same Puppet Client userscript and can be Puppeteer, Puppet or both. Relationships are per account in `Player.ExtensionSettings.PuppetClient` (schema 3).
- `Core/Transport.js` carries `PUPPET/1` message version `1` through hidden room messages (`Content: "PuppetClient"`) and BCX account beeps. Sender identity comes only from the game envelope: `ChatRoomMessage.Sender` or `ServerAccountBeep.MemberNumber`. Packet-body sender claims are deleted.
- `Core/Bond-Engine.js` is pure (no DOM, network, timers, storage) and owns relationship, consent, release, Safeword, Dom block, transfer/swap, permission (control restriction, Safeword block) and control-rule validation. `Core/Session.js` verifies peers, runs transactions, retries journal events, reconciles rooms and owns the single `ChatRoomCharacterUpdate` hook.
- Routing in Session adds route-independent `messageId`, `sentAt` and `to`. Incoming packets with another `to` are ignored. A bounded duplicate cache (512 entries / 120 s) drops replays except transaction-idempotent handshakes and re-acknowledged journal events.
- Tips for state consistency:
  - Control records use revisions, `operationId`s, requested/imposed records, clear tombstones and bounded history in `Core/Control-State.js` + `Core/Storage.js`.
  - The Puppeteer persists a requested record before sending, queues the journal entry, confirms only on a matching revision response, and ignores stale/superseded responses.
  - The Puppet validates the active verified tether and permission, applies, persists with revision, then acknowledges; persistence failure rolls back and returns `PERSISTENCE_FAILED`. Duplicate operation IDs are idempotent.
  - Presence metadata (`presence` providers in Puppet/Puppeteer cores, `controlState`, timer status) announces current state; it is not self-authorising.
  - Temporary disconnect/room change keeps saved state; release, Safeword, Dom block, one-sided reconciliation and transfer clean up as defined in the engine/session tests.

## Two-sided permissions and hooks

- Control-restriction permission and Safeword-block permission are explicit, current-tether, two-sided handshakes with revisions and operation IDs. Never infer them from tethering or set them from the Puppeteer side.
- Safeword stays immediate and local-first; transfer clears restriction/Safeword-block permission state; reconnect/reload clears active restrictions/blocks but keeps the permission for the same tether where designed.
- Hooks that other multiplayer addons may also use (`ChatRoomCharacterUpdate`, chat/room hooks, BCX/BC+ hooks) must chain `next(args)` and be removed on stop/cleanup. Never overwrite a game function.

## Other players' views and effects

- Perception is local-only on the Puppet's screen: it never modifies `Player.Appearance`, poses, `ArousalSettings`, `AudioSettings` or server state and sends no fabricated appearance/pose packets.
- Chat Scrambler, Input Scrambler and Text Pulses are local effects; only validated configuration/state commands travel.
- Puppet Size uses the shared Echo group `额外身高_Luzi`; Puppet Client installs the shared-group hooks and all 24 height assets at runtime-2 load (before login) on every receiver, so login/first room sync resolve and render the synced item before the post-login executor compose; the executor adopts those hooks without duplicates, adds only the observer and removes all installed hooks (up to 8) on cleanup. Receivers need Puppet Client installed to render extended heights (Echo Clothing Ext is optional, not required). Receivers without Puppet Client stay native: Echo-only receivers resolve Echo's 8 originals (dead R135 height hook) and drop the 16 PC-added names where `AssetGet` is null; stock receivers drop all 24. Do not reintroduce the removed standalone Echo receiver addon.
- Activity logs are observational and scoped to the exact tether pair; logging never changes permissions or state.

## Verification method

1. Read `AI/DEPENDENCY-MAP.md`, `AI/COMPATIBILITY-MATRIX.md`, `Documentation/UPDATE-ARCHITECTURE.md` and `Documentation/FEATURE-DEPENDENCIES.md` for the affected flow.
2. Search for every sender and receiver of the packet/command (`code_search` for the command id and packet type) and check both sides.
3. Verify authorization in `Core/Bond-Engine.js`/`Core/Session.js`/executor, not in the GUI.
4. Run focused tests: `Tests/Protocol.test.js`, `Tests/Connectivity.test.js`, `Tests/Bond-Engine.test.js`, `Tests/Session-Reconcile.test.js`, `Tests/ControlSync.test.js`, `Tests/ControlPersistence.test.js`, `Tests/ControlRestriction.test.js`, `Tests/SafewordBlock*.test.js`, `Tests/PuppetSizeMultiplayer.test.js`, `Tests/ModSDK-Integration.test.js` as applicable. Then `npm run build:bundles`, `npm test`, `git diff --exit-code -- dist`.
5. Update the relevant map/spec if packets, commands, permissions or lifecycle change.

## Common mistakes

- Trusting a sender or role from the packet body, or authorising in a control workspace/menu.
- Adding a second state store or pending list instead of revisions/operationId/journal entries.
- Confirming success before the Puppet applies and persists, or from a stale/superseded response.
- Leaving timers, listeners or hooks after release, Safeword, disconnect or unmount.
- Assuming messages always use room chat or always use beeps; the transport falls back. Blocking all room traffic with a hook that does not pass through.
- Claiming live two-account behaviour from Node VM mocks; live Bondage Club/BCX/BC+ and two-account flows are **NOT TESTED** unless observed.

## Completion criteria

- Both sides validate input, sender identity, active tether, permission, revision and operation ID as applicable.
- State converges after normal flow, duplicate/replayed packet, stale revision, disconnect/reconnect, release/Safeword and transfer; old commands are rejected.
- Focused multiplayer tests, build, full suite and dist check pass; live two-account verification status is reported honestly.
