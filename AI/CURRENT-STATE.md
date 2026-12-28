# Current state

Concise verified snapshot. Source, `package.json` and `dist/manifest.json` win over this file. Update it after every substantial task; keep it short.

Last verified: 2026-12-28 (Task 61, AI development infrastructure, docs/tooling only).

## Repository and versions

| Item | Verified value | Source |
|---|---|---|
| Repository | `AliciaxxBC/Puppet-Client-DEV` (DEV only; Stable repo untouched) | Git remote `origin` |
| Application / userscript version | `0.40.0` | `package.json`, `dist/manifest.json` |
| DEV loader version | `0.23.0` | `Puppet-Client-DEV.user.js` |
| Stable loader in repo | `0.18.0`, untouched | `Puppet-Client.user.js` |
| Manifest format / minimum loader | `2` / `0.22.0` | `dist/manifest.json`, `scripts/build-config.js` |
| Runtime contract / protocol | `1` / `PUPPET/1` message version `1` | `dist/manifest.json`, `Core/Transport.js` |
| Storage schema | `3` | `Core/Storage.js` |
| Mod SDK identity | `PuppetClient` `1.31.0`; vendored SDK `1.2.0` | `Core/Mod-SDK.js`, `Core/Vendor-Mod-SDK.js` |
| Bundles | 21 bundles: bootstrap, runtime-1, runtime-2 required; branding + 17 `control-*` optional | `dist/manifest.json`, `scripts/build-config.js` |
| Bundle bytes | Required startup 914,510 (bootstrap 8,493; runtime-1 244,131; runtime-2 661,886); total bundles 1,392,014 | `dist/manifest.json` |
| Build ID | `d5c404c28b708378` | `dist/manifest.json` |
| Tests | 93 test files; 877 pass / 0 fail (Task 61 verification) | `package.json`, `PROGRESS.md` |
| Dependencies | zero runtime dependencies; `esbuild` dev dependency | `package.json` |
| Node | `>= 20` | `package.json` |

Task 61 (including follow-up fixes) changed documentation, skills, `scripts/check-ai-infra.js` and one CI validation step only. It did not change application source, UI, bundles, loader, dependencies or `package.json`; `dist/` stays at the Task 60 build (`d5c404c28b708378`, 21 bundles). Task 61 verification: `node scripts/check-ai-infra.js` passes (12 checks), `node --check scripts/check-ai-infra.js` passes, `npm run build:bundles` produces no `dist/` diff, and `npm test` passes 877 / 0 fail across 93 files. Independent `freebuff-auditor` review scored SPEC 9, DESIGN 8, CORRECTNESS 8, QUALITY 8 and its findings were fixed. See the Task 61 entry in `PROGRESS.md`.

## Common commands

- Full suite: `npm test`
- Focused: `node --test Tests/<Name>.test.js`, `npm run test:bond-engine`, `npm run test:ui`
- Build delivery bundles: `npm run build:bundles`
- Verify committed bundles match source: `git diff --exit-code -- dist`
- Benchmark: `npm run benchmark`
- AI infrastructure check: `node scripts/check-ai-infra.js`
- Syntax check: `node --check <file>`

## Current task and next action

Latest task: Task 61, AI development infrastructure (this knowledge base, skills, workflows, handoff system, validator). No application behaviour changed.

Active checkpoint: none (see `AI/TASK-HANDOFF.md`).

Next action: read `AGENTS.md`, this file, and the relevant skill and map for the task. Live Bondage Club verification remains **NOT TESTED** for all features.
