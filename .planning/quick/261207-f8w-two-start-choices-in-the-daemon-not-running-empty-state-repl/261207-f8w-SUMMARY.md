---
phase: quick-261207-f8w
plan: 01
quick_id: 261207-f8w
status: complete
subsystem: empty-state / service-probe
tags: [systemd, d-bus, empty-state, gettext]
requires: []
provides:
  - "service-probe.js: EnableStep, enableAndStartDaemonUnit(onDone, call)"
  - "empty-state.js: two-button start row (Start once / Start and enable at login)"
affects: [usbee@bitcreed.us/src/empty-state.js, usbee@bitcreed.us/src/service-probe.js]
tech-stack:
  added: []
  patterns:
    - "injectable D-Bus transport seam (callManager) for call-sequence unit tests"
    - "alive flag cleared on actor destroy, checked first in async callbacks"
key-files:
  created: []
  modified:
    - usbee@bitcreed.us/src/service-probe.js
    - usbee@bitcreed.us/src/empty-state.js
    - tests/service-probe.test.js
    - tests/daemon-status.test.js
    - po/usbee@bitcreed.us.pot
    - CHANGELOG.md
decisions:
  - "ID-01..ID-10 applied exactly as planned (all [INFERRED])"
metrics:
  completed: 2026-12-07
  tasks: 3
actuals:
  tokens: 16300
  tasks: 3
  commits: 4
plan_head_before: 5ffde523203a6df71d89f191033db37aea13f43c
plan_head_after: 89b5e99f544febf9b12bf062cea9f46d226dac46
---

# Quick 261207-f8w: Two start choices in the daemon-not-running empty state — Summary

The installed-but-stopped popover state now offers **Start once** (one async
`StartUnit`) and **Start and enable at login** (`EnableUnitFiles` → `Reload`
only when files changed → `StartUnit`), all on the session bus via one
private `callManager` transport, with per-step failure messages and a fix
for callbacks that land after the popover is rebuilt.

## Labels chosen

- `Start once` (top, plain `button usbee-start-button`)
- `Start and enable at login` (below, accented `button default usbee-start-button`)
- Both stacked, full width (`x_expand`, `Clutter.ActorAlign.FILL`), status line under both.
- Show details hint: `From a terminal, the same as “Start and enable at login”:`

## Commits

| Task | Commit | Message |
|------|--------|---------|
| 1 (RED) | 7e3d474 | test(quick-261207-f8w): pin the two start choices and the enable chain |
| 1 (GREEN) | 8f40da7 | feat(quick-261207-f8w): offer Start once and Start and enable at login |
| 2 | 37dce79 | feat(quick-261207-f8w): frame Show details as the enable button's terminal form |
| 3 | 89b5e99 | chore(quick-261207-f8w): regenerate the translation template and log the two start choices |

## Inferred decisions (all [INFERRED], applied as planned)

- **ID-01** Labels and vertical full-width stack; 28-character tripwire test with the Shell 50.1 width arithmetic in its comment.
- **ID-02** Accent on `Start and enable at login`; `Start once` carries plain `.button` (explicit theme color, no dim regression).
- **ID-03** `Reload` only when `EnableUnitFiles` returned a non-empty change list.
- **ID-04** No `[Install]` section (`carries_install_info=false`, no changes) → `EnableStep.NOT_ENABLEABLE`, no start; status line points at `Start once`.
- **ID-05** Any failed step stops the chain; RELOAD/START failures read "Enabled at login, but could not start the daemon: %s".
- **ID-06** Busy: both buttons non-reactive, pressed one reads `Starting…`; every failure and the watchdog restore both labels.
- **ID-07** Show details kept, re-framed as the enable button's terminal form; `buildCommandRow(` count-of-five guard unchanged.
- **ID-08** `prefs.js` untouched; `startDaemonUnit(onDone)` string|null contract preserved (tested over the fake).
- **ID-09** Latent bug found and fixed: the old `StartUnit` reply touched the button and armed a watchdog even after the item was destroyed, and that watchdog outlived the per-button destroy handler. Now an `alive` flag on the row box's `destroy` is checked first in both callbacks; pending sources are removed there.
- **ID-10** README unchanged.

## Test results

| Suite | Baseline (5ffde52) | Now | Exit |
|-------|-------------------|-----|------|
| dbus-client | 74 | 74 | 0 |
| daemon-status | 138 | 155 | 0 |
| forward-compat | 418 | 418 | 0 |
| service-probe | 57 | 88 | 0 |

- RED confirmed before implementation (service-probe import failed on missing `EnableStep`; daemon-status 2 failures).
- `node --check` clean on `service-probe.js` and `empty-state.js`.
- `po/usbee@bitcreed.us.pot` byte-identical (ignoring POT-Creation-Date) to a fresh run of the exact CLAUDE.md xgettext command.
- `metadata.json`, `prefs.js`, `stylesheet.css`, `src/popover.js`, `src/tile.js` unchanged vs 5ffde52.
- Comment-stripped `service-probe.js` has no `Gio.Subprocess`, `spawn_`, `systemctl` or `call_sync` (guarded).

**Live idempotency check:** preconditions met (`is-enabled` → `enabled`, `is-active` → `active`). `enableAndStartDaemonUnit` against the real user manager printed `null`; unit still enabled and active afterwards. The throwaway `tests/live-enable-check.tmp.js` was deleted and never committed.

## msgid delta

+6: `Start once`, `Start and enable at login`, `From a terminal, the same as “Start and enable at login”:`, `Could not enable the daemon at login: %s`, `Enabled at login, but could not start the daemon: %s`, the no-[Install]-section message.
−2: `Start usbeehive daemon`, the old Show details hint.
`Starting…`, the watchdog message and `Could not start the daemon: %s` survive with new line references. No header change other than POT-Creation-Date.

## Deviations from Plan

None - plan executed exactly as written. One extra guard added beyond the plan's list: `buildStartRow declares exactly two button labels` (keeps the 28-character check from passing vacuously).

## UAT needs (not run — requires a Shell re-login)

The popover is NOT visually verified. Add to the outstanding Shell-restart debt. After the next re-login, with `systemctl --user stop usbeehived`:
1. Both labels render in full at the popover width (no ellipsis).
2. `Start once` is not dimmed (reads as a live, un-accented button).
3. Pressing either: that one reads `Starting…`, the other goes inert; the list then populates.
4. Show details shows the new hint above the `systemctl --user enable --now usbeehived` row.

## Self-Check: PASSED

- All six modified files exist; commits 7e3d474, 8f40da7, 37dce79, 89b5e99 are ancestors of HEAD on `worktree-agent-a9ed770c4343c0a17`.
