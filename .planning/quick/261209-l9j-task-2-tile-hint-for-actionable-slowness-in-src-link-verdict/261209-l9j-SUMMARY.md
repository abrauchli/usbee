---
phase: 261209-l9j
plan: 01
quick_id: 261209-l9j
subsystem: link-verdict / device-store (tile text)
tags: [ui, tile, data_rate, below_capability]
status: complete
requires: [261209-l9i]
provides:
  - "isActionableBelowCapability(device, {isIgnored}) in src/link-verdict.js"
  - "countActionableBelowCapability(devices, {isIgnored}) in src/link-verdict.js"
  - "deriveTileText(devices, {isIgnored}) with the hint tier between Tier 1 power and Tier 2"
affects: [261209-l9k, 261209-l9l]
tech-stack:
  added: []
  patterns: ["options-object exclusion hook ({isIgnored}) consulted last, strict === true"]
key-files:
  created: []
  modified:
    - usbee@bitcreed.us/src/link-verdict.js
    - usbee@bitcreed.us/src/device-store.js
    - tests/link-verdict.test.js
    - tests/shell-text.test.js
decisions:
  - "ID-01 (inferred): the hint sits after Tier 1 power, before Tier 2"
  - "ID-02 (inferred): title reuses 'USB'; subtitle is a count"
  - "ID-03 (inferred): only category usb_device counts; hubs never do; built-in devices are not excluded"
  - "ID-04 (inferred): culprit 'hub' qualifies with or without limiting_hub_id; companion_missing === true qualifies with any culprit"
  - "ID-05 (inferred): the code is matched exactly; severity is not consulted"
  - "ID-06 (inferred): exclusion hook is options.isIgnored(entry), called only for qualifying entries, excludes only on === true"
  - "ID-07 (inferred): ngettext pair '%d device slower than it can go' / '%d devices slower than they can go'"
  - "ID-08 (inferred): no .pot regeneration and no CHANGELOG entry here (261209-l9l does both)"
metrics:
  duration: 4m
  completed: 2026-12-09
actuals:
  tokens: 6000
  tasks: 2
  commits: 3
commits: 3
plan_head_before: 18a1948cf4c56884984b73efcae5c9177821b601
plan_head_after: 0a2fcbde52f1638e40656dc58958e07e3774c51b
---

# Quick Task 261209-l9j: tile hint for actionable slowness Summary

When the daemon finds a USB device below its own capability because of a hub on the path, or because only the USB 2 half of a SuperSpeed path enumerated, the tile now reads "USB / 1 device slower than it can go" (plural through ngettext). The hint is uncolored, has no icon, and ranks below every charging, battery and warning tier.

## Commits

| Task | Commit | Message |
|------|--------|---------|
| 1 (tracer) | c25251b | feat(261209-l9j): hint on the tile when a hub keeps a device below its capability |
| 2 (RED) | 3758323 | test(261209-l9j): pin the tile hint predicate, its count and the isIgnored hook |
| 2 (GREEN) | 0a2fcbd | feat(261209-l9j): count companion-missing devices in the tile hint and pin its precedence |

## What changed

- **link-verdict.js**: `isActionableBelowCapability(device, options)` and `countActionableBelowCapability(devices, options)` come right after `hasLinkIssue`. The predicate checks, in this order: `category === 'usb_device'`, then `deriveLinkInfo().verdict === 'below_capability'`, then `culprit === 'hub' || companionMissing`, and last `options.isIgnored(device) === true`. It never compares link rates. `hasLinkIssue`, `deriveCapabilityTile` and the style-class helpers are untouched.
- **device-store.js**: the signature is now `deriveTileText(devices, options = {})`. The hint tier sits between the `power` block and Tier 2 and returns exactly `{title, subtitle}`. The JSDoc tier list, the `@param` and the file header are updated. `DeviceStore.tileText` still calls it with no options.
- **Tests**: link-verdict.test.js gained the "tile hint predicate" block (39 checks). shell-text.test.js gained an end-to-end `DeviceStore.tileText` block (3 checks) and a "precedence and plural" block (19 checks, including the ngettext source guard).

## TDD evidence

The RED commit 3758323 failed 4 assertions against the hub-only predicate from Task 1: companion_missing on the live NIC fixture, companion_missing with any culprit, and the two counts that include the companion device. After the culprit condition was widened, all of them pass.

## Test results (`rtk bypass gjs -m`, all 16 suites exit 0, no FAIL lines)

| Suite | Base ok @18a1948 | Now ok |
|-------|------------------|--------|
| link-verdict | 293 | 332 |
| shell-text | 53 | 75 (56 after Task 1) |
| charging-policy | | 214 |
| daemon-status | | 160 |
| dbus-client | | 275 |
| device-readers | | 127 |
| entry-kinds | | 349 |
| forward-compat | | 254 |
| interface-sweep | | 54 |
| notify-policy | | 166 |
| property-policy | | 247 |
| renumber-coalescer | | 38 |
| service-probe | | 88 |
| store-mutations | | 48 |
| verdict-mutes | | 63 |
| wire-unpack | | 46 |

