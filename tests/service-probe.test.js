// SPDX-License-Identifier: GPL-3.0-or-later
// tests/service-probe.test.js
//
// Coverage for src/service-probe.js — the gi-only module that decides
// whether usbeehive is installed and asks systemd to start it.
//
// Unlike most of this suite, these are real unit tests rather than
// source-level structural guards: the module imports gi://Gio and gi://GLib
// and nothing else, so bare gjs can load and call it directly.
//
// The regression this file exists to pin (quick task 260910-myu): USBee
// probed three unit paths, one of which was $XDG_DATA_HOME/systemd/user.
// usbeehive's own installer writes to $XDG_CONFIG_HOME/systemd/user
// (../usbeehive/src/bin/usbeehived.rs user_unit_dir()), which was missing
// from the list — so every correctly installed but stopped daemon rendered
// as "usbeehive not installed" with a `cargo install` the user had already
// run. If UNIT_SEARCH_PATHS ever loses the config dir again, this file
// fails.
//
// Runtime — plain GJS, NOT node:test (the node:test shim is absent in some
// gjs builds, e.g. 1.80.2, which would make this silently un-runnable).
//
// Run from the repo root:
//     gjs -m tests/service-probe.test.js
// Exit status is non-zero if any assertion fails.
//
// NOTE ON THE D-BUS SURFACE: nothing here talks to the live session bus. CI
// has no systemd user manager, and a test that depends on one fails for the
// wrong reason. refreshInstallStateAsync() takes the question it asks systemd
// as a parameter, and startDaemonUnit() and enableAndStartDaemonUnit() take
// their transport, so what they do with the answers is tested against fakes
// below. The private functions that make the real calls are only guarded
// structurally.
// queryInterfaceGeneration() takes its connection as an argument.

import System from 'system';
import GLib from 'gi://GLib';

import {EnableStep, InstallState, SYSTEMD_BUS_NAME, SYSTEMD_MANAGER_IFACE,
    SYSTEMD_OBJECT_PATH, UNIT_SEARCH_PATHS, USBEEHIVE_BINARY, USBEEHIVE_UNIT,
    classifyInstall, enableAndStartDaemonUnit, invalidateInstallCache,
    probeInstallState, queryInterfaceGeneration, refreshInstallStateAsync,
    startDaemonUnit}
    from '../usbee@bitcreed.us/src/service-probe.js';

let failures = 0;
function check(name, cond) {
    if (cond) {
        print(`  ok   - ${name}`);
    } else {
        failures++;
        print(`  FAIL - ${name}`);
    }
}

function readSource(relPath) {
    const [ok, raw] = GLib.file_get_contents(
        GLib.build_filenamev([GLib.get_current_dir(), relPath]));
    return ok ? new TextDecoder().decode(raw) : '';
}

// Source with /* */ and // comments removed. Needed for the "this file never
// does X" guards below: the module's own header explains at length why it
// does not spawn `systemctl`, and a naive substring search cannot tell an
// explanation apart from the thing it warns against.
function stripComments(src) {
    return src
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/^\s*\/\/.*$/gm, ' ');
}

// --- The bug this module was created to fix ---------------------------------

print('# UNIT_SEARCH_PATHS covers where usbeehive actually installs');
{
    const configPath =
        `${GLib.get_user_config_dir()}/systemd/user/usbeehived.service`;

    check('the XDG config dir unit path is in the search list',
        UNIT_SEARCH_PATHS.includes(configPath));
    // systemd resolves $XDG_CONFIG_HOME/systemd/user first, and it is where
    // `usbeehived --install-service` writes. Anything ahead of it in this
    // list would be answering a different question than systemd would.
    check('the XDG config dir unit path is checked FIRST',
        UNIT_SEARCH_PATHS[0] === configPath);

    // The path whose absence caused the misreport must not have simply
    // replaced the old data-dir path — a distro package could still put the
    // unit there.
    check('the XDG data dir unit path is still covered',
        UNIT_SEARCH_PATHS.includes(
            `${GLib.get_user_data_dir()}/systemd/user/usbeehived.service`));
    check('/etc/systemd/user is covered',
        UNIT_SEARCH_PATHS.includes('/etc/systemd/user/usbeehived.service'));
    check('/usr/lib/systemd/user is covered',
        UNIT_SEARCH_PATHS.includes('/usr/lib/systemd/user/usbeehived.service'));
    check('/usr/share/systemd/user is covered',
        UNIT_SEARCH_PATHS.includes('/usr/share/systemd/user/usbeehived.service'));

    check('every search path names the usbeehived unit',
        UNIT_SEARCH_PATHS.every(p => p.endsWith(`/${USBEEHIVE_UNIT}`)));
    check('every search path is absolute',
        UNIT_SEARCH_PATHS.every(p => p.startsWith('/')));
    check('the search paths are distinct',
        new Set(UNIT_SEARCH_PATHS).size === UNIT_SEARCH_PATHS.length);
}

