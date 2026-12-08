// SPDX-License-Identifier: GPL-3.0-or-later
// tests/interface-sweep.test.js
//
// Permanent repo sweep against the previous usbeehive D-Bus interface
// generation (ROADMAP phase 5 success criterion 2). Every extension source
// and every test must name only the generation this build targets; a stray
// mention of the one before it means a fixture, a dual-interface branch or a
// stale comment survived a migration.
//
// Both interface names are COMPUTED from IFACE_GENERATION in
// daemon-status.js, so this file never holds either literal and cannot trip
// its own sweep. The next generation bump moves the sweep along with it.
//
// Runtime — plain GJS, NOT node:test. daemon-status.js imports nothing
// outside gi://, so it loads under bare gjs.
//
// Run from the repo root:
//     gjs -m tests/interface-sweep.test.js
// Exit status is non-zero if any assertion fails.

import System from 'system';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {IFACE_GENERATION, MIN_USBEEHIVE_VERSION} from
    '../usbee@bitcreed.us/src/daemon-status.js';

let failures = 0;
function check(name, cond) {
    if (cond) {
        print(`  ok   - ${name}`);
    } else {
        failures++;
        print(`  FAIL - ${name}`);
    }
}

const ROOT = GLib.get_current_dir();
const EXT_DIR = 'usbee@bitcreed.us';
const SWEPT_EXTENSIONS = ['.js', '.xml', '.json', '.css'];

// Read a repo-relative file as text; null when it cannot be read.
function readSource(relPath) {
    try {
        const [ok, raw] = GLib.file_get_contents(
            GLib.build_filenamev([ROOT, relPath]));
        return ok ? new TextDecoder().decode(raw) : null;
    } catch (e) {
        return null;
    }
}

// Collect repo-relative paths of regular files under relDir, recursively.
// With `filter`, keep only names it accepts.
function listFiles(relDir, filter = null) {
    const out = [];
    const dir = Gio.File.new_for_path(GLib.build_filenamev([ROOT, relDir]));
    const en = dir.enumerate_children('standard::name,standard::type',
        Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
    let info;
    while ((info = en.next_file(null)) !== null) {
        const name = info.get_name();
        const rel = `${relDir}/${name}`;
        const type = info.get_file_type();
        if (type === Gio.FileType.DIRECTORY)
            out.push(...listFiles(rel, filter));
        else if (type === Gio.FileType.REGULAR && (!filter || filter(name)))
            out.push(rel);
    }
    en.close(null);
    return out;
}

const previous = `Devices${IFACE_GENERATION - 1}`;
const current = `org.usbeehive.Devices${IFACE_GENERATION}`;

print('# interface generation is a sane integer');
check('IFACE_GENERATION is an integer above 1',
    Number.isInteger(IFACE_GENERATION) && IFACE_GENERATION > 1);

print('# no extension or test file names the previous generation');
const swept = [
    ...listFiles(EXT_DIR,
        name => SWEPT_EXTENSIONS.some(ext => name.endsWith(ext))),
    ...listFiles('tests'),
];
check('the sweep found the extension sources and the tests',
    swept.includes(`${EXT_DIR}/metadata.json`)
    && swept.includes(`${EXT_DIR}/src/dbus-client.js`)
    && swept.includes('tests/interface-sweep.test.js'));
for (const rel of swept.sort()) {
    const text = readSource(rel);
    check(`${rel} is readable and never names the previous generation`,
        text !== null && !text.includes(previous));
}

print('# the generation USBee targets is named where the interface lives');
for (const rel of [`${EXT_DIR}/src/dbus-client.js`, `${EXT_DIR}/dbus-iface.xml`,
    `${EXT_DIR}/prefs.js`]) {
    const text = readSource(rel);
    check(`${rel} names the current interface`,
        text !== null && text.includes(current));
}

print('# metadata.json describes the current interface and daemon floor');
let metadata = null;
try {
    metadata = JSON.parse(readSource(`${EXT_DIR}/metadata.json`));
} catch (e) {
    metadata = null;
}
check('metadata.json parses as JSON', metadata !== null);
const description = metadata?.description ?? '';
check('the description names the current interface',
    description.includes(current));
check('the description names the minimum daemon version',
    description.includes(`>= ${MIN_USBEEHIVE_VERSION}`));
// Tripwire against an accidental edit, not a version pin.
check('version-name still parses as semver',
    /^\d+\.\d+\.\d+$/.test(metadata?.['version-name'] ?? ''));
check('version is still a positive integer',
    Number.isInteger(metadata?.version) && metadata.version > 0);

if (failures > 0) {
    print(`\n${failures} assertion(s) failed`);
    System.exit(1);
}
print('\nall assertions passed');
