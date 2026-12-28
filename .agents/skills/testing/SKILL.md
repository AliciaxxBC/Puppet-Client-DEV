---
name: testing
description: "Use when choosing and running verification for a change: maps changed files to the lightest useful tests, build and dist checks, syntax checks and the AI infrastructure validator, and keeps evidence honest about Node mocks versus live Bondage Club."
metadata:
  category: quality
---

# Testing and verification

## When to use

- Before and after any code, build, loader, configuration or AI-infrastructure change.
- When deciding which checks are enough and how to report the evidence.

## Commands (verified)

| Purpose | Command |
|---|---|
| Full test suite (93 files, `node --test`) | `npm test` |
| One or more focused test files | `node --test Tests/<Name>.test.js` |
| Bond engine only | `npm run test:bond-engine` |
| UI panel only | `npm run test:ui` |
| Regenerate bundles + manifest | `npm run build:bundles` |
| CI staleness check | `git diff --exit-code -- dist` |
| Syntax check a JS file | `node --check <file>` |
| Node VM benchmark | `npm run benchmark` |
| AI docs/skills drift check | `node scripts/check-ai-infra.js` |

There is no lint or typecheck script. New test files must be added to the `test` script in `package.json` (lead-owned in multi-agent work) or `npm test` will not run them.

## Select the lightest verification that gives confidence

| Change scope | Minimum focused checks | Then run |
|---|---|---|
| AI docs, `AGENTS.md`, skills, workflows | `node scripts/check-ai-infra.js`; inspect diff | No full suite needed for pure docs; confirm `git diff --name-only` touches only allowed files |
| One control workspace UI | its UI/feature test, e.g. `node --test Tests/PuppetSizeUI.test.js` | `npm run build:bundles`, `git diff --exit-code -- dist`, relevant feature tests |
| Executor or shared model | executor + shared-model tests, plus `ControlState`, `ControlPersistence`, `ControlSync`, `FeatureRegression` | `npm run build:bundles`, full `npm test`, dist check |
| Control/state/persistence core | `ControlState`, `ControlPersistence`, `ControlSync`, `Persistence`, `ActiveWorkspace` | full `npm test`, build, dist check |
| Engine, session or protocol | `Bond-Engine`, `Session-Reconcile`, `Protocol`, `Connectivity`, relevant permission suites | full `npm test`, build, dist check |
| Storage or migration | `Persistence`, `Migration`, `StorageCoalesce`, `ControlPersistence` | full `npm test`, build, dist check |
| Loader or manifest rules | `Loader`, `Build`, `Branding` | `npm run build:bundles`, `npm test`, `node --check Puppet-Client-DEV.user.js`, dist check |
| Build config, bundle order, modules | `Build`, `FeatureInstaller`, affected feature suite | `npm run build:bundles`, full `npm test`, dist check |
| Performance-sensitive path | relevant `Tests/*Performance*.test.js`, `PerformanceOptimisation`, `PerformanceQA` | `npm run benchmark` only if measured paths changed; build + dist check |
| Hooks or game compatibility | `ModSDK-Integration`, `Compatibility`, `Contracts`, feature hook tests | focused feature tests, full `npm test` |

For a bug fix, add or extend a regression test that fails before the fix when practical. Never weaken, skip or delete assertions to pass.

## Evidence levels (report honestly)

1. **Source inspection** — you read the code.
2. **Static analysis / syntax** — `node --check`, validator, diff review.
3. **Automated tests** — Node `node:test` + `node:vm` with mocked DOM/game/SDK/network.
4. **Build** — `npm run build:bundles`, manifest bytes/hashes, `git diff --exit-code -- dist`.
5. **Live runtime** — actually observed in Bondage Club, BCX/BC+/Echo or a real browser/userscript manager.

Only level 5 verifies live game behaviour. Node VM tests, mocked transports, builds and harnesses are not live verification. Report live Bondage Club, browser layout, CSP, CacheStorage, real two-account flows and addon coexistence as **NOT TESTED** unless actually observed. State what you ran and what you did not run.

## Rules and common mistakes

- Do not run the full suite, full benchmark or browser checks for a routine docs or single-line change; match the check to the risk.
- Do not claim a test passed without the exact command and its exit status. Keep exit codes when checking output.
- Do not assume all tests auto-run; check `package.json` `scripts.test`.
- Tests must stay deterministic and offline (fake timers where timing matters). Do not add network calls or real delays.
- Prefer concrete behaviour assertions over large snapshot dumps. Loader changes need mocked-browser/integrity coverage in `Tests/Loader.test.js`; build changes need `Tests/Build.test.js`.
- Keep `dist/` untouched in Git until the final build; never hand-edit generated files.
- Live verification limits and required live checks: `Documentation/LIVE-VERIFICATION.md`.

## Completion criteria

- Focused checks, relevant build/dist check and required full suite have run and passed (or the failure is reported with its cause).
- New behaviour has a focused test; new test files are wired into `package.json`.
- The report lists exact commands, results, evidence level, and anything **NOT TESTED**.
