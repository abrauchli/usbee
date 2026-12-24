---
phase: 261223-lim
plan: 01
type: execute
wave: 1
quick_id: 261223-lim
slug: fix-the-13-verified-review-findings-in-several-folders-liste
date: 2026-12-23
status: planned
batch_mode: quick-batch
depends_on: []
files_modified:
  - .github/workflows/ci.yml
  - .github/workflows/release.yml
  - .planning/REQUIREMENTS.md
  - AGENTS.md
  - CHANGELOG.md
  - README.md
  - po/usbee@bitcreed.us.pot
  - tests/daemon-status.test.js
  - tests/dbus-client.test.js
  - tests/forward-compat.test.js
  - tests/notifier.test.js
  - tests/notify-policy.test.js
  - tests/property-policy.test.js
  - tests/service-probe.test.js
  - tests/shell-fakes/main.js
  - tests/shell-fakes/messageTray.js
  - tests/shell-stub.js
  - tests/shell-text.test.js
  - tests/stylesheet.test.js
  - usbee@bitcreed.us/prefs.js
  - usbee@bitcreed.us/schemas/org.gnome.shell.extensions.usbee.gschema.xml
  - usbee@bitcreed.us/src/dbus-client.js
  - usbee@bitcreed.us/src/device-store.js
  - usbee@bitcreed.us/src/label-table.js
  - usbee@bitcreed.us/src/notifier.js
  - usbee@bitcreed.us/src/popover.js
  - usbee@bitcreed.us/src/property-policy.js
  - usbee@bitcreed.us/src/service-probe.js
  - usbee@bitcreed.us/stylesheet-dark.css
  - usbee@bitcreed.us/stylesheet-light.css
  - usbee@bitcreed.us/stylesheet.css
files_deleted:
  - usbee@bitcreed.us/README.md
autonomous: true
must_haves:
  truths:
    - "On a light Shell style the property names, source captions, the switch subtitle and the row link rate are dark on light with a contrast of at least 4.5:1, and the pill and the copy-button hover are visible. A dark style looks as before, and a running Shell switches between the two."
    - "Plugging in a device whose speed mismatch is ignored raises no 'Slow USB link' notification, and ignoring a freshly plugged device dismisses the one it already raised."
    - "A usbeehived that exits while USBee builds its first proxy leaves the tile on 'Daemon not running', and the next healthy daemon is picked up."
    - "Preferences say that USBee is the outdated side, with no cargo command, when the daemon serves only a newer interface; and a late reply never overwrites the state of the daemon that is on the bus."
    - "Clicking a muted or ignored row in Preferences outside its trash button changes nothing."
    - "notifier.js runs under bare gjs in CI: raise, update, clear, mute, reconnect, remove, snapshot, vanish and dispose are asserted on behavior, not on source text."
    - "A tagged release runs the test suites before packing and fails when the zip lacks src/, icons/, the schema or a stylesheet."
    - "AGENTS.md is at most 12 KB and names only interfaces, files and procedures that exist."
    - "Every tests/*.test.js suite exits 0."
  artifacts:
    - path: usbee@bitcreed.us/stylesheet-light.css
      provides: "Dark-on-light overrides on top of stylesheet.css"
    - path: usbee@bitcreed.us/stylesheet-dark.css
      provides: "The dark variant, which makes a running Shell reload on a style switch"
    - path: tests/stylesheet.test.js
      provides: "Every white overlay has a light twin, the warning colors win the cascade, and every pack command ships both variants"
    - path: tests/notifier.test.js
      provides: "Behavior tests of src/notifier.js over small Shell UI fakes"
  key_links:
    - from: usbee@bitcreed.us/src/dbus-client.js
      to: usbee@bitcreed.us/src/notifier.js
      via: "_onVerdictChanged waits for the pending ListDevices when the store lacks the entry, then calls onVerdictChanged with the stored verdict and its rateIgnoreKey"
    - from: usbee@bitcreed.us/prefs.js
      to: usbee@bitcreed.us/src/service-probe.js
      via: "setRunning() calls queryInterfaceGeneration() when Version is unreadable; dbus-client.js uses the same helper"
    - from: .github/workflows/release.yml
      to: usbee@bitcreed.us/stylesheet-light.css
      via: "--extra-source=stylesheet-dark.css and --extra-source=stylesheet-light.css in the pack step"
---

<objective>
Fix the 13 verified findings in `.planning/review-findings/01.md`: two Major (F1, F2), six Minor (F3 to F8) and five Nit (F9 to F13), numbered here in file order.

