---
phase: 08-faults-and-source-labels
reviewed: 2026-12-09T04:46:43Z
depth: standard
files_reviewed: 18
files_reviewed_list:
  - usbee@bitcreed.us/prefs.js
  - usbee@bitcreed.us/src/entry-kinds.js
  - usbee@bitcreed.us/src/label-table.js
  - usbee@bitcreed.us/src/popover.js
  - usbee@bitcreed.us/src/property-policy.js
  - usbee@bitcreed.us/src/tile.js
  - usbee@bitcreed.us/src/verdict-text.js
  - usbee@bitcreed.us/stylesheet.css
  - usbee@bitcreed.us/src/dbus-client.js
  - usbee@bitcreed.us/src/notifier.js
  - usbee@bitcreed.us/src/notify-policy.js
  - usbee@bitcreed.us/src/device-store.js
  - tests/dbus-client.test.js
  - tests/entry-kinds.test.js
  - tests/forward-compat.test.js
  - tests/property-policy.test.js
  - CHANGELOG.md
  - po/usbee@bitcreed.us.pot
findings:
  critical: 0
  warning: 2
  info: 8
  total: 10
  necessity: 2
status: issues_found
---

# Phase 8: Code Review Report

**Reviewed:** 2026-12-09T04:46:43Z
**Depth:** standard
**Files Reviewed:** 18
**Status:** issues_found

## Summary

The review covered the Phase 8 diff (`b100257..HEAD`, commits c3f97c1, 35e9308, 8142078, 5ae89c4, de3482c, 14e1950): the `verdict:fault` gate entries, the over-current notification text, the `Fault warnings muted` prefs label, `propertyTierFor` / `ZERO_IS_TECH_KEYS`, `SOURCE_TOKENS` / `sourceTokenOf`, the `sourceCaption` table, the caption slot on `buildPropertyRow` and its call sites, the ngettext header, the CHANGELOG and the regenerated `.pot`. dbus-client.js, notifier.js, notify-policy.js and device-store.js were read to trace the notifier path and the tile, but they did not change. All 15 suites pass under bare gjs (`rtk bypass`, 0 FAIL).

Everything was checked against the daemon source (usbeehive `src/sources.rs`, `src/dbus/v6.rs`, `src/dbus/v6/power.rs`, `src/dbus/v6/kernel.rs`, `src/verdict.rs`, `src/fault.rs`):
- The Features names `sources` and `verdict:fault` match `FEATURES`.
- The seven tokens match `Source::wire_token`. The spec's `unknown` row is not a Rust variant and gives no caption, as SRC-02 requires.
- Every key a captioned row passes is in `LABELED_KEYS`, with the token the daemon assigns.
- The `over_current_count` fact is a `u` counted since the connection was first seen, which matches the body text "since this device was connected".

The requested checks:
- **Untrusted strings:** captions come only from the fixed gettext table, so no daemon string reaches a caption. The fault body never uses the daemon's summary or detail. Every caption goes through `.text`, never markup.
- **SRC-02:** `sourceTokenOf` cannot throw on any input shape: it uses `Object.hasOwn`, has no prototype hits, and treats non-dict sources, non-string keys and unknown tokens as no caption.
- **gettext:** both plural pairs use `ngettext` with `.format(n)` and no concatenation. The `.pot` has correct `msgid_plural` entries.
- **Repaint:** `rowFingerprint` serializes the whole `device`, so a change to `sources` repaints. It also includes `ctx.sources`, so a late Features read repaints open rows.
- **Shell API:** no private Shell API was added.

No Critical issues. The two Warnings:
- An over-current fault colors the row amber, but the expanded panel flags nothing.
- The fault text, the header plural and the caption wiring are guarded only by matching source text. No test runs that logic.

Necessity: `$HOME/.claude/gsd-core/references/necessity-review.md` was read and applied. There are two Info-level necessity findings.

## Narrative Findings (AI reviewer)

## Warnings

### WR-01: An over-current fault colors the row amber, but nothing in the expanded panel is flagged

**File:** `usbee@bitcreed.us/src/popover.js:1094-1110, 1633-1660`; `usbee@bitcreed.us/src/device-store.js:361-362`
**Issue:** A `fault`/`over_current` verdict has severity `warning`. So `hasIssue()` (`hasWarningVerdict`) is true, which does four things:
- the collapsed row gets the amber `usbee-row-warning` border
- the header counts "1 issue"
- `groupOrder` lifts the group
- a hub or built-in device that would otherwise be filtered out stays listed (`popover.js:192, 205`)

