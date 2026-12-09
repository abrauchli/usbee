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
 * Keys with no user meaning at any tier. Never rendered; reachable only
 * through the daemon's SnapshotJson for bug reports.
 *
 *   identity.container_id    — a bare UUID; identifies nothing to a human
 *   link.capable_rx_lanes    — the generation token already encodes x1 / x2
 *   link.capable_tx_lanes    — ditto
 *   topology.peer_port_id    — an opaque kernel object name
 *   topology.peer_port_state — kernel port state; its reader is gone and the
 *                              key stays unread and hidden (spec section 8)
 *   topology.parent_id       — an entry id, opaque to the user (planner
 *                              choice, Plan 05-03)
 *   topology.hub_depth_raw   — the raw depth; the external depth renders as
 *                              a caption instead (planner choice, Plan 05-03)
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

/**
 * Keys consumed by a dedicated UI surface, filtered out of the generic
 * property loop unconditionally so they never double-render beside their
 * own widget.
 */
export const DEDICATED_KEYS = new Set([
    // The former positional fields of the previous interface's tuple (spec section 8,
    // second table). The device header, Link row and power rows already show
    // them, so the generic loop must skip them or they print twice.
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
    // The one composite PD contract row, built from two keys (spec row for
    // the old pd_contract prose).
    'power.contract_mv',
    'power.requested_ma',
    // Trust row: the flag list and the overall state.
    'trust.flags',
    'trust.state',
    // Transport pill strip (active alt modes and USB4 only).
    'typec.dp_active',
    'typec.tb_active',
    'typec.usb4_active',
    // Link row capability text (formatRate over the number).
    'link.capable_speed_mbps',
    // Hub occupancy and bus-power rows.
    'topology.hub_ports_total',
    'topology.hub_ports_used',
    'topology.hub_power_budget_ma',
    'topology.hub_power_committed_ma',
    // Alt-mode row — the alt-mode list is the row's label, not a row of its own.
    'typec.billboard_altmodes',
    // Captions under the device row (Plan 05-06).
    'topology.via',
    'topology.hub_depth_external',
    // Battery block (Phase 6, CHG-01): rendered only by the popover's
    // battery rows, gated on Features. Without these the keys are unknown,
    // hence technical, and would print raw beside the block, or raw with
    // the feature off (RESEARCH Pitfall 3).
    'battery.name',
    'battery.status',
    'battery.capacity_pct',
    'battery.charge_end_threshold_pct',
    'battery.charge_start_threshold_pct',
    'battery.charge_behaviour',
    'battery.charge_type',
    'battery.ac_online',
    // UCSI trust flag (CHG-04, CHG-05): read only by charging-policy.js
    // trustedPower, never rendered as a row. Unknown keys otherwise print
    // raw under technical details (RESEARCH Pitfall 3).
    'power.contract_trusted',
    // Network, display and Thunderbolt blocks (Phase 7, KIND-01, D-04,
    // D-07, D-11): rendered only by the popover's network, display and
    // Thunderbolt blocks, gated on Features. Without these the keys are
    // unknown, hence technical, and would print raw.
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

/**
 * Curated advanced keys: known, labelled, but too technical for the
 * default panel. Rendered when `show-technical-details` is on.
 */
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
    // Phase 7 (KIND-01, D-04, D-11): the adapter's interface name and
    // maximum, the EDID version, the Thunderbolt route and depth, the lane
    // details and the DisplayPort pin assignment. "Detail tier" in D-04 and
    // D-11 reads as this technical tier.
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
 * Every key this build knows. A key here that is neither HIDDEN, DEDICATED
 * nor GATED renders in the default panel.
 *
 * tests/property-policy.test.js asserts this set and the label table in
 * src/label-table.js stay in step — a labelled key missing here would be
 * tech-gated by accident, and a renderable key here without a label would
 * render its raw section.key as the row title.
 *
 * Keys the spec drops or deletes (the cable e-marker flag and data limit,
 * whose facts become charging and data-link verdict rows; the redundant
 * degraded-link flag; the capability label, derivable from
 * link.capable_speed_mbps; the USB 2 and USB 3 transport flags, derivable
 * from link.speed_mbps) appear in no set.
 */
export const KNOWN_KEYS = new Set([
    // Default tier — glanceable facts.
    'identity.mount',
    'cable.speed',
    'cable.max_power_mw',
    'cable.vendor',
    'topology.usb_device_id',
    'power.charger_max_mw',
    'power.declared_max_ma',
    // Phase 7: the data-link ceilings and the DisplayPort lane count
    // (RESEARCH F3, F4; in no set before, so they printed raw).
    'link.host_max_mbps',
    'link.cable_max_mbps',
    'typec.dp_lanes',
    // Phase 8 (FLT-02): hub port over-current events since connect. A zero
    // count drops to the technical tier, see ZERO_IS_TECH_KEYS.
    'kernel.over_current_count',
    ...GATED_KEYS,
    ...DEDICATED_KEYS,
    ...HIDDEN_KEYS,
]);

/**
 * Which tier a `section.key` belongs to.
 *
 * @param {string} key  A Devices6 `section.key` string.
 * @returns {'hidden'|'dedicated'|'tech'|'default'}
 */
export function propertyTier(key) {
    if (HIDDEN_KEYS.has(key)) return 'hidden';
    if (DEDICATED_KEYS.has(key)) return 'dedicated';
    if (GATED_KEYS.has(key)) return 'tech';
    // The reversal: an unrecognised key is technical by default.
    if (!KNOWN_KEYS.has(key)) return 'tech';
    return 'default';
}

/**
 * Default-tier count keys whose 0 is the normal state. The daemon publishes
 * `kernel.over_current_count` with value 0 on every USB device whose hub
 * port has a readable counter, which is essentially every USB device
 * (Phase 8 RESEARCH F4). A zero row therefore belongs with the technical
 * details and a non-zero count in the default panel. An absent key gives no
 * pair and so no row at all.
 */
export const ZERO_IS_TECH_KEYS = new Set(['kernel.over_current_count']);

/**
 * Which tier a (`section.key`, value) pair belongs to: propertyTier(key),
 * except 'tech' for a default-tier key in ZERO_IS_TECH_KEYS whose value is
 * exactly 0 (FLT-02, D-03a). Every other key keeps its key-only tier.
 *
 * @param {string} key  A Devices6 `section.key` string.
 * @param {*} value     The unpacked value.
 * @returns {'hidden'|'dedicated'|'tech'|'default'}
 */
export function propertyTierFor(key, value) {
    const tier = propertyTier(key);
    if (tier === 'default' && ZERO_IS_TECH_KEYS.has(key) && value === 0)
        return 'tech';
    return tier;
}

/**
 * Should the generic property loop render a bare row for this key?
 *
 * @param {string} key        A Devices6 `section.key` string.
 * @param {boolean} showTech  Live read of the show-technical-details setting.
 * @returns {boolean}
 */
export function shouldRenderProperty(key, showTech) {
    const tier = propertyTier(key);
    if (tier === 'hidden' || tier === 'dedicated') return false;
    if (tier === 'tech') return showTech === true;
    return true;
}

/**
 * Boolean keys whose row renders only for `true`. Consumer spec section 8:
 * every USB entry carries `link.bos_suppressed`, so a `false` row would sit
 * on every device and read as "this device has no capability" — the exact
 * misreading BOS spec 5.2 warns about.
 */
export const TRUE_ONLY_KEYS = new Set([
    'link.bos_suppressed',
]);

/**
 * Should the generic property loop render a row for this key with this
 * value? Applied alongside shouldRenderProperty, which decides on the key
 * alone.
 *
 * @param {string} key  A Devices6 `section.key` string.
 * @param {*} value     The unpacked value.
 * @returns {boolean}
 */
export function shouldRenderPropertyValue(key, value) {
    return !TRUE_ONLY_KEYS.has(key) || value === true;
}

/**
 * Every source token USBee can caption (SRC-01): the wire tokens of
 * usbeehive's `Source` enum, design spec section 4.21. The daemon marks that
 * enum non-exhaustive, so a later daemon may send a token missing here; it
 * renders no caption (SRC-02). The caption wording lives in
 * src/label-table.js `sourceCaption`.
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

// Sections whose keys never carry a caption, even if a later daemon labels
// them (D-07): Type-C plumbing, topology, trust and verdicts are USBee's or
// the kernel's structure, not a claimed or measured value.
const NO_CAPTION_SECTIONS = new Set(['typec', 'topology', 'trust', 'verdicts']);

/**
 * The source token shared by the given key or keys of a device's `sources`
 * section, or null when no single known token applies (SRC-01, SRC-02).
 *
 * - `enabled` must be exactly true: the daemon's Features lists `sources`
 *   (D-05). Anything else gives null.
 * - `sources` must be a non-null, non-array object (the unpacked
 *   `device.sections.sources`); anything else gives null.
 * - `keys` is one `section.key` string or an array of them; any other value
 *   gives null.
 * - Non-string keys, and keys that are not own properties of `sources`, are
 *   skipped (prototype names such as `toString` never match).
 * - A key whose section is typec, topology, trust or verdicts gives null
 *   (D-07).
 * - A present key whose value is not a string in SOURCE_TOKENS gives null.
 * - Present keys that disagree give null (a composite row built from two
 *   provenances gets no caption, RESEARCH Pitfall 7), and no present key
 *   gives null.
 *
 * Never throws, never logs (SRC-02).
 *
 * @param {*} sources          The device's `sources` section.
 * @param {string|string[]} keys  The key or keys the row renders.
 * @param {*} enabled          The Features flag, ctx.sources.
 * @returns {?string}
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
 * True when the key only ever appears under "Show technical details" —
 * used to place the one-off "Technical details" separator above the first
 * such row so the panel reads as two tiers rather than one long list.
 *
 * @param {string} key
 * @returns {boolean}
 */
export function isTechnicalKey(key) {
    return propertyTier(key) === 'tech';
}

/**
 * Turn any typed section value into a string, so nothing but a string ever
 * reaches `St.Label.text` (RESEARCH Pitfall 4). This is the type dispatch
 * behind label-table.js `formatValueForKey`; it lives here, import-free,
 * so bare-gjs CI can test it.
 *
 *   undefined, null          → ''
 *   string                   → itself
 *   number, bigint           → its decimal text, plus ` ${unit}` when a unit
 *                              is given and the number is finite
 *   boolean                  → 'true' / 'false'
 *   array of primitives      → elements joined with `separator`
 *   array of objects, object → JSON text (technical tier only in practice)
 *
 * Never throws: a value JSON cannot encode (a cycle, a BigInt inside an
 * object) falls back to a stringify that tolerates it, then to String().
 *
 * @param {*} value                 A value unpacked from a section.
 * @param {?string} [unit]          Unit suffix for numbers, e.g. 'mA'.
 * @param {string} [separator]      Joiner for arrays of primitives.
 * @returns {string}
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
