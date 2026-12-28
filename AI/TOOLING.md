# Freebuff tooling and model use

What is actually supported in this project environment, and how to use it well. Do not invent tool names, configuration keys or model controls.

## Verified environment

- This workspace is a **local Windows session** (Git Bash shell, project path `C:\Users\mantr\Projects\Puppet-Client-DEV`). There is no separate Cloud workspace for this repository; `origin/main` matched local `main` at the start of Task 61.
- Project instructions come from root `AGENTS.md`. Freebuff Desktop keeps project instructions **off by default** until the user enables them in Settings. Mention "Follow AGENTS.md" in a task for reliability.
- Skills are files at `.agents/skills/<name>/SKILL.md` with YAML frontmatter. Project discovery checks `.agents/skills/` (highest priority) and `.claude/skills/`. Each skill loads on demand; it does not change the model and does not guarantee an outcome.
- The user invokes a skill by asking the agent to use it (for example, "use the `testing` skill"). No custom slash-command registry is part of this project; do not claim one exists.
- Skills supported metadata: `name` (required, 1-64 chars, lowercase letters/numbers/single hyphens, equals directory name), `description` (required, up to 1024 chars), optional `license`, `metadata` key-value pairs. This repository adds `metadata.category` for grouping only.

## Models

- The model is chosen by the user/session. Project files **cannot** select a model, switch models or remove usage limits. Guidance below is tactical, not control.
- Prefer stronger reasoning for architecture, security, protocol/storage changes, performance diagnosis and difficult bugs.
- Prefer direct, small edits for documentation, mechanical renames, checklists and simple fixes.
- If a task is hard but the current session shows signs of struggle, say so and recommend a stronger reasoning setting rather than guessing.
- Use parallel subagents only for genuinely independent work packages, never to look busy.

## Subagents (verified capabilities)

- Launch with Freebuff's native `spawn_agents` tool.
- Agent types available: `freebuff-projects-subagent` (implementation specialist in this workspace), `researcher-web` (web lookup), `freebuff-auditor` (independent read-only audit).
- Up to **6 agents per call**; up to **20 code subagents running concurrently** with Projects access.
- Code subagents are offered only with Projects access, not in Plan mode and not on sponsored runs. If unavailable, use a documented sequential workflow and state it; never simulate parallelism.
- All workers share one working tree. There are no isolated per-agent worktrees or branches.
- Workers cannot spawn more agents. The lead owns planning, delegation, integration, validation and the final report.
- Give every worker exclusive file ownership, explicit exclusions, relevant context and a report format. Read all reports before finishing.

See `AI/workflows/swarm-execution.md` for the full procedure.

## MCP and external services

- Use MCP only when a specific external capability materially improves the task. The supported project config location is `.agents/mcp.json`.
- This repository currently configures **no** MCP servers and uses no external services in the development loop. Do not add MCP servers, dependencies or services for novelty or without a concrete need and user approval.
- Prefer existing repository mechanisms: Node 20+ built-ins, local scripts, Git, GitHub Actions, and the existing `npm run` commands.

## Tool use and context efficiency

- Use `code_search`, `glob` and `read_files` instead of shell `grep`, `find`, `cat` or `ls`. Batch independent calls in one response.
- Start from `AGENTS.md`, `AI/FEATURE-MAP.md` and `AI/CURRENT-STATE.md`; then read only files on the call chain. Re-open key source before editing.
- Search first, read narrow ranges, follow actual imports/registrations and call sites. Avoid dumping whole files or entire directories into context.
- Use `write_file`/`str_replace` for edits; run terminal commands for builds, tests, Git and Node scripts.
- Use `search_history` / `read_thread_context` to recover earlier decisions instead of asking the user to repeat them.
- Use `load_tools` before using a feature group it returns; use app integrations only when the task needs them.
- Run the smallest check that gives confidence (`node --check`, a focused `node --test Tests/<Name>.test.js`, `npm run build:bundles` + `git diff --exit-code -- dist`, then `npm test` when the risk or rules require it). Do not equate more tests with better engineering.
- Keep responses short and evidence-based. Mark live Bondage Club behaviour **NOT TESTED** unless it was actually observed in the live game.
