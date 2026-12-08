---
phase: 05-migration-core
plan: 05
subsystem: notifications
tags: [gjs, gsettings, notifications, gettext, devices6, migration]

requires:
  - phase: 05-01
    provides: Devices6 wire and unpack boundary (plain-JS verdicts)
  - phase: 05-02
    provides: DBusClient calls onVerdictChanged / onDeviceChange / onDevicesReconnected
provides:
  - GSettings verdict-mutes a(sss) and verdict-mutes-migrated b; port-mutes and data-rate-mutes deprecated
  - notify-policy.js verdict mute helpers, migratedVerdictMutes, withMovedVerdictMuteIds, runVerdictMuteMigration, isNotifiableVerdict, shouldToastDeviceChange (Devices6 tokens), deviceChangeSubject
  - src/verdict-text.js chargingRowText, dataRateCulpritText, dataLinkRowText, trustFlagText, verdictNotificationText
  - notifier.js single (id, family) verdict path, members-titled toasts, reconnected moves
  - prefs.js verdict-mutes list with family subtitles
affects: [05-06, 05-07]

actuals:
  tokens: 28788
  tasks: 3
  commits: 3
plan_head_before: 7a57d9924590abc255fba9b636076069a94a0521
plan_head_after: 6195138c0bd978bb4a0e3aa3ef0f9e56378587b2

tech-stack:
  added: []
  patterns:
    - "The migration runner takes the GLib.Variant factory and the gettext port label from its caller, so notify-policy.js stays import-free and loads in the prefs process and bare gjs"
    - "Persistent notifications carry a mutable subject {id, family, headline} in a WeakMap; the destroy handler and the mute action read the current id from it, so a reconnected move cannot strand a map entry"

key-files:
  created:
    - usbee@bitcreed.us/src/verdict-text.js
    - tests/verdict-mutes.test.js
  modified:
    - usbee@bitcreed.us/schemas/org.gnome.shell.extensions.usbee.gschema.xml
    - usbee@bitcreed.us/src/notify-policy.js
    - usbee@bitcreed.us/src/notifier.js
    - usbee@bitcreed.us/prefs.js
    - tests/notify-policy.test.js
    - tests/daemon-status.test.js

key-decisions:
  - "deviceChangeSubject(members) added to notify-policy.js so the toast title rules (root headline, else id; count of further members; empty gives no toast) are unit-tested under bare gjs; notifier.js only maps it to the six msgids (inferred, not in the plan's export list)"
  - "dataRateCulpritText applies the hub and companion sentences only to the known codes below_capability and degraded; any other code falls back to the daemon summary, matching the spec's known/unknown split (inferred)"
  - "A muted pair also dismisses a live notification for that pair, and a moved notification that lands on a pair already shown is dropped in favor of the shown one, mirroring the mute collision rule (inferred)"
  - "An empty daemon summary counts as missing: the unknown-code charging row falls back to _('Charging'), and the unknown-code notification body joins only the non-empty summary and detail lines (inferred)"

patterns-established:
  - "prefs.js may import notify-policy.js, a third resource-free src/ module; daemon-status.test.js pins that it has no imports at all"

requirements-completed: [MIG-06, MIG-07, MIG-08, MIG-11]

