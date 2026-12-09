# Musk milestone pass: v3.0 Devices6

Run late (auto, from the phase 7 plan:pre hook): Phases 4-7 have already started, so only
Phase 8 was open to applied cuts and Phase 7 cuts could only be proposals. Owner source for
every v3.0 item is the milestone brief, `.planning/MILESTONE-INPUT-usbeehive-0.13-handover.md`
(rows Network adapters, Displays, Thunderbolt / USB4, Faults, Source labels; Known limitations),
and `../usbeehive/.planning/specs/DBUS-V6-CONSUMER-SPEC.md` section 10.

| item | owner | verdict | M-id | reason |
|------|-------|---------|------|--------|
| Phase 7: New entry kinds | handover "New entry kinds" step 3 | keep | - | started (CONTEXT, RESEARCH exist) |
| KIND-01 | handover "gate UI on Features" | keep | - | |
| KIND-02 | handover Known limitations (no `reconnected` for tb:/drm:) | keep | - | |
| NET-01 | handover row Network adapters | keep | - | |
| NET-02 | handover row Network adapters (verdicts.network) | keep | - | |
| DSP-01 | handover row Displays | keep | - | |
| DSP-02 | handover row Displays ("grouped under the port or dock") | keep | - | |
| DSP-03 | handover row Displays (verdicts.display, typec.dp_lanes) | keep | - | |
| DSP-04 | consumer spec forward-compat rule (unknown tokens verbatim) | keep | - | |
| TB-01 | handover row Thunderbolt / USB4 | keep | - | |
| TB-02 | handover row Thunderbolt / USB4 ("Dock grouping, consumer spec section 7") | keep | - | own-xHCI clause inert at 0.13.0 but owned by spec section 7; covered by an existing rule plus tests |
| TB-03 | handover row Thunderbolt / USB4 (trust.state, trust.flags) | keep | - | |
| Phase 8: Faults and source labels | handover step 4 | keep | - | |
| FLT-01 | handover row Faults ("worth a notification") | keep | - | |
| FLT-02 | handover row Faults (`kernel.over_current_count`) | keep | - | |
| SRC-01 | handover row Source labels | keep | - | |
| SRC-02 | consumer spec forward-compat rule | keep | - | |

Totals: 17 items reviewed, 17 keep, 0 narrow, 0 cut, 0 merge, 0 backlog.

Run gsd_run musk stats for the estimated savings.
