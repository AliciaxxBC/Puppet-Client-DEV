---
name: release-management
description: "Use when preparing, verifying, committing, merging or publishing Puppet Client DEV changes: Git safety, separate version concepts, build and dist checks, release checklist, main push verification and rollback."
metadata:
  category: workflow
---

# Release management

## When to use

- Committing, merging or pushing work, preparing a release, or checking version/build consistency.
- Any Git operation in `AliciaxxBC/Puppet-Client-DEV`.

## Git safety rules

- Repository target is only `AliciaxxBC/Puppet-Client-DEV` (`origin` points there). The Stable repository `AliciaxxBC/Puppet-Client` and root `Puppet-Client.user.js` are strictly off-limits.
- Never work directly on `main`: create a dedicated task branch from the appropriate starting point (usually latest `main`), then merge into `main` when complete and tested.
- At task start record `git branch --show-current`, `git status --short`, `git log --oneline -5` and any existing uncommitted user changes. Never discard, overwrite or commit unrelated user changes.
- Never run destructive commands (`git reset --hard`, `git clean`, force-push, history rewrite). Preserve existing branches and stashes.
- Never edit or commit `.freebuff/project-id` or `.freebuff/.gitignore`.
- Standing approval exists for automatic deployment only for fully tested, completed substantial work: after integration, full `npm test`, production build and dist check, independent review, fixes and documentation updates, commit the intended changes, merge the task branch into `main` and push `main`. Never push incomplete, untested or broken work. If any blocker prevents a safe push, stop and report the exact issue.

## Version concepts (never conflate)

| Concept | Current value | Owner |
|---|---|---|
| App / package / userscript `@version` | `0.40.0` | `package.json`, `Puppet-Client-DEV.user.js` header, manifest `version` |
| DEV loader | `0.23.0` | `LOADER_VERSION` in `Puppet-Client-DEV.user.js` |
| Manifest format / `minLoaderVersion` | `2` / `0.22.0` | `scripts/build-config.js`, loader |
| Runtime contract | `1` | build/loader/health |
| Protocol | `PUPPET/1` message version `1` | Transport/Session |
| Storage schema | `3` | `Core/Storage.js` |
| Mod SDK identity / vendored SDK | `1.31.0` / `1.2.0` | `Core/Mod-SDK.js`, `Core/Vendor-Mod-SDK.js` |

Ordinary features and control-bundle changes do not bump the loader or `minLoaderVersion` (loader 0.23.0 reads optional bundles from the validated manifest). Loader changes require editing the loader, bumping `@version`/`LOADER_VERSION`/package version together and updating `Tests/Loader.test.js`. Always verify current values in source/manifest before a release.

## Pre-commit verification

```bash
npm run build:bundles          # regenerate dist bundles + manifest from source
git diff --exit-code -- dist   # committed dist must match source (CI check)
npm test                       # full 93-file suite (current counts in AI/CURRENT-STATE.md)
node --check Puppet-Client-DEV.user.js
node scripts/check-ai-infra.js # when AI docs/skills/AGENTS.md changed
git status --short
git diff --stat main...HEAD
git log --oneline main..HEAD
```

Docs-only changes in `AI/`, `.agents/` or `AGENTS.md` do not require `npm run build:bundles` or the full suite; run `node scripts/check-ai-infra.js`, inspect the diff and confirm `dist/`, `package.json`, app code and loader are untouched. See `Documentation/RELEASE-PROCEDURE.md` for the full checklist (manifest fields, 21 bundles, hashes, build ID, QA record, live checks).

## Commit, merge and publish

1. Review the complete `git diff main...HEAD` and `git status`; ensure only intended files, no unrelated user changes, no temporary files, no Stable files.
2. Stage only intended files; use a clear descriptive commit message; follow the repository's required attribution footer when committing as Freebuff.
3. Merge the task branch into `main` (no rebase of shared history, no force-push), resolving conflicts carefully; re-run build, dist check and full tests after conflict resolution.
4. Push `main` to `origin`; verify with `git ls-remote origin refs/heads/main` that remote `main` equals the local new commit (and the working tree is clean).
5. Verify published DEV files from that commit when asked/required: raw `Puppet-Client-DEV.user.js`, `dist/manifest.json`, all 21 bundles and `dist/puppetlogo.png`; compare bytes/SHA-256 with the commit and manifest; confirm `buildId` equals the first 16 hex characters of SHA-256 over ordered `path:sha256` lines (bundles then `asset:` lines); confirm manifest `version` matches `package.json`.
6. Report the branch, commit hash, push result, remote verification and whether `main` changed. If any step fails (tests, conflict, auth, permissions), stop and report the exact blocker.

## Rollback

- Keep account data intact; never change storage schema or delete data as a rollback step.
- Preserve the failing commit and record the failure category/error.
- Revert the bad commit on `main` (auditable) or publish a corrective release with rebuilt `dist/`.
- Re-run build, tests and published-file verification. Users get a corrected release on their next page load; loader-only defects reach users through the userscript manager's `@updateURL` update.

## Completion criteria

- All required checks pass with recorded results; only authorised changes are committed; `dist/` matches source and is never hand-edited.
- Task branch is merged to `main`, `main` is pushed to `origin` (unless blocked and reported), remote `main` is verified, and the final report states the exact commit and any live checks **NOT TESTED**.