// --- classifyInstall: the whole truth table ---------------------------------

print('# classifyInstall');
{
    check('unit + binary  → INSTALLED',
        classifyInstall(true, true) === InstallState.INSTALLED);
    // A unit whose ExecStart is missing is still systemd's problem to
    // report, and it reports it far better than we could.
    check('unit, no binary → INSTALLED',
        classifyInstall(true, false) === InstallState.INSTALLED);
    // The state that used to be misreported as "not installed": the user
    // ran `cargo install` and never ran `--install-service`.
    check('binary, no unit → SERVICE_MISSING',
        classifyInstall(false, true) === InstallState.SERVICE_MISSING);
    check('neither         → NOT_INSTALLED',
        classifyInstall(false, false) === InstallState.NOT_INSTALLED);
}

print('# InstallState');
{
    check('the three states are distinct',
        new Set([InstallState.NOT_INSTALLED, InstallState.SERVICE_MISSING,
            InstallState.INSTALLED]).size === 3);
    check('InstallState is frozen', Object.isFrozen(InstallState));
    check("NOT_INSTALLED is 'not-installed'",
        InstallState.NOT_INSTALLED === 'not-installed');
    check("SERVICE_MISSING is 'service-missing'",
        InstallState.SERVICE_MISSING === 'service-missing');
    check("INSTALLED is 'installed'", InstallState.INSTALLED === 'installed');
}

// --- probeInstallState against the real filesystem --------------------------

print('# probeInstallState');
{
    invalidateInstallCache();
    const state = probeInstallState();
    check('returns a valid InstallState',
        Object.values(InstallState).includes(state));
    // Second call must agree; a cache that returned something else would be
    // worse than no cache.
    check('is stable across calls', probeInstallState() === state);
    invalidateInstallCache();
    check('agrees with itself after a cache invalidation',
        probeInstallState() === state);

    // Cross-check the answer against the same facts, computed independently.
    const unitFound = UNIT_SEARCH_PATHS.some(p => GLib.file_test(p, GLib.FileTest.EXISTS));
    const binFound = GLib.find_program_in_path(USBEEHIVE_BINARY) !== null;
    check('matches classifyInstall on the live filesystem',
        state === classifyInstall(unitFound, binFound));
}

// --- What systemd said outlives the cache (261223-lin F15) ------------------

