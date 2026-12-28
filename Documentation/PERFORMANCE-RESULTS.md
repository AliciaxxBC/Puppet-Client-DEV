# Performance results — Timed Blindness work (Task 12, historical)

> Task 29 (app 0.22.0) replaced the four-bundle layout with manifest v2, minified startup/per-control bundles, verified loader caching, lazy workspaces and further runtime tuning. See `Documentation/PERFORMANCE-OPTIMISATION.md` for the current before/after measurements. The Timed Blindness measurements below are retained as historical evidence.

All measurements use the local Node VM benchmark harness (`node scripts/benchmark.js <section>`) on Node `v26.15.1`, Windows x64, with mocked timers/game objects. They are not live Bondage Club browser measurements.

## Stage 1 — Startup and deferred UI bundle

Changes:
- Moved `Core/Branding.js` and the control workspaces from `runtime-1`/`runtime-3` startup loading into deferred `runtime-3`.
- Moved shared Speech rules, Text Overlay shared helpers and essential executors (`Speech-Controls`, `Words`, `Text-Overlay`) into `runtime-2` so Puppet-side execution and safety features are available immediately after the core startup bundles.
- Kept the manifest shape and allow-list unchanged. The new loader validates manifests as before, downloads only required bundles before startup, and exposes `PuppetClientRuntime.loadOptionalBundles()` for the manifest-listed optional bundle. The deferred download uses the same pinned commit, exact byte size, UTF-8 SHA-256, HTML check and isolated execution check as required bundles.
- Opening the full panel or the Control workspace requests the optional bundle once. Concurrent requests share one operation. Network failures can be retried; integrity/manifest/compatibility/execution failures fail closed and prompt a page reload instead of executing the bundle twice.
- Without branding loaded, the header and bubble show the `P` placeholder; when Branding executes, it fills the existing logo elements. **Historical note (Task 16):** a small eager `Core/Logo.js` real-logo data URI now loads in `runtime-1` before `Puppeteer-Core`, so the first minimised render shows the real logo while full Branding and control UIs remain deferred in `runtime-3`. The Stage 1 numbers below are retained as historical measurements and were not re-benchmarked for Task 16.

| Metric | Baseline | Stage 1 | Change |
|---|---:|---:|---:|
| Initial downloaded bytes | 2,048,349 | 623,004 | -1,425,345 (-69.6%) |
| Deferred bundle bytes | 0 | 1,428,559 | +1,428,559 (loaded on demand) |
| Total bundle bytes | 2,048,349 | 2,051,563 | +3,214 (+0.16%) |
| Required bundle cold parse worst | 28.96 ms | 0.11 ms | -28.85 ms |
| All-bundle cold parse worst (after optional load) | 28.96 ms | 28.66 ms | effectively unchanged |
| Required bundle warm parse median | 0.02 ms (all) | 0.01 ms (required) | measurement floor |

Bundle sizes after Stage 1:
- `dist/Puppet-Client.bootstrap.js`: 10,984 bytes
- `dist/Puppet-Client.runtime-1.js`: 299,293 bytes (no Branding asset)
- `dist/Puppet-Client.runtime-2.js`: 312,727 bytes (essential executors and shared rules)
- `dist/Puppet-Client.runtime-3.js`: 1,428,559 bytes (optional; Branding + control UIs)

Verification:
- Full test suite at Stage 1: 215 tests pass, 0 fail (including loader deferred-load, concurrent request, missing optional bundle, hash failure, execution failure and UI activation/branding tests).
- Production build succeeds and manifest hashes match generated bundles.
- Live Bondage Club/browser network timing remains unmeasured in this environment.

## Stage 2 — Adaptive room reconciliation