Purpose: labels nobody can read on a light desktop, notifications the user has switched off, wrong "update the daemon" advice, a release that publishes untested zips, and instructions that send every agent to files that no longer exist.
Output: the source, test, workflow and documentation changes listed in the frontmatter, one new `[Unreleased]` changelog section, and a regenerated translation template.

All 13 were re-checked against the current tree while planning and still apply. Only one part is void: F3 asks to reduce CLAUDE.md to a pointer, but that file has already been renamed to AGENTS.md, so no CLAUDE.md is created.

| # | Finding | Severity | Task |
|---|---------|----------|------|
| F1 | Dim labels hard-coded white | Major | 2 |
| F2 | Ignored devices still notify on plug-in | Major | 1 |
| F3 | About 7,400 tokens of partly stale instructions | Minor | 3 |
| F4 | Release publishes without tests or a content check | Minor | 3 |
| F5 | notifier.js never executed by a test | Minor | 1 |
| F6 | Extension README names a unit that does not exist | Minor | 3 |
| F7 | Preferences blame the daemon when USBee is outdated | Minor | 1 (helper), 2 |
| F8 | Daemon exit during proxy construction strands the tile | Minor | 1 |
| F9 | Clicking a muted row deletes the mute | Nit | 2 |
| F10 | Preferences wording drift and spelling | Nit | 2, 3 (.pot) |
| F11 | Late replies in Preferences | Nit | 2 |
| F12 | deriveSubtitle and subhead unused | Nit | 3 |
| F13 | Test-only exports and an unread parameter | Nit | 3 |
</objective>

<execution_context>
@~/.claude/gsd-core/workflows/execute-plan.md
@~/.claude/gsd-core/templates/summary.md
</execution_context>

<context>
@.planning/review-findings/01.md
@AGENTS.md
@.planning/STATE.md

Rules for the whole plan:
- Read `.planning/review-findings/01.md` in full first; it holds cause, scenario and fix of each finding.
- Work from the repository root; every path and command below is relative to it.
- Conventional commits, path-scoped (`git commit -- <paths>`), at least one per task. For F1 and F2 commit the failing test before the fix. Never push.
- Public repository: no local filesystem paths and no private project names in any committed file, commit message or summary.
- Never run `gnome-extensions install`, restart the Shell, or stop or start the real `usbeehived`. Scratch files, packed zips and one-off harnesses go to a temporary directory outside the repository.
- Two sibling items (`src/` and `src/verdict-text.js`) run after this one on the same files. Change only what a finding needs.
- tests/interface-sweep.test.js sweeps `tests/` and the extension folder: no test or fake may name the interface generation before the current one. Use generations 6, 7 and 12 in fixtures.

Facts established while planning (no need to re-derive them):
- `St.Theme` from GNOME Shell 50 was run on a scratch copy: `@import url("stylesheet.css");` works, rules after the import override it, and a class not restated after the light overrides loses its color. The variant lookup and the reload on `-dark.css` / `-light.css` names are the same in GNOME 46, 47 and 50.
- `gnome-extensions pack` with both extra stylesheets puts them at the top level of the zip, and `shexli 0.2.1` (the newest release, the one CI resolves to today) reports nothing new for them.
- `makeProxy`, `makeStore`, `makeConnection`, `appeared` and `flush` in tests/dbus-client.test.js are the doubles to reuse. ListDevices entries carry verdicts as a `verdicts` section boxed `aa{sv}` (example: tests/wire-unpack.test.js, "Real Devices6 wire").
- The settings surface notifier.js needs from a fake: `get_value(key).deepUnpack()`, `set_value(key, variant)`, `get_string(key)`, plus `get_boolean`, `set_boolean` and `get_strv` for the mute migration.
- `readSource()` in the suites throws on a missing file. The new stylesheet suite needs a variant that returns '' so that the missing files fail as assertions.

