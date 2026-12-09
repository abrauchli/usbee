---
phase: 07-new-entry-kinds
verified: 2026-12-08T21:55:00Z
status: human_needed
score: 5/5 must-haves verified
covered_files:
  - ".planning/phases/07-new-entry-kinds/07-01-PLAN.md"
  - ".planning/phases/07-new-entry-kinds/07-01-SUMMARY.md"
  - ".planning/phases/07-new-entry-kinds/07-02-PLAN.md"
  - ".planning/phases/07-new-entry-kinds/07-02-SUMMARY.md"
  - ".planning/phases/07-new-entry-kinds/07-03-PLAN.md"
  - ".planning/phases/07-new-entry-kinds/07-03-SUMMARY.md"
  - ".planning/phases/07-new-entry-kinds/07-04-PLAN.md"
  - ".planning/phases/07-new-entry-kinds/07-04-SUMMARY.md"
  - "usbee@bitcreed.us/src/dbus-client.js"
  - "usbee@bitcreed.us/src/device-store.js"
  - "usbee@bitcreed.us/src/entry-kinds.js"
  - "usbee@bitcreed.us/src/label-table.js"
  - "usbee@bitcreed.us/src/link-verdict.js"
  - "usbee@bitcreed.us/src/notify-policy.js"
  - "usbee@bitcreed.us/src/popover.js"
  - "usbee@bitcreed.us/src/property-policy.js"
  - "usbee@bitcreed.us/src/renumber-coalescer.js"
  - "usbee@bitcreed.us/src/verdict-text.js"
covered_digest: "v4:sha256:f12d9ba1a904b939042314fee399f7c632cac697c0e46dfaa19f2a7ea3c70bb2"
behavior_unverified: 0
human_verification:
  - test: "Plug a USB Ethernet adapter (this machine has an RTL8153) into a daemon that lists network and ethtool; open the popover and expand its row."
    expected: "An Ethernet row reads e.g. '1000 Mb/s full duplex', with ', limited by the 480 Mb/s USB link' when usb_link_limits is raised; 'No link' with the cable out; an Errors row only when a counter is above zero. A usb_link_limits / below_adapter_maximum notice sorts the adapter row up, gives it the issue border and counts in the header issue number, while the tile stays neutral."
    why_human: "popover.js imports gnome-shell resources and cannot load under bare gjs; the row builders are covered by pure-function tests and source guards only. Needs a Shell restart."
  - test: "Attach a Thunderbolt/USB4 dock with monitors behind it (and, separately, a monitor on a plain USB-C DP alt-mode port)."
    expected: "The Type-C port or dock row is followed by its devices, monitors and routers, each indented (usbee-device-row-child). Monitor details show Connector with type, PnP ID, Top mode, Live mode and a Display row (plus 'DisplayPort on N lanes'). The Thunderbolt row reads 'Generation N, <class>' and Host maximum appears; no 'USB' wording on the Thunderbolt entry. Data link and Cable trust rows read from trust.state and trust.flags."
    why_human: "Hardware, and the indent is a CSS class that only renders inside gnome-shell."
  - test: "Re-enumerate a dock (replug, or sleep and resume) and watch notifications."
    expected: "No separate 'unplugged' then 'plugged' toast for the same dock or monitor; a genuine unplug still toasts after the hold window. Two identical monitors renumbered together toast nothing."
    why_human: "Live renumbering needs a Thunderbolt dock; the coalescer state machine is unit-tested with a fake clock, the DBusClient wiring with doubles, but never against a live daemon event stream."
  - test: "Start the extension against a daemon whose Features omits network / display / thunderbolt (and ethtool / drm), then against one that lists them, restarting or re-reading Features."
    expected: "Without the flags no Ethernet row, monitor or Thunderbolt row, group or notification appears and the journal shows no error; with them they appear, and a late Features re-read repaints open rows."
    why_human: "The gate logic is verified here; the end-to-end repaint inside a running Shell is not."
  - test: "Open the popover with a monitor listed beside USB devices."
    expected: "The header reads 'N USB devices' counting only USB entries (WR-05 inferred decision: a monitor is listed but not counted). Confirm this wording is acceptable."
    why_human: "Product/wording decision recorded as inferred in 07-REVIEW-FIX.md."
---

# Phase 7: New entry kinds Verification Report

**Phase Goal:** USB Ethernet adapters, monitors and Thunderbolt/USB4 devices appear in the popover with their link story, grouped under the Type-C port or dock they hang off, and each surface exists only when the running daemon advertises it in `Features`.
**Verified:** 2026-12-08
**Status:** human_needed
**Re-verification:** No, initial verification

All code-level evidence supports the goal. Nothing in the codebase contradicts it. The remaining items need hardware or a Shell restart, as in Phases 5 and 6.

## Goal Achievement

