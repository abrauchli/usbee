---
phase: 08-faults-and-source-labels
verified: 2026-12-09T05:20:00Z
status: passed
score: 4/4 must-haves verified
covered_files:
  - ".planning/phases/08-faults-and-source-labels/08-01-PLAN.md"
  - ".planning/phases/08-faults-and-source-labels/08-01-SUMMARY.md"
  - ".planning/phases/08-faults-and-source-labels/08-02-PLAN.md"
  - ".planning/phases/08-faults-and-source-labels/08-02-SUMMARY.md"
  - "usbee@bitcreed.us/prefs.js"
  - "usbee@bitcreed.us/src/device-store.js"
  - "usbee@bitcreed.us/src/entry-kinds.js"
  - "usbee@bitcreed.us/src/label-table.js"
  - "usbee@bitcreed.us/src/popover.js"
  - "usbee@bitcreed.us/src/property-policy.js"
  - "usbee@bitcreed.us/src/tile.js"
  - "usbee@bitcreed.us/src/verdict-text.js"
  - "usbee@bitcreed.us/stylesheet.css"
covered_digest: "v4:sha256:e2cb00d84cab2a9cec5862ef64842308d9b2aa9d812fd4822896ff73bf8d0b63"
behavior_unverified: 0
uat_items:
  - test: "A Type-C port with an e-marked cable and a PD charger, on a daemon whose Features lists `sources`."
    expected: "The cable rows read with a dim 'e-marker claim' caption, the Charger PDOs header with 'charger claim', and the PD contract row with 'negotiated'."
    why_human: "Caption placement is a St.Label in the Shell; popover.js cannot load under bare gjs."
  - test: "A USB device, a monitor and an Ethernet adapter listed with `sources` present."
    expected: "Link row 'negotiated' (still in its verdict color) and Capability 'from descriptor'; monitor captions on PnP ID, Top mode and Live mode only; Ethernet 'negotiated' on a plain row and 'measured' on Errors; none on 'No link' or a row with a verdict clause."
    why_human: "Visual placement and color; needs a Shell restart."
  - test: "A caption beside a value that wraps to several lines."
    expected: "The caption stays on the first line, right-aligned in its own column, and is never cut (review IN-06 notes it sits at the far edge and does not share the baseline)."
    why_human: "Layout inside gnome-shell."
  - test: "A hub port that raises an over-current fault (live daemon with fault tracking, or a recorded VerdictChanged)."
    expected: "One persistent notification titled '<port or device> - Over-current fault' with the event count; muting it for that port silences it and 'Fault warnings muted' lists in prefs; the row goes amber and the panel shows an amber 'Over-current events' row near the top (not repeated at the bottom while the warning stands)."
    why_human: "A live notification in the tray and the amber row need a Shell; the notifier and popover cannot load under bare gjs."
  - test: "The 'Over-current events' row with 'Show technical details' on and off, on a device whose count is 0 and one above 0."
    expected: "Count 0 appears only under technical details; a count above 0 appears in the default panel."
    why_human: "Rendering in the Shell panel."
  - test: "The popover header with a monitor listed beside USB devices."
    expected: "Reads 'N devices' (mixed list) and 'N USB devices' when every row is a USB device; the issue subtitle is unchanged."
    why_human: "Header is built in tile.js (St, Shell UI); the wording itself is tested through popoverHeaderText."
---

# Phase 8: Faults and source labels Verification Report

**Phase Goal:** Users are told about a hub port over-current fault, and every value that is only a claim carries a caption saying where it came from, so an e-marker rating is never read as a measurement.
**Verified:** 2026-12-09
**Status:** passed
**Re-verification:** No, initial verification

All four success criteria and all four requirement IDs hold at code level, and the wire shape matches the daemon. Nothing in the codebase contradicts the goal. The remaining items (the UAT list in the frontmatter) check on-screen appearance and a live notification; they confirm presentation, not whether the logic is right, so the status is `passed` with a UAT list rather than `human_needed`.

## Goal Achievement