coverage:
  - id: D1
    description: "Upgrading keeps mutes: verdict-mutes is filled once from port-mutes and data-rate-mutes, the flag is set only after a successful write, old keys are read and never written"
    requirement: MIG-06
    verification:
      - kind: unit
        ref: "tests/verdict-mutes.test.js#migratedVerdictMutes — spec 9.2 steps 1-4"
        status: pass
      - kind: unit
        ref: "tests/verdict-mutes.test.js#runVerdictMuteMigration — the caller steps of spec 9.2"
        status: pass
    human_judgment: false
  - id: D2
    description: "Preferences lists every muted verdict with a family subtitle and can unmute it; old keys deprecated in the schema"
    requirement: MIG-06
    verification:
      - kind: unit
        ref: "tests/daemon-status.test.js#prefs.js imports only the three resource-free src/ modules"
        status: pass
      - kind: manual
        ref: "gnome-extensions prefs usbee@bitcreed.us after pkill -f org.gnome.Shell.Extensions: muted list renders and the trash button unmutes"
        status: pending
    human_judgment: true
  - id: D3
    description: "One notification per (id, family) for warning verdicts, updated in place, dismissed on cleared or downgrade; info and notice never notify; text from code and facts under gettext"
    requirement: MIG-07
    verification:
      - kind: unit
        ref: "tests/notify-policy.test.js#isNotifiableVerdict (warning only)"
        status: pass
      - kind: unit
        ref: "tests/notify-policy.test.js#notifier.js has one verdict path"
        status: pass
      - kind: unit
        ref: "tests/notify-policy.test.js#verdict-text.js covers every parity code"
        status: pass
    human_judgment: false
  - id: D4
    description: "Members-titled device-change toasts under device-change-notify-scope; reconnected devices keep notifications and mutes under the new id; suppression window and hardwired rule gone"
    requirement: MIG-08
    verification:
      - kind: unit
        ref: "tests/notify-policy.test.js#device-change toast scope"
        status: pass
      - kind: unit
        ref: "tests/notify-policy.test.js#device-change toast subject"
        status: pass
      - kind: unit
        ref: "tests/verdict-mutes.test.js#withMovedVerdictMuteIds — a reconnected dock keeps its mutes"
        status: pass
      - kind: unit
        ref: "tests/notify-policy.test.js#notifier.js has two event entry points and no old path"
        status: pass
    human_judgment: false

duration: 9min
completed: 2026-12-08
status: complete
---

# Phase 05 Plan 05: Single verdict notification path and verdict-mutes Summary

**One `onVerdictChanged` path keyed and muted on (`id`, `family`) replaces the four charging and data-rate entry points. Text comes from a new gettext vocabulary, `src/verdict-text.js`. The old `port-mutes` / `data-rate-mutes` lists migrate once into `verdict-mutes` (flag set only after a successful write), and preferences lists that one key. Device-change toasts are titled from the event members.**

## Performance

- **Duration:** about 9 min
- **Tasks:** 3 of 3
- **Files:** 8 (2 created, 6 modified)

## Accomplishments

- **Schema:** adds `verdict-mutes` `a(sss)` and `verdict-mutes-migrated` `b`. `port-mutes` and `data-rate-mutes` say "Deprecated: superseded by verdict-mutes." and stay in the schema. `device-change-notify-scope` is described in Devices6 terms. No old signal names or CamelCase categories remain. `glib-compile-schemas --strict` passes.
- **Migration:** `migratedVerdictMutes` is a pure union:
  - a port number becomes `typec:port<N>` / `charging`;
  - a data-rate pair becomes `data_rate`, with the headline falling back to the id;
  - an existing entry wins;
  - poisoned values are skipped;
  - running it twice gives the same list as running it once.

  `runVerdictMuteMigration` returns `skipped`, `write-failed` or `migrated`. It never calls a setter on either old key. The Notifier constructor and prefs.js both call it, inside try/catch.
- **verdict-text.js:** composes text for every v2.11.0 parity code under `_('…').format(…)`, with no template literals:
  - charging: `cable_limit`, `cable_no_emarker`, `device_limit`, `sink_limit`, `fine`;
  - data rate: `degraded`, `below_capability`, `at_capability`;
  - data link: `cable_limit`;
  - trust flags: three codes.

  A missing fact selects the shorter sentence. Milliwatts go to `formatWatts(mw / 1000)` and milliamps to `formatAmps` unchanged. Only an unknown code shows the daemon summary and detail, as plain text.
- **notifier.js:** has exactly two event entry points (`onVerdictChanged` and `onDeviceChange`) plus `onDevicesReconnected`, `onDaemonVanished` and `dispose`.
  - Warning-only gate; mutes read live.
  - "Don't notify about this again" writes the (id, family, headline) triple.
  - Notifications are updated in place.
  - A reconnected move rekeys open notifications and rewrites the mutes, persisting only on a real change.
- **Deleted from notifier.js:**
  - the 2.5 s suppression window and the appearance hook;
  - the charging and data-rate entry points, and the old device-added/removed path;
  - both emitters and both mute writers;
  - the per-port action builder and both old mute action msgids.

  From notify-policy.js: the three data-rate mute helpers and the connect-type suppression.
