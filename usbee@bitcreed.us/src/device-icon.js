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

// Null until enable() calls initIcons() (unit tests only).
let _iconsPath = null;

export function initIcons(extensionPath) {
    _iconsPath = `${extensionPath}/icons`;
}

// Icons not in the system Adwaita theme (thunderbolt-symbolic is missing in GNOME 46), shipped in
// icons/ and loaded as Gio.FileIcon.
const BUNDLED_ICONS = new Set(['network-proxy-symbolic', 'thunderbolt-symbolic']);

// Daemon-supplied names must match the GNOME symbolic pattern. Case-sensitive on purpose: a
// mixed-case name would render as the missing-icon glyph.
const SYMBOLIC_ICON_RE = /^[a-z0-9][a-z0-9-]*-symbolic$/;

// All device class tokens of usbeehive design spec table 4.3, in table order. Type-C ports have no
// class and are handled by category.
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

// These kinds carry no device class, and their daemon icons (`video-display`, `thunderbolt`) fail
// SYMBOLIC_ICON_RE.
const CATEGORY_ICON = new Map([
    ['display',            'video-display-symbolic'],
    ['thunderbolt_device', 'thunderbolt-symbolic'],
    ['thunderbolt_peer',   'computer-symbolic'],
]);

function resolveIcon(name) {
    if (_iconsPath && BUNDLED_ICONS.has(name))
        return Gio.icon_new_for_string(`${_iconsPath}/${name}.svg`);
    return name;
}

export function iconForDevice(device) {
    if (device.icon && SYMBOLIC_ICON_RE.test(device.icon))
        return device.icon;

    if (device.category === 'typec_port')
        return 'drive-removable-media-symbolic';

    const fromCategory = CATEGORY_ICON.get(device.category);
    if (fromCategory)
        return resolveIcon(fromCategory);

    const fromClass = DEVICE_CLASS_ICON.get(device.sections?.identity?.device_class);
    if (fromClass)
        return resolveIcon(fromClass);

    return 'drive-removable-media-symbolic';
}
