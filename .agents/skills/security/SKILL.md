---
name: security
description: "Use when reviewing or changing trust boundaries: packet and payload validation, authorization, permissions, manifest and bundle integrity, storage safety, privacy-safe diagnostics, DOM safety and secret handling."
metadata:
  category: quality
---

# Security and trust boundaries

## When to use

- Changes to `Core/Transport.js`, `Core/Session.js`, `Core/Bond-Engine.js`, `Core/Storage.js`, `Core/Health.js`, `Core/Compatibility.js`, the loader, build config or any command/payload/storage path.
- Before accepting a change that parses remote data, renders player text, persists account data or grants/blocks an action.

## Trust model (verified)

- Puppet Client is a client-side userscript. Each player controls their browser and can bypass local checks; checks enforce consensual behaviour, not server security. Never describe client-side blocking as tamper-proof.
- Sender identity comes only from the game envelope (`ChatRoomMessage.Sender`, `ServerAccountBeep.MemberNumber`). Packet-body sender claims are stripped. `PUPPET/1` ignores packets addressed to another `to` and rejects unsupported protocol/version values (strict numeric message version; string `"1"` is rejected), counting and consuming them without reinterpretation.
- Authorization and validation stay in `Core/Bond-Engine.js` and `Core/Session.js` (and the Puppet executor for payload/locality), never only in the GUI.
- Permissions (control restriction, Safeword block) are explicit, two-sided, current-tether handshakes with revisions and operation IDs; never inferred from tethering. Safeword remains immediate and independent except for its own explicit consensual block.
- Account storage is `Player.ExtensionSettings.PuppetClient` (schema 3) synced with `ServerPlayerExtensionSettingsSync`. No authoritative state in `localStorage`. Migrations are additive, preserve unknown fields, reject newer unsupported schemas untouched, verify read-back (3 attempts) and roll back failed writes.
- Client data limits: each account owns its records; peer snapshots are not server-signed; a user with the userscript disabled cannot receive messages. State these limits honestly.

## Integrity and validation rules

- Loader: manifest v2 validation, three fixed required startup bundles first/in order, safe optional `branding.js` / `control-<id>.js` paths, unique paths, contiguous order, positive bytes, SHA-256, single `dist/puppetlogo.png` asset, same pinned commit. Every cached or downloaded bundle is re-checked (UTF-8 byte size via `new TextEncoder()`, minimum length, no HTML, IIFE wrapper, SHA-256). No `eval`, `new Function`, arbitrary URLs or partial/mixed-commit execution. Fail closed with a structured failure category.
- Commands and remote payloads: strict type and range checks, length/JSON caps, reject instead of coerce, and use lenient sanitisation only for legacy/stored data with safe defaults. Unknown commands and malformed packets return structured errors and change nothing.
- Hooks: use the owned Mod SDK API/`Core/Compatibility.js` with cleanup; never overwrite game functions or register a second Mod SDK identity. Wrap risky work so exceptions do not leave a hook installed or corrupt game state; restore borrowed objects in `finally`.
- DOM: player, remote and game text uses `textContent`/DOM APIs, never `innerHTML` (verified exception: internal SVG filter markup in Distortion). No untrusted URLs or inline handlers.
- Privacy: `Core/Health.js` and activity logs must not include account member numbers, names, private messages or tokens. Health reports versions/capabilities/feature states only.
- Repository hygiene: never commit credentials, tokens, `.freebuff/project-id` or `.freebuff/.gitignore`. AI docs and examples contain no secrets.

## Review method

1. Identify the trust boundary changed: loader/manifest, game input, remote packet, stored data, DOM, storage write, permission transition.
2. Trace data from entry to use (`code_search` for the field/command/packet) and confirm validation and authorization occur at the owning layer before effects.
3. Check failure paths: invalid input, missing capability, storage failure, duplicate/replayed/stale/forged packet, wrong sender, older/newer schema, reconnect/release/Safeword.
4. Verify no state is persisted before authorization on the Puppet; check rollback/ack semantics on Puppet and Puppeteer.
5. Run focused tests: `Protocol`, `Connectivity`, `Bond-Engine`, `Persistence`, `Migration`, `ControlRestriction`, `SafewordBlock*`, `Loader`, `Build`, `Health`, `Compatibility`, `Contracts`, plus the affected feature suite.

## Common mistakes

- Authorising from UI state, presence metadata or packet-body claims instead of the engine/session and stored verified relationship.
- Coercing bad values (`"1"` to `1`, string to number, out-of-range clamped silently) on remote commands.
- Catching errors silently or returning success when persistence/apply failed.
- Adding raw hex/global CSS or `innerHTML` for user text; leaking account data into logs/health.
- Bumping `LOADER_VERSION`/`minLoaderVersion` or loosening manifest path/hash checks to make a release easier.
- Treating tests as a security proof for live game/addon behaviour.

## Completion criteria

- Every changed trust boundary validates strictly, fails closed and keeps authorization in the right layer.
- Storage/protocol/loader invariants remain intact; no secrets or private data appear in output.
- Focused security-relevant tests pass and the report states evidence level and any live checks **NOT TESTED**.