Changes:
- Each room scan reads `ChatRoomCharacter` once and caches the room identities/names for reconciliation priority, UI names and routing helpers. Repeated room reads per scan and per name lookup are removed.
- Polling remains the reliable fallback at 2 s when no game update hook is available.
- Historical Task 2 behavior (superseded by Task 49, which uses one owned Mod SDK hook): when the game exposes `ChatRoomCharacterUpdate`, it was wrapped once per active session (original arguments/return value preserved; duplicate event bursts debounce to one scan). While that hook is active, the stable polling fallback slows to 5 s because room updates arrive on the event.
- Hidden tabs reduce the fallback room scan to 15 s while keeping maintenance, journal retries and connection recovery timers unchanged. Returning to a visible tab runs an immediate safe scan/reconciliation and resets peer backoff.
- Session stop removes the timer and listeners and restores the original game hook only if it is still the active wrapper. A hook that another script later replaced cannot receive scans after stop.
- Online recovery, peer verification, request cooldown, retry/backoff, journal retry and all authenticated message handling are unchanged.

| Metric | Baseline | Stage 2 fallback (no hook) | Stage 2 with hook | Stage 2 hidden tab |
|---|---:|---:|---:|---:|
| Idle room-array reads per 120 s | 434 | 128 (-70.5%) | 56 (-87.1%) | 24 (-94.5%) |
| Saved-peer detection latency median | 800 ms | 800 ms (unchanged) | 40 ms | not measured |
| Saved-peer detection latency worst | 1,760 ms | 1,760 ms (unchanged) | 40 ms | not measured |

Verification at Stage 2:
- Full test suite: 218 tests pass, 0 fail, including new tests for hook forwarding/debouncing/restore, hidden-tab throttling and immediate visible-return reconciliation.
- Existing reconnect, out-of-order/duplicate message, multi-Puppet isolation, Safemode and journal tests remain green.
- Live Bondage Club testing remains unavailable; the hook is optional and fallback polling preserves baseline detection latency.

## Stage 3 — Storage synchronisation optimisation

Changes:
- Only harmless presentation preferences are coalesced: `setControlSettings` (UI preference objects) and `setPanelPositions` (panel/bubble drag positions). Their API now returns a promise that resolves to `true` only after the existing verified sync/read-back succeeds; callers that ignore the promise still work, and rejections are handled without unhandled noise.
- Pending preference writes update local desired state immediately but are persisted together in one verified snapshot on a bounded 250 ms timer from the first write. Identical writes are skipped.
- Every critical write (relationship/world records, peer records, features, control libraries, imposed/requested controls, control history, activity log, journal, acknowledgements, last-controlled-peer) remains immediately and synchronously verified. If a preference write is pending, its changes are merged into that critical snapshot and its timer is cancelled, so no older pending write can overwrite a newer critical write.
- Coalesced writes use the same bounded retries, read-back verification, `ExtensionSettings` rollback and revision ordering as before. On permanent failure the promise rejects and in-memory/persisted state rolls back to the last confirmed snapshot; later writes remain usable.
- Hidden/pagehide flushes pending preferences without waiting for the timer. If a timer API is unavailable, the write flushes immediately.
- Change detection now uses cached comparable serialisation instead of cloning the whole record twice per update.

| Metric | Baseline | Stage 3 | Change |
|---|---:|---:|---:|
| Storage sync writes per 100 rapid UI settings | 100 | 1 | -99 (-99%) |
| Storage workload time (100 updates) | 14.83 ms | 4.43 ms | -10.40 ms (-70.1%) |

Verification at Stage 3:
- Full test suite: 225 tests pass, 0 fail. New `Tests/StorageCoalesce.test.js` covers rapid bursts, latest-wins, identical-write skip, critical writes during pending, bounded retries, rollback, corrupted read-back, interrupted critical write, hidden/pagehide flush, multiple accounts and immediate journal acks.
- Existing persistence, migration, control-state, control-sync, connectivity and activity-log suites remain green.
- Real Bondage Club `ExtensionSettings` server latency and page-unload timing remain unmeasured in this environment.

## Stage 4 — Speech Controls matching optimisation