print('# refreshInstallStateAsync — a yes from systemd is remembered');
{
    // Independent of what is installed on this machine: no search path, and
    // a clock the test moves.
    const paths = UNIT_SEARCH_PATHS.splice(0);
    const realClock = GLib.get_monotonic_time;
    let now = 1000 * GLib.USEC_PER_SEC;
    GLib.get_monotonic_time = () => now;
    const expireCache = () => {
        now += 31 * GLib.USEC_PER_SEC;
    };
    // Lets systemd answer true, false or null (could not ask) at once.
    const answer = hasUnit => {
        const settled = [];
        refreshInstallStateAsync(state => settled.push(state), onAnswer => onAnswer(hasUnit));
        return settled;
    };
    const installed = () => probeInstallState() === InstallState.INSTALLED;
    try {
        invalidateInstallCache();
        check('no unit file and no answer: not INSTALLED', !installed());

        const yes = answer(true);
        check('a yes settles once, with INSTALLED',
            yes.length === 1 && yes[0] === InstallState.INSTALLED);
        check('after a yes: INSTALLED at once', installed());
        expireCache();
        check('after a yes: still INSTALLED when the cache has expired', installed());

        const unknown = answer(null);
        check('"could not ask" settles once, with the state as it was',
            unknown.length === 1 && unknown[0] === InstallState.INSTALLED);
        expireCache();
        check('"could not ask" does not forget the yes', installed());

        const no = answer(false);
        check('a no settles once, not INSTALLED',
            no.length === 1 && no[0] !== InstallState.INSTALLED);
        check('after a no: not INSTALLED', !installed());
        expireCache();
        check('after a no: not INSTALLED when the cache has expired', !installed());

        UNIT_SEARCH_PATHS.push(GLib.filename_from_uri(import.meta.url)[0]);
        expireCache();
        check('a unit file installed after a no is found', installed());
        UNIT_SEARCH_PATHS.splice(0);

        answer(true);
        invalidateInstallCache();
        check('invalidateInstallCache() forgets the yes', !installed());
        check('the callback is optional',
            refreshInstallStateAsync(null, onAnswer => onAnswer(true)) === undefined
            && installed());
    } finally {
        GLib.get_monotonic_time = realClock;
        UNIT_SEARCH_PATHS.splice(0, UNIT_SEARCH_PATHS.length, ...paths);
        invalidateInstallCache();
    }
}

// --- systemd coordinates ----------------------------------------------------

print('# systemd bus coordinates');
{
    check('bus name is org.freedesktop.systemd1',
        SYSTEMD_BUS_NAME === 'org.freedesktop.systemd1');
    check('object path is /org/freedesktop/systemd1',
        SYSTEMD_OBJECT_PATH === '/org/freedesktop/systemd1');
    check('manager interface is org.freedesktop.systemd1.Manager',
        SYSTEMD_MANAGER_IFACE === 'org.freedesktop.systemd1.Manager');
    check('the unit is usbeehived.service',
        USBEEHIVE_UNIT === 'usbeehived.service');
    check('the binary is usbeehived', USBEEHIVE_BINARY === 'usbeehived');
}

// --- Start paths over an injected transport (quick task 261207-f8w) ---------

