---
phase: 05-migration-core
verified: 2026-12-08T19:00:00Z
status: human_needed
score: 6/8 must-haves verified
covered_files:
  - ".github/workflows/ci.yml"
  - ".planning/phases/05-migration-core/05-01-PLAN.md"
  - ".planning/phases/05-migration-core/05-01-SUMMARY.md"
  - ".planning/phases/05-migration-core/05-02-PLAN.md"
  - ".planning/phases/05-migration-core/05-02-SUMMARY.md"
  - ".planning/phases/05-migration-core/05-03-PLAN.md"
  - ".planning/phases/05-migration-core/05-03-SUMMARY.md"
  - ".planning/phases/05-migration-core/05-04-PLAN.md"
  - ".planning/phases/05-migration-core/05-04-SUMMARY.md"
  - ".planning/phases/05-migration-core/05-05-PLAN.md"
  - ".planning/phases/05-migration-core/05-05-SUMMARY.md"
  - ".planning/phases/05-migration-core/05-06-PLAN.md"
  - ".planning/phases/05-migration-core/05-06-SUMMARY.md"
  - ".planning/phases/05-migration-core/05-07-PLAN.md"
  - ".planning/phases/05-migration-core/05-07-SUMMARY.md"
  - "po/usbee@bitcreed.us.pot"
  - "tests/daemon-status.test.js"
  - "tests/dbus-client.test.js"
  - "tests/device-readers.test.js"
  - "tests/forward-compat.test.js"
  - "tests/interface-sweep.test.js"
  - "tests/link-verdict.test.js"
  - "tests/notify-policy.test.js"
  - "tests/property-policy.test.js"
  - "tests/service-probe.test.js"
  - "tests/store-mutations.test.js"
  - "tests/verdict-mutes.test.js"
  - "tests/wire-unpack.test.js"
  - "usbee@bitcreed.us/dbus-iface.xml"
  - "usbee@bitcreed.us/extension.js"
  - "usbee@bitcreed.us/metadata.json"
  - "usbee@bitcreed.us/prefs.js"
  - "usbee@bitcreed.us/schemas/org.gnome.shell.extensions.usbee.gschema.xml"
  - "usbee@bitcreed.us/src/daemon-status.js"
  - "usbee@bitcreed.us/src/dbus-client.js"
  - "usbee@bitcreed.us/src/device-icon.js"
  - "usbee@bitcreed.us/src/device-store.js"
  - "usbee@bitcreed.us/src/empty-state.js"
  - "usbee@bitcreed.us/src/label-table.js"
  - "usbee@bitcreed.us/src/link-verdict.js"
  - "usbee@bitcreed.us/src/notifier.js"
  - "usbee@bitcreed.us/src/notify-policy.js"
  - "usbee@bitcreed.us/src/popover.js"
  - "usbee@bitcreed.us/src/property-policy.js"
  - "usbee@bitcreed.us/src/service-probe.js"
  - "usbee@bitcreed.us/src/signal-registry.js"
  - "usbee@bitcreed.us/src/store-mutations.js"
  - "usbee@bitcreed.us/src/tile-policy.js"
  - "usbee@bitcreed.us/src/tile.js"
  - "usbee@bitcreed.us/src/verdict-text.js"
  - "usbee@bitcreed.us/src/wire-unpack.js"
