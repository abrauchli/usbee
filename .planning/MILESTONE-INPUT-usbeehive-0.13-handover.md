# Handover: usbeehive 0.13.0 → usbee

Written 2026-12-08 from the usbeehive side, when 0.13.0 was released. It is the input for the
usbee release that moves to `org.usbeehive.Devices6`. Nothing in usbee was changed.

## What was released

- **usbeehive 0.13.0** is on crates.io, tagged `v0.13.0` on GitHub (commit `ed31e32`). The
  release workflow attaches the CLI tarball.
- **Install:** usbee's `UPDATE_CMD` (`cargo install usbeehive --features=dbus && systemctl --user
  restart usbeehived`) installs it unchanged.
- **Serving:** `usbeehived` now serves two interfaces on the same bus name and object path
  (`org.usbeehive.Devices`, `/org/usbeehive/Devices`):
  - `org.usbeehive.Devices6`, which is new;
  - `org.usbeehive.Devices5`, frozen and deprecated. Its introspection is byte-identical to 0.12.
- **Devices5 removal:** not before usbeehive 0.14.0, and only after the usbee release that drops
  Devices5 has shipped.

## Today's usbee (2.11.0) against 0.13.0

It keeps working through Devices5: the `Version` read succeeds and the gate passes. The values
are corrected, though, so a user can see these changes without any usbee update:

- **Cable power:** `maxWatts` reads 240W only when the e-marker sets the EPR bit, otherwise 100W.
  PD 2.0 cables no longer read 150W.
- **Product id:** the Type-C `product_id` is the PD Product VDO PID, no longer bcdDevice or 0.
- **Alt modes:** `transport.dp_altmode` and `transport.tb` fire only for an altmode the port has
  entered.
- **`cable.trust.reserved_bits`:** no longer fires falsely for active USB4 and PD 2.0 cables.
- **Data rate:** the `Degraded` `usb_link_detail` names the limiting hub instead of suggesting
  another port or cable.
- **UCSI charge power (Lenovo-style quirk), on affected hardware only:**
  - **Symptom:** the UCSI port can report a stale 5 V × 3 A operating point.
  - **Under charge:** when a charging battery proves that reading wrong, the Devices5 values
    `active_pdo_index`, `pd_contract`, `charging_diag` and `power_in_mw` change. For example,
    "Contract limited to 15W" becomes "Charging at up to 65W".
  - **Signal:** a Devices5 `DeviceChanged` can fire when the charge power crosses the inferred
    PDO's power.
- **Unchanged:** new keys never reach Devices5. An allowlist of the 54 keys it already sent
  guards it. Thunderbolt (`tb:`) and display (`drm:`) entries are Devices6 only.

The full list is in the 0.13.0 "Wire and JSON-visible changes" section of
`../usbeehive/CHANGELOG.md`.

## The usbee migration: read these first

| Document | What it gives usbee |
|---|---|
| `../usbeehive/.planning/specs/DBUS-V6-CONSUMER-SPEC.md` | Written against usbee `63a2b20` (v2.11.0). **§10 is the ordered change list**: schema and mute migration, interface XML, version floor, unpacking, key map, link verdict, notifier, D-Bus client, rendering, tests, release. §3 lists what usbee deletes; §9 covers the transition and the version gate, the mute-key migration and the replacement `dbus-iface.xml`. |
| `../usbeehive/.planning/specs/DBUS-V6-DESIGN-SPEC.md` | The interface contract. It covers the wire shape `(ssssssa{sv})` with `a{sv}` sections (§2), the typing rules (§3), the enum tokens (§4) and the key/type/since table (§5). It also covers the verdict envelope and the `VerdictChanged` / `DevicesChanged` signals (§7–8), the semantic-change ledger (§9) and the serving decision (§10). |

Key decisions already fixed in the consumer spec:

- **Hard cut:** the new usbee carries no Devices5 path and no dual-interface logic.
  - `MIN_USBEEHIVE_VERSION` becomes `'0.13.0'` and `IFACE_GENERATION` becomes `6`.
  - `prefs.js`'s own proxy switches to Devices6 too.
- **Mutes:** `port-mutes` and `data-rate-mutes` are replaced by `verdict-mutes` (`a(sss)`: id,
  family, headline). A one-time migration fills it, and `verdict-mutes-migrated` records that it
  ran.
- **Notifications:** one notification path, keyed and muted on (`id`, `family`). It notifies on
  warnings only, with gettext text built from the verdict's `code` and `facts`, never the daemon's
  English.
- **Device-change toasts:** they come from `DevicesChanged` `added` / `removed` events with
  `detail.notable` true. The suppression window and the hardwired gate are deleted.
- **Release order:** the usbee release ships only after usbeehive 0.13.0 is on crates.io. That is
  now true.

## Beyond the consumer spec: features usbee can render

The consumer spec was written at phase 2 and covers the migration core. Phases 4–9 then added
sections and verdict families. They are defined in the design spec (§5 key table, §7 verdict
families) and in the CHANGELOG, but usbee has no UI plan for them yet. Each one is optional for
the first Devices6 release; a missing key always means "unknown".

| Area | Devices6 surface | Rendering idea |
|---|---|---|
| **Battery-aware charging** | `battery` section on `typec_port` (`name`, `status`, `capacity_pct`, `charge_start_threshold_pct`, `charge_end_threshold_pct`, `charge_behaviour`, `charge_type`, `ac_online`). New `charging` codes: `battery_full`, `charge_limit_reached`, `charge_paused`, `firmware_charge_limit`, `charging_on_hold`, `not_charging`, `on_battery_with_charger` (`warning`; the daemon holds it 5 s before publishing). | The tile reads "Charging paused" or "Charge limit reached" where the old usbee showed a misleading low-wattage diagnosis. `on_battery_with_charger` is the one worth a notification. |
| **UCSI trust** | `power.contract_trusted` (`b`). When it is false, `requested_mw`, `contract_mv` and `requested_ma` are omitted. A port without USB PD (`typec.power_op_mode` `default` / `typec_1_5a` / `typec_3_0a`) has no contract keys, no `contract_trusted` and no `typec.pd_revision`. | Show no "negotiated" wattage when the key is false or absent; show "USB default power" or "1.5 A" / "3.0 A" for a port without PD. |
| **Source labels** | `sources` section: `section.key` → `emarker_claim`, `charger_claim`, `negotiated`, `measured`, `descriptor`, `database`, `kernel` (design §4.21). | Small captions, like the CLI's `[charger claim]` and `[negotiated]`, so a claimed rating does not read as a measurement. |
| **Network adapters** | `network` section on a USB Ethernet adapter (`ifname`, `speed_mbps`, `duplex`, `carrier`, `operstate`, `rx_errors_count`, `tx_errors_count`, `adapter_max_mbps`). `verdicts.network`: `usb_link_limits`, `below_adapter_maximum`. | A link row on the adapter: "1000 Mb/s full duplex, limited by USB 2.0". |
| **Displays** | `display` entries with `drm:` ids (`connector`, `connector_type`, `pnp_id`, EDID top mode, live mode, `live_mode_status`), and `topology.via` joining a monitor to its Type-C port. `verdicts.display`: `below_monitor_maximum`, `adapter_limit`, `unknown_mode`. Also `typec.dp_lanes`. | Monitors grouped under the port or dock they hang off. |
| **Thunderbolt / USB4** | `thunderbolt_device` / `thunderbolt_peer` entries (`tb:<route>`), `link.tb_generation`, `link.tb_class`, `link.host_max_mbps`, and `topology.via` on a Type-C port. Families `data_link` and `cable_trust`; `trust.state` (`proven`, `clean`, `noted`, `warned`, …) and `trust.flags`. | Dock grouping (consumer spec §7). The trust row comes from `trust.state` rather than individual flags. |
| **Faults** | Family `fault`: `over_current` (`warning`), `kernel.over_current_count`. | Worth a notification. |

`Features` lists every optional surface the running daemon has: `battery`, `network`,
`verdict:network`, `ethtool`, `sources`, and so on. Gate UI on it instead of on the version.

## Known limitations on the usbeehive side

- **No `reconnected` for `tb:` and `drm:` groups:** Devices6 never pairs them. A renumbered
  Thunderbolt domain, DRM card or MST connector reads as `removed` plus `added`. USB dock
  pairing is unaffected. usbee should not toast those as separate unplug/plug events where it can
  tell.
- **Two batteries:** with two system batteries, the threshold facts are aggregated: the lowest
  start threshold is paired with the lowest end threshold, which can come from different
  batteries. This is an open review item (phase 9 IN-02). Its effect is limited to widening
  `charge_paused`.

## Testing the usbee side

- **Live daemon without touching the user's instance:**

  ```
  dbus-run-session -- bash -c 'usbeehived & sleep 1; gdbus introspect --session --dest org.usbeehive.Devices --object-path /org/usbeehive/Devices; gdbus call --session --dest org.usbeehive.Devices --object-path /org/usbeehive/Devices --method org.usbeehive.Devices6.GetDevice "typec:port1"'
  ```

- **Scenarios without hardware:**
  - **Where they live:** the test scenarios are built in code
    (`../usbeehive/tests/fixture_builder.rs`, `golden.rs`, `battery_scenarios.rs`). Each one writes
    a sysfs tree that `usbeehive --sysfs-root <dir>` reads.
  - **Expected output:** `../usbeehive/tests/golden/<scenario>.{tree.txt,list.txt,json,model.json}`
    holds what each scenario produces.
  - **Devices6 payloads:** `../usbeehive/tests/dbus_v6_interface.rs` shows the per-scenario
    payloads.
  - **Lenovo UCSI cases:** `lenovo_ucsi_65w_pps_not_charging` and
    `lenovo_ucsi_5v_default_power_discharging`.
- **Hardware:** the laptop yogi (192.168.2.45) runs `usbeehived` 0.12.1 as a user service. Update
  it to 0.13.0 with the `UPDATE_CMD` above before testing usbee there.
  - **Verified there:** all four battery verdicts and `contract_trusted: false` were checked live
    on yogi.
  - **Current setting:** its charge thresholds are at 75/80.
- **Not yet exercised on real hardware:** a Thunderbolt/USB4 dock, real e-marked cables, an
  over-current event, suspend/resume, and live `--watch` hotplug.

## Suggested shape for usbee's GSD milestone

One milestone, e.g. v3.0 "Devices6", released as usbee 3.0.0 (a hard cut, as v2.0 was for
Devices2):

1. **Migration core:** consumer spec §10, steps 1–10, with feature parity on Devices6.
2. **Charging:** the battery section, the new charging codes and UCSI trust. This is the most
   user-visible win on laptops.
3. **New entry kinds:** network, displays and Thunderbolt grouping, each gated on `Features`.
4. **Faults and source labels**, then the release (§10 step 11).

**First command:** in `../usbee`, run `/gsd-new-milestone` with this file and the two spec files
as input.