print('# start paths over an injected transport');
{
    // A fake systemd manager. `script` maps a method name to `{reply}` or
    // `{error}`; every call is recorded with the shape it was given, and
    // answered synchronously — the code under test must not care whether
    // the reply arrives now or on a later main-loop turn.
    function fakeTransport(script) {
        const calls = [];
        const call = (method, params, replyType, onReply) => {
            calls.push({
                method,
                type: params ? params.get_type_string() : null,
                args: params ? params.deepUnpack() : null,
                replyType,
            });
            const step = script[method] ?? {error: `unscripted ${method}`};
            onReply(step.error ?? null, step.error ? null : step.reply);
        };
        return {calls, call};
    }

    function doneRecorder() {
        const rec = {count: 0, last: undefined};
        rec.fn = arg => {
            rec.count++;
            rec.last = arg;
        };
        return rec;
    }

    const methods = calls => calls.map(c => c.method).join(',');
    const JOB = ['/org/freedesktop/systemd1/job/1'];
    const CHANGED = [true, [['symlink',
        '/x/default.target.wants/usbeehived.service', '/x/usbeehived.service']]];

    // Fresh enable: files changed, so systemd must reload before the start.
    {
        const t = fakeTransport({
            EnableUnitFiles: {reply: CHANGED},
            Reload: {reply: []},
            StartUnit: {reply: JOB},
        });
        const done = doneRecorder();
        enableAndStartDaemonUnit(done.fn, t.call);
        check('fresh enable: EnableUnitFiles, Reload, StartUnit in that order',
            methods(t.calls) === 'EnableUnitFiles,Reload,StartUnit');
        check('fresh enable: EnableUnitFiles takes (asbb)',
            t.calls[0]?.type === '(asbb)');
        check('fresh enable: enables only usbeehived.service, persistent, unforced',
            JSON.stringify(t.calls[0]?.args) ===
                JSON.stringify([['usbeehived.service'], false, false]));
        check('fresh enable: StartUnit starts usbeehived.service in replace mode',
            JSON.stringify(t.calls[2]?.args) ===
                JSON.stringify(['usbeehived.service', 'replace']));
        check('fresh enable: reply types are (ba(sss)), () and (o)',
            t.calls.map(c => c.replyType).join(' ') === '(ba(sss)) () (o)');
        check('fresh enable: onDone fires exactly once, with null',
            done.count === 1 && done.last === null);
    }

    // Already enabled: nothing changed on disk, so no Reload.
    {
        const t = fakeTransport({
            EnableUnitFiles: {reply: [true, []]},
            StartUnit: {reply: JOB},
        });
        const done = doneRecorder();
        enableAndStartDaemonUnit(done.fn, t.call);
        check('already enabled: skips Reload',
            methods(t.calls) === 'EnableUnitFiles,StartUnit');
        check('already enabled: onDone fires exactly once, with null',
            done.count === 1 && done.last === null);
    }

    // No [Install] section: "enable at login" is impossible, so do not start.
    {
        const t = fakeTransport({
            EnableUnitFiles: {reply: [false, []]},
            StartUnit: {reply: JOB},
        });
        const done = doneRecorder();
        enableAndStartDaemonUnit(done.fn, t.call);
        check('no [Install] section: stops after EnableUnitFiles',
            methods(t.calls) === 'EnableUnitFiles');
        check('no [Install] section: reports NOT_ENABLEABLE once',
            done.count === 1 && done.last?.step === EnableStep.NOT_ENABLEABLE);
    }

    // Enable refused.
    {
        const t = fakeTransport({
            EnableUnitFiles: {error: 'Unit file usbeehived.service is masked.'},
            StartUnit: {reply: JOB},
        });
        const done = doneRecorder();
        enableAndStartDaemonUnit(done.fn, t.call);
        check('enable refused: stops after EnableUnitFiles',
            methods(t.calls) === 'EnableUnitFiles');
        check('enable refused: reports ENABLE once with the message verbatim',
            done.count === 1 && done.last?.step === EnableStep.ENABLE &&
            done.last?.message === 'Unit file usbeehived.service is masked.');
    }

    // Reload refused after files changed.
    {
        const t = fakeTransport({
            EnableUnitFiles: {reply: CHANGED},
            Reload: {error: 'Access denied'},
            StartUnit: {reply: JOB},
        });
        const done = doneRecorder();
        enableAndStartDaemonUnit(done.fn, t.call);
        check('reload refused: stops after Reload',
            methods(t.calls) === 'EnableUnitFiles,Reload');
        check('reload refused: reports RELOAD once',
            done.count === 1 && done.last?.step === EnableStep.RELOAD);
    }

    // Start refused after a successful enable.
    {
        const t = fakeTransport({
            EnableUnitFiles: {reply: CHANGED},
            Reload: {reply: []},
            StartUnit: {error: 'Unit usbeehived.service failed to load.'},
        });
        const done = doneRecorder();
        enableAndStartDaemonUnit(done.fn, t.call);
        check('start refused: the chain ends in StartUnit',
            t.calls.at(-1)?.method === 'StartUnit');
        check('start refused: reports START once with the message verbatim',
            done.count === 1 && done.last?.step === EnableStep.START &&
            done.last?.message === 'Unit usbeehived.service failed to load.');
    }

    // Start once: the prefs.js contract (null or a STRING).
    {
        const t = fakeTransport({StartUnit: {reply: JOB}});
        const done = doneRecorder();
        startDaemonUnit(done.fn, t.call);
        check('start once: calls StartUnit only',
            methods(t.calls) === 'StartUnit');
        check('start once: starts usbeehived.service in replace mode',
            JSON.stringify(t.calls[0]?.args) ===
                JSON.stringify(['usbeehived.service', 'replace']));
        check('start once: onDone fires exactly once, with null',
            done.count === 1 && done.last === null);
    }
    {
        const t = fakeTransport({StartUnit: {error: 'Unit usbeehived.service not found.'}});
        const done = doneRecorder();
        startDaemonUnit(done.fn, t.call);
        check('start once failure: onDone gets the error STRING, not an object',
            done.count === 1 &&
            done.last === 'Unit usbeehived.service not found.');
    }

    check('EnableStep is frozen', Object.isFrozen(EnableStep));
    check('EnableStep values are enable, not-enableable, reload, start',
        EnableStep.ENABLE === 'enable' &&
        EnableStep.NOT_ENABLEABLE === 'not-enableable' &&
        EnableStep.RELOAD === 'reload' &&
        EnableStep.START === 'start');
    check('EnableStep values are distinct',
        new Set(Object.values(EnableStep)).size === 4);

    const code = stripComments(readSource('usbee@bitcreed.us/src/service-probe.js'));
    check('calls EnableUnitFiles', code.includes("'EnableUnitFiles'"));
    check('calls Reload', code.includes("'Reload'"));
    check('packs EnableUnitFiles arguments as (asbb)', code.includes("'(asbb)'"));
    // T-f8w-01: runtime=false (persistent) and force=false (never overwrite
    // a conflicting symlink), built only from the module constant.
    check('enables [[USBEEHIVE_UNIT], false, false]',
        code.includes('[[USBEEHIVE_UNIT], false, false]'));
    // D-15 / T-f8w-04: no blocking D-Bus on the Shell main loop.
    check('never makes a synchronous D-Bus call', !code.includes('call_sync'));
}

