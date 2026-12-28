# 0008 — AI development infrastructure

**Status:** Accepted
**Date:** 2026-12-28

## Context

The repository is large and its history files (`AI_STATE.txt`, `PROGRESS.md`) had grown to hundreds of kilobytes. New Freebuff sessions spent effort rediscovering architecture, module order and test boundaries; parallel work needed clear ownership and a review gate; long tasks needed a compact way to survive context limits.

## Decision

- `AGENTS.md` is the concise central entry point for every agent: project identity, repository map, invariants, commands, delegation rules, skills, knowledge base, checkpoints, quality gate, Git safety and reporting.
- `.agents/skills/<name>/SKILL.md` provides ten on-demand specialist skills (architecture, feature-development, performance-engineering, ui-development, bc-compatibility, multiplayer, testing, security, code-auditing, release-management) discovered by Freebuff. They are loaded only for applicable tasks.
- `AI/` is the maintained knowledge base: `ARCHITECTURE.md`, `FEATURE-MAP.md`, `DEPENDENCY-MAP.md`, `CODING-STANDARDS.md`, `PERFORMANCE-RULES.md`, `COMPATIBILITY-MATRIX.md`, `KNOWN-PITFALLS.md`, `TASK-HANDOFF.md`, `CURRENT-STATE.md`, `TOOLING.md`, `DECISIONS/` ADRs and `workflows/` procedures.
- `AI/CURRENT-STATE.md` is the short current snapshot. `AI/TASK-HANDOFF.md` holds the active checkpoint. `PROGRESS.md` and `AI_STATE.txt` remain detailed historical records and are not to be duplicated or expanded unnecessarily.
- `scripts/check-ai-infra.js` is a zero-dependency Node validator for skill frontmatter/names, required files, links/paths, control ids and documentation budgets.
- No new runtime dependency, external service, MCP server or application change is part of this infrastructure. It adds no runtime overhead.

## Consequences

- Source code and generated manifest stay authoritative; maps are updated when architecture changes.
- Never simulate parallel agents; when subagents are available, the lead launches independent work packages concurrently with exclusive file ownership and an independent read-only audit for substantial changes.
- Detailed historical entries stay in `PROGRESS.md`; keeping the knowledge base concise is a standing maintenance rule. Application code, UI, bundles, loader and `package.json` are unaffected by the infrastructure itself.

## Sources

- [AGENTS.md](../../AGENTS.md)
- [AI/ARCHITECTURE.md](../ARCHITECTURE.md)
- [AI/TASK-HANDOFF.md](../TASK-HANDOFF.md)
- [AI/workflows/swarm-execution.md](../workflows/swarm-execution.md)
- [scripts/check-ai-infra.js](../../scripts/check-ai-infra.js)