Changes:
- Compiled rule lists stay associated with the engine created for the current validated settings; the executor and Puppeteer workspace already recreate the engine on config changes.
- `findMatches` now builds exact, repeat-collapsed and fuzzy candidate indexes over the message tokens/segments. Each rule only inspects candidates that can possibly pass `matchesNormalised`, while the original final predicate still decides every match. Exact, collapsed, phonetic/leetspeak, phrase, Unicode, punctuation, boundary and false-positive semantics are unchanged.
- Multi-token rules use indexed candidates for their first token and then preserve the original left-to-right window checks and output order. Deduplication and replacement sorting remain unchanged.
- Fuzzy Levenshtein now strips common prefix/suffix and uses a bounded-width banded DP for edit distance checks, avoiding expensive full-table work for long same-family entries (`blockedwordax0` vs `blockedwordbx1`).
- Each engine keeps a bounded (16-entry) cache of tokenised/segmented message prep, reused between replacement and blocked-word phases. The cache belongs to that engine/config only, so settings changes, reloads and different Puppets/accounts cannot reuse stale state.

| Metric | Baseline | Stage 4 | Change |
|---|---:|---:|---:|
| Speech evaluation, 100 blocked + 100 replacements, 120 messages (median) | 3,082.83 ms | 838.28 ms | -2,244.55 ms (-72.8%) |
| Same workload (worst) | 3,170.21 ms | 1,039.44 ms | -2,130.77 ms (-67.2%) |
| Result hash | `c57f65ac4462340058f0a81744bb3b50edb82dbfecade4f5b04a16f5a9de2330` | same | identical output |

Verification at Stage 4:
- Full test suite: 226 tests pass, 0 fail, including the existing SpeechRules/SpeechControls suites and a new large-similar-rule-set/index/cache-isolation test.
- Benchmark output hash is byte-for-byte identical to the baseline hash, confirming unchanged matching and replacement results on the benchmark corpus.
- Real Bondage Club chat volume remains unmeasured; the benchmark is deterministic Node VM evidence.

## Stages 5–7 — Timed Blindness and final verified measurements

Timed Blindness adds the shared timer model to `runtime-2` and extends the Blindness executor, core control context/restore and deferred UI bundle. This increases required startup bytes relative to Stage 1, while remaining far below the original baseline. It adds no polling, unbounded cache, per-second storage write or new transport.

| Metric | Baseline | Final (after Stages 1–7) | Change |
|---|---:|---:|---:|
| Initial required downloaded bytes | 2,048,349 | 672,127 | -1,376,222 (-67.2%) |
| Deferred bundle bytes (on demand) | 0 | 1,461,333 | loaded only when panel/Control opens |
| Total bundle bytes | 2,048,349 | 2,133,460 | +85,111 (+4.2%, feature code) |
| Required bundle cold parse median / worst | 28.96 ms worst | 0.02 ms / 0.12 ms | measurement floor |
| All-bundle cold parse median / worst | 28.96 ms worst | 0.03 ms / 31.01 ms | effectively unchanged |
| Idle room-array reads / 120 s (fallback) | 434 | 128 | -70.5% |
| Idle room-array reads / 120 s (hook active) | 434 | 56 | -87.1% |
| Idle room-array reads / 120 s (hidden tab) | 434 | 24 | -94.5% |
| Saved-peer detection median / worst (fallback) | 800 / 1,760 ms | 800 / 1,760 ms | unchanged |
| Saved-peer detection (hook) | not available | 40 ms | event-driven |
| Storage writes per 100 rapid UI settings | 100 | 1 | -99% |
| Storage workload (100 updates) | 14.83 ms | 3.74–6.21 ms across runs | ~-58% to -75% (Node timing variance) |
| Speech matching 100+100 rules / 120 messages median | 3,082.83 ms | 754.60–861.92 ms across runs | ~-72% to -75.5% |
| Speech matching worst | 3,170.21 ms | 889.39 ms | -71.9% |
| Speech result hash | `c57f65…2330` | same | identical output |