One-off check of the preferences window, without touching the live session (it reproduced F7 and F11 on the current tree). Under `dbus-run-session`, start `mutter --headless --wayland --no-x11 --virtual-monitor 1280x800 --wayland-display=<unique name> -- gjs -m <harness>` with `GSETTINGS_BACKEND=memory`. The harness copies the extension folder to a temporary directory, runs `glib-compile-schemas` there, replaces the one `resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js` specifier with a stub (`gettext`, `ExtensionPreferences` with `metadata` and `getSettings()`, and `String.prototype.format`), calls `fillPreferencesWindow` on an `Adw.PreferencesWindow`, then walks the widgets and prints the subtitle of the "usbeehive daemon" row and the visibility of the "Update command" row. Fake daemons are `Gio.DBusExportedObject`s plus `Gio.bus_own_name_on_connection`. Use `await loop.runAsync()`: a plain `loop.run()` after an `await` blocks the promise queue and the proxy callback never fires.
</context>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Notifications and daemon lifecycle, with notifier.js under test (F2, F5, F8, helper of F7)</name>
  <files>usbee@bitcreed.us/src/dbus-client.js, usbee@bitcreed.us/src/notifier.js, usbee@bitcreed.us/src/service-probe.js, tests/shell-fakes/main.js, tests/shell-fakes/messageTray.js, tests/shell-stub.js, tests/notifier.test.js, tests/dbus-client.test.js, tests/service-probe.test.js, tests/daemon-status.test.js, tests/notify-policy.test.js, tests/forward-compat.test.js, .github/workflows/ci.yml</files>
  <read_first>
    - usbee@bitcreed.us/src/dbus-client.js (whole file; the parts to change are the import comment at 25-42, the constructor, stop(), _onAppeared, _markRunning, _probeInterfaceGeneration, _onVanished, _onVerdictChanged, _onDevicesChanged, _toastAdded and _snapshotImmediate)
    - usbee@bitcreed.us/src/notifier.js (whole file)
    - usbee@bitcreed.us/src/service-probe.js lines 1-60 (import contract) and usbee@bitcreed.us/src/wire-unpack.js lines 65-79 (verdictOf)
    - tests/dbus-client.test.js lines 68-315 (doubles), 512-600, 1187-1333 and 1430-1456 (makeConnection)
    - tests/shell-stub.js; tests/daemon-status.test.js "dbus-client.js imports only" block; tests/notify-policy.test.js from methodBody() to the "verdict-text.js covers" block; tests/forward-compat.test.js lines 1-20 and the "ignored devices stay quiet" block
  </read_first>
  <behavior>
    dbus-client.test.js, F2 (deferred ListDevices; device 0bda:8153 serial ABC123 with a data_rate warning in its verdicts section):
    - `added` then `raised` before the ListDevices reply: no notifier call before the reply; after it exactly one onVerdictChanged, whose context has rateIgnoreKey '0bda:8153:ABC123' and the stored headline, and whose verdict is the stored one.
    - `raised` during the snapshot taken at daemon appearance waits the same way.
    - A newer DevicesChanged starts a second ListDevices while the first is in flight: the call comes once, after the newest reply.
    - `raised` then `cleared`, and `raised` then `removed`, both before the reply: no raise reaches the notifier, also when that ListDevices then fails.
    - The reply lacks the entry, or holds it without a verdict of that family: no call.
    - ListDevices fails: one call as today, with the headline from the recent members, portNumber null and rateIgnoreKey null.
    - The daemon vanishes while waiting: no call. A family the running daemon does not list in Features: no call after the wait.
    - No ListDevices in flight and an unknown id: the call is made at once, as today.
    dbus-client.test.js, F8:
    - The construction callback delivers a proxy with gNameOwner null and no Version: the store stays STOPPED and setDaemonOutOfDate is never called, the owner handler and both signals are wired; when the owner becomes ':1.9' with Version '0.13.0', _onProxyOwnerChanged gives RUNNING.
    - Two _onAppeared calls while one construction is pending build one proxy; after a construction error the next appearance builds again.
    - stop() before the callback: nothing is connected or subscribed and _proxy stays null.
    - The Introspect reply names generation 7 while the store is OUT_OF_DATE: TOO_NEW. The same reply after the daemon vanished: the store stays STOPPED.
    service-probe.test.js, helper:
    - XML naming generations 6 and 12 gives 12 (numeric, not text order); XML without the interface gives null; a throwing call_finish gives null; onDone runs exactly once; the call is Introspectable.Introspect on the given bus name and path with a 2000 ms timeout.
    notifier.test.js, F5: the scenarios listed in step A of the action.
  </behavior>
  <action>
