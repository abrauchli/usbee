// SPDX-License-Identifier: GPL-3.0-or-later
// src/label-table.js
//
// Devices6 `section.key` → gettext-wrapped display label, plus the typed
// value formatter, for the popover's generic property loop over a device
// entry's flattened sections (consumer spec section 8). The tiers that
// decide whether a key renders at all live in src/property-policy.js.
//
// The daemon publishes stable `section.key` strings and typed values
// (strings, numbers, booleans, arrays, dicts). USBee maps each key 1:1 to a
// translated label and each value to a display string here, so no caller
// ever parses a string or hands a non-string to `St.Label.text`.
//
// Forward-compat contract (WIRE-04, MIG-04): unknown keys MUST NOT throw and
// MUST NOT log an error — the label falls through to the raw key string and
// the value to its verbatim text, so a newer daemon Just Works visually
// until USBee ships a label update.

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {formatWatts} from './device-store.js';
import {formatRate} from './link-verdict.js';
import {formatTypedValue} from './property-policy.js';

// The label map is built lazily on first labelForKey() call. Module-load-time
// gettext evaluation throws "gettext can only be called from extensions"
// because GJS's #lookupExtension() walks the call stack and finds no
// Extension scope until enable() has executed. By the time popover.js
// reaches buildDeviceRow(), the Extension instance is live and gettext
// resolves correctly.
let _labelTable = null;

// Key → label thunk. The thunks defer every gettext call to first use (see
// the note above); deriving LABELLED_KEYS from the same array is what keeps
// the label set and src/property-policy.js's KNOWN_KEYS in step — a key
// labelled here but missing there would be tech-gated by accident.
//
// Each msgid is the v2.11.0 one for the same fact, so translators see no
// churn from the re-key. tests/property-policy.test.js parses each entry's
// quoted key followed by an arrow thunk with `[a-z0-9_.]+`, so keep every
// entry in that pair shape (and keep that shape out of comments).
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
    // The composite PD contract row's label: power.contract_mv and
    // power.requested_ma make up one row (Plan 05-06), so only one carries
    // the label.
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

    // The battery block on a Type-C port (Phase 6, CHG-01). The summary
    // row composes capacity, status and name, so only one key carries its
    // label, as power.contract_mv carries the composite PD row's.
    // Translators: the laptop battery's summary row, e.g. "80%, charging
    // (BAT0)".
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

    // Phase 7 keys (KIND-01, D-04, D-07, D-11).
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

// Every key this build can label. Compared against property-policy.js's
// KNOWN_KEYS by tests/property-policy.test.js.
export const LABELLED_KEYS = new Set(LABEL_SPECS.map(([key]) => key));

function buildLabelTable() {
    return new Map(LABEL_SPECS.map(([key, label]) => [key, label()]));
}

/**
 * Resolve a `section.key` to a translated display label.
 *
 * Unknown keys fall through to the raw key string — intentional
 * forward-compat behavior: the daemon may add keys in any release, and
 * USBee renders them legibly (if a little technically) in the technical
 * tier until a string-table update lands.
 *
 * @param {string} key  A Devices6 `section.key` string.
 * @returns {string}    The translated label, or `key` verbatim on miss.
 */
export function labelForKey(key) {
    if (_labelTable === null)
        _labelTable = buildLabelTable();
    return _labelTable.get(key) ?? key;
}

// Source token → caption, built lazily on first sourceCaption() call for the
// same reason as the label table. Validation (which tokens count, the
// Features gate, the D-07 exclusions) lives in src/property-policy.js
// `sourceTokenOf`; only the wording lives here.
let _sourceTable = null;

/**
 * The small caption shown after a detail value, naming where the value came
 * from (SRC-01, D-06). Display-only: never used for the tile, a notification
 * or sorting (D-07).
 *
 * @param {*} token  A token from src/property-policy.js `sourceTokenOf`.
 * @returns {?string}  The translated caption, or null for a non-string or
 *                     unknown token (SRC-02).
 */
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

// Number-valued keys whose unit is implicit in the key name. USBee owns
// user-facing presentation — the unit is appended here, not by the daemon.
const UNIT_BY_KEY = new Map([
    ['power.declared_max_ma', 'mA'],
]);

// Milliwatt keys, rendered through formatWatts(value / 1000).
const WATT_KEYS = new Set([
    'power.charger_max_mw',
    'cable.max_power_mw',
]);

// Mbit/s keys, rendered through formatRate. A zero rate formats as '' and
// falls through to the generic path, so the row never renders blank.
const RATE_KEYS = new Set([
    'link.functional_floor_mbps',
    'link.capable_speed_mbps',
    'network.adapter_max_mbps',
    'link.host_max_mbps',
    'link.cable_max_mbps',
    'link.rx_lane_speed_mbps',
    'link.tx_lane_speed_mbps',
]);

// Token-valued keys: every token comes from the design spec table named in
// the comment. Unknown tokens fall through verbatim — the interface's
// standing enum-extensibility convention means new tokens (including
// `unknown` and `reserved`) may appear without an interface bump.
//
// Deliberately NOT mapped: `kernel.quirks`. Those are kernel identifiers —
// translate the label, never the value.
let _valueTable = null;