### Observable Truths (ROADMAP success criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | Without the network/display/Thunderbolt (or ethtool/drm) Features their rows, groups and text do not appear and nothing raises; with them they do | VERIFIED | `entry-kinds.js` `kindFlags` / `gateEntries` (CATEGORY_FLAG, FAMILY_FLAG, ETHTOOL/DRM key tables, copy-on-write). Wired at one point: `popover.js` `gatedSnapshot()` feeds list, byId, rows and fingerprint (`kinds` in `rowFingerprint`); `device-store.js` `tileText` uses `gateEntries`; notifier gated through `store.entryAllowed` / `verdictAllowed` (`dbus-client.js` lines 642, 847). My own gjs spot check: an all-false flag set drops the `display` and `thunderbolt_device` entries, strips the `network` section and the `network` verdict while keeping the `charging` verdict, and leaves the input untouched; an all-true set keeps them. |
| 2 | A USB Ethernet adapter shows a link row ("1000 Mb/s full duplex, limited by ..."); `usb_link_limits` and `below_adapter_maximum` read in gettext and move the tile and sort at the daemon's severity | VERIFIED | `networkRowParts` (spot check: speed 1000, full, carrier, up). `popover.js` `buildNetworkBlock` composes rate + duplex, "No link", Errors row. `verdict-text.js` `networkLinkRowText` builds both codes from code and facts, never the summary. `link-verdict.js` `hasLinkIssue` counts both notices (line ~601); `device-store.js` header comments and `hasIssue` path unchanged. Tests pass. |
| 3 | A monitor shows connector, type, PnP id, EDID top mode, live mode and status (plus DP lanes), sits under its port or dock, and unknown tokens/codes degrade neutrally; display codes read in gettext | VERIFIED | `displayRowParts` + `buildDisplayBlock` (Connector, PnP ID, Top mode, Live mode, Display, Detail). `displayVerdictText` covers `fine`, `below_monitor_maximum`, `adapter_limit`, `unknown_mode`, with a verbatim-summary default (DSP-04). Spot check: connector type `weird` is kept verbatim, no raise. `typec.dp_lanes` is in KNOWN_KEYS (default tier) with label "DisplayPort lanes". Grouping: `anchorOf` display case uses `topology.via`; spot check placed `drm:1` under `port:1`. |
| 4 | A `tb:` entry shows generation, class and host maximum; a dock groups its devices under the Type-C port incl. docks with their own xHCI; `data_link` and `cable_trust` render from `trust.state` / `trust.flags` | VERIFIED | `thunderboltRowParts` + `buildThunderboltBlock`; `link.host_max_mbps` in property policy and label table. `anchorOf` walks `parent_id` to the chain top then finds the port whose `via` names it (spot check: `tb:0` and `tb:1` anchor to `port:1`; a port is never a member). `usb_device`/`hub` path resolves a `via` through `deriveTopologyInfo`, covering a dock's own xHCI. `dataLinkRowText` covers all 9 codes; `trustStateText` and `trustFlagText` plus `buildTrustRow` read `trust.state` and `trust.flags`. |
| 5 | A renumbered Thunderbolt domain, DRM card or MST connector does not toast a separate unplug and plug where it can tell | VERIFIED (unit and double level; see human item 3) | `renumber-coalescer.js` FIFO per slot with its own timers; `notify-policy.js` `identityKey` accepts the wire's numeric `vendor_id` (CR-01 fix present at `vendorIdPart`); `dbus-client.js` `_toastAdded` loops until the awaited snapshot is still `_pendingSnapshot` (CR-02 fix present); `removed` and `added` both go through `_coalescer.offer`. USB entries are not coalesced, since the daemon pairs them. `renumber-coalescer.test.js` and `dbus-client.test.js` pass. |

**Score:** 5/5 truths verified, 0 behavior-unverified.

### Review Fixes Confirmed In Code

| Finding | Evidence in code |
|---------|------------------|
| CR-01 numeric vendor_id | `notify-policy.js` `vendorIdPart` (u32 to `0x%04x`, string kept lowercase) |
| CR-02 stale refetch skips coalescer | `dbus-client.js` `_toastAdded` do/while on `_pendingSnapshot` |
| WR-01 identical monitors | `renumber-coalescer.js` `Map<slot, record[]>`, `_drop`, FIFO `shift()` |
| WR-02 indent under wrong anchor | `entry-kinds.js` `groupInsertIndex`, `groupsContiguous`; `popover.js` lines 515 and 528 use them and rebuild on a break |
| WR-03 notifications bypass the gate | `entryAllowed`, `verdictAllowed` exported; `DeviceStore.entryAllowed/verdictAllowed`; `dbus-client.js` `_rootAllowed` and the `_onVerdictChanged` guard (`cleared` always passes) |
| WR-04 "over 1 lanes" | `verdict-text.js` `lanes === 1` branch; msgid present once in `po/usbee@bitcreed.us.pot` |
| WR-05 USB device count | `countsAsUsbDevice` used in `popover.js` (lines 405, 555) and `device-store.js` line 316 |

IN-01 to IN-07 were out of fix scope. None blocks the goal: IN-02 (a live link with no speed shows no Ethernet row) and IN-04 (the Thunderbolt "Through:" caption is not in the row fingerprint) are cosmetic edge cases.

### Required Artifacts

