// SPDX-License-Identifier: GPL-3.0-or-later

import Gio from 'gi://Gio';

let _iconsPath = null;

export function initIcons(extensionPath) {
    _iconsPath = `${extensionPath}/icons`;
}

// Not in Adwaita on GNOME 46 (thunderbolt-symbolic), so shipped in icons/.
const BUNDLED_ICONS = new Set(['network-proxy-symbolic', 'thunderbolt-symbolic']);

// Case-sensitive on purpose: a mixed-case name renders as the missing-icon glyph.
const SYMBOLIC_ICON_RE = /^[a-z0-9][a-z0-9-]*-symbolic$/;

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

// Their daemon icons (`video-display`, `thunderbolt`) fail SYMBOLIC_ICON_RE.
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
