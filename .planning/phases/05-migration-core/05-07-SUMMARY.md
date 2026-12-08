---
phase: 05-migration-core
plan: 07
subsystem: release-hygiene
tags: [gjs, devices6, ci, changelog, gettext, phase-gate]

requires:
  - phase: 05-06
    provides: the last Devices6 consumer code and the list of new msgids for the template
provides:
  - tests/interface-sweep.test.js, a permanent CI sweep against the previous interface generation, computed from IFACE_GENERATION
  - metadata.json description naming org.usbeehive.Devices6 and the >= 0.13.0 floor (version unchanged)
  - CHANGELOG [Unreleased] entry for the Devices6 migration
  - po/usbee@bitcreed.us.pot regenerated for all of phase 5's string changes
  - the phase gate record (suites, strict schema, pack, private-bus live probe)
affects: [phase-05-verification, 3.0.0-release]

actuals:
  tokens: 9462
  tasks: 2
  commits: 2
plan_head_before: 36df50878efc716deb71eb462ca01013dd4ea356
plan_head_after: 19a3d7b5c3ee113bd57973bac8bd2460a531c558

tech-stack:
  added: []
  patterns:
    - "Generation-relative sweep: both interface names come from IFACE_GENERATION, so the test never holds a literal and moves with the next bump"

key-files:
  created:
    - tests/interface-sweep.test.js
  modified:
    - usbee@bitcreed.us/metadata.json
    - usbee@bitcreed.us/src/empty-state.js
    - CHANGELOG.md
    - po/usbee@bitcreed.us.pot

key-decisions:
  - "The TOO_NEW comment in empty-state.js names no generation at all ('the proxy for the generation USBee targets'), so the sweep will not flag it at the next interface bump (the plan allowed either wording)"
  - "The sweep also checks that metadata.json version is a positive integer, alongside the plan's version-name semver tripwire"

patterns-established:
  - "tests/interface-sweep.test.js walks usbee@bitcreed.us/ (.js/.xml/.json/.css) and every file in tests/, so a new module or fixture is covered with no edit"

requirements-completed: [MIG-01, MIG-11]

coverage:
  - id: D1
    description: "No extension source, prefs.js or test names the previous interface generation, and CI enforces it"
    requirement: MIG-01
    verification:
      - kind: unit
        ref: "tests/interface-sweep.test.js"
        status: pass
      - kind: other
        ref: "mutation check: a scratch file under tests/ holding the old name made the sweep exit 1 (file removed)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Full suites pass against the Devices6 shape"
    requirement: MIG-11
    verification:
      - kind: unit
        ref: "tests/*.test.js (12 suites, 1339 assertions)"
        status: pass
    human_judgment: false
  - id: D3
    description: "The real DBusClient consumes a live 0.13.0 daemon and gates a 0.12.0 daemon to OUT_OF_DATE"
    requirement: MIG-11
    verification:
      - kind: integration
        ref: "scratchpad private-bus probe under dbus-run-session (not committed)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Visual parity and live behavior in the real Shell"
    verification: []
    human_judgment: true
    rationale: "The popover, tile and notifier load only inside gnome-shell; the executor must not restart the user's Shell or daemon"

duration: 5min
completed: 2026-12-08
status: complete
---

# Phase 05 Plan 07: Sweep, CHANGELOG, template and phase gate Summary

**No extension source or test names the previous interface generation any more, and a new CI test computed from IFACE_GENERATION keeps it that way. The CHANGELOG has an [Unreleased] entry for the Devices6 migration, the translation template is regenerated, and the phase gate passed, including a live private-bus probe against both daemons.**

## Performance

- **Duration:** about 5 min
- **Started:** 2026-12-08T23:48:49Z
- **Completed:** 2026-12-08T23:53:00Z
- **Tasks:** 2
- **Files modified:** 5 (1 created)

## Accomplishments

- `metadata.json`: the description now reads `(org.usbeehive.Devices6)` and `>= 0.13.0`. `version` is still 16 and `version-name` is still "2.11.0".
- `empty-state.js`: the TOO_NEW doc comment no longer names any generation.
- `tests/interface-sweep.test.js` (46 checks):
  - It walks every `.js/.xml/.json/.css` file under the extension and every file in `tests/`, and fails on any mention of `Devices<IFACE_GENERATION-1>`.
  - It checks that `dbus-client.js`, `dbus-iface.xml` and `prefs.js` name the current interface.
  - It checks that the metadata description names the current interface and `>= MIN_USBEEHIVE_VERSION`, and that the version fields keep their shape.
  - CI's existing `tests/*.test.js` glob picks it up.