covered_digest: "v4:sha256:51d51bd3650b06174f9608b5b0786b07706490fad926b238dd051a93b3ead30d"
behavior_unverified: 2
overrides_applied: 0
behavior_unverified_items:
  - truth: "A warning-severity verdict raises exactly one notification keyed on (id, family), updated in place, dismissed on cleared / removal, and the in-notification mute action persists a mute"
    test: "With a real daemon (or a replayed VerdictChanged via busctl emit), raise a warning verdict, raise it again as 'updated', then trigger 'Don't notify about this again'; unplug the device with a warning notification open"
    expected: "One notification for the pair, updated in place on the second raise; the mute appears in prefs and the notification goes away; a further raise for the same (id, family) shows nothing; unplugging dismisses the open notification"
    why_human: "src/notifier.js imports gnome-shell MessageTray and cannot load under bare gjs. Only the policy functions (isNotifiableVerdict, isVerdictMuted, snapshotKeepsVerdictNotification, ...) and structural source guards are tested; the Map coalescing, destroy handlers and action wiring are never executed by any test."
  - truth: "Hotplug and verdict changes repaint the open popover and the tile in place (changed rows only, expanded row stays expanded)"
    test: "Open the popover, expand a device row, then plug and unplug another device and cause a verdict change"
    expected: "Rows are inserted/removed/repainted without collapsing the expanded row; the tile subtitle follows"
    why_human: "popover.js and tile.js import gnome-shell resources; updateDeviceRowsInPlace and the store 'changed' handler are covered only by source-level guards, not executed."
human_verification:
  - test: "Restart GNOME Shell (Wayland: re-login) with usbeehive 0.13.0 running and compare tile and popover with v2.11.0 behaviour"
    expected: "Link, hub and alt-mode blocks, charging rows, trust row, USB ID row, 'Driver: not bound', transport pills, PDO list, hub-depth caption, topology.via grouping and verdict-colored tile text all appear as in 2.11.0; no 'Capability: false' row under technical details"
    why_human: "Visual rendering inside gnome-shell; popover.js/tile.js cannot be executed in CI"
  - test: "Upgrade path: with usbeehive 0.12.x running, load USBee, confirm 'Daemon out of date' with the update command; run it (cargo install ... && systemctl --user restart usbeehived)"
    expected: "Without reloading the extension the tile recovers to RUNNING, shows devices, and live hotplug works"
    why_human: "The real async org.freedesktop.DBus.Properties.Get path in _readDaemonVersion is never run in tests (test doubles have no connection and take the cached-property branch). CR-01 recovery depends on it. Also requires usbeehive 0.13.0 to be published on crates.io for UPDATE_CMD to deliver a Devices6 daemon (local ../usbeehive Cargo.toml is 0.13.0)."
  - test: "Preferences window with pre-existing port-mutes and data-rate-mutes (set via gsettings before first start of this build)"
    expected: "On first open the muted verdicts are listed with family subtitles, unmute removes a row, muted ports stay silent; old keys still present and unchanged in dconf"
    why_human: "prefs.js runs in the Adwaita process; list rendering and unmute row cannot be exercised headless"
  - test: "Real hotplug of a dock/hub and a restart of usbeehived while devices are attached"
    expected: "One toast per notable plug/unplug titled from the root member ('Connected: X and N more'), honoring device-change-notify-scope; no toasts replayed after the daemon restart; a dock that reconnects on a new bus number keeps its mute"
    why_human: "Real hardware and live daemon signals"
---

# Phase 5: Migration core Verification Report

**Phase Goal:** With usbeehive 0.13.0 or later running, USBee shows everything it shows today (v2.11.0) but reads it from `org.usbeehive.Devices6` alone: the daemon's verdicts replace the client-side link, hub and charging derivation, one notification path replaces the old ones, existing mutes survive, and an older daemon gets a clear update prompt. No `Devices5` path survives.
**Verified:** 2026-12-08T19:00:00Z
**Status:** human_needed
**Re-verification:** No, initial verification

All automated evidence for the phase is present and passing. The status is `human_needed` rather than `passed` because two truths describe behavior that lives only in gnome-shell-bound modules (`notifier.js`, `popover.js`, `tile.js`), which no test executes, and because the goal is a visible tile and popover that need a restarted Shell.

## Goal Achievement

### Observable Truths

