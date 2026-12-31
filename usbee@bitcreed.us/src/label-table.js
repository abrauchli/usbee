// SPDX-License-Identifier: GPL-3.0-or-later
// Unknown keys and values show raw and never throw or log, so a newer daemon keeps working.

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {formatWatts} from './device-store.js';
import {formatRate} from './link-verdict.js';
import {formatTypedValue} from './property-policy.js';

// Built on first use: gettext at module load throws.
let _labelTable = null;

// Keys must match KNOWN_KEYS in property-policy.js. A test parses each entry: keep its shape, and
// keep it out of comments.
const LABEL_SPECS = [
    ['identity.serial',          () => _('Serial')],
    ['identity.mount',           () => _('Mount')],
    ['identity.drivers',         () => _('Drivers')],
    // Translators: the model name from the system's USB hardware database,
    // shown when it names the actual silicon (e.g. "RTS5411 Hub") more
    // usefully than the device's own product string.
    ['identity.product_db',      () => _('Identified as')],

    ['typec.data_role',          () => _('Data role')],
    ['typec.power_op_mode',      () => _('Power mode')],
    ['typec.pd_revision',        () => _('PD revision')],
    ['typec.orientation',        () => _('Plug orientation')],
    ['typec.billboard_state',    () => _('Alt mode')],
    ['typec.billboard_failures', () => _('Alt mode failure')],

    ['cable.speed',              () => _('Cable speed')],
    ['cable.current',            () => _('Cable max current')],
    ['cable.max_power_mw',       () => _('Cable max power')],
    ['cable.type',               () => _('Cable type')],
    ['cable.vendor',             () => _('Cable vendor')],

    ['topology.usb_device_id',   () => _('USB device')],
    ['topology.port_id',         () => _('Port')],
    ['topology.connect_type',    () => _('Connector')],

    ['power.charger_max_mw',     () => _('Charger max')],
    ['power.declared_max_ma',    () => _('Max bus power')],
    ['power.source',             () => _('Powered by')],
    // contract_mv and requested_ma share one row.
    ['power.contract_mv',        () => _('PD contract')],

    // Translators: USB SuperSpeed generation, e.g. "Gen 2x1". The only
    // key that distinguishes Gen 1x2 from Gen 2x1 — both aggregate to
    // 10 Gbps, so it cannot be computed from the link speed.
    ['link.capable_gen',         () => _('Generation')],
    // Translators: the slowest link rate at which the device's own vendor
    // declares it fully functional.
    ['link.functional_floor_mbps', () => _('Needs at least')],
    ['link.bos_suppressed',      () => _('Capability')],

    // Translators: a workaround the Linux kernel applies to this specific
    // device. The values are kernel identifiers and are NOT translated.
    ['kernel.quirks',            () => _('Kernel workaround')],

    // Translators: the laptop battery's summary row, e.g. "80%, charging (BAT0)".
    ['battery.capacity_pct',     () => _('Battery')],
    // Translators: the battery charge window set in firmware, e.g. "starts
    // at 75%, stops at 80%".
    ['battery.charge_end_threshold_pct', () => _('Charge thresholds')],
    // Translators: the kernel's battery charge behavior setting, e.g.
    // "automatic" or "charging inhibited".
    ['battery.charge_behaviour', () => _('Charge behavior')],
    // Translators: the battery's charging algorithm, e.g. "fast" or "long
    // life".
    ['battery.charge_type',      () => _('Charge type')],
    // Translators: whether the laptop's mains adapter is connected.
    ['battery.ac_online',        () => _('AC power')],

    // Translators: a network adapter's interface name, e.g. "enp0s20f0u1".
    ['network.ifname',           () => _('Interface')],
    // Translators: the fastest link rate the network adapter supports.
    ['network.adapter_max_mbps', () => _('Adapter maximum')],
    // Translators: the version of a monitor's EDID data block, e.g. "1.4".
    ['display.edid_version',     () => _('EDID version')],
    // Translators: the fastest data rate the computer's own port supports.
    ['link.host_max_mbps',       () => _('Host maximum')],
    // Translators: the fastest data rate the cable supports.
    ['link.cable_max_mbps',      () => _('Cable maximum')],
    // Translators: the kernel's address of a Thunderbolt router in the
    // chain, a technical identifier.
    ['topology.tb_route',        () => _('Thunderbolt route')],
    // Translators: how many Thunderbolt routers deep the device sits.
    ['topology.tb_depth',        () => _('Thunderbolt depth')],
    // Translators: how many lanes of the USB-C port carry DisplayPort.
    ['typec.dp_lanes',           () => _('DisplayPort lanes')],
    // Translators: the DisplayPort alt mode pin assignment letter, e.g. "C".
    ['typec.dp_pin_assignment',  () => _('DisplayPort pin assignment')],
    // Translators: number of receive lanes of a Thunderbolt link.
    ['link.rx_lanes',            () => _('Receive lanes')],
    // Translators: number of transmit lanes of a Thunderbolt link.
    ['link.tx_lanes',            () => _('Transmit lanes')],
    // Translators: the data rate of one receive lane.
    ['link.rx_lane_speed_mbps',  () => _('Receive lane speed')],
    // Translators: the data rate of one transmit lane.
    ['link.tx_lane_speed_mbps',  () => _('Transmit lane speed')],
    // Translators: whether the link is a direct computer-to-computer
    // Thunderbolt connection.
    ['link.xdomain',             () => _('Host-to-host link')],
    // Translators: whether the Thunderbolt device has been authorized to
    // connect.
    ['link.authorized',          () => _('Authorized')],
    // Translators: row label; how many over-current events the device's hub
    // port reported since the device was connected.
    ['kernel.over_current_count', () => _('Over-current events')],
];