Other gates: `node --check` passes on both modules. A scratch xgettext run, with prefs.js listed first, extracts the `msgid_plural "%d devices slower than they can go"` pair (count 1). The committed .pot is untouched. `git diff --name-only 18a1948 HEAD` lists only the four declared files.

## Deviations from Plan

1. **[Rule 3 - Blocking] The worktree base was behind master.** The worktree branch started at 9e975bf, but l9i had been merged on master (18a1948), so the precondition failed. I fast-forwarded with `git merge --ff-only master`, with no rewrite. The plan base is therefore 18a1948.
2. **The commit ledger was not written to the git dir.** The worktree guard blocks writes there. The base 18a1948 was recorded by hand, and `commits: 3` is measured with `git rev-list --count 18a1948..HEAD`.
3. **The ngettext call spans two lines.** This keeps it within line length. The source guard is a whitespace-tolerant regex (`ngettext\('%d device slower than it can go',\s*'%d devices slower than they can go'`). The plan's literal grep for `'%d devices slower than they can go'` still matches 1.
4. **The RED step was committed separately** under the `test(261209-l9j)` scope, as the plan allows.

No precedence fixture needed correcting: every behavior bullet held against the existing tiers as written.

## Inferred decisions (flagged for audit)

ID-01 to ID-08 were applied as written in the plan. None was revisited.
- ID-01: placed after Tier 1 power, so also below the battery tier, and before Tier 2.
- ID-02: title `'USB'` (existing msgid), subtitle is a count.
- ID-03: only `usb_device` entries count. Built-in devices are not excluded.
- ID-04: culprit `hub` qualifies with or without `limiting_hub_id`. `companion_missing === true` qualifies with any culprit.
- ID-05: the code is matched exactly. Severity is ignored, because Tier 0 already caught warnings.
- ID-06: the `{isIgnored}` hook is called only for qualifying entries and excludes only on `=== true`.
- ID-07: ngettext pair with a `// Translators:` comment, and `%d` in the singular.
- ID-08: no .pot and no CHANGELOG here.

## Handoff for 261209-l9k and 261209-l9l

- **Predicate**: `isActionableBelowCapability(device, options = {})` and `countActionableBelowCapability(devices, options = {})` in `usbee@bitcreed.us/src/link-verdict.js`, directly after `hasLinkIssue`. `deriveTileText(devices, options = {})` in `src/device-store.js` calls `countActionableBelowCapability(devices, {isIgnored: options?.isIgnored})` right after the `tier?.tier === 'power'` block.
- **Ignore hook (l9k)**: pass `{isIgnored}` from `DeviceStore.tileText` into `deriveTileText(gateEntries(...), {isIgnored})`. Today it passes no options. The callback receives the store entry object, runs only for entries that already qualify, and excludes only on a return of exactly `true`.
- **The tile's real Tier 0 is not hasLinkIssue.** The data-rate Tier 0 is `src/tile-policy.js` `deriveChargingTier` → `slow_link`, meaning any `data_rate` verdict of severity `warning`. `hasLinkIssue` (link-verdict.js) drives only the popover row border, the issue sort and the header count. If the ignore list should also silence degraded links, l9k must apply it to both. l9j changed neither.
- **T-l9j-04**: `isIgnored` is called without try/catch inside the Shell's `changed` handler, so l9k's callback must not throw.
- **l9l (bandwidth_sensitive)**: add the `bandwidth_sensitive === false` exclusion inside `isActionableBelowCapability`, before the `isIgnored` check so the ignore callback still runs last. l9l also regenerates `po/usbee@bitcreed.us.pot`, which is currently missing this item's msgid pair, and writes the CHANGELOG `## [Unreleased]` line. Suggested line:

  ```
  ### Added
  - The Quick Settings tile now says when a device is slower than it can go because of a USB 2.0 hub on the path or a missing SuperSpeed link (for example "USB / 1 device slower than it can go"). The line is informational: no color and no warning icon.
  ```

## Pending human UAT (not verifiable in this session)

No pack, no install and no Shell restart were done. After the next login, connect a SuperSpeed device behind a USB 2.0 hub (or a dock whose SuperSpeed half did not enumerate) with no charger attached. The tile should read "USB / 1 device slower than it can go" in the default text color with the usual USB icon, and the popover row should keep its orange rate caption from 261209-l9i.

## Self-Check: PASSED

- All four modified files exist.
- c25251b, 3758323 and 0a2fcbd are ancestors of HEAD.
- `git status --short` was clean before this SUMMARY was written.
