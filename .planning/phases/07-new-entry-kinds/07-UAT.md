---
status: testing
phase: 07-new-entry-kinds
source: [07-VERIFICATION.md]
started: 2026-12-09T03:51:54Z
updated: 2026-12-09T03:51:54Z
---

## Current Test

number: 1
name: Plug a USB Ethernet adapter (this machine has an RTL8153) into a daemon that lists network and ethtool; open the popover and expand its row.
expected: |
  An Ethernet row reads e.g. '1000 Mb/s full duplex', with ', limited by the 480 Mb/s USB link' when usb_link_limits is raised; 'No link' with the cable out; an Errors row only when a counter is above zero. A usb_link_limits / below_adapter_maximum notice sorts the adapter row up, gives it the issue border and counts in the header issue number, while the tile stays neutral.
awaiting: user response

## Tests

### 1. Plug a USB Ethernet adapter (this machine has an RTL8153) into a daemon that lists network and ethtool; open the popover and expand its row.
expected: An Ethernet row reads e.g. '1000 Mb/s full duplex', with ', limited by the 480 Mb/s USB link' when usb_link_limits is raised; 'No link' with the cable out; an Errors row only when a counter is above zero. A usb_link_limits / below_adapter_maximum notice sorts the adapter row up, gives it the issue border and counts in the header issue number, while the tile stays neutral.
result: [pending]

### 2. Attach a Thunderbolt/USB4 dock with monitors behind it (and, separately, a monitor on a plain USB-C DP alt-mode port).
expected: The Type-C port or dock row is followed by its devices, monitors and routers, each indented (usbee-device-row-child). Monitor details show Connector with type, PnP ID, Top mode, Live mode and a Display row (plus 'DisplayPort on N lanes'). The Thunderbolt row reads 'Generation N, <class>' and Host maximum appears; no 'USB' wording on the Thunderbolt entry. Data link and Cable trust rows read from trust.state and trust.flags.
result: [pending]

### 3. Re-enumerate a dock (replug, or sleep and resume) and watch notifications.
expected: No separate 'unplugged' then 'plugged' toast for the same dock or monitor; a genuine unplug still toasts after the hold window. Two identical monitors renumbered together toast nothing.
result: [pending]

### 4. Start the extension against a daemon whose Features omits network / display / thunderbolt (and ethtool / drm), then against one that lists them, restarting or re-reading Features.
expected: Without the flags no Ethernet row, monitor or Thunderbolt row, group or notification appears and the journal shows no error; with them they appear, and a late Features re-read repaints open rows.
result: [pending]

### 5. Open the popover with a monitor listed beside USB devices.
expected: The header reads 'N USB devices' counting only USB entries (WR-05 inferred decision: a monitor is listed but not counted). Confirm this wording is acceptable.
result: [pending]

## Summary

total: 5
passed: 0
issues: 0
pending: 5
skipped: 0
blocked: 0

## Gaps
