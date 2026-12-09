---
phase: 07-new-entry-kinds
plan: 04
subsystem: ui
tags: [gjs, thunderbolt, display, grouping, verdict-text, gettext, i18n, changelog]

requires:
  - phase: 07-new-entry-kinds
    provides: "07-01: gateEntries/kindFlags, gatedSnapshot, visibleDevices over the gated list; 07-02: identityKey; 07-03: isThunderbolt, displayRowParts, thunderboltRowParts"
provides:
  - "entry-kinds.js: anchorOf (per-category topology.via direction, Thunderbolt parent_id walk, own-xHCI USB tree) and groupOrder (port groups kept together, issue-first per group)"
  - "popover.js: grouped visibleDevices, ctx.anchors, applyRowGrouping indent in both render paths, anchor in the row fingerprint, Thunderbolt 'Through:' caption from the group root"
  - "stylesheet.css: .usbee-device-row-child indent, kept under the amber border"
  - "link-verdict.js: exported MAX_TREE_WALK; a typec_port's downstream via is never its anchor; dataLinkForPort falls back to the Thunderbolt router named by the port's via"
  - "verdict-text.js: dataLinkRowText over all nine data_link codes, nine trust flags, trustStateText, cableTrustVerdictText, epr_contradiction notification"
  - "popover.js: data-link row on the carrying entry; trust row with state, flags and epr_contradiction in amber"
  - "CHANGELOG [Unreleased] Phase 7 entries, regenerated po/usbee@bitcreed.us.pot, corrected ci.yml module comment"
affects: [07-verification, 08]

actuals:
  tokens: 27000
  tasks: 3
  commits: 5
plan_head_before: d6f1952fcafd8a3302332a64945603c5f810756f
plan_head_after: ae8005feb4a10bb547fcafd79724f65225da893c

tech-stack:
  added: []
  patterns:
    - "Grouping is list order plus one indent style class (applyRowGrouping), no nested submenus"
    - "Per-category direction of topology.via is decided in one place each: anchorOf for the list, deriveTopologyInfo for captions"

key-files:
  created: []
  modified:
    - usbee@bitcreed.us/src/entry-kinds.js
    - usbee@bitcreed.us/src/link-verdict.js
    - usbee@bitcreed.us/src/popover.js
    - usbee@bitcreed.us/src/verdict-text.js
    - usbee@bitcreed.us/stylesheet.css
    - tests/entry-kinds.test.js
    - tests/link-verdict.test.js
    - CHANGELOG.md
    - po/usbee@bitcreed.us.pot
    - .github/workflows/ci.yml

key-decisions:
  - "RESEARCH A4: 'grouped under' is list order plus one indent class on member rows, no nested submenus; one indent level, a member of a member attaches to the top root (inferred)"
  - "RESEARCH A2: plain USB trees are not regrouped under their Type-C port through typec_port_id; grouping reads topology.via and parent_id only (D-12) (inferred)"
  - "RESEARCH Pitfall 10: rows that survive an in-place update keep their position; indent and caption update through the anchor in the fingerprint; the next popover open rebuilds the grouped order (inferred)"
  - "A member whose anchor a filter hides falls back to its own position, ungrouped (inferred)"
  - "'Through: %s' keeps deriveTopologyInfo's immediate anchor for USB trees and displays; Thunderbolt entries get the groupOrder root's headline; the port row gets no caption for its downstream router (inferred)"
  - "dataLinkRowText keeps its one-parameter signature, so hub_limit names no hub: 'A hub on the path limits data to %s' (inferred)"
  - "Trust row: state sentence and flag sentence join with the existing '%s — %s' msgid; epr_contradiction replaces the state sentence and forces amber (inferred)"
  - "The own-xHCI dock rule (TB-02) holds by construction and is covered by spec-shaped fixtures; usbeehive 0.13.0 publishes no such join (orchestrator ruling 3)"

patterns-established:
  - "anchorOf(device, byId) / groupOrder(devices, byId, isIssue): zero-gettext grouping policy, bare-gjs tested"

requirements-completed: [DSP-02, TB-02, TB-03]