| Artifact | Status | Details |
|----------|--------|---------|
| `src/entry-kinds.js` | VERIFIED | 707 lines. Exports `kindFlags`, `gateEntries`, `networkRowParts`, `displayRowParts`, `thunderboltRowParts`, `anchorOf`, `groupOrder`, plus the WR helpers. Zero gi imports, so it loads under bare gjs. |
| `src/renumber-coalescer.js` | VERIFIED | Zero imports, injected clock, wired from `dbus-client.js`. |
| `src/verdict-text.js` | VERIFIED | `networkLinkRowText`, `displayVerdictText`, `dataLinkRowText`, `trustStateText`, `trustFlagText`, `cableTrustVerdictText`. |
| `src/popover.js` | VERIFIED (source and pure helpers only) | `buildNetworkBlock`, `buildDisplayBlock`, `buildThunderboltBlock` called from `populateDeviceRowMenu`; `applyRowGrouping` toggles `usbee-device-row-child`, which is defined in `stylesheet.css`. |
| `property-policy.js`, `label-table.js` | VERIFIED | All Phase 7 keys tiered and labelled; the existing property-policy test asserts they stay in step. |
| `po/usbee@bitcreed.us.pot`, `CHANGELOG.md` | VERIFIED | New strings present; CHANGELOG has Phase 7 entries. |

### Key Link Verification

| From | To | Status |
|------|----|--------|
| `popover.js` | `entry-kinds.js` (`gateEntries`, `kindFlags`, `groupOrder`) | WIRED (`gatedSnapshot`, `visibleDevices`) |
| `device-store.js` tile text | `gateEntries` | WIRED (line 496) |
| `dbus-client.js` | `RenumberCoalescer`, `identityKey`, store gate | WIRED |
| `link-verdict.js` `hasLinkIssue` | network notices | WIRED |
| `popover.js` rows | `verdict-text.js` | WIRED |

### Data-Flow Trace (Level 4)

Row values come from the unpacked store entries (`ListDevices` / `GetDevice` through `wire-unpack.js`). The block builders read `device.sections.*` through the `*RowParts` functions, which return null on missing or invalid keys, so no static value reaches a row. FLOWING.

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Full test suite, all 15 files | `gjs -m tests/<file>.test.js` for each | all PASSED | PASS |
| Gate, grouping, row parts, identity key on hand-built entries | scratchpad `spot.js` (gjs) | matches expected, input not mutated | PASS |
| popover.js and the other gnome-shell modules parse | `node --check` | no error | PASS |

I did not touch the real usbeehived or GNOME Shell. The 07-04 SUMMARY records a live run against usbeehived 0.13.0 on a private session bus (exit 0). I did not repeat it.

### Probe Execution

None declared by the plans. SKIPPED.

### Requirements Coverage

Plan frontmatter IDs: 07-01 KIND-01, NET-01, NET-02; 07-02 KIND-02; 07-03 KIND-01, DSP-01, DSP-03, DSP-04, TB-01; 07-04 DSP-02, TB-02, TB-03. REQUIREMENTS.md maps exactly these 11 IDs to Phase 7. No orphans.

| Requirement | Source Plan | Status | Evidence |
|-------------|-------------|--------|----------|
| KIND-01 | 07-01, 07-03 | SATISFIED | `kindFlags` / `gateEntries`, single gate point plus notifier gate |
| KIND-02 | 07-02 | SATISFIED (human item 3 for live) | coalescer, `identityKey`, `_toastAdded` |
| NET-01 | 07-01 | SATISFIED | `networkRowParts`, `buildNetworkBlock` |
| NET-02 | 07-01 | SATISFIED | `networkLinkRowText`, `hasLinkIssue` |
| DSP-01 | 07-03 | SATISFIED | `displayRowParts`, `buildDisplayBlock` |
| DSP-02 | 07-04 | SATISFIED | `anchorOf` display case, `groupOrder` |
| DSP-03 | 07-03 | SATISFIED | `displayVerdictText`, `typec.dp_lanes` |
| DSP-04 | 07-03 | SATISFIED | verbatim or neutral defaults, no raise on unknown tokens |
| TB-01 | 07-03 | SATISFIED | `thunderboltRowParts`, `buildThunderboltBlock` |
| TB-02 | 07-04 | SATISFIED | Thunderbolt and USB `anchorOf` paths |
| TB-03 | 07-04 | SATISFIED | `dataLinkRowText`, `trustStateText`, `buildTrustRow` |

### Anti-Patterns Found

No TBD, FIXME or XXX markers in the files I scanned (`entry-kinds.js`, `renumber-coalescer.js`). The empty-literal matches I saw are initial state that gets overwritten, not stubs. `git status` shows only an unrelated untracked `.planning/quick-batches/260915-une/` that this phase did not create.

### Human Verification Required

See the frontmatter `human_verification` list: Ethernet adapter, Thunderbolt dock with monitors and indent, live renumber toasts, Features gate repaint in a running Shell, and the WR-05 header wording decision.

### Gaps Summary

No gaps. Every success criterion and all 11 requirement IDs have code evidence, the review fixes are present, and all 15 test files pass. Status is `human_needed` only because of the hardware and Shell-restart items above.

---

_Verified: 2026-12-08T21:55:00Z_
_Verifier: Claude (gsd-verifier)_