function valueTable() {
    if (_valueTable === null) {
        _valueTable = new Map([
            // Design spec table 4.12.
            ['topology.connect_type', new Map([
                // Translators: a user-pluggable USB receptacle.
                ['hotplug',   _('hot-pluggable')],
                // Translators: a device soldered to the board — there is no
                // connector for the user to unplug.
                ['hardwired', _('built-in')],
                ['not_used',  _('not in use')],
            ])],
            // Design spec table 4.14.
            ['power.source', new Map([
                ['bus',  _('USB bus')],
                ['self', _('own supply')],
            ])],
            // Design spec table 4.19.
            ['typec.billboard_state', new Map([
                ['not_attempted',     _('not attempted')],
                ['successful',        _('active')],
                ['unsuccessful',      _('failed')],
                ['unspecified_error', _('error')],
            ])],
            // Design spec table 4.20.
            ['typec.billboard_failures', new Map([
                ['no_usb_pd',  _('no USB PD')],
                ['no_battery', _('not enough battery power')],
            ])],
            // Design spec table 4.15.
            ['typec.data_role', new Map([
                // Translators: this computer is the USB host on the port.
                ['host',   _('host')],
                // Translators: this computer is the USB device on the port.
                ['device', _('device')],
            ])],
            // Design spec table 4.17.
            ['typec.power_op_mode', new Map([
                ['default',            _('USB default power')],
                ['typec_1_5a',         _('1.5 A')],
                ['typec_3_0a',         _('3.0 A')],
                ['usb_power_delivery', _('USB Power Delivery')],
            ])],
            // Design spec table 4.18.
            ['typec.orientation', new Map([
                // Translators: USB-C plug orientation, CC1.
                ['normal',  _('normal')],
                // Translators: USB-C plug orientation, CC2 (flipped plug).
                ['reverse', _('reversed')],
            ])],
            // Design spec table 4.9.
            ['cable.type', new Map([
                // Translators: an active cable, with a re-driver or re-timer.
                ['active',  _('active')],
                ['passive', _('passive')],
            ])],
            // Design spec table 4.11.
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
            // Design spec table 4.26. `unknown` stays unmapped: the battery
            // block omits it (src/charging-policy.js).
            ['battery.status', new Map([
                ['charging',     _('charging')],
                ['discharging',  _('discharging')],
                ['not_charging', _('not charging')],
                // Translators: battery status, the battery is fully charged.
                ['full',         _('full')],
            ])],
            // Design spec table 4.27.
            ['battery.charge_behaviour', new Map([
                // Translators: battery charge behavior, the firmware decides.
                ['auto',                 _('automatic')],
                ['inhibit_charge',       _('charging inhibited')],
                ['inhibit_charge_awake', _('charging inhibited while awake')],
                ['force_discharge',      _('forced discharge')],
            ])],
            // Design spec table 4.28.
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
            // Design spec table 4.33. `unknown` stays unmapped: the
            // Ethernet block omits it (src/entry-kinds.js).
            ['network.duplex', new Map([
                // Translators: Ethernet duplex, follows a link rate, e.g.
                // "1000 Mb/s full duplex".
                ['full', _('full duplex')],
                ['half', _('half duplex')],
            ])],
            // Design spec table 4.34. Linux interface operstates; `unknown`
            // stays unmapped.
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
            // Design spec table 4.35. `read` and `unknown` stay unmapped: a
            // read mode shows as the live figures themselves.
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
            // Design spec table 4.37. D-11: the word is "class", never a
            // marketing generation name. `unknown` stays unmapped.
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

// Boolean keys whose `true` should read as prose, not a bare boolean. Lazy
// for the same gettext reason as the label map. A `false` never reaches
// this table from the popover: every USB entry carries link.bos_suppressed,
// so the property loop skips the row unless it is `true`
// (property-policy.js TRUE_ONLY_KEYS / shouldRenderPropertyValue).
let _flagValueTable = null;

function flagValueTable() {
    if (_flagValueTable === null) {
        _flagValueTable = new Map([
            // Translators: Row value for usb_bos_suppressed=true. The kernel
            // deliberately never reads this device's capability descriptor,
            // so what it can do is UNKNOWN — this must never be read as
            // "the device is slow" (BOS spec §5.2).
            ['link.bos_suppressed',
                _('unknown — the kernel skips this device\'s capability descriptor')],
        ]);
    }
    return _flagValueTable;
}

/**
 * Format a typed section value for display. Always returns a string, for
 * every value type a section can carry (RESEARCH Pitfall 4), in this order:
 *
 *   1. boolean `true` with flag prose
 *   2. a string through the key's token table (unknown tokens verbatim)
 *   3. an array of strings, each element through the token table, joined
 *   4. a number for a milliwatt key (formatWatts) or Mbit/s key (formatRate)
 *   5. otherwise formatTypedValue, with the key's unit for numbers
 *
 * @param {string} key  A Devices6 `section.key` string.
 * @param {*} value     The typed value from the section.
 * @returns {string}
 */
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