function buildLabelTable() {
    return new Map(LABEL_SPECS.map(([key, label]) => [key, label()]));
}

export function labelForKey(key) {
    if (_labelTable === null)
        _labelTable = buildLabelTable();
    return _labelTable.get(key) ?? key;
}

let _sourceTable = null;

/** Display only: never drives the tile, a notification or sorting. */
export function sourceCaption(token) {
    if (_sourceTable === null) {
        _sourceTable = new Map([
            // Translators: a small caption after a value naming where the
            // value came from: the cable's e-marker chip claims this rating;
            // nothing measured it.
            ['emarker_claim', _('e-marker claim')],
            // Translators: a small caption after a value naming where the
            // value came from: the charger advertises this; nothing measured it.
            ['charger_claim', _('charger claim')],
            // Translators: a small caption after a value naming where the
            // value came from: the two ends agreed on this value.
            ['negotiated', _('negotiated')],
            // Translators: a small caption after a value naming where the
            // value came from: the system measured this value.
            ['measured', _('measured')],
            // Translators: a small caption after a value naming where the
            // value came from: the device's own USB descriptor declares it.
            ['descriptor', _('from descriptor')],
            // Translators: a small caption after a value naming where the
            // value came from: the system's hardware database.
            ['database', _('from database')],
            // Translators: a small caption after a value naming where the
            // value came from: the Linux kernel reports it.
            ['kernel', _('from kernel')],
        ]);
    }
    return typeof token === 'string' ? _sourceTable.get(token) ?? null : null;
}

const UNIT_BY_KEY = new Map([
    ['power.declared_max_ma', 'mA'],
]);

const WATT_KEYS = new Set([
    'power.charger_max_mw',
    'cable.max_power_mw',
]);

// A zero rate formats as '' and falls through, so no row renders blank.
const RATE_KEYS = new Set([
    'link.functional_floor_mbps',
    'link.capable_speed_mbps',
    'network.adapter_max_mbps',
    'link.host_max_mbps',
    'link.cable_max_mbps',
    'link.rx_lane_speed_mbps',
    'link.tx_lane_speed_mbps',
]);

