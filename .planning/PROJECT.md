# USBee

## What This Is

USBee is a GNOME 46+ Quick Settings indicator that shows, at a glance,
what each attached USB device and USB-C port can actually do — link
speed, USB version, power draw, charging diagnostics, and (where the
hardware exposes it) live wattage. It is the GNOME-side companion to
the [`usbeehive`](https://github.com/) daemon (sibling project at
`../usbeehive`) and a clone-in-concept of the macOS menu-bar app
[WhatCable](https://github.com/darrylmorley/whatcable).

## Core Value

A GNOME-native, glanceable answer to "is this the fast port?" and
"why is my laptop charging slowly?" — without opening a terminal.

## Current Milestone: v3.0 Devices6

**Goal:** Cut over to usbeehive 0.13's `org.usbeehive.Devices6`
interface and use what it newly publishes: structured verdicts, a
battery-aware charging story, new entry kinds and fault reporting.
Hard cut, no `Devices5` path and no dual-interface logic. Ships as
USBee 3.0.0 requiring usbeehive 0.13.0 or later (the release itself is
cut by the coordinator after the phases, not planned as a phase).

**Inputs:** `.planning/MILESTONE-INPUT-usbeehive-0.13-handover.md`
(primary brief), `../usbeehive/.planning/specs/DBUS-V6-CONSUMER-SPEC.md`
(section 10 = ordered change list, 3 = deletions, 9 = transition and
mute migration), `../usbeehive/.planning/specs/DBUS-V6-DESIGN-SPEC.md`
(interface contract).

**Target features:**
- Migration core (consumer spec section 10, steps 1-10), feature parity
  on Devices6: new interface XML and version floor `0.13.0` /
  `IFACE_GENERATION 6`; `(ssssssa{sv})` unpacking via `recursiveUnpack()`;
  `section.key` key map; link, hub and charging state read from daemon
  verdicts; one `VerdictChanged` / `DevicesChanged` path with generation
  refetch; `verdict-mutes` replacing `port-mutes` / `data-rate-mutes`
  with a one-time migration; the client debounce, suppression window and
  hardwired gate deleted
- Charging: `battery` section, the new `charging` codes, UCSI trust
  (`power.contract_trusted`, no-PD ports), `on_battery_with_charger`
  notification
- New entry kinds, each gated on the daemon's `Features` property:
  network adapters, displays (`drm:`), Thunderbolt/USB4 (`tb:`) with
  dock grouping and the `trust.state` row
- Faults (`over_current` notification) and source labels
  (`emarker_claim`, `charger_claim`, `negotiated`, ...)

**Out of scope (explicit non-goals):**
- Any `Devices5` path: no dual-interface logic, no feature-detect
- A daemon-side per-key `tier` hint and a hub-depth over-limit verdict
  (consumer spec section 11)
- The release (version bump, CHANGELOG, tag) as a planned phase

## Requirements

### Validated (v1.0)

- [x] Quick Settings tile that mirrors the modern GNOME tile pattern
      (Wi-Fi / Bluetooth / Sound), with a one-line headline summarising
      USB-C charging + fastest attached device
- [x] Expanded view listing every attached USB device / USB-C port
      with vendor + product name, negotiated speed, USB version, power
      direction, and live wattage when UCSI exposes it
- [x] Plain-English diagnostic per USB-C port ("Cable limited to USB
      2.0 — swap for a full-featured cable to reach 10 Gb/s")
- [x] Hotplug: list updates live via usbeehive's `DeviceAdded` /
      `DeviceRemoved` D-Bus signals
- [x] Charging-degraded desktop notification on
      `CapabilityDegraded`, once per event, dismissable, with a
      "Don't notify for this port" action persisted in GSettings
- [x] Graceful "daemon not running" empty state that watches
      `NameOwnerChanged` and lights up automatically when usbeehive
      appears on the session bus
- [x] Per-port mute preferences persisted in GSettings
      (`org.gnome.shell.extensions.usbee`)
- [x] Strings wrapped in gettext markers so localisation can be
      added later without churn
- [x] Ship as a GNOME Shell extension for the GNOME 46+ Quick
      Settings API; reachable via Extensions / EGO install

### Validated (v1.1)

- [x] Per-device popover row that visually matches the
      Wi-Fi/Bluetooth device-row pattern (icon + headline + chevron),
      not the v1.0 two-column staircase layout
- [x] Click a device row to expand its diagnostic details; only one
      device row is open at a time (accordion behaviour)
- [x] Devices with daemon-flagged issues (non-empty `diagnostic`
      field) sort to the top of the device list
- [x] Each device row shows a class/driver-derived symbolic icon —
      generic USB icon for hubs and unrecognised devices, input-class
      icons for HID devices (keyboard, mouse), and matching icons for
      common storage / audio / video classes
- [x] Expanded device detail panel is styled coherently with the
      GNOME Wi-Fi/Bluetooth detail UX (not raw text bullets)

### Validated (v2.0)

- ✓ Devices2 structured-field migration, regex layer deleted, label
  table, `device_class` icon table, daemon-version gate, Sourcing /
  driver-less surfaces — shipped v2.0.0; v2.1-v2.11 refinements shipped
  as quick tasks (inferred: v2.0 Phase 04 closed, all plans summarized)

### Active (v3.0)

See `.planning/REQUIREMENTS.md` (MIG, CHG, KIND, NET, DSP, TB, FLT, SRC).

### Out of Scope

- Standalone window or full app shell — Quick Settings + popover is the
  whole UI
- Configuration GUI for the daemon — USBee is read-mostly
- Re-implementing USB enumeration or USB-PD decoding — that lives in
  `usbeehive`; if the D-Bus surface is missing something, the change is
  made upstream first
- KDE / Plasma support — a separate C++ project already covers that
- Sway / non-GNOME desktop support in v1
- Running as root or installing system-wide services
- Localisation beyond English in v1 (deferred to v2)
- Translation of strings shipped in v1 — only the gettext scaffolding
  is in scope

## Context

- **Sibling daemon**: `usbeehive` lives at `~/projects/rust/usbeehive`.
  Since commit `5e216cd` (master, pre-release as of milestone start)
  it exposes `org.usbeehive.Devices2` on the session bus with
  19 typed top-level fields per device plus a `properties: a(ss)`
  bag of `(machine_key, value)` pairs — see
  `../usbeehive/CHANGELOG.md` "Devices2 wire" entry and
  `../usbeehive/src/dbus.rs` for the authoritative shape. Methods
  (`ListDevices`, `SnapshotJson`, `Diagnose`), properties (`Version`,
  `DeviceCount`), and signals (`DeviceAdded`, `DeviceRemoved`,
  `CapabilityDegraded`, `CapabilityRestored`) keep their names; only
  the interface name and tuple shapes change. USBee is a pure D-Bus
  client — it never reads `/sys` directly.
- **Upstream inspiration**: The macOS menu-bar app
  [WhatCable](https://github.com/darrylmorley/whatcable). USBee copies
  what's possible; improvements are welcome if they align with the
  goal of a glanceable GNOME indicator.
- **Target distros**: Fedora Workstation, Ubuntu GNOME (24.04 LTS,
  25.04, and the upcoming LTS), Arch + GNOME, openSUSE Tumbleweed
  GNOME — all of which ship GNOME 46+ today or imminently.
- **Distribution channels**: GNOME Extensions (EGO) was assumed at
  project inception to be the primary channel. It is not one today —
  USBee has not been submitted, and releases end at the GitHub Release
  (see the **Distribution** constraint below). Flatpak considered for
  any companion binary if the chosen architecture needs one.
- **Existing repo state**: Greenfield. Only `USBEE.md` and this
  planning directory exist; no source code yet.

## Constraints

- **License**: GPL-3.0 (matches GNOME ecosystem norms and EGO
  expectations) — *not* the more-permissive license of `usbeehive`
- **Min GNOME**: 46 (modernised Quick Settings API; Ubuntu LTS
  baseline)
- **UI toolkit**: GTK4 + libadwaita 1.5+ if any GTK code is needed;
  otherwise GJS / Shell extension JS for the Shell-extension surface
- **Architecture rule**: All USB knowledge flows through usbeehive
  via D-Bus. USBee performs no `/sys` or udev access of its own
- **Heavy lifting belongs in `usbeehive`**, not USBee. If a desired
  capability would require non-trivial logic in the indicator, push
  the work upstream into the daemon and consume the result via D-Bus
- **Settings**: `GSettings` schema `org.gnome.shell.extensions.usbee`
  (not TOML / not ad-hoc dotfile). The `org.gnome.shell.extensions.*`
  namespace is mandated by EGO's `shexli` lint for extension settings
  schemas (renamed from the project's own `us.bitcreed.usbee` in quick
  task 260514-mq0 on 2026-05-14).
- **i18n**: English strings only for v1, but every user-visible
  string must go through gettext
- **Distribution**: USBee is *not currently submitted* to
  extensions.gnome.org. Releases end at the GitHub Release. The
  EGO-derived rules above and below — no bundled binaries, no minified
  or obfuscated JS, documented API surface only — are kept anyway, so
  that submission remains possible and because each is good practice
  in its own right.

## Key Decisions

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| Target GNOME 46+ Quick Settings (not panel/tray) | Modern GNOME pattern, matches Wi-Fi/Bluetooth UX, removes need for legacy AppIndicator | — Pending |
| GNOME Shell extension as the deliverable, no separate user-service binary unless forced | User directive: "if we can do everything in a gnome-shell extension that's probably for the best"; usbeehive owns all heavy lifting | — Pending |
| GPL-3.0 license | User directive; matches GNOME ecosystem and EGO norms | — Pending |
| All USB data via the `org.usbeehive.Devices*` D-Bus interface (currently Devices2/5, moving to Devices6) | usbeehive already implements it; avoids duplicate enumeration logic | — Pending |
| `usbeehive` runs as user-level systemd unit (`systemctl --user`) | Predictable lifecycle, simpler than D-Bus activation, matches user default | — Pending |
| Notify once per `CapabilityDegraded` event with per-port mute | Loud-enough-to-notice without becoming notification spam | — Pending |
| GSettings schema `org.gnome.shell.extensions.usbee` for preferences | GNOME-native, visible in `dconf-editor`, integrates with Flatpak; namespace required by EGO `shexli` (renamed from `us.bitcreed.usbee` 2026-05-14) | — Pending |
| English-only strings + gettext markers in v1 | Defer translation cost without locking it out | — Pending |
| Pick async runtime / tile-host language during research | User left these open ("evaluate, pick best") — research phase will decide | — Pending |
| v3.0: hard cut to Devices6, no Devices5 path (mirrors v2.0 for Devices2) | Handover + consumer spec section 9; dual-interface logic costs more than it saves; daemon serves both until 0.14 | — Pending |
| v3.0: one notification path keyed and muted on (`id`, `family`), warnings only, gettext text from verdict `code` + `facts` | Consumer spec section 2 item 6; never render the daemon's English | — Pending |
| v3.0: gate new UI on the daemon `Features` property, not on version | Handover; missing key always means unknown | — Pending |

## Evolution

This document evolves at phase transitions and milestone boundaries.

**After each phase transition** (via `/gsd-transition`):
1. Requirements invalidated? → Move to Out of Scope with reason
2. Requirements validated? → Move to Validated with phase reference
3. New requirements emerged? → Add to Active
4. Decisions to log? → Add to Key Decisions
5. "What This Is" still accurate? → Update if drifted

**After each milestone** (via `/gsd-complete-milestone`):
1. Full review of all sections
2. Core Value check — still the right priority?
3. Audit Out of Scope — reasons still valid?
4. Update Context with current state

---
*Last updated: 2026-12-08 — milestone v3.0 (Devices6) started after v2.11.0*