coverage:
  - id: D1
    description: "anchorOf: port never a member, display via its port, Thunderbolt chain to the port whose via names its top (else the top), own-xHCI USB tree to the router's port; cycles, over-long chains and missing parents give null"
    requirement: TB-02
    verification:
      - kind: unit
        ref: "tests/entry-kinds.test.js# entry-kinds — anchorOf"
        status: pass
    human_judgment: false
  - id: D2
    description: "groupOrder: port, dock, SSD, screen order; roots and members in input order; an issue on any member lifts the group; a filtered-away port leaves members ungrouped; always a permutation"
    requirement: DSP-02
    verification:
      - kind: unit
        ref: "tests/entry-kinds.test.js# entry-kinds — groupOrder"
        status: pass
    human_judgment: false
  - id: D3
    description: "Indented member rows in both render paths, anchor in the fingerprint, Thunderbolt caption from the group root"
    requirement: DSP-02
    verification:
      - kind: other
        ref: "tests/entry-kinds.test.js# structure: grouped rows in popover.js and stylesheet.css (DSP-02, TB-02)"
        status: pass
    human_judgment: true
    rationale: "popover.js and the stylesheet render only inside gnome-shell; the indent and group order need a Shell restart and a Thunderbolt dock with a monitor on real hardware (UAT)."
  - id: D4
    description: "A Type-C port's downstream via is no anchor; dataLinkForPort falls back to the Thunderbolt router named by the port's via"
    requirement: TB-03
    verification:
      - kind: unit
        ref: "tests/link-verdict.test.js# deriveTopologyInfo — hub depth and the tree top's via, no id parsing"
        status: pass
      - kind: unit
        ref: "tests/link-verdict.test.js# dataLinkForPort — the data_link verdict of the port's USB entry"
        status: pass
    human_judgment: false
  - id: D5
    description: "Every data_link code, the trust state, nine trust flags and epr_contradiction read as gettext text; cable_limit wording unchanged; unknown codes show the daemon summary"
    requirement: TB-03
    verification:
      - kind: other
        ref: "tests/entry-kinds.test.js# structure: the data_link family and the cable trust row (TB-03, D-13)"
        status: pass
      - kind: other
        ref: "tests/notify-policy.test.js# verdict-text.js covers every parity code"
        status: pass
    human_judgment: true
    rationale: "verdict-text.js loads only inside gnome-shell; CI covers it by source guards. A scratch gjs harness with stubbed gettext confirmed every sentence once, but the rendered rows need the hardware listed under UAT."
  - id: D6
    description: "CHANGELOG [Unreleased] Phase 7 entries, .pot regenerated with the exact command (unversioned header, only Phase 7 msgids added), ci.yml module list corrected, no version bump"
    verification:
      - kind: other
        ref: "grep -qx '\"Project-Id-Version: USBee\\n\"' po/usbee@bitcreed.us.pot && grep -q '^msgid \"Data link\"$' po/usbee@bitcreed.us.pot"
        status: pass
      - kind: other
        ref: "git diff --quiet 0ffba12 -- usbee@bitcreed.us/metadata.json"
        status: pass
    human_judgment: false
  - id: D7
    description: "Real usbeehived 0.13.0 on a private session bus: every entry passes through the gate, the parts functions, anchorOf, identityKey and groupOrder without an exception; an empty feature set drops every display and Thunderbolt entry, network section and gated verdict"
    requirement: TB-02
    verification:
      - kind: integration
        ref: "dbus-run-session -- sh -c '../usbeehive/target/release/usbeehived & ...; gjs -m <scratchpad>/live-check.js' (exit 0)"
        status: pass
    human_judgment: false

duration: 10min
completed: 2026-12-09
status: complete
---

# Phase 7 Plan 04: Grouping, data link and cable trust, phase close-out Summary

**Docks, the devices behind them and monitors now list indented under their USB-C port (anchorOf/groupOrder over topology.via and parent_id); every data_link code, the cable trust state and all nine trust flags read as USBee's own gettext text; the phase closes with CHANGELOG entries, a regenerated .pot and a live run against usbeehived 0.13.0 on a private bus.**

## Performance

- **Duration:** 10 min
- **Started:** 2026-12-09T03:17:29Z
- **Completed:** 2026-12-09T03:27:38Z
- **Tasks:** 3
- **Files modified:** 10

