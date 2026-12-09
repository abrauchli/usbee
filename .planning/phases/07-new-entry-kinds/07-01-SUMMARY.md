---
phase: 07-new-entry-kinds
plan: 01
subsystem: ui
tags: [gjs, features-gate, network, verdict-text, gettext, property-policy]

requires:
  - phase: 06-charging
    provides: Features plumbing (store.hasFeature, applyFeatures), charging-policy.js token(), battery gate precedent
provides:
  - "src/entry-kinds.js: kindFlags, copy-on-write gateEntries, networkRowParts (zero-import, bare-gjs tested)"
  - "One gated snapshot per popover pass (gatedSnapshot) feeding visibleDevices, byId and rows; ctx.kinds in the row fingerprint"
  - "Tile input gated through the same gateEntries call"
  - "Ethernet block (buildNetworkBlock) with the network verdict sentence and Detail row"
  - "networkLinkRowText in verdict-text.js for usb_link_limits and below_adapter_maximum"
  - "hasLinkIssue counts the two network notices"
  - "Tiers, labels, RATE_KEYS and token tables for every Phase 7 key"
affects: [07-03, 07-04]

actuals:
  tokens: 17000
  tasks: 3
  commits: 6
plan_head_before: 168246435a7fe0502b189f72388c144188ead1a1
plan_head_after: d09b782f4e673b38fe90f8962735d2e12da3c879

tech-stack:
  added: []
  patterns:
    - "Single Features gate point: a copy-on-write view of the store entries read by every popover and tile reader"
    - "Row parts in a zero-import module, gettext composition in popover.js and verdict-text.js"

key-files:
  created:
    - usbee@bitcreed.us/src/entry-kinds.js
    - tests/entry-kinds.test.js
  modified:
    - usbee@bitcreed.us/src/popover.js
    - usbee@bitcreed.us/src/device-store.js
    - usbee@bitcreed.us/src/label-table.js
    - usbee@bitcreed.us/src/link-verdict.js
    - usbee@bitcreed.us/src/verdict-text.js
    - usbee@bitcreed.us/src/property-policy.js
    - tests/link-verdict.test.js
    - tests/property-policy.test.js

key-decisions:
  - "One gate point: gateEntries returns a copy-on-write view; the popover (list, byId, rows) and the tile read it; the notifier still reads the raw store (inferred, plan objective)"
  - "Feature map: display category needs display; thunderbolt_device/peer need thunderbolt; network section needs network; network.adapter_max_mbps and below_adapter_maximum need ethtool; display.live_* size/refresh need drm (live_mode_status kept); network/display/data_link/cable_trust verdict families need verdict:<family> (inferred)"
  - "NET-02 severity: both network codes are daemon notices that join hub over_budget in hasLinkIssue (row border, issue-first sort, header count); tile Tier 0 stays warning-only (orchestrator ruling 1)"
  - "Link wording: 'limited by the 480 Mb/s USB link' via formatRate over usb_speed_mbps; no USB version name invented (orchestrator ruling 2)"
  - "Detail tier in D-04/D-11 read as the technical tier (Interface, Adapter maximum, EDID version, Thunderbolt route/depth) (inferred)"
  - "No-link rule: carrier false or an operstate other than up reads 'No link'; an operstate other than up/down adds its label, e.g. 'No link (dormant)'; the network verdict sentence applies only to a live link (inferred)"

patterns-established:
  - "gatedSnapshot(store) once per render pass; buildRenderContext(store, flags, snapshot)"
  - "A DROPPED sentinel in gateEntry so a null element of a malformed list is kept as is"

requirements-completed: [KIND-01, NET-01, NET-02]

coverage:
  - id: D1
    description: "Features gate drops display and Thunderbolt entries, strips the network section, ethtool and drm keys and gated verdict families, without mutating input or throwing"
    requirement: KIND-01
    verification:
      - kind: unit
        ref: "tests/entry-kinds.test.js# entry-kinds — gateEntries*"
        status: pass
    human_judgment: false
  - id: D2
    description: "Popover list, byId map, rows and the tile read the gated view; row fingerprint carries ctx.kinds so a late Features read repaints"
    requirement: KIND-01
    verification:
      - kind: other
        ref: "tests/entry-kinds.test.js# structure: entry-kinds.js and its consumers"
        status: pass
    human_judgment: false
  - id: D3
    description: "Ethernet row: '1000 Mb/s full duplex', 'No link' when down, Errors row only for nonzero counts"
    requirement: NET-01
    verification:
      - kind: unit
        ref: "tests/entry-kinds.test.js# entry-kinds — networkRowParts"
        status: pass
    human_judgment: true
    rationale: "Row text composition lives in popover.js (gettext, Shell-only); only source guards and row parts are unit-tested. Visual check needs the Shell, deferred to Plan 07-04's private-bus check and hardware UAT."
  - id: D4
    description: "usb_link_limits and below_adapter_maximum: gettext sentences from code and facts, hub culprit by headline, issue-first sort and header count"
    requirement: NET-02
    verification:
      - kind: unit
        ref: "tests/link-verdict.test.js# hasLinkIssue"
        status: pass
      - kind: other
        ref: "tests/entry-kinds.test.js# structure: the network verdict text (NET-02)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Every Phase 7 key has a tier and a label; connector type, live mode and Thunderbolt class token tables"
    requirement: KIND-01
    verification:
      - kind: unit
        ref: "tests/property-policy.test.js# Phase 7 keys have a tier (KIND-01)"
        status: pass
    human_judgment: false

duration: 9min
completed: 2026-12-09
status: complete
---

# Phase 7 Plan 01: Features gate and USB Ethernet link row Summary

