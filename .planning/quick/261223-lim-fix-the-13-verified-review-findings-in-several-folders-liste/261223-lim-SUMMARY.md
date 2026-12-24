---
phase: 261223-lim
plan: 01
quick_id: 261223-lim
status: complete
completed: 2026-12-23
subsystem: notifications, preferences, styling, release
tags: [gjs, notifications, dbus, stylesheet, prefs, ci, docs]
provides:
  - "queryInterfaceGeneration() in src/service-probe.js, shared by the Shell and Preferences"
  - "tests/shell-fakes/ and a shell stub that loads notifier.js under bare gjs"
  - "stylesheet-dark.css and stylesheet-light.css"
key-files:
  created:
    - usbee@bitcreed.us/stylesheet-dark.css
    - usbee@bitcreed.us/stylesheet-light.css
    - tests/stylesheet.test.js
    - tests/notifier.test.js
    - tests/shell-fakes/main.js
    - tests/shell-fakes/messageTray.js
  modified:
    - usbee@bitcreed.us/src/dbus-client.js
    - usbee@bitcreed.us/src/service-probe.js
    - usbee@bitcreed.us/src/notifier.js
    - usbee@bitcreed.us/prefs.js
    - usbee@bitcreed.us/src/popover.js
    - .github/workflows/release.yml
    - AGENTS.md
  deleted:
    - usbee@bitcreed.us/README.md
decisions:
  - "A verdict for an entry that is not stored waits for the ListDevices in flight; the stored entry then decides whether and what to notify"
  - "The late Introspect reply is dropped after any vanish, not only when the state is no longer OUT_OF_DATE"
actuals:
  tasks: 3
  commits: 12
plan_head_before: af410fe
plan_head_after: 3a8e94b
---

# Quick task 261223-lim: Fix 13 verified review findings Summary

Ignored devices stay quiet on plug-in, labels are readable on a light Shell style, the tile and Preferences no longer describe a daemon that has left, and a release now runs the tests and checks its zip.

## Findings

| # | Finding | Commits |
|---|---------|---------|
| F1 | Dim labels hard-coded white (Major) | 1ad67a1 (failing test), 3ed65bb |
| F2 | Ignored devices still notify on plug-in (Major) | 0d3bbd4 (failing test), 9129d90, 53ae9a6 |
| F3 | Long and partly stale instructions | c4fe8f1 |
| F4 | Release without tests or content check | 7b61261 |
| F5 | notifier.js never executed by a test | 639cfd4 |
| F6 | Extension README names a unit that does not exist | c4fe8f1 |
| F7 | Preferences blame the daemon when USBee is outdated | 58ebede (helper), 447e526 |
| F8 | Daemon exit during proxy construction | 58ebede |
| F9 | Clicking a muted row deletes the mute | 447e526 |
| F10 | Preferences wording and spelling | 447e526, 3a8e94b (.pot) |
| F11 | Late replies in Preferences | 447e526 |
| F12 | deriveSubtitle and subhead unused | 3f53d63 |
| F13 | Test-only exports, unread parameter | 3f53d63 |

F3 also asked to reduce CLAUDE.md to a pointer. That part no longer applies: the file had already been renamed to AGENTS.md, so no CLAUDE.md was created. AGENTS.md went from about 30 KB to about 9 KB.

## Tests seen failing first

- **F1:** tests/stylesheet.test.js failed 27 assertions before the variant files and pack options existed.
- **F2:** 15 of the new assertions in tests/dbus-client.test.js failed, among them "no notifier call before the reply", "the context has the identity key" and "cleared before the reply: no raise". The notifier's "ignoring the device later dismisses it" failed before 53ae9a6.
- **F8:** 9 assertions failed, among them "the state stays STOPPED", "its successor is picked up", "a second appearance during the construction builds no second proxy" and "a reply after the daemon vanished leaves STOPPED". They were committed together with the fix.
- **F5, proof that the suite bites:** with the arguments of the map key in onDevicesReconnected swapped, tests/notifier.test.js failed 6 assertions and exited 1. The line was restored.

## One-off checks

**Preferences on a private bus and a headless compositor**

| Scenario | Before | After |
|----------|--------|-------|
| Daemon serves only generation 7 | "version unknown, requires 0.13.0 or newer", Update row shown | "newer than this version of USBee, update the extension", no Update row |
| Daemon leaves as it appears, then a healthy 0.13.0 starts | "version unknown", Update row shown | "usbeehived 0.13.0", no Update row |
| Healthy daemon | "usbeehived 0.13.0" | unchanged |
| Daemon gone | "Installed, but not running" | unchanged |

**Cascade, resolved with St.Theme and St.ThemeNode of the installed Shell:** under the light variant a key label is black at 60 %; one that also carries .usbee-detail-warning stays #e5a50a, and a row rate with .usbee-link-degraded stays #e01b24. The dark variant resolves exactly like stylesheet.css.

**Pack dry run:** the check, run as written in release.yml, passes on a zip from the documented command and fails with "The packed zip lacks src/dbus-client.js" on one packed without `--extra-source=src`.

**Template:** besides the creation date and line references, only the three touched strings changed.

**Full suite:** all 19 suites pass (one run through `heavy`, at the end).

## Not verified

- The look of the popover in a live light Shell session. The extension must not be installed into the running Shell; the contrast and cascade checks stand in for it.
- The changed workflows have not run on GitHub; nothing was pushed. Both parse as YAML, and the zip check was run locally.
- The click on a muted row (F9) was not exercised in a window; the two calls that caused it are gone.

## Deviations from Plan

Small additions beyond the listed files or steps:

1. **[Rule 1 - Bug]** The Introspect reply is also dropped when the daemon it was asked about has left, even if a second outdated daemon is there by then. Covered by a test. (58ebede)
2. **[Rule 1 - Stale comments]** extension.js called `stop()` a no-op, and notify-policy.js said notifier.js can only run inside the Shell. Both comments were corrected. (58ebede, c4fe8f1)
3. **[Spelling]** Two more British spellings in the gschema description of show-technical-details were changed to US spelling. (447e526)

No known stubs and no new trust boundary. The mitigations T-lim-01, T-lim-02, T-lim-03 and T-lim-SC are in place.

## Self-Check: PASSED

The created files exist, the deleted one is gone, and all commits listed above are ancestors of HEAD.
