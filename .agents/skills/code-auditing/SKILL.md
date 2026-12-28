---
name: code-auditing
description: "Use for an independent read-only review of a finished change: verify the actual diff and evidence against the request, architecture, compatibility, performance, lifecycle, security and scope; report concrete findings with file and line references."
metadata:
  category: quality
---

# Code auditing and independent review

## When to use

- Before declaring a substantial change complete, before merging to `main`, or whenever the user/lead asks for a review.
- You did not implement the change (or you are reviewing your own change with a fresh, sceptical pass as the lead's quality gate).

## Inputs to read

- The exact request and scope; `AGENTS.md`; relevant `AI/` maps and `AI/KNOWN-PITFALLS.md`; `AI/workflows/independent-review.md`.
- `git status --short`, `git diff` (working tree and `main...HEAD`), `git log --oneline -5`.
- The actual changed source files and their tests, plus callers/consumers of changed interfaces. Do not rely on worker reports or commit messages alone.

## Method

1. **Spec coverage:** list each requested item/constraint and point to the exact file and line that satisfies it, or mark it missing.
2. **Correctness:** trace the changed paths end to end (UI/mini → command → transport/session → executor → persistence → response/presence). Look for broken edge cases, stale revisions, duplicate operation IDs, rollback gaps, missing cleanup and unhandled failures.
3. **Existing behaviour:** compare with analogous features and tests; confirm no removed or guarded behaviour is reintroduced (Safemode, old profile/Synchronisation UI, Perception `both`, Attention Spotlight/Key Confusion/Input Delay, standalone Echo receiver addon).
4. **Architecture and constraints:** bundle placement/order in `scripts/build-config.js`, catalogue metadata in `Core/Control-Catalogue.js`, engine/session authority, schema-3 additive storage, envelope-derived sender identity, one Mod SDK registration, owned hooks with cleanup, shared design tokens and `Core/Layers.js` priorities.
5. **Performance:** no new idle timers/observers/listeners/polls/scans; bounded caches/pools; incremental DOM; cleanup on disable/unmount/hidden; required-startup bundle size impact checked in `dist/manifest.json` (or justified).
6. **Compatibility and security:** capability probes/fail-closed states, BC/BCX/BC+ chaining, Echo shared group for Puppet Size, strict input validation, no `innerHTML` for player text, privacy-safe logs/health, no version-concept confusion or Stable repo edits.
7. **Verification evidence:** inspect the actual test files changed/added, check new tests are registered in `package.json`, and check claimed command results (run the focused check yourself when feasible). Distinguish source inspection, static checks, Node VM tests, build and live runtime. Live Bondage Club/BCX/BC+/Echo/browser behaviour is **NOT TESTED** unless observed live.
8. **Scope and hygiene:** only authorised files changed; no generated `dist/` hand edits; no `package.json` changes unless required; no unrelated refactor; no temp files, secrets or `.freebuff` edits; docs/maps updated where architecture changed.

## Reporting format

- **Verdict:** ready / ready with fixes / not ready.
- **Findings** by severity (Blocker, Major, Minor, Nit), each with `path:line`, what is wrong, why it matters and a concrete fix.
- **Evidence:** commands run and outcomes; what you could not verify (say **NOT TESTED**).
- **Scores (optional):** SPEC / DESIGN / CORRECTNESS / QUALITY out of 10 with one-line justification.
- Do not edit files you review unless the lead explicitly reassigns ownership after the report. Never claim a check passed if you did not run it.

## Common mistakes

- Accepting a summary that says "tests pass" without checking the diff, test registration or command evidence.
- Missing generated-file drift, version bumps, catalogue/workspace mismatch, stale docs counts, or non-additive storage changes.
- Focusing only on style and missing an authorization boundary, cleanup leak, or broken cleanup path.
- Treating Node VM mocks as proof of live game compatibility.
- Suggesting a broad rewrite where a targeted fix is enough; do not reopen settled ADRs without new evidence.

## Completion criteria

- Every finding has evidence and a concrete resolution; required fixes are re-checked after they are made.
- The review clearly separates verified facts from unverified/live items and gives an honest go/no-go verdict.