### Observable Truths (ROADMAP success criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | An `over_current` fault (`warning`) raises one notification through the single verdict path, and muting it for that (`id`, `family`) silences it | VERIFIED | `entry-kinds.js` adds `verdict:fault` to `FEATURE_NAMES` and `fault` to `FAMILY_FLAG`, so `verdictAllowed('fault','over_current')` is true only when the daemon lists `verdict:fault`. `dbus-client.js` `_onVerdictChanged` (line 619) applies that gate, then calls `notifier.onVerdictChanged` (the one path); `notifier.js` coalesces one notification per (id, family) and checks `isVerdictMuted(entries, id, family)` before building it. `verdict-text.js` has the `family === 'fault'` branch. My gjs spot check (stub-loaded modules): count 3 gives title "USB-C Port 2 - Over-current fault", body "The hub port reported 3 over-current events since this device was connected."; no count gives the fixed sentence "The hub port reported an over-current condition." and never the daemon summary ("DAEMON TEXT" absent); `isNotifiableVerdict('raised', warning)` true, for a `notice` false; a mute on (`usb:2-1.1`, `fault`) mutes that pair and not `charging`. `dbus-client.test.js` (line 1123) drives a VerdictChanged: without `verdict:fault` the notifier gets nothing, with it exactly one call arrives carrying the code and unpacked count. `prefs.js` maps the `fault` family to a readable subtitle for the mute list. |
| 2 | A device whose data carries `kernel.over_current_count` shows the count in its detail panel; without the key no such row appears | VERIFIED | `label-table.js` maps `kernel.over_current_count` to "Over-current events"; `property-policy.js` lists it in the default tier with `ZERO_IS_TECH_KEYS` (D-03a: 0 moves to technical details, above 0 stays in the default panel; the key always renders when present). Spot check: tier of 0 is `tech`, of 2 is `default`. `faultRowText(verdict, kernelCount)` adds an amber row only for a `fault`/`over_current` warning (WR-01 fix) and `buildPropertyLoop` skips the key then, so it is never shown twice. An absent key adds no pair from `flattenSections`, so no row. |
| 3 | Where the daemon lists `sources`, values carry a small caption naming their source (all seven tokens), so an e-marker cable rating reads as a claim | VERIFIED | `popover.js` `buildRenderContext` sets `sources: store.hasFeature('sources')`; `sourceCaptionFor` feeds `sourceTokenOf` (`property-policy.js`) into `sourceCaption` (`label-table.js`), which maps all seven `SOURCE_TOKENS` to distinct gettext captions. `buildPropertyRow` appends a dim `usbee-detail-source` label (defined in `stylesheet.css`). Cable rows go through the generic loop (`cable.max_power_mw` and `cable.speed` are default tier) with a caption from `sources[key]`; dedicated rows are captioned at link speed/capability, battery capacity and thresholds, PD contract, Charger PDOs, network, display and the fault row. Spot check: `cable.max_power_mw: emarker_claim` gives "e-marker claim"; `power.pdos: charger_claim` gives "charger claim". `shell-text.test.js` runs `sourceCaption` for every token. Display-only: `device-store.js` references neither `sourceCaption` nor `sourceTokenOf` (forward-compat guard), so tile text, notifications and sorting are untouched. |
| 4 | An unknown source token, or a daemon without the `sources` section, produces no caption and no error | VERIFIED | `sourceTokenOf` returns null for `enabled !== true`, a null/array/non-object `sources`, a non-string or unlisted token, and keys of `typec`/`topology`/`trust`/`verdicts`; it skips non-own keys (`toString` does not match) and does not throw or log. Spot check: `x.y: 'weird'` null, `sources` undefined null, feature off null, `typec.port_number` null, `toString` null; `sourceCaption('weird')` and `sourceCaption(null)` null. |

**Score:** 4/4 truths verified, 0 behavior-unverified.

### Payload shape against usbeehive

