---
phase: 261209-l9l
plan: 01
quick_id: 261209-l9l
subsystem: link-verdict / popover / po / changelog
tags: [data_rate, forward-compat, tile, popover, i18n, changelog]
status: complete
requires: [261209-l9i, 261209-l9j, 261209-l9k]
provides:
  - "deriveLinkInfo().bandwidthSensitive (only a literal false clears it)"
  - "isBandwidthInsensitive(link) in src/link-verdict.js"
  - "rateCaptionStyleClass(link, ignored) returns '' for a bandwidth-insensitive below_capability"
  - "po/usbee@bitcreed.us.pot regenerated for the batch's strings"
  - "CHANGELOG [Unreleased] entries for all four 261209-l9h items"
affects: []
tech-stack:
  added: []
  patterns: []
key-files:
  created: []
  modified:
    - usbee@bitcreed.us/src/link-verdict.js
    - usbee@bitcreed.us/src/popover.js
    - tests/link-verdict.test.js
    - tests/shell-text.test.js
    - tests/forward-compat.test.js
    - po/usbee@bitcreed.us.pot
    - CHANGELOG.md
decisions:
  - "D-01 (inferred): only a literal boolean false means not sensitive; absent or mistyped reads as sensitive"
  - "D-02 (inferred): the fact gates below_capability only; degraded ignores it"
  - "D-03 (inferred): the fact changes only the tile hint membership and the caption color"
  - "D-04 (inferred): one reader of the fact, in deriveLinkInfo; consumers go through isBandwidthInsensitive"
  - "D-05: .pot regenerated once here with the exact CLAUDE.md command"
  - "D-06: CHANGELOG Added (tile hint, ignore switch, bandwidth fact) + Changed (nominal uncolored)"
metrics:
  duration: 9m
  completed: 2026-12-09
actuals:
  tokens: 9500
  tasks: 3
  commits: 3
commits: 3
plan_head_before: d1da51222a3c9646752afb4275cfef2ed35fe064
plan_head_after: 35a745e31ddbb898b9d18aa03d8b849f01ad0e6a
---

# Quick Task 261209-l9l: forward-compatible `bandwidth_sensitive` fact, batch close-out Summary

USBee now reads usbeehive's upcoming optional `bandwidth_sensitive` data_rate fact. When it is a literal `false` on a `below_capability` verdict, the device stays out of the tile's "slower than it can go" hint and its popover rate captions are uncolored. Absent, `true` or mistyped values change nothing, and `degraded` ignores the fact. The batch's translation template and CHANGELOG are done.

## Commits

| Task | Commit | Message |
|------|--------|---------|
| 1 (tracer) | f3df003 | feat(quick-261209-l9l): keep a device that does not need its top speed out of the tile hint |
| 2 | dee4338 | feat(quick-261209-l9l): leave a shortfall the device does not need uncolored in the popover |
| 3 | 35a745e | chore(quick-261209-l9l): regenerate the translation template and log the batch in the changelog |

## Where things live

- **The fact reader:** `deriveLinkInfo()` in `src/link-verdict.js`, as `bandwidthSensitive: facts.bandwidth_sensitive !== false`. It is the only non-comment line in `src/` that reads the fact (gate = 1).
- **The predicate:** `isBandwidthInsensitive(link)` in `src/link-verdict.js`, just before `showsRateIgnoreSwitch`. It is true only for `verdict === 'below_capability'` with `bandwidthSensitive === false`, and is null-safe.
- **The tile hint (l9j):** `isActionableBelowCapability(device)` in `src/link-verdict.js` now checks `isBandwidthInsensitive(info)` right before the l9k ignore check, which still comes last, and reuses the `deriveLinkInfo` result it already has. `deriveTileText` gets this with no extra wiring. tile-policy.js and device-store.js are untouched.
- **The ignore hook (l9k):** the direct `isDataRateIgnored(device)` check, last in the predicate.
- **The hint strings:** `'%d device slower than it can go'` / `'%d devices slower than they can go'` (ngettext in `src/device-store.js`).
- **The caption helper:** `rateCaptionStyleClass(link, ignored)` in `src/link-verdict.js`. It now returns `''` when `ignored === true || isBandwidthInsensitive(link)`. Both popover sites already called it (`applyRowHeader`, `buildLinkBlock`), so popover.js changed only by a comment. Its amber fallback is unchanged.