The user opens the row and finds no row marked as the problem. Every other warning family renders a dedicated row near the top with `usbee-detail-warning` on its key: charging at `:1094-1110`, Link/degraded, trust at `:1716`, hub power at `:1873`, alt mode at `:1923`. `verdictOf(device, 'fault')` is read nowhere in popover.js. The only explanation is the neutral "Over-current events  N" row. It comes out of the generic property loop, which runs last, so it sits at the bottom of the panel after the identity, cable and topology rows.

This is the established convention, called the "panel-wide 'this row is a warning' convention" at `:1786-1790`. A fault is the first warning family that breaks it.
**Fix:** Render the fault like the other families, before the property loop:
```js
// After the charging rows in populateDeviceRowMenu:
const fault = verdictOf(device, 'fault');
if (fault?.code === 'over_current' && fault.severity === 'warning') {
    const n = device.sections?.kernel?.over_current_count;
    const row = buildPropertyRow(labelForKey('kernel.over_current_count'),
        formatValueForKey('kernel.over_current_count', n), device.category,
        sourceCaptionFor(device, ctx, ['kernel.over_current_count']));
    row.get_children()[0].add_style_class_name('usbee-detail-warning');
    detailBox.add_child(row);
}
```
Then skip `kernel.over_current_count` in `buildPropertyLoop` when that row was built, so it does not render twice. The alternative is to accept the gap in 08-CONTEXT as a D-03 amendment and add it to the UAT list.

### WR-02: The fault text, header plural and caption wiring are guarded only by matching source text

**File:** `tests/entry-kinds.test.js:1029-1054, 1077-1121`; `tests/forward-compat.test.js:828-900`; `tests/property-policy.test.js:496-539`
**Issue:** `sourceTokenOf`, `propertyTierFor`, `verdictAllowed`/`gateEntries` and the dbus-client path are tested by running them, and those tests are good. But the logic most likely to regress is checked only with `includes()` and regexes over the source:
- **Fault body boundary:** `count > 0` versus `>= 0`, and the non-integer fallback. "The body counts through ngettext" checks only that `ngettext(` and `.format(count)` appear. Swapping the singular and plural strings would still pass, and so would guarding on `count >= 0`, which would print "reported 0 over-current events".
- **Header choice:** which ngettext pair `_setHeader` picks for a mixed list. It is checked only as text order within a 200-character window.
- **Caption table:** `sourceCaption` against `SOURCE_TOKENS`. Nothing checks that every token in `SOURCE_TOKENS` has a caption. A token added to one table but not the other passes silently.

The reason is real: verdict-text.js, label-table.js and tile.js import `resource:///org/gnome/shell/extensions/extension.js`, which bare gjs cannot resolve. It can be worked around, though. GJS resolves `resource:///` imports through GFile, so a test can register a stub resource before a dynamic import.
**Fix:** Add a test-only GResource that serves a stub `org/gnome/shell/extensions/extension.js`:
```js
export const gettext = s => s;
export const ngettext = (s, p, n) => (n === 1 ? s : p);
```
Compile it with `glib-compile-resources` in CI, then `Gio.Resource.load(path)._register()` and `await import('../usbee@bitcreed.us/src/verdict-text.js')`. Then assert:
- `verdictNotificationText('fault', {code: 'over_current', facts: {over_current_count: 1}}, {headline: 'Disk', portNumber: null})` gives the singular body. Counts 2, 0, 1.5 and absent give the plural and then the fallback.
- `sourceCaption(t) !== null` for every `t` in `SOURCE_TOKENS`, and `sourceCaption('unknown') === null`.

The same harness would let later phases replace most of the structural guards.

## Info

### IN-01: CHANGELOG promises a "charger claim" caption on the charger's advertised power, which cannot show

**File:** `CHANGELOG.md:44-51`; `usbee@bitcreed.us/src/popover.js:1634`
**Issue:** usbeehive publishes `power.charger_max_mw` (and labels it `charger_claim`) only inside the same `!source_capabilities.is_empty()` branch that publishes `power.pdos` (`src/dbus/v6/power.rs:87-98`, `src/sources.rs` `power()`). `buildPropertyLoop` drops `power.charger_max_mw` whenever `power.pdos` is non-empty. So with a 0.13 daemon the advertised-power row never renders, and neither does its caption. Only the "Charger PDOs" header carries "charger claim". The 08-02-SUMMARY UAT item "on the charger max power when there is no PDO list" cannot be reproduced either.
**Fix:** Reword to "'charger claim' on a charger's PDO list". Drop that UAT item.

### IN-02: Tile and header now print different "N devices" numbers for the same list