// --- Structural guards over the D-Bus surface -------------------------------

print('# service-probe.js D-Bus surface');
{
    const src = readSource('usbee@bitcreed.us/src/service-probe.js');
    check('service-probe.js source is readable', src.length > 0);

    // The SESSION bus. `systemd --user` owns org.freedesktop.systemd1 there;
    // the system bus copy would need privileges USBee must never ask for.
    check('starts the unit on the SESSION bus',
        src.includes('Gio.DBus.session.call('));
    check('calls StartUnit', src.includes("'StartUnit'"));
    check("uses systemd's 'replace' job mode, as `systemctl start` does",
        src.includes("[USBEEHIVE_UNIT, 'replace']"));
    check('asks systemd GetUnitFileState for the authoritative answer',
        src.includes("'GetUnitFileState'"));
    check('treats FileNotFound as "no unit", not as an error',
        src.includes("'org.freedesktop.DBus.Error.FileNotFound'"));
    check('strips the GDBus prefix off remote errors before showing them',
        src.includes('Gio.DBusError.strip_remote_error('));

    // EGO PACK-05 / D-18. A start button implemented by forking `systemctl`
    // is the version reviewers reject; a D-Bus method call is not. Checked
    // against comment-stripped source — the module's header discusses both
    // at length precisely because it does neither.
    const code = stripComments(src);
    check('never spawns a subprocess',
        !code.includes('Gio.Subprocess') && !code.includes('spawn_'));
    check('never invokes systemctl as a command',
        !/systemctl/.test(code));
}

// --- Cross-process import contract ------------------------------------------