- **prefs.js:** builds one list over `verdict-mutes`. Each title is clamped to 64 characters and escaped. Subtitles: "Charging warnings muted", "Data-rate warnings muted", "Warnings muted". Unmute tooltip: "Unmute this warning". The list rebuilds on `changed::verdict-mutes`.

## Task Commits

1. **Task 1: verdict-mutes schema keys, mute helpers and migration, prefs mute list** - `b358639` (feat)
2. **Task 2: verdict-text vocabulary and the (id, family) verdict notification path** - `5b519fa` (feat)
3. **Task 3: members-titled toasts, reconnected moves, deletion of both old paths** - `6195138` (feat)

## Test Results

Full suite `for t in tests/*.test.js; do gjs -m "$t"; done`: all 11 suites exit 0. That is 1250 `ok` assertions and 0 FAIL:

| Suite | ok |
|---|---|
| daemon-status | 159 |
| dbus-client | 141 |
| device-readers | 57 |
| forward-compat | 174 |
| link-verdict | 293 |
| notify-policy | 96 |
| property-policy | 93 |
| service-probe | 88 |
| store-mutations | 40 |
| verdict-mutes (new) | 63 |
| wire-unpack | 46 |

The link-verdict and property-policy counts include cases added by the parallel plans 05-03 and 05-04. `glib-compile-schemas --strict --dry-run usbee@bitcreed.us/schemas` exits 0. Across the eight plan files plus `tests/daemon-status.test.js`, `grep -c Devices5` gives 0.

TDD: for Tasks 1 and 3 the tests were written first, and the run failed on the missing exports before the implementation landed.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Testability] `deviceChangeSubject` in notify-policy.js**
- **Found during:** Task 3
- **Issue:** The toast title rules in `<behavior>` live in notifier.js, which cannot load under bare gjs.
- **Fix:** The pure part (root headline else id, member count, null for an empty or malformed root) is now `deviceChangeSubject(members)`, with unit cases. notifier.js maps it onto the six msgids.
- **Files modified:** usbee@bitcreed.us/src/notify-policy.js, usbee@bitcreed.us/src/notifier.js, tests/notify-policy.test.js
- **Commit:** 6195138

**2. [Rule 1 - Bug] Reconnected moves and closures over a stale id**
- **Found during:** Task 3
- **Issue:** The destroy handler and the mute action captured `id` at creation time. After a reconnected move, destroying the notification would have left a dead map entry under the new key, and muting would have written the old id.
- **Fix:** Each notification gets a mutable subject `{id, family, headline}` in a WeakMap. The move updates it, and both callbacks read the current key from it. The move rebuilds the map in one pass, so a chain or swap of ids cannot collide with an entry that is itself about to move.
- **Commit:** 6195138

**3. [Rule 2] Extra import guard**
- **Found during:** Task 1
- **Issue:** The new allowlist entry is safe only while notify-policy.js imports nothing.
- **Fix:** daemon-status.test.js now also asserts that notify-policy.js has no imports.
- **Commit:** b358639

**4. Devices5 wording in new comments**
- **Found during:** final verification
- **Issue:** My own migration comments named "Devices5", but the phase requires zero hits.
- **Fix:** They now say "usbee 2.11.0".
- **Commit:** 6195138

## Notes

- Master is reported as a protected branch by `git.base-branch --is-protected`. The orchestrator directed master commits (`branching_strategy: none`), as in 05-01..05-04.
- The `.pot` template and `CHANGELOG.md` belong to Plan 05-07, which regenerates the template. That template drops the "Don't notify for this port/device again", "Unmute this port/device" and "Notifications muted" msgids, and gains the new ones.
- The notifier double in `tests/wire-unpack.test.js` (not a file of this plan) still defines an `onDaemonAppeared` stub. It is harmless, because nothing calls it any more.
- Human UAT, which needs a Shell restart: a warning verdict raises one notification, and muting it is honored; a notable plug raises a "Connected: X" toast. The preferences list can be checked mid-session with `pkill -f org.gnome.Shell.Extensions; gnome-extensions prefs usbee@bitcreed.us`.

## Self-Check: PASSED

- FOUND: usbee@bitcreed.us/src/verdict-text.js, tests/verdict-mutes.test.js, usbee@bitcreed.us/src/notifier.js, usbee@bitcreed.us/prefs.js
- FOUND commits: b358639, 5b519fa, 6195138
