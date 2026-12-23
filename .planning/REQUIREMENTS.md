# Requirements: USBee

**Defined:** 2026-05-11
**Last milestone-update:** 2026-12-08 (v2.0 → v3.0)
**Core Value:** A GNOME-native, glanceable answer to "is this the fast port?" and "why is my laptop charging slowly?" — without opening a terminal.

## v3.0 Requirements (current milestone)

Devices6 migration. usbeehive 0.13.0 serves `org.usbeehive.Devices6`
(and a frozen, deprecated `Devices5`); USBee 3.0.0 moves to Devices6 as
a hard cut and renders what it newly publishes. Inputs: the usbeehive
0.13 handover (`.planning/MILESTONE-INPUT-usbeehive-0.13-handover.md`),
`DBUS-V6-CONSUMER-SPEC.md` (section 10 = change list) and
`DBUS-V6-DESIGN-SPEC.md`. A missing key always means "unknown". The
release itself (consumer spec section 10 step 11) is not a requirement
here; the coordinator cuts it after the phases.

### Migration core (MIG)

- [x] **MIG-01**: `dbus-iface.xml`, the `IFACE_XML` literal and `INTERFACE_NAME` in `src/dbus-client.js`, and the proxy in `prefs.js` target `org.usbeehive.Devices6`; no Devices5 path or dual-interface logic remains anywhere
- [x] **MIG-02**: `MIN_USBEEHIVE_VERSION` is `'0.13.0'` and `IFACE_GENERATION` is `6`; an older daemon lands in the existing "Daemon out of date" state with an `UPDATE_CMD` that installs a Devices6 daemon
- [x] **MIG-03**: `unpackDeviceEntry` destructures the six core strings and unpacks `a{sv}` sections once through a zero-import `recursiveUnpack()` helper; no consumer indexes tuple positions or parses stringified numbers; `deriveTileText`, `deriveSubtitle`, `hasIssue` and `device-icon.js` read typed `power.*`, `typec.*`, `identity.device_class` and the `charging` verdict
- [x] **MIG-04**: `property-policy.js` tier sets and `label-table.js` (`LABEL_SPECS`, `UNIT_BY_KEY`, value tables, `formatValueForKey`) are keyed by `section.key` with typed values; the popover property loop iterates flattened sections; unknown keys still render verbatim
- [x] **MIG-05**: `link-verdict.js` reads the daemon's `data_rate`, `data_link` and `hub_power` verdicts (`code`, `severity`, `culprit`, `facts`) and typed `link` / `topology` keys; `deriveConnectorHint`, `PEER_STATES_KNOWN`, speed constants, the `usb_link_degraded` check, hub over-budget derivation, `propsOf`/`intProp` and comma splitting are deleted
- [x] **MIG-06**: GSettings gains `verdict-mutes` (`a(sss)`: id, family, headline) and `verdict-mutes-migrated`; `port-mutes` and `data-rate-mutes` are deprecated; a one-time migration (consumer spec 9.2) fills `verdict-mutes` in `extension.js` or the notifier and in `prefs.js`, and `prefs.js` lists the muted verdicts
- [x] **MIG-07**: `notifier.js` has one verdict entry point keyed and muted on (`id`, `family`), notifies on severity `warning` only, with gettext text built from the verdict `code` and `facts` (never the daemon's English); the two old notification paths and their mute helpers are deleted
- [x] **MIG-08**: Device-change toasts come from `DevicesChanged` `added` / `removed` events with `detail.notable` true, titled from `members`; `SUPPRESSION_WINDOW_US`, the daemon-appeared window and the hardwired-connect gate (`kindOf`) are deleted; the `device-change-notify-scope` preference still applies
- [x] **MIG-09**: `dbus-client.js` subscribes `VerdictChanged` and `DevicesChanged`, applies verdicts to the store in place, refetches via `_snapshotImmediate()` only on a newer `generation` (reset to 0 on daemon appearance), moves per-id state and `verdict-mutes` ids on `reconnected`, and adds `GetDevice`; the client debounce and the seven Devices5 subscriptions are deleted
- [x] **MIG-10**: The popover and tile render with feature parity on Devices6: charging rows from the `charging` verdict, the trust row from `trust.state` / `trust.flags`, the USB ID row and "Driver: not bound" by key absence, link / hub / alt-mode blocks, transport pills from `typec.*_active` and `link.speed_mbps`, the PDO list from `power.pdos`, the hub-depth caption, `topology.via` grouping, and verdict-token tile classes
- [x] **MIG-11**: The full usbee test suites pass against the Devices6 shape with no Devices5 fixture left, including mute-migration, unpack, forward-compat (unknown tokens and missing keys) and gate cases

### Charging (CHG)

- [x] **CHG-01**: The `battery` section (`name`, `status`, `capacity_pct`, charge thresholds, `charge_behaviour`, `charge_type`, `ac_online`) renders as a battery row on a Type-C port when the daemon lists `battery` in `Features`
- [x] **CHG-02**: The new `charging` codes (`battery_full`, `charge_limit_reached`, `charge_paused`, `firmware_charge_limit`, `charging_on_hold`, `not_charging`, `on_battery_with_charger`) have gettext text built from `code` and `facts`; the tile and row read "Charging paused" or "Charge limit reached" instead of a misleading low-wattage diagnosis
- [x] **CHG-03**: `on_battery_with_charger` (severity `warning`) raises a notification through the single verdict path and is mutable per (`id`, `family`)
- [x] **CHG-04**: When `power.contract_trusted` is false, no "negotiated" wattage is shown (`requested_mw`, `contract_mv` and `requested_ma` are absent and treated as unknown)
- [x] **CHG-05**: A port without USB PD (`typec.power_op_mode` `default` / `typec_1_5a` / `typec_3_0a`) shows "USB default power", "1.5 A" or "3.0 A" and no contract, `contract_trusted` or `pd_revision` row

### Entry kinds, gated on `Features` (KIND, NET, DSP, TB)

- [x] **KIND-01**: Each new surface renders only when the daemon's `Features` property lists it (`network`, `verdict:network`, `ethtool`, and the display and Thunderbolt equivalents the design spec names); absent features hide the UI without error
- [x] **KIND-02**: `tb:` and `drm:` groups are never paired by the daemon, so a renumbered Thunderbolt domain, DRM card or MST connector (`removed` plus `added`) does not produce separate unplug/plug toasts where usbee can tell
- [x] **NET-01**: A USB Ethernet adapter shows a link row from the `network` section (`speed_mbps`, `duplex`, `carrier`, `operstate`, error counts, `adapter_max_mbps`), e.g. "1000 Mb/s full duplex, limited by USB 2.0"
- [x] **NET-02**: The `network` verdict codes `usb_link_limits` and `below_adapter_maximum` have gettext text and feed the tile and issue-first sort at their severity
- [x] **DSP-01**: `display` entries with `drm:` ids render with connector, connector type, PnP id, EDID top mode, live mode and `live_mode_status`
- [x] **DSP-02**: A monitor is grouped under the Type-C port or dock it hangs off via `topology.via`
- [x] **DSP-03**: The `display` verdict codes `below_monitor_maximum`, `adapter_limit` and `unknown_mode` have gettext text; `typec.dp_lanes` is shown where present
- [x] **DSP-04**: Unknown connector types, modes and verdict codes degrade to a verbatim or neutral rendering without raising
- [x] **TB-01**: `thunderbolt_device` / `thunderbolt_peer` entries (`tb:<route>`) render with `link.tb_generation`, `link.tb_class` and `link.host_max_mbps`
- [x] **TB-02**: Thunderbolt/USB4 docks group their devices under the Type-C port through `topology.via` (consumer spec section 7, including docks with their own xHCI)
- [x] **TB-03**: The `data_link` and `cable_trust` families render, and the cable trust row comes from `trust.state` (`proven`, `clean`, `noted`, `warned`, ...) and `trust.flags` rather than individual flags

### Faults and sources (FLT, SRC)

- [x] **FLT-01**: The `fault` family code `over_current` (severity `warning`) raises a notification through the single verdict path, mutable per (`id`, `family`)
- [x] **FLT-02**: `kernel.over_current_count` renders in the device detail when present
- [x] **SRC-01**: Where the daemon lists `sources` in `Features`, values carry a small caption from the `sources` section (`emarker_claim`, `charger_claim`, `negotiated`, `measured`, `descriptor`, `database`, `kernel`) so a claimed rating does not read as a measurement
- [x] **SRC-02**: Unknown source tokens and absent `sources` render no caption and never raise

## v3.0 Out of Scope

| Feature | Reason |
|---------|--------|
| Any Devices5 path, dual-interface logic or feature-detect between interfaces | Hard cut, consumer spec section 9; the daemon drops Devices5 no earlier than 0.14.0 |
| Daemon-side per-key `tier` hint; hub-depth over-limit verdict | Consumer spec section 11: follow-ups, not part of this milestone |
| The release (version bump, CHANGELOG, tag, pack) | The coordinator cuts it after the phases; consumer spec section 10 step 11 |
| Two-battery threshold pairing fix | usbeehive-side open review item (phase 9 IN-02); usbee renders the daemon's facts |

## v2.0 Requirements (validated — shipped as v2.0.0 and refined through v2.11.0)

Devices2 wire-shape migration. usbeehive shipped a structured 19-field
D-Bus interface (`org.usbeehive.Devices2`); USBee migrates in lockstep
and deletes its entire bullet-prose regex layer. Hard cut, no
compatibility shim. First EGO submission ships with this milestone as
USBee v2.0.0.

### D-Bus Wire (WIRE)

- [x] **WIRE-01**: USBee proxy targets `org.usbeehive.Devices2`; `dbus-iface.xml` and the embedded `IFACE_XML` in `src/dbus-client.js` match the daemon's published interface verbatim, including the 19-field per-device tuple
- [x] **WIRE-02**: `unpackDeviceEntry` exposes every Devices2 field by name (`id`, `category`, `device_class`, `device_subclass`, `status`, `headline`, `subtitle`, `icon`, `vendor`, `product`, `vendor_id`, `product_id`, `primary_driver`, `properties`, `port_number`, `link_speed_mbps`, `usb_version`, `power`, `charging_diag`) so downstream consumers never index by tuple position
- [x] **WIRE-03**: Consumers of `Diagnose(port)` read the new `(present, bottleneck, summary, detail, is_warning)` shape and use the `present` bool as the absence sentinel — never the bottleneck string emptiness
- [x] **WIRE-04**: Unknown enum values for `device_class`, `device_subclass`, `status`, `power_role`, `bottleneck` fall back to `Unknown` (or sensible per-enum default) without raising; covered by a regression test asserting forward-compatibility with future daemon variants

### Cleanup (CLEAN)

- [x] **CLEAN-01**: All bullet-prose regex helpers in `src/device-store.js` are removed: `WATT_RE`, `DIRECTION_RE`, `USB_VERSION_RE` (including the WR-03 lookahead patch), `SPEED_RE`, `parseWatts`, `parseDirection`, `parseLinkSpeed`
- [x] **CLEAN-02**: `hasIssue()` collapses to `device.charging_diag.present && device.charging_diag.is_warning`; the `DIAG_PHRASES` substring scan is removed
- [x] **CLEAN-03**: `keyForBullet()` in `src/popover.js` and the `KEYWORD_MAP` + headline substring scan in `src/device-icon.js` are removed; the defensive `SYMBOLIC_ICON_RE` daemon-icon guard remains for security mitigation T-03-01

### Display (DISP)

- [x] **DISP-01**: A new `src/label-table.js` maps daemon machine keys (`serial`, `mount`, `drivers`, `data_role`, `power_mode`, `pd_revision`, `plug_orientation`, `pd_contract`, `cable_speed`, `cable_current`, `cable_max_power`, `cable_type`, `cable_vendor`, `charger_max`, `usb_power_ma`) to gettext-wrapped display labels; unknown keys render the raw key without crashing
- [x] **DISP-02**: Device-row symbolic icons resolve from a `device_class` enum lookup table covering all 19 daemon variants; the daemon-supplied `icon` field is preferred when it passes `SYMBOLIC_ICON_RE`
- [x] **DISP-03**: Tile subtitle Tier-1 surfaces `Status::Sourcing` (outbound charging) as "Powering: %s out"; Sourcing entries do not trigger the issue-first sort
- [x] **DISP-04**: Devices with `primary_driver == ""` and non-Empty status are visibly flagged in the popover (badge or detail-panel note — exact treatment decided during planning, must be observable in the UI)
- [x] **DISP-05**: `device_subclass` rendering policy is implemented per the planning decision (append to row title, surface in the detail panel only, or ignore for v2.0) and documented

### Daemon Compatibility (COMPAT)

- [x] **COMPAT-01**: USBee reads the daemon's `Version` property on proxy-ready and refuses to consume a daemon older than the pinned minimum version constant
- [x] **COMPAT-02**: When the daemon is too old, the popover shows a dedicated "Daemon out of date — please update usbeehive" empty state with copy distinct from the existing "Daemon not running" state

### Release (REL)

- [x] **REL-01**: `usbee@bitcreed.us/metadata.json` `version-name` bumped to `2.0.0`; `version` integer incremented per the EGO rule
- [x] **REL-02**: `CHANGELOG.md` carries a `## [2.0.0]` entry naming the minimum required usbeehive version, listing the breaking daemon dependency, and noting the deletion of the regex layer
- [x] **REL-03**: USBee v2.0.0 zip built via `gnome-extensions pack` and uploaded as the first EGO submission; release tag pushed so the GitHub release workflow produces the same zip

## v1.1 Requirements (validated — shipped in v1.1)

UI rework: per-device selectable accordion list with class-derived icons, expandable diagnostic detail panels styled coherently with Wi-Fi/Bluetooth, and an issue-first sort order. No daemon-side or schema changes — purely the visual surface of `src/popover.js` + supporting modules.

### UI Rework (UI)

- [x] **UI-01**: Popover renders one row per device using `PopupSubMenuMenuItem` (matches the gnome-shell network/Bluetooth row pattern); the v1.0 two-column staircase layout is replaced
- [x] **UI-02**: Clicking a device row expands its diagnostic detail panel; only one row is expanded at a time (accordion behaviour — opening a new row collapses the previous one)
- [x] **UI-03**: Devices with a non-empty daemon-emitted `diagnostic` field sort to the top of the popover list; the rest follow in daemon-emit order
- [x] **UI-04**: Each device row displays a class/driver-derived symbolic icon — `network-usb-symbolic` for hubs and unrecognised devices, `input-keyboard-symbolic` / `input-mouse-symbolic` for HID, plus matching symbolic icons for common storage / audio / video classes
- [x] **UI-05**: Expanded device-detail panel is rendered as a structured Adwaita-coherent layout (labelled property rows, consistent vertical rhythm, monospace where appropriate) — not raw `St.Label` bullets stacked vertically

## v1 Requirements (validated — shipped in v1.0)

Initial release: a GNOME 46+ Shell extension that mounts a Quick Settings tile, talks to the `usbeehive` daemon over D-Bus, and ships to extensions.gnome.org. All v1 requirements validated by Phase 01 + Phase 02 smoke tests on GNOME Shell 46 Xorg with `usbeehive` v0.5.1.

### Tile (TILE)

- [x] **TILE-01**: User sees a USBee Quick Settings tile alongside Wi-Fi, Bluetooth, and Sound when the extension is enabled
- [x] **TILE-02**: Tile displays a symbolic USB icon and a one-line title
- [x] **TILE-03**: Tile shows a live subtitle summarising the most relevant USB-C state (charging direction + wattage, or fastest attached link speed, or "Nothing connected")
- [x] **TILE-04**: Tile subtitle updates live (no popover open required) when devices are added, removed, or change power state

### Device List (LIST)

- [x] **LIST-01**: User can open the tile popover to see one row per attached USB device and USB-C port
- [x] **LIST-02**: Each row shows the device's friendly vendor + product name
- [x] **LIST-03**: Each row shows negotiated USB version (1.1 / 2.0 / 3.x) and link speed
- [x] **LIST-04**: Each USB-C port row shows data role (host/device) and power role (source/sink)
- [x] **LIST-05**: Each row shows power direction and live wattage when usbeehive exposes UCSI live-power data
- [x] **LIST-06**: Rows reflect the current daemon snapshot every time the popover opens

### Diagnostics (DIAG)

- [x] **DIAG-01**: Each USB-C port row carries a plain-English diagnostic string (e.g. "Cable limited to USB 2.0 — swap for a full-featured cable to reach 10 Gb/s") sourced verbatim from usbeehive's `Diagnose` output
- [x] **DIAG-02**: Diagnostic strings render correctly when usbeehive emits multi-line or multi-sentence text

### Live Updates (LIVE)

- [x] **LIVE-01**: Popover device list updates without user action when usbeehive emits `DeviceAdded`
- [x] **LIVE-02**: Popover device list updates without user action when usbeehive emits `DeviceRemoved`
- [x] **LIVE-03**: Tile subtitle re-derives from the current device set on every relevant signal so it never goes stale

### Notifications (NOTIF)

- [x] **NOTIF-01**: When usbeehive emits `CapabilityDegraded` for a port, USBee surfaces a desktop notification describing the degradation (e.g. "Charging slower than expected on USB-C port 1 — cable limits to 60 W")
- [x] **NOTIF-02**: A given port emits at most one notification per degradation event (uses `replaces_id` for coalescing across daemon restarts within a short window)
- [x] **NOTIF-03**: The notification carries a "Don't notify for this port again" action that persists the mute decision in GSettings
- [x] **NOTIF-04**: Muted ports never raise further `CapabilityDegraded` notifications until unmuted via preferences

### Preferences (PREFS)

- [x] **PREFS-01**: GSettings schema `us.bitcreed.usbee` is installed and visible in `dconf-editor` when the extension is enabled
- [x] **PREFS-02**: Schema includes a per-port-mute key (`port-mutes` as `as`) that the notification action writes and the notifier reads
- [x] **PREFS-03**: Schema includes a "hide empty ports" boolean toggle that hides USB-C ports with nothing attached from the popover
- [x] **PREFS-04**: All preference reads/writes go through GSettings (no ad-hoc config file)

### State Handling (STATE)

- [x] **STATE-01**: When the usbeehive D-Bus name is not owned, the popover shows a graceful empty state with a copyable `systemctl --user enable --now usbeehived` hint instead of erroring or crashing
- [x] **STATE-02**: USBee watches `NameOwnerChanged` and automatically transitions out of the empty state when the daemon appears, without the user re-enabling the extension
- [x] **STATE-03**: USBee transitions back into the empty state cleanly if the daemon disappears at runtime
- [x] **STATE-04**: When the screen is locked (`Main.sessionMode.allowSettings === false`), the tile's "Preferences" / "More settings" entry is hidden
- [x] **STATE-05**: Extension correctly disables: all signal handlers, D-Bus proxies, GSettings bindings, and notification sources are released without "already disposed" warnings across screen-lock / unlock cycles

### Packaging & Distribution (PACK)

- [x] **PACK-01**: Project is licensed GPL-3.0 with a top-level `COPYING` file
- [x] **PACK-02**: Every user-visible string is wrapped in a gettext marker (`_()` / `gettext()`); a `.pot` template is generated from the source
- [x] **PACK-03**: Extension passes `gnome-extensions pack` and produces a zip ready for upload to extensions.gnome.org
- [x] **PACK-04**: `metadata.json` declares `shell-version` `["46", "47", "48"]` and a stable `uuid` rooted on the project's domain
- [x] **PACK-05**: Extension contains no bundled binaries, no `Gtk` / `Adw` imports in the Shell-process code, and no synchronous D-Bus or I/O calls — meeting EGO review guidelines
- [x] **PACK-06**: README documents the `usbeehive` daemon dependency and the `systemctl --user enable --now usbeehived` install path

## v2 Requirements

Deferred to a future release. Tracked but not in the v1 roadmap.

### Diagnostics (DIAG)

- **DIAG-V2-01**: "Copy diagnostic to clipboard" popover action that copies `usbeehive`'s `SnapshotJson` output (declare clipboard usage in EGO description)
- **DIAG-V2-02**: Trust-signal glyph on rows where usbeehive flags a suspect e-marker

### Device List (LIST)

- **LIST-V2-01**: PDO ladder rendering inside each USB-C port row, with the negotiated profile highlighted

### Preferences (PREFS)

- **PREFS-V2-01**: Adwaita preferences window (`prefs.js`) with master toggles for notifications and empty-port visibility, exposing the same GSettings keys as v1 dconf

### Notifications (NOTIF)

- **NOTIF-V2-01**: Coalesce successive degraded / restored events within a configurable window to avoid dock-attach noise

### Internationalisation (I18N)

- **I18N-V2-01**: Bundled translations for at least one additional locale (likely `de`) wired through the v1 gettext scaffolding

## Out of Scope

| Feature | Reason |
|---------|--------|
| Reading `/sys`, udev, or any USB data outside the usbeehive D-Bus interface | Violates the project's architectural rule; duplicates daemon work; EGO reviewers reject privileged probing |
| Running any USBee component as root | usbeehive is user-level; EGO forbids privilege escalation without `pkexec`; not needed |
| Top-panel `StatusIcon` / `libappindicator` tray | Deprecated GNOME pattern; KDE has its own C++ Plasmoid project; USBee is Quick Settings only |
| Standalone Adwaita window / "Open USBee" desktop entry | Out of scope per USBEE.md; `usbeehive --json` already serves the deep-dive audience |
| CLI shipped from this repo | usbeehive already owns the CLI surface; duplicating it would split bugs across two codebases |
| Configuration GUI for usbeehive itself | USBee is read-mostly; daemon configuration belongs upstream |
| Re-implementing USB enumeration or USB-PD decoding | usbeehive owns all USB knowledge; fixes go upstream |
| Connect / disconnect toast for every hotplug | Notification spam; users plug things in intentionally — only `CapabilityDegraded` raises a toast |
| Per-port wattage history graph | Adds persistent state to a glance-only surface; defer until validated demand |
| Auto-installing or auto-managing usbeehive from the extension | EGO forbids silent binary installs; daemon-missing state shows a copyable hint instead |
| Shipping USBee as a Flatpak | Shell extensions are not Flatpak-distributable — EGO is the distribution channel |
| "Report this cable" auto-upload | Even WhatCable doesn't auto-upload; privacy footgun |
| In-tile theming / colour customisation | Quick Settings tiles use Shell theming by design; review rejects theme-fighting |
| KDE / Plasma / Sway / non-GNOME desktop support | Out of scope per USBEE.md; a separate C++ Plasmoid project covers KDE |
| Bundled translations in v1 | Strings will churn during MVP; gettext markers ship in v1, translations in v2 |

## Traceability

All v1.0, v1.1, v2.0 and v3.0 requirements are mapped to exactly one phase by the roadmapper.

| Requirement | Phase | Status |
|-------------|-------|--------|
| TILE-01 | Phase 1 | Complete |
| TILE-02 | Phase 1 | Complete |
| TILE-03 | Phase 1 | Complete |
| TILE-04 | Phase 1 | Complete |
| LIST-01 | Phase 1 | Complete |
| LIST-02 | Phase 1 | Complete |
| LIST-03 | Phase 1 | Complete |
| LIST-04 | Phase 1 | Complete |
| LIST-05 | Phase 1 | Complete |
| LIST-06 | Phase 1 | Complete |
| DIAG-01 | Phase 1 | Complete |
| DIAG-02 | Phase 1 | Complete |
| LIVE-01 | Phase 1 | Complete |
| LIVE-02 | Phase 1 | Complete |
| LIVE-03 | Phase 1 | Complete |
| NOTIF-01 | Phase 2 | Complete |
| NOTIF-02 | Phase 2 | Complete |
| NOTIF-03 | Phase 2 | Complete |
| NOTIF-04 | Phase 2 | Complete |
| PREFS-01 | Phase 2 | Complete |
| PREFS-02 | Phase 2 | Complete |
| PREFS-03 | Phase 2 | Complete |
| PREFS-04 | Phase 2 | Complete |
| STATE-01 | Phase 1 | Complete |
| STATE-02 | Phase 1 | Complete |
| STATE-03 | Phase 1 | Complete |
| STATE-04 | Phase 2 | Complete |
| STATE-05 | Phase 1 | Complete |
| PACK-01 | Phase 2 | Complete |
| PACK-02 | Phase 2 | Complete |
| PACK-03 | Phase 2 | Complete |
| PACK-04 | Phase 1 | Complete |
| PACK-05 | Phase 1 | Complete |
| PACK-06 | Phase 2 | Complete |
| UI-01 | Phase 3 | Complete |
| UI-02 | Phase 3 | Complete |
| UI-03 | Phase 3 | Complete |
| UI-04 | Phase 3 | Complete |
| UI-05 | Phase 3 | Complete |
| WIRE-01 | Phase 4 | Complete |
| WIRE-02 | Phase 4 | Complete |
| WIRE-03 | Phase 4 | Complete |
| WIRE-04 | Phase 4 | Complete |
| CLEAN-01 | Phase 4 | Complete |
| CLEAN-02 | Phase 4 | Complete |
| CLEAN-03 | Phase 4 | Complete |
| DISP-01 | Phase 4 | Complete |
| DISP-02 | Phase 4 | Complete |
| DISP-03 | Phase 4 | Complete |
| DISP-04 | Phase 4 | Complete |
| DISP-05 | Phase 4 | Complete |
| COMPAT-01 | Phase 4 | Complete |
| COMPAT-02 | Phase 4 | Complete |
| REL-01 | Phase 4 | Complete |
| REL-02 | Phase 4 | Complete |
| REL-03 | Phase 4 | Complete |
| MIG-01 | Phase 5 | Complete |
| MIG-02 | Phase 5 | Complete |
| MIG-03 | Phase 5 | Complete |
| MIG-04 | Phase 5 | Complete |
| MIG-05 | Phase 5 | Complete |
| MIG-06 | Phase 5 | Complete |
| MIG-07 | Phase 5 | Complete |
| MIG-08 | Phase 5 | Complete |
| MIG-09 | Phase 5 | Complete |
| MIG-10 | Phase 5 | Complete |
| MIG-11 | Phase 5 | Complete |
| CHG-01 | Phase 6 | Complete |
| CHG-02 | Phase 6 | Complete |
| CHG-03 | Phase 6 | Complete |
| CHG-04 | Phase 6 | Complete |
| CHG-05 | Phase 6 | Complete |
| KIND-01 | Phase 7 | Complete |
| KIND-02 | Phase 7 | Complete |
| NET-01 | Phase 7 | Complete |
| NET-02 | Phase 7 | Complete |
| DSP-01 | Phase 7 | Complete |
| DSP-02 | Phase 7 | Complete |
| DSP-03 | Phase 7 | Complete |
| DSP-04 | Phase 7 | Complete |
| TB-01 | Phase 7 | Complete |
| TB-02 | Phase 7 | Complete |
| TB-03 | Phase 7 | Complete |
| FLT-01 | Phase 8 | Complete |
| FLT-02 | Phase 8 | Complete |
| SRC-01 | Phase 8 | Complete |
| SRC-02 | Phase 8 | Complete |

**Coverage:**
- v1.0 requirements: 34 total, all Complete (Phase 01 + Phase 02 shipped)
- v1.1 requirements: 5 total (UI × 5), all Complete (Phase 03 shipped)
- v2.0 requirements: 17 total (WIRE × 4, CLEAN × 3, DISP × 5, COMPAT × 2, REL × 3), all Complete (Phase 4 shipped as v2.0.0; REL-03's EGO upload was not pursued, the release ended at the GitHub Release). Earlier drafts of this file said 16; the rows and the checklist above are 17.
- v3.0 requirements: 31 total (MIG × 11, CHG × 5, KIND × 2, NET × 2, DSP × 4, TB × 3, FLT × 2, SRC × 2), all mapped to Phases 5-8, all Pending
- All milestones: 87 requirements, 56 Complete, 31 Pending, 0 unmapped
- Phase 1: 21 requirements (TILE × 4, LIST × 6, DIAG × 2, LIVE × 3, STATE-01/02/03/05, PACK-04/05)
- Phase 2: 13 requirements (NOTIF × 4, PREFS × 4, STATE-04, PACK-01/02/03/06)
- Phase 3: 5 requirements (UI × 5)
- Phase 4: 17 requirements (WIRE × 4, CLEAN × 3, DISP × 5, COMPAT × 2, REL × 3)
- Phase 5: 11 requirements (MIG × 11)
- Phase 6: 5 requirements (CHG × 5)
- Phase 7: 11 requirements (KIND × 2, NET × 2, DSP × 4, TB × 3)
- Phase 8: 4 requirements (FLT × 2, SRC × 2)

---
*Requirements defined: 2026-05-11*
*Last updated: 2026-12-08 — v3.0 traceability added (Phases 5-8, 31/31 mapped); v2.0 requirements marked Complete*