## Accomplishments
- `anchorOf` reads `topology.via` per category (port: downstream, never a member; display: its port; Thunderbolt: the port whose via names the chain top; USB tree top with via: the router's port) and `groupOrder` keeps each port group together, lifting the whole group on any issue. Every walk is bounded by the now-exported `MAX_TREE_WALK` with a visited set (T-07-10).
- The popover lists member rows right after their port with the `usbee-device-row-child` indent in both render paths; the anchor is part of the row fingerprint, so an open panel repaints indent and caption without moving.
- The Type-C port no longer reads "Through:" its own dock, and its data-link row falls back to the dock router's `data_link` verdict. Every other entry shows its own `data_link` row.
- `dataLinkRowText` covers all nine codes (`cable_limit` wording byte-identical), `trustFlagText` all nine flags, `trustStateText` the five states, `cableTrustVerdictText` the EPR contradiction (amber, and a gettext notification).
- CHANGELOG `[Unreleased]`, the regenerated `.pot` and the corrected CI comment close out D-18 for the phase. No version changed.

## Task Commits

1. **Task 1: Thunderbolt dock group end to end** - `5b0e200` (test, RED), `4c85f1f` (feat, GREEN). Tracer gate: auto mode, verify re-run green, expanded.
2. **Task 2: Port via direction, Thunderbolt data-link fallback, data_link family, trust row** - `a2af203` (test, RED), `cf25acd` (feat, GREEN)
3. **Task 3: Phase close-out** - `ae8005f` (chore)

## Files Created/Modified
- `usbee@bitcreed.us/src/entry-kinds.js` - anchorOf, groupOrder; imports deriveTopologyInfo and MAX_TREE_WALK
- `usbee@bitcreed.us/src/link-verdict.js` - exported MAX_TREE_WALK, port via direction in deriveTopologyInfo, Thunderbolt fallback in dataLinkForPort
- `usbee@bitcreed.us/src/popover.js` - grouped visibleDevices, gatedSnapshot.byId, ctx.anchors, applyRowGrouping, fingerprint anchor, Thunderbolt caption, data-link row on every entry, full trust row, nine-code TRUST_FLAG_ORDER
- `usbee@bitcreed.us/src/verdict-text.js` - data_link switch, six more trust flags, trustStateText, cableTrustVerdictText, epr_contradiction notification
- `usbee@bitcreed.us/stylesheet.css` - member row indent (28px; 25px plus the 3px border on a warning row)
- `tests/entry-kinds.test.js`, `tests/link-verdict.test.js` - behavior tests and source guards
- `CHANGELOG.md`, `po/usbee@bitcreed.us.pot`, `.github/workflows/ci.yml` - close-out

## Decisions Made
The plan objective's inferred decisions were applied as written (see `key-decisions`). Additional inferred choices:
- `groupOrder` treats an entry without a string id as a root and emits a root's members only once even if two roots share an id, so the result is always a permutation of the input.
- The indent is 28px of left padding (about one icon width plus spacing); on a member row with the amber border it is 25px, so the icon lines up with the other members. The exact value is a visual call for UAT.
- `trustStateText` shows an unrecognized state token verbatim (DSP-04), and `unknown` / empty gives no sentence, so a cable with only `unknown` state and no named flag gets no trust row.
- The CHANGELOG renumber bullet says the device is treated as the same device and does not promise mutes carry over, since 07-02 moves per-id state but this plan did not re-verify mute keys.

## Deviations from Plan

None in scope. The plan was executed as written.

Note on commit trailers: this executor runs on Claude Opus 5.5, so its commits carry `Co-Authored-By: Claude Opus 5.5` (with the requested `Claude-Session` line) rather than the `Claude Sonnet 5.5` line in the dispatch prompt. Attribution follows the model that actually wrote the code.

## Verification

- Full suite, `sh -c 'for t in tests/*.test.js; do gjs -m "$t" > /dev/null || exit 1; done'`: exit 0. Per-file `ok` counts (read through `rtk bypass`, 0 FAIL each): charging-policy 214, daemon-status 160, dbus-client 260, device-readers 127, entry-kinds 280, forward-compat 217, interface-sweep 52, link-verdict 313, notify-policy 157, property-policy 163, renumber-coalescer 32, service-probe 88, store-mutations 48, verdict-mutes 63, wire-unpack 46. Total 2220.
- Every task's acceptance greps re-run and PASS (anchorOf/groupOrder exports 2, MAX_TREE_WALK export 1, groupOrder( 2, applyRowGrouping(row, 3, applyRowHeader signature 1, issue literals 2, indent class 2; data_link cases 8, flag cases 6, trustStateText 1, 'Cable data limit' 1, dataLinkRowText(verdict) 1, verdictOf(device, 'data_link') 1, 'reserved_current' 1, typec_port check 1; .pot msgids Ethernet/PnP ID/Data link/Top mode/Through: %s each 1, Project-Id-Version: USBee 1, one [Unreleased], metadata.json unchanged since 0ffba12, ci.yml names entry-kinds).
- `.pot` diff inspected against the previous template: 0 msgids removed, 96 added (all Phase 7: the 07-01 labels and network text, 07-03 display and Thunderbolt text, this plan's data-link and trust text); no existing block changed except reference lines; four existing msgids (`DisplayPort`, `Thunderbolt`, `%s (%s)`, `%s — %s`) moved because Phase 7 code now uses them earlier in input order; `POT-Creation-Date` changed; header still `Project-Id-Version: USBee`.
- Scratch gjs harness (stubbed gettext, scratchpad only) printed every new data_link, trust state, trust flag, EPR and notification sentence once; each read as specified, with the shorter variant when a fact is missing.

### Live check (private session bus, usbeehived 0.13.0)

Run as `dbus-run-session -- sh -c '../usbeehive/target/release/usbeehived & pid=$!; gdbus wait --session --timeout 10 org.usbeehive.Devices && gjs -m <scratchpad>/live-check.js; rc=$?; kill $pid; exit $rc'`. Exit 0, LIVE CHECK PASSED. The user's own usbeehived (pid 2398) and GNOME Shell were never touched; no private daemon was left running.

- Version `0.13.0`; Features include `network`, `display`, `thunderbolt`, `drm`, `ethtool` and every `verdict:*` family.
- 14 entries: `usb_device` 9, `hub` 4, `display` 1 (no `typec_port`, Thunderbolt or network entry on this machine at run time).
- Verdicts seen: `data_rate:at_capability` 1, `data_rate:below_capability` 1, `hub_power:within_budget` 1, `display:unknown_mode` 1.
- Full features keep all 14 entries; an empty feature set drops the display entry, every network section and every network/display/data_link/cable_trust verdict, and keeps the other 13.
- networkRowParts, displayRowParts, thunderboltRowParts, anchorOf, identityKey and groupOrder ran on every entry without an exception; groupOrder returned the same ids; no anchors (the display carries no `topology.via`), so nothing grouped.

## Issues Encountered
None.

## User Setup Required
None - no external service configuration required.

## Phase UAT (needs hardware or a Shell restart)
- **Shell restart** to load the new popover code (Wayland: re-login). Never via `gnome-extensions install --force` over the symlinked dev install.
- **Thunderbolt dock** on a USB-C port: the port row, then the dock, the devices behind it and a monitor on that port, indented; an issue on any of them lifts the group; the port row shows the dock's data-link sentence and no "Through:" caption; the dock and its devices read "Through: USB-C Port N"; replugging it does not toast an unplug and a plug (renumber).
- **Monitor on DisplayPort Alt Mode**: Connector, PnP ID, Top mode, Live mode, Display and lane Detail rows; the monitor groups under its port.
- **USB Ethernet adapter with carrier**: rate, duplex, errors, and the two network findings when they apply.
- **Live renumber**: a monitor or dock coming back under a new id raises no notification pair.
- **Own-xHCI dock**: cannot be exercised with usbeehive 0.13.0 data (it publishes `topology.via` on no USB entry); covered only by spec-shaped fixtures.
- **Indent value**: whether 28px reads as one level under the port in the Shell theme.

## Known Stubs
None.

## Next Phase Readiness
All four Phase 7 plans have SUMMARYs; the phase is ready for verification (`/gsd-verify-work 7`) and the hardware UAT above. No blockers.

## Self-Check: PASSED
- Files: every key-files entry exists on disk.
- Commits 5b0e200, 4c85f1f, a2af203, cf25acd, ae8005f are ancestors of HEAD.
- Acceptance criteria and plan-level verification re-run: all PASS.

---
*Phase: 07-new-entry-kinds*
*Completed: 2026-12-09*