Step A, F5, the harness and the characterization suite first.
Create tests/shell-fakes/messageTray.js with the parts of the Shell module notifier.js uses: Urgency (LOW 0, NORMAL 1, HIGH 2, CRITICAL 3), NotificationDestroyedReason (EXPIRED 1, DISMISSED 2, SOURCE_CLOSED 3, REPLACED 4), a Source and a Notification class built from a params object, with connect('destroy', fn), destroy(reason) that emits once, addAction(label, callback) recorded in an actions array, and addNotification recorded in a notifications array. As in the Shell, a Source whose last notification is destroyed destroys itself. Create tests/shell-fakes/main.js exporting messageTray with add(source) that records into a sources array. Both files get the SPDX line and a "Test-only" comment.
In tests/shell-stub.js, let importWithShellStub also rewrite the two specifiers resource:///org/gnome/shell/ui/main.js and resource:///org/gnome/shell/ui/messageTray.js to the file URIs of those two files (GLib.filename_to_uri), so a suite that imports the fakes directly shares their module instance with notifier.js. Update its header comment: notifier.js now loads, popover.js, tile.js and empty-state.js still do not.
Write tests/notifier.test.js in the style of the other suites (check(), summary, System.exit), with a settings fake as described in the context. Scenarios: a warning raises one notification with the English title and body of verdict-text.js, two actions, NORMAL urgency, and none of the daemon's own summary or detail text; an update changes the same notification in place; `cleared` and a downgrade to notice destroy it; info and notice never raise; a muted (id, family) raises nothing and another family of that id still does; the mute action writes the triple to verdict-mutes and dismisses; an ignored device (rateIgnoreKey listed in data-rate-ignores) raises nothing for data_rate but does for another family; dismissIgnoredRateNotifications destroys only the listed device's data_rate notification; onDevicesReconnected moves an open notification (a later `cleared` under the new id destroys it), moves its mutes, survives an id swap within one event, and writes nothing when no mute moved; onEntriesRemoved, onDevicesSnapshot and onDaemonVanished dismiss what they should and nothing else; device-change toasts have the right title for zero, one and several further members, are transient, stay out of later dismissals and obey the scope setting; after the source destroyed itself the next raise makes a new source; dispose destroys the notifications and the source; the constructor runs the mute migration once.
Prove the suite bites: break the map key in onDevicesReconnected on purpose, see it fail, restore the line, and note the result in the summary.
Then delete the source-text checks it replaces: in tests/notify-policy.test.js every positive check over notifier.js in the "one verdict path" and "two event entry points" blocks, keeping the checks that deleted names and old mute keys stay gone; in tests/forward-compat.test.js the five notifier.js checks of the "ignored devices stay quiet" block. Drop helpers that lose their last use, and correct the header comments of both files that say notifier.js cannot be loaded. popover.js and tile.js keep their source guards.
In notifier.js itself make one change, with its test first: when an existing notification is updated in place and the context now carries a rateIgnoreKey, store it on the notification's subject, so a notification raised after a failed ListDevices can still be dismissed by ignoring the device later.

Step B, F2 (Major): add the F2 tests above to tests/dbus-client.test.js, and change the block at lines 556-573, which expects the immediate call: make the ListDevices of generation 7 fail, flush, and assert the recent-member fallbacks on the call that follows. Run the suite, see the new tests fail, commit the tests, then implement.
In dbus-client.js add a boolean _snapshotInFlight: true from the moment _snapshotImmediate has a proxy and takes its sequence number, false when the newest reply was stored or failed, and false on vanish. Let _pendingSnapshot resolve to the outcome of its _snapshotImmediate (the .then in _onDevicesChanged returns ok after its rollback), and assign it in _markRunning too, so the first snapshot can be waited for. Move the loop of _toastAdded into one helper that waits until no newer snapshot replaced the awaited one and resolves to null when the proxy is gone or the lifecycle moved on, else to the newest outcome; _toastAdded uses it.
Split the notifier half of _onVerdictChanged (context building, the Features checks, the call) into a method that looks the entry up in the store when it runs. _onVerdictChanged still applies the verdict to the store and refreshes a stored entry at once. If the change is raised or updated, the id is not stored and a snapshot is in flight, it records the verdict in a Map keyed on id and family and waits; in every other case it calls the new method directly. A `cleared` deletes that key, a `removed` event deletes the keys of its member ids, and a vanish clears the Map. After the wait: stop when the helper returned null or the Map no longer holds this very verdict; delete the key; when the snapshot failed, notify with the recorded verdict as today; otherwise take the family's verdict from the stored entry through verdictOf from wire-unpack.js and do nothing when the entry or that verdict is gone. Because the Features checks sit in the shared method, they run after the wait. Log a rejected wait with logError, as the added toast does.

Step C, F8: tests first, then in dbus-client.js add a flag for a construction in progress (set in _onAppeared before _constructProxy, a second appearance returns while it is set, cleared first thing in the callback on success and on error) and a stopped flag set by stop(). The callback returns right after clearing the flag when stop() ran. After the owner handler and the two signal subscriptions are wired, return while the proxy's gNameOwner is null: the state stays STOPPED and the owner notify drives the next daemon. Update the comment of stop(), which calls itself a no-op.

