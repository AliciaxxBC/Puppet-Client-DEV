# 0005 — Additive schema-3 storage with unknown-field preservation

**Status:** Accepted
**Date:** 2026-12-28

## Context

Account state is stored in Bondage Club's `Player.ExtensionSettings.PuppetClient` and synchronised through `ServerPlayerExtensionSettingsSync`. Losing a player's relationships, permissions, journal or saved control data on release is unacceptable.

## Decision

- `Core/Storage.js` owns the single account store, currently schema version `3`, with additive migrations from schemas 1 and 2. Migrations are repeat-safe and preserve existing valid data and unknown fields.
- A newer unsupported schema rejects loading and leaves the stored data untouched. Malformed records are dropped without a blanket reset.
- Writes verify read-back, retry up to three times and roll back to the original data on failure. Migration failures restore the original store.
- Account state includes relationships/peers, settings, Dom block, control records (`controls`, `controlRequests`, bounded `controlHistory`), libraries, bounded `activityLog`, additive `miniWindows` pin/position map and the durable journal. Legacy Safemode / Forced Speech permission fields are stripped during hydration and save.
- No authoritative game state lives in `localStorage`. `setControlSettings` and `setPanelPositions` may coalesce writes with a bounded 250 ms timer, but the promise resolves only after verified sync and critical writes sync immediately.

## Consequences

- Any new persisted field must be additive, validated, migrated if needed and covered by `Tests/Persistence.test.js` or `Tests/Migration.test.js`.
- Do not change the schema non-additively or delete unknown top-level fields for supported schemas.
- Storage changes on the Puppet side are authoritative; GUI state is a view of persisted/confirmed records.

## Sources

- [Core/Storage.js](../../Core/Storage.js)
- [Documentation/UPDATE-ARCHITECTURE.md](../../Documentation/UPDATE-ARCHITECTURE.md)
- [Documentation/COMPATIBILITY.md](../../Documentation/COMPATIBILITY.md)
- [Tests/Persistence.test.js](../../Tests/Persistence.test.js)
- [Tests/Migration.test.js](../../Tests/Migration.test.js)