| Item | Daemon (usbeehive) | USBee |
|------|--------------------|-------|
| Fault verdict | `tests/dbus_v6_interface.rs` `over_current_rise_raises_a_fault_warning_and_the_kernel_count`: family `fault`, code `over_current`, severity `warning`, culprit `unknown`, fact `over_current_count` (u) | `verdictNotificationText`, `faultRowText`, `verdictAllowed` read exactly `fault` / `over_current` / `over_current_count`; severity must be `warning` |
| Feature token | `README.md` and `CHANGELOG.md` 0.13.0: `Features` lists `verdict:fault` | `FEATURE_NAMES` token `verdict:fault`; missing token means no notification |
| `kernel.over_current_count` | `u`, published as 0 on a device whose hub port exposes the counter, absent on a hub with no counter file (same test) | key shown when present; 0 goes to technical details (D-03a), absent shows nothing |
| `sources` | spec 4.21 and `tests/golden/active_usb4_cable.json`: flat map `"section.key": "<token>"` (for example `"cable.max_power_mw": "emarker_claim"`, `"cable.vendor": "database"`); `unknown` is the only other token | `sourceTokenOf` indexes `sources[key]` with the flat `section.key`; a token outside the seven (including `unknown`) gives no caption; `flattenSections` leaves `sources` out of the property rows |
| Not labeled | spec: `typec.*`, `topology.*`, `trust.*`, `verdicts`, ... | `NO_CAPTION_SECTIONS` excludes `typec`, `topology`, `trust`, `verdicts` |

I did not run anything against a real usbeehived or the Shell.

### Required Artifacts

| Artifact | Status | Details |
|----------|--------|---------|
| `src/verdict-text.js` | VERIFIED | `family === 'fault'` branch in `verdictNotificationText`; pure `faultRowText` |
| `src/entry-kinds.js` | VERIFIED | `verdict:fault` flag and `fault` family gate |
| `src/property-policy.js` | VERIFIED | `SOURCE_TOKENS`, `sourceTokenOf`, `ZERO_IS_TECH_KEYS`, value-dependent tier |
| `src/label-table.js` | VERIFIED | "Over-current events" label; `sourceCaption` for all seven tokens |
| `src/popover.js` | VERIFIED (source and syntax) | `sourceCaptionFor`, caption slot on `buildPropertyRow`, fault row, header `count: devices.length` and `usbOnly`; `node --check` passes. Cannot load under bare gjs |
| `src/device-store.js` / `src/tile.js` | VERIFIED | `popoverHeaderText(n, issues, usbOnly)` with ngettext pairs; `tile.js` `_setHeader` calls it. Tile Tier 3 still counts USB only (D-09) |
| `prefs.js` | VERIFIED | `fault` family has a readable mute subtitle |
| `stylesheet.css` | VERIFIED | `.usbee-detail-source` |
| `po/usbee@bitcreed.us.pot`, `CHANGELOG.md` | VERIFIED | Regenerating the template with the CLAUDE.md command gives no msgid difference (only references and dates differ); CHANGELOG has the notification, row, captions and header entries under Unreleased |

### Key Link Verification

| From | To | Status |
|------|----|--------|
| `dbus-client._onVerdictChanged` | `store.verdictAllowed`, then `notifier.onVerdictChanged` | WIRED |
| `notifier.onVerdictChanged` | `verdictNotificationText` and `isVerdictMuted` | WIRED |
| `popover.js` rows | `sourceCaptionFor` to `sourceTokenOf` to `sourceCaption` | WIRED |
| `popover.js` `populateDeviceRowMenu` | `faultRowText` and the property-loop skip | WIRED |
| `tile.js` `_setHeader` | `popoverHeaderText` with the popover's `{count, usbOnly, issues}` | WIRED |

### Data-Flow Trace (Level 4)

Caption tokens come from `device.sections.sources`, which `wire-unpack.js` produces from the daemon's `a{sv}` and which `store.replaceDevice` and `ListDevices` refresh; the Features flag comes from `store.hasFeature('sources')`. The fault row value comes from `kernel.over_current_count` or the verdict's `over_current_count` fact, both unpacked daemon data. No static value reaches a row. FLOWING.

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Fault text, row, mute, tier, label, source token and caption rules | scratchpad gjs script using `tests/shell-stub.js` (read-only) | all matched the table above | PASS |
| Template in sync | `xgettext` per CLAUDE.md into a scratch file, diff without references and dates | no msgid difference | PASS |
| `popover.js`, `tile.js` parse | `node --check` | no error | PASS |