print('# service-probe.js cross-process contract');
{
    const src = readSource('usbee@bitcreed.us/src/service-probe.js');
    const specs = [...src.matchAll(/\bimport\b[^;'"]*?from\s*'([^']+)'/gs)]
        .map(m => m[1]);

    // prefs.js runs in a process where resource:///org/gnome/shell/... does
    // not resolve, and bare-gjs CI has no gnome-shell resources mapped at
    // all. gi:// is the only specifier that works in every one of the three
    // environments this module loads in.
    check('imports at least one module', specs.length > 0);
    check('imports only gi:// modules',
        specs.every(s => s.startsWith('gi://')));
    check('does not import gnome-shell resources',
        !stripComments(src).includes('resource:///'));
    // No gettext here — it needs one of the two process-specific import
    // paths. Every user-visible string about these results is composed by
    // the caller, in whichever process it lives.
    check('composes no translated strings', !/\b_\(/.test(stripComments(src)));
}

print('# the three install states reach every surface');
{
    const tile  = readSource('usbee@bitcreed.us/src/tile.js');
    const pop   = readSource('usbee@bitcreed.us/src/popover.js');
    const empty = readSource('usbee@bitcreed.us/src/empty-state.js');
    const prefs = readSource('usbee@bitcreed.us/prefs.js');

    check('tile.js routes the stopped daemon through probeInstallState',
        tile.includes('probeInstallState()'));
    check('tile.js branches on NOT_INSTALLED',
        tile.includes('case InstallState.NOT_INSTALLED:'));
    check('tile.js branches on SERVICE_MISSING',
        tile.includes('case InstallState.SERVICE_MISSING:'));
    check('tile.js no longer uses the old boolean probe',
        !tile.includes('isUsbeehiveServiceInstalled'));
    check('tile.js corrects the sync probe from systemd in the background',
        tile.includes('refreshInstallStateAsync()'));

    check('popover.js exports populateServiceNotSetUpState',
        pop.includes('export function populateServiceNotSetUpState('));
    check('empty-state.js builds the service-not-set-up item',
        empty.includes('export function buildServiceNotSetUpItem('));
    check('the service-not-set-up state does not re-suggest cargo install',
        empty.includes('buildCommandRow(SETUP_CMD)'));
    // Quick task 261207-f8w: one button became two — start for this session,
    // or start and enable at login.
    check('the installed-but-stopped state offers a Start once button',
        empty.includes("_('Start once')"));
    check('the installed-but-stopped state offers a Start and enable at login button',
        empty.includes("_('Start and enable at login')"));
    check('the single-button label is gone',
        !empty.includes("_('Start usbeehive daemon')"));
    check('empty-state.js takes the enable chain from service-probe.js',
        /import\s*\{[^}]*enableAndStartDaemonUnit[^}]*\}\s*from\s*'\.\/service-probe\.js'/
            .test(empty));
    check('the Start button reports D-Bus failures',
        empty.includes("_('Could not start the daemon: %s')"));
    check('the Start button watches for a daemon that starts then exits',
        empty.includes('START_WATCHDOG_MS'));

    check('prefs.js offers its own Start button',
        prefs.includes('startDaemonUnit('));
    check('prefs.js distinguishes all three install states',
        prefs.includes('case InstallState.INSTALLED:') &&
        prefs.includes('case InstallState.SERVICE_MISSING:'));
    check('prefs.js no longer says only "Start usbeehived daemon"',
        !prefs.includes("_('Start usbeehived daemon')"));
    check('prefs.js escapes systemd error text before an Adwaita subtitle',
        prefs.includes("_('Could not start usbeehived: %s')") &&
        prefs.includes('GLib.markup_escape_text(String(error), -1)'));
    // Adwaita subtitles parse Pango markup and EVERY command here chains
    // with `&&`, which Pango reads as an unterminated entity and refuses
    // outright — "Failed to set text ... escape ampersand as &amp;" in the
    // journal, and a row that renders wrong. Caught by opening the real
    // preferences window during 260910-myu; it had been broken for the
    // update-command row since that row was added.
    check('prefs.js markup-escapes the command it puts in a subtitle',
        prefs.includes('GLib.markup_escape_text(command, -1)'));
    check('prefs.js still copies the RAW command to the clipboard',
        prefs.includes('get_clipboard().set(command)'));
}

// --- Late replies in the preferences ----------------------------------------
//
// prefs.js loads in no test, so these look at its text, one function at a
// time: the same names occur in several.

print('# prefs.js drops a late reply about a daemon that has left');
{
    const code = stripComments(readSource('usbee@bitcreed.us/prefs.js'))
        .replace(/\s+/g, ' ');
    // From the first `start` to the first `end` after it; '' without both.
    const between = (text, start, end) => {
        const from = text.indexOf(start);
        const to = from < 0 ? -1 : text.indexOf(end, from + start.length);
        return to < 0 ? '' : text.slice(from + start.length, to);
    };
    // Whether `text` has `first`, and `second` somewhere after it.
    const inOrder = (text, first, second) => {
        const at = text.indexOf(first);
        return at >= 0 && text.indexOf(second, at + first.length) >= 0;
    };
    // The conditions of the `if (...) return;` that opens a callback body.
    const openingReturn = body =>
        (/^ if \(([^()]*)\) return;/.exec(body)?.[1] ?? '').split('||').map(c => c.trim());
    const differs = (conditions, name) => conditions.includes(`${name} !== ownerChanges`)
        || conditions.includes(`ownerChanges !== ${name}`);

    const setRunning = between(code, 'const setRunning = () => {', 'const applyStoppedState =');
    check('generation reply: the count is stored before the question',
        inOrder(setRunning, 'const asked = ownerChanges;', 'queryInterfaceGeneration('));
    const generationReply = openingReturn(between(
        between(setRunning, 'queryInterfaceGeneration(', '});'), 'generation => {', 'daemonRow.'));
    check('generation reply: dropped when the window is closed',
        generationReply.includes('!alive'));
    check('generation reply: dropped when no daemon is on the bus',
        generationReply.includes('!daemonOnBus'));
    check('generation reply: dropped when the daemon changed since the question',
        differs(generationReply, 'asked'));

    const ensureProxy = between(code, 'const ensureProxy = () => {', 'const busWatchId =');
    check('proxy reply: the count is stored before the construction',
        inOrder(ensureProxy, 'const started = ownerChanges;', 'new UsbeehiveVersionProxy('));
    const proxyReply = openingReturn(between(ensureProxy, '(p, error) => {', 'setRunning();'));
    check('proxy reply: dropped when the window is closed', proxyReply.includes('!alive'));
    check('proxy reply: dropped when no daemon is on the bus',
        proxyReply.includes('!daemonOnBus'));
    check('proxy reply: dropped when the daemon changed since the construction began',
        differs(proxyReply, 'started'));

    const setStopped = between(code, 'const setStopped = () => {', 'startButton.connect(');
    const installReply = between(setStopped, 'refreshInstallStateAsync(state => {', '});');
    check('install-state reply: applied only while no daemon is on the bus',
        /if \(!daemonOnBus\) (\{ )?applyStoppedState\(state\);/.test(installReply)
        && installReply.split('applyStoppedState(').length === 2);

    // The two handlers of the name watch, appeared first.
    const [, appeared = '', vanished = ''] =
        between(code, 'const busWatchId = Gio.bus_watch_name(', ' ); ').split('() => {');
    check('appeared: the count goes up before the proxy is built',
        inOrder(appeared, 'ownerChanges++;', 'ensureProxy();'));
    check('appeared: the daemon is noted before the proxy is built',
        inOrder(appeared, 'daemonOnBus = true;', 'ensureProxy();'));
    check('vanished: the count goes up before the row says "stopped"',
        inOrder(vanished, 'ownerChanges++;', 'setStopped();'));
    check('vanished: the daemon is noted as gone before the row says "stopped"',
        inOrder(vanished, 'daemonOnBus = false;', 'setStopped();'));
}

// --- Which interface generation does the object serve? ------------------------

print('# queryInterfaceGeneration');
{
    // Answers the one call at once with `res`; a GLib.Error or an Error is
    // thrown by call_finish, as the real one does.
    const ask = res => {
        const calls = [];
        const answers = [];
        const conn = {
            call(...args) {
                calls.push(args);
                args.at(-1)(this, res);
            },
            call_finish(r) {
                if (r instanceof Error)
                    throw r;
                return r;
            },
        };
        queryInterfaceGeneration(conn, 'org.usbeehive.Devices', '/org/usbeehive/Devices',
            generation => answers.push(generation));
        return {calls, answers};
    };
    const xml = (...names) => new GLib.Variant('(s)', [
        `<node>${names.map(n => `<interface name="${n}"/>`).join('')}</node>`]);

    const both = ask(xml('org.usbeehive.Devices12', 'org.usbeehive.Devices6'));
    check('generations 6 and 12 give 12, not the last in text order',
        both.answers.length === 1 && both.answers[0] === 12);
    const [name, path, iface, method, params, replyType, , timeout] = both.calls[0] ?? [];
    check('it asks the given object', both.calls.length === 1
        && name === 'org.usbeehive.Devices' && path === '/org/usbeehive/Devices');
    check('through Introspectable.Introspect',
        iface === 'org.freedesktop.DBus.Introspectable' && method === 'Introspect'
        && params === null && replyType?.dup_string() === '(s)');
    check('and gives up after 2 s', timeout === 2000);
    const none = ask(xml('org.freedesktop.DBus.Properties'));
    check('no such interface gives null', none.answers.length === 1 && none.answers[0] === null);
    const failed = ask(new Error('no reply'));
    check('a failed call gives null', failed.answers.length === 1 && failed.answers[0] === null);
}

// --- Summary ----------------------------------------------------------------
print('');
if (failures === 0)
    print('ALL TESTS PASSED');
else
    print(`${failures} ASSERTION(S) FAILED`);

System.exit(failures === 0 ? 0 : 1);