Source: the five ROADMAP success criteria (the contract), with SC4 and SC5 split where their halves have different evidence.

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | SC1: Tile and popover show what v2.11.0 showed, read from Devices6 sections; unknown keys render verbatim, missing key reads unknown | VERIFIED (visual check pending) | `link-verdict.js` exports `deriveLinkInfo/HubInfo/AltMode/TopologyInfo/dataLinkForPort/usbIdRowText`, all imported and used by `popover.js` (grep). `popover.js` reads `trust.state/flags` (l.1142), `power.pdos` (l.1446), `typec.*_active` + `link.speed_mbps` (l.1384-1390), absent `identity.driver` for "Driver: not bound" (l.1001), `topology.hub_depth_external` / `topology.via` (l.1032-1041). `tile-policy.deriveChargingTier` reads `charging`/`data_rate` verdicts; `device-store` imports `verdictTileStyleClass`. `wire-unpack.js` `unpackDeviceEntry` destructures six strings + `unpackDict(sections)`; no `propsOf`, `intProp`, `deriveConnectorHint`, `PEER_STATES_KNOWN`, `usb_link_degraded` anywhere in src/prefs/extension. link-verdict (293 asserts), forward-compat (217), property-policy (101), wire-unpack (46) all pass under gjs. |
| 2 | SC2: Daemon older than 0.13.0 gives the "Daemon out of date" state with an update command that installs a Devices6 daemon; no Devices5 name, fixture or dual-interface branch | VERIFIED | `MIN_USBEEHIVE_VERSION = '0.13.0'`, `IFACE_GENERATION = 6` (daemon-status.js:35,72); `INTERFACE_NAME = 'org.usbeehive.Devices6'`, `IFACE_XML`, `dbus-iface.xml`, `prefs.js:41` all Devices6. `_applyVersionGate` fails closed to `setDaemonOutOfDate`; `empty-state.js:728` renders `UPDATE_CMD`. `grep -rn "Devices5" usbee@bitcreed.us/ tests/` returns nothing (rc=1). Case-insensitive and computed-name variants: only the sweep test itself computes `Devices${IFACE_GENERATION - 1}` at runtime. `tests/interface-sweep.test.js` (46 asserts, run by the CI glob) fails if any extension or test file names the previous generation. |
| 3 | SC3: Existing `port-mutes` / `data-rate-mutes` stay muted via one-time `verdict-mutes` migration; prefs lists and unmutes; old keys deprecated | VERIFIED (prefs UI pending) | Schema has `verdict-mutes a(sss)`, `verdict-mutes-migrated`, and both old keys marked "(deprecated)". `runVerdictMuteMigration` (notify-policy.js) skips when flag set, merges union, sets the flag only after a successful write, never writes old keys; 63 asserts in verdict-mutes.test.js cover skip, write-failed, migrated, idempotence, poisoned input. Called from `Notifier` constructor and `prefs.js:80`; `prefs.js` builds rows from `verdictMuteEntries` and unmutes via `withoutVerdictMute` with `changed::verdict-mutes` rebuild. The prefs process imports only zero-import modules (daemon-status test guard passes). |
| 4 | SC4a: A warning verdict raises exactly one notification keyed on (id, family) with gettext text from `code` and `facts`; persistent mute | PRESENT_BEHAVIOR_UNVERIFIED | Code present and wired: `Notifier.onVerdictChanged` keys on `notificationKey(id, family)`, reuses the existing notification, gates with `isNotifiableVerdict`/`isVerdictMuted` read live, text from `verdictNotificationText` (`verdict-text.js`, `_()...format()` per code; daemon `summary`/`detail` only for an unknown code). Mute action calls `_muteVerdict` writing `a(sss)`. The two old paths and their helpers are gone. Policy and text guards pass (notify-policy.test.js, 109 asserts), but `notifier.js` imports `MessageTray` and no test runs the coalescing, destroy or action wiring. See `behavior_unverified_items`. |
| 5 | SC4b: Notable plug/unplug raises one toast titled from `members`, subject to `device-change-notify-scope`; daemon restart replays nothing | VERIFIED (hardware pending) | `_onDevicesChanged` forwards only `detail.notable === true` `added`/`removed`; `deviceChangeSubject`/`deviceChangeTitle` build the title from members; `shouldToastDeviceChange(scope, rootInfo)` read live. Toasts are `isTransient: true` (WR-04 fix). `SUPPRESSION_WINDOW_US`, `kindOf` and the appearance window are deleted (grep). dbus-client tests run the real `DBusClient` against proxy doubles and assert: "appearance makes no notifier call", "no toast from appearance or restart", "one toast per added event", "two added events in one generation share one ListDevices", "no toast after the daemon left". |
| 6 | SC5a: Newer `generation` triggers a full refetch (reset on appearance); reconnected device keeps per-id state and mute | VERIFIED | Tests: "generations 5, 5, 4, 6 cost exactly two ListDevices", "appearance resets the held generation", "after the reset generation 1 refetches", "zero Generation reads", failed refetch rolls the generation back and retries (WR-01). `store.moveIds` / `moveIdsIn` (chain, swap, rotation cases in store-mutations tests) and `withMovedVerdictMuteIds` + `Notifier.onDevicesReconnected` move ids; "reconnected never toasts". `GetDevice` is called via `_refreshEntry`; client debounce and the seven Devices5 subscriptions are absent (grep: no `DeviceAdded`, `DeviceRemoved`, `CapabilityDegraded`). |
| 7 | SC5b: Hotplug and verdict changes update the open popover and tile in place | PRESENT_BEHAVIOR_UNVERIFIED | Wired: `tile.js:112` store `'changed'` handler calls `updateDeviceRowsInPlace` (popover.js:358) which inserts, removes and repaints only changed rows. The in-place algorithm and ownership gate execute only inside gnome-shell; tests have structural guards only. See `behavior_unverified_items`. |
| 8 | SC5c: Test suites pass against the Devices6 shape with no Devices5 fixture | VERIFIED | `for t in tests/*.test.js; do gjs -m "$t"; done`: 12 files, all exit 0, 0 `FAIL`, 1,403 `ok` lines in this run (daemon-status 159, dbus-client 176, device-readers 57, forward-compat 217, interface-sweep 46, link-verdict 293, notify-policy 109, property-policy 101, service-probe 88, store-mutations 48, verdict-mutes 63, wire-unpack 46 ; the total matches the REVIEW-FIX report's 1,403). The one stderr line in dbus-client.test.js ("ListDevices exploded") is an intentional failure-path test. CI runs the same glob (ci.yml, `timeout-minutes: 10`, `permissions: contents: read`). |

**Score:** 6/8 truths verified (2 present, behavior-unverified)

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `usbee@bitcreed.us/dbus-iface.xml` | Devices6 reference XML | VERIFIED | Methods ListDevices, GetDevice, Refresh; signals VerdictChanged, DevicesChanged |
| `src/wire-unpack.js` | Single unpack boundary, zero imports | VERIFIED | 124 lines, used by device-store and dbus-client |
| `src/dbus-client.js` | Devices6 proxy, two signals, generation gate, version gate | VERIFIED | 705 lines, substantive, exercised by 176 asserts |
| `src/link-verdict.js`, `tile-policy.js`, `device-icon.js` | Verdict-driven derivations | VERIFIED | Wired into popover, store, tile |
| `src/property-policy.js`, `label-table.js` | `section.key` keyed tiers and labels | VERIFIED | `buildPropertyLoop` filters on `shouldRenderPropertyValue` |
| `src/notify-policy.js`, `verdict-text.js`, `notifier.js` | One verdict path, migration, toasts | VERIFIED (notifier runtime unverified) | See truths 4, 5 |
| Schema `verdict-mutes`, `verdict-mutes-migrated` | Present, old keys deprecated | VERIFIED | |
| `tests/interface-sweep.test.js` | Permanent sweep | VERIFIED | Computes both names, cannot trip itself |
| `CHANGELOG.md` `[Unreleased]`, `.pot` | Documented, regenerated | VERIFIED | CHANGELOG entry present; `.pot` carries `USB-C Port %d` used by the migration |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| `extension.js` | `Notifier` -> `DBusClient` | constructor order, notifier passed to client | WIRED | Notifier built (and migrates) before the client starts |
| `DBusClient` | `DeviceStore.applyVerdict/setDevices/moveIds/replaceDevice` | signal handlers | WIRED | Handlers guarded by `store.daemonRunning` |
| `DBusClient` | `Notifier.onVerdictChanged/onDeviceChange/onDevicesReconnected/onEntriesRemoved/onDevicesSnapshot` | calls | WIRED | All five exist on `Notifier` |
| `DeviceStore 'changed'` | `tile.js` -> `updateDeviceRowsInPlace` | `store.connect('changed')` | WIRED | tile.js:112, 147, 254 |
| `prefs.js` | `notify-policy.js` | `runVerdictMuteMigration`, `verdictMuteEntries`, `withoutVerdictMute` | WIRED | |
| `empty-state.js`, `prefs.js` | `UPDATE_CMD` | out-of-date state | WIRED | empty-state.js:728, prefs.js:374 |

### Data-Flow Trace (Level 4)

| Artifact | Data variable | Source | Real data | Status |
|----------|---------------|--------|-----------|--------|
| popover rows | `device.sections.*` | `ListDevices` / `GetDevice` -> `unpackDeviceEntry` -> store | Yes (proxy reply) | FLOWING |
| tile subtitle | `deriveTileText(devices)` | store devices, charging/data_rate verdicts | Yes | FLOWING |
| verdict rows and notifications | `sections.verdicts`, `VerdictChanged` | `applyVerdict` in place | Yes | FLOWING |
| prefs muted list | `verdict-mutes` | GSettings | Yes | FLOWING |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Full suite under bare gjs | `for t in tests/*.test.js; do gjs -m "$t"; done` (run per file, exit code and `FAIL` count recorded) | 12/12 exit 0, 0 failures | PASS |
| Old interface name absent | `grep -rn "Devices5" usbee@bitcreed.us/ tests/` | no matches (rc=1) | PASS |
| Gnome-shell-only modules parse | `node --input-type=module --check` over every `src/*.js`, `prefs.js`, `extension.js` | no syntax errors | PASS |

### Probe Execution

Step 7c: SKIPPED. The phase declares no `probe-*.sh` scripts and `scripts/*/tests/` does not exist.

### Requirements Coverage

Requirement IDs declared across plans' frontmatter: 05-01 [MIG-01, 02, 03, 11], 05-02 [MIG-03, 08, 09, 11], 05-03 [MIG-04, 11], 05-04 [MIG-05, 11], 05-05 [MIG-06, 07, 08, 11], 05-06 [MIG-10, 04, 11], 05-07 [MIG-01, 11]. Union is MIG-01..MIG-11. REQUIREMENTS.md maps exactly MIG-01..MIG-11 to Phase 5, so there are no orphaned requirements.

| Requirement | Source Plan | Status | Evidence |
|-------------|-------------|--------|----------|
| MIG-01 | 05-01, 05-07 | SATISFIED | Devices6 in XML, `INTERFACE_NAME`, prefs proxy; zero `Devices5` matches; sweep test |
| MIG-02 | 05-01 | SATISFIED | `'0.13.0'`, `IFACE_GENERATION` 6, out-of-date state, `UPDATE_CMD` |
| MIG-03 | 05-01, 05-02 | SATISFIED | `unpackDeviceEntry`/`unpackDict`; typed readers in tile-policy, device-store, device-icon |
| MIG-04 | 05-03, 05-06 | SATISFIED | `section.key` tiers; popover iterates `flattenSections`; unknown keys verbatim (forward-compat tests) |
| MIG-05 | 05-04 | SATISFIED | Deleted symbols absent; link/hub/data-link read verdicts and typed keys |
| MIG-06 | 05-05 | SATISFIED | Schema, migration, prefs list (UI needs a human look) |
| MIG-07 | 05-05 | SATISFIED in code; runtime unverified | One `onVerdictChanged` path; old paths deleted (see truth 4) |
| MIG-08 | 05-02, 05-05 | SATISFIED | `notable` events, members-titled toast, scope pref, deleted suppression constants |
| MIG-09 | 05-02 | SATISFIED | Two signal subscriptions, generation gate, `GetDevice`, reconnected moves; old subscriptions gone |
| MIG-10 | 05-06 | SATISFIED in code; visual pending | See truth 1 |
| MIG-11 | all | SATISFIED | 12 suites pass, sweep in place |

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| (src, prefs, extension, tests, ci) | n/a | `TBD`/`FIXME`/`XXX` markers | none found | Debt-marker gate clear |
| `usbee@bitcreed.us/README.md` | 19 | Requirements line says `org.usbeehive.Devices1` | Warning | Stale user-facing text; not the Devices5 name and outside the sweep's file types (`.md` is not swept), so no test catches it. Same for root `README.md:104` (`Devices2`). Not a goal blocker. |
| `src/dbus-client.js` | 482, 503, 552 | `this._store?.devices?.find` (REVIEW WR-07) | Info | Defensive chaining where `_store` cannot be null; left open, out of fix scope |
| `src/dbus-client.js` | 643-654 | `_rememberHeadlines` re-validates already filtered input (WR-08) | Info | Redundant guard; left open |
| `src/verdict-text.js` | 182-183 | `?? 0` on a wire fact (IN-04) | Info | Works only because `formatRate(0)` returns `''` |
| `src/popover.js` | 1477 | PDO key column can print "undefined" if `index` is missing (IN-05) | Info | Violates the absence-means-unknown rule for a malformed daemon reply only |
| `src/dbus-client.js` | 51-54, 74-76 | `Refresh` declared with no call site (IN-03) | Info | Phantom declaration; harmless |

The code review's two critical findings (CR-01, CR-02) and six warnings (WR-01 to WR-06) were fixed in commits 062d6bf..2d378bd. I confirmed the fixes in the current source: lifecycle handlers wired before the gate (dbus-client.js:205-218), `onEntriesRemoved`/`onDevicesSnapshot` present and called, generation rollback present, `isTransient: true` set, `TRUE_ONLY_KEYS` filter present, CI `timeout-minutes`/`permissions` present. Their regression tests pass.

### Human Verification Required

1. **Visual parity after a Shell restart.** Compare tile and popover with v2.11.0 (link, hub, alt-mode, charging, trust, USB ID, "Driver: not bound", pills, PDO list, hub-depth caption, `topology.via`, verdict-colored text). Confirm no "Capability: false" row with technical details on. Why human: gnome-shell-only rendering.
2. **Daemon upgrade recovery.** Start on usbeehive 0.12.x, see "Daemon out of date", run the update command, confirm recovery and live updates without reloading the extension. Why human: the real async `Properties.Get` read is not run by any test; also needs usbeehive 0.13.0 published for `UPDATE_CMD` to work for others.
3. **Notification lifecycle.** One notification per (id, family), in-place update, mute action, dismissal on unplug. Why human: `notifier.js` is Shell-only (behavior-unverified truth 4).
4. **In-place popover repaint.** Expanded row stays expanded across hotplug and verdict changes. Why human: Shell-only (behavior-unverified truth 7).
5. **Mute migration in prefs.** Pre-seed `port-mutes` and `data-rate-mutes` with `gsettings`, open prefs, check the list, unmute one. Why human: Adwaita UI.
6. **Real hotplug and daemon restart.** Dock plug/unplug toasts titled from members, scope honored, no replay on `usbeehived` restart, mute survives a reconnect on a new bus number. Why human: hardware and live signals.

### Gaps Summary

No gaps. Every requirement MIG-01..MIG-11 maps to implemented, wired code, the full gjs suite passes (12/12, 0 failures), and the repo-wide search for `Devices5` over `usbee@bitcreed.us/` and `tests/` finds nothing. Status is `human_needed` because two truths (notification lifecycle, in-place repaint) rest on gnome-shell-bound modules that no test executes, and the goal itself is a visible, hardware-driven UI. Minor follow-ups, none blocking: stale `Devices1`/`Devices2` in the two README files, and the open review items WR-07, WR-08 and IN-01 to IN-05.

---

_Verified: 2026-12-08T19:00:00Z_
_Verifier: Claude (gsd-verifier)_
