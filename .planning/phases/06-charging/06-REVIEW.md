---
phase: 06-charging
reviewed: 2026-12-08T00:00:00Z
depth: standard
files_reviewed: 17
files_reviewed_list:
  - usbee@bitcreed.us/dbus-iface.xml
  - usbee@bitcreed.us/src/charging-policy.js
  - usbee@bitcreed.us/src/dbus-client.js
  - usbee@bitcreed.us/src/device-store.js
  - usbee@bitcreed.us/src/label-table.js
  - usbee@bitcreed.us/src/popover.js
  - usbee@bitcreed.us/src/property-policy.js
  - usbee@bitcreed.us/src/tile-policy.js
  - usbee@bitcreed.us/src/tile.js
  - usbee@bitcreed.us/src/verdict-text.js
  - usbee@bitcreed.us/src/wire-unpack.js
  - tests/charging-policy.test.js
  - tests/dbus-client.test.js
  - tests/device-readers.test.js
  - tests/notify-policy.test.js
  - tests/property-policy.test.js
  - CHANGELOG.md
findings:
  critical: 0
  warning: 4
  info: 5
  total: 9
  necessity: 0
status: issues_found
---

# Phase 6: Code Review Report

**Reviewed:** 2026-12-08
**Depth:** standard
**Files Reviewed:** 17 (plus `po/usbee@bitcreed.us.pot`, checked by regeneration)
**Status:** issues_found

## Summary

Reviewed `git diff 6275ada HEAD` over the Phase 6 source, test, CHANGELOG and
template files. Checks run alongside the read:

- The full suite passes: 13 files, every file exits 0, no `FAIL` lines.
- Regenerating the template with the exact CLAUDE.md `xgettext` command gives
  output byte-identical to the committed `po/usbee@bitcreed.us.pot`, apart
  from `POT-Creation-Date`.
- The inlined `IFACE_XML` equals `dbus-iface.xml`, less the doctype.
- GJS `String.prototype.format` handles `%d%%` and positional `%1$s`, so the
  strings with two placeholders can be reordered by a translator.

The untrusted-value handling holds up. Values reach St only as `.text`. The
battery section goes through `batteryRowParts`, which checks types, ranges and
`unknown`. `trustedPower` never mutates its input. The Features gate fails
closed. The version gate and the owner-staleness logic still read each
property once per owner.

No blockers. The defects are edge cases in the new tile tiers and the verdict
text:

- An earlier charging warning can hide `on_battery_with_charger`.
- `num()` accepts NaN and negative wattages, which the new non-PD fallback
  depends on.
- `charging_on_hold` prints the raw token `unknown`.
- A failed Features read silently turns off the battery surface for the whole
  daemon lifetime.

Necessity: the reference was read. Every candidate guard (`trustedPower`,
`featureSet`, `batteryRowParts`) sits on the D-Bus trust boundary, so none
counts as a necessity finding.

## Warnings

### WR-01: `on_battery_with_charger` is hidden when another device's charging warning comes first in list order

**File:** `usbee@bitcreed.us/src/tile-policy.js:120-127`
**Issue:** Tier 0 takes the *first* device with a charging warning,
`list.find(d => hasWarning(d, 'charging'))`, and returns `on_battery` only if
that device's code is `on_battery_with_charger`. Take two warnings where an
earlier entry has `cable_limit` or `device_limit` and a later port has
`on_battery_with_charger`. The tile then reads "Charging / 27 W — limited" or
"USB / Charging issue" while the laptop is discharging. That is the exact
misreading (RESEARCH Pitfall 2) the `on_battery` tier was added to remove, and
it says "Charging" when nothing is charging. No test covers more than one
charging warning together with `on_battery_with_charger`.
`tests/device-readers.test.js:366-374` uses a single port.
**Fix:** Check for the on-battery warning across the whole list before the
generic first-warning rule:
```js
const onBattery = list.find(d => hasWarning(d, 'charging')
    && chargingCode(d) === 'on_battery_with_charger');
if (onBattery)
    return {tier: 'on_battery', device: onBattery};
const chargingIssue = list.find(d => hasWarning(d, 'charging'));
if (chargingIssue) { /* charging_issue as today */ }
```
Add a test with `[cablePort, onBatteryPort]` that expects `tier: 'on_battery'`.

