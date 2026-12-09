# Phase 7: New entry kinds - Context

**Gathered:** 2026-12-08
**Status:** Ready for planning
**Mode:** unattended (auto). Every decision below was taken from the specs and planning artifacts, not asked; those marked (inferred) are Claude's picks where the specs are silent.

<domain>
## Phase Boundary

USB Ethernet adapters (`network` section on `usb_device`), monitors (`display` entries, `drm:` ids) and Thunderbolt/USB4 devices (`thunderbolt_device` / `thunderbolt_peer`, `tb:` ids) appear in the popover with their link story, grouped under the Type-C port or dock they hang off via `topology.via`. Each surface exists only when `store.hasFeature(name)` says the daemon advertises it. Requirements: KIND-01, KIND-02, NET-01, NET-02, DSP-01..04, TB-01..03.

Out of scope (Phase 8): `fault` family / `over_current`, `sources` captions. No version bump, no tag.
</domain>

<decisions>
## Implementation Decisions

### Feature gating (KIND-01)
- **D-01:** Gate on `store.hasFeature(name)` only, never on version. Mapping (design spec section 2.3 `Features`, section 4 tokens): network row and `network` section parsing `network`; `network` verdict codes `verdict:network`; adapter maximum and `below_adapter_maximum` text `ethtool`; display rows `display`; live-mode rows `drm` (without `drm`, show the `live_mode_status` outcome neutrally, not an error); Thunderbolt rows `thunderbolt`; `data_link` / `cable_trust` verdict rows `verdict:data_link` / `verdict:cable_trust`; display verdicts `verdict:display`. (inferred: the spec lists names but not which UI element maps to which)
- **D-02:** A feature absent hides rows, groups and text, and entries of that category are dropped from the popover list defensively (a daemon that sends an entry of a kind it does not list in `Features` is treated as a stale or odd daemon; nothing raises). Pure policy functions take a plain `features`-derived flags object (as Phase 6's `batteryFeature` does) so they stay unit-testable without GJS.
- **D-03:** `Features` is re-read by the existing client machinery (Phase 6 WR-04 retry); rows re-evaluate on the next render. No new D-Bus calls.

### Network (NET-01, NET-02)
- **D-04:** One link row on the adapter, text from the `network` section: "1000 Mb/s full duplex" plus ", limited by USB 2.0" when the `network` verdict is `usb_link_limits` (facts `net_speed_mbps`, `usb_speed_mbps`, `adapter_max_mbps`; the USB speed label reuses the existing USB link formatter). No carrier or `operstate` not `up` reads as "No link" / the operstate token's gettext label. Error counts (`rx_errors_count`, `tx_errors_count`) appear only when nonzero, as one "Errors" row; `adapter_max_mbps` as "Adapter maximum" in the detail tier.
- **D-05:** `usb_link_limits` and `below_adapter_maximum` get gettext text built from `code` and `facts` (never the daemon's English `summary`), added to `verdict-text.js`. Both are daemon severity `notice`; they feed the tile and the issue-first sort through the existing severity path with no client-side re-grading. `limiting_hub_id` is looked up in the store for a headline, falling back to omission.
- **D-06:** `network.duplex` / `network.operstate` unknown tokens render verbatim; `unknown` renders as no text. Missing key means unknown, never an error.

### Displays (DSP-01..04)
- **D-07:** A `display` entry shows: connector (`display.connector`), connector type label (gettext table over `displayport`, `edp`, `hdmi_a`, `hdmi_b`, `dvi_d`, `dvi_i`, `vga`, `usb`; unknown token verbatim), PnP id, EDID top mode ("3840x2160 @ 60 Hz"), live mode likewise when `live_mode_status` is `read`, else a status line from a gettext table (`feature_disabled`, `not_permitted`, `not_driven`, `not_live`; unknown verbatim). DisplayPort lane count (`typec.dp_lanes`) shows on the Type-C port entry and in the monitor's `below_monitor_maximum` / `adapter_limit` text where present (DSP-03).
- **D-08:** `display` verdict codes `fine`, `below_monitor_maximum`, `adapter_limit`, `unknown_mode` have gettext text from `facts`. `fine` is `info` (no tile effect); the others are `notice`. An unknown code renders the generic fallback already used by `verdict-text.js` (no raise).
- **D-09:** Monitors have no `identity.product` guaranteed; the row title is the daemon `headline`, rendered verbatim as untrusted text (`.text`, never markup).
- **D-10:** `display` entries without `topology.via` are shown ungrouped (no anchor guessed). `topology.via` on a `display` or tree top names the anchor; same grouping mechanism as TB (below).

### Thunderbolt and dock grouping (TB-01..03)
- **D-11:** `tb:` entries render `link.tb_generation`, `link.tb_class` (label "class", never "Thunderbolt 4/5": labels via gettext table over `legacy`, `gen2_class`, `gen3_class`, `gen4_class`; unknown verbatim) and `link.host_max_mbps` (and `topology.tb_route` / `tb_depth` in the detail tier). `thunderbolt_peer` shows host-to-host (`data_link` `host_to_host`, no culprit).
- **D-12:** Dock grouping follows consumer spec section 7 exactly: follow `topology.parent_id` to the tree top, group under the top's `topology.via` entry (the `tb:` router, else the `typec:` port); never from bus numbers or ids; no `via` means own group without anchor. Phase 5 already built the "Through: %s" caption and `viaHeadline` (popover.js); Phase 7 extends the grouping so `tb:` and `drm:` entries and docks with their own xHCI sort under the anchor in the list, not just carry a caption. (inferred: caption-only was the Phase 5 stop-gap, the roadmap goal says "grouped under")
- **D-13:** `data_link` and `cable_trust` render per design spec section 7.2: the cable trust row reads `trust.state` (`proven`, `clean`, `noted`, `warned`, `not_read`, `epr_contradiction`, `unknown`) plus `trust.flags` codes via gettext, not individual `cable.trust.*` flags. Planner must first check what Phase 5 already ships for these (popover.js dataLink/cable trust rows) and close only the gaps; do not rewrite working Phase 5 code.
- **D-14:** New categories get icons in `device-icon.js` using existing symbolic icons shipped in `icons/` or GNOME theme names only (no new binary assets beyond simple SVG symbolic icons if needed).

### Renumbering without false unplug/plug toasts (KIND-02) (inferred rule)
- **D-15:** The daemon never sends `reconnected` for `tb:` / `drm:` groups. usbee coalesces: for notable `removed` / `added` events whose root category is `display`, `thunderbolt_device` or `thunderbolt_peer`, the toast is held for a short window (1500 ms, GLib timeout, constant in `notify-policy.js`). If an opposite-kind event with the same identity key arrives inside the window (including the same signal batch or an `added` that arrives before its `removed`), both toasts are dropped and the pair is treated as a move: per-id state (verdict mutes, open notifications, store entries) moves previous id to new id through the existing `moveIds` / `onDevicesReconnected` path. If no counterpart arrives, the held toast fires at expiry unchanged.
- **D-16:** Identity key (pure function in `notify-policy.js`, no id parsing): `display`: category + `display.pnp_id` + headline (EDID name lives in the headline; serial is never published, so two identical monitors can coalesce, accepted: a swap of identical monitors is not a user-visible unplug); `thunderbolt_*`: category + `identity.vendor_id` + `identity.product` / headline + `topology.tb_route` is NOT used (route renumbers). A key built from fewer than two non-empty parts is not coalesced (fail toward showing a toast, matching the existing default-allow stance). The removed entry's identity comes from the pre-refetch store snapshot (`_rootInfo` pattern), the added entry's from the post-refetch one.
- **D-17:** USB entries are untouched: USB dock pairing is the daemon's (`reconnected`), unchanged.

### Process
- **D-18:** Strings through gettext, `.pot` regenerated with the exact CLAUDE.md command, CHANGELOG `[Unreleased]` entries, no version bump/tag. Documented API only. Tests: pure-logic unit tests under `tests/` (node, no GJS) for policy, text tables, grouping and the coalescer with fake timers; payload fixtures derived from `usbeehive/tests/dbus_v6_interface.rs` and `tests/golden/`. Live check only on a private bus (`dbus-run-session`), never the user's daemon or Shell.

### Claude's Discretion
Exact row labels and ordering inside the detail panel, icon choices, coalescing window value within 1-3 s, file split (a new `src/` module for grouping/coalescing is fine), "Through:" wording reuse.
</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Daemon contract
- `/home/blk/projects/oss/usbeehive/.planning/specs/DBUS-V6-DESIGN-SPEC.md` - section 2.1 entry kinds and `id` forms, 2.3 `Features`, 4.29-4.37 tokens (trust, duplex, operstate, live mode, connector type, tb class), 5 key table (`network.*`, `display.*`, `link.tb_*`, `topology.via`, `trust.*`, `typec.dp_lanes`), 7 verdict families (`network`, `display`, `data_link`, `cable_trust`), 8 signals
- `/home/blk/projects/oss/usbeehive/.planning/specs/DBUS-V6-CONSUMER-SPEC.md` - section 7 (dock grouping, xHCI trees), section 8 key map, section 2 item 6 (one toast per event)
- `/home/blk/projects/oss/usbeehive/CHANGELOG.md` - 0.13.0 "Wire and JSON-visible changes"
- `/home/blk/projects/oss/usbeehive/tests/dbus_v6_interface.rs` and `/home/blk/projects/oss/usbeehive/tests/golden/` - real payloads per scenario

### Project
- `.planning/ROADMAP.md` Phase 7, `.planning/REQUIREMENTS.md` KIND/NET/DSP/TB, `.planning/STATE.md` (open question KIND-02, Phase 5/6 deferrals)
- `.planning/MILESTONE-INPUT-usbeehive-0.13-handover.md` - rows Network/Displays/Thunderbolt, Known limitations
- `.planning/phases/06-charging/06-CONTEXT.md` - Phase 6 patterns (feature-gated policy, `hasFeature`)
- `CLAUDE.md` - constraints (GJS only, daemon owns USB knowledge, gettext, pot command, no private APIs)
</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `device-store.js` `hasFeature(name)` / `setFeatures` (Phase 6); `moveIds` for id moves
- `verdict-text.js` gettext verdict text from `code` + `facts`; `link-verdict.js`, `property-policy.js`, `label-table.js` key/label maps; `tile-policy.js` severity/sort; `device-icon.js` category icons
- `popover.js` `Through: %s` / `viaHeadline`, `dataLink` rows, cable trust row (Phase 5)
- `notify-policy.js` `shouldToastDeviceChange`, `deviceChangeSubject`; `notifier.js` `onDeviceChange`, `onDevicesReconnected`; `dbus-client.js` `_onDevicesChanged`, `_rootInfo`, `_toastAdded`

### Established Patterns
- Pure policy modules (no GJS imports) tested under `tests/*.test.js`; daemon strings rendered verbatim via `.text`; unknown tokens verbatim; missing key means unknown.

### Integration Points
- `dbus-client.js` `_onDevicesChanged` (coalescer hook), `popover.js` list build and detail builders, `tile.js` severity feed.
</code_context>

<specifics>
## Specific Ideas

Link row example: "1000 Mb/s full duplex, limited by USB 2.0". Dock caption: "Through: <anchor headline>".
</specifics>

<deferred>
## Deferred Ideas

- Per-monitor serial-based identity (not published by the daemon).
- `fault` family and `sources` captions: Phase 8.
- Human UAT needing hardware: Thunderbolt dock, real monitors, USB Ethernet adapter, renumbering on live hotplug; Shell restart.
</deferred>

---

*Phase: 7-New entry kinds*
*Context gathered: 2026-12-08*
