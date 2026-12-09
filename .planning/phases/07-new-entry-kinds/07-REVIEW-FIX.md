---
phase: 07-new-entry-kinds
fixed_at: 2026-12-09T03:48:31Z
review_path: .planning/phases/07-new-entry-kinds/07-REVIEW.md
iteration: 1
findings_in_scope: 7
fixed: 7
skipped: 0
status: all_fixed
---

# Phase 7: Code Review Fix Report

**Fixed at:** 2026-12-09T03:48:31Z
**Source review:** .planning/phases/07-new-entry-kinds/07-REVIEW.md
**Iteration:** 1

**Summary:**
- Findings in scope: 7 (CR-01, CR-02, WR-01 to WR-05; scope `critical_warning`, so IN-01 to IN-07 are out of scope)
- Fixed: 7
- Skipped: 0

Each fix has a regression test that failed before the fix and passes after it. Every fix was checked that way in the isolated worktree.

## Verification

- **Where the checks ran:** the per-fix targeted suites ran in an isolated worktree (`.claude/worktrees/agent-f3887929`, branch `gsd-reviewfix/07-f3887929`). The full suite (all 15 `tests/*.test.js` under bare `gjs -m`) ran there before the fast-forward, then again in the main checkout on `master` at `dcbd899` after it. All 15 pass in both places. The worktree and its temp branch have been removed.
- The files that bare gjs cannot load (`popover.js`, `device-store.js`, `verdict-text.js`) were syntax-checked as ES modules with `node --check` and covered by source-level guards.
- Not checked live: the popover and notifications need a gnome-shell restart, so nothing was run in the Shell.

## Fixed Issues

### CR-01: Thunderbolt renumber coalescing never engages: `identityKey` rejects the wire's numeric `vendor_id`