Step D, the helper F7 needs: in service-probe.js export queryInterfaceGeneration(conn, busName, objectPath, onDone). It makes the asynchronous Introspect call that _probeInterfaceGeneration makes today and passes onDone the highest N of any org.usbeehive.Devices<N> in the XML, or null when the call fails or names none. The module stays gi-only and without gettext; extend its header comment by one sentence. _probeInterfaceGeneration keeps its guard for a proxy without a connection and calls the helper; its reply does nothing unless the store is still OUT_OF_DATE and the generation is above IFACE_GENERATION. In tests/daemon-status.test.js (check C4) allow './service-probe.js' as the one gi-only module dbus-client.js may import, beside the zero-import ones, and reword the check. Replace the source-text checks for the Introspect call in tests/dbus-client.test.js by the behavior tests above, keeping the check that no synchronous D-Bus call exists. Bring the import comment in dbus-client.js and the long comment in ci.yml in line: dbus-client.js also imports service-probe.js, and notifier.js now runs through the shell stub.
  </action>
  <verify>
    <automated>for t in notifier dbus-client service-probe daemon-status notify-policy forward-compat shell-text interface-sweep; do gjs -m tests/$t.test.js >/dev/null 2>&1 || { echo "FAILED $t"; exit 1; }; done</automated>
  </verify>
  <acceptance_criteria>
    - The F2 and F8 tests were seen failing before the fix (named in the summary).
    - `gjs -m tests/notifier.test.js` exits 0, and exits non-zero with the deliberately broken reconnect key.
    - `grep -c "service-probe.js" usbee@bitcreed.us/src/dbus-client.js` [HEAD=0 EXPECT>=1]
  </acceptance_criteria>
  <done>An ignored device raises no notification on plug-in, and one raised before its identity was known can be dismissed by ignoring it. A daemon that exits during construction leaves the state at STOPPED and its successor is picked up. notifier.js is executed by a suite in the CI glob. The Introspect helper is shared and tested.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Light-theme stylesheet and Preferences (F1, F7, F9, F10, F11)</name>
  <files>tests/stylesheet.test.js, usbee@bitcreed.us/stylesheet-dark.css, usbee@bitcreed.us/stylesheet-light.css, usbee@bitcreed.us/stylesheet.css, .github/workflows/release.yml, AGENTS.md, README.md, usbee@bitcreed.us/prefs.js, usbee@bitcreed.us/schemas/org.gnome.shell.extensions.usbee.gschema.xml, tests/forward-compat.test.js, tests/daemon-status.test.js</files>
  <read_first>
    - usbee@bitcreed.us/stylesheet.css (whole file, comments included)
    - usbee@bitcreed.us/prefs.js (whole file)
    - tests/link-verdict.test.js from "every class the helper returns has a stylesheet rule" (comment stripping, cascade order checks)
    - tests/daemon-status.test.js "prefs.js gates the detected version" block; tests/forward-compat.test.js "prefs.js carries the built-in filter too" block
    - usbee@bitcreed.us/src/popover.js lines 665-680 (the four switch labels)
  </read_first>
  <behavior>
    tests/stylesheet.test.js (comments stripped before parsing):
    - Both variant files exist, and the first statement of each is the import of stylesheet.css. The dark one contains nothing else.
    - For every rule in stylesheet.css that sets `color` or `background-color` to a white overlay (rgba(255, 255, 255, ...)), the light file has a rule with the same selector and property and a value that is not white. A white overlay added later without a light twin therefore fails.
    - Each light text color, blended over the Shell's light popover background #fafafb, has a contrast of at least 4.5:1.
    - .usbee-detail-warning, .usbee-link-below-capability and .usbee-link-degraded are restated in the light file with the values of stylesheet.css, after the last overriding rule.
    - The pack commands in .github/workflows/release.yml, AGENTS.md and README.md each pass both variants as --extra-source.
    tests/forward-compat.test.js: prefs.js and popover.js both contain each of the four switch labels inside a gettext call.
  </behavior>
  <action>
Step A, F1 (Major): write tests/stylesheet.test.js, run it, see it fail, commit it. Then create stylesheet-dark.css with only the import of stylesheet.css and a comment that the file must exist: a running Shell reloads only sheets whose names end in -dark or -light, so with a light file alone a Shell started dark would never switch. Create stylesheet-light.css with the same import, then rgba(0, 0, 0, 0.6) as color of .usbee-detail-key, .usbee-detail-source, .usbee-switch-subtitle and .usbee-row-rate, a black background overlay of 0.1 for .usbee-pill and for .usbee-copy-button:hover, and after those the three warning rules restated with their present values and a comment why. Do not dim through actor opacity over the inherited color: inside these non-reactive rows the inherited color is already the Shell's insensitive dim. In stylesheet.css change comments only: the file header says that every white overlay needs a dark twin in stylesheet-light.css, and the "must stay last" note names the light file's restatement.
Add --extra-source=stylesheet-dark.css and --extra-source=stylesheet-light.css to the pack command in release.yml, in AGENTS.md and in the "From source" section of README.md, keeping the three identical in their options.