Final bundle sizes from the verified build (`f65e43f585cc3d40`, version `0.19.0`):
- `dist/Puppet-Client.bootstrap.js`: 10,984 bytes
- `dist/Puppet-Client.runtime-1.js`: 307,985 bytes
- `dist/Puppet-Client.runtime-2.js`: 353,158 bytes
- `dist/Puppet-Client.runtime-3.js`: 1,461,333 bytes (deferred)

Timed Blindness reliability implementation is documented in `Documentation/TIMED-BLINDNESS.md`; independent sequential QA findings are in `Documentation/QA-REVIEW.md`. Final automated tests: 244 pass, 0 fail. Live browser/Bondage Club measurements remain unavailable; all numbers are deterministic Node VM benchmarks on Node v26.15.1, Windows x64.

## Note (Task 32, version 0.24.0)

The Stage 1–4 measurements above are historical baselines. Current bundle sizing, lazy-loading and rendering notes for Task 32 (Distortion + Tunnel Vision) are in `Documentation/PERFORMANCE-OPTIMISATION.md` under "Task 32 — Distortion and Tunnel Vision additions (0.24.0)" and in `Documentation/VISUAL-EFFECTS.md`.

## Note (Task 33, version 0.25.0)

Task 33 adds Attention Spotlight, Key Confusion, Input Delay and Focus Blur inside Tunnel Vision. Current sizing is in `Documentation/PERFORMANCE-OPTIMISATION.md` under "Task 33 — Attention Spotlight, Key Confusion, Input Delay and Focus Blur (0.25.0)": 0.25.0 build `a385a9686bab6a85` has 696,720 bytes required startup JS (+62,176 / +9.7% vs 0.24.0), 381,009 bytes optional JS (+66,418 / +21.1%) and 1,077,729 bytes total JS (+122,594 / +12.8%) across 18 bundles. The three new control workspaces are lazy bundles (22,687 / 18,912 / 20,798 bytes); `control-tunnel-vision` is 22,670 bytes. Interaction schemas, input safety and verification limits are in `Documentation/INTERACTION-CONTROLS.md` and `Documentation/VISUAL-EFFECTS.md`.


## Note (Task 34, version 0.26.0)

Task 34 removes Attention Spotlight, Input Delay and old Key Confusion and adds Input Scrambler, Chat Scrambler and Text Pulses. Current sizing is in `Documentation/PERFORMANCE-OPTIMISATION.md` under "Task 34 — Input Scrambler, Chat Scrambler, Text Pulses and feature removal (0.26.0)": 0.26.0 build `6cda7db178c22a3a` has 694,348 bytes required startup JS (−2,372 vs 0.25.0), 381,969 bytes optional+branding JS (+960) and 1,076,317 bytes total JS (−1,412) across 18 bundles. New lazy control bundles are 12,795 (input-scrambler), 13,834 (chat-scrambler) and 36,728 (text-pulses) bytes. The earlier sections above record historical Task 4–33 measurements and are not current.

## Note (Task 38, version 0.30.0)

Task 38 adds blocking reliability, shared blocked-button visuals and performance work without new polling, timers, observers, network traffic, dependencies or bundles. Task 38 sizing is recorded in `Documentation/PERFORMANCE-OPTIMISATION.md` under "Task 38 — blocking reliability, blocked visuals and performance polish (0.30.0)": build `35c468a777d44233` has 781,589 bytes required startup JS (+5,866 vs 0.29.0), 436,716 bytes optional+branding JS (+3,759) and 1,218,305 bytes total JS (+9,625) across 19 bundles (the Task 41 note below records the newest colour-only build; Task 39/40 are intermediate refinements). Deterministic Node VM tests recorded: Text Pulses slider input 0 text/attribute writes and 0 sends; a real change 1 send / 1 setting write / 1 publish; unchanged Text Pulses commits no send/save; pool edits preserve row nodes; identical storage writes avoid full-account clone/serialise and single-key `setControlSetting` touches only the settings map; loader detach/startup-failure calls `Storage.destroy()`; Tunnel Vision coalesces pointer bursts to one frame/plan and skips unchanged styles; Orgasm Controller owns no idle status ticker. Full suite: 712 pass / 0 fail across 75 files. These are Node VM assertions, not browser or live Bondage Club frame-time measurements; the marker CSS was checked in a synthetic headless-Chrome preview only. Live performance, in-game visual review and BC/BCX/BC+ coexistence are **NOT TESTED**.

