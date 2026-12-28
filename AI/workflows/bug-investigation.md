# Workflow — Bug investigation

Goal: find the real root cause, fix it in the owning layer, and prove the fix without weakening existing guarantees.

## 1. Capture the failure

1. Record the exact symptom, reproduction steps, input, expected vs actual behaviour, error message and affected version/build (`dist/manifest.json` build ID, `package.json` version).
2. Check Git state and recent history: `git status --short`, `git log --oneline -15`, `git log -S "<symbol>" --oneline` or `git log -p -- <file>` to find the responsible change.
3. Check whether a test reproduces it. Run the narrowest existing test file first: `node --test Tests/<Name>.test.js`. If no test exists, write a failing regression test before fixing.

## 2. Distinguish symptom from root cause

1. Trace the failing path through the real layers: UI/mini → Puppeteer-Core → Session/Transport → Puppet-Core/engine → executor → storage/DOM/hooks. Do not stop at the first place the error appears.
2. Search for every caller/consumer of the changed interface with `code_search`; check both Puppeteer and Puppet sides, restore/rollback, reconnect and cleanup paths.
3. Check known traps in [../KNOWN-PITFALLS.md](../KNOWN-PITFALLS.md): stale docs, bundle order/dependency order, catalogue drift, storage schema handling, packet sender identity, hook ownership/priorities, lent state not restored, removed features being reintroduced, Node mocks versus live game.
4. Verify the cause in source with line references before editing. If the bug is only visible in live Bondage Club, say so and model the behaviour with mocks where possible; do not claim live reproduction.

## 3. Fix at the owning layer

- Minimal targeted change; no opportunistic refactor or related cleanup beyond the request.
- Preserve contract: strict validation, fail-closed behaviour, authorization in engine/session/executor, additive storage, `PUPPET/1` identity, owned hooks with cleanup, shared tokens/layers, bundle laziness.
- Fix the shared helper/model if the defect is shared; do not patch each caller separately.
- If the failure is a stale document or map, correct the document at the source of truth instead of adding a second copy.

## 4. Verify

1. Confirm the new/extended regression test fails before the fix (when practical) and passes after.
2. Run the affected test file(s), then the broader relevant group (e.g., engine/session/protocol; persistence/migration; ControlState/ControlPersistence/ControlSync/FeatureRegression; loader/build).
3. For source changes run `npm run build:bundles`, `git diff --exit-code -- dist` and the required full `npm test`.
4. Check cleanup and edge cases: disable/clear, unmount, reconnect, release/Safeword/transfer, invalid/replayed input, missing capability.
5. Update the checkpoint and docs/maps if the root cause changed understanding (add a pitfall to [../KNOWN-PITFALLS.md](../KNOWN-PITFALLS.md) only when verified and useful).

## 5. Report

- State the root cause with `file:line`, the fix, exact tests/commands run and results.
- State what remains **NOT TESTED** (live Bondage Club/browser/two-account) and any residual risk.

## Completion criteria

- Root cause is identified in source (not just a symptom patched), the fix is minimal and in the owning layer.
- A regression test covers the failure; focused checks, build, dist check and required suite pass.
- Report distinguishes evidence levels and does not claim live verification without observation.
