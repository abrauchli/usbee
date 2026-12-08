# Phase 5: Migration core - Research

**Researched:** 2026-12-08
**Domain:** GJS GNOME Shell extension, D-Bus client migration (`org.usbeehive.Devices5` to `org.usbeehive.Devices6`)
**Confidence:** HIGH for the wire shape, module mapping and test infrastructure (read in source, probed live). MEDIUM for UI-shape decisions where the spec and the requirements leave room (listed under Open Questions).

## Summary

The consumer spec (`../usbeehive/.planning/specs/DBUS-V6-CONSUMER-SPEC.md`) was written against usbee `63a2b20` (v2.11.0), and `git diff --stat 63a2b20 HEAD -- usbee@bitcreed.us tests` is empty, so every function name and line it cites still holds [VERIFIED: git diff]. Its section 10 is the dependency order, section 3 the deletions, section 8 the key map, section 9 the gate, the mute migration and the replacement XML. This document doesn't restate them. It maps them onto the current modules, names the coupling that crosses plan boundaries, and records where the spec, the requirements and the shipped 0.13.0 daemon disagree.

A private-bus probe of the built 0.13.0 daemon (`../usbeehive/target/release/usbeehived`, read-only over this machine's `/sys`) confirmed the wire. Through `makeProxyWrapper`, the six core strings arrive as JS strings. Each `sections` value arrives as a boxed `GLib.Variant`, and one `recursiveUnpack()` per value turns it into plain JS. `GetDevice` on an unknown id fails with `org.usbeehive.Error.NoSuchDevice`. The daemon emits no signal on start or on an idle `Refresh` (`Generation` is 1). The installed 0.12.0 daemon serves only `Devices5`: a Devices6 proxy built against it constructs fine with `Version === null`, and `ListDevices` fails with `UnknownInterface`. That is exactly the `OUT_OF_DATE` path spec 9.1 describes [VERIFIED: live probe, see Code Examples].

Three findings change the plan. First, `unpackDeviceEntry` lives in `device-store.js`, which imports gettext from the Shell resource URI, so it can't be unit-tested under bare gjs as MIG-11 and spec 9.3 require. The unpack must move into the new zero-import module. Second, v2.11.0 never refreshes an open popover on a snapshot (only the tile and the loading latch react to `store 'changed'`), yet success criterion 5 requires in-place popover updates on hotplug and verdict changes. That is new wiring, not parity. Third, the shipped daemon puts `topology.via` only on `typec_port` entries (pointing to a `tb:` router) and on `display` entries (pointing to a `typec:` port), never on USB entries, so the dock-tree grouping of consumer spec section 7 has no data in 0.13.0.

**Primary recommendation:** follow spec section 10 steps 1-10 as written, organized as three plans: wire/data layer, event layer, rendering. Put the unpack, every new token decision and the mute migration into zero-import modules with new test files, so bare-gjs CI really exercises them and parallel plans don't collide in `tests/forward-compat.test.js`.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions
#### Spec as source of truth
- The ordered change list is `/home/blk/projects/oss/usbeehive/.planning/specs/DBUS-V6-CONSUMER-SPEC.md` section 10 steps 1-10 (step 11, release, excluded); deletions in section 3; transition, version gate, mute migration and replacement `dbus-iface.xml` in section 9; wire contract in `DBUS-V6-DESIGN-SPEC.md`. Payload examples: `/home/blk/projects/oss/usbeehive/tests/dbus_v6_interface.rs` and `tests/golden/`. The spec decisions are locked; where the spec is silent the choices below apply.
- Interface name `org.usbeehive.Devices6`, `MIN_USBEEHIVE_VERSION` `'0.13.0'`, `IFACE_GENERATION` 6 (MIG-01, MIG-02).
- GSettings `verdict-mutes` (`a(sss)`: id, family, headline) and `verdict-mutes-migrated` per consumer spec 9.2; `port-mutes` and `data-rate-mutes` marked deprecated in the schema, never deleted (**Reversibility:** one-way for users, kept so rollback and the one-time migration still work).

#### Constraints from CLAUDE.md
- Pure GJS, no `/sys` or udev access, documented Shell API only, all user-visible strings through gettext (regenerate `.pot` with the exact command in CLAUDE.md when strings change), GSettings namespace `org.gnome.shell.extensions.usbee`.
- Add `CHANGELOG.md` `[Unreleased]` entries; do not bump versions or tag.
- Do not run `gnome-extensions install --force` (the dev install may be a symlink into this repo). Do not restart the user's Shell or real usbeehived.

#### Decided autonomously
- [Testing] Q: "How to verify against a live daemon?" -> Selected: "Use `dbus-run-session` with a private daemon only if a >= 0.13.0 `usbeehived` is available (installed one is 0.12.0; try `cargo run` in ../usbeehive); otherwise rely on golden payloads and note the gap" - inferred, reversible, test-approach only.
- [Rendering] Q: "Visual checks of popover and tile?" -> Selected: "Structural unit checks in tests/; Shell-restart visual review recorded as human UAT" - inferred, no human block.
- [Notifications] Q: "Toast text for device-change events?" -> Selected: "Title from event `members`, body per existing v2.11.0 wording, all via gettext" - inferred from success criterion 4, reversible wording.
- [Helper placement] Q: "Where does the unpack helper live?" -> Selected: "New zero-import module under src/ (consumer spec 5)" - reversible file layout.
- [Mute migration trigger] Q: "Where does migration run?" -> Selected: "At notifier construction in extension enable path and in prefs.js, idempotent via `verdict-mutes-migrated`" - spec 9.2 allows either; inferred, reversible.

### Claude's Discretion
All other internal naming, file splitting and test organization within the constraints above.

### Deferred Ideas (OUT OF SCOPE)
Daemon-side `tier` hint per key and a hub-depth over-limit verdict (consumer spec section 11); Phases 6-8 scope.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| MIG-01 | Interface XML, `IFACE_XML`, `INTERFACE_NAME`, prefs proxy target `org.usbeehive.Devices6`; no Devices5 path anywhere | Spec 9.4 XML is copied verbatim into `dbus-iface.xml` and `IFACE_XML`. Devices5 sweep list below includes `metadata.json` `description`, which names `org.usbeehive.Devices5` and `>= 0.10.0` |
| MIG-02 | `MIN_USBEEHIVE_VERSION` `'0.13.0'`, `IFACE_GENERATION` `6`; old daemon lands in "Daemon out of date" | Live probe: a 0.12.0 daemon gives `Version === null` on a Devices6 proxy, and introspection lists only `org.usbeehive.Devices5`, so the probe leaves `OUT_OF_DATE`. `UPDATE_CMD` installs 0.13.0 unchanged (handover) |
| MIG-03 | Six core strings plus one `recursiveUnpack()` per section; typed readers in tile text, subtitle, `hasIssue`, `device-icon.js` | Move `unpackDeviceEntry` into the new zero-import module (Pitfall 1). Token tables 4.1-4.6 quoted below |
| MIG-04 | Tier sets and label table keyed by `section.key`, typed values; loop over flattened sections; unknown keys verbatim | Spec section 8 is the key map. `formatValueForKey` must always return a string for typed values (Pitfall 4) |
| MIG-05 | `link-verdict.js` reads `data_rate`, `data_link`, `hub_power` verdicts; listed deletions | Function-by-function map below. `data_link` scope overlaps TB-03 (Open Question 3) |
| MIG-06 | `verdict-mutes` plus migration in notifier and prefs; prefs lists verdict mutes | Spec 9.2 algorithm. prefs import allowlist must add `./src/notify-policy.js` (daemon-status test) |
| MIG-07 | One verdict entry point keyed and muted on (`id`, `family`), warning only, gettext text from `code` and `facts` | Shared gettext module recommended (Architecture Pattern 3). The unknown-code fallback conflicts with "never the daemon's English" (Open Question 2) |
| MIG-08 | Device-change toasts from `DevicesChanged` `added`/`removed` with `notable`; delete suppression window and `kindOf` | `notable` is computed only from `hardwired` (daemon `emit.rs:431-436`), so `drm:`/`tb:` entries toast (Open Question 4). The `power` scope needs the post-refetch snapshot for `added` (Pitfall 6) |
| MIG-09 | Subscribe `VerdictChanged`/`DevicesChanged`, in-place verdicts, generation-gated refetch, `reconnected` id moves, `GetDevice`; delete debounce and seven subscriptions | Generation and race handling in Pitfalls 5-7 |
| MIG-10 | Popover/tile parity on Devices6 | Per-block map below. Hub-depth caption and `topology.via` are new, not parity (Open Question 1). In-place popover refresh is new wiring (Pitfall 2) |
| MIG-11 | Suites pass on Devices6 shape, no Devices5 fixture; mute-migration, unpack, forward-compat, gate cases | Baseline counts and per-file rewrite map below. New test files must be added to `.github/workflows/ci.yml` |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

- Pure GJS (ESM, gi:// imports), GNOME 46+; no bundled binaries, no minified JS, documented Shell API only (no private `St.*`/`Main.panel._*`).
- No `/sys` or udev access in usbee; all USB knowledge via usbeehive D-Bus. Heavy lifting belongs in usbeehive.
- No synchronous D-Bus on the Shell main loop (`*Remote` callback style, async `conn.call`).
- Every user-visible string through gettext, as `_('…').format(…)`; never string concatenation or template literals for user-visible text.
- GSettings schema `org.gnome.shell.extensions.usbee`; no ad-hoc config files.
- `Gio.Notification` must not be used in the extension; use `MessageTray.Source`/`Notification`.
- Device-supplied strings stay plain text (`.text`, never markup); `prefs.js` escapes with `GLib.markup_escape_text` wherever it builds markup.
- `.pot` regeneration uses the exact command in CLAUDE.md (input order `prefs.js` first, no `--package-version`).
- Pack command needs `--extra-source=src`. Do not run `gnome-extensions install --force` (the dev install is currently a real directory, `drwxrwxr-x … usbee@bitcreed.us`, but the constraint stands).
- GSD workflow: changes go through GSD commands; conventional commits; path-scoped `git commit -- <paths>`.
- User global: US spelling; never size work in human developer-days.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Link, hub, charging, trust verdicts | usbeehive daemon (API/Backend) | usbee presentation | Spec section 3: the daemon now owns every derivation; usbee maps tokens to text and classes |
| Wire unpack (Variant to plain JS) | usbee boundary module (zero-import) | — | Spec 5: exactly two boundaries (snapshot entries, signal `a{sv}` args), one helper |
| Store and in-place verdict apply | usbee `DeviceStore` | `DBusClient` | Store is the single source of truth all surfaces read |
| Refetch decision (generation) | `DBusClient` | — | Only the signal argument is authoritative; the cached `Generation` property goes stale (spec 2 item 5) |
| Notification decision and mute | `notify-policy.js` (pure) | `notifier.js` (MessageTray) | Existing split: decisions testable in bare gjs, emission Shell-only |
| User-visible verdict text | usbee (gettext) | daemon `summary` only as unknown-code fallback | i18n rule; D-08 says daemon prose is advisory English |
| Mute migration | `notify-policy.js` pure function | `notifier.js` constructor + `prefs.js` callers | Spec 9.2; both processes may run first |
| Version gate | `daemon-status.js` constants + `DBusClient._applyVersionGate` | `prefs.js` own proxy | Unchanged code, new constants |

## Standard Stack

No new libraries. Everything is GI already on the machine.

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| GJS | 1.88.0 here; GNOME 46 floor ships 1.80 | Runtime | `GLib.Variant.prototype.recursiveUnpack()` exists since GJS 1.64 [CITED: consumer spec 5] and was exercised here [VERIFIED: live probe] |
| `Gio.DBusProxy.makeProxyWrapper` | GLib 2.88 here | Proxy, `*Remote` methods, `connectSignal` | Already in use; method replies and signal args go through `deepUnpack()`, which leaves `v` boxed [VERIFIED: probe `section value is Variant=true`, `identity after deepUnpack: first value is Variant=true`] |
| GSettings | — | `verdict-mutes` `a(sss)`, `verdict-mutes-migrated` `b` | Project constraint |

### Supporting
| Tool | Version | Purpose |
|------|---------|---------|
| `dbus-run-session` + `../usbeehive/target/release/usbeehived` | 1.16.2 / 0.13.0 | Live payload capture on a private bus (read-only `/sys`); no hotplug, so signals cannot be triggered |
| `gdbus` / `busctl` | — | Introspection checks |
| `glib-compile-schemas` | 2.88.0 | `--strict --dry-run` validation of the edited schema |
| `xgettext` | 0.23.2 | `.pot` regeneration (exact CLAUDE.md command) |

**Installation:** none.

## Package Legitimacy Audit

Not applicable: this phase installs no external packages (pure GJS, GI only).

## Architecture Patterns

### System Architecture Diagram

```
usbeehived 0.13+ (session bus, org.usbeehive.Devices6)
   │  ListDevices / GetDevice reply: a(ssssssa{sv})   VerdictChanged(sssa{sv})   DevicesChanged(ussa(ss)a{sv})
   ▼
DBusClient (dbus-client.js)
   ├─ name watch → _onAppeared / _onProxyOwnerAcquired ── reset heldGeneration=0 → _snapshotImmediate()
   ├─ _applyVersionGate (Version ≥ 0.13.0?) ──no──▶ store OUT_OF_DATE (+ async Introspect probe → TOO_NEW if Devices7+)
   ├─ DevicesChanged ─▶ unpackDict(detail) ─┬─ generation > held? → held=gen; _snapshotImmediate()
   │                                        ├─ kind=reconnected → move per-id state + verdict-mutes ids (previous_ids → members)
   │                                        ├─ remember members headlines (for later VerdictChanged on new ids)
   │                                        └─ kind added/removed && detail.notable === true → Notifier.onDevicesChanged(...)
   └─ VerdictChanged ─▶ unpackDict(verdict) ─┬─ store.applyVerdict(id, family, change, verdict)  (no ListDevices)
                                             └─ Notifier.onVerdictChanged(id, family, change, verdict, headlineOf)
   ▼
wire-unpack.js (zero-import): unpackDeviceEntry(tuple) → {id, category, status, headline, subtitle, icon, sections}
   ▼
DeviceStore (device-store.js) ── 'changed' ──▶ tile.js (title/subtitle/verdict class)
                                           └──▶ popover (open) → updateDeviceRowsInPlace (NEW wiring, see Pitfall 2)
   ▼
Pure policy (zero-import): link-verdict.js (tokens), property-policy.js (tiers), notify-policy.js (mutes, toast gate, migration)
   ▼
gettext surfaces: popover.js, device-store.js tile tiers, notifier.js, label-table.js, (new) verdict-text.js
```

### Recommended Project Structure (additions only)

```
usbee@bitcreed.us/src/
├── wire-unpack.js     # NEW, zero imports: unpackDict(obj), unpackDeviceEntry(tuple), verdictOf(device, family)
├── verdict-text.js    # NEW, imports gettext only: (family, code, facts, culprit, headlineOf) → {title, body, row}
tests/
├── wire-unpack.test.js     # NEW: real GLib.Variant (ssssssa{sv}) fixtures, "no Variant leaves the boundary"
├── verdict-mutes.test.js   # NEW: verdictMuteEntries / isVerdictMuted / with(out)VerdictMute / migratedVerdictMutes
```
Add every new test file to the `Run unit tests` step of `.github/workflows/ci.yml` (its comment says so).

### Module-by-module map (current names → Phase 5 change)

Line numbers are from `Read` this session.

| Module | Current symbols (line) | Phase 5 change | Spec ref |
|---|---|---|---|
| `dbus-iface.xml` | Devices5 element, 7 signals, `ListPorts`, `Diagnose` | Replace with spec 9.4 XML verbatim | 9.4 |
| `src/dbus-client.js` | `INTERFACE_NAME` (:34), `IFACE_XML` (:57-104), `kindOf()` (:122-130), seven `connectSignal` in `_onAppeared` (:243-327), `onDaemonAppeared()` calls (:330, :456), `_scheduleRefresh` (:478-495), `_debounceId`/`_dropDebounce` (:151-154), `_snapshotImmediate` (:514-541) | New `INTERFACE_NAME`/`IFACE_XML`. Two subscriptions via `addProxySignal`. `_heldGeneration` reset in both appearance paths. Delete debounce, `kindOf`, pre-removal lookup, `onDaemonAppeared` calls. Add `GetDeviceRemote` use (optional call site, spec 2 item 4). Keep `_applyVersionGate`/`_probeInterfaceGeneration` code; only comments mentioning Devices5 change | 2 items 1,2,4,5; 3; 10 step 8 |
| `src/daemon-status.js` | `MIN_USBEEHIVE_VERSION = '0.10.0'` (:35), `IFACE_GENERATION = 5` (:67), `UPDATE_CMD` (:41-42) | `'0.13.0'`, `6`; refresh the rationale comments (:27-34, :60-66) | 9.1 |
| `src/device-store.js` | `unpackDeviceEntry` (:37-83), `deriveTileText` (:146-309), `deriveSubtitle` (:319), `hasIssue` (:340-345), `setDevices` (:432) | Import `unpackDeviceEntry` from `wire-unpack.js`. Tiers read `power.requested_mw`/`sourcing_mw`/`contract_mw`/`role`, `typec.port_number`, `verdicts.charging`. Add `applyVerdict(id, family, change, verdict)` emitting `changed`. Consider moving Tier 0/1 token logic into a zero-import helper, as Tier 2 already is (`deriveCapabilityTile`) | 2 item 3, 5; 10 step 4 |
| `src/device-icon.js` | `DEVICE_CLASS_ICON` (:58-78), `iconForDevice` (:95), `'TypeCPort'` shortcut (:101) | Keys become table 4.3 tokens; read `device.sections.identity?.device_class`; shortcut on `typec_port` | 2 item 8 |
| `src/property-policy.js` | `HIDDEN_KEYS` (:47), `DEDICATED_KEYS` (:61), `GATED_KEYS` (:90), `KNOWN_KEYS` (:123), `propertyTier` (:146) | Sets become `section.key` per spec 8. Positional-now-section keys join `DEDICATED_KEYS` | 8 |
| `src/label-table.js` | `LABEL_SPECS` (:37), `UNIT_BY_KEY` (:116), `valueTable` (:135), `flagValueTable` (:167), `formatValueForKey` (:194) | `section.key` labels; token value tables (4.9-4.18 and others per spec 8); `formatValueForKey(key, typedValue)` returns a string for every JS type (Pitfall 4) | 8 |
| `src/link-verdict.js` | `KNOWN_VERDICTS` (:29), `PEER_STATES_KNOWN` (:64), `SUPERSPEED_MBPS`/`HIGHSPEED_MBPS` (:72-73), `propsOf` (:81), `isBuiltInDevice` (:107), `VERDICT_STYLE_SUFFIXES` (:185), `intProp` (:286), `deriveLinkInfo` (:310), `deriveShowCapability` (:380), `deriveConnectorHint` (:419), `deriveHubInfo` (:448), `deriveAltMode` (:485), `resolveHeadline` (:515), `formatUsbId` (:554), `usbIdRowText` (:587), `maxPdoIndex` (:617), `hasLinkIssue` (:656), `deriveCapabilityTile` (:690) | Delete `propsOf`, `intProp`, `deriveConnectorHint`, `PEER_STATES_KNOWN`, speed constants, `usb_link_degraded` check, `overBudget` compare, comma splitting. `KNOWN_VERDICTS`/`VERDICT_STYLE_SUFFIXES` keyed on `at_capability`/`below_capability`/`degraded`; suffix strings unchanged, so `stylesheet.css` (:237-278) and the tile class list stay. `deriveLinkInfo` gains `culprit`, `limitingHubId`, `companionMissing` tokens; `capableText` is replaced by formatting `link.capable_speed_mbps`. `formatUsbId` drops the both-zero rule in favor of an absence test. `maxPdoIndex` reads `power.pdos` | 3; 6; 10 step 6 |
| `src/notify-policy.js` | `dataRateMuteEntries` (:34), `isDataRateMuted` (:51), `withDataRateMute` (:64), `withoutDataRateMute` (:76), `shouldToastDeviceChange` (:104-114) | Add `verdictMuteEntries`, `isVerdictMuted`, `withVerdictMute`, `withoutVerdictMute`, `migratedVerdictMutes`. Keep `dataRateMuteEntries`, because the migration normalizes the old key with it. `shouldToastDeviceChange` drops `connectType`; compares `typec_port`, `phone`, `storage` | 9.2; 10 steps 1, 7 |
| `src/notifier.js` | `SUPPRESSION_WINDOW_US` (:64), `onDaemonAppeared` (:91), `onCapabilityDegraded/Restored` (:105-121), `onDataRateDegraded/Restored` (:157-180), `onDeviceAdded/Removed` (:196-216), `_emitDeviceChange` (:218), `_emitDegraded` (:275), `_emitDataRateDegraded` (:325), `_muteById` (:400), `_addActions` (:414), `_muteByPort` (:428), `_notifications` map | One `onVerdictChanged(id, family, change, verdict, headline)`; map keyed on `${id}\u0000${family}` or a nested map; one mute action; `onDevicesChanged(kind, members, kindInfo)`; `moveIds(previousIds, ids)`; run the migration in the constructor. Keep `onDaemonVanished`, `_ensureSource`, `dispose` | 2 items 6,7; 10 step 7 |
| `src/popover.js` | `readFilterFlags` (:97), `visibleDevices` (:123), `populateDeviceRows` (:218), `updateDeviceRowsInPlace` (:299), `buildDeviceRow` (:661), `populateDeviceRowMenu` (:752), `buildLinkBlock` (:955), `connectorHintText` (:1055), `buildHubBlock` (:1081), `buildAltModeBlock` (:1135), `buildTransportPillStrip` (:1174), `buildPdoListBlock` (:1241), `buildPropertyRow` (:1320) | Token compares; charging rows from `verdicts.charging` text; trust row from `trust.flags`/`trust.state`; USB ID by absence; "Driver: not bound" by absent `identity.driver` gated on category `usb_device`/`hub` (Pitfall 3); property loop over flattened sections minus `verdicts`/`sources`; `connectorHintText` replaced by culprit sentences; pills from `typec.*_active` and `link.speed_mbps`; PDOs from `power.pdos`; hub-depth caption; `topology.via` caption | 2, 4, 6, 7; 10 step 9 |
| `src/tile.js` | store `'changed'` handler (:111-132), `_applyVerdictClass` (:306) | Unchanged class mechanics. Add the open-popover in-place refresh on `changed` (Pitfall 2) | 10 step 9 |
| `extension.js` | Construction order (:20-37) | No change needed if the migration runs in the `Notifier` constructor (it already receives `settings`) | 9.2 |
| `prefs.js` | `USBEEHIVE_IFACE_XML` Devices5 (:36-40), muted rows from `port-mutes`/`data-rate-mutes` (:72-160) | Interface name to Devices6; import `notify-policy.js`; run migration before building rows; one list over `verdict-mutes`; rebuild on `changed::verdict-mutes` | 9.1, 9.2 |
| `schemas/…gschema.xml` | `port-mutes` `as`, `data-rate-mutes` `a(ss)`, `device-change-notify-scope` description names "TypeCPort … Phone / Storage" and "DeviceAdded / DeviceRemoved" | Add the two keys; mark the old ones deprecated (description text naming `verdict-mutes`); update the scope description to Devices6 terms | 9.2 |
| `metadata.json` | `description` contains `org.usbeehive.Devices5` and `>= 0.10.0` | Edit the description text only (not `version`/`version-name`); required by the SC2 Devices5 search | SC2 |

### Pattern 1: one unpack boundary, zero imports
**What:** `wire-unpack.js` imports nothing. `recursiveUnpack` is a method on the Variant instances it receives, so the module needs no `gi://GLib` import. Tests construct real Variants with their own GLib import.
**Example:**
```javascript
// Source: consumer spec 5 + live probe this session
export function unpackDict(obj) {
    const out = {};
    for (const [k, v] of Object.entries(obj ?? {}))
        out[k] = typeof v?.recursiveUnpack === 'function' ? v.recursiveUnpack() : v;
    return out;
}
export function unpackDeviceEntry(tuple) {
    const [id, category, status, headline, subtitle, icon, sections] = tuple;
    return {id, category, status, headline, subtitle, icon, sections: unpackDict(sections)};
}
export function verdictOf(device, family) {
    const list = device?.sections?.verdicts;
    return Array.isArray(list) ? list.find(v => v?.family === family) : undefined;
}
```

### Pattern 2: generation-gated refetch
```javascript
// Source: consumer spec 2 item 5, design 8.2
_onDevicesChanged(generation, kind, rootId, members, rawDetail) {
    const detail = unpackDict(rawDetail);
    if (generation > this._heldGeneration) {
        this._heldGeneration = generation;   // hold BEFORE the async call: a burst shares one generation
        this._pendingSnapshot = this._snapshotImmediate();
    }
    // kind === 'reconnected': move per-id state using detail.previous_ids ↔ members[i][0]
    // kind 'added'/'removed' && detail.notable === true: toast (see Pitfall 6 for the 'power' scope)
}
// _onAppeared (inline proxy path) and _onProxyOwnerAcquired: this._heldGeneration = 0 before _snapshotImmediate()
```

### Pattern 3: one gettext text module for verdicts
`notifier.js` (title/body) and `popover.js` (rows) both need per-code text. A single `src/verdict-text.js` importing only `gettext` from the extension resource keeps one vocabulary. The `.pot` command's `src/*.js` glob picks it up. It is not bare-gjs loadable, so cover it with structural guards, the same way `popover.js` is covered today. Use the existing formatters (`formatWatts(mw / 1000)`, `formatRate`, `formatVolts`, `formatAmps`). The `formatWatts` family lives in `device-store.js` (gettext-importing). Moving those three formatters into a gettext-only helper avoids `verdict-text.js` importing the store.

### Anti-Patterns to Avoid
- **Reading the proxy's cached `Generation`:** the property has `EmitsChangedSignal false` [VERIFIED: live introspection `@…EmitsChangedSignal("false") readonly u Generation = 1`]. Use the signal argument.
- **`?? 0`, `|| 0`, `|| ''`, `|| false` on wire values:** absence means unknown (spec 5). Test flags with `=== true`/`=== false`.
- **Parsing ids** (bus ports, `tb:`/`drm:` prefixes) to derive grouping: spec 6 and 7 forbid it.
- **Rendering a daemon `summary`/`detail` for a known code:** compose under gettext.
- **Keeping fixtures in the Devices5 shape "just for one test":** MIG-11 and SC2 require none.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Variant to JS | Per-type `get_uint32()`/`deep_unpack` walkers | `v.recursiveUnpack()` once per value | Handles nested `aa{sv}` (`power.pdos`, `trust.flags`, `verdicts`) and empty `@aa{sv} []` [VERIFIED: sig.js probe gives `{"flags":[]}`] |
| Debounce of hotplug bursts | Client timer | Daemon settle window + generation dedupe | Spec 3, design 8.2 |
| Hub over-budget, connector hint, SuperSpeed inference | Client comparisons | `hub_power`, `data_rate` `culprit`/`facts`, `data_link` | Spec 3 |
| Startup replay suppression | 2.5 s window | Nothing (daemon never replays) | [VERIFIED: dbus-monitor on a private bus saw no usbeehive signal on start or idle `Refresh`] |
| Hardwired toast filter | `connect_type` lookup | `detail.notable` | Daemon computes it (`emit.rs:431-436`) |

## Runtime State Inventory

This is a migration phase.

| Category | Items Found | Action Required |
|----------|-------------|------------------|
| Stored data | dconf keys under `/org/gnome/shell/extensions/usbee/`: `port-mutes` (`as`) and `data-rate-mutes` (`a(ss)`) hold users' existing mutes | One-time migration into `verdict-mutes` (data migration, spec 9.2); old keys read, never cleared; new key `verdict-mutes-migrated` gates it |
| Live service config | The user's real `usbeehived` (installed 0.12.0 in `~/.cargo/bin`) serves only Devices5 | None in code. The new usbee shows "Daemon out of date" until the user runs `UPDATE_CMD`. Don't restart the user's daemon (CONTEXT) |
| OS-registered state | systemd user unit `usbeehived.service` (name unchanged across versions) | None: the unit name and `ExecStart` don't change; `UPDATE_CMD` restarts it |
| Secrets/env vars | None (verified: no env var or secret references the interface name; `grep Devices5` hits only code, docs and `metadata.json`) | None |
| Build artifacts | `usbee@bitcreed.us.shell-extension.zip` at the repo root (git-ignored, v2.11.0 build); `schemas/gschemas.compiled` is git-ignored and regenerated by `pack`/`install` | Don't commit the zip. A local `glib-compile-schemas` is needed only to smoke-test prefs before install |

**Devices5 sweep (SC2):** `rtk bypass grep -rln Devices5` outside `.planning` hits `src/dbus-client.js`, `src/link-verdict.js`, `src/device-icon.js`, `src/popover.js`, `src/device-store.js`, `src/label-table.js`, `src/daemon-status.js`, `src/empty-state.js` (comment at :741), `dbus-iface.xml`, `metadata.json`, `prefs.js`, `tests/forward-compat.test.js`, `CHANGELOG.md`. `CHANGELOG.md` history is exempt (SC2 names sources, `prefs.js` and tests). Comments count: a repo-wide grep must come back empty, so reword comments too (for example "the previous interface generation").

## Common Pitfalls

### Pitfall 1: `unpackDeviceEntry` is untestable where it lives
**What goes wrong:** spec 9.3 asks for "`unpackDeviceEntry` and the unpack helper over real `GLib.Variant` values", but `device-store.js` imports `resource:///org/gnome/shell/extensions/extension.js` (:23), which bare gjs cannot resolve.
**How to avoid:** define `unpackDeviceEntry` in `wire-unpack.js` (zero imports) and import it into `device-store.js`. MIG-03 names the function, so keep the name.
**Warning signs:** a test that greps `device-store.js` source for "recursiveUnpack" instead of running it.

### Pitfall 2: the open popover does not refresh today
**What goes wrong:** `tile.js` `'changed'` (:111-132) rewrites the tile and rebuilds the popover only on the loading-to-loaded edge. `updateDeviceRowsInPlace` (:299) repopulates surviving rows only when `show-technical-details` changed (:385-392). SC5 ("hotplug and verdict changes update the open popover … in place") is unmet by v2.11.0 code.
**How to avoid:** on `'changed'` while `menu.isOpen` and RUNNING and not awaiting, call `updateDeviceRowsInPlace` and `_setHeader`. Extend the in-place path to refresh surviving rows whose device changed: content via `populateDeviceRowMenu`, plus title, icon, warning class and rate caption that `buildDeviceRow` sets. A cheap rule is to rebuild a surviving row's menu when its device object changed identity (`setDevices` and `applyVerdict` produce new objects).
**Warning signs:** an open detail panel collapsing on every snapshot (the D-11 regression the in-place path exists to avoid).

### Pitfall 3: "Driver: not bound" on every Type-C port and monitor
**What goes wrong:** v2.11.0 gates on `primary_driver === '' && status !== 'Empty'` (:867). On Devices6, `typec_port` and `display` entries have no `identity.driver` at all, so an absence-only test flags them all.
**How to avoid:** test absence only for category `usb_device` or `hub` (spec 4 "Empty-string sentinels" row).

### Pitfall 4: typed values reaching `St.Label.text`
**What goes wrong:** `formatValueForKey` returns `value` unchanged for unknown keys (:194). With Devices6 that value can be a number, boolean, array or object (`typec.altmodes`, `trust.flags`, `display.max_refresh_hz` as `59.97…`). A non-string assigned to a `gchararray` property is likely to raise inside the Shell [ASSUMED].
**How to avoid:** `formatValueForKey` returns a string for every type: numbers with the `UNIT_BY_KEY` suffix or `String(n)`, booleans via `flagValueTable` when `true` else the literal, string arrays joined with a gettext separator, objects/arrays of objects via `JSON.stringify` (tech tier only). Cover it with a zero-import test, which means the type dispatch must live outside `label-table.js` (it imports gettext): split into a pure `formatTypedValue` in `property-policy.js` or `wire-unpack.js`, plus label mapping.

### Pitfall 5: snapshot replies applied out of order
**What goes wrong:** `_snapshotImmediate` is fire-and-forget async. An appearance snapshot and a generation-triggered one can overlap, and the older reply could land last.
**How to avoid:** a monotonically increasing request sequence; drop a reply whose sequence is below the last applied one. Low probability, cheap guard.

### Pitfall 6: the `power` toast scope needs the post-refetch snapshot
**What goes wrong:** `DevicesChanged(added)` arrives before the `ListDevices` it triggers returns. Spec 2 item 6 says `power` reads the root's `category`/`identity.device_class` from the post-refetch snapshot for `added` and the pre-refetch one for `removed`.
**How to avoid:** title comes from `members[0][1]` (plus the count of further members), with no store needed. Only scope `power` needs the kind: for `removed`, look up the store synchronously before refetch; for `added`, await the pending snapshot promise (Pattern 2), then look up `rootId`; default-allow on a miss (today's behavior). Several `added` events in one generation share one pending promise.

### Pitfall 7: `VerdictChanged` for an id the store does not have yet
**What goes wrong:** the daemon emits all `DevicesChanged` before `VerdictChanged` in one refresh (design 8.2), so a warning on a newly added device arrives while the refetch is in flight.
**How to avoid:** `applyVerdict` is a silent no-op for unknown ids (the snapshot already carries the verdict, since the daemon applies before emitting). For the notification headline, use store, then the `members` of the `DevicesChanged` that added it (keep a small id → headline map from recent events), then the id (spec 2 item 7).

### Pitfall 8: `hasIssue` semantics change with severities
**What goes wrong:** v2.11.0 `hasLinkIssue` includes hub `overBudget`, which also drives tile Tier 0 "Slow USB link". Under Devices6, `hub_power`/`over_budget` is `notice`. Spec 6 keeps notice out of the tile tier and notifications but wants amber key label, issue-first sort and the hidden-hub escape hatch for it. A generic "any notice is an issue" would also float this machine's monitor up, because the probe shows `drm:card1-HDMI-A-1` with `display`/`below_monitor_maximum` `notice`.
**How to avoid:** two predicates: a tile/notify predicate (any verdict with severity `warning`) and a row-attention predicate (that plus `hub_power` code `over_budget`) used by sort, escape hatches and the header count. Don't generalize to every `notice`.

### Pitfall 9: test-file collisions under parallel worktrees
`use_worktrees: true` and `parallelization: true`. `tests/forward-compat.test.js` (1823 lines, 444 checks) is touched by spec steps 1, 2, 4, 5, 6, 7, 9 and 10. Put new cases in new files and give each plan ownership of distinct source files, or run the plans sequentially.

### Pitfall 10: interim text for warning codes beyond parity
0.13.0 already raises `warning` for `charging`/`on_battery_with_charger` (Phase 6), `cable_trust`/`epr_contradiction` (Phase 7 family) and `fault`/`over_current` (Phase 8). The single path will notify for them in Phase 5. Without gettext text they hit the spec's unknown-code fallback (daemon `summary` verbatim). See Open Question 2.

## Code Examples

### Live Devices6 payload (this machine, private bus, 0.13.0)
```text
# Source: dbus-run-session + target/release/usbeehived 0.13.0 + gjs makeProxyWrapper probe, 2026-12-08
Version="0.13.0" typeof=string
entries=14
core types=string,string,string,string,string,string
section value is Variant=true type=a{sv}
identity after deepUnpack: first value is Variant=true
{"id":"usb:5-2.4","category":"hub","status":"connected","headline":"Dell USB Keyboard Hub","sections":{…,"topology":{"hub_depth_external":1,"hub_depth_raw":1,"hub_ports_total":3,"hub_ports_used":3,"hub_power_budget_ma":500,"hub_power_committed_ma":218,"parent_id":"usb:5-2","port_id":"5-2-port4"},"verdicts":[{"code":"within_budget","culprit":"none","facts":{"budget_ma":500,"committed_ma":218},"family":"hub_power","severity":"info","since_generation":1,"summary":"Children declare 218 mA of the 500 mA this bus-powered hub can offer"}]}}
{"id":"usb:5-2.1.1",…,"verdicts":[{"code":"below_capability","culprit":"unknown","detail":"Only the USB 2 half of the hub above enumerated; its SuperSpeed link (cable or host port) did not come up","facts":{"capable_mbps":5000,"companion_missing":true,"functional_floor_mbps":480,"negotiated_mbps":480},"family":"data_rate","severity":"info",…}]}}
{"id":"usb:5-2.1.2",…,"typec":{"billboard_altmodes":[{"mode":0,"state":"not_attempted","svid":65281}],"billboard_failures":["no_battery"],"billboard_state":"not_attempted"}}}
{"id":"drm:card1-HDMI-A-1","category":"display","status":"connected","headline":"LS34A650U",…,"verdicts":[{"code":"below_monitor_maximum",…,"family":"display","severity":"notice",…}]}}
GetDevice unknown: org.usbeehive.Error.NoSuchDevice / GDBus.Error:org.usbeehive.Error.NoSuchDevice: usb:999-9
```
The full capture (all 14 entries) can be regenerated with the probe script. It is the best source for the Devices6-shaped `device()` fixture builder, together with design spec section 12 (a)/(b) (Type-C charging port with `cable_limit`, RTL8153 with `culprit` `hub`). Observed: `link.speed_mbps` is absent on `usb:5-2.4.1` and `usb:5-2.4.2` (keyboard, mouse), which Devices5 sent as a number. Every USB entry carries `kernel.over_current_count` (0) and `sources`.

### Old daemon against the Devices6 proxy (gate path)
```text
# Source: dbus-run-session + ~/.cargo/bin/usbeehived 0.12.0, 2026-12-08
Version=null typeof=object
ListDevices error: GDBus.Error:org.freedesktop.DBus.Error.UnknownInterface: Unknown interface 'org.usbeehive.Devices6'
introspection interfaces: org.usbeehive.Devices5
```

### Signal argument shapes after `deepUnpack()`
```text
# Source: gjs sig.js (GLib.Variant('(sssa{sv})') / '(ussa(ss)a{sv})' deepUnpack + recursiveUnpack), 2026-12-08
typec:port0 charging raised true {"cable_max_mw":60000}      # verdict values boxed → one recursiveUnpack per value
17 added usb:1-1 [["usb:1-1","X"]] true true                  # members a(ss) plain; detail.notable boxed
{"flags":[]}                                                  # empty aa{sv} unpacks to []
```
That `connectSignal` handlers receive `parameters.deepUnpack()` is [CITED: consumer spec 5, read from libgjs 1.88 `modules/core/overrides/Gio.js`], not re-read here.

### Token values quoted verbatim (design spec section 4, read this session)
- 4.1 category: `usb_device`, `typec_port`, `hub`, `thunderbolt_device`, `thunderbolt_peer`, `display`, `unknown` [VERIFIED: DBUS-V6-DESIGN-SPEC.md:304-312]
- 4.2 status: `empty`, `connected`, `charging`, `sourcing`, `unknown` [VERIFIED: :316-322]
- 4.3 device class: `keyboard`, `mouse`, `input_tablet`, `gamepad`, `storage`, `display`, `audio`, `camera`, `video_capture`, `printer`, `phone`, `hub`, `network_wired`, `network_wireless`, `security_key`, `smartcard_reader`, `bluetooth`, `serial`, `unknown` [VERIFIED: :329-349]
- 4.5 power role: `source`, `sink`, `dual_role`, `unknown` [VERIFIED: :375-380]
- 4.6 PDO kind: `fixed`, `battery`, `variable`, `pps`, `unknown` [VERIFIED: :386-392]. v2.11.0 rendered the raw Devices5 kind as `" (PPS)"`, so map tokens to display labels to keep parity.
- 4.7 data_rate: `at_capability`, `below_capability`, `degraded`, `unknown` [VERIFIED: :399-404]
- 4.8 charging codes: `no_charger`, `charger_limit`, `cable_limit`, `cable_no_emarker`, `device_limit`, `sink_limit`, `fine`, `battery_full`, `charge_limit_reached`, `charge_paused`, `firmware_charge_limit`, `charging_on_hold`, `not_charging`, `on_battery_with_charger`, `charger_held_back`, `unknown` [VERIFIED: :412-429]
- 4.29 trust state: `proven`, `clean`, `noted`, `warned`, `not_read`, `unknown`; 4.30 flag codes: `zero_vid`, `vid_unknown`, `reserved_bits`, `invalid_vdo_version`, `invalid_termination`, `epr_with_20v_max`, `reserved_latency`, `reserved_speed`, `reserved_current`, `unknown`; 4.31 severity: `note`, `warning`, `unknown` [VERIFIED: :745-778]
- 4.42 verdict severity: `info`, `notice`, `warning`, `unknown` ("clients render it as `info`"); 4.44 change: `raised`, `updated`, `cleared`, `unknown`; 4.45 kind: `added`, `removed`, `changed`, `reconnected`, `unknown` [VERIFIED: :914-960]
- Warning-severity codes in 0.13.0: `charging` `cable_limit`, `cable_no_emarker`, `on_battery_with_charger`; `data_rate` `degraded`; `cable_trust` `epr_contradiction`; `fault` `over_current` [VERIFIED: design 7.2 :1433-1567]

### In-repo constants that change (quoted verbatim)
- `export const MIN_USBEEHIVE_VERSION = '0.10.0';` [VERIFIED: src/daemon-status.js:35]
- `export const IFACE_GENERATION = 5;` [VERIFIED: src/daemon-status.js:67]
- `const INTERFACE_NAME = 'org.usbeehive.Devices5';` [VERIFIED: src/dbus-client.js:34]
- `<interface name="org.usbeehive.Devices5">` in `USBEEHIVE_IFACE_XML` [VERIFIED: prefs.js:37]
- `const SUPPRESSION_WINDOW_US = 2_500_000;` [VERIFIED: src/notifier.js:64]
- `const KNOWN_VERDICTS = new Set(['AtCapability', 'BelowCapability', 'Degraded']);` [VERIFIED: src/link-verdict.js:29]
- `VERDICT_STYLE_SUFFIXES`: `['AtCapability', 'at-capability']`, `['BelowCapability', 'below-capability']`, `['Degraded', 'degraded']` [VERIFIED: src/link-verdict.js:185-189]. Keep the suffixes, swap the keys.

## Test infrastructure

| Property | Value |
|----------|-------|
| Framework | Plain gjs scripts with a `check(name, cond)` counter; non-zero exit on failure |
| Invocation (repo root) | `gjs -m tests/dbus-client.test.js`, `gjs -m tests/daemon-status.test.js`, `gjs -m tests/forward-compat.test.js`, `gjs -m tests/service-probe.test.js` (the same four lines run in CI, `.github/workflows/ci.yml`) |
| Baseline (2026-12-08, all green) | dbus-client 74 ok, daemon-status 155 ok, forward-compat 444 ok, service-probe 88 ok = 761 checks, 0 failing [VERIFIED: ran this session] |
| Raw output | Use `rtk bypass gjs -m …` when counting `ok`/`FAIL` lines; the RTK hook filters output |
| Loadable under bare gjs | `dbus-client.js`, `daemon-status.js`, `link-verdict.js`, `property-policy.js`, `notify-policy.js`, `service-probe.js`, plus the new `wire-unpack.js`. Everything importing a `resource:///` URI is covered by source-text guards only |
| Extra checks | `glib-compile-schemas --strict --dry-run usbee@bitcreed.us/schemas`; pack and `unzip -l` (expect a `src/` prefix and two more entries for the new modules); `shexli` is not installed locally (CI runs it) |

### Rewrite map
| File | Rewrite | Delete |
|---|---|---|
| `tests/forward-compat.test.js` | `device()` builder (:82-107) becomes core plus `sections`; fixtures `noBos`, `belowCapability`, `hubWithDeadCompanion`, `atCapability`, `degraded` (:109-185) keep names, take typed values and a `data_rate` verdict (the live probe shows `usb:5-2` is `hubWithDeadCompanion` and `usb:5-2.1.1` is `belowCapability` with `companion_missing`); interface guards (:1549-1597) target Devices6 with byte-equality kept; label/tier sections use `section.key`; notifier/notify-policy sections become the single verdict path | Connector-hint checks (:214-257 partly, :344-411); over-budget comparison (:421, :444); hardwired toast cases (:634-636); `Diagnose is still declared` (:1588); `passes port.connect_type` (:1569); `still Devices5` (:1571); suppression-window check (:1779); data-rate-mute checks (:1810 and the policy section) |
| `tests/dbus-client.test.js` | Notifier double gains `onVerdictChanged`/`onDevicesChanged`; proxy double gains `GetDeviceRemote` and records `connectSignal('VerdictChanged'|'DevicesChanged')`; generation cases (newer refetches once, equal/older nothing, appearance resets to 0); gate passes at `'0.13.0'`, fails at `'0.12.1'`; probe compares against 6 | `_scheduleRefresh` simulation (:282-340), DeviceChanged and DataRate signal checks (:448-458), `onDaemonAppeared` expectations (:195, :199) |
| `tests/daemon-status.test.js` | `MIN_USBEEHIVE_VERSION` literal check (:110) to `'0.13.0'`; `IFACE_GENERATION` to 6; prefs import allowlist (:603) adds `'./src/notify-policy.js'` | None |
| `tests/service-probe.test.js` | None | None |

## State of the Art

| Old Approach (v2.11.0, Devices5) | Current Approach (Devices6) | When Changed | Impact |
|--------------|------------------|--------------|--------|
| 21-field positional tuple + `a(ss)` string properties | 6-string core + typed `a{sv}` sections | usbeehive 0.13.0 | Every reader changes; no string parsing |
| Seven signals, client 150 ms debounce, 2.5 s replay window | `VerdictChanged` + grouped `DevicesChanged`, generation dedupe, no replay | 0.13.0 | Debounce and window deleted |
| Two mute keys (port numbers, usb ids) | One `verdict-mutes` (`id`, `family`, headline) | this phase | Migration required |
| Client-derived hub over-budget and connector hint | `hub_power` verdict, `data_rate` `culprit`/`facts` | 0.13.0 | Delete client logic |

**Deprecated:** Devices5 is frozen and deprecated, removed no earlier than usbeehive 0.14.0 (handover).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | Assigning a non-string to `St.Label.text` throws in the Shell | Pitfall 4 | Low: the recommendation (always return a string) is safe either way |
| A2 | `ngettext` is exported by `resource:///org/gnome/shell/extensions/extension.js` (useful for "through %d hubs") | Architecture | Low: fall back to the repo's existing singular/plural pair pattern (`_('1 device')` / `_('%d devices')`) |
| A3 | Out-of-order `ListDevices` replies are possible on zbus | Pitfall 5 | Low: the guard is cheap either way |
| A4 | A monitor powering off may produce `removed`/`added` for its `drm:` entry, hence toasts | Open Question 4 | Medium: noisy toasts on monitor sleep if true |

## Open Questions

1. **Hub-depth caption and `topology.via` grouping are listed as parity, but v2.11.0 has neither.**
   - What we know: `grep via|hub_depth` in `src/` finds nothing in v2.11.0. Consumer spec section 6 ("Connected through 2 hubs" when hubs are hidden and `topology.hub_depth_external` ≥ 1) and section 7 (group a dock's USB tree under its tree top's `topology.via`) describe new presentation. The shipped daemon publishes `via` only on `typec_port` (`tb:<route>`) and `display` (`typec:` id): `src/dbus/v6/topology.rs:50-66`, and the test `typec_port_joined_to_a_router_publishes_via` says "no USB entry does".
   - Recommendation: implement the hub-depth caption (data exists; see the live probe's `hub_depth_external` 1-2). For `via`, implement only the generic tree-top caption rule ("Through: <anchor headline>", resolved from the store, nothing when the anchor is missing). It is inert on USB entries with 0.13.0. Leave display/TB grouping to Phase 7 (DSP-02, TB-02). Record this as an inferred decision.

2. **Unknown-code fallback vs "never the daemon's English" (MIG-07).**
   - What we know: spec 2 item 7 falls back to `summary` (plus `detail`) verbatim for a code usbee does not know. MIG-07 says "never the daemon's English". Six warning codes are live in 0.13.0 (Pitfall 10), three of them owned by later phases.
   - Recommendation: give gettext text in Phase 5 for every code v2.11.0 could show (`cable_limit`, `cable_no_emarker`, `device_limit`, `sink_limit`, `fine`, `degraded`, `below_capability`, `at_capability`) and the three trust flag codes. Keep the spec fallback for any other code, so Phases 6-8 replace it. Read MIG-07's "never" as "for a known code".

3. **`data_link` rendering scope (MIG-05 vs TB-03).**
   - What we know: v2.11.0 showed `cable.data_speed_limit` as a "Cable data limit" row on the Type-C port. Devices6 drops it for `data_link` `cable_limit`, carried on the USB device directly attached to the port (reachable through `topology.usb_device_id`). TB-03 (Phase 7) says "the data_link and cable_trust families render".
   - Recommendation: Phase 5 renders `data_link` `cable_limit` (facts `active_mbps`, `cable_max_mbps`) as the parity replacement row on the Type-C port. Phase 7 does the rest of the family.

4. **Toasts for monitors and Thunderbolt entries.**
   - What we know: the daemon's `notable` is false only for hardwired USB ports and `resume` (`emit.rs:257-260, 431-436`), so `drm:` and `tb:` adds and removes are notable. This machine has a `drm:` entry. Phase 7 KIND-01 gates new surfaces on `Features`.
   - Recommendation: Phase 5 follows the spec (toast every notable event under scope `all`). Flag it for UAT. The `power` scope already excludes them, since their categories aren't `typec_port` and their class isn't `phone`/`storage`.

5. **Unknown categories in the list.**
   - What we know: spec rule 8 says neutral rendering. The `display` row will appear on this machine with the default icon and its `display.*` keys in the technical tier.
   - Recommendation: render neutrally per spec. Don't count `notice` verdicts on them as issues (Pitfall 8).

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| gjs | all tests | ✓ | 1.88.0 | — |
| usbeehived ≥ 0.13.0 | live payload capture | ✓ (built, not installed) | 0.13.0 at `../usbeehive/target/release/usbeehived` | design spec §12 payloads |
| usbeehived 0.12.x | gate-path check | ✓ (installed) | 0.12.0 at `~/.cargo/bin` | — |
| dbus-run-session, gdbus, busctl | private-bus probes | ✓ | 1.16.2 / — / systemd 259 | — |
| xgettext, msgfmt | `.pot` regen | ✓ | 0.23.2 | — |
| glib-compile-schemas | schema validation | ✓ | 2.88.0 | — |
| gnome-extensions | pack | ✓ | 50.1 | — |
| shexli | EGO lint | ✗ | — | CI job runs it |
| Hotplug / signal source | `VerdictChanged`/`DevicesChanged` live tests | ✗ (the daemon reads real `/sys`, has no `--sysfs-root`; `src/bin/usbeehived.rs:58-96`) | — | Unit tests with constructed `GLib.Variant` signal args; human UAT after Shell restart |

**Missing with no fallback:** none blocking. Live signal behavior can be verified only on real hotplug (human UAT).

## Security Domain

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | — |
| V3 Session Management | no | — |
| V4 Access Control | no | session bus, user-level |
| V5 Input Validation | yes | Treat every wire value as untrusted: `typeof` checks, absence = unknown, unknown tokens to neutral, closed lookup tables for style classes (tokens select a class, never interpolate) |
| V6 Cryptography | no | — |

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Markup injection via device strings (headline, members headlines, verdict summary/detail, vendor names) | Tampering | `.text` only in the Shell; `MessageTray.Notification` title/body without markup; `GLib.markup_escape_text` + length clamp in `prefs.js` mute rows (T-02-01/T-02-07) |
| Poisoned GSettings mute lists | Tampering/DoS | Normalize entries (three strings, non-empty id/family) before use; skip bad `port-mutes` entries in migration (spec 9.2) |
| Notification flood from a misbehaving daemon | DoS | One notification per (`id`, `family`), updated in place; warnings only; per-pair mute |
| Style-class injection from tokens | Tampering | Map-based closed lookups (existing `VERDICT_STYLE_SUFFIXES` discipline) |
| Unbounded lists | DoS | Kernel-bounded by daemon (design 3, T-02-03); render without assumptions on length |

## Sources

### Primary (HIGH confidence)
- `../usbeehive/.planning/specs/DBUS-V6-CONSUMER-SPEC.md`: sections 2-10 read in full
- `../usbeehive/.planning/specs/DBUS-V6-DESIGN-SPEC.md`: sections 2, 3, 4.1-4.8, 4.29-4.47, 7, 8, 12
- `../usbeehive/src/dbus/v6/topology.rs:1-120`, `src/dbus/emit.rs:425-436`, `tests/dbus_v6_interface.rs:182-581, 1945-1970`, `src/bin/usbeehived.rs:55-140`
- usbee source read this session: `src/dbus-client.js`, `device-store.js`, `link-verdict.js`, `notifier.js`, `notify-policy.js`, `tile.js:100-440`, `popover.js:95-434, 640-1340`, `prefs.js:14-170`, schema, `extension.js`, `metadata.json`, `dbus-iface.xml`, the tests' harness sections
- Live probes: private-bus 0.13.0 and 0.12.0 daemons via a gjs `makeProxyWrapper`; `dbus-monitor` for startup signals; local Variant unpack script

### Secondary (MEDIUM)
- `.planning/MILESTONE-INPUT-usbeehive-0.13-handover.md` (`UPDATE_CMD` installs 0.13.0; limitations)

### Tertiary (LOW)
- None used for recommendations.

Note: `tests/golden/*.json` in usbeehive are CLI `--json` / model dumps in the old shape (`properties` string pairs, `deviceClass` `Hub`). They are **not** Devices6 wire payloads and must not seed Devices6 fixtures. Use the live probe and design §12 instead.

## Metadata

**Confidence breakdown:**
- Wire shape and unpack: HIGH (live probe on the exact daemon version)
- Module mapping and deletions: HIGH (spec base commit equals current source)
- UI decisions (caption, data_link scope, toast scope, interim text): MEDIUM (spec, requirements and daemon diverge; recommendations given)
- Pitfalls: HIGH for 1-3, 6-9 (read in code); MEDIUM for 4-5 (assumed runtime behavior)

**Research date:** 2026-12-08
**Valid until:** usbeehive 0.14.0 or any Devices6 `SchemaVersion` bump (check `SchemaVersion` = 1)
