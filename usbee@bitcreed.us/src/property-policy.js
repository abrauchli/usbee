// SPDX-License-Identifier: GPL-3.0-or-later
// src/property-policy.js
//
// The rendering tier of every Devices6 `section.key` the daemon may publish
// in a device entry's sections (consumer spec section 8). One table, four
// tiers, consulted by src/popover.js's generic property loop over the
// flattened sections and mirrored in the `show-technical-details` schema
// description. The `verdicts` and `sources` sections are not rows and never
// reach this table. The tokens of the `sources` section are validated here
// too (sourceTokenOf, SRC-01/SRC-02); their caption wording is not.
//
// THIS MODULE MUST HAVE ZERO IMPORTS — same contract as src/daemon-status.js.
// It carries no user-visible strings (labels live in src/label-table.js), so
// it needs no gettext, and staying import-free is what lets bare-gjs CI
// unit-test the containment policy and the typed value formatter directly
// (tests/property-policy.test.js).
//
// ── The tiers ────────────────────────────────────────────────────────────
//   hidden     — never a row at any setting. Wire-only keys with no user
//                meaning; still reachable through the daemon's SnapshotJson.
//   dedicated  — never a *bare* row: a purpose-built widget or caption owns
//                the key (device header, Link row, transport pills, PD
//                contract row, trust row, hub rows, alt-mode row).
//   tech       — rendered only when `show-technical-details` is on. Both
//                the curated advanced keys AND every key this build does
//                not know (see the reversal note below).
//   default    — always rendered.
//
// ── Decision reversal (quick task 260905-b0s §D-2) ───────────────────────
// Quick task 260526-c6p §"Property split — Balanced" LOCKED an
// explicit-deny policy: unknown keys always render. That was right while
// usbeehive added a key or two per release. The BOS + connector waves added
// 24 keys at once, several opaque to any user (the BOS container id is a
// bare UUID), so an unmodified extension would print ~12 raw
// `key: value` rows per device the day the daemon updates.
// The reversal — authorised by the user on 2026-09-05 — narrows the
// forward-compat guarantee from "unknown keys are visible by default" to
// "unknown keys never throw, never log, and stay one toggle away".
// Rationale in .planning/quick/260905-b0s-bos-trim-consumer-ui/.

/**
 * Never rendered at any tier: opaque ids, facts another row already says, and keys nothing
 * reads.
 */
export const HIDDEN_KEYS = new Set([
    'identity.container_id',
    'link.capable_rx_lanes',
    'link.capable_tx_lanes',
    'topology.peer_port_id',
    'topology.peer_port_state',
    'topology.parent_id',
    'topology.hub_depth_raw',
]);

/** Rendered by a dedicated widget, so the generic loop skips them. */
export const DEDICATED_KEYS = new Set([
    // Shown by the header, Link and "Powering" rows; requested_mw, contract_mw and role are read by
    // the tile only.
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
    // The alt-mode list is the alt-mode row's label, not a row of its own.
    'typec.billboard_altmodes',
    'topology.via',
    'topology.hub_depth_external',
    // Battery block keys: unlisted keys count as technical and would print raw, even with the
    // feature off.
    'battery.name',
    'battery.status',
    'battery.capacity_pct',
    'battery.charge_end_threshold_pct',
    'battery.charge_start_threshold_pct',
    'battery.charge_behaviour',
    'battery.charge_type',
    'battery.ac_online',
    // Read only by trustedPower; listed so it never prints raw.
    'power.contract_trusted',
    // Network, display and Thunderbolt block keys, listed so they never print raw.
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

/** Known and labeled, but shown only with `show-technical-details`. */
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

/**
 * A key here in none of HIDDEN, DEDICATED or GATED renders by default. Must stay in step with
 * label-table.js (tests/property-policy.test.js).
 */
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

/**
 * The daemon publishes a zero over-current count for nearly every USB device, so only a
 * non-zero one belongs in the default panel.
 */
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

/**
 * Every USB entry carries `link.bos_suppressed`, and a `false` row would read as "no
 * capability".
 */
export const TRUE_ONLY_KEYS = new Set([
    'link.bos_suppressed',
]);

export function shouldRenderPropertyValue(key, value) {
    return !TRUE_ONLY_KEYS.has(key) || value === true;
}

/**
 * usbeehive's `Source` tokens (design spec section 4.21). The enum is non-exhaustive: an
 * unlisted token renders no caption.
 */
export const SOURCE_TOKENS = new Set([
    'emarker_claim',
    'charger_claim',
    'negotiated',
    'measured',
    'descriptor',
    'database',
    'kernel',
]);

// Never captioned: structure from USBee or the kernel, not a claimed or measured value.
const NO_CAPTION_SECTIONS = new Set(['typec', 'topology', 'trust', 'verdicts']);

/**
 * The one known token the present keys share, else null: a row built from two provenances gets
 * no caption. Never throws or logs.
 */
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

/**
 * Keeps anything but a string from reaching `St.Label.text`. It lives in this import-free
 * module so bare-gjs CI can test it. Never throws.
 */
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
        // symbol, function: not a D-Bus type, but never throw.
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