## Test results (`rtk bypass gjs -m`; every suite exits 0)

| Suite | Item base ok @d1da512 | Final ok | FAIL |
|-------|----------------------|----------|------|
| charging-policy | 214 | 214 | 0 |
| daemon-status | 161 | 161 | 0 |
| dbus-client | 279 | 279 | 0 |
| device-readers | 131 | 131 | 0 |
| entry-kinds | 349 | 349 | 0 |
| forward-compat | 289 | 293 | 0 |
| interface-sweep | 56 | 56 | 0 |
| link-verdict | 364 | 412 (396 after Task 1) | 0 |
| notify-policy | 166 | 166 | 0 |
| property-policy | 247 | 247 | 0 |
| rate-ignores | 74 | 74 | 0 |
| renumber-coalescer | 38 | 38 | 0 |
| service-probe | 88 | 88 | 0 |
| shell-text | 94 | 108 | 0 |
| store-mutations | 48 | 48 | 0 |
| verdict-mutes | 63 | 63 | 0 |
| wire-unpack | 53 | 53 | 0 |
| **Total (17 suites)** | **2714** | **2780** | **0** |

Other gates:
- `node --check` passes on link-verdict.js and popover.js.
- The one-reader grep returns 1.
- msgcmp passes in both directions against a fresh extraction.
- `Project-Id-Version: USBee` appears once, with no version.
- The Unreleased section has 4 bullets and 0 hits for `colour|behaviour`.
- `git diff --name-only d1da512..HEAD` lists only paths from `files_modified`.

TDD evidence:
- Task 1: link-verdict.test.js failed to load (missing export `isBandwidthInsensitive`), and shell-text had 7 FAIL lines. All passed after the change.
- Task 2: link-verdict had 2 FAIL lines (the uncolored caption and the helper source check). Both passed after the change. The 4 new forward-compat guards passed from the start, because l9k had already routed both sites through the helper. They pin that state now.

## Translation template

The template changed. It was regenerated with the exact CLAUDE.md command. The diff holds only:
- `POT-Creation-Date`;
- line references;
- the l9j plural pair;
- the l9k strings: the switch label, the serial-less caption, the three prefs strings, and the reworded empty hint, which replaces the removed `Mute a port or device from a notification to see it here`.

The header still reads `Project-Id-Version: USBee`.

## Deviations from Plan

1. **Commit trailer.** The commits carry `Co-Authored-By: Claude Opus 5.5`, the model that actually ran this. The dispatch prompt asked for "Sonnet 5.5"; I followed the session's attribution instruction, as l9k did.
2. **No commit ledger in the git dir.** The worktree guard blocks writes there. The base d1da512 is recorded above, and `commits: 3` was measured with `git rev-list --count d1da512..HEAD`.
3. **Extra tests beyond the plan.**
   - A wire-level tracer in shell-text pushes a `GLib.Variant` entry with `bandwidth_sensitive` as `b` through `DeviceStore`. It shows that wire-unpack carries the boolean through.
   - link-verdict.test.js pins the one-reader rule from the source.
4. **shexli was not run locally.** It is not installed, and package installs are out of scope. CI runs it. No metadata, schema or prefs change was made.

## Pending human UAT (not verifiable in this session)

I did no pack, no install and no Shell restart. No usbeehive release emits `bandwidth_sensitive` yet, so the `false` path is covered only by the unit tests. After the next login, with a usbeehive build that reports the fact:
1. An audio or HID device flagged `bandwidth_sensitive: false`, behind a USB 2 hub: the tile does not show the "slower than it can go" hint for it, and its popover rate caption is in the normal text color.
2. The same setup with an unflagged device: the hint shows and the caption is orange.
3. Any degraded device: still red, and still "Slow USB link".

## Self-Check: PASSED

- All 7 modified files exist.
- f3df003, dee4338 and 35a745e are ancestors of HEAD.
- `git status --short` was clean before this SUMMARY was written. The SUMMARY itself is uncommitted, as instructed.
