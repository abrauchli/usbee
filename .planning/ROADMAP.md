# Roadmap: USBee

**Created:** 2026-05-11
**Last updated:** 2026-12-08 (milestone v3.0 Devices6: Phases 5-8 added; Phase 4 closed as shipped)
**Granularity:** coarse
**Phases:** 8 (v1.0: 1-2 shipped; v1.1: 3 shipped; v2.0: 4 shipped; v3.0: 5-8 not started)
**Coverage:** v3.0 31/31 requirements mapped (earlier milestones: 56/56, all complete)

## Overview

USBee started as a GNOME 46+ Quick Settings tile that answers "is this the
fast port?" and "why is my laptop charging slowly?" from the `usbeehive`
daemon's D-Bus interface (v1.0 and v1.1, then the Devices2 wire migration in
v2.0, with v2.1-v2.11 shipped as quick-task refinements). Milestone v3.0
"Devices6" cuts over to usbeehive 0.13's `org.usbeehive.Devices6` as a hard
cut (no `Devices5` path, no dual-interface logic) and then uses what the new
interface publishes. Phase 5 reaches feature parity on Devices6, with the
daemon's structured verdicts replacing the client-side derivation. Phase 6
builds the battery-aware charging story on top. Phase 7 adds the new entry
kinds (network adapters, displays, Thunderbolt/USB4), each gated on the
daemon's `Features` property. Phase 8 adds fault notifications and source
labels. It ships as USBee 3.0.0, requiring usbeehive 0.13.0 or later; the
release itself (version bump, CHANGELOG, tag, pack) is cut by the coordinator
after the phases and is not a phase.

## Milestones

- v1.0 MVP - Phases 1-2 (SHIPPED 2026-05-12)
- v1.1 Popover UI rework - Phase 3 (SHIPPED 2026-05-13)
- v2.0 Devices2 wire-shape migration - Phase 4 (SHIPPED 2026-05-14; v2.1-v2.11 refinements shipped as quick tasks)
- v3.0 Devices6 - Phases 5-8 (in progress)

## Phases

**Phase Numbering:**
- Integer phases (1, 2, 3): Planned milestone work
- Decimal phases (2.1, 2.2): Urgent insertions (marked with INSERTED)

Numbering is continuous across milestones; v3.0 starts at Phase 5.

<details>
<summary>v1.0 - v2.0 (Phases 1-4) - SHIPPED</summary>

Full prior text (success criteria, implementation scope, mapping rationale)
is in git history at `f5819ad` and the v2.0 phase archive under
`.planning/milestones/v2.0-phases/`. USBee is not published on
extensions.gnome.org; every release ends at the GitHub Release.

- [x] **Phase 1: Tile, Popover, Hotplug, Daemon-Missing State** (v0.1, completed 2026-05-11)
- [x] **Phase 2: Notifications, Preferences, EGO Submission Polish** (v1.0, completed 2026-05-12)
- [x] **Phase 3: Popover UI Rework - Accordion Rows, Class Icons, Issue-First Sort** (v1.1, completed 2026-05-13)
- [x] **Phase 4: Devices2 wire-shape migration** (v2.0, completed 2026-05-14)

### Phase 1: Tile, Popover, Hotplug, Daemon-Missing State
**Goal**: Users glance at the Quick Settings tile for USB-C charging state and the fastest link, open the popover for a per-port diagnostic and live device list, and see a self-recovering empty state when `usbeehive` is not running.
**Requirements**: TILE-01..04, LIST-01..06, DIAG-01..02, LIVE-01..03, STATE-01..03, STATE-05, PACK-04..05
**Plans**: 2/2 complete

### Phase 2: Notifications, Preferences, EGO Submission Polish
**Goal**: One non-spammy notification per degraded port with a persisted per-port mute, an Adwaita preferences window, gettext scaffolding and packaging.
**Requirements**: NOTIF-01..04, PREFS-01..04, STATE-04, PACK-01..03, PACK-06
**Plans**: 2/2 complete

### Phase 3: Popover UI Rework - Accordion Rows, Class Icons, Issue-First Sort
**Goal**: A per-device accordion popover matching the Wi-Fi/Bluetooth row pattern, with class-derived icons, issue-first sort and an Adwaita-coherent detail panel.
**Requirements**: UI-01..05
**Plans**: 1/1 complete

### Phase 4: Devices2 wire-shape migration
**Goal**: Cut over to `org.usbeehive.Devices2`, delete the bullet-prose regex layer, add the label table and `device_class` icon table, gate on the daemon `Version` with a distinct "Daemon out of date" state, and surface driver-less devices and outbound charging.
**Requirements**: WIRE-01..04, CLEAN-01..03, DISP-01..05, COMPAT-01..02, REL-01..03
**Plans**: 3/3 complete (04-03 shipped v2.0.0 as a GitHub Release; the planned EGO upload was not pursued)