**Files modified:** `usbee@bitcreed.us/src/notify-policy.js`, `tests/notify-policy.test.js`, `tests/dbus-client.test.js`
**Commit:** 51935d9
**Applied fix:** A new `vendorIdPart()` accepts a positive u32 (the wire's `u`) and renders it as `0x%04x`. A string id is still accepted, lowercased, so `'0x8086'` and `0x8086` give the same key. The display branch still accepts only strings for `pnp_id`. The fixtures now use the wire type (`vendor_id: 0x8086`, `v('u', 0x8086)`). New tests reject zero, negative, fractional, NaN, above-u32 and boolean ids. The old headline-fallback check passed only because both sides were `null`. It now asserts that a key exists.

### CR-02: An `added` toast skips the coalescer when its refetch reply is dropped as stale

**Files modified:** `usbee@bitcreed.us/src/dbus-client.js`, `tests/dbus-client.test.js`
**Commit:** 417c2b5
**Status:** fixed: requires human verification (async state handling)
**Applied fix:** `_toastAdded` now repeats its await until the snapshot it awaited is still `this._pendingSnapshot`. The lifecycle check runs after every await. The "batch pairs too" test now flushes between the two D-Bus replies and asserts that the stale reply alone toasts nothing. The Thunderbolt pairing test also flushes between its replies.

### WR-01: Two identical monitors renumbered together still produce spurious toasts

**Files modified:** `usbee@bitcreed.us/src/renumber-coalescer.js`, `tests/renumber-coalescer.test.js`
**Commit:** 640d612
**Status:** fixed: requires human verification (state-machine change)
**Applied fix:** Each slot now holds a FIFO (`Map<slot, record[]>`). `offer()` pairs with the oldest opposite record, and each timer removes only its own record (`_drop`). `clear()` cancels every queued record. Two plain unplugs still toast twice, each when its own hold expires; before, the first toasted at once. The "two removed events" test was updated to match. New tests: removed A, removed B, added C, added D under one key gives zero toasts and two moves in FIFO order. In a partial pair, the unpaired record expires on its own.

### WR-02: In-place refresh indents rows that are not under their anchor

**Files modified:** `usbee@bitcreed.us/src/popover.js`, `usbee@bitcreed.us/src/entry-kinds.js`, `tests/entry-kinds.test.js`, `tests/forward-compat.test.js`
**Commits:** b153386, 0a57ad6 (follow-up: the forward-compat source guard still required the old `addMenuItem(row, index)`)
**Status:** fixed: requires human verification (UI ordering logic; the popover path cannot run outside gnome-shell)
**Applied fix:** Two new pure helpers in `entry-kinds.js`, unit-tested under bare gjs:
- `groupInsertIndex()` places a new member right after its root's group, and never lets a new root split a group.
- `groupsContiguous()` checks that every member row follows its root or a sibling member.

`updateDeviceRowsInPlace` inserts at `groupInsertIndex(...)`. If the grouping is still broken afterwards (a survivor's anchor changed), it falls back to `populateDeviceRows()`. That fallback is used instead of `moveMenuItem`, because `moveMenuItem` moves the row actor but not its submenu actor. The review's example (`[A, B, Port]` plus a new TB router behind Port) is a test case.

### WR-03: Notifications bypass the Features gate that D-02 calls the single gate point

**Files modified:** `usbee@bitcreed.us/src/dbus-client.js`, `usbee@bitcreed.us/src/device-store.js`, `usbee@bitcreed.us/src/entry-kinds.js`, `tests/dbus-client.test.js`, `tests/entry-kinds.test.js`
**Commit:** 5428de8
**Status:** fixed: requires human verification (gating logic)
**Applied fix:** `entry-kinds.js` exports `entryAllowed()` and `verdictAllowed()`, built on the same `CATEGORY_FLAG` / `FAMILY_FLAG` tables and `keepVerdict` rules as `gateEntries()`. `dbus-client.js` keeps to zero-import modules (C4, guarded by `daemon-status.test.js`), so it cannot import `entry-kinds.js`. Instead `DeviceStore` exposes `entryAllowed(entry)` and `verdictAllowed(family, code)`, and DBusClient asks the store before each toast. DBusClient now:
- skips a removed or added device-change toast (including the coalescer offer) when the gate drops its root;
- skips a `raised` or `updated` verdict when its family or code is gated, or its entry is dropped;
- always passes `cleared`.

A root the store does not hold is still allowed, so toasts still fail toward showing. The store double in the tests uses the real `entry-kinds.js` functions. The coalescer tests now run against a daemon that lists the display and Thunderbolt Features (`KIND_FEATURES`).

### WR-04: "over 1 lanes": wrong plural in the host-to-host data-link sentence

**Files modified:** `usbee@bitcreed.us/src/verdict-text.js`, `tests/entry-kinds.test.js`, `po/usbee@bitcreed.us.pot`
**Commit:** 1fbfa92
**Applied fix:** A new msgid `Host-to-host link at %s over 1 lane` covers `lanes === 1`. The `%d lanes` form now applies only when `lanes > 1`. Source guards were added. The `.pot` was regenerated with the exact CLAUDE.md xgettext invocation. The diff is the new msgid, the `POT-Creation-Date`, and line-reference shifts from the earlier fix commits.

### WR-05: "N USB devices" header and tile Tier 3 count monitors and Thunderbolt routers

**Files modified:** `usbee@bitcreed.us/src/popover.js`, `usbee@bitcreed.us/src/device-store.js`, `usbee@bitcreed.us/src/entry-kinds.js`, `tests/entry-kinds.test.js`
**Commit:** dcbd899
**Applied fix:** A new `countsAsUsbDevice()` in `entry-kinds.js` excludes `display`, `thunderbolt_device` and `thunderbolt_peer`. Every other category counts, unknown ones included, as before Phase 7. Both header counts in `populateDeviceRows` and `updateDeviceRowsInPlace`, and `deriveTileText` Tier 3, now use it. The issue count still covers every row. No msgid changed, so the `.pot` did not need regenerating. The review offered a choice here: count only USB devices, or reword the msgid to a neutral "%d devices". The fix counts only USB devices (inferred decision). The header can therefore read "2 USB devices" above a list that also shows a monitor.

---

_Fixed: 2026-12-09T03:48:31Z_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_