## Note (Task 39, version 0.30.0 unchanged)

Task 39 is a CSS-only blocked-button colour refinement. Build `ab401e9641b93a9f` keeps 19 bundles: runtime-2 533,147 bytes (-4 vs Task 38), required startup 781,585 (-4), optional+branding 436,716 unchanged, total 1,218,301 (-4). No new runtime work, selectors, layers, filters, timers, observers, listeners, network traffic, dependencies or bundles were added. Full suite: 712 pass / 0 fail across 75 files. Visual check was a synthetic headless-Chrome old/new base+hover preview only; live browser/game visual review and performance are **NOT TESTED**.

## Note (Task 40, version 0.30.0 unchanged)

Task 40 corrects the shared blocked-button colour to exact `#FF83E6` with an opaque visible fill and the existing same-pink glow. Build `abcd838d3756d0a1` keeps 19 bundles: runtime-2 532,723 bytes (-424 vs Task 39), required startup 781,161 (-424), optional+branding 436,716 unchanged, total 1,217,877 (-424). No new runtime work, selectors, layers, filters, timers, observers, listeners, network traffic, dependencies or bundles were added. Full suite: 712 pass / 0 fail across 75 files. Visual check was a synthetic headless-Chrome base+hover preview only; live browser/game visual review and performance are **NOT TESTED**.

## Note (Task 41, version 0.30.0 unchanged)

Task 41 updates the shared blocked-button colour to the selected exact `#FFADF2` with an opaque visible fill and the existing same-pink glow. Build `53e29fffffc610ac` keeps 19 bundles: runtime-2 532,723 bytes (same as Task 40), required startup 781,161 unchanged, optional+branding 436,716 unchanged, total 1,217,877 unchanged. No new runtime work, selectors, layers, filters, timers, observers, listeners, network traffic, dependencies or bundles were added. Full suite: 712 pass / 0 fail across 75 files. Visual check was a synthetic headless-Chrome base+hover preview only; live browser/game visual review and performance are **NOT TESTED**.

## Note (Task 49, version 0.33.0 — official Mod SDK hook for ChatRoomCharacterUpdate)

Task 49 replaces Session's direct `ChatRoomCharacterUpdate` wrapper with one owned official Mod SDK v1.2.0 hook at priority 0. No new bundle, dependency, timer, poll, observer, network call or storage write was added; the SDK was already bundled in the 8,493-byte bootstrap. Build `a4cb3f5793924900` (app 0.33.0, 20 bundles): bootstrap 8,493 unchanged, runtime-1 240,567 unchanged, **runtime-2 621,528 (+670, +0.108%)**, required startup **870,588 (+670, +0.077%)**, total bundles **1,320,556 (+670, +0.051%)**; all 16 lazy control bundles unchanged (deferred 449,968).

Node VM benchmark (`node scripts/benchmark.js`) before/after:

| Metric | Task 48 baseline | Task 49 |
|---|---:|---:|
| Required bundle parse median / worst | 0.03 ms / — | 0.02 ms / 0.08 ms |
| All-bundle parse median / worst | 0.12 ms / — | 0.09 ms / 55.07 ms (run noise) |
| Session fallback idle reads / 120 s | 128 | 128 |
| Fallback detection latency median / worst | 800 / 1760 ms | 800 / 1760 ms |
| Session hook idle reads / 120 s | 56 | 56 (real SDK path) |
| Hook detection latency median / worst | 40 / 40 ms | 40 / 40 ms |
| Hidden idle reads / 120 s | 24 | 24 |
| Rapid settings writes per 100 | 1 | 1 |
| Speech median | 799.18 ms | 709.47 ms (noise; speech code untouched) |

