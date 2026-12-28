# Workflow — Task investigation

Goal: understand the real problem and the smallest safe change before editing. Investigate intelligently; read only what the task needs.

## 1. Orient (2 minutes)

1. Read [../../AGENTS.md](../../AGENTS.md), [../CURRENT-STATE.md](../CURRENT-STATE.md) and any active checkpoint in [../TASK-HANDOFF.md](../TASK-HANDOFF.md).
2. Record Git state: `git branch --show-current`, `git status --short`, `git log --oneline -5`. Note existing uncommitted changes and never discard them. Confirm you are in `AliciaxxBC/Puppet-Client-DEV` (`git remote -v`).
3. Read only the task-relevant maps: [../FEATURE-MAP.md](../FEATURE-MAP.md), [../ARCHITECTURE.md](../ARCHITECTURE.md), [../DEPENDENCY-MAP.md](../DEPENDENCY-MAP.md), [../COMPATIBILITY-MATRIX.md](../COMPATIBILITY-MATRIX.md), [../KNOWN-PITFALLS.md](../KNOWN-PITFALLS.md).

## 2. Locate the code

1. Start with the maps: control ids in `Core/Control-Catalogue.js`, bundle/module order in `scripts/build-config.js`, feature rows in [../FEATURE-MAP.md](../FEATURE-MAP.md).
2. Use `code_search` for symbols, command ids, packet types, DOM ids and error strings; use `glob` for files and `read_files` for narrow line ranges. Avoid `grep`/`cat`/`ls` dumps and avoid reading whole large files.
3. Follow the real call chain: entry (panel/control/mini/loader/executor hook) → command/packet → validation/authorization → state/storage → effect → response/presence → cleanup.
4. Confirm facts in source: exported `window` globals, `registerModule`/`registerControl` calls, hook names/priorities, storage keys, UI mount/cleanup. Existing docs and history (`AI_STATE.txt`, `PROGRESS.md`, old task sections) can be stale; source + `package.json` + `dist/manifest.json` win.

## 3. Define the smallest safe solution

- Write down the owning files/layers, required interfaces, state/storage/protocol touchpoints and cleanup paths.
- Reuse existing systems: control-state/storage, Compat hooks, `Core/Layers.js`, shared models (`Features/*-Shared.js`), design tokens, mini bus. Do not add a duplicate system.
- Identify who owns shared files (`package.json`, `scripts/build-config.js`, `dist/`, `AGENTS.md`, `AI_STATE.txt`, `PROGRESS.md`, shared docs) — the lead, unless delegated.
- Note compatibility constraints: version concepts, additive schema 3, `PUPPET/1` envelope identity, single Mod SDK registration, bundle laziness and order, Stable repo off-limits.

## 4. Classify risk and choose verification

| Risk | Examples | Verification |
|---|---|---|
| Low | docs, skill text, comments, small UI copy | `node scripts/check-ai-infra.js` (docs) or targeted syntax/UI test; diff inspection |
| Medium | one control/executor/shared model | focused feature tests + `ControlState`, `ControlPersistence`, `ControlSync`, `FeatureRegression`; `npm run build:bundles`; `git diff --exit-code -- dist`; full `npm test` if shared code changed |
| High | loader/manifest, build config, engine/session/protocol/storage, hooks, security boundaries | focused suites (`Loader`/`Build`/`Bond-Engine`/`Session-Reconcile`/`Protocol`/`Connectivity`/`Persistence`/`Migration`), full `npm test`, build + dist check, independent audit |

See the `testing` skill (`.agents/skills/testing/SKILL.md`) for the full change-to-test map.

## 5. Record and proceed

- For multi-step tasks, start the checkpoint in [../TASK-HANDOFF.md](../TASK-HANDOFF.md) (objective, status, files, next action).
- State the plan in one sentence, then implement via [feature-implementation.md](feature-implementation.md) or [bug-investigation.md](bug-investigation.md).
- Stop and ask the user only when a required fact cannot be found in the repository and guessing would be unsafe.

## Completion criteria

- You can name the exact files, layers, interfaces, tests and risks for the change, and the chosen verification matches the risk.
- No edits happen before the repository state and owning code are understood.