</details>

### v3.0 Devices6 (in progress)

**Milestone Goal:** Cut over to usbeehive 0.13's `org.usbeehive.Devices6` as a hard cut and use what it newly publishes: structured verdicts, a battery-aware charging story, new entry kinds and fault reporting.

- [ ] **Phase 5: Migration core** - Feature parity on Devices6: new interface, version floor, typed unpacking, daemon verdicts, one notification path, `verdict-mutes` migration
- [ ] **Phase 6: Charging** - Battery section, the new `charging` codes, UCSI trust and no-PD ports, `on_battery_with_charger` notification
- [ ] **Phase 7: New entry kinds** - Network adapters, displays and Thunderbolt/USB4 devices with dock grouping, each gated on `Features`
- [x] **Phase 8: Faults and source labels** - `over_current` notification and count, source captions from the `sources` section (completed 2026-12-08)

## Phase Details

### Phase 5: Migration core
**Goal**: With usbeehive 0.13.0 or later running, USBee shows everything it shows today (v2.11.0) but reads it from `org.usbeehive.Devices6` alone: the daemon's verdicts replace the client-side link, hub and charging derivation, one notification path replaces the old ones, existing mutes survive, and an older daemon gets a clear update prompt. No `Devices5` path survives.
**Depends on**: Phase 4
**Requirements**: MIG-01, MIG-02, MIG-03, MIG-04, MIG-05, MIG-06, MIG-07, MIG-08, MIG-09, MIG-10, MIG-11
**Success Criteria** (what must be TRUE):
  1. With usbeehive 0.13.0 or later running, the tile and popover show what v2.11.0 showed (link, hub and alt-mode blocks, charging rows, the trust row, the USB ID row, "Driver: not bound", transport pills, the PDO list, the hub-depth caption, `topology.via` grouping and verdict-colored tile text), now read from Devices6 sections; unknown keys render verbatim and a missing key reads as unknown without raising.
  2. With a daemon older than 0.13.0 the tile and popover show the existing "Daemon out of date" state with an update command that installs a Devices6 daemon, and a search of the extension sources, `prefs.js` and tests finds no `Devices5` interface name, fixture or dual-interface branch.
  3. A user upgrading with existing `port-mutes` or `data-rate-mutes` entries stays muted: `verdict-mutes` is filled once from them, the preferences window lists the muted verdicts and can unmute them, and the old keys are marked deprecated.
  4. A warning-severity verdict raises exactly one notification keyed on (`id`, `family`) with gettext text built from the verdict `code` and `facts`, and it can be muted persistently; a notable device plug or unplug raises one toast titled from the event `members`, subject to `device-change-notify-scope`; restarting the daemon does not replay toasts for devices that were already attached.
  5. Hotplug and verdict changes update the open popover and the tile in place, a newer `generation` triggers a full refetch, a reconnected device keeps its per-id state and mute, and the usbee test suites pass against the Devices6 shape (including mute-migration, unpack, forward-compat and gate cases) with no Devices5 fixture left.
**Plans**: 7/7 plans executed

Plans:
- [x] 05-01-PLAN.md — Tracer: Devices6 interface XML, typed wire unpacking and the 0.13.0 version gate end to end; forward-compat split and CI test glob
- [x] 05-02-PLAN.md — Store and client: verdict-driven tiers and icons, VerdictChanged/DevicesChanged subscriptions, generation refetch, reconnected id moves
- [x] 05-03-PLAN.md — Typed property tiers and section.key labels with typed value formatting
- [x] 05-04-PLAN.md — link-verdict on daemon verdicts and typed keys; topology and data_link helpers
- [x] 05-05-PLAN.md — verdict-mutes schema and migration, prefs mute list, single verdict notification path, members-titled device-change toasts
- [x] 05-06-PLAN.md — Popover detail panel on Devices6 sections, hub-depth and via captions, live in-place popover refresh
- [x] 05-07-PLAN.md — Last Devices5 mentions removed with a permanent CI sweep, CHANGELOG [Unreleased], .pot regeneration, phase gate

### Phase 6: Charging
**Goal**: Laptop users get an honest answer to "why is my laptop charging slowly?": battery-aware states replace misleading low-wattage diagnoses, the one actionable case (running on battery with a charger attached) is notified, and untrusted or non-PD power data is never presented as a negotiated contract. This phase also introduces the `Features` read-side gate, first used for `battery`, which Phases 7 and 8 reuse.
**Depends on**: Phase 5
**Requirements**: CHG-01, CHG-02, CHG-03, CHG-04, CHG-05
**Success Criteria** (what must be TRUE):
  1. On a Type-C port where the daemon lists `battery` in `Features`, the port shows a battery row (name, status, capacity percent, charge thresholds, charge behaviour, charge type, AC online); where `battery` is not listed, no battery row appears and nothing errors.
  2. While the battery is full, at its charge limit, paused or held by firmware (any of the seven new `charging` codes), the tile and the port row read "Charging paused", "Charge limit reached" or the matching state, in gettext text built from `code` and `facts`, instead of a low-wattage "slow charger" diagnosis.
  3. Running on battery with a charger attached raises one `on_battery_with_charger` notification through the single verdict path; muting it for that (`id`, `family`) silences it and the mute appears in the preferences window.
  4. A port whose `power.contract_trusted` is false shows no negotiated wattage, and a port without USB PD shows "USB default power", "1.5 A" or "3.0 A" with no contract, `contract_trusted` or PD-revision row.