Node VM microbenchmarks (not browser/live game): Session hook invocation measured **~0.27–0.32 µs/call** above the old direct wrapper; SDK hook install+remove measured ~2.82 µs/cycle in this run (baseline SDK install/remove ~8.18 µs was measured in a different harness/run, so this is not a controlled comparison); full Session create+stop measured ~213.6 µs vs ~201.0 µs across runs (difference within harness/GC noise; includes full session work, not hook install/remove alone). These are absolute sub-microsecond costs for an event already coalesced by the 30 ms debounce. Manifest bytes, hashes, buildId and all 20 bundles were independently verified. Live Bondage Club/browser performance remains **NOT TESTED**.

## Note (Task 53, version 0.35.0 — Puppet Size Echo rework)

Task 53 reworks Puppet Size around stock Echo hidden step items (`额外身高_Luzi`, 8 assets, 0.002 HeightRatio/cm, representable −40..+40 cm) and keeps the 21-bundle layout with no new dependency, storage schema, transport, timer loop, polling, rAF or observer. Build `63f924ba9360de3a` (0.35.0): `bootstrap` 8,493 unchanged; `runtime-1` 244,055 unchanged; `runtime-2` 649,351 (+12,289); lazy `control-puppet-size` 26,535 (−3,775); required startup 901,899 (+12,289 vs 889,610); total bundles 1,379,615 (+8,514 vs 1,371,101). Full suite 910 pass / 0 fail across 93 files; `Tests/PuppetSizePerformance.test.js` has 6 tests.

Measured in local Node VM mock runs (illustrative, not live browser/game): the `CharacterAppearanceSetHeightModifiers` priority-1000 hook costs ~8.3 µs/call for the local Player, ~0.57 µs/call for an unrelated character with no Echo step item, and ~5.3 µs/call for a remote Echo step wearer, with zero refresh/sync/write/item-update calls and no extra hook installs. 2,000 identical locked applies cost ~6.8 µs/call with zero refreshes, syncs, writes, room updates or hook installs. A non-mutating snapshot costs ~6.9 µs/call over 20,000 reads; `computeSize` costs ~5.9 µs/call over 20,000 calls. Seven real adjustment changes produced exactly seven refresh/sync/write/room-update calls; 25 lock/unlock cycles produced 50 refresh/sync/room-update calls, 25 writes, 25 removes and zero extra hook installs. Echo missing produces zero hooks, refreshes, syncs or writes (`destroy()` leaves native appearance).

The single render hook stays installed while Echo is available (including unlocked) for remote receiver rendering and is removed on destroy or lost Echo; per-refresh work is one condition check for non-Player/non-wearer characters. The slider keeps one bounded 120 ms trailing timer while editing and coalesces rapid drag/direction changes to one final command; no work runs on stale responses or unchanged payloads. No permanent timer, polling, rAF, observer, DOM reconstruction or transport send for unchanged state exists.

## Note (Task 54, version 0.36.0 — Puppet Size custom height assets, historical)

Task 54 replaces the Echo-only implementation with Puppet Client's own 24 hidden assets on group `PuppetClient_Height` (−150..+80 cm, 10 cm steps, 0.002 HeightRatio/cm) and keeps the 21-bundle layout with no new dependency, storage schema, transport, timer loop, polling, rAF or observer. Build `887048480e9ca638` (0.36.0): `bootstrap` 8,493 unchanged; `runtime-1` 244,055 unchanged; `runtime-2` 650,937 (+1,586); lazy `control-puppet-size` 27,644 (+1,109); required startup 903,485 (+1,586 vs 901,899); total bundles 1,382,310 (+2,695 vs 1,379,615). Full suite 916 pass / 0 fail across 93 files; `Tests/PuppetSizePerformance.test.js` has 9 tests.

