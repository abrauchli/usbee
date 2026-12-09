# Phase 7: New entry kinds - Research

**Researched:** 2026-12-08
**Domain:** GJS GNOME Shell extension consuming usbeehive `org.usbeehive.Devices6` (new entry kinds `display` / `thunderbolt_device` / `thunderbolt_peer`, the `network` section, the `data_link` / `cable_trust` / `network` / `display` verdict families, `Features` gating, renumber coalescing)
**Confidence:** HIGH for the wire contract (read from the daemon's source and its D-Bus tests, plus a live probe of the 0.13.0 binary on a private bus); MEDIUM for the UI-shape recommendations (inferred, flagged)

## Summary

Phase 7 adds no stack and no D-Bus calls. Everything it needs is already on the wire from usbeehive 0.13.0, and the client side already has the right seams: `store.hasFeature(name)` (Phase 6), the pure-policy-module pattern (`charging-policy.js` takes a plain `batteryFeature` flag), `verdict-text.js` for gettext text from `code` + `facts`, `label-table.js` `valueTable()` for token labels, `property-policy.js` tiers, the `moveIds` / `onDevicesReconnected` id-move path, and `SignalRegistry.addTimeout` for timers.

The single most important finding is that **the daemon's `topology.via` does not mean the same thing on every category**, and the shipped Phase 5 helper treats it as if it did. Read from the daemon source (`src/dbus/v6/topology.rs:47-66`): a `typec_port` carries `via = "tb:<route>"` naming the Thunderbolt router **behind** it (downstream); a `display` carries `via = "typec:portN"` naming the port it **hangs off** (upstream); `thunderbolt_*` entries carry **no** `via`, only `tb_route`, `tb_depth` and a `tb:` `parent_id`; and **no USB entry ever carries `via`** in 0.13.0. Phase 5's `deriveTopologyInfo` reads `topology.via` on any entry as "the anchor this entry hangs off", so today a Type-C port with a Thunderbolt dock would render "Path: Through: TB3 Dock" on the port row, which is backwards. Phase 7's grouping must be category-aware and must fix that caption.

Second: TB-02's "including docks with their own xHCI" cannot be observed against 0.13.0. The daemon publishes no join from a dock's own xHCI tree to its router or port (no `via` on USB entries, verified by the daemon's own test `no_entry_carries_a_topology_via_key`). The generic tree-top rule Phase 5 shipped (follow `parent_id` to the top, read the top's `via`) is the correct forward-compatible behavior and must be kept and unit-tested with spec-shaped fixtures; it is inert on real 0.13.0 data. Third: Phase 5 covers only a sliver of TB-03 (`data_link` `cable_limit` on the port row; a trust row driven by three of the ten flag codes, ignoring `trust.state`), so most of TB-03 is new work. Fourth: KIND-02's coalescer hooks cleanly into `dbus-client.js` `_onDevicesChanged` exactly where the notable toasts are dispatched today; the identity facts it needs are in the store but `_rootInfo` returns only `category` and `device_class`, so it needs a sibling that returns identity.

**Primary recommendation:** Add one zero-import policy module (`src/entry-kinds.js`) for feature flags, entry visibility, per-kind row parts and category-aware grouping, and one zero-import coalescer (`src/renumber-coalescer.js`, timer functions injected); route every new string through `verdict-text.js` / `label-table.js`; fix `deriveTopologyInfo` / `dataLinkForPort` for the `typec_port` `via` direction; test everything under plain `gjs -m` like the existing suites.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

#### Feature gating (KIND-01)
- **D-01:** Gate on `store.hasFeature(name)` only, never on version. Mapping (design spec section 2.3 `Features`, section 4 tokens): network row and `network` section parsing `network`; `network` verdict codes `verdict:network`; adapter maximum and `below_adapter_maximum` text `ethtool`; display rows `display`; live-mode rows `drm` (without `drm`, show the `live_mode_status` outcome neutrally, not an error); Thunderbolt rows `thunderbolt`; `data_link` / `cable_trust` verdict rows `verdict:data_link` / `verdict:cable_trust`; display verdicts `verdict:display`. (inferred: the spec lists names but not which UI element maps to which)
- **D-02:** A feature absent hides rows, groups and text, and entries of that category are dropped from the popover list defensively (a daemon that sends an entry of a kind it does not list in `Features` is treated as a stale or odd daemon; nothing raises). Pure policy functions take a plain `features`-derived flags object (as Phase 6's `batteryFeature` does) so they stay unit-testable without GJS.
- **D-03:** `Features` is re-read by the existing client machinery (Phase 6 WR-04 retry); rows re-evaluate on the next render. No new D-Bus calls.

#### Network (NET-01, NET-02)
- **D-04:** One link row on the adapter, text from the `network` section: "1000 Mb/s full duplex" plus ", limited by USB 2.0" when the `network` verdict is `usb_link_limits` (facts `net_speed_mbps`, `usb_speed_mbps`, `adapter_max_mbps`; the USB speed label reuses the existing USB link formatter). No carrier or `operstate` not `up` reads as "No link" / the operstate token's gettext label. Error counts (`rx_errors_count`, `tx_errors_count`) appear only when nonzero, as one "Errors" row; `adapter_max_mbps` as "Adapter maximum" in the detail tier.
- **D-05:** `usb_link_limits` and `below_adapter_maximum` get gettext text built from `code` and `facts` (never the daemon's English `summary`), added to `verdict-text.js`. Both are daemon severity `notice`; they feed the tile and the issue-first sort through the existing severity path with no client-side re-grading. `limiting_hub_id` is looked up in the store for a headline, falling back to omission.
- **D-06:** `network.duplex` / `network.operstate` unknown tokens render verbatim; `unknown` renders as no text. Missing key means unknown, never an error.

#### Displays (DSP-01..04)
- **D-07:** A `display` entry shows: connector (`display.connector`), connector type label (gettext table over `displayport`, `edp`, `hdmi_a`, `hdmi_b`, `dvi_d`, `dvi_i`, `vga`, `usb`; unknown token verbatim), PnP id, EDID top mode ("3840x2160 @ 60 Hz"), live mode likewise when `live_mode_status` is `read`, else a status line from a gettext table (`feature_disabled`, `not_permitted`, `not_driven`, `not_live`; unknown verbatim). DisplayPort lane count (`typec.dp_lanes`) shows on the Type-C port entry and in the monitor's `below_monitor_maximum` / `adapter_limit` text where present (DSP-03).
- **D-08:** `display` verdict codes `fine`, `below_monitor_maximum`, `adapter_limit`, `unknown_mode` have gettext text from `facts`. `fine` is `info` (no tile effect); the others are `notice`. An unknown code renders the generic fallback already used by `verdict-text.js` (no raise).
- **D-09:** Monitors have no `identity.product` guaranteed; the row title is the daemon `headline`, rendered verbatim as untrusted text (`.text`, never markup).
- **D-10:** `display` entries without `topology.via` are shown ungrouped (no anchor guessed). `topology.via` on a `display` or tree top names the anchor; same grouping mechanism as TB (below).

#### Thunderbolt and dock grouping (TB-01..03)
- **D-11:** `tb:` entries render `link.tb_generation`, `link.tb_class` (label "class", never "Thunderbolt 4/5": labels via gettext table over `legacy`, `gen2_class`, `gen3_class`, `gen4_class`; unknown verbatim) and `link.host_max_mbps` (and `topology.tb_route` / `tb_depth` in the detail tier). `thunderbolt_peer` shows host-to-host (`data_link` `host_to_host`, no culprit).
- **D-12:** Dock grouping follows consumer spec section 7 exactly: follow `topology.parent_id` to the tree top, group under the top's `topology.via` entry (the `tb:` router, else the `typec:` port); never from bus numbers or ids; no `via` means own group without anchor. Phase 5 already built the "Through: %s" caption and `viaHeadline` (popover.js); Phase 7 extends the grouping so `tb:` and `drm:` entries and docks with their own xHCI sort under the anchor in the list, not just carry a caption. (inferred: caption-only was the Phase 5 stop-gap, the roadmap goal says "grouped under")
- **D-13:** `data_link` and `cable_trust` render per design spec section 7.2: the cable trust row reads `trust.state` (`proven`, `clean`, `noted`, `warned`, `not_read`, `epr_contradiction`, `unknown`) plus `trust.flags` codes via gettext, not individual `cable.trust.*` flags. Planner must first check what Phase 5 already ships for these (popover.js dataLink/cable trust rows) and close only the gaps; do not rewrite working Phase 5 code.
- **D-14:** New categories get icons in `device-icon.js` using existing symbolic icons shipped in `icons/` or GNOME theme names only (no new binary assets beyond simple SVG symbolic icons if needed).

#### Renumbering without false unplug/plug toasts (KIND-02) (inferred rule)
- **D-15:** The daemon never sends `reconnected` for `tb:` / `drm:` groups. usbee coalesces: for notable `removed` / `added` events whose root category is `display`, `thunderbolt_device` or `thunderbolt_peer`, the toast is held for a short window (1500 ms, GLib timeout, constant in `notify-policy.js`). If an opposite-kind event with the same identity key arrives inside the window (including the same signal batch or an `added` that arrives before its `removed`), both toasts are dropped and the pair is treated as a move: per-id state (verdict mutes, open notifications, store entries) moves previous id to new id through the existing `moveIds` / `onDevicesReconnected` path. If no counterpart arrives, the held toast fires at expiry unchanged.
- **D-16:** Identity key (pure function in `notify-policy.js`, no id parsing): `display`: category + `display.pnp_id` + headline (EDID name lives in the headline; serial is never published, so two identical monitors can coalesce, accepted: a swap of identical monitors is not a user-visible unplug); `thunderbolt_*`: category + `identity.vendor_id` + `identity.product` / headline + `topology.tb_route` is NOT used (route renumbers). A key built from fewer than two non-empty parts is not coalesced (fail toward showing a toast, matching the existing default-allow stance). The removed entry's identity comes from the pre-refetch store snapshot (`_rootInfo` pattern), the added entry's from the post-refetch one.
- **D-17:** USB entries are untouched: USB dock pairing is the daemon's (`reconnected`), unchanged.

#### Process
- **D-18:** Strings through gettext, `.pot` regenerated with the exact CLAUDE.md command, CHANGELOG `[Unreleased]` entries, no version bump/tag. Documented API only. Tests: pure-logic unit tests under `tests/` (node, no GJS) for policy, text tables, grouping and the coalescer with fake timers; payload fixtures derived from `usbeehive/tests/dbus_v6_interface.rs` and `tests/golden/`. Live check only on a private bus (`dbus-run-session`), never the user's daemon or Shell.

### Claude's Discretion
Exact row labels and ordering inside the detail panel, icon choices, coalescing window value within 1-3 s, file split (a new `src/` module for grouping/coalescing is fine), "Through:" wording reuse.

### Deferred Ideas (OUT OF SCOPE)
- Per-monitor serial-based identity (not published by the daemon).
- `fault` family and `sources` captions: Phase 8.
- Human UAT needing hardware: Thunderbolt dock, real monitors, USB Ethernet adapter, renumbering on live hotplug; Shell restart.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| KIND-01 | Each new surface renders only when `Features` lists it; absent features hide UI without error | Exact `Features` list verified in daemon source and live (Finding F1); `display`, `network`, `thunderbolt` and every `verdict:*` are unconditional at 0.13.0, only `ethtool` and `drm` vary by build (Pitfall 1). Filter point: `visibleDevices` + tile input + property loop (Pattern 1). |
| KIND-02 | A renumbered `tb:` / `drm:` group does not produce separate unplug/plug toasts | Daemon emission order and the "never paired" limitation verified (F6); hook point `_onDevicesChanged` lines 747-753; coalescer design (Pattern 5); identity-key interpretation (Open Question 4). |
| NET-01 | Adapter link row from the `network` section | Exact keys and absence rules verified (F3); live adapter on this machine shows `carrier false`, `operstate down`, no `speed_mbps` / `duplex` (the "No link" case). Pattern 3. |
| NET-02 | `usb_link_limits` / `below_adapter_maximum` gettext text, feed tile and sort at their severity | Codes, severities (`notice`), culprits and facts verified (F5). Existing severity path makes `notice` move neither tile nor sort (Open Question 1, needs a decision). |
| DSP-01 | `display` entries render connector, type, PnP id, top mode, live mode, `live_mode_status` | Exact `display` section keys verified (F3), headline = EDID name else `Display on <connector>`, subtitle = connector, icon `video-display` (fails the symbolic regex, Pitfall 5). |
| DSP-02 | Monitor grouped under its Type-C port or dock via `topology.via` | Display `via` = `typec:portN` only when kernel-joined (F2); grouping algorithm (Pattern 2). |
| DSP-03 | Display verdict codes in gettext; `typec.dp_lanes` shown | Codes, severities, facts (incl. `dp_lanes` fact) verified (F5); `typec.dp_lanes` lives on the `typec_port` entry (F3). |
| DSP-04 | Unknown connector types, modes, codes degrade verbatim / neutral | Token tables verified; unknown-token convention already in `valueTable()` / `verdict-text.js` default branch (Pattern 4). |
| TB-01 | `tb:` entries render generation, class, host maximum | `link.tb_generation` absent on peers and when kernel says 0; `link.tb_class` absent when unclassifiable; `link.host_max_mbps` only on the entry attached to a Type-C port (F3, Pitfall 6). |
| TB-02 | TB docks group devices under the Type-C port via `topology.via` (incl. own-xHCI docks) | Real direction is port -> router (F2). Own-xHCI join not published by 0.13.0 (F2, Open Question 3). |
| TB-03 | `data_link` and `cable_trust` families render; trust row from `trust.state` + `trust.flags` | Phase 5 gap list (F4); all codes and tokens verified (F5). |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

From `/home/blk/projects/oss/usbee/CLAUDE.md` (authority equal to locked decisions):

- Pure GJS (ESM) inside gnome-shell; no bundled binaries, no minified JS, documented API surface only (no private `St.*` / `Main.panel._*` beyond what the codebase already uses).
- All USB knowledge flows through usbeehive via D-Bus; USBee does no `/sys` or udev access. Heavy lifting belongs in the daemon; if logic would be non-trivial in the indicator, push it upstream.
- GSettings schema `org.gnome.shell.extensions.usbee` only.
- Every user-visible string through gettext; `_('...').format(...)`, never template literals or concatenation for prose.
- No synchronous D-Bus on the main loop; drive UI from signals, no polling timers under ~1 s.
- `MessageTray.Source` / `Notification` for notifications (never `Gio.Notification`).
- `.pot` regeneration only with the exact command: `xgettext --from-code=UTF-8 --package-name=USBee -o po/usbee@bitcreed.us.pot usbee@bitcreed.us/prefs.js usbee@bitcreed.us/src/*.js` (`prefs.js` first; no `--package-version`).
- Pack with `--extra-source=src --extra-source=icons`; a new `src/*.js` module is picked up automatically, a new icon must sit in `icons/`.
- CHANGELOG `[Unreleased]`; no version bump, no tag in this phase.
- Global user rules: US spelling; conventional commits, path-scoped `git commit -- <paths>`; tests: targeted test after each task, full suites once per plan.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Deciding entry kinds, joins, verdicts, severities | usbeehive daemon (API/backend) | — | Project rule: daemon owns USB knowledge; usbee never re-grades |
| Feature gate (`Features` -> flags) | Client store (`device-store.js` `hasFeature`) | Pure policy (`entry-kinds.js`) | Store holds the set; policy takes a plain flags object |
| Entry visibility, row parts, grouping order | Pure policy modules (zero-import) | `popover.js` render | Unit-testable under bare gjs; popover only maps tokens to widgets |
| Prose for verdict codes and tokens | `verdict-text.js` / `label-table.js` (gettext) | — | One gettext vocabulary; xgettext extraction |
| Renumber coalescing (KIND-02) | `dbus-client.js` (timers, event plumbing) | Pure `renumber-coalescer.js` + `notify-policy.js` identity key | Timers need GLib + registry; decisions stay pure |
| Toasts, mutes, open-notification moves | `notifier.js` (MessageTray) | `notify-policy.js` | Existing single path; reuse `onDevicesReconnected` |

## Verified Findings (wire contract and existing code)

### F1. `Features` at 0.13.0 [VERIFIED: ../usbeehive/src/dbus/v6.rs:148-183]

```rust
pub const FEATURES: &[&str] = &[
    "identity", "link", "topology", "power", "typec", "cable", "trust",
    "network", "kernel", "battery", "display", "verdicts", "sources",
    #[cfg(feature = "ethtool")]
    "ethtool",
    "verdict:charging", "verdict:data_rate", "verdict:data_link",
    "verdict:cable_trust", "verdict:network", "verdict:fault",
    "verdict:hub_power", "verdict:display", "thunderbolt",
];
pub fn feature_names() -> Vec<&'static str> {
    let mut names = FEATURES.to_vec();
    if cfg!(feature = "drm") { names.push("drm"); }
    names
}
```

(reformatted onto fewer lines; tokens verbatim). `runtime_features` (lines 189-198) appends `usb_ids` and `cable_fingerprints` when those databases loaded.

Live probe of `../usbeehive/target/release/usbeehived` (0.13.0) on a private bus (`dbus-run-session`), output pasted:

```
as 25 "identity" "link" "topology" "power" "typec" "cable" "trust" "network" "kernel" "battery" "display" "verdicts" "sources" "ethtool" "verdict:charging" "verdict:data_rate" "verdict:data_link" "verdict:cable_trust" "verdict:network" "verdict:fault" "verdict:hub_power" "verdict:display" "thunderbolt" "drm" "usb_ids"
```

Consequence: on any 0.13.0 daemon `network`, `display`, `thunderbolt`, `verdict:network`, `verdict:display`, `verdict:data_link`, `verdict:cable_trust` are always present. Only `ethtool` (Cargo feature, off by default, `Cargo.toml` `[features]`) and `drm` (off by default) vary. The "feature absent" branches for the other names are exercised only by unit tests with synthetic flag sets.

Category tokens [VERIFIED: ../usbeehive/src/dbus/v6.rs:204-213]: `"usb_device"`, `"typec_port"`, `"hub"`, `"display"`, `"thunderbolt_device"`, `"thunderbolt_peer"`.

### F2. `topology.via` direction differs by category [VERIFIED: ../usbeehive/src/dbus/v6/topology.rs:47-66, 121-130]

```rust
    if let Some(port) = &s.typec_port {
        if let Some(dev) = ctx.topology.and_then(|t| t.usb_for_typec(port)) {
            put(&mut map, "usb_device_id", format!("usb:{}", dev.bus_port));
        }
        if let Some(route) = &s.tb_route {
            put(&mut map, "via", format!("tb:{route}"));
        }
        return Some(("topology", map));
    }

    if let Some(r) = &s.tb_router {
        put_tb_topology(&mut map, &r.route);
        return Some(("topology", map));
    }

    if let Some(display) = &s.display {
        let via = display.typec_port_id.as_ref()?;
        put(&mut map, "via", via.clone());
        return Some(("topology", map));
    }
```

```rust
fn put_tb_topology(map: &mut SectionMap, route: &str) {
    put(map, "tb_route", route.to_string());
    if let Some(depth) = Topology::tb_depth(route) {
        put(map, "tb_depth", depth);
    }
    if let Some(parent) = Topology::tb_parent_route(route) {
        if Topology::tb_depth(&parent).is_some_and(|d| d >= 1) {
            put(map, "parent_id", format!("tb:{parent}"));
        }
    }
}
```

The USB branch (lines 68-116) emits `parent_id`, `hub_depth_raw`, `hub_depth_external`, `typec_port_id`, `port_id`, `peer_port_id`, `peer_port_state`, `connect_type` and hub keys, and **never `via`**. The daemon's D-Bus tests confirm each shape:

- `typec_port_joined_to_a_router_publishes_via` [VERIFIED: ../usbeehive/tests/dbus_v6_interface.rs:1955-1972]: `assert_eq!(string(&section(&port, "topology")["via"]), "tb:0-1");` and, for the dock at full rate, `assert!(verdict_of_opt(&dock, "data_link").is_none());`.
- `display_on_typec_has_topology_via` [VERIFIED: tests/dbus_v6_interface.rs:1640-1655]: `assert_eq!(string(&topology["via"]), "typec:port0"); assert_eq!(topology.len(), 1, ...)`, and the port carries `assert_eq!(uint(&typec["dp_lanes"]), 4);`.
- `display_entry_has_identity_and_display_sections` [VERIFIED: tests/dbus_v6_interface.rs:1533-1563]: an HDMI monitor has `// No Type-C join on HDMI: no topology section.`
- `thunderbolt_entries_carry_link_and_chain_keys` [VERIFIED: tests/dbus_v6_interface.rs:1729-1786]: `tb:0-1` has `tb_route` `"0-1"`, `tb_depth` 1 and no `parent_id` ("host routers are not entries"); `tb:0-301` has `tb_depth` 2 and `parent_id` `"tb:0-1"`; host router `tb:0-0` is never an entry.
- `no_entry_carries_a_topology_via_key` exists at tests/dbus_v6_interface.rs:557-565 (hub fixture).

The design spec agrees in its entry-kind table (DBUS-V6-DESIGN-SPEC.md 2.1, line 150: "The Type-C port and USB devices behind it point at it via `topology.via`") and the handover (`MILESTONE-INPUT...md` line 82: "`topology.via` on a Type-C port"), but its key row (line 1035) describes `via` as "entry `id` (`typec:` or `tb:`) a separate tree or a display hangs off", which is the upstream sense. **Trust the code:** on `typec_port` it is downstream.

**Gap in shipped code** [VERIFIED: usbee@bitcreed.us/src/link-verdict.js:738-769]: `deriveTopologyInfo` starts with `let viaId = stringOrNull(topology.via);` for every category, so a `typec_port` with `via: 'tb:0-1'` gets `viaHeadline` = the dock's headline, and `popover.js` `buildTopologyCaptions` (lines 1180-1187) renders `_('Through: %s').format(topo.viaHeadline)` on the **port** row. Phase 7 must exclude `typec_port` from the upstream `via` read.

### F3. Section keys of the new kinds [VERIFIED: daemon builders, quoted]

`network` [VERIFIED: ../usbeehive/src/dbus/v6/network.rs:28-48]: `put(&mut map, "ifname", ...)`, `"speed_mbps"` (when known), `"duplex"`, `"carrier"`, `"operstate"`, `"rx_errors_count"`, `"tx_errors_count"`, `"adapter_max_mbps"`, each only when known. Duplex tokens [VERIFIED: ../usbeehive/src/net.rs:122-129]: `"full"`, `"half"`, `"" | "unknown" => None`, other -> `"unknown"`. Operstate tokens [VERIFIED: network.rs:55-65]: `"up"`, `"down"`, `"dormant"`, `"lower_layer_down"`, `"not_present"`, `"testing"`, `"" | "unknown" => None`, other -> `"unknown"`. Spec row: `network.speed_mbps` absent when "No carrier, or kernel reports `-1`"; `network.carrier` absent when "Interface down (kernel refuses the read)".

Live probe of this machine's RTL8153 (`usb:5-2.1.1`), pasted excerpt: `"network": {... "adapter_max_mbps": {"type": "u", "data": 1000}, "carrier": {"type": "b", "data": false}, "ifname": {"type": "s", "data": "enxd0c24e46d390"}, "operstate": {"type": "s", "data": "down"}, "rx_errors_count": {"type": "u", "data": 0}, "tx_errors_count": {"type": "u", "data": 0}}` — no `speed_mbps`, no `duplex`, no `network` verdict. Daemon icon there is `"network-wired"` (not `-symbolic`).

`display` [VERIFIED: ../usbeehive/src/dbus/v6/display.rs:23-50]: `"connector"` (always), `"connector_type"` (always), `"pnp_id"`, `"edid_version"`, `"max_width_px"`, `"max_height_px"`, `"max_refresh_hz"` (type `d`), `"live_width_px"`, `"live_height_px"`, `"live_refresh_hz"` (only when read), `"live_mode_status"` (always). Live-mode tokens [VERIFIED: ../usbeehive/src/display.rs:50-59]: `"read"`, `"not_permitted"`, `"not_driven"`, `"feature_disabled"`, `"not_live"`, `"unknown"`. Connector tokens [VERIFIED: display.rs:202-213]: `"displayport"`, `"edp"`, `"hdmi_a"`, `"hdmi_b"`, `"dvi_d"`, `"dvi_i"`, `"vga"`, `"usb"`, `_ => "unknown"`. Core fields [VERIFIED: display.rs summary(), lines ~343-365]: headline = EDID monitor name else `format!("Display on {}", info.connector)`; `subtitle: info.connector.clone()`; `icon: "video-display".into()`; `identity` carries only `product` (test asserts no `device_class`, `vendor_id`, `product_id`, `vendor`). Internal panels (eDP etc.) are filtered out by the daemon (display.rs module doc line 12).

`link` on Thunderbolt entries [VERIFIED: ../usbeehive/src/dbus/v6/link.rs:96-130]: `"rx_lanes"`, `"tx_lanes"`, `"rx_lane_speed_mbps"`, `"tx_lane_speed_mbps"` (each when known), `"tb_generation"` only `if r.generation > 0` (so never on an XDomain peer), `"tb_class"` only when classifiable, `"xdomain"` always, `"authorized"` only when the kernel publishes it. Class tokens: `"legacy"`, `"gen2_class"`, `"gen3_class"`, `"gen4_class"`, `"unknown"`. `link.speed_mbps` is published for TB entries (test: `40_000`). `host_max_mbps` / `cable_max_mbps` come only from the data link "on the entry attached to a Type-C port" (link.rs module doc lines 10-12), so an unjoined router has no `host_max_mbps`.

`typec.dp_lanes` (`u`, 2 or 4) and `typec.dp_pin_assignment` live on the `typec_port` entry (design spec rows 1083-1084; live test above).

### F4. What Phase 5 already ships for TB-03 / DSP-02 / TB-02 (close only the gaps)

| Area | Shipped (file:lines) | Gap for Phase 7 |
|------|----------------------|-----------------|
| `data_link` text | `verdict-text.js:278-293` `dataLinkRowText`: `if (verdict.code !== 'cable_limit') return null;` | Eight more codes (`host_limit`, `device_limit`, `hub_limit`, `degraded`, `unknown_cable`, `cable_contradicts_active`, `blocked_by_security`, `host_to_host`) plus an unknown-code fallback |
| `data_link` placement | `popover.js:983-989` renders it only on `typec_port` rows; `link-verdict.js:789-794` `dataLinkForPort` looks up only `topology.usb_device_id` | Render on the entry that carries it (attached USB entry, `tb:` router, `thunderbolt_peer`); on a `typec_port`, fall back to `topology.via` when it names a `tb:` entry (the TB dock carries the verdict, F2) |
| Trust row | `popover.js:1267-1290` `buildTrustRow`: only `TRUST_FLAG_ORDER = ['zero_vid', 'vid_unknown', 'reserved_bits']` (line 44); returns with no row when none of those three is present; `trust.state` used only for the amber test | Row driven by `trust.state` (all five daemon tokens plus verbatim unknown) and all ten flag codes (`trustFlagText` knows three, `verdict-text.js:302-313`) |
| `cable_trust` notification | `verdictNotificationText` (`verdict-text.js:324-352`) falls through to daemon `summary` for any family but `charging` / `data_rate` | gettext text for `epr_contradiction` (the one `warning` code, already notified today with English daemon prose) |
| `via` caption | `link-verdict.js:738-769` + `popover.js:1166-1188` "Through: %s" | Category-aware anchor (F2); ordering under the anchor in the list (D-12) |
| Grouping in the list | `popover.js:150-181` `visibleDevices`: filters then a stable issue-first sort; no grouping | Group step inside `visibleDevices` so both the rebuild and in-place paths share it |
| New-kind keys in the property loop | `network.*`, `display.*`, `link.tb_*`, `topology.tb_*`, `typec.dp_*`, `link.host_max_mbps` are in no set of `property-policy.js` (lines 55-188), so they render raw in the technical tier | Assign tiers + labels; skip a whole section whose feature is absent |
| Icons | `device-icon.js:97-117`; daemon icons `"video-display"` / `"thunderbolt"` fail `SYMBOLIC_ICON_RE = /^[a-z0-9][a-z0-9-]*-symbolic$/` (line 47), so displays and TB routers fall to `drive-removable-media-symbolic` | Category shortcuts |

### F5. Verdict codes, severities, facts of the four families [VERIFIED: daemon source]

`data_link` [VERIFIED: ../usbeehive/src/datalink.rs:119-150]: tokens `"cable_limit"`, `"host_limit"`, `"device_limit"`, `"hub_limit"`, `"degraded"`, `"unknown_cable"`, `"cable_contradicts_active"`, `"blocked_by_security"`, `"host_to_host"`; `Fine => None` (no verdict at full rate). Severity: `CableLimit | HubLimit | Degraded | CableContradictsActive | BlockedBySecurity => Severity::Notice`; `HostLimit | DeviceLimit | UnknownCable | HostToHost => Severity::Info`. No `data_link` code is `warning`. Facts per spec 7.2 (`active_mbps`, `host_max_mbps`, `cable_max_mbps`, `device_max_mbps`, `hub_max_mbps`, `limiting_hub_id`, `companion_missing`, `lanes`); daemon test: `blocked_by_security` has empty facts, `host_to_host` has exactly `active_mbps` and `lanes` (tests/dbus_v6_interface.rs:1917-1951).

`cable_trust` code [VERIFIED: ../usbeehive/src/trust.rs:280-287]: `if self.epr_contradiction() { "epr_contradiction" } else { self.state.wire_token() }`, so codes = the state tokens plus `epr_contradiction` (severity `warning`, culprit `cable`, trust.rs:804). `trust.state` tokens [VERIFIED: ../usbeehive/src/dbus/v6/trust.rs:41-49]: `"proven"`, `"clean"`, `"noted"`, `"warned"`, `"not_read"` (spec adds `unknown` as the unmappable fallback). **`epr_contradiction` is a verdict code, never a `trust.state` value** — D-13's list mixes the two; render it from the `cable_trust` verdict, not from `trust.state`. Flag codes [VERIFIED: trust.rs:52-63]: `"zero_vid"`, `"vid_unknown"`, `"reserved_bits"`, `"invalid_vdo_version"`, `"invalid_termination"`, `"epr_with_20v_max"`, `"reserved_latency"`, `"reserved_speed"`, `"reserved_current"`. Flag severities `note` / `warning`, kinds `trust` / `decode` (spec 4.31, 4.32).

`network` [VERIFIED: ../usbeehive/src/verdict.rs:740-830]: `code: "usb_link_limits"`, `Severity::Notice`, culprit `Hub` (with `limiting_hub_id` fact) else `Unknown`, facts `net_speed_mbps`, `usb_speed_mbps`, optional `adapter_max_mbps`; `code: "below_adapter_maximum"`, `Severity::Notice`, `Culprit::Unknown`, facts `net_speed_mbps`, `advertised_max_mbps`, optional `adapter_max_mbps`. Daemon test `nic_behind_a_usb2_hub_publishes_its_network_section_and_verdict` (tests/dbus_v6_interface.rs:1657-1697) shows facts `net_speed_mbps` 1000, `usb_speed_mbps` 480, `limiting_hub_id` `"usb:2-1"`.

`display` [VERIFIED: ../usbeehive/src/verdict.rs:905-1050]: `"fine"` (`Severity::Info`, `Culprit::None`), `"adapter_limit"` and `"below_monitor_maximum"` (`Severity::Notice`; `adapter_limit` culprit `Adapter` or `Unknown`), `"unknown_mode"` (`Severity::Info`, `Culprit::Unknown`). The `dp_lanes` fact is pushed only for the below-top branch (`facts.push(("dp_lanes".to_string(), FactValue::UInt(lanes)))`, line 936). `unknown_mode` facts carry the top mode when known and the live mode when read. Daemon test (replayed tree): `unknown_mode`, `info`, `unknown`, facts `max_width_px` 3440 etc., no `live_width_px` (tests/dbus_v6_interface.rs:1568-1584).

Severity consequence: **no verdict on a `tb:` or `drm:` entry can be `warning` at 0.13.0** (data_link max `notice`, display max `notice`; `fault` is on USB/Type-C only; `cable_trust` is on `typec_port`). So no notification and no mute can exist for those ids in practice; the KIND-02 mute/notification move is defensive.

### F6. DevicesChanged behavior for `tb:` / `drm:` [VERIFIED: design spec 8.2 lines 1637-1677; ../usbeehive/src/dbus/emit.rs:257-260, 431-436; src/dbus/group.rs:1-30]

- `is_notable`: `!s.and_then(|s| s.usb_device.as_ref()).is_some_and(|d| d.port_connect_type == "hardwired")`, so `tb:` / `drm:` adds and removes are notable (unless reason `resume`).
- group.rs doc: "[`pair_groups`] never pairs an all-`tb:` or all-`drm:` group, and a Thunderbolt domain, DRM card or MST connector that comes back renumbered reads as `removed` plus `added`."
- Emission order within one refresh (spec 8.2): `removed`, then `reconnected`, then `added`, then `changed`, then all `VerdictChanged` (`raised` for verdicts on new entries). A renumber detected in one refresh therefore arrives as `removed` (gen N) then `added` (gen N) back to back, before the `ListDevices` refetch returns. A renumber split across refreshes can arrive in either order.
- Events fold under their topmost changed ancestor: a TB chain (`tb:0-1` -> `tb:0-301`) is one group with root `tb:0-1`; a display joined to a port is its own group unless its port also changed.

### F7. Client hook points [VERIFIED: usbee@bitcreed.us/src/dbus-client.js]

- `_rootInfo(rootId)` (lines 675-682) returns `{category: dev.category, deviceClass: dev.sections?.identity?.device_class ?? null}` from the store as it stands.
- `_onDevicesChanged` (706-754): `removedRoot` is read synchronously before the refetch (line 716); `removed` calls `this._notifier?.onEntriesRemoved(...)` for every member immediately (720-724), notable or not; `reconnected` calls `this._store.moveIds(previousIds, ids)` and `this._notifier?.onDevicesReconnected(previousIds, ids)` (726-733); toasts at 749-753: `if (kind === 'removed') this._notifier?.onDeviceChange('removed', pairs, removedRoot); else if (kind === 'added') this._toastAdded(rootId, pairs)...`.
- `_toastAdded` (759-764) awaits `this._pendingSnapshot`, bails on lifecycle change, then toasts with the post-refetch `_rootInfo`.
- `SignalRegistry.addTimeout(sourceId)` [VERIFIED: src/signal-registry.js:73-83] returns an idempotent handle that must be called when the timer fires naturally ("Without this, dispose() would call GLib.Source.remove() on a stale id and emit GLib-CRITICAL").
- `Notifier.onDevicesReconnected(previousIds, ids)` [VERIFIED: src/notifier.js:278-328] moves open notifications and `verdict-mutes` entries; `onEntriesRemoved(ids)` (337-346) destroys notifications of removed ids.

## Standard Stack

No new libraries. Phase 7 uses only what the extension already imports.

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| GJS ESM | 1.80+ (dev box: 1.88.0) | Language/runtime | Only runtime inside gnome-shell |
| `GLib.timeout_add` + `SignalRegistry.addTimeout` | GLib 2.80+ | KIND-02 hold window | Existing lifecycle-safe timer pattern (`empty-state.js:169-179`) |
| `PopupMenu.PopupSubMenuMenuItem` (existing rows) | Shell 46+ | Device rows | Existing accordion; grouping is ordering + style class, no nested submenus |
| gettext via `extension.js` | bundled | All strings | Project rule |

### Supporting
| Item | Purpose | When to Use |
|------|---------|-------------|
| Adwaita symbolic icons `video-display-symbolic`, `thunderbolt-symbolic`, `computer-symbolic`, `network-wired-symbolic` | Category icons | Present in `/usr/share/icons/Adwaita/symbolic/devices/` on the dev box (GNOME 50); presence on GNOME 46 for `thunderbolt-symbolic` is [ASSUMED] |

**Installation:** none.

## Package Legitimacy Audit

Not applicable: this phase installs no external packages (no npm/PyPI/crates dependency; GJS extension using GI only).

**Packages removed due to [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** none

## Architecture Patterns

### System Architecture Diagram

```
usbeehived (0.13.0)
  |  Features (as, const)        ListDevices / GetDevice        DevicesChanged / VerdictChanged
  v                                   v                                  v
dbus-client.js ---------------------------------------------------------------------------
  | featureSet() -> store.setFeatures      setDevices / replaceDevice     _onDevicesChanged
  |                                                                           |
  |                                    +--------------------------------------+
  |                                    | notable added/removed?
  |                                    |   root category in {display, thunderbolt_*}?
  |                                    |     yes -> renumber-coalescer (hold 1500 ms, keyed by identityKey)
  |                                    |              match opposite kind -> drop both toasts,
  |                                    |                                     notifier.onDevicesReconnected([old],[new])
  |                                    |              expiry -> notifier.onDeviceChange(kind, ...)
  |                                    |     no  -> notifier.onDeviceChange (unchanged USB path)
  v                                    v
device-store.js (devices, hasFeature) ---- 'changed' ----> tile.js
  |                                                          |
  v                                                          v
entry-kinds.js (pure)                                   popover.js
  kindFlags(store) -> {network, ethtool, display, drm,    visibleDevices: filters
                       thunderbolt, verdictNetwork, ...}   -> dropByFeature (entry-kinds)
  isEntryVisible(device, flags)                            -> issue-first sort of GROUPS
  groupOrder(devices, byId) -> [{device, anchorId, depth}] -> rows (child rows get indent class)
  networkRowParts / displayRowParts / thunderboltRowParts  detail blocks: network / display / TB /
                                                           data_link / trust (text from verdict-text.js,
                                                           labels from label-table.js)
```

### Recommended Project Structure

```
usbee@bitcreed.us/src/
├── entry-kinds.js        # NEW, zero-import: flags, visibility, row parts, anchor/grouping
├── renumber-coalescer.js # NEW, zero-import: hold/match state machine, timers injected
├── notify-policy.js      # + identityKey(entry), RENUMBER_HOLD_MS (D-15/D-16 place it here)
├── verdict-text.js       # + network, display, full data_link, cable_trust, trust state/flags text
├── label-table.js        # + labels and valueTable tokens for new keys
├── property-policy.js    # + tiers for new keys
├── link-verdict.js       # fix deriveTopologyInfo / dataLinkForPort for typec_port via
├── device-icon.js        # + category shortcuts
├── popover.js            # + blocks, grouping in visibleDevices, ctx flags
├── device-store.js       # tile input filtered by features; TB excluded from USB capability tier
└── dbus-client.js        # coalescer hook, _rootIdentity
tests/
├── entry-kinds.test.js        # NEW
├── renumber-coalescer.test.js # NEW (fake clock)
└── existing suites extended (link-verdict, notify-policy, property-policy, dbus-client, device-readers)
```

### Pattern 1: Feature flags object, decided once per render (KIND-01, D-01/D-02)

**What:** Build a plain flags object from the store in `buildRenderContext` (popover) and in the tile input, pass it to pure functions. Never call `hasFeature` inside pure modules.

```javascript
// src/entry-kinds.js (zero-import). Names are recommendations.
export function kindFlags(hasFeature) {
    const has = typeof hasFeature === 'function' ? n => hasFeature(n) === true : () => false;
    return {
        network: has('network'), verdictNetwork: has('verdict:network'), ethtool: has('ethtool'),
        display: has('display'), drm: has('drm'), verdictDisplay: has('verdict:display'),
        thunderbolt: has('thunderbolt'),
        verdictDataLink: has('verdict:data_link'), verdictCableTrust: has('verdict:cable_trust'),
    };
}
// Category -> feature that must be listed (D-02). Unlisted categories are not gated here
// (usb_device / hub / typec_port / unknown future tokens keep today's neutral rendering).
const CATEGORY_FEATURE = new Map([
    ['display', 'display'],
    ['thunderbolt_device', 'thunderbolt'],
    ['thunderbolt_peer', 'thunderbolt'],
]);
```

Apply it in three places so the gate is total: (1) `visibleDevices` drops gated categories; (2) the tile reads the same filtered list (`deriveTileText` today gets `this._devices`, unfiltered); (3) the property loop skips sections whose feature is absent (`network`, `display`) so their keys never print raw under "Technical details". Text that depends on a feature (adapter maximum needs `ethtool`; live mode needs `drm`; verdict rows need `verdict:<family>`) checks the flag in the parts function. `ctx.battery` stays as is; add the flags object beside it and include it in `rowFingerprint` (line 776-778 pattern) so a late `Features` re-read (D-03, `applyFeatures` emits `changed`) repaints rows.

### Pattern 2: Category-aware anchor and group order (DSP-02, TB-02, D-10, D-12)

**What:** One pure function `anchorOf(device, byId)` and one `groupOrder(devices, byId)`. Ids stay opaque; only `topology.*` keys are read.

Rules (from F2; the last rule is the Phase 5 generic rule kept for forward compatibility):

1. `typec_port` entries are group roots. Their own `topology.via` is **downstream** (the TB router behind them), never an upstream anchor.
2. `display`: anchor = own `topology.via` (a `typec:` id) when the store holds it; else ungrouped (D-10).
3. `thunderbolt_device` / `thunderbolt_peer`: walk `topology.parent_id` (bounded, visited set, `MAX_TREE_WALK`) to the chain top; anchor = the `typec_port` whose `topology.via` equals the top's id (reverse lookup over `byId`); if none, the chain top router itself is the group root (depth-1 routers with no joined port still group their chain).
4. USB entries (`usb_device`, `hub`): walk `parent_id` to the tree top; if the top has `topology.via` (not published by 0.13.0; spec shape) use it, resolving a `tb:` anchor transitively through rule 3 to its port; otherwise no anchor. Whether to also group USB trees under their port through `topology.typec_port_id` / the port's `topology.usb_device_id` is not required by any Phase 7 requirement; recommend **not** doing it in this phase (it would regroup every existing USB-C device and change the established list order) and record it as a deferred idea.
5. Anything else (unknown future category): no anchor.

Ordering: compute groups, keep the existing issue-first stable sort but sort **groups** by `max(hasIssue(member))`, emitting each group as root then members in snapshot order, members carrying `depth` 1 (or 2 for a chained router's children). Filters run first; if a filter hides the anchor (e.g. hide-empty-ports cannot, since a port with a dock is not `empty`; but hide-builtin or show-hubs can hide a USB anchor in future), its members fall back to ungrouped positions. Put the grouping inside `visibleDevices` so `populateDeviceRows` and `updateDeviceRowsInPlace` agree (the in-place path inserts new rows at their index in this list).

Rendering: no nested submenus (a `PopupSubMenu` inside a `PopupSubMenu` is not a supported Shell pattern; the codebase avoids it). Add a style class such as `usbee-device-row-child` (left padding in `stylesheet.css`, no color) to member rows, and keep the "Through: %s" caption in the member's detail panel. On the `typec_port` row itself, a downstream TB router can be named with a distinct caption (e.g. "Thunderbolt: %s") or not at all; it must not say "Through:".

Example (fixtures mirror the daemon tests):

```javascript
// Daemon-real shapes (tests/dbus_v6_interface.rs:1640-1655, 1729-1786, 1955-1972)
const port   = {id: 'typec:port0', category: 'typec_port', status: 'connected', headline: 'USB-C Port 0',
                sections: {topology: {via: 'tb:0-1'}, typec: {dp_lanes: 4}}};
const dock   = {id: 'tb:0-1', category: 'thunderbolt_device', headline: 'TB3 Dock',
                sections: {topology: {tb_route: '0-1', tb_depth: 1}}};
const ssd    = {id: 'tb:0-301', category: 'thunderbolt_device', headline: 'TB SSD',
                sections: {topology: {tb_route: '0-301', tb_depth: 2, parent_id: 'tb:0-1'}}};
const screen = {id: 'drm:card0-DP-1', category: 'display', headline: 'LS34A650U',
                sections: {topology: {via: 'typec:port0'}, display: {connector: 'DP-1'}}};
// groupOrder([...]) -> port (depth 0), dock (1), ssd (2), screen (1)
```

### Pattern 3: Row parts as tokens, prose in gettext modules (NET-01, DSP-01, TB-01)

**What:** Pure `networkRowParts(device, flags)`, `displayRowParts(device, flags)`, `thunderboltRowParts(device)` return tokens and numbers (or `null` when the section/feature is absent), mirroring `charging-policy.js` `batteryRowParts(device, batteryFeature)`. `popover.js` maps them to rows through `verdict-text.js` / `label-table.js`.

Network row ("Ethernet" label recommended, distinct from the USB "Link" row the same entry already shows):
- carrier `true` and `speed_mbps` present: `formatRate(speed)` + duplex label (D-06: `unknown` adds nothing, an unrecognized token verbatim) + the `usb_link_limits` clause when that verdict is present and `verdictNetwork`.
- carrier `false`, or `operstate` present and not `up`: "No link" (or the operstate label). Live example on this machine: `carrier false`, `operstate down`.
- carrier absent and no speed (interface down, kernel refused): fall back to operstate label; nothing at all if both absent.
- "Errors" row only when `rx_errors_count + tx_errors_count > 0` (both `u`, saturating).
- "Adapter maximum" (`formatRate(adapter_max_mbps)`) only with `flags.ethtool` and the key present, under the detail tier per D-04.

Display rows: "Connector" (`DP-1` + connector-type label), "Manufacturer" or "PnP ID" (`pnp_id` verbatim, it is a 3-letter EDID code), "Top mode" (`%d×%d @ %s Hz`; `max_refresh_hz` is a `d`, round for display, never `toFixed` a non-number), "Live mode" when `live_mode_status === 'read'` and `flags.drm`, else a status line from the live-mode table (with `drm` absent the daemon sends `feature_disabled`, which renders neutrally per D-01). `typec.dp_lanes` renders on the `typec_port` row as "DisplayPort lanes".

TB rows: "Thunderbolt" summary from `tb_generation` (when present) + `tb_class` label (D-11 wording "class"); "Host maximum" from `link.host_max_mbps` when present; "Route" / "Depth" (`topology.tb_route`, `topology.tb_depth`) in the technical tier; peers show the `host_to_host` data-link text. Suppress `usbIdRowText` on TB entries: it would label Thunderbolt `vendor`/`device` ids "USB ID" (`identity.vendor_id` 0x8086 / `product_id` 0x1234 are present on routers).

### Pattern 4: Unknown tokens and codes degrade, never raise (DSP-04)

Reuse the two existing conventions: `label-table.js` `valueTable()` maps known tokens and falls through to the token verbatim; `verdict-text.js` switches on `code` with a `default:` that returns the daemon's `summary` as plain text (`chargingRowText` lines 225-230 pattern). For `unknown` (the spec's own unmappable token) render no text where D-06 says so. Every numeric fact goes through the existing `numberFact` (finite, >= 0) helper; `max_refresh_hz` / `live_refresh_hz` are `d` and may be NaN on a malformed wire.

### Pattern 5: Renumber coalescer (KIND-02, D-15..D-17)

**What:** A zero-import state machine with injected `now()`, `schedule(ms, fn) -> cancel` and `emit(kind, pairs, rootInfo)` / `move(prevIds, ids)` callbacks; `dbus-client.js` supplies GLib + registry implementations.

```javascript
// src/renumber-coalescer.js (zero-import). Shape is a recommendation.
export class RenumberCoalescer {
    constructor({holdMs, schedule, onToast, onMove}) { /* pending: Map<key, {kind, ids, pairs, info, cancel}> */ }
    // key === null -> toast immediately (fail toward showing, D-16)
    offer(kind, key, pairs, info) {
        const other = kind === 'added' ? 'removed' : 'added';
        const held = key === null ? undefined : this._pending.get(key + '\u0000' + other);
        if (held) { held.cancel(); this._pending.delete(key + '\u0000' + other);
                    const [from, to] = kind === 'added' ? [held, {pairs}] : [{pairs}, held];
                    this._onMove(rootIds(from), rootIds(to)); return; }
        if (key === null) { this._onToast(kind, pairs, info); return; }
        // A second event of the same kind and key while one is held: flush the older one.
        ...
        const cancel = this._schedule(this._holdMs, () => { this._pending.delete(k); this._onToast(kind, pairs, info); });
        this._pending.set(k, {kind, pairs, info, cancel});
    }
    clear() { /* cancel all, drop held toasts (daemon vanished / disable) */ }
}
```

Hook (dbus-client.js lines 747-753): replace the two notifier calls with `coalescer.offer(...)` when the root category is in `{display, thunderbolt_device, thunderbolt_peer}`; USB/Type-C roots keep the direct call (D-17). For `removed`, compute the key synchronously from the pre-refetch store before the refetch starts (same place as `removedRoot`, line 716). For `added`, compute it inside `_toastAdded` after `await this._pendingSnapshot`. Add `_rootIdentity(rootId)` next to `_rootInfo` returning the entry (or the fields `identityKey` needs). Timer: `GLib.timeout_add(GLib.PRIORITY_DEFAULT, RENUMBER_HOLD_MS, cb)` registered with `this._registry.addTimeout(id)`; the callback calls the returned handle then returns `GLib.SOURCE_REMOVE`; the cancel path calls `GLib.Source.remove(id)` and the handle. Call `coalescer.clear()` in `_onVanished` (a held toast for a vanished daemon is stale) and make `schedule` a test seam on the client (like `_constructProxy`).

Move semantics: by the time a same-refresh `added` resolves, `ListDevices` has already replaced the store (old id gone, new id present), so `store.moveIds` is a no-op and can be skipped or called harmlessly (`moveIdsIn` returns `null` when nothing matches, and `_commit(null)` emits nothing). The useful half is `notifier.onDevicesReconnected([oldRoot], [newRoot])` for mutes and open notifications; at 0.13.0 no `tb:`/`drm:` verdict can be `warning` (F5), so this is defensive. Members beyond the root are not paired (no per-member identity); record that as accepted.

### Anti-Patterns to Avoid
- **Reading `topology.via` as upstream on every category:** inverts the port/dock relationship (F2).
- **Parsing ids** (`tb:0-301` route digits, `drm:card1-DP-1` card number) for grouping or identity: forbidden by consumer spec section 6/7 and D-12/D-16; use `topology.*` and `identity.*` keys only.
- **Rendering the daemon's English `summary`/`detail`** for a code this build knows (D-05, D-08).
- **Nested `PopupSubMenu` for groups:** unsupported; use ordering + indent class.
- **Gating on `Version` or `SchemaVersion`** instead of `Features` (D-01).
- **A pure module importing `resource:///...extension.js`:** makes it unloadable under bare `gjs -m` in CI (see `dbus-client.js:20-30` comment).

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Deciding whether USB limits the NIC, a monitor runs below max, which party limits a link | Client comparisons of speeds/modes | Daemon verdict `code`/`severity`/`culprit` | Project rule; BOS-spec no-synthesized-verdict rule |
| Pairing renumbered USB docks | Client USB pairing | Daemon `reconnected` + `previous_ids` | D-17; daemon has location keys |
| Timer lifecycle | Ad-hoc `GLib.timeout_add` bookkeeping | `SignalRegistry.addTimeout` handle | Avoids GLib-CRITICAL on disable/stale ids |
| Token -> label mapping | New lookup helpers | `label-table.js` `valueTable()` / `formatValueForKey` | Unknown-token passthrough already built and tested |
| Rate formatting | New formatter | `formatRate` (`link-verdict.js:127-135`) | Shared with tile and rows ("1000 Mb/s", "5 Gb/s") |
| Feature normalization | Re-parsing `Features` | `featureSet` + `store.hasFeature` | Already handles absent/unreadable |

**Key insight:** every judgment in this phase is already on the wire; the client's job is selection (which rows), ordering (which group), and words (gettext). Anything that compares two numbers to decide a state belongs in the daemon.

## Common Pitfalls

### Pitfall 1: "Feature absent" is untestable against a real 0.13.0 daemon
**What goes wrong:** Planner writes a live-check step expecting rows to vanish without `display`/`network`/`thunderbolt`.
**Why:** Those names are unconditional in `FEATURES` (F1); only `ethtool` and `drm` are build-dependent (the dev box's release build has both).
**How to avoid:** Cover absent-feature branches with unit tests using synthetic flag sets; the live check verifies only the present path. The `drm`-absent branch shows `live_mode_status` `feature_disabled`.

### Pitfall 2: The Type-C port's `via` read as "Through"
**What goes wrong:** Port row says "Through: TB3 Dock"; grouping puts the port under the dock.
**Why:** `deriveTopologyInfo` reads `topology.via` before checking category (F2, link-verdict.js:740).
**How to avoid:** Exclude `typec_port` in `deriveTopologyInfo`'s first read (keep the tree-top walk for USB); add a regression test with the daemon-real port shape. Existing tests at `tests/link-verdict.test.js:1023-1125` use spec-shaped USB fixtures and must keep passing.

### Pitfall 3: Thunderbolt entries win the "USB nGbps" tile
**What goes wrong:** A TB3 dock with `link.speed_mbps` 40000 becomes the Tier 2 winner and the tile reads "USB 40Gbps / linked at 40 Gb/s".
**Why:** `deriveCapabilityTile` (link-verdict.js:624-674) admits any entry with a positive ceiling; it predates TB entries.
**How to avoid:** Admit only `usb_device` / `hub` categories (or exclude `thunderbolt_*`), and feed the tile the feature-filtered list. [Inferred decision; needs planner sign-off.]

### Pitfall 4: `data_link` lookup misses TB docks
**What goes wrong:** A port with a TB dock shows no data-link row.
**Why:** The verdict lives on the `tb:` router (F2 test: "the dock carries the verdict"), but `dataLinkForPort` only follows `topology.usb_device_id`.
**How to avoid:** Fall back to the port's `topology.via` when it is a stored `thunderbolt_*` entry. Note the daemon publishes nothing at full rate (`Fine => None`), so "no row" is also the healthy case.

### Pitfall 5: New-category icons fall to the generic drive icon
**What goes wrong:** Monitors and docks show `drive-removable-media-symbolic`.
**Why:** Daemon icons `"video-display"` / `"thunderbolt"` are not `-symbolic` and fail `SYMBOLIC_ICON_RE`; displays and TB entries have no `identity.device_class`.
**How to avoid:** Category shortcuts in `iconForDevice` before the class lookup: `display` -> `video-display-symbolic`, `thunderbolt_device` -> `thunderbolt-symbolic`, `thunderbolt_peer` -> `computer-symbolic`. `thunderbolt-symbolic` is in Adwaita on the dev box (GNOME 50); on GNOME 46 it is [ASSUMED]; if absent, St renders the missing-icon glyph, so a safe alternative is bundling a small symbolic SVG under `icons/` and adding it to `BUNDLED_ICONS` (D-14 allows simple SVGs).

### Pitfall 6: Absent keys rendered as 0 or "Gen 0"
**What goes wrong:** "Thunderbolt generation 0", "0 Mb/s full duplex", "Host maximum —".
**Why:** `tb_generation` is omitted for kernel `0` and for every XDomain peer; `tb_class` omitted when unclassifiable (`tb:0-301` in the daemon test has generation 3 but no class); `speed_mbps` omitted without carrier; `host_max_mbps` only on the port-attached router.
**How to avoid:** Parts functions return `null` per field; rows render only present fields (existing "absence means unknown" rule).

### Pitfall 7: Coalescer races the VerdictChanged that follows `added`
**What goes wrong:** A muted verdict on the old id notifies again under the new id, because the mute moves only after the post-refetch identity resolves, while `VerdictChanged raised` for the new id arrives in the same refresh, before `ListDevices` returns.
**Why:** Spec 8.2 order puts all `VerdictChanged` after `DevicesChanged`; `_toastAdded` waits for the refetch.
**How to avoid:** Accept and document: no `tb:`/`drm:` verdict can be `warning` at 0.13.0 (F5), so nothing notifies. If a future daemon adds warning codes there, compute the added key from `GetDevice` or move the check earlier. Do not block VerdictChanged on the coalescer.

### Pitfall 8: Pure modules accidentally import gettext
**What goes wrong:** `gjs -m tests/entry-kinds.test.js` fails to load in CI.
**Why:** `resource:///org/gnome/shell/extensions/extension.js` exists only inside gnome-shell.
**How to avoid:** `entry-kinds.js`, `renumber-coalescer.js`, `notify-policy.js` import nothing (or only other zero-import modules: `wire-unpack.js`, `charging-policy.js`). Strings stay in `verdict-text.js` / `label-table.js` / `popover.js`, covered by source-guard tests as today.

### Pitfall 9: Test runtime mismatch
**What goes wrong:** Plans specify `node --test` (D-18 says "node, no GJS").
**Why:** Every existing suite is plain GJS: "Runtime — plain GJS, NOT node:test" (`tests/notify-policy.test.js:15-20`), and CI installs and runs `gjs -m "$t"` (`.github/workflows/ci.yml` lines 54-82).
**How to avoid:** New suites follow the existing harness (`check(name, cond)`, non-zero exit on failure), run with `gjs -m tests/<file>.test.js`. D-18's intent (pure logic, no Shell) is met; only the runner word differs.

### Pitfall 10: In-place update leaves group order stale
**What goes wrong:** A dock plugged in while the popover is open: rows inserted at the right index, but surviving rows are "deliberately not re-sorted" (popover.js:459-460).
**Why:** By design, to avoid collapsing an open panel.
**How to avoid:** Accept; the next open rebuilds. Fingerprint must include the anchor id/depth so the indent class updates on surviving rows.

## Code Examples

### Daemon-real payload fixtures for tests (from the daemon's own tests)

```javascript
// Network adapter behind a USB 2.0 hub (tests/dbus_v6_interface.rs:1657-1697)
const nic = {id: 'usb:2-1.1', category: 'usb_device', status: 'connected', headline: 'USB LAN',
    sections: {
        link: {speed_mbps: 480},
        network: {ifname: 'enp0s20f0u1u1', speed_mbps: 1000, duplex: 'full', carrier: true,
                  operstate: 'up', rx_errors_count: 0, tx_errors_count: 3},
        verdicts: [{family: 'network', code: 'usb_link_limits', severity: 'notice', culprit: 'hub',
                    summary: '', facts: {net_speed_mbps: 1000, usb_speed_mbps: 480,
                    limiting_hub_id: 'usb:2-1'}, since_generation: 1}],
    }};
// HDMI monitor, replayed tree (tests/dbus_v6_interface.rs:1533-1584)
const hdmi = {id: 'drm:card1-HDMI-A-1', category: 'display', status: 'connected',
    headline: 'LS34A650U', subtitle: 'HDMI-A-1', icon: 'video-display',
    sections: {
        identity: {product: 'LS34A650U'},
        display: {connector: 'HDMI-A-1', connector_type: 'hdmi_a', pnp_id: 'SAM', edid_version: '1.3',
                  max_width_px: 3440, max_height_px: 1440, max_refresh_hz: 99.98,
                  live_mode_status: 'not_live'},
        verdicts: [{family: 'display', code: 'unknown_mode', severity: 'info', culprit: 'unknown',
                    summary: '', facts: {max_width_px: 3440, max_height_px: 1440, max_refresh_hz: 99.98},
                    since_generation: 1}],
    }};
// XDomain peer (tests/dbus_v6_interface.rs:1770-1775, 1940-1951)
const peer = {id: 'tb:0-3', category: 'thunderbolt_peer', status: 'connected', headline: 'Other Laptop',
    sections: {link: {xdomain: true, tb_class: 'gen3_class'},
               verdicts: [{family: 'data_link', code: 'host_to_host', severity: 'info', culprit: 'none',
                           summary: '', facts: {active_mbps: 40000, lanes: 2}, since_generation: 1}]}};
```

### Identity key (D-16), with the "two parts besides category" reading

```javascript
// src/notify-policy.js (zero-import). Returns null when the key is too weak to coalesce.
export function identityKey(entry) {
    const s = v => (typeof v === 'string' && v !== '' ? v : null);
    const cat = s(entry?.category);
    let parts;
    if (cat === 'display') {
        parts = [s(entry.sections?.display?.pnp_id), s(entry.headline)];
    } else if (cat === 'thunderbolt_device' || cat === 'thunderbolt_peer') {
        const vid = entry.sections?.identity?.vendor_id;
        parts = [Number.isInteger(vid) ? String(vid) : null,
                 s(entry.sections?.identity?.product) ?? s(entry.headline)];
    } else {
        return null;
    }
    if (parts.some(p => p === null)) return null;
    return [cat, ...parts].join('\u0000');
}
```

Note: an EDID-less monitor's headline is `Display on <connector>` (display.rs), which changes with an MST rename and has no `pnp_id`, so it never coalesces; that is the intended fail-toward-toast behavior.

### Coalescer timer wiring (registry-safe)

```javascript
// dbus-client.js (recommended seam)
_schedule(ms, fn) {
    let release = null;
    const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        release?.();
        fn();
        return GLib.SOURCE_REMOVE;
    });
    release = this._registry.addTimeout(id);
    return () => { GLib.Source.remove(id); release(); };
}
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Trust row from three `cable.trust.*` flags | `trust.state` + `trust.flags[]` (10 codes, severity, kind) | usbeehive 0.13.0 / Devices6 | Rewrite `buildTrustRow` around the state |
| "Cable data limit" property | `data_link` verdict on the attached entry, 9 codes | 0.13.0 | Render the family where it lives |
| Display / TB entries rendered neutrally (Phase 5 rule 8) | Own rows, icons, grouping, gated on `Features` | This phase | Remove the "neutral" stop-gap for these categories |

**Deprecated/outdated:**
- `TRUST_FLAG_ORDER` three-code list (`popover.js:44`): superseded by full flag rendering.
- `dataLinkRowText` cable_limit-only switch: superseded by the full family.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | `thunderbolt-symbolic` exists in Adwaita on GNOME 46-48 | Pitfall 5 | Missing-icon glyph on older Shells; mitigate with a bundled SVG |
| A2 | Grouping should not regroup plain USB trees under their Type-C port via `typec_port_id` in this phase | Pattern 2 | If the user expects all USB-C devices under their port, list order would need a follow-up |
| A3 | TB entries should be excluded from the "USB nGbps" capability tile | Pitfall 3 | Tile wording for TB-only setups |
| A4 | Rendering groups by ordering + indent class (no nested submenus) satisfies "grouped under" | Pattern 2 | Verifier may expect visual nesting; UI-SPEC should confirm |
| A5 | Pairing only the group root on a coalesced move is enough | Pattern 5 | Per-member state on chained TB routers not moved; no warnings exist there at 0.13.0 |
| A6 | "Two non-empty parts" in D-16 means two parts besides the category | Code Examples | If category counts, an EDID-less display (category + headline) would coalesce on headline alone |

## Open Questions (RESOLVED-pending, need planner decision)

1. **NET-02 "move the tile and the issue-first sort at the daemon's severity" vs the existing severity path.**
   - What we know: both network codes are `notice` (F5). `hasIssue` (`device-store.js:355-357`) counts only `warning` verdicts plus `hub_power` `over_budget`; tile Tier 0 is `warning`-only (`tile-policy.js:123-144`). Phase 5 research recommended "don't count notice verdicts on [new kinds] as issues". D-05 says "through the existing severity path with no client-side re-grading", under which a `notice` moves nothing.
   - What's unclear: whether SC2 expects visible movement for a `notice`.
   - Recommendation: follow the `hub_power` `over_budget` precedent for exactly the two network codes: count them in the row-attention predicate (issue-first sort, row border, header issue count) but not in tile Tier 0 (warning-only, design 7.1 "notice deserves a visible but quiet treatment"). Display and `data_link` notices stay quiet. Mark as an inferred decision for UAT.

2. **"limited by USB 2.0" wording.**
   - What we know: the project withdrew USB version names from the UI (quick tasks 260910-n10, 260917-hkf); `formatRate(480)` is "480 Mb/s"; `formatCapabilityBrand(480)` is "480Mbps". There is no existing formatter that yields "USB 2.0".
   - Recommendation: `_('%s %s, limited by the %s USB link')` with `formatRate(usb_speed_mbps)` (reads "1000 Mb/s full duplex, limited by the 480 Mb/s USB link"); NET-01's "e.g." allows it. Alternatively a three-bucket map (<=480 "USB 2.0") if the user wants the roadmap wording verbatim.

3. **TB-02 "including docks with their own xHCI".**
   - What we know: 0.13.0 publishes no join from a dock's own xHCI tree (F2). The client rule for it exists (tree-top `via`) and is spec-correct.
   - Recommendation: keep and test the rule with spec-shaped fixtures; state in VERIFICATION that the own-xHCI case is satisfied by construction and inert until the daemon publishes the join; file an upstream note in usbeehive if desired (daemon change, out of this repo's scope).

4. **D-16 part counting** (A6) — recommendation in Code Examples (require `pnp_id` and headline for displays; `vendor_id` and product/headline for TB).

5. **Where `data_link` renders.** Recommendation: on the entry carrying it (USB attached entry, `tb:` router, peer) and, as today, on the `typec_port` row through the lookup (now with the `via` fallback). Two rows on two entries are not a duplication within one panel.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| gjs | All unit suites | yes | 1.88.0 | — |
| GNOME Shell | Manual UAT only | yes | 50.1 | — |
| xgettext / msgfmt | `.pot` regeneration | yes | system | — |
| gnome-extensions | pack check | yes | system | — |
| dbus-run-session, busctl | Private-bus live check | yes | system | — |
| usbeehived 0.13.0 | Live check | yes, at `../usbeehive/target/release/usbeehived` (built with `ethtool` + `drm`) | 0.13.0 | — |
| usbeehive on PATH (`~/.cargo/bin`) | — | stale | 0.12.0 | Do not use for live checks; use the 0.13.0 build path |
| Thunderbolt dock / DP-alt monitor / Ethernet with carrier | Hardware UAT | not on this box (only an RTL8153 without link) | — | Deferred human UAT (CONTEXT) |

All 13 existing suites pass on the current tree (`gjs -m tests/*.test.js`, run this session).

**Missing dependencies with no fallback:** none for planning/execution; hardware UAT is deferred by CONTEXT.

## Security Domain

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | — |
| V3 Session Management | no | — |
| V4 Access Control | no | session bus, same user |
| V5 Input Validation | yes | Typed reads (`typeof`/`Number.isFinite`/`Number.isInteger`), absent = unknown, unknown tokens verbatim, `.text` only |
| V6 Cryptography | no | — |

### Known Threat Patterns for this stack

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Markup/bidi injection via EDID monitor name, TB `device_name`, headline (daemon publishes raw, design 2.1; golden `hostile_strings`, `Example\u{202E}Corp`) | Tampering / Spoofing | St `.text` and MessageTray plain title/body only (existing invariant, popover.js header) |
| Cyclic or over-long `parent_id` chains in TB/USB walks | DoS (Shell main loop) | Bounded walk `MAX_TREE_WALK` + visited set (link-verdict.js:691-761); reuse for the TB chain walk and the reverse port lookup |
| Toast flood from a flapping TB domain or MST hub | DoS / annoyance | Coalescer holds and pairs; daemon already debounces to one event per group per ~1.5 s window |
| Timer leak after `disable()` | Resource leak / EGO lifecycle | `SignalRegistry.addTimeout` + `coalescer.clear()` on vanish |
| Non-number facts (`d` NaN) reaching formatters | Tampering | `numberFact` guard; `formatRate` returns '' on non-finite |

## Sources

### Primary (HIGH confidence)
- `../usbeehive/src/dbus/v6.rs` (Features, category tokens), `src/dbus/v6/{topology,display,network,link,trust}.rs` (section builders), `src/display.rs`, `src/net.rs`, `src/datalink.rs`, `src/trust.rs`, `src/verdict.rs`, `src/dbus/emit.rs`, `src/dbus/group.rs` — read this session
- `../usbeehive/tests/dbus_v6_interface.rs` lines 557-565, 1517-1972 — real D-Bus payload assertions
- `../usbeehive/tests/golden/{tb_*,display_*,net_*}` tree/list outputs (CLI rendering, used only for headline/subtitle shapes)
- Live private-bus probe of usbeehived 0.13.0 (`Features`, one real `network` section)
- usbee sources: `src/{popover,link-verdict,verdict-text,dbus-client,notifier,notify-policy,device-store,tile-policy,wire-unpack,property-policy,label-table,device-icon,signal-registry}.js`; `tests/*.test.js`; `.github/workflows/ci.yml`

### Secondary (MEDIUM confidence)
- `DBUS-V6-DESIGN-SPEC.md` sections 2.1, 2.3, 4.29-4.47, 5, 7, 8; `DBUS-V6-CONSUMER-SPEC.md` sections 7, 8 (spec text; where it diverges from code, code wins: `via` row 1035)
- `.planning/phases/05-migration-core/05-RESEARCH.md` Open Questions 1, 3-5 (Phase 5 deferrals)

### Tertiary (LOW confidence)
- Adwaita icon availability on GNOME 46 for `thunderbolt-symbolic` (not checked on a 46 system)

No web research was needed: every question is answered by in-repo sources (daemon and client), which are authoritative for this contract.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH — no new dependencies; existing seams read directly
- Wire contract: HIGH — daemon source + daemon tests + live probe agree
- Architecture (grouping, coalescer shape): MEDIUM — inferred from verified facts; A2-A5 need sign-off
- Pitfalls: HIGH — each traced to a cited line

**Research date:** 2026-12-08
**Valid until:** 2027-01-07 (stable; re-check if usbeehive ships 0.13.x with a new `SchemaVersion` or a `via` on USB dock trees)
