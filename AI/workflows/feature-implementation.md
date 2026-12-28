# Workflow — Feature implementation

Goal: add or extend functionality through the existing Puppet Client architecture, with strict validation, lifecycle cleanup, tests and documentation.

## 1. Prepare

1. Follow [task-investigation.md](task-investigation.md); read [../CODING-STANDARDS.md](../CODING-STANDARDS.md), [../DEPENDENCY-MAP.md](../DEPENDENCY-MAP.md) and the relevant skill (`.agents/skills/feature-development/SKILL.md`, plus `ui-development`, `performance-engineering`, `bc-compatibility` or `multiplayer` as needed).
2. Read the closest existing control end to end: workspace in `Features/Controls/`, shared model in `Features/*-Shared.js`, executor in `Features/Executors/`, catalogue entry in `Core/Control-Catalogue.js`, bundle wiring in `scripts/build-config.js`, and its tests.
3. Confirm the branch: create a task branch from `main` (`git checkout -b <task-branch>`) unless the lead already created one. Never work directly on `main`.

## 2. Design the shared contract first

- Define command names, payload fields, strict ranges/caps, defaults, state shape, storage keys and preset fields before coding.
- Pure shared logic (validation, defaults, presets, planning, formatting) lives in `Features/<Name>-Shared.js` in `runtime-2`; UI and executor both reuse it.
- Decide bundle placement: control workspace in its lazy `Features/Controls/<Name>.js`; executor/shared modules in `runtime-2` only when executors or several controls need them. Do not grow required startup for an optional control.
- For new controls, update together: `Core/Control-Catalogue.js` metadata, `Features/Controls/<Name>.js` (matching id/title/description/keywords string-for-string), `CONTROL_BUNDLES` + `BUNDLES` in `scripts/build-config.js`, workspace `mini` definition, executor registration.
- Check Active workspace support (`Features/Active-Model.js`, `Active-Actions.js`, `Active-Sync.js`, `Tests/ActiveWorkspace.test.js`) when the feature has active state.
- Check state/persistence/revision path: Control-State + Storage schema 3 additions only if truly needed (additive, unknown fields preserved, newer schema rejected); otherwise reuse `controls`/settings records. Do not add a second store.

## 3. Implement

1. **Shared model:** strict `normalise`/`sanitise`, bounded JSON, reject invalid values, no DOM/network/timers/storage.
2. **Executor:** `PuppetClientPuppetFeatures.registerModule({ id, dependencies, register(puppet) { ... return cleanup; } })`. Validate payloads; register commands; apply to the game with capability checks; let the generic Puppet-Core control pipeline persist and acknowledge (rollback on failure); return cleanup that removes commands, hooks, timers, listeners, observers, styles and DOM.
3. **Control workspace:** `PuppetClientControlPanel.registerControl({ id, title, description, keywords, mini, mount })`; lazy mount, incremental DOM, shared `pc-*` tokens/classes, `textContent` only, accessible labels/focus, responsive and reduced-motion rules; `mini` mirrors the full workspace via the shared mini bus and event-driven commands.
4. **Hooks:** owned Mod SDK/Compat hooks only, installed only while active, chaining `next(args)` when passive; restore borrowed objects in `finally`; remove on disable/clear/unmount/reconnect/stop. Keep authorization in `Core/Bond-Engine.js`/`Core/Session.js`/executor, never GUI-only.
5. **Fail closed:** missing APIs/targets report `unsupported`/`degraded` with a reason; no fake success, no empty catches hiding errors.

## 4. Test and integrate

1. Add focused tests in `Tests/<Feature>.test.js` (and UI/performance tests if relevant). New test files must be added to `scripts.test` in `package.json` — the lead owns `package.json` in multi-agent work.
2. Run focused tests, then `npm run build:bundles`, `git diff --exit-code -- dist`, and full `npm test` for shared/executor changes.
3. Check the diff: no hand-edited `dist/`, no unrelated refactors, no version bumps unless required (ordinary features do not bump loader or `minLoaderVersion`).
4. Update the owning documentation: relevant `Documentation/*.md`, [../FEATURE-MAP.md](../FEATURE-MAP.md), [../DEPENDENCY-MAP.md](../DEPENDENCY-MAP.md), [../CURRENT-STATE.md](../CURRENT-STATE.md) and a concise entry in `PROGRESS.md` for substantial work.

## 5. Finish

- Update/clear the checkpoint in [../TASK-HANDOFF.md](../TASK-HANDOFF.md).
- For substantial work, run an independent audit ([independent-review.md](independent-review.md)) and fix all valid findings; then follow [release-verification.md](release-verification.md).

## Completion criteria

- The feature works through the real command path (workspace or mini → executor → persistence → response/presence) and cleans up completely.
- Validation, fail-closed behaviour and cleanup are covered by tests; build, dist check and required tests pass.
- Maps/docs are current; live Bondage Club behaviour is reported **NOT TESTED** unless observed.