Measured in local Node VM mock runs on 2026-12-28 (illustrative, not live browser/game): the `CharacterAppearanceSetHeightModifiers` priority-1000 hook costs ~3.8 µs/call for the local Player, ~0.85 µs/call for an unrelated character and ~2.75 µs/call for a remote PC wearer, with zero refresh/sync/write/item-update calls and no extra hook installs. 2,000 identical locked applies cost ~37 µs/call (including validating all 24 live assets) with zero refreshes, syncs, writes, room updates or hook installs. A non-mutating snapshot costs ~33 µs/call over 20,000 reads (all-24 live catalog validation); `computeSize` costs ~8.0 µs/call over 20,000 calls. All 24 locked values produce exactly one write, local refresh, appearance sync and room item update each; duplicates and unlocked clean states no-op. Registration creates the group once and the 24 assets once; repeated controllers/snapshots add nothing; a temporary `AssetLoadAll` hook recovers after BC resets live arrays (including stale-map leftovers) and removes itself; partial live catalogs are repaired or fail closed; registration failure leaves zero hooks and zero updates.

The render hook stays installed while PC assets and required BC/SDK APIs are supported (including unlocked) for remote PC receiver rendering and is removed on destroy; unknown PC-group items/non-wearers exit after one appearance scan. The slider keeps one bounded 120 ms trailing timer while editing and coalesces rapid drag/direction changes to one final command; no work runs on stale responses or unchanged payloads. No permanent timer, polling, rAF, observer, DOM reconstruction or transport send for unchanged state exists.


## Note (Task 55, version 0.37.0 — Puppet Size wardrobe, proportional height and discrete slider repair)

Task 55 keeps the 21-bundle layout and adds no dependency, storage schema, transport, timer loop, polling, rAF or observer. Build `bac66434eaeecf02` (`0.37.0`): bootstrap 8,493; runtime-1 244,131; runtime-2 656,895; `control-puppet-size` 28,995; required startup 909,519; total bundles 1,389,695. `Features/Puppet-Size-BC.js` now holds five owned hooks (render, `CharacterLoadCanvas` observer, `DrawAssetPreview`, persistent `AssetLoadAll`, persistent `AssetBuildDescription`); all are event-driven and only act on matching assets/refreshes/reloads. The render hook performs one appearance scan for non-wearers and one map lookup for wearers; the workspace has only its bounded 120 ms trailing slider timer while editing. `Tests/PuppetSizePerformance.test.js` (6 tests) verifies registration idempotency/recovery, cheap side-effect-free rendering, bounded writes/syncs with duplicate suppression, cleanup, snapshot purity and absence of polling/timers/observers/raw network. Measurements are Node VM mocks, not live browser/game numbers; full suite 890 pass / 0 fail across 93 files.

## Note (Task 56, version 0.38.0 — Puppet Size clean rebuild around real wardrobe assets)

Task 56 keeps the 21-bundle layout and adds no dependency, storage schema, transport, polling, timer loop, DOM observer or rAF. Build `c1db09cd9590b538` (`0.38.0`): bootstrap 8,493; runtime-1 244,131; runtime-2 652,073; `control-puppet-size` 26,109; required startup 904,697; total bundles 1,381,987. The new `Features/Puppet-Size-Wardrobe.js` owns three persistent priority-1000 hooks (`AssetLoadAll`, `AssetBuildDescription`, `DrawAssetPreview`); `Features/Puppet-Size-BC.js` owns two hooks (`CharacterAppearanceSetHeightModifiers` 1000, `CharacterLoadCanvas` 900), all removed on destroy. The height hook does one item scan per character canvas load and a map/table lookup for wearers; the observer acts only on local `Player` canvas loads outside controller refreshes and does a small key comparison (plus one re-assert only when locked and violated). Real writes perform one refresh, one account sync and one room item update; no-ops, lock-only toggles, passive observation and remote rendering send nothing. The only timer is the control's 120 ms trailing drag debounce. `Tests/PuppetSizePerformance.test.js` (2 tests) verifies the static no-polling/rAF/DOM-observer guard, five hooks and complete cleanup, idempotent install and no-op cost. Measurements are Node VM mocks, not live browser/game numbers; full suite 875 pass / 0 fail across 93 files.

