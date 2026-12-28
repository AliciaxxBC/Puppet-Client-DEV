# Workflow — Super-Swarm execution

Goal: finish substantial work faster with real parallel agents while keeping one owner per file, a coherent design and verified integration. Never simulate parallelism.

## 1. Freebuff capabilities (verified)

- Launch workers with the native `spawn_agents` tool.
- Agent types: `freebuff-projects-subagent` (implementation specialist with full workspace tools), `researcher-web` (web research), `freebuff-auditor` (independent read-only audit).
- Up to **6 agents per call**; up to **20 code subagents running concurrently** with Projects access. Code subagents are not available in Plan mode or on sponsored runs.
- Workers cannot spawn agents. All workers share **one working tree** (no isolated worktrees or per-agent branches).
- Workers only report to the lead; there is no worker-to-worker channel. The lead relays decisions and integrates.
- If subagents are unavailable, run the same plan sequentially with the lead doing each package and say so plainly in the report. Do not fake agent activity.

## 2. Lead: design before spawning

1. Do Phase A/B yourself: read [task-investigation.md](task-investigation.md), establish repository state, the real architecture and the shared contracts (paths, function signatures, data shapes, skills/format rules).
2. Split the task into **independent work packages** with disjoint file ownership. If two packages need the same file, redesign the split or keep that file for the lead. Typical packages: core/architecture analysis, feature/executor implementation, UI/mini implementation, tests, documentation/maps, read-only audit.
3. Keep shared chokepoints with the lead unless one owner is explicitly assigned for the round: `package.json`, `scripts/build-config.js`, `Puppet-Client-DEV.user.js`, `dist/`, `AGENTS.md`, `AI_STATE.txt`, `PROGRESS.md`, shared docs.
4. Write the shared contract down (interfaces, naming, versions, test commands, report format) so workers do not guess.
5. Logical specialist roles (combine on a small team, never exceed real concurrency): architecture/repository analysis; feature implementation; UI/interaction; performance; compatibility/multiplayer; testing/regression; security/auditing; integration/documentation.

## 3. Worker prompt template

Include in every spawn prompt:

- Repository, branch and the exact owned files (create/edit) and files that are forbidden.
- Objective and acceptance criteria; relevant architecture/contracts and map/skill references.
- Project rules: zero new dependencies, no hand-edited `dist/`, strict payloads, fail-closed, owned hooks with cleanup, additive schema 3, `PUPPET/1` envelope identity, Stable repo off-limits.
- Whether the worker may edit (implementation) or is read-only (auditor/researcher).
- Verification it may run (focused checks; do not race on `npm run build:bundles` or full tests if the lead owns them) and the required report: status/summary, files changed, exact commands and outcomes, tests (passed/failed/not run/blocked), unresolved risks, anything not done.
- Git: workers have no Git write permission. They must not run `git add`, `commit`, `checkout`, `switch`, `merge`, `push` or `stash`; the lead alone commits, merges and pushes. After workers return, the lead verifies `git status`, `git log --oneline -5` and changed-file ownership.
- Tell it it gets the conversation as of spawn time and must not touch files owned by others.

## 4. Execute in waves

1. Launch all independent packages together in one call (max 6). For more than 6 packages, run a first group of six then a second wave for the remaining independent work; do not launch dependent work before its dependency finishes.
2. While workers run, the lead can do its own package (entry docs, integration, validation scripts) but must not edit worker-owned files.
3. When a worker reports, the lead reads the actual diff and checks it against the contract; relay only the information another worker needs. Wait for every worker before integrating.
4. If a worker is blocked or produces conflicting output, fix it in the lead or launch a focused follow-up package; never overwrite unreviewed worker work silently.

## 5. Integrate and verify

1. First verify no worker committed, merged or switched branches (`git branch --show-current`, `git status`, `git log --oneline -5`). Then inspect the complete diff (`git diff main...HEAD`); check imports, globals, registrations, bundle order, feature wiring, docs/maps and that only owned files changed.
2. Run the lead-owned checks yourself: `npm run build:bundles`, `git diff --exit-code -- dist`, focused tests, full `npm test` (when source changed), `node scripts/check-ai-infra.js` (when AI docs changed).
3. For substantial work launch **one independent read-only `freebuff-auditor`** (or reviewer who did not implement) with [independent-review.md](independent-review.md); read its report, make each fix worth making yourself, and re-check.
4. Update docs/maps/handoff, clear the checkpoint, commit on the task branch, merge to `main` and push per [release-verification.md](release-verification.md).

## 6. Speed and context rules

- Investigate with searches and maps, not whole-directory reads. Each worker gets only the context it needs.
- Prefer concrete deterministic checks over repeated broad suites; reuse existing shared models/systems instead of re-implementing.
- Keep checkpoints short (see [../TASK-HANDOFF.md](../TASK-HANDOFF.md)); do not duplicate the same facts across documents.
- Honest reporting: list real agents and their responsibilities; never invent agent activity or results.