### Test Suites (`rtk bypass gjs -m tests/<name>.test.js`, run at HEAD)

| Suite | Exit | Assertions ok | Failed |
|-------|------|---------------|--------|
| charging-policy | 0 | 214 | 0 |
| daemon-status | 0 | 160 | 0 |
| dbus-client | 0 | 275 | 0 |
| device-readers | 0 | 127 | 0 |
| entry-kinds | 0 | 349 | 0 |
| forward-compat | 0 | 255 | 0 |
| interface-sweep | 0 | 54 | 0 |
| link-verdict | 0 | 313 | 0 |
| notify-policy | 0 | 166 | 0 |
| property-policy | 0 | 247 | 0 |
| renumber-coalescer | 0 | 38 | 0 |
| service-probe | 0 | 88 | 0 |
| shell-text | 0 | 45 | 0 |
| store-mutations | 0 | 48 | 0 |
| verdict-mutes | 0 | 63 | 0 |
| wire-unpack | 0 | 46 | 0 |
| **Total** | 16 of 16 exit 0 | **2488** | **0** |

Counts are `ok` lines; each suite prints `ALL TESTS PASSED` (interface-sweep prints `all assertions passed`).

### Probe Execution

None declared by the plans. SKIPPED.

### Requirements Coverage

Plan frontmatter IDs: 08-01 FLT-01, FLT-02; 08-02 SRC-01, SRC-02. REQUIREMENTS.md maps exactly these four to Phase 8. No orphans. WR-05 (Phase 7 review item) is delivered by 08-01 as CONTEXT D-09.

| Requirement | Source Plan | Status | Evidence |
|-------------|-------------|--------|----------|
| FLT-01 | 08-01 | SATISFIED | Gate, verdict text, single notifier path, per-(id, family) mute, `dbus-client.test.js` |
| FLT-02 | 08-01 | SATISFIED | label, tier, fault row, property-loop skip |
| SRC-01 | 08-02 | SATISFIED | Seven-token caption table, caption slot, rows captioned |
| SRC-02 | 08-02 | SATISFIED | `sourceTokenOf` null paths, no log, no throw |

### Review Fixes Confirmed In Code

| Finding | Evidence |
|---------|----------|
| WR-01 amber fault with nothing flagged in the panel | `faultRowText` and the `usbee-detail-warning` row in `popover.js`; property-loop skip |
| WR-02 text guarded only by source matching | `tests/shell-stub.js` and `tests/shell-text.test.js` (45 assertions) run the fault text, header plural and captions |
| IN-01, IN-05 CHANGELOG wording and blank line | CHANGELOG reads "charger claim" on a charger's PDO list; list is tight |

IN-02, IN-03, IN-04, IN-06, IN-07 and IN-08 were out of fix scope. None blocks a success criterion. IN-06 (caption at the far right edge, not on the value's baseline) is covered by the UAT list.

### Anti-Patterns Found

No TBD, FIXME or XXX markers in the files the phase changed (the one `XXXXXX` hit is the mkdtemp template in `tests/shell-stub.js`). `identity.vendor` has no detail row, so it carries no caption; CONTEXT D-07 reads "vendor" as `cable.vendor`, which is captioned through the generic loop (RESEARCH A3, recorded in 08-02-SUMMARY). This is a recorded, inferred reading, not a gap. `git status` shows only `.planning/config.json` (modified) and `.planning/quick-batches/260915-une/` (untracked), neither created by this phase.

### Human Verification Required

See the frontmatter `uat_items`: caption look on cable, charger, link, monitor and Ethernet rows; wrapped values; the live over-current toast, its mute and the amber row; the zero-count tier toggle; the header with a monitor. They need a Shell restart or hardware, as in Phases 5 to 7.

### Gaps Summary

No gaps. Every success criterion and all four requirement IDs have code evidence that I read and exercised, the daemon payload shape matches usbeehive's tests and goldens, the review fixes are present, and all 16 suites pass (2488 assertions, 0 failed).

---

_Verified: 2026-12-09T05:20:00Z_
_Verifier: Claude (gsd-verifier)_