### WR-02: `num()` in tile-policy accepts NaN, Infinity and negative wattages, and the new non-PD fallback is keyed on `=== null`

**File:** `usbee@bitcreed.us/src/tile-policy.js:26-28, 54-83`, `usbee@bitcreed.us/src/device-store.js:231`
**Issue:** Every `power` key arrives inside an `a{sv}`, so the daemon decides
its type, and a `d` or `i` variant can carry NaN or a negative value. `num()`
checks only `typeof value === 'number'`, so those values pass, with these
results:

- **Non-PD current level lost.** `watts` becomes NaN or negative instead of
  null. `deriveTileText` shows the non-PD label only when
  `tier.watts === null` (device-store.js:231), so a non-PD port loses its
  "USB default power" / "1.5 A" / "3.0 A" subtitle and shows the em-dash.
- **"up to —".** A negative `requested_mw` with a positive `contract_mw` makes
  `sinkLimited` true (`contract > requested`), and the tile reads "up to —".
- **Unstable sort.** A NaN watts makes the `nullsLast` comparator return NaN,
  so the sort order is unstable and the top port is arbitrary.

`verdict-text.js` `numberFact` already requires a finite value that is 0 or
more, so the two modules disagree about what counts as a known number.
**Fix:** Treat non-finite and negative values as unknown at the single read
point:
```js
function num(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0
        ? value : null;
}
```
Add device-readers cases for `requested_mw: NaN` and `-1` on a non-PD sink
that expect `watts === null` and the matching `nonPdMode`.

### WR-03: `charging_on_hold` prints the raw `unknown` token in its detail line

**File:** `usbee@bitcreed.us/src/verdict-text.js:184-193`
**Issue:** The detail uses `daemonText(facts.charge_behaviour)`, which accepts
any non-empty string, then `formatValueForKey('battery.charge_behaviour', …)`.
That map deliberately leaves `unknown` unmapped (label-table.js:253-259), and
`formatValueForKey` returns unmapped tokens verbatim. Design spec table 4.27
defines `unknown` as "Unmappable", so a hold the kernel cannot name renders as
"Charge behavior: unknown": a raw, untranslated English token in a
user-visible row and in the notification body path.
`charging-policy.js` `token()` treats `unknown` as absent, and the battery
block follows that rule, so the battery block and the charging row now handle
the same token differently.
**Fix:** Apply the same rule here. Export the `token()` helper from
`charging-policy.js`, which has no imports, and use it:
```js
const behaviour = token(facts.charge_behaviour);   // null for '', non-string, 'unknown'
```

### WR-04: A failed or timed-out Features read turns off every optional surface for the daemon lifetime, and nothing is logged

**File:** `usbee@bitcreed.us/src/dbus-client.js:433-437, 470-479`
**Issue:** On the owner-acquired path, the Features `Properties.Get` uses a
2000 ms timeout. Any error, including a timeout or a busy bus, collapses to
`undefined`, and `featureSet(undefined)` gives an empty Set. Features is
const, and the client reads it only once per owner, so the battery block and
battery refresh stay hidden until usbeehived restarts. Phases 7-8 plan to put
network, display and Thunderbolt behind the same gate. The catch block logs
nothing, so "the battery row never shows" leaves no trace in the journal. A
missing property (`UnknownProperty`) is the case fail-safe is meant for, and a
transient timeout is not, but the code handles both the same way.
**Fix:** Log the error once with `logError(e, 'USBee: Features read failed')`,
skipping only `UnknownProperty`. For a transient error, also either retry
once, or re-read Features lazily: on popover open, while RUNNING with an
empty set, call `_readDaemonProperty(owner, 'Features', …)` again, apply the
result and emit `changed`.