// `kernel.quirks` is deliberately unmapped: kernel identifiers.
let _valueTable = null;

function valueTable() {
    if (_valueTable === null) {
        _valueTable = new Map([
            ['topology.connect_type', new Map([
                // Translators: a user-pluggable USB receptacle.
                ['hotplug',   _('hot-pluggable')],
                // Translators: a device soldered to the board — there is no
                // connector for the user to unplug.
                ['hardwired', _('built-in')],
                ['not_used',  _('not in use')],
            ])],
            ['power.source', new Map([
                ['bus',  _('USB bus')],
                ['self', _('own supply')],
            ])],
            ['typec.billboard_state', new Map([
                ['not_attempted',     _('not attempted')],
                ['successful',        _('active')],
                ['unsuccessful',      _('failed')],
                ['unspecified_error', _('error')],
            ])],
            ['typec.billboard_failures', new Map([
                ['no_usb_pd',  _('no USB PD')],
                ['no_battery', _('not enough battery power')],
            ])],
            ['typec.data_role', new Map([
                // Translators: this computer is the USB host on the port.
                ['host',   _('host')],
                // Translators: this computer is the USB device on the port.
                ['device', _('device')],
            ])],
            ['typec.power_op_mode', new Map([
                ['default',            _('USB default power')],
                ['typec_1_5a',         _('1.5 A')],
                ['typec_3_0a',         _('3.0 A')],
                ['usb_power_delivery', _('USB Power Delivery')],
            ])],
            ['typec.orientation', new Map([
                // Translators: USB-C plug orientation, CC1.
                ['normal',  _('normal')],
                // Translators: USB-C plug orientation, CC2 (flipped plug).
                ['reverse', _('reversed')],
            ])],
            ['cable.type', new Map([
                // Translators: an active cable, with a re-driver or re-timer.
                ['active',  _('active')],
                ['passive', _('passive')],
            ])],
            ['cable.current', new Map([
                ['usb_default', _('USB default')],
                ['three_amp',   _('3 A')],
                ['five_amp',    _('5 A')],
            ])],
            // Design spec table 4.10. Translators: USB-IF speed names,
            // normally left as they are.
            ['cable.speed', new Map([
                ['usb2_0',      _('USB 2.0')],
                ['usb3_2_gen1', _('USB 3.2 Gen 1')],
                ['usb3_2_gen2', _('USB 3.2 Gen 2')],
                ['usb4_gen3',   _('USB4 Gen 3')],
                ['usb4_gen4',   _('USB4 Gen 4')],
            ])],
            // Design spec table 4.22. Translators: USB SuperSpeed generation
            // and lane count, normally left as they are.
            ['link.capable_gen', new Map([
                ['gen1x1', _('Gen 1x1')],
                ['gen1x2', _('Gen 1x2')],
                ['gen2x1', _('Gen 2x1')],
                ['gen2x2', _('Gen 2x2')],
                ['gen3x1', _('Gen 3x1')],
                ['gen3x2', _('Gen 3x2')],
            ])],
            ['battery.status', new Map([
                ['charging',     _('charging')],
                ['discharging',  _('discharging')],
                ['not_charging', _('not charging')],
                // Translators: battery status, the battery is fully charged.
                ['full',         _('full')],
            ])],
            ['battery.charge_behaviour', new Map([
                // Translators: battery charge behavior, the firmware decides.
                ['auto',                 _('automatic')],
                ['inhibit_charge',       _('charging inhibited')],
                ['inhibit_charge_awake', _('charging inhibited while awake')],
                ['force_discharge',      _('forced discharge')],
            ])],
            ['battery.charge_type', new Map([
                ['trickle',   _('trickle')],
                ['fast',      _('fast')],
                // Translators: battery charge type, the normal charging
                // algorithm (neither fast nor trickle).
                ['standard',  _('standard')],
                ['adaptive',  _('adaptive')],
                ['custom',    _('custom')],
                ['long_life', _('long life')],
                // Translators: battery charge type, the battery is bypassed
                // and the laptop runs from the adapter.
                ['bypass',    _('bypass')],
            ])],
            ['network.duplex', new Map([
                // Translators: Ethernet duplex, follows a link rate, e.g.
                // "1000 Mb/s full duplex".
                ['full', _('full duplex')],
                ['half', _('half duplex')],
            ])],
            ['network.operstate', new Map([
                // Translators: network interface state, it carries traffic.
                ['up',               _('up')],
                // Translators: network interface state, it carries none.
                ['down',             _('down')],
                // Translators: network interface state, waiting for an
                // external event such as authentication.
                ['dormant',          _('dormant')],
                // Translators: network interface state, the device below it
                // is down.
                ['lower_layer_down', _('lower layer down')],
                ['not_present',      _('not present')],
                // Translators: network interface state, in a test mode.
                ['testing',          _('testing')],
            ])],
            // Design spec table 4.36. Translators: display connector names,
            // normally left as they are.
            ['display.connector_type', new Map([
                ['displayport', _('DisplayPort')],
                // Translators: the internal laptop panel's connector.
                ['edp',         _('Embedded DisplayPort')],
                ['hdmi_a',      _('HDMI')],
                ['hdmi_b',      _('HDMI type B')],
                ['dvi_d',       _('DVI-D')],
                ['dvi_i',       _('DVI-I')],
                ['vga',         _('VGA')],
                ['usb',         _('USB')],
            ])],
            ['display.live_mode_status', new Map([
                // Translators: the monitor's current mode could not be read
                // because usbeehive was built without DRM support.
                ['feature_disabled', _('not read: this usbeehive build has no DRM support')],
                // Translators: the monitor's current mode could not be read
                // because the display device refused access.
                ['not_permitted',    _('not read: no access to the display device')],
                // Translators: a monitor is plugged in but nothing is shown
                // on it.
                ['not_driven',       _('connected, not in use')],
                // Translators: the data came from a recorded system tree, so
                // the live mode was never read.
                ['not_live',         _('not read from live hardware')],
            ])],
            // Say "class", never a marketing generation name.
            ['link.tb_class', new Map([
                // Translators: original Thunderbolt and Thunderbolt 2 routers.
                ['legacy',     _('legacy class')],
                ['gen2_class', _('Gen 2 class, 10 Gb/s per lane')],
                ['gen3_class', _('Gen 3 class, 20 Gb/s per lane')],
                ['gen4_class', _('Gen 4 class, 40 Gb/s per lane')],
            ])],
        ]);
    }
    return _valueTable;
}