**Plans**: 2/2 plans executed

Plans:
- [x] 06-01-PLAN.md — Tracer: the `Features` gate from the daemon to the store, then the battery row on Type-C ports and a GetDevice refresh on popover open (CHG-01)
- [x] 06-02-PLAN.md — Tracer: honest tile tiers (battery states, on-battery warning, trusted wattage, non-PD level), popover power rows, gettext text for the eight charging codes, CHANGELOG and .pot (CHG-02..05)
**UI hint**: yes

### Phase 7: New entry kinds
**Goal**: USB Ethernet adapters, monitors and Thunderbolt/USB4 devices appear in the popover with their link story, grouped under the Type-C port or dock they hang off, and each surface exists only when the running daemon advertises it in `Features`.
**Depends on**: Phase 6
**Requirements**: KIND-01, KIND-02, NET-01, NET-02, DSP-01, DSP-02, DSP-03, DSP-04, TB-01, TB-02, TB-03
**Success Criteria** (what must be TRUE):
  1. Against a daemon whose `Features` does not list the network, display or Thunderbolt surfaces (or `ethtool` and `drm`), their rows, groups and text do not appear and nothing raises; against a daemon that lists them, they do.
  2. A USB Ethernet adapter shows a link row from its network data, such as "1000 Mb/s full duplex, limited by USB 2.0" (speed, duplex, carrier, operstate, error counts, adapter maximum); `usb_link_limits` and `below_adapter_maximum` read in gettext text and move the tile and the issue-first sort at the daemon's severity.
  3. A monitor (`drm:` entry) shows its connector, connector type, PnP id, EDID top mode, live mode and live-mode status (plus DisplayPort lane count where the Type-C port reports it), sits under the Type-C port or dock it hangs off, and unknown connector types, modes or display verdict codes render neutrally or verbatim without raising; the `display` verdict codes read in gettext.
  4. A Thunderbolt/USB4 entry (`tb:`) shows its generation, class and host maximum; a dock groups its devices under the Type-C port, including docks with their own xHCI; the `data_link` and `cable_trust` families render, and the cable trust row reads from `trust.state` and `trust.flags`.
  5. When a Thunderbolt domain, DRM card or MST connector is renumbered (the daemon sends `removed` plus `added`, never `reconnected`), USBee does not toast a separate unplug and plug where it can tell it is the same device.
**Plans**: 4/4 plans executed

Plans:
**Wave 1**
- [x] 07-01-PLAN.md — Tracer: the Features gate from the store to the list and tile, then the USB Ethernet link row and its two network findings; tiers and labels for every Phase 7 key (KIND-01, NET-01, NET-02)
- [x] 07-02-PLAN.md — Tracer: hold-and-pair coalescing of renumbered display and Thunderbolt toasts with per-id state moves (KIND-02)

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 07-03-PLAN.md — Tracer: monitor rows and display findings, Thunderbolt generation and class, icons, no USB wording on Thunderbolt entries (DSP-01, DSP-03, DSP-04, TB-01)

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 07-04-PLAN.md — Tracer: grouping under the Type-C port or dock, the port via fix, the full data_link family and cable trust row; CHANGELOG, .pot, private-bus live check (DSP-02, TB-02, TB-03)
**UI hint**: yes

### Phase 8: Faults and source labels
**Goal**: Users are told about a hub port over-current fault, and every value that is only a claim carries a caption saying where it came from, so an e-marker rating is never read as a measurement. The captions annotate values on the rows built in Phases 5-7, which is why this is the last pass over the rendering surface.
**Depends on**: Phase 7
**Requirements**: FLT-01, FLT-02, SRC-01, SRC-02
**Success Criteria** (what must be TRUE):
  1. An `over_current` fault (severity `warning`) raises one notification through the single verdict path, and muting it for that (`id`, `family`) silences it.
  2. A device whose data carries `kernel.over_current_count` shows the count in its detail panel; without the key, no such row appears.
  3. Where the daemon lists `sources` in `Features`, values carry a small caption naming their source (`emarker_claim`, `charger_claim`, `negotiated`, `measured`, `descriptor`, `database`, `kernel`), so a cable rating from an e-marker reads as a claim rather than a measurement.
  4. A source token USBee does not know, or a daemon that lacks the `sources` section, produces no caption and no error.
