# Workflow — Release verification

Goal: ensure the DEV repository is safe, tested, consistent and correctly published. The Stable repository and its loader are always out of scope.

## 1. Confirm target and state

1. `git remote -v` → only `origin https://github.com/AliciaxxBC/Puppet-Client-DEV.git` (fetch/push). Stop if the target is not DEV.
2. `git branch --show-current` → task branch (never work directly on `main`).
3. `git status --short` → only intended changes; preserve any unrelated user changes. Never touch `.freebuff/project-id` or `.freebuff/.gitignore`.
4. `git log --oneline -5` and `git fetch origin`; confirm `main` and `origin/main` relationship. Do not reset or force-push.

## 2. Confirm version and build facts from source

Read `package.json`, `dist/manifest.json`, `scripts/build-config.js` and `Puppet-Client-DEV.user.js`; never trust old prose. Current verified values are in [../CURRENT-STATE.md](../CURRENT-STATE.md) and [../COMPATIBILITY-MATRIX.md](../COMPATIBILITY-MATRIX.md): app/userscript `0.40.0`, DEV loader `0.23.0`, manifest v2, `minLoaderVersion` `0.22.0`, runtime contract `1`, protocol `PUPPET/1`, storage schema `3`, 21 bundles (3 required startup + branding + 17 controls). Ordinary feature/control releases do not bump loader or `minLoaderVersion`; check whether the task genuinely changed versions.

## 3. Run the checks

For source, build, loader or dependency changes:

```bash
npm run build:bundles
git diff --exit-code -- dist
npm test
node --check Puppet-Client-DEV.user.js
node scripts/check-ai-infra.js
```

For docs/AI-infrastructure-only changes (no app code, bundles, loader or package changes):

```bash
node scripts/check-ai-infra.js
git diff --name-only main...HEAD
git diff --stat main...HEAD
```

Confirm no application files (`Core/`, `UI/`, `Features/`, `Tests/`, `scripts/build-config.js`, `Puppet-Client-DEV.user.js`, `Puppet-Client.user.js`, `package.json`, `dist/`) changed. CI (`.github/workflows/bond-engine.yml`) rebuilds, checks `git diff --exit-code -- dist` and runs `npm test` on every push. Full checklist: [../../Documentation/RELEASE-PROCEDURE.md](../../Documentation/RELEASE-PROCEDURE.md).

## 4. Review and document

- Inspect the complete `git diff` for correctness, scope, no temporary files, no secrets, no unrelated refactors.
- Ensure docs/maps are updated: affected `AI/` maps, [../CURRENT-STATE.md](../CURRENT-STATE.md), concise entry in `PROGRESS.md`, and `AI_STATE.txt` only when architecture/state/guidance changed.
- For substantial work, complete [independent-review.md](independent-review.md) and fix all valid findings; live Bondage Club/BCX/BC+/Echo/browser checks are reported **NOT TESTED** unless actually observed.

## 5. Commit, merge, push, verify

1. Stage only intended files; commit with a clear message (include the repository's required attribution footer when committing as Freebuff).
2. Merge the task branch into `main`; re-run build, dist check and tests after any conflict resolution. Never force-push or rewrite history.
3. Push `main` to `origin` (standing approval applies only to fully tested, completed substantial work). If auth/permission/conflict blocks the push, stop and report the exact blocker — do not claim success.
4. Verify remote: `git ls-remote origin refs/heads/main` equals local `git rev-parse HEAD`; `git status --short` clean.
5. When a real app release was published, verify the raw DEV files from that exact commit: `Puppet-Client-DEV.user.js`, `dist/manifest.json`, all 21 bundles and `dist/puppetlogo.png`; compare bytes/SHA-256 with the commit and manifest; confirm `buildId` is the first 16 hex characters of SHA-256 over ordered `path:sha256` lines (bundles then `asset:` lines); confirm manifest `version` matches `package.json` and URLs still target DEV `main`.
6. Report branch, commit hash, push result, remote verification, whether `main` changed, exact checks run and any remaining live **NOT TESTED** items.

## Rollback

Revert the bad commit on `main` (auditable) or publish a corrective release with rebuilt `dist/`; keep account data and storage schema intact; re-run build/tests/publish verification. Never force-push.
