# Workflow — Independent review

Goal: an independent reviewer (not the implementer) checks the actual finished work against the request and the project's quality gate, and gives an evidence-based verdict.

## Who and how

- Use `freebuff-auditor` (read-only) or a reviewer who did not implement the change. It reads the repository and may run read-only commands/checks; it does not edit files unless the lead reassigns ownership after the report.
- Review the **actual diff and source**, not worker summaries or commit messages. Read `git diff main...HEAD`, `git status --short`, the changed tests and their outputs/evidence.
- Read the request, [../../AGENTS.md](../../AGENTS.md), the relevant `AI/` maps and [../KNOWN-PITFALLS.md](../KNOWN-PITFALLS.md).

## Quality gate checklist

1. **Request solved:** every requested item and constraint is present; nothing extra or out of scope.
2. **Existing behaviour preserved:** analogous features and tests still hold; no removed/guarded feature reintroduced.
3. **Architecture fit:** correct layer, bundle placement/order in `scripts/build-config.js`, catalogue metadata, engine/session authority, one Mod SDK registration, owned hooks, central layers/tokens.
4. **Unintended side effects:** check callers/consumers, restore/rollback, reconnect/release/Safeword/transfer paths, mini vs workspace sync, other players' view.
5. **Performance:** no new idle timers/observers/listeners/polls/scans; cleanup on disable/unmount/hidden; bounded caches; lazy bundles and reported startup delta; measurements only where claimed.
6. **Compatibility:** capability probes and fail-closed states; BC/BCX/BC+ chaining; Echo shared group for Puppet Size; loader/manifest rules; separate version concepts.
7. **Lifecycle and cleanup:** every hook, command, timer, listener, observer, style, DOM node and presence entry removed on disable/clear/unmount/reconnect/stop.
8. **Security:** sender identity from envelope, strict payload/range validation, authorization in engine/session/executor, additive storage schema 3, privacy-safe logs/health, `textContent` only, no secrets.
9. **Tests/build:** new tests exist and are registered in `package.json`; focused/full suite, build and `git diff --exit-code -- dist` evidence is real; live Bondage Club/BCX/BC+/Echo/browser behaviour marked **NOT TESTED** unless observed.
10. **Docs/maps/scope:** relevant `AI/` maps and `Documentation/` updated; `AI/CURRENT-STATE.md`/`PROGRESS.md` updated for substantial work; only authorised files changed; no hand-edited `dist/` or `.freebuff` edits.

## Report format

- **Verdict:** ready / ready with fixes / not ready.
- **Findings:** Blocker / Major / Minor / Nit, each with `path:line`, the problem, impact and a concrete fix.
- **Evidence:** commands run and outcomes; what could not be checked (**NOT TESTED**).
- **Scores (optional):** SPEC / DESIGN / CORRECTNESS / QUALITY (0–10) with one-line justification.
- Do not edit during review; do not claim checks you did not run.

## After the report

- The lead decides which findings are worth fixing, makes the fixes itself (or assigns them), re-runs the affected check, and records the resolution.
- Re-audit only if a new, separate review is requested; otherwise confirm the fixes against the findings.