**Plans**: 2/2 plans complete

Plans:
**Wave 1**
- [x] 08-01-PLAN.md — Tracer: the over_current fault from the Features gate to the gettext notification and the fault mute label; the Over-current events row with a value-dependent tier; the header counting every listed row (FLT-01, FLT-02, WR-05)

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 08-02-PLAN.md — Tracer: source token lookup, caption table and caption slot through the generic property loop, then the dedicated rows; CHANGELOG and .pot (SRC-01, SRC-02)
**UI hint**: yes

## Progress

**Execution Order:**
Phases execute in numeric order: 1 → 2 → 3 → 4 → 5 → 6 → 7 → 8

| Phase | Milestone | Plans Complete | Status | Completed |
|-------|-----------|----------------|--------|-----------|
| 1. Tile, Popover, Hotplug, Daemon-Missing State | v1.0 | 2/2 | Complete | 2026-05-11 |
| 2. Notifications, Preferences, EGO Submission Polish | v1.0 | 2/2 | Complete | 2026-05-12 |
| 3. Popover UI Rework | v1.1 | 1/1 | Complete | 2026-05-13 |
| 4. Devices2 wire-shape migration | v2.0 | 3/3 | Complete | 2026-05-14 |
| 5. Migration core | v3.0 | 7/7 | In Progress | - |
| 6. Charging | v3.0 | 2/2 | In Progress | - |
| 7. New entry kinds | v3.0 | 4/4 | In Progress | - |
| 8. Faults and source labels | v3.0 | 2/2 | Complete    | 2026-12-08 |

## Coverage Map

All 31 v3.0 requirements are mapped to exactly one phase. No orphans, no duplicates. The 56 requirements of v1.0, v1.1 and v2.0 (34 + 5 + 17) are all complete (Phases 1-4).

| Requirement | Phase |
|-------------|-------|
| MIG-01, MIG-02, MIG-03, MIG-04, MIG-05, MIG-06, MIG-07, MIG-08, MIG-09, MIG-10, MIG-11 | Phase 5 |
| CHG-01, CHG-02, CHG-03, CHG-04, CHG-05 | Phase 6 |
| KIND-01, KIND-02 | Phase 7 |
| NET-01, NET-02 | Phase 7 |
| DSP-01, DSP-02, DSP-03, DSP-04 | Phase 7 |
| TB-01, TB-02, TB-03 | Phase 7 |
| FLT-01, FLT-02 | Phase 8 |
| SRC-01, SRC-02 | Phase 8 |

**Phase 5 count:** 11 requirements (MIG x 11)
**Phase 6 count:** 5 requirements (CHG x 5)
**Phase 7 count:** 11 requirements (KIND x 2, NET x 2, DSP x 4, TB x 3)
**Phase 8 count:** 4 requirements (FLT x 2, SRC x 2)
**Total:** 31 / 31 v3.0 requirements mapped

### Mapping Rationale

- **Phase 5 holds all of MIG** because Devices6 is a single atomic wire bump and a hard cut: the interface declaration, version floor, unpacking, key map, daemon verdicts, notifier, D-Bus client, rendering and tests only make sense together (consumer spec section 10 steps 1-10 land in one release; intermediate states are development commits, never released). The consumer spec's step order is the dependency order for plans inside the phase.
- **Phase 6 is separate from Phase 5** because it is new behavior, not parity: the `battery` section and seven new `charging` codes are the most user-visible win on laptops and need the verdict path from Phase 5 to exist. CHG-03 rides the single notification path built in MIG-07.
- **Phase 7 groups network, display and Thunderbolt** because they share one mechanism: new entry kinds or sections gated on `Features` and grouped through `topology.via`. KIND-01 is the rule that all three obey; it is verified here against the surfaces it names. The `Features` read-side gate itself is first built in Phase 6 for `battery` and reused. KIND-02 ("where usbee can tell") needs its detection rule fixed during planning.
- **Phase 8 holds faults and sources** because both are small, additive and independent of the entry kinds; FLT reuses the single notification path and SRC reuses the `Features` gate. Neither is large enough to stand as its own phase at coarse granularity.
- **The release is not a phase.** Consumer spec section 10 step 11 (version bump, CHANGELOG, `README.md` install note, pack) is cut by the coordinator after Phase 8.

---
*Roadmap created: 2026-05-11*
*v1.1 milestone added: 2026-05-13 (Phase 03)*
*v2.0 milestone added: 2026-05-14 (Phase 04)*
*v3.0 milestone added: 2026-12-08 (Phases 5-8: MIG x 11, CHG x 5, KIND x 2, NET x 2, DSP x 4, TB x 3, FLT x 2, SRC x 2)*
