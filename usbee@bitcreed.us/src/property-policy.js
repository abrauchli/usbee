// SPDX-License-Identifier: GPL-3.0-or-later
// Rendering tier per `section.key`: hidden, dedicated (own widget), tech (toggle, includes unknown
// keys) or default.
// Unknown keys never throw or log. Zero imports, so bare gjs tests it.

/** Never rendered: opaque ids, facts shown elsewhere, unread keys. */
export const HIDDEN_KEYS = new Set([
    'identity.container_id',
    'link.capable_rx_lanes',
    'link.capable_tx_lanes',
    'topology.peer_port_id',
    'topology.peer_port_state',
    'topology.parent_id',
    'topology.hub_depth_raw',
]);

export const DEDICATED_KEYS = new Set([
    'identity.vendor',
    'identity.product',
    'identity.vendor_id',
    'identity.product_id',
    'identity.driver',
    'identity.device_class',
    'identity.device_subclass',
    'typec.port_number',
    'link.speed_mbps',
    'link.usb_version',
    'power.requested_mw',
    'power.sourcing_mw',
    'power.contract_mw',
    'power.role',
    'power.pdos',
    'power.contract_mv',
    'power.requested_ma',
    'trust.flags',
    'trust.state',
    'typec.dp_active',
    'typec.tb_active',
    'typec.usb4_active',
    'link.capable_speed_mbps',
    'topology.hub_ports_total',
    'topology.hub_ports_used',
    'topology.hub_power_budget_ma',
    'topology.hub_power_committed_ma',
    'typec.billboard_altmodes',
    'topology.via',
    'topology.hub_depth_external',
    // Unlisted keys would print raw, even with the feature off.
    'battery.name',
    'battery.status',
    'battery.capacity_pct',
    'battery.charge_end_threshold_pct',
    'battery.charge_start_threshold_pct',
    'battery.charge_behaviour',
    'battery.charge_type',
    'battery.ac_online',
    // Listed only so it never prints raw.
    'power.contract_trusted',
    'network.speed_mbps',
    'network.duplex',
    'network.carrier',
    'network.operstate',
    'network.rx_errors_count',
    'network.tx_errors_count',
    'display.connector',
    'display.connector_type',
    'display.pnp_id',
    'display.max_width_px',
    'display.max_height_px',
    'display.max_refresh_hz',
    'display.live_width_px',
    'display.live_height_px',
    'display.live_refresh_hz',
    'display.live_mode_status',
    'link.tb_generation',
    'link.tb_class',
]);

export const GATED_KEYS = new Set([
    'identity.serial',
    'identity.drivers',
    'identity.product_db',
    'typec.data_role',
    'typec.power_op_mode',
    'typec.pd_revision',
    'typec.orientation',
    'cable.current',
    'cable.type',
    'link.capable_gen',
    'link.functional_floor_mbps',
    'link.bos_suppressed',
    'typec.billboard_state',
    'typec.billboard_failures',
    'topology.port_id',
    'topology.connect_type',
    'power.source',
    'kernel.quirks',
    'network.ifname',
    'network.adapter_max_mbps',
    'display.edid_version',
    'topology.tb_route',
    'topology.tb_depth',
    'link.rx_lanes',
    'link.tx_lanes',
    'link.rx_lane_speed_mbps',
    'link.tx_lane_speed_mbps',
    'link.xdomain',
    'link.authorized',
    'typec.dp_pin_assignment',
]);

/** Must stay in step with label-table.js (tested). */
export const KNOWN_KEYS = new Set([
    'identity.mount',
    'cable.speed',
    'cable.max_power_mw',
    'cable.vendor',
    'topology.usb_device_id',
    'power.charger_max_mw',
    'power.declared_max_ma',
    'link.host_max_mbps',
    'link.cable_max_mbps',
    'typec.dp_lanes',
    'kernel.over_current_count',
    ...GATED_KEYS,
    ...DEDICATED_KEYS,
    ...HIDDEN_KEYS,
]);

export function propertyTier(key) {
    if (HIDDEN_KEYS.has(key)) return 'hidden';
    if (DEDICATED_KEYS.has(key)) return 'dedicated';
    if (GATED_KEYS.has(key)) return 'tech';
    if (!KNOWN_KEYS.has(key)) return 'tech';
    return 'default';
}

/** Nearly every device reports a zero count. */
export const ZERO_IS_TECH_KEYS = new Set(['kernel.over_current_count']);

export function propertyTierFor(key, value) {
    const tier = propertyTier(key);
    if (tier === 'default' && ZERO_IS_TECH_KEYS.has(key) && value === 0)
        return 'tech';
    return tier;
}

export function shouldRenderProperty(key, showTech) {
    const tier = propertyTier(key);
    if (tier === 'hidden' || tier === 'dedicated') return false;
    if (tier === 'tech') return showTech === true;
    return true;
}

/** A `false` row would read as "no capability". */
export const TRUE_ONLY_KEYS = new Set([
    'link.bos_suppressed',
]);

export function shouldRenderPropertyValue(key, value) {
    return !TRUE_ONLY_KEYS.has(key) || value === true;
}

export const SOURCE_TOKENS = new Set([
    'emarker_claim',
    'charger_claim',
    'negotiated',
    'measured',
    'descriptor',
    'database',
    'kernel',
]);

// USBee or kernel structure, not a claimed or measured value.
const NO_CAPTION_SECTIONS = new Set(['typec', 'topology', 'trust', 'verdicts']);

/** null for mixed provenance. */
export function sourceTokenOf(sources, keys, enabled) {
    if (enabled !== true)
        return null;
    if (sources === null || typeof sources !== 'object' || Array.isArray(sources))
        return null;
    let list;
    if (typeof keys === 'string')
        list = [keys];
    else if (Array.isArray(keys))
        list = keys;
    else
        return null;

    let token = null;
    for (const key of list) {
        if (typeof key !== 'string')
            continue;
        const dot = key.indexOf('.');
        if (NO_CAPTION_SECTIONS.has(dot < 0 ? key : key.slice(0, dot)))
            return null;
        if (!Object.hasOwn(sources, key))
            continue;
        const value = sources[key];
        if (typeof value !== 'string' || !SOURCE_TOKENS.has(value))
            return null;
        if (token !== null && value !== token)
            return null;
        token = value;
    }
    return token;
}

/** Keeps anything but a string from `St.Label.text`. */
export function formatTypedValue(value, unit = null, separator = ', ') {
    if (value === undefined || value === null)
        return '';
    switch (typeof value) {
    case 'string':
        return value;
    case 'number':
        return unit && Number.isFinite(value) ? `${value} ${unit}` : String(value);
    case 'bigint':
        return unit ? `${value} ${unit}` : String(value);
    case 'boolean':
        return value ? 'true' : 'false';
    case 'object':
        if (Array.isArray(value) && value.every(isPrimitive))
            return value.map(v => formatTypedValue(v)).join(separator);
        return safeJson(value);
    default:
        return String(value);
    }
}

function isPrimitive(v) {
    return v === null || v === undefined
        || ['string', 'number', 'bigint', 'boolean'].includes(typeof v);
}

function safeJson(value) {
    const seen = new WeakSet();
    try {
        const text = JSON.stringify(value, (_k, v) => {
            if (typeof v === 'bigint')
                return v.toString();
            if (typeof v === 'object' && v !== null) {
                if (seen.has(v))
                    return '[cycle]';
                seen.add(v);
            }
            return v;
        });
        return text ?? '';
    } catch {
        try {
            return String(value);
        } catch {
            return '';
        }
    }
}
