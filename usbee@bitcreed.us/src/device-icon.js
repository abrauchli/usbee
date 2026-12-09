// SPDX-License-Identifier: GPL-3.0-or-later
// src/device-icon.js
//
// device_class → symbolic icon mapping helper.
// Keeps the icon switch table out of popover.js (per ROADMAP Phase 3
// Implementation Scope: "src/device-icon.js — class → symbolic-icon
// mapping helper; keeps popover.js free of the icon switch").
//
// The class token comes from the daemon's `identity.device_class` key
// (design spec table 4.3), read from the entry's `sections`. There is no
// keyword or headline scan: daemon-side classification is the source of
// truth, and forward-compat is owned by Map.get(): an unknown token, or an
// entry without an identity section, falls through to the generic USB icon
// (WIRE-04).
//
// Resolution chain (04-01-ICON-AUDIT.md, Phase 7 D-14):
//   1. Daemon-supplied device.icon — trusted only if it passes T-03-01.
//   2. Type-C port shortcut — a port entry carries no device class.
//   2b. Category lookup (CATEGORY_ICON) for monitors and Thunderbolt
//      entries, which carry no device class either.
//   3. identity.device_class token lookup (DEVICE_CLASS_ICON).
//   4. Default fallback: drive-removable-media-symbolic.

import Gio from 'gi://Gio';

// Set by initIcons() from extension.js enable() so bundled SVGs resolve to
// an absolute path. Null until the extension enables (unit-test contexts only).
let _iconsPath = null;

/** Register the extension icon directory once on enable(). */
export function initIcons(extensionPath) {
    _iconsPath = `${extensionPath}/icons`;
}

// Icons shipped in icons/ that are not present in the system Adwaita theme.
// iconForDevice() returns a Gio.FileIcon for these so St.Icon renders them
// without a theme lookup; popover.js uses .gicon instead of .icon_name.
// thunderbolt-symbolic is not in the GNOME 46 Adwaita theme (07-RESEARCH.md
// A1), so it ships here too.
const BUNDLED_ICONS = new Set(['network-proxy-symbolic', 'thunderbolt-symbolic']);

// T-03-01 mitigation: accept daemon-supplied icon names only if they match
// the GNOME symbolic icon pattern — ASCII lowercase/digit words joined by
// hyphens, ending in -symbolic. Rejects absolute paths, shell metacharacters,
// non-symbolic names, AND mixed-case names (WR-02): the GNOME icon naming
// spec requires lowercase ASCII; mixed-case names like "Audio-Card-Symbolic"
// would silently render as the missing-icon glyph if accepted. The regex is
// strictly case-sensitive — no /i flag — so it enforces what the character
// class already documents. Even a bypass would only produce a missing-icon
// glyph: St.Icon.icon_name is a theme name lookup, not a filesystem path.
const SYMBOLIC_ICON_RE = /^[a-z0-9][a-z0-9-]*-symbolic$/;

// DEVICE_CLASS_ICON covers all 19 device class tokens of design spec table
// 4.3. Icon names verified against /usr/share/icons/Adwaita/symbolic/ in
// 04-01-ICON-AUDIT.md.
//
// Order follows table 4.3: input devices first, storage/display next, then
// specialty categories. 'unknown' is last; it is the daemon's explicit
// "cannot classify" token. Type-C port entries omit the key entirely and are
// handled by the category shortcut in iconForDevice, not by this table.
const DEVICE_CLASS_ICON = new Map([
    ['keyboard',          'input-keyboard-symbolic'],
    ['mouse',             'input-mouse-symbolic'],
    ['input_tablet',      'input-tablet-symbolic'],
    ['gamepad',           'input-gaming-symbolic'],
    ['storage',           'media-removable-symbolic'],
    ['display',           'video-display-symbolic'],
    ['audio',             'audio-card-symbolic'],
    ['camera',            'camera-web-symbolic'],
    ['video_capture',     'camera-video-symbolic'],
    ['printer',           'printer-symbolic'],
    ['phone',             'phone-symbolic'],
    ['hub',               'network-proxy-symbolic'],
    ['network_wired',     'network-wired-symbolic'],
    ['network_wireless',  'network-wireless-symbolic'],
    ['security_key',      'auth-fingerprint-symbolic'],
    ['smartcard_reader',  'auth-smartcard-symbolic'],
    ['bluetooth',         'bluetooth-symbolic'],
    ['serial',            'utilities-terminal-symbolic'],
    ['unknown',           'drive-removable-media-symbolic'],
]);

// Category -> icon for the Phase 7 entry kinds (D-14). These entries carry
// no `identity.device_class`, and their daemon icons (`video-display`,
// `thunderbolt`) fail SYMBOLIC_ICON_RE, so without this map they would fall
// through to the generic drive icon. A Thunderbolt peer is another
// computer joined host to host.
const CATEGORY_ICON = new Map([
    ['display',            'video-display-symbolic'],
    ['thunderbolt_device', 'thunderbolt-symbolic'],
    ['thunderbolt_peer',   'computer-symbolic'],
]);

// An icon name as St.Icon takes it: a Gio.FileIcon under icons/ for a
// bundled icon once initIcons() has run (St renders it via .gicon without a
// theme lookup), else the theme name.
function resolveIcon(name) {
    if (_iconsPath && BUNDLED_ICONS.has(name))
        return Gio.icon_new_for_string(`${_iconsPath}/${name}.svg`);
    return name;
}

/**
 * Derive the symbolic icon name for a device row (UI-04 / DISP-02).
 *
 * Resolution chain (04-01-ICON-AUDIT.md, Phase 7 D-14):
 *   1. Daemon-supplied device.icon — trusted only if it passes T-03-01.
 *   2. Type-C port shortcut — a port entry carries no device class.
 *   2b. Category lookup: a monitor gives video-display-symbolic, a
 *      Thunderbolt router the bundled thunderbolt-symbolic, a Thunderbolt
 *      peer computer-symbolic.
 *   3. identity.device_class token lookup (WIRE-04: unknown tokens fall
 *      through).
 *   4. Default fallback: drive-removable-media-symbolic.
 *
 * @param {object} device           Unpacked store entry (src/wire-unpack.js).
 * @param {string} device.icon      Daemon-supplied icon name (may be empty).
 * @param {string} device.category  Category token, design spec table 4.1.
 * @param {object} device.sections  Keyed sections; the class token is
 *   `sections.identity.device_class` (table 4.3) and may be absent.
 * @returns {string|Gio.Icon}       A GNOME symbolic icon theme name, or a
 *   Gio.Icon for an icon bundled in icons/ once initIcons() has run.
 */
export function iconForDevice(device) {
    // 1. Daemon-supplied icon — trust only if it passes T-03-01.
    if (device.icon && SYMBOLIC_ICON_RE.test(device.icon))
        return device.icon;

    // 2. Type-C port shortcut — a port entry carries no device class.
    if (device.category === 'typec_port')
        return 'drive-removable-media-symbolic';

    // 2b. Category lookup for the kinds without a device class (D-14).
    const fromCategory = CATEGORY_ICON.get(device.category);
    if (fromCategory)
        return resolveIcon(fromCategory);

    // 3. Class token lookup (WIRE-04: unknown tokens fall through).
    const fromClass = DEVICE_CLASS_ICON.get(device.sections?.identity?.device_class);
    if (fromClass)
        return resolveIcon(fromClass);

    // 4. Default fallback — generic USB icon.
    return 'drive-removable-media-symbolic';
}