Step B, prefs.js.
F11: add a counter that is increased in both name-watch callbacks (appeared and vanished) before anything else runs. ensureProxy remembers its value when it starts a construction; the callback returns without storing the proxy when the window is closed, when daemonOnBus is false, or when the counter moved on. On a construction error with the name still owned, call setRunning() with the proxy left at null, which shows the honest "version unknown" row, instead of setStopped(), which would claim that nothing runs. The callback given to refreshInstallStateAsync returns when daemonOnBus is true; the synchronous applyStoppedState call before it stays.
F7: in setRunning(), when Version is not a non-empty string, keep today's "version unknown" row as the first answer, then call queryInterfaceGeneration from src/service-probe.js on Gio.DBus.session with the two bus constants of this file. When the reply arrives and the window is alive, daemonOnBus is true, the counter is unchanged and the generation is above IFACE_GENERATION (import it from src/daemon-status.js), set the subtitle to the new string "usbeehived — newer than this version of USBee, update the extension" through gettext with a Translators comment, and hide the command rows. The reply's text itself is never rendered.
F9: remove the two activatable-widget calls on the muted and the ignored rows (lines 161 and 196). The trash buttons stay clickable and focusable; the copy-command rows keep theirs.
F10: title the switch "Show USB hubs", spell "unrecognized" in the technical-details subtitle, and correct the comment at line 238 and the show-hubs description in the gschema file to the same wording. Extend the wording check in tests/forward-compat.test.js to the four labels.
Also in prefs.js: the header comment cites a rule number AGENTS.md does not have; let it cite the Constraints section. In tests/daemon-status.test.js add one check that prefs.js takes queryInterfaceGeneration from './src/service-probe.js'; the logic itself is checked by the one-off harness, since prefs.js needs GTK and cannot run in CI.

Step C, one-off checks, results in the summary, nothing committed. Preferences harness as described in the context, before and after the change. "Daemon serves only generation 7" must go from the version-unknown text with a visible Update row to the new text with no Update row. "Daemon leaves the bus as soon as it appears, then a healthy 0.13.0 one starts" must go from version unknown with Update to "usbeehived 0.13.0" without it. A healthy daemon and "daemon gone" stay as they are. For the cascade, resolve both variants with St.Theme and St.ThemeNode from gjs (the typelib and library paths of the installed gnome-shell and mutter; the inline style argument is an empty string, not null): a key label is dark under the light variant, and a key label that also carries .usbee-detail-warning stays amber.
  </action>
  <verify>
    <automated>for t in stylesheet forward-compat daemon-status service-probe link-verdict entry-kinds interface-sweep; do gjs -m tests/$t.test.js >/dev/null 2>&1 || { echo "FAILED $t"; exit 1; }; done && node --input-type=module --check < usbee@bitcreed.us/prefs.js && glib-compile-schemas --strict --dry-run usbee@bitcreed.us/schemas</automated>
  </verify>
  <acceptance_criteria>
    - tests/stylesheet.test.js was seen failing before the two variant files existed.
    - `grep -cE 'extra-source=stylesheet-(dark|light)\.css' .github/workflows/release.yml` [HEAD=0 EXPECT==2]
    - `grep -c 'set_activatable_widget(button)' usbee@bitcreed.us/prefs.js` [HEAD=2 EXPECT==0]
    - Both preferences harness scenarios show the new text or version, with the Update row hidden.
  </acceptance_criteria>
  <done>Both stylesheet variants exist, are packed by all three documented commands and pass the contrast and cascade checks. Preferences name USBee as the outdated side, ignore late replies, no longer delete a mute on a row click, and use the popover's wording.</done>
</task>

<task type="auto">
  <name>Task 3: Dead code, release checks, instructions, catalog (F3, F4, F6, F12, F13, .pot of F10)</name>
  <files>usbee@bitcreed.us/src/device-store.js, usbee@bitcreed.us/src/property-policy.js, usbee@bitcreed.us/src/label-table.js, usbee@bitcreed.us/src/popover.js, tests/shell-text.test.js, tests/property-policy.test.js, .github/workflows/release.yml, .github/workflows/ci.yml, usbee@bitcreed.us/README.md, .planning/REQUIREMENTS.md, AGENTS.md, CHANGELOG.md, po/usbee@bitcreed.us.pot</files>
  <read_first>
    - usbee@bitcreed.us/src/device-store.js lines 1-25, 356-370, 614-623; usbee@bitcreed.us/src/label-table.js lines 25-45 and 144-152; usbee@bitcreed.us/src/property-policy.js lines 388-400
    - usbee@bitcreed.us/src/popover.js: every buildPropertyRow call (about 35, several spread over lines) and its definition at 2192-2268
    - tests/shell-text.test.js lines 50-56 and 258-275; tests/property-policy.test.js lines 24-28, 105-111, 200-205, 340-346, 518-538
    - AGENTS.md (whole file), .github/workflows/release.yml, .github/workflows/ci.yml, CHANGELOG.md lines 1-50
  </read_first>
  <action>
