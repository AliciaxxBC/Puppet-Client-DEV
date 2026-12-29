# Current state

Concise verified snapshot. Source, `package.json` and `dist/manifest.json` win over this file. Update it after every substantial task; keep it short.

Last verified: 2026-12-29 (Task 64, Speech Presets linguistic translation engine and Baby preset).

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
| Bundle bytes | Required startup 941,236 (bootstrap 8,493; runtime-1 244,131; runtime-2 688,612); total bundles 1,429,672 | `dist/manifest.json` |
| Build ID | `491356407a4715fc` | `dist/manifest.json` |
| Tests | 94 test files; 897 pass / 0 fail (Task 64 verification) | `package.json`, `PROGRESS.md` |
| Dependencies | zero runtime dependencies; `esbuild` dev dependency | `package.json` |
| Node | `>= 20` | `package.json` |

Task 64 rebuilt Speech Presets in `Features/Speech-Rules.js` as seven dedicated deterministic linguistic translators (`baby`, `cat`, `dog`, `cow`, `wolf`, `fox`, `mouse`) with four intensities (`light`, `medium`, `strong`, `extreme`). Each preset owns phrase and word dictionaries, phonetic stages, expression/babble vocabulary, intensity budgets and idempotency markers; Baby is an independent implementation of the Littlish Club `alternativeBabyTalk` technique (no code copied; native `SpeechTransformBabyTalk()` is not called). A shared protected-token tokenizer preserves names, numbers, URLs, emails, identifiers, acronyms, Unicode, commands and punctuation; straight and curly-apostrophe contractions use the same word/phrase rules (curly apostrophes are kept in replacement output), all-caps dictionary words translate in upper case while unknown acronyms stay protected, and no replacement is applied recursively. Preview and outgoing chat share `isOrdinarySpeechChat`, so excluded chat types (commands, whispers, emotes, OOC, bracket syntax, hidden room content) are unchanged in both paths. Intensities increase dictionary coverage, phonetic transformation, expression frequency and repetition/elongation. Phrase results are marked fixed so later word/phonetic passes cannot overwrite them. Pipeline order is replacements → blocked-word check → shouting check → word/character limit checks → preset transformation, with the existing chat-length `maxLength` guard and Forced Speech rejection. Preview and outgoing chat call the same engine; preview sends nothing and mutates no settings. The existing Speech Controls workspace panel/mini uses dynamic `PRESET_ANIMALS` metadata (seven "Speech style" cards), and `Features/Active-Model.js` / `Features/Active-Actions.js` treat enabled presets as active and preserve the selection (including `baby`) when Speech Controls is disabled. No new module, bundle, control id, dependency, storage schema, protocol message or loader change. Task 64 verification: build `491356407a4715fc` (21 bundles; runtime-2 688,612 bytes, control-speech-controls 52,904 bytes, required startup 941,236 bytes, total 1,429,672 bytes); `npm test` 897 / 0 fail across 94 files; focused preset/rules/controls/active suites 80 / 0; `node scripts/check-ai-infra.js` passes; live Bondage Club/BCX/BC+/browser checks are **NOT TESTED**. Independent audit record and all audit fixes (natural leading exclamations, all-caps dictionary words, Cat vowel-only ny- phonetics, shared excluded-chat predicate, curly contractions) are in `PROGRESS.md`.

## Common commands

- Full suite: `npm test`
- Focused: `node --test Tests/<Name>.test.js`, `npm run test:bond-engine`, `npm run test:ui`
- Build delivery bundles: `npm run build:bundles`
- Verify committed bundles match source: `git diff --exit-code -- dist`
- Benchmark: `npm run benchmark`
- AI infrastructure check: `node scripts/check-ai-infra.js`
- Syntax check: `node --check <file>`

## Current task and next action

Latest task: Task 64, Speech Presets complete linguistic rebuild (Baby + six animal translators, four intensities, preview and integration).

Active checkpoint: none (see `AI/TASK-HANDOFF.md`).

Next action: read `AGENTS.md`, this file, and the relevant skill and map for the task. Live Bondage Club verification remains **NOT TESTED** for all features.