**A single copy-on-write Features gate (`gateEntries`) now feeds the popover and the tile. A USB Ethernet adapter gets a gettext link row such as "1000 Mb/s full duplex, limited by the 480 Mb/s USB link", and the row is treated as an issue for the two network notices. Every Phase 7 key now has a tier and a label.**

## Performance

- **Duration:** 9 min
- **Started:** 2026-12-09T02:50:44Z
- **Completed:** 2026-12-09T02:59:35Z
- **Tasks:** 3
- **Files modified:** 10

## Accomplishments
- New zero-import `src/entry-kinds.js`: `kindFlags`, `gateEntries`, `networkRowParts`, run under bare gjs by `tests/entry-kinds.test.js` (100 checks).
- `popover.js` takes one `gatedSnapshot` per pass. `visibleDevices`, `byId`, the rows and the header count all read it, and `rowFingerprint` carries `kinds: ctx.kinds` (D-03). `device-store.js` `tileText` feeds `deriveTileText` the same gated list.
- `buildNetworkBlock` renders the Ethernet row: rate and duplex, "No link", or "No link (dormant)". It adds an Errors row only for nonzero counts. The network verdict is folded in through `networkLinkRowText`, with a neutral Detail row.
- `hasLinkIssue` counts `usb_link_limits` and `below_adapter_maximum`. `hasIssue` itself is unchanged.
- Property tiers for 18 dedicated, 12 technical and 3 default Phase 7 keys. Also 15 labels, 5 rate keys, and the duplex, operstate, connector type, live mode and Thunderbolt class token tables.

## Task Commits

1. **Task 1: Feature gate and Ethernet facts row (tracer)**: `92ab579` (test), `d0b9fbd` (feat). Tracer gate: auto mode, verify re-run passed, so the remaining tasks went ahead.
2. **Task 2: Network verdict codes**: `4f41ffd` (test), `4a472f2` (feat)
3. **Task 3: Tiers, labels, rate keys, token tables**: `8e9ed12` (test), `d09b782` (feat)

## Files Created/Modified
- `usbee@bitcreed.us/src/entry-kinds.js`: Features flags, gate, network row parts
- `tests/entry-kinds.test.js`: unit tests plus source guards over popover.js, device-store.js, verdict-text.js
- `usbee@bitcreed.us/src/popover.js`: gatedSnapshot, gated visibleDevices/buildRenderContext, ctx.kinds in fingerprint, buildNetworkBlock
- `usbee@bitcreed.us/src/device-store.js`: gated tile input; hasIssue JSDoc names the network notices (body unchanged)
- `usbee@bitcreed.us/src/link-verdict.js`: hasLinkIssue network notices
- `usbee@bitcreed.us/src/verdict-text.js`: networkLinkRowText
- `usbee@bitcreed.us/src/property-policy.js`: Phase 7 tiers
- `usbee@bitcreed.us/src/label-table.js`: labels, RATE_KEYS, five token tables
- `tests/link-verdict.test.js`, `tests/property-policy.test.js`: new cases

## Decisions Made
The inferred decisions from the plan objective were applied as written (see `key-decisions` above). Additional inferred choices:
- The network verdict sentence attaches only while the link is up. A down link reads "No link" with no verdict text (the daemon publishes no network verdict for a down interface anyway, RESEARCH F5).
- For `below_adapter_maximum`, the detail line is "The cause could be the cable, the switch or the router". It lists candidates and gives no instruction (design spec 7.2).
- A verdict code this build does not know keeps the base text and shows the daemon summary verbatim as Detail. This is the plain-text fallback verdict-text.js already allows.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] A null element of a malformed list was dropped by the gate**
- **Found during:** Task 1 (GREEN run)
- **Issue:** `gateEntry` used `null` to mean "dropped", so a `null` list element vanished. The behavior spec says a non-object entry is kept as is.
- **Fix:** Added a `DROPPED` Symbol sentinel.
- **Files modified:** usbee@bitcreed.us/src/entry-kinds.js
- **Committed in:** d0b9fbd

**2. [Process] Commits on `master` despite the protected-branch guard**
- `gsd-tools query git.base-branch --is-protected master` answers `true`. The orchestrator's `<sequential_execution>` block explicitly pins the branch to `master`, and `git.branching_strategy` is `none`, so commits landed on `master` as instructed. Nothing was pushed.

**Total deviations:** 1 auto-fixed bug, 1 process note. **Impact:** none on scope.

## Test Results (full suite, `gjs -m tests/<file>.test.js`, ok counts read through `rtk bypass`)

| Suite | ok | FAIL |
|---|---|---|
| charging-policy | 214 | 0 |
| daemon-status | 159 | 0 |
| dbus-client | 219 | 0 |
| device-readers | 118 | 0 |
| entry-kinds | 100 | 0 |
| forward-compat | 217 | 0 |
| interface-sweep | 50 | 0 |
| link-verdict | 297 | 0 |
| notify-policy | 129 | 0 |
| property-policy | 163 | 0 |
| service-probe | 88 | 0 |
| store-mutations | 48 | 0 |
| verdict-mutes | 63 | 0 |
| wire-unpack | 46 | 0 |

All 14 suites exit 0 (1911 checks). The modified gettext modules (popover, device-store, label-table, verdict-text, link-verdict) also pass a `node --check` syntax pass, since they cannot load under bare gjs.

## Issues Encountered
None.

## User Setup Required
None. The `.pot` regeneration and CHANGELOG are deferred to Plan 07-04, as the plan says.

## Next Phase Readiness
Plans 07-03 and 07-04 can add display and Thunderbolt blocks on top of `ctx.kinds` and the gated snapshot. Their keys already carry tiers and labels.

## Self-Check: PASSED