F12 and F13, dead code. Delete deriveSubtitle and the subhead getter from device-store.js and correct its header comment: the toggle reads store.tileText on 'changed'. Delete isTechnicalKey from property-policy.js. Delete LABELLED_KEYS and its comment from label-table.js and reword the LABEL_SPECS comment that mentions it: tests/property-policy.test.js compares the keys in LABEL_SPECS with KNOWN_KEYS. Remove the third parameter (_category) of buildPropertyRow and its doc line, so the signature is key, value, caption = null, and remove the device.category argument from every call; a call that passes a caption now passes it third. The comparisons against device.category in other places stay. Tests: in shell-text.test.js drop the import and assert on deriveTileText(two).subtitle; in property-policy.test.js replace the two isTechnicalKey assertions by propertyTier(...) comparisons with 'tech', drop the check that LABELLED_KEYS is exported and the check that popover.js avoids isTechnicalKey, and update the two checks that quote the buildPropertyRow signature and the separator call.

F4, release. In release.yml give the job timeout-minutes: 15, because it now runs tests that could hang; install gjs and unzip beside gnome-shell and gettext; after the version check and before packing run the same loop over tests/*.test.js as ci.yml; after packing list the zip once with unzip -Z1 and fail with a message naming the missing path unless it holds src/dbus-client.js, icons/usb-symbolic.svg, schemas/org.gnome.shell.extensions.usbee.gschema.xml, stylesheet.css, stylesheet-dark.css and stylesheet-light.css, each compared as a whole line. In ci.yml install exactly shexli 0.2.1 without the upgrade flag, keep the tree-sitter bound, and add one comment line: raise the version on purpose, not by accident. Leave actions/checkout as it is.

F6. Delete usbee@bitcreed.us/README.md with git rm; the root README covers it. In .planning/REQUIREMENTS.md correct the unit name in STATE-01 and PACK-06 to usbeehived.

F3. Rewrite AGENTS.md to about 10 KB, at most 12 KB, in US spelling, without the generated-section markers. Do not create a CLAUDE.md. Contents:
(1) What USBee is, in three lines, with the core value.
(2) Constraints that hold: GPL-3.0; GNOME 46 to 50 (metadata.json is the source); ES modules and GJS only, no bundled binaries, no minified code, documented Shell interfaces only, no private internals; prefs.js is the only file that imports Gtk or Adw, because it runs in its own process, and prefs.js may import only the resource-free src/ modules; all USB knowledge comes from usbeehive over D-Bus (interface org.usbeehive.Devices6, minimum version in src/daemon-status.js), no /sys or udev access, heavy logic goes upstream; no synchronous D-Bus on the Shell's main loop; no subprocesses; MessageTray for notifications; GSettings schema org.gnome.shell.extensions.usbee; every user-visible string through gettext with .format(), never a template literal, because xgettext skips those.
(3) A short module map of extension.js, prefs.js and src/, grouped by where a module can load: zero-import, gi-only, gettext only, and Shell UI. Take the groups from the import statements after Tasks 1 and 2, one line per module.
(4) Tests: the gjs loop from the repository root; what tests/shell-stub.js and tests/shell-fakes/ do; popover.js, tile.js, empty-state.js and prefs.js have source guards only.
(5) Distribution status, packing and local install, the translation template and the release steps, carried over from the present file with their traps: the silently ignored wrong --extra-source, the --force install that deletes through a symlink, the cached preferences process, the stale version in gnome-extensions info, prefs.js first in the xgettext call, no --package-version, tag equals version-name. Replace the entry counts by the paths to look for in the zip listing, state that release.yml now runs the tests and checks those paths, and keep the pack command of Task 2 and the .pot command unchanged.
(6) Two pointers: .planning/research/STACK.md is the original stack research and partly outdated; product changes go through a GSD command.
Drop the stack tables, the source list, the empty sections and every statement the code contradicts. README.md and the comment in tests/forward-compat.test.js that cite AGENTS.md must still be true (release process, private Shell internals).

Catalog and changelog. Regenerate po/usbee@bitcreed.us.pot with exactly the xgettext command in AGENTS.md and read the diff: only the creation date, line references and the strings touched here may change. Add an [Unreleased] section above 3.1.0 in CHANGELOG.md, in the voice of the existing entries. Fixed: readable labels on a light Shell style; no notification for an ignored device on plug-in; the tile recovering from a daemon that exits during start; Preferences naming USBee when the daemon is newer, and no longer showing a stale daemon state. Changed: a click on a muted row no longer removes it. No version bump.

Finally run the full suite once with heavy. Then pack with the documented command and -o to a temporary directory: the check from release.yml passes on that zip and fails on one packed without --extra-source=src. Leave git status clean apart from planning files owned by the batch.
  </action>
  <!-- planner-discipline-allow: deriveSubtitle -->
  <!-- planner-discipline-allow: isTechnicalKey -->
  <!-- planner-discipline-allow: LABELLED_KEYS -->
  <!-- planner-discipline-allow: _category -->
  <verify>
    <automated>heavy sh -c 'for t in tests/*.test.js; do gjs -m "$t" >/dev/null 2>&1 || { echo "FAILED $t"; exit 1; }; done' && node --input-type=module --check < usbee@bitcreed.us/src/popover.js && python3 -c "import yaml; [yaml.safe_load(open('.github/workflows/' + f)) for f in ('ci.yml', 'release.yml')]" && test "$(wc -c < AGENTS.md)" -le 12288 && test ! -e CLAUDE.md && test ! -e usbee@bitcreed.us/README.md</automated>
  </verify>
  <acceptance_criteria>
    - `grep -rnE 'deriveSubtitle|isTechnicalKey|LABELLED_KEYS|_category\b' usbee@bitcreed.us tests` prints nothing (16 lines before the change).
    - `grep -c 'device\.category' usbee@bitcreed.us/src/popover.js` [HEAD=39 EXPECT==5]
    - `grep -c 'gjs -m' .github/workflows/release.yml` [HEAD=0 EXPECT==1]
    - `grep -c 'shexli==0.2.1' .github/workflows/ci.yml` [HEAD=0 EXPECT==1]
    - `grep -cE 'DeviceAdded|lib/dbus|14 modules|not yet (established|mapped)' AGENTS.md` [HEAD=7 EXPECT==0]
    - `grep -c 'Show USB Hubs' po/usbee@bitcreed.us.pot` [HEAD=1 EXPECT==0]
    - `grep -c 'Unreleased' CHANGELOG.md` [HEAD=0 EXPECT>=1]
    - The zip check passes on a correct zip and fails on one without src/.
  </acceptance_criteria>
  <done>No dead exports or unread parameter remain, a tag cannot publish an untested or incomplete zip, the wrong unit name is gone, AGENTS.md is short and true, the template and the changelog match the code, and the full suite passes.</done>
</task>

</tasks>

<threat_model>
## Trust Boundaries

| Boundary | Description |
|----------|-------------|
| session bus to Shell and Preferences | Any session process can own org.usbeehive.Devices and send signals, entries and introspection XML |
| PyPI and the Ubuntu archive to CI runners | Packages installed at build time |
| git tag to GitHub Release | A tag push publishes what users install |

## STRIDE Threat Register

| Threat ID | Category | Component | Severity | Disposition | Mitigation Plan |
|-----------|----------|-----------|----------|-------------|-----------------|
| T-lim-01 | Spoofing | queryInterfaceGeneration in service-probe.js | low | mitigate | Only an integer is taken from the XML, no text of it is rendered, 2 s timeout, and the reply is dropped unless the state it refines still holds |
| T-lim-02 | Denial of service | waiting verdicts in dbus-client.js | low | mitigate | Entries exist only while a ListDevices is in flight, one per (id, family), and are dropped on cleared, removed and vanish |
| T-lim-03 | Tampering | release.yml | medium | mitigate | Tests run before packing, and the zip contents are checked before the release is created |
| T-lim-SC | Tampering | pip install in ci.yml | high | mitigate | shexli is pinned to 0.2.1, the version CI already resolves to; no new package is added |
</threat_model>

<verification>
1. Targeted suites after each task: the `<verify>` commands above.
2. Full suite once, at the end of Task 3, through `heavy`.
3. One-off checks recorded in the summary: the preferences harness (before and after), the St cascade check, the pack dry run with its negative case.
4. Not verifiable here: the look of the popover in a live light Shell session, because the extension must not be installed into the running Shell. Say so in the summary.
</verification>

<success_criteria>
- All 13 findings are fixed; the summary lists each with its commit, and states that the CLAUDE.md pointer of F3 no longer applies.
- F1 and F2 have a test that was seen failing first.
- Every suite passes, `git status` is clean, and nothing was pushed or installed.
</success_criteria>

<output>
Create `.planning/quick/261223-lim-fix-the-13-verified-review-findings-in-several-folders-liste/261223-lim-SUMMARY.md` when done
</output>
