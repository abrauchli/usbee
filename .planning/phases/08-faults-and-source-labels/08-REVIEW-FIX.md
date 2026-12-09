---
phase: 08-faults-and-source-labels
fixed_at: 2026-12-09T04:54:41Z
review_path: .planning/phases/08-faults-and-source-labels/08-REVIEW.md
iteration: 1
findings_in_scope: 4
fixed: 4
skipped: 0
status: all_fixed
---

# Phase 8: Code Review Fix Report

**Fixed at:** 2026-12-09T04:54:41Z
**Source review:** .planning/phases/08-faults-and-source-labels/08-REVIEW.md
**Iteration:** 1

**Summary:**
- Findings in scope: 4 (WR-01, WR-02, IN-01, IN-05, as the orchestrator chose; IN-02, IN-03, IN-04, IN-06, IN-07 and IN-08 are out of scope and remain in REVIEW.md)
- Fixed: 4
- Skipped: 0

## Verification

- **Where the checks ran:** in the main checkout, on `master`, with no worktree. The orchestrator asked for that, overriding `workflow.use_worktrees`. The full suite (all 16 `tests/*.test.js` under bare `gjs -m`, including the new `tests/shell-text.test.js`) passed at `c6cba33`: 0 FAIL, every suite exit 0.
- WR-02's new assertions were mutation-checked. Guarding the fault body on `count >= 0` fails "a count of 0 gives the fallback". Swapping the `%d USB device` singular and plural fails four header assertions. Both mutations were reverted.
- `popover.js` and `tile.js` still cannot load outside gnome-shell. They were syntax-checked with `node --check` and are covered by source guards.
- Not checked live: the amber fault row needs a Shell restart. The 08-02-SUMMARY UAT list now names it.

## Fixed Issues

### WR-01: An over-current fault colors the row amber, but nothing in the expanded panel is flagged

**Files modified:** `usbee@bitcreed.us/src/verdict-text.js`, `usbee@bitcreed.us/src/popover.js`, `tests/forward-compat.test.js`, `po/usbee@bitcreed.us.pot`, `CHANGELOG.md`, `.planning/phases/08-faults-and-source-labels/08-02-SUMMARY.md`
**Commits:** ae5431a, c6cba33 (follow-up: the CHANGELOG and the UAT list describe the amber row)
**Status:** fixed: requires human verification (UI change; the popover cannot run outside gnome-shell)
**Applied fix:** The review's suggested fix, following the amber-labeled-row pattern the charging rows use. A new pure `faultRowText(verdict, kernelCount)` in `verdict-text.js` returns a row only for a `fault`/`over_current` verdict of severity `warning`. The row's value comes from:
- `kernel.over_current_count` when that is a positive integer. Only this case is captioned, through `captionKeys`.
- otherwise the verdict's `over_current_count` fact;
- otherwise the existing fixed msgids "Over-current fault" / "The hub port reported an over-current condition.". This fallback goes beyond the review's snippet (inferred decision): the amber always has a row to explain it, even if the kernel key is absent.

`populateDeviceRowMenu` adds the row right after the charging rows, with `usbee-detail-warning` on its key. `buildPropertyLoop` recomputes the same predicate and skips `kernel.over_current_count` whenever the fault row renders, the same way it handles `nonPdPowerMode`. No new msgid, so the `.pot` diff is reference and order moves only. Source guards in `forward-compat.test.js` cover the wiring. `tests/shell-text.test.js` (WR-02) runs `faultRowText` itself.

### WR-02: The fault text, header plural and caption wiring are guarded only by matching source text

**Files modified:** `tests/shell-stub.js` (new), `tests/shell-text.test.js` (new), `tests/entry-kinds.test.js`, `usbee@bitcreed.us/src/device-store.js`, `usbee@bitcreed.us/src/tile.js`, `.github/workflows/ci.yml`, `po/usbee@bitcreed.us.pot`
**Commit:** 1c2cb4f
**Applied fix:** A test-only stub of `extension.js`. Its `gettext` returns the msgid, its `ngettext` picks the singular for n === 1, and it installs `String.prototype.format` the way gnome-shell does. The review suggested serving the stub from a GResource. `glib-compile-resources` is not part of a gjs install, though: it is absent on this machine and would need `libglib2.0-dev-bin` in CI. So `tests/shell-stub.js` copies `src/*.js` to a temp directory instead, rewrites only the `resource:///org/gnome/shell/extensions/extension.js` specifier to the stub, imports from the copy, and deletes the copy with plain file deletes. It needs no build step and no CI change. The new `tests/shell-text.test.js` (45 assertions) runs:
- `verdictNotificationText('fault', …)`: counts 1 (singular) and 2 (plural). Counts 0, 1.5, negative, a string and absent give the fallback. It checks the port and headline titles, and that the daemon's summary and detail never appear.
- `faultRowText`: every branch.
- the popover header, for USB-only and mixed lists at 0, 1, 2 and 4, uncounted (-1), and the issue subtitle.
- `sourceCaption(t)` is non-empty and distinct for all seven `SOURCE_TOKENS`, and null for `'unknown'` and for non-strings. The caption table is also cross-checked against `SOURCE_TOKENS` in both directions.

`tile.js` cannot load (St, Shell UI), so the header derivation moved unchanged from `_setHeader` into `device-store.js` `popoverHeaderText()`, next to `deriveTileText`. `_setHeader` now calls it. The tile.js guards in `entry-kinds.test.js` check only that wiring now. The `ci.yml` comment that lists which modules load where is updated. The `.pot` diff is reference and order moves only.

### IN-01: CHANGELOG promises a "charger claim" caption on the charger's advertised power, which cannot show

**Files modified:** `CHANGELOG.md`, `.planning/phases/08-faults-and-source-labels/08-02-SUMMARY.md`
**Commit:** 785d973
**Applied fix:** The CHANGELOG now reads "charger claim" on a charger's PDO list. The UAT parenthetical "on the charger max power when there is no PDO list", which cannot be reproduced, is dropped from 08-02-SUMMARY.

### IN-05: A stray blank line splits the CHANGELOG "Changed" list

**Files modified:** `CHANGELOG.md`
**Commit:** e6377c8
**Applied fix:** Deleted the blank line after "otherwise.", so the section is one tight list again.

---

_Fixed: 2026-12-09T04:54:41Z_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_