let _flagValueTable = null;

function flagValueTable() {
    if (_flagValueTable === null) {
        _flagValueTable = new Map([
            // Translators: Row value for usb_bos_suppressed=true. The kernel deliberately never
            // reads this device's capability descriptor, so what it can do is unknown; never word
            // it as "the device is slow".
            ['link.bos_suppressed',
                _('unknown — the kernel skips this device\'s capability descriptor')],
        ]);
    }
    return _flagValueTable;
}

export function formatValueForKey(key, value) {
    if (value === true) {
        const prose = flagValueTable().get(key);
        if (prose !== undefined)
            return prose;
    }

    const tokens = valueTable().get(key);
    if (typeof value === 'string')
        return tokens?.get(value) ?? value;

    // Translators: separator between the items of a list value, e.g. two
    // driver names.
    const separator = _(', ');
    if (Array.isArray(value) && value.length > 0
        && value.every(v => typeof v === 'string'))
        return value.map(v => tokens?.get(v) ?? v).join(separator);

    if (typeof value === 'number' && Number.isFinite(value)) {
        if (WATT_KEYS.has(key) && value >= 0)
            return formatWatts(value / 1000);
        if (RATE_KEYS.has(key)) {
            const rate = formatRate(value);
            if (rate !== '')
                return rate;
        }
    }

    return formatTypedValue(value, UNIT_BY_KEY.get(key) ?? null, separator);
}
