# 0004 — Bond-Engine/Session authority, envelope identity, strict PUPPET/1

**Status:** Accepted
**Date:** 2026-12-28

## Context

Two players' clients exchange control requests, consent transactions, permissions and state over hidden room messages and account beeps. GUI checks alone are not an authorization boundary; packets can be forged, replayed, stale or misdirected.

## Decision

- `Core/Bond-Engine.js` is a pure state machine (no DOM, network, timers or storage) for relationships, consent, release, Safeword, Dom blocks, control restriction and Safeword-block permissions. `Core/Session.js` orchestrates verification, journal retries, reconciliation, timeouts and cleanup.
- Validation and authorization live in the engine and Session, never only in the GUI.
- `PUPPET/1` sender identity always comes from the server envelope (`ChatRoomMessage.Sender`, `ServerAccountBeep.MemberNumber`); packet-body sender claims are stripped. Unknown protocols/versions are consumed and counted, never reinterpreted. Strict types apply (string `"1"` is rejected).
- Transport routes to a peer via hidden room message when the peer is in the room, falling back to account beeps when needed. Message IDs, recipient `to`, duplicate caches, operation IDs, revisions and the durable journal make retries idempotent and reject stale/forged commands.
- Permissions and control states are bound to the verified tether, session/bond ID, operation ID and revisions; reconnect/release/Safeword/transfer cleanup follows the rules in `Documentation/TETHERING_SPEC.md` and the relevant feature specs. Safeword remains immediate and ungated except for its own explicit consensual block permission.

## Consequences

- Do not add authorization shortcuts in UI modules or trust packet bodies for identity or permission.
- Protocol changes need a version/compatibility policy and tests for old/new combinations; ordinary releases keep `PUPPET/1` version `1`.
- Most automated coverage is Node VM with mocked game/SDK transport; live two-account behaviour is **NOT TESTED**.

## Sources

- [Core/Bond-Engine.js](../../Core/Bond-Engine.js)
- [Core/Session.js](../../Core/Session.js)
- [Core/Transport.js](../../Core/Transport.js)
- [Documentation/TETHERING_SPEC.md](../../Documentation/TETHERING_SPEC.md)
- [Documentation/UPDATE-ARCHITECTURE.md](../../Documentation/UPDATE-ARCHITECTURE.md)