- CHANGELOG `[Unreleased]` has Changed and Removed sections, with no version, no date and no reference link.
- The `.pot` was regenerated with the exact CLAUDE.md command. It went from 172 to 222 msgids, and the header still reads `Project-Id-Version: USBee` with no number.

## Task Commits

1. **Task 1: Last mentions of the previous generation, and the CI sweep** - `f65edb8` (test)
2. **Task 2: CHANGELOG [Unreleased] and the .pot regeneration** - `19a3d7b` (docs)

## Phase Gate Results

| Check | Result |
|-------|--------|
| a. Full suites (`for t in tests/*.test.js; do gjs -m "$t"; done`) | All 12 pass, 1339 assertions: daemon-status 159, dbus-client 141, device-readers 57, forward-compat 217, interface-sweep 46, link-verdict 293, notify-policy 96, property-policy 93, service-probe 88, store-mutations 40, verdict-mutes 63, wire-unpack 46. The `JS ERROR: ListDevices exploded` line from dbus-client is that suite's deliberate error-injection case. |
| b. `glib-compile-schemas --strict --dry-run usbee@bitcreed.us/schemas` | exit 0, no output |
| c. Pack into a temp dir (`--out-dir`) | exit 0. 29 entries, about 378 KB uncompressed, 19 of them under `src/`. `src/wire-unpack.js`, `src/tile-policy.js` and `src/verdict-text.js` are all present (count 3). The git-ignored root v2.11.0 zip kept the same mtime before and after (1796665037). Nothing installed. |
| d. Live probe on a private bus (`dbus-run-session`) | **0.13.0** (`../usbeehive/target/release/usbeehived`): proxy Version "0.13.0", state RUNNING, 16 entries in the store, every core field a string, no GLib.Variant in any stored device. **0.12.0** (`~/.cargo/bin/usbeehived`): state OUT_OF_DATE (daemon version read fails closed, so `""`), 0 entries. The 0.13.0 daemon's log shows it also serves Devices5, which USBee ignores. Both private daemons were killed when their sessions ended. The user's own daemon (pid 2398) kept running untouched. |

The probe script lived in a `mktemp -d` directory in the session scratchpad and loaded the repo's real `dbus-client.js`, `daemon-status.js` and `wire-unpack.js` by absolute file URI. Its store double applies the real `unpackDeviceEntry`.

## Deviations from Plan

None in the shipped files. One note on the probe method, outside the repo: the first version of the probe loaded its modules with top-level `await import()` and then ran a `GLib.MainLoop`. The proxy callback never fired, because a module that uses top-level await is evaluated inside a promise job, and GJS does not drain microtasks inside a nested main loop there. `makeProxyWrapper`'s async init resolves through a Promise. Static imports fixed it. Remember this for any future live probe.

The plan's `[HEAD=21]` count for `grep -rn Devices5` was really 2 matching lines at HEAD (metadata.json and empty-state.js). The other mentions had already been removed in 05-01..05-06. The target of 0 holds.

## Issues Encountered

None.

## Known Stubs

None.

## Human UAT (needs a Shell restart with usbeehive 0.13.0, not run by the executor)

1. **Visual parity with v2.11.0:** transport pills, the PDO list (active and ceiling markers), the trust row, the USB ID row, "Driver: not bound" only on USB devices and hubs, and the hub Ports / Bus power rows.
2. **Hidden-hub captions:** with hubs hidden, a device behind an external hub shows "Path: Connected through N hubs". When the culprit is a hub, the Link block names the hidden hub.
3. **Hotplug with the popover open:** with one device expanded, plug and unplug a device. The row appears or disappears, the expanded panel stays open, and the header count updates. Plug and unplug toasts arrive once per event and are titled after the device ("and N more" for a dock).
4. **Tile color:** the subtitle color matches the fastest device's data_rate verdict.
5. **Mute from a real notification:** "Don't notify about this again" on a live warning silences that device and kind of warning, and the pair appears in the preferences list.
6. **Prefs list after migration:** with pre-existing port and data-rate mutes in dconf, the preferences window shows them migrated into the single "muted warnings" list, and unmuting one works.

## Self-Check: PASSED

- FOUND: tests/interface-sweep.test.js, usbee@bitcreed.us/metadata.json, usbee@bitcreed.us/src/empty-state.js, CHANGELOG.md, po/usbee@bitcreed.us.pot
- FOUND commits: f65edb8, 19a3d7b