**File:** `usbee@bitcreed.us/src/tile.js:482-494`; `usbee@bitcreed.us/src/device-store.js` (`deriveTileText` Tier 3)
**Issue:** With a monitor listed, the tile reads "USB / 3 devices" and the popover header reads "4 devices". Both say "devices" with no qualifier. Tier 3 also excludes empty ports, which the header has always counted, so the two numbers can differ even with only USB devices listed. D-09 chose this on purpose. It is noted here because the two strings now look the same and disagree.
**Fix:** None needed if accepted. Otherwise, word the tile subtitle "%d USB devices" so the difference is visible.

### IN-03: The new short msgids reach translators with no context

**File:** `usbee@bitcreed.us/src/label-table.js:186-213`; `po/usbee@bitcreed.us.pot:647-672`
**Issue:** The phase writes careful `Translators:` comments, but the mandated xgettext command has no `--add-comments`. The `.pot` therefore has no `#.` lines at all (`grep -c '#\. Translators'` = 0). Bare msgids such as "negotiated", "measured" and "from kernel" are ambiguous: adjective or verb, caption or value. They will also merge with any later identical msgid. This is project-wide, not new, but it affects this phase's msgids most.
**Fix:** Use `pgettext('source caption', 'negotiated')` for the caption table. Or, as a human decision because CLAUDE.md calls the command exact, add `--add-comments=Translators:` to the CLAUDE.md invocation.

### IN-04: `isTechnicalKey` is now unused in production, and its doc comment is stale

**File:** `usbee@bitcreed.us/src/property-policy.js:389-399`
**Issue:** popover.js was its only caller and now uses `propertyTierFor`. A test even asserts that popover.js no longer mentions it. The doc comment still says it is "used to place the one-off 'Technical details' separator". Only tests import it now.
**Fix:** Remove it and point the tests at `propertyTier(key) === 'tech'`, or update the comment to say it is kept for tests.

### IN-05: A stray blank line splits the CHANGELOG "Changed" list

**File:** `CHANGELOG.md:54-58`
**Issue:** The new header bullet is followed by an empty line before "USBee now requires usbeehive 0.13.0". In CommonMark that makes the list loose, so every item becomes a paragraph. `release.yml` extracts this section verbatim as the GitHub release notes.
**Fix:** Delete the blank line after "otherwise."

### IN-06: The caption sits at the far right edge and does not share the value's baseline

**File:** `usbee@bitcreed.us/src/popover.js:2135-2144`; `usbee@bitcreed.us/stylesheet.css:126-135`
**Issue:** The value label is `x_expand: true`, so the caption is pushed to the right edge of the popover. A short value like "10 Gb/s" ends up a long way from its "negotiated". The caption is 0.9em and `y_align: START`, so it sits slightly higher than the 1em value text. It is also a non-shrinking natural-width column ("from descriptor" is about 8em), next to the 7em key minimum, which narrows the space for wrapped values. Only a live Shell can show how this looks (UAT D4).
**Fix:** Check during UAT. If it reads detached, put the value and caption in an inner horizontal box that does not expand, so the caption follows the value, or align the caption with `Clutter.ActorAlign.CENTER`.

### IN-07: Already-defended-elsewhere: `sourceCaption` re-validates the token

**File:** `usbee@bitcreed.us/src/label-table.js:213`
**Category:** necessity
**Issue:** The only caller is `sourceCaptionFor` (`popover.js:1587-1589`), which passes `sourceTokenOf(...)`. That returns either null or a member of `SOURCE_TOKENS`, and `SOURCE_TOKENS` holds the same seven keys as `_sourceTable`. So the `typeof token === 'string'` check and the `?? null` for an unknown token defend against input no call site produces. This rests on judgment: the function is exported, and the check is in-process, not at a trust boundary.
**Fix:** Optional. Keep it as a cheap invariant, or drop it and say in the JSDoc that the input must come from `sourceTokenOf`. WR-02's caption-table test would cover the drift it protects against.

### IN-08: Generality without instantiation: `ZERO_IS_TECH_KEYS` holds one key

**File:** `usbee@bitcreed.us/src/property-policy.js:254-270`
**Category:** necessity
**Issue:** The exported Set has a single member, `kernel.over_current_count`. `kernel.reenumeration_count` stays technical tier on purpose (D-03), and no other count key is planned. The Set and its test loop (`tests/property-policy.test.js:326-329`) generalize a single rule. This rests on judgment, since a later count key could join it.
**Fix:** Optional. Inline it as `key === 'kernel.over_current_count' && value === 0` in `propertyTierFor` with a comment, or keep the Set if more zero-normal counters are expected.

---

_Reviewed: 2026-12-09T04:46:43Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