## Info

### IN-01: The sequential Version and Features reads lengthen the "Daemon not running" window on every restart

**File:** `usbee@bitcreed.us/src/dbus-client.js:424-438`
**Issue:** The client stays STOPPED until a second round-trip finishes, so the
pill says "Daemon not running" while the daemon is already on the bus. If the
Features call times out, that lasts up to 2 s longer. The two reads are
independent, because Features is read only after the gate passes.
**Fix:** Issue one `org.freedesktop.DBus.Properties.GetAll` to the owner and
take `Version` and `Features` from it. Alternatively, send both `Get`s at once
and join them.

### IN-02: Translator comments never reach the template, and the merged msgid "Battery" covers two meanings

**File:** `usbee@bitcreed.us/src/popover.js:55`, `usbee@bitcreed.us/src/label-table.js:94`, `usbee@bitcreed.us/src/device-store.js:225`
**Issue:** The mandated `xgettext` command has no
`--add-comments=Translators:`, and the template has 0 `#.` lines. Every
`// Translators:` comment added in this phase is therefore invisible to
translators. Phase 6 depends on msgid merging (tile subtitles that reuse row
msgids), so this matters more now. `"Battery"` now covers three uses that
mean two things:

- the PDO supply kind in popover.js:55, a battery-type source;
- the laptop battery summary row label;
- the tile title.

Many languages use different words for these (German "Batterie" against
"Akku").
**Fix:** Add `--add-comments=Translators:` to the CLAUDE.md command and to any
CI copy of it. Give the PDO kind its own msgid, for example
`C_('pdo kind', 'Battery')`, or a distinct string.

### IN-03: The `charge_paused` detail does not check start < end, unlike the battery block

**File:** `usbee@bitcreed.us/src/verdict-text.js:163-176`
**Issue:** `batteryRowParts` drops a start threshold that is not below the end
threshold (charging-policy.js:81-82). The `charge_paused` case uses both facts
through `percentFact`, which also accepts 0. If the facts disagree, the row
reads "Charging resumes below 80% and stops at 80%." or "below 0%". The daemon
promises a start value only "when usable", so this is defensive, but the two
renderings of the same facts follow different rules.
**Fix:** Use the same rule: treat `start` as null when `start < 1` or when
`end !== null && start >= end`.

### IN-04: The Phase 6 notification tests run code the phase did not change, and the tile and notification strings have no behavioral test

**File:** `tests/notify-policy.test.js:131-144`, `tests/charging-policy.test.js:382-389`
**Issue:** The CHG-03 section asserts `isNotifiableVerdict` and
`isVerdictMuted`. Both are code-agnostic and untouched by this phase, so the
section passes whatever the Phase 6 code does. The only on-battery-specific
logic is `verdictNotificationText` and `chargingRowText` in verdict-text.js,
and `batteryStateLabel` and `nonPdModeLabel` in device-store.js, and those are
checked only by source-substring greps. A swapped mapping, for example
`charge_paused` returning "Charge limit reached", would pass the tests. The
WR-01 ordering is also untested.
**Fix:** Move the token-to-msgid choice into a zero-import helper, returning a
key such as `'charge_paused'` to be mapped to `_()` later, so bare gjs can
test it. Otherwise, inject a stub `_` so that verdict-text.js loads in tests.
Add a two-warning ordering test to device-readers.

### IN-05: The `DeviceStore.features` getter is never read, and `setFeatures` keeps the caller's Set by reference

**File:** `usbee@bitcreed.us/src/device-store.js:387, 397-399`
**Issue:** Production code reads only `hasFeature()`; `get features()` is used
by the test double alone. The getter also returns the store's internal Set,
which any caller can mutate, and that would bypass the "const per daemon
lifetime" contract with no `changed` emission.
**Fix:** Drop the getter, or return `new Set(this._features)`.

---

_Reviewed: 2026-12-08_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
