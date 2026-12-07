---
phase: 261207-f8x
plan: 01
quick_id: 261207-f8x
subsystem: popover
status: complete
tags: [popover, options, daemon-state, signals]
requires: []
provides:
  - "showsOptionsSubmenu(daemonState) in src/daemon-status.js"
  - "USBeeToggle._syncOptionsVisibility()"
  - "'lost' repaint of an open popover"
  - "clearSection() detach-and-forget pre-teardown for every populate path"
affects: [tile.js, popover.js, daemon-status.js]
tech-stack:
  added: []
  patterns: ["visibility toggle on one long-lived menu item instead of rebuild", "shared cleanup at the clearSection chokepoint"]
key-files:
  created: []
  modified:
    - usbee@bitcreed.us/src/daemon-status.js
    - usbee@bitcreed.us/src/tile.js
    - usbee@bitcreed.us/src/popover.js
    - tests/forward-compat.test.js
decisions:
  - "D-1 (inferred): Options shows only in DaemonState.RUNNING; STOPPED, OUT_OF_DATE, TOO_NEW and unknown states hide it"
  - "D-2 (inferred): Options is shown during the Loading… window"
  - "D-3 (inferred): hide via visible on the one long-lived item, collapsing it first; never rebuild"
  - "D-4 (inferred): repaint an open popover on 'lost'; detach-and-forget moved into clearSection()"
  - "D-5 (inferred): the show/hide rule lives in zero-import daemon-status.js"
  - "D-6 (inferred): no CHANGELOG entry here; release prep must mention the behavior change"
  - "D-7 (inferred): tests live in forward-compat.test.js, not daemon-status.test.js"
metrics:
  duration: "~2 min"
  completed: 2026-12-07
actuals:
  tokens: 4700
  tasks: 2
  commits: 2
plan_head_before: 5ffde52
plan_head_after: 39902970983d026477ed08bd0a45422db51cb59c
---

# Quick Task 261207-f8x: Hide the popover Options submenu while usbeehive is off the bus Summary

The popover's Options submenu now follows the daemon. It is hidden whenever the store's `DaemonState` is anything but `RUNNING`. It comes back as soon as `setDaemonRunning(true)` fires, with no Shell restart. When the daemon leaves, an open popover now also switches to the empty state. Every populate path clears accordion handlers and shim submenu references before it tears rows down.

## Tasks

| Task | Name | Commit | Files |
|------|------|--------|-------|
| 1 (tracer) | Options follows the daemon | 8c6dc3e | daemon-status.js, tile.js, tests/forward-compat.test.js |
| 2 (tdd) | Open popover repaints on 'lost', safely | 3990297 | popover.js, tile.js, tests/forward-compat.test.js |

Both tasks were written test-first. In Task 1 the red step was the suite failing to load because the export was missing. In Task 2 it was 5 FAILs in the new block.

## What changed

- `src/daemon-status.js`: adds `showsOptionsSubmenu(daemonState)`, which returns `daemonState === DaemonState.RUNNING`. The module still has no imports.
- `src/tile.js`:
  - `_syncOptionsVisibility()` returns early if nothing changed. When hiding, it calls `menu.close(false)` first and then sets `visible`. It runs once right after Options is mounted and again on every store `'changed'`.
  - A new `'lost'` handler, tracked by the registry, rebuilds the popover only if it is open.
- `src/popover.js`: the CR-02 / D-9 detach-and-forget loop moved from `populateDeviceRows` into `clearSection()`. All seven populate paths now run it before `removeAll()`.

## Inferred decisions (flagged for audit)

D-1 to D-7 were taken from the plan as written. No human was available to confirm them.

- **D-1:** Options shows only in `RUNNING`. It is hidden for `STOPPED` (not installed, unit missing or stopped), `OUT_OF_DATE`, `TOO_NEW` and any unknown state, so an unknown state fails closed.
- **D-2:** Options is visible during the Loading… window.
- **D-3:** Options is built once per `enable()` and collapsed before it is hidden. It is never rebuilt.
- **D-4:** An open popover repaints on `'lost'`. The D-9 cleanup moved into `clearSection()` to cover this.
- **D-5:** The show/hide rule lives in the zero-import `daemon-status.js`.
- **D-6:** No CHANGELOG entry. **Release prep must mention this behavior change.**
- **D-7:** The tests went into `forward-compat.test.js`.
- Commits went straight to the dispatch branch with no PR, as in earlier quick tasks.

## Deviations from Plan

None to the code. One process note: the executor is isolated in its worktree, so it could not write this SUMMARY at the main-checkout path. It is in the worktree at the same relative path and is not committed. The coordinator needs to copy it over.

## Test results

- Targeted runs after each task:
  - Task 1: `node --check` passed on every edited module, and forward-compat and daemon-status exited 0.
  - Task 2: all four suites exited 0.
- Full suites, once at the end (ok count / FAIL count; the base 5ffde52 ok count is in brackets):
  - forward-compat: 444 / 0 [418]
  - dbus-client: 74 / 0 [74]
  - daemon-status: 138 / 0 [138]
  - service-probe: 57 / 0 [57]

  All four exited 0.
- No string churn: `msgcmp --use-untranslated` against a scratch `.pot` exits 0 in both directions, so the msgid set is unchanged.
- Scope: the diff against 5ffde52 (excluding `.planning`) touches only the four declared files. `po/`, `metadata.json`, `CHANGELOG.md`, `empty-state.js` and `service-probe.js` are untouched.
- No GLib timer or idle source was added. The one new connection (`'lost'`) goes through `registry.addSignal`.

## Pending human UAT (needs a Shell restart / re-login)

The Shell caches extension modules, so these checks need the next login. Nothing was packed or installed.

1. With the daemon running, open the popover. Options and Preferences… are both present.
2. Keep the popover open and run `systemctl --user stop usbeehived`. The list switches to the "not running" empty state and Options disappears. The separator and Preferences… remain.
3. Start the daemon. Options returns, already during Loading…, and then the device rows appear.
4. Expand Options and stop the daemon. Options collapses and disappears, and `journalctl --user -f /usr/bin/gnome-shell` shows no "instance is invalid" or "already disposed" lines. Repeat with a device row expanded.
5. Disable and re-enable the extension. No "already disposed" warnings appear.

## Known Stubs

None.

## Self-Check: PASSED

- All four modified files exist.
- Commits 8c6dc3e and 3990297 are ancestors of HEAD on `worktree-agent-a8a371903f1dec3d3`.
