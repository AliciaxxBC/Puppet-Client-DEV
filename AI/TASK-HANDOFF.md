# Task checkpoints and handoff

Use a checkpoint for substantial or multi-step tasks so work can survive context limits, new chats, interruptions and agent replacement. The checkpoint is a short working record, not a second history file.

## Current checkpoint

None. Task 61 (AI development infrastructure and follow-up fixes) is complete; no task is in progress.

## When to use

- Start a checkpoint for any task that needs more than one phase, several files or several agents.
- Update it at milestones, before the context window fills, before a handoff to another agent or chat, and when blocked.
- Keep the checkpoint to about 60 lines or fewer. Replace the current checkpoint; do not append history.
- Clear the checkpoint when the task is complete. Put the final result in `AI/CURRENT-STATE.md` (short) and `PROGRESS.md` (detailed history).

## Checkpoint template

```text
Objective:            Original request and scope, including what is out of scope.
Status:               in progress | blocked | awaiting review | ready to merge | complete
Work completed:       Finished items with exact file paths and evidence.
Files changed:        Created/modified paths (note uncommitted state).
Discoveries:          Source facts, constraints, stale-doc corrections.
Decisions:            Choices made and why; link to AI/DECISIONS/ if architectural.
Outstanding tasks:    Remaining work in order, with owners if delegated.
Known blockers:       Failures, missing access, open questions.
Next action:         Single best next step for the resuming agent.
Verification:         Commands run and results; what is still NOT TESTED.
Evidence level:       source inspection | static analysis | tests | build | live runtime
```

## Resume procedure

1. Read `AGENTS.md`, `AI/CURRENT-STATE.md` and the current checkpoint in this file.
2. Check the real Git state (`git branch --show-current`, `git status --short`, `git log --oneline -5`). Never assume the tree matches the checkpoint.
3. Re-read the source files named in the checkpoint before changing them. Confirm or correct facts; do not trust old summaries over source.
4. Do not repeat work marked completed with passing evidence unless the current tree contradicts it.
5. Continue from "Next action", then update the checkpoint at the next milestone.
6. When done, clear this checkpoint; update `AI/CURRENT-STATE.md`, `PROGRESS.md`, `AI_STATE.txt` (if architecture/state/guidance changed) and affected `AI/` maps.

## Preventing stale knowledge

- Source code, `package.json` and `dist/manifest.json` are authoritative over every document.
- When architecture, module order, bundles, storage schema, protocol or hooks change, update the relevant `AI/` map in the same change.
- Do not copy facts into several documents. Link to the owning file instead.
- Detailed task history stays in `PROGRESS.md` and `AI_STATE.txt`. Keep the current snapshot in `AI/CURRENT-STATE.md` short and verified.