## Note (Task 57, version 0.39.0 — Puppet Size integrated into Echo Height Adjustment)

Task 57 keeps the 21-bundle layout and adds no dependency, storage schema, transport, polling, timer loop, DOM observer or rAF. Build `3305204f08e28644` (`0.39.0`): bootstrap 8,493; runtime-1 244,131; runtime-2 659,973; `control-puppet-size` 26,257; required startup 912,597; total bundles 1,390,035. `Features/Puppet-Size-Wardrobe.js` owns five persistent priority-1000 hooks (`AssetLoadAll`, `AssetBuildDescription`, `DrawAssetPreview`, `AppearanceLoad`, `DialogInventoryBuild`); `Features/Puppet-Size-BC.js` owns two hooks (`CharacterAppearanceSetHeightModifiers` 1000, `CharacterLoadCanvas` 900), all removed on destroy. The height hook does one shared-group item scan per character canvas load and a table lookup for wearers; the observer acts only on local `Player` canvas loads outside controller refreshes and does a small key comparison (plus one re-assert only when locked and violated). `ensureRegistered()` is event-driven only: module load, `AssetLoadAll`, `AppearanceLoad`/`DialogInventoryBuild` for the shared group, and a failed-availability retry in `read`/`equip`; it reconciles duplicate Echo groups and validates live arrays without polling. Real writes perform one refresh, one account sync and one shared-group room item update; no-ops, lock-only toggles, passive observation and remote rendering send nothing. The only timer is the control's 120 ms trailing drag debounce. `Tests/PuppetSizePerformance.test.js` (2 tests) verifies the static no-polling/rAF/DOM-observer guard, seven hooks and complete cleanup, idempotent install and no-op cost. Measurements are Node VM mocks, not live browser/game numbers; full suite 875 pass / 0 fail across 93 files.

## Note (Task 58, version 0.40.0 — Puppet Size unified Echo height lookup extension)

Task 58 keeps the 21-bundle layout and adds no dependency, storage schema, transport, polling, timer loop, DOM observer or rAF. Build `d5c404c28b708378` (`0.40.0`): bootstrap 8,493; runtime-1 244,131; runtime-2 661,886; `control-puppet-size` 26,323; required startup 914,510; total bundles 1,392,014. Puppet Size now owns 8 hooks: five persistent priority-1000 wardrobe hooks (`AssetLoadAll`, `AssetBuildDescription`, `DrawAssetPreview`, `AppearanceLoad`, `DialogInventoryBuild`) and three BC adapter hooks (`CharacterAppearanceGetCurrentValue` 1000 optional, `CharacterAppearanceSetHeightModifiers` 1000, `CharacterLoadCanvas` 900), all removed on destroy. The lookup extension has zero callers in live R135, so its per-call cost is dormant; `CharacterAppearanceSetHeightModifiers` does one shared-group item scan per character canvas load plus a table lookup for wearers and two weak per-character markers. The observer still does one small key comparison per local `Player` canvas load and one re-assert only when locked and violated. `ensureRegistered()` remains event-driven; real writes stay one refresh + one account sync + one shared-group room item update, and no-ops/lock toggles/adoption/remote renders send nothing. The only timer is the control's 120 ms trailing slider debounce. `Tests/PuppetSizePerformance.test.js` (2 tests) verifies the static guard, 8-hook lifecycle and complete cleanup, idempotent install and no-op cost; full suite 877 pass / 0 fail across 93 files. Measurements are Node VM mocks, not live browser/game numbers.
