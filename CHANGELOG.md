# Changelog

All notable changes to USBee are recorded here.
Format loosely follows [Keep a Changelog](https://keepachangelog.com/);
versions follow semantic versioning for the human-facing
`version-name`, while the EGO `version` integer is monotonic and
unrelated.

## [Unreleased]

### Fixed

- Device rows and their details now appear in the popover on GNOME Shell 51.

## [3.2.0] — 2026-12-24

USBee needs usbeehive 0.13.0 or later, as before. The "Partner PDOs" heading
below needs usbeehive 0.15.0.

### Added

- **A port that powers a device shows how much.** Its details have a
  "Powering" row with the wattage usbeehive reports.
- **A collapsed row with an issue shows a warning icon**, and a screen reader
  names the device, its link speed and that it has an issue. Before, only the
  row's amber edge said so.

### Changed

- **Charging sentences say only what usbeehive reported.** A cable without a
  visible e-marker reads "No cable e-marker visible", with the current the
  device settled for. A device that takes less than its contract "requests"
  that power rather than "drawing" it, and a healthy charge reads "Charging at
  up to 65 W".
- **The Ethernet row says what the adapter "advertises"**, not what it
  "supports".
- **A click on a muted or ignored row in Preferences no longer removes it.**
  Only the trash button does.

### Fixed

- **The device list follows the keyboard.** Moving to a row outside the
  visible part scrolls it into view, and turning on "Ignore speed mismatch on
  this device" with the space bar keeps the focus on the switch.
- **Charger currents are exact.** 3.25 A was shown as 3.3 A, and 2.25 A as
  2.3 A.
- **Display sentences no longer claim too much.** A monitor whose top mode is
  unknown says so, instead of "Current mode not known". One that runs a
  picture at least as large as its native one, only at a lower refresh rate,
  is no longer called "below" what the monitor supports.
- **A hub or dock has one name everywhere.** "Limited by the hub …",
  "Through: …" and notifications could name it differently from its own row.
- **When USBee is the outdated side, the popover says how to update it.** It
  named the Extensions app, which cannot update USBee; it now shows the address
  of the latest release, with a button that copies it.
- **Locking the screen no longer leaves a hidden copy of the popover in the
  Shell's memory** each time.
- **An installed but stopped usbeehive is no longer reported as missing** when
  its service file is in a place only systemd knows and the popover is opened
  again after 30 seconds.
- **Copying a command twice in a row** shows the checkmark for its full time.
- **Labels are readable on a light Shell style.** Property names, source
  captions, the "no serial number" note and the link rate on each row were
  white on near-white. They are dark there now, and the capability pills and
  the copy button's hover are visible. A dark style looks as before.
- **An ignored device no longer raises a "Slow USB link" notification each
  time it is plugged in.** Ignoring a device right after plugging it in now
  also dismisses the notification it has just raised.
- **The tile recovers when usbeehived exits while USBee connects to it.** It
  stayed on "Daemon out of date", even after a current daemon had started.
- **Preferences say when USBee is the outdated side.** With a usbeehived that
  is newer than this USBee, they asked for an update of usbeehive that would
  have changed nothing.
- **Preferences no longer show the state of a daemon that has already left.**
  When usbeehived stopped or restarted while the window was open, the row
  could keep an outdated answer.
- **The tile no longer reads "Powering —"** when the wattage is not known,
  which is the usual case for a phone or power bank the laptop powers. It
  reads "Powering a device", or shows the port's power mode as before.
- **A device this computer powers is no longer presented as a charger.** The
  profiles a phone or a power bank advertises are headed "Partner PDOs" and no
  longer captioned "charger claim". This needs usbeehive 0.15.0:
  up to 0.14.0 the daemon reports such a phone or power bank as
  charging the computer, and USBee shows it that way.

## [3.1.0] — 2026-12-09

### Added

- **The tile says when a device runs slower than it can, for a reason you
  can act on.** When a USB 2 hub on the path holds a device back, or only
  the USB 2 half of its connection came up (often the cable or the port),
  the Quick Settings tile reads "USB" over "1 slow device" (or "2 slow
  devices"); the popover row says why. The note has no color and no
  warning icon, and any charging, battery or warning state takes the tile
  first. A device that is only below its own top speed, with no named
  cause, is still mentioned only in the popover.
- **An "Ignore speed mismatch on this device" switch.** It appears at the
  bottom of the details of a device whose link is below its capability or
  degraded. An ignored device no longer turns the tile into "Slow USB link"
  or counts toward "slow device", gets no issue border, shows its
  speed without color and raises no data-rate notification. The setting
  follows the device by vendor, product and serial number; a device without
  a serial number is ignored together with every identical device, and its
  details say so. Ignored devices are listed under Notifications in
  Preferences, where they can be removed.
- **Devices that do not need a faster link stay quiet about it.** When
  usbeehive reports that a device has no use for its higher rate (an audio
  or input device, for example), that device no longer counts toward the
  tile's "slow device" note, and its speed is shown without color.
  A degraded link still warns. usbeehive releases that do not report this
  change nothing.

### Changed

- **Only link states that need a look are colored.** A device running at
  its full capability now shows its speed in the normal text color instead
  of green. In the popover, a link below the device's capability stays
  orange and a degraded link stays red. The Quick Settings tile's second
  line is never colored, since no color reads well on the tile's accent
  fill.

## [3.0.0] — 2026-12-08

USBee 3.0 moves to usbeehive's `org.usbeehive.Devices6` interface and
**requires usbeehive 0.13.0 or later** (`cargo install usbeehive
--features=dbus && systemctl --user restart usbeehived`). With an older
daemon the popover shows the **Daemon out of date** state. Existing mutes
carry over automatically.

### Added

- **A battery row on Type-C ports.** When usbeehive lists the battery
  feature, each Type-C port's details show the battery's charge, status and
  name, its charge thresholds, charge behavior, charge type and whether AC
  power is connected. The figures refresh each time the popover opens.
- **A notification when the laptop runs on battery with a charger plugged
  in.** Muting it silences charging warnings for that port, since mutes are
  per port and kind of warning.
- **USB Ethernet adapters show their own link.** An adapter's details show
  its network rate and duplex, "No link" when no cable is connected, and
  any receive or transmit errors. When the USB link caps the network rate,
  or the network runs below what the adapter supports, the row says so.
- **Monitors appear in the list.** Each monitor shows its connector, its
  PnP ID, the top mode it supports and the mode it runs at, and says when it
  runs below its top mode or an adapter limits it, with the number of
  DisplayPort lanes in use.
- **Thunderbolt docks and host-to-host links appear in the list.** They
  show the Thunderbolt generation and class.
- **Devices behind a USB-C port or Thunderbolt dock are listed under it.**
  A dock, the devices behind it and a monitor on that port follow the port,
  indented, and the whole group moves up when any of them has an issue.
- **A monitor or dock that re-enumerates no longer raises an unplug and a
  plug notification.** When it comes back under a new connector or route
  within moments, USBee treats it as the same device.
- **A notification when a hub port reports an over-current fault.** It
  names the port or device and how many over-current events the port
  counted. Muting it silences fault warnings for that device, and the
  preferences list shows the mute as "Fault warnings muted".
- **An "Over-current events" row in a device's details** when its hub port
  has counted any. While the fault warning stands, the row sits near the
  top with an amber label. A count of zero appears only with technical
  details on.
- **Small captions saying where a value came from.** When usbeehive lists
  source labels, a detail value carries a dim caption after it: "e-marker
  claim" on cable ratings, "charger claim" on a charger's PDO list,
  "negotiated" on the PD contract and the link speed, and
  "measured", "from descriptor", "from database" or "from kernel"
  elsewhere. A rating the cable only claims no longer reads as a
  measurement. Values whose source USBee does not recognize carry no
  caption.

### Changed

- **The popover header counts every listed row.** It reads "N devices"
  when monitors or Thunderbolt docks are listed and "N USB devices"
  otherwise.
- **USBee now requires usbeehive 0.13.0 or later.** It talks to the
  daemon's new `org.usbeehive.Devices6` interface and nothing older. With
  an older daemon running, the popover shows the existing **Daemon out of
  date** state with the command that updates it.
- **Existing mutes carry over automatically, into one list.** On first
  start, every port and data-rate mute you had set is moved into a single
  list of muted warnings, and the preferences window now shows all of them
  in one place. The old port and data-rate mute keys are deprecated and
  kept only so a downgrade still finds them.
- **Warnings now come from the daemon's own verdicts.** usbeehive decides
  what is wrong with a device; USBee writes the words. You get at most one
  notification per device and kind of warning, and muting one silences
  exactly that pair.
- **Plug and unplug notifications arrive once per event and name the
  device.** A dock that brings several devices with it reads as its own
  name "and N more" rather than a burst of separate toasts, and a daemon
  restart no longer replays notifications for devices that were already
  there.
- **An open popover updates live.** Plugging or unplugging a device, or a
  change in a device's verdict, repaints the affected rows in place; an
  expanded device stays expanded.
- **A device behind hidden hubs says how it is connected.** With hubs
  hidden, its details show how many hubs it is connected through, and a
  slow-link explanation still names the hub responsible.
- **Battery states replace misleading low-wattage readings.** A full,
  paused or limited battery reads "Battery" with its state ("Charging
  paused", "Charge limit reached") instead of a small wattage, and the
  "drawing less than the contract" row no longer guesses at a charge limit.
- **Power figures the daemon does not trust are no longer shown.** A port
  whose reading usbeehive flags as unreliable shows no negotiated contract
  or wattage.
- **Ports without USB Power Delivery say so.** They show "USB default
  power", "1.5 A" or "3.0 A" instead of a contract row, with no PD revision
  row.
- **Every data-link finding and the full cable trust state are worded by
  USBee.** Host, device, hub and cable limits, a degraded or unauthorized
  link and a host-to-host link each read as their own sentence, on the port
  and on the device that carries the finding. The cable trust row states the
  cable's trust state, names all nine kinds of unusual cable data, and
  flags a cable whose power claim contradicts itself.
- **Rows appear only for what the running usbeehive reports.** Network,
  monitor and Thunderbolt rows, and their findings, show only when the
  daemon lists them in its features.

### Removed

- **The client-side link, hub and charging derivations.** USBee no longer
  works out link speeds, hub limits or charging diagnoses itself; the
  daemon now supplies all of them.

## [2.11.0] — 2026-12-07

### Added

- **The daemon can now be started for good, not just for this session.**
  When usbeehive is installed but not running, the single start button is
  replaced by two: **Start once** starts usbeehive for this session, as the
  old button did, and **Start and enable at login** also makes it start with
  every login — the same as `systemctl --user enable --now usbeehived`, done
  through systemd's own D-Bus interface with no terminal and no subprocess.
  Each says why it failed when it does, including when the installed unit
  has no `[Install]` section and so cannot be enabled at all, and a failure
  after the enable says plainly that the daemon is already enabled at login.
  The command under **Show details** is now presented as the terminal form
  of the second button.

### Changed

- **The Options row is hidden while usbeehive is not running.** With no
  daemon there is no device list to filter, so the row only added clutter.
  It comes back as soon as usbeehive appears on the bus; **Preferences…**
  stays visible throughout.

### Fixed

- **An open popover now updates when the daemon goes away.** It used to keep
  showing the last device rows until it was closed and reopened; it now
  switches straight to the "not running" state.

## [2.10.0] — 2026-09-17

### Changed

- **The tile now names what a device's link can actually do**, instead of the
  version number printed in its descriptor. Where it used to read `USB 2.1` —
  a string that named nothing anyone could act on, and that for some devices
  was not a real USB version at all — it now reads `USB 5Gbps`, `USB 10Gbps`
  or `USB 480Mbps`, the plain-rate names the USB-IF itself now asks products
  to use. Which device the tile speaks for is decided by the fastest link the
  machine has rather than by the highest descriptor number, so the title no
  longer flips between "USB 2.0", "USB 2.1" and "USB 3.0" as devices come and
  go. The line underneath says what is actually happening on that link:
  **full capability** when the device is running as fast as it can, and the
  measured rate — **linked at 480 Mb/s** — when it is not.
- **The speed rating is now coloured by the verdict the daemon reports** for
  the link: green when a device is running at its full capability, orange when
  it is linked below what it can do, red when the link is degraded. The same
  colour appears in all three places the rating is shown — the tile, the
  device's row in the list, and the **Link** line in its detail panel — so a
  device can no longer read one way collapsed and another way expanded. A
  device that says nothing about its own capability is left uncoloured rather
  than guessed at, which today is most of them: only devices carrying a BOS
  descriptor report a verdict at all. The colour never replaces a word —
  every string that was there before is unchanged. One caveat: on a light
  theme the green and the orange sit closer to the background than they
  should, and on a dark theme the red does, because USBee's styling does not
  yet vary its colours by light or dark appearance. Until it does, the words
  beside the colour remain the thing to trust.

## [2.9.0] — 2026-09-15

### Added

- **The filter switches now live in the popover too**, under a collapsible
  **Options** row, so changing what the device list shows no longer costs a
  trip out to the preferences window. The same switches appear in both
  places and stay in step in both directions — flip one in the popover and
  the preferences window follows it, and the other way round.
- A new **Hide built-in devices** filter, in both the popover and the
  preferences window. It leaves out hardware soldered into the machine — the
  webcam, the fingerprint reader, the Bluetooth radio — which cannot be
  unplugged and so rarely belongs in a list of what is attached. It is off
  by default, so nothing disappears from anyone's list on upgrade. It uses
  the daemon's own report of whether a device is removable rather than
  guessing: a device the kernel says nothing about is treated as unknown and
  stays visible. A built-in device that currently has a problem also stays
  visible, so the tile can never count an issue the list will not show.
- **The exact USB ID of a device** now appears in its detail panel, written
  the way `lsusb` prints it — `1d6b:0003`. A product name tells you what a
  device is called; the ID tells you which part it actually is, and it is
  what a search engine, a driver page or a bug report wants. It is left out
  wherever it would say nothing: USB-C port rows, which have no ID of their
  own, and devices whose displayed name is already the ID.
- **The most a charger can offer is now marked** in the Charger PDOs list,
  alongside the existing marker for the one in use. Reading the two together
  is the whole question USBee exists to answer — whether a slow charge is
  the charger's own ceiling or something below it giving way. The marker
  appears only when there is a single clear highest entry to point at.

### Changed

- When the filters rather than the hardware are what emptied the device
  list, the popover now says **"All devices hidden by the current filters"**
  instead of "No USB devices attached", which was simply untrue in that
  case.

### Removed

- USBee no longer declares the daemon's `SnapshotJson` method in its own copy
  of the D-Bus interface. Nothing in USBee ever called it and no feature
  stood on it. The daemon still provides it, so capturing a JSON snapshot for
  a bug report with `busctl` or the usbeehive CLI works exactly as before.

### Fixed

- **The button that starts the daemon now looks like the action it is.** It
  always worked when clicked, but it was drawn in the same grey the desktop
  uses for controls that are switched off, so it read as unavailable and
  invited nobody to press it. It now follows the accent colour of the desktop
  theme — in the light appearance as well as the dark one, where before it had
  no visible button shape at all — and it dims properly while the daemon is
  starting, which it previously failed to do.
- **The panel leads with that button instead of a terminal command.** The
  `systemctl` line it used to print in full now sits one click away behind a
  **Show details** row, copy button and all. It is still there because it does
  something the button does not: have the daemon start with every session.
- **The list no longer says nothing is connected while it is still counting.**
  For the first seconds after the daemon starts, the tile read "Nothing
  connected" and the popover "No USB devices attached" — before anything had
  been looked at — and then filled in, so a full machine briefly appeared
  empty. Both now say **Loading…** until the first answer arrives, which means
  an empty list can be trusted to mean an empty machine. If that answer never
  comes, they fall back to the previous wording rather than waiting forever.
- **Changing a setting from inside the popover no longer closes it.** The
  switches under **Options** used to dismiss the whole Quick Settings panel the
  moment one was clicked, so every change meant reopening the panel to see what
  it had done.
- **Changing a filter no longer collapses the device list.** The list now
  updates in place: a device whose details were open stays open, the list stays
  where it was scrolled to, and only the rows the filter actually affects
  appear or disappear.

## [2.8.0] — 2026-09-10

### Added

- A **Start usbeehive daemon** button, in both the Quick Settings
  popover and the preferences window, for the case where usbeehive is
  installed and simply not running. It asks your own session's systemd
  to start the service — no terminal, and no software is installed on
  your behalf. It also tells you when starting *didn't* work: if
  systemd refuses the job you see why, and if the daemon starts and
  then exits you are told that and pointed at `journalctl` rather than
  left staring at a button that appeared to do nothing.

### Changed

- The link line in a device's detail panel is now two lines, one fact
  each: **Link** for the speed the device actually connected at, and a
  new **Capability** line for the speed the device itself says it
  supports. The old single line ran the two together and finished with
  advice — "could run at SuperSpeed 5 Gbps on a faster port" — that
  USBee has no way to stand behind. It was wrong on the machine USBee
  is developed on: the network adapter built into the monitor there is
  held to USB 2 speed by a USB 2.0-only hub chip *inside the monitor*,
  so no port on the computer would have made any difference. What the
  device can do is printed on the device and is safe to report; where
  it could do it depends on everything between the two, which USBee
  cannot see. The Capability line therefore stops at the fact, and is
  left out entirely when the device is already running as fast as it
  can. Naming the actual bottleneck has to wait for the daemon to
  report it.
- The notification that appears when a device connects below the speed
  it needs no longer tells you to move it to a faster port. That
  sentence came from usbeehive and USBee simply passed it on, but
  neither program can stand behind it: the machine USBee is developed
  on has a network adapter inside a monitor that is held to USB 2 speed
  by a USB 2.0-only chip *inside the same monitor*, downstream of every
  port the computer has. Advice that cannot be checked is worse in a
  notification than in a panel, because a notification interrupts
  rather than waits to be read. The notification now says what was
  measured — the speed the device connected at, and the speed it says
  it needs — and adds only that the cause could be the cable, the port
  or a hub in between. It still appears, and still with the same
  prominence: a device reporting that it will not work properly at the
  speed it got is worth knowing about at the moment you plug it in,
  when you are the one holding the cable. Its buttons are unchanged.
- The device detail panel's **Fix** line is gone for the same reason.
  It advised moving the device to a USB 3 port or changing the cable,
  which is the same promise the Link line dropped in the change above,
  and it was wrong in the same case. The panel keeps what it can see:
  the speed, the speed the device needs, what the device itself says it
  supports, and — where it applies — that a SuperSpeed connection did
  not come up, without guessing where. A real instruction returns when
  the daemon can point at the component responsible.
- The Link line no longer prints a USB version number beside the speed.
  It came from the device's `bcdUSB` field, whose usual value here,
  2.10, only means the device carries a capability descriptor — there
  is no USB 2.1 specification for it to refer to, and next to a speed
  it read like a version worth acting on. The speed already says it,
  and says it more exactly.
- The alt-mode line for a display or dock that could not start because
  Power Delivery is missing now states the condition instead of issuing
  an instruction. It used to end "use a USB-C port and cable that
  support Power Delivery". The fact behind it is sound — unlike the
  advice withdrawn above, this one rests on a cause the daemon names
  outright, and a Power Delivery connection really does need both a
  capable port and a capable cable. What was wrong is that it was
  phrased as something to go and do. On a machine with no Power
  Delivery controller at all, which is the machine USBee is developed
  on, that instruction amounts to "buy a different motherboard". The
  line now reads "Alt mode did not start — this connection does not
  provide USB Power Delivery, which needs both a port and a cable that
  support it": the same information, without the suggestion that a fix
  is within reach.

### Fixed

- USBee no longer claims usbeehive is **not installed** when it is
  installed and merely stopped. It looked for the systemd service file
  in three directories, and the one directory usbeehive's own installer
  actually writes to — `~/.config/systemd/user` — was not among them.
  Every user with a correctly installed, stopped daemon was told to run
  a `cargo install` they had already run. USBee now searches systemd's
  real unit path, and afterwards asks systemd directly, so a service
  installed anywhere at all is found.
- A third state now exists between "installed" and "not installed": if
  the `usbeehived` program is present but its service was never set up,
  USBee says so and offers `usbeehived --install-service` instead of
  suggesting you reinstall usbeehive from scratch.
- The commands USBee shows you are no longer cut off at the edge of the
  panel. `cargo install usbeehive --features=dbu…` was impossible to
  read and impossible to check before running; the command now wraps
  onto as many lines as it needs, stays selectable, and keeps its copy
  button.
- The preferences window used to summarise a stopped daemon as the
  single line "Start usbeehived daemon", with no indication of whether
  usbeehive was installed or how to start it. It now says which of the
  three states you are in and offers the matching button or command.

## [2.7.1] — 2026-09-10

### Fixed

- The detail line under a slow link no longer blames the cable it
  cannot see. A device that advertises SuperSpeed but connects at USB 2
  speed used to be told which part of *this* socket was at fault — "the
  SuperSpeed lines of this connector never linked — a USB 2-only cable
  or port", or that they were unstable, or up but in use elsewhere.
  Those three verdicts all rested on the kernel's idea of which USB 3
  port shares a socket with which USB 2 port, which comes from the
  motherboard firmware and is often wrong. On the machine USBee is
  developed on it is wrong: a healthy USB 3 hub running at 5 Gb/s would
  have been reported as being on a USB 2-only cable. USBee now says
  only what it can actually establish — "SuperSpeed did not come up on
  this link — the cause could be the cable, the port, or a hub in
  between" — and lets you rule the candidates out yourself. The more
  specific wording can come back once the daemon can tell USBee how
  much to trust the port pairing.
- Device detail panel now spells out long property values instead of
  cutting them off. Every value row rendered as a single ellipsized
  line — "Realtek · Vendor Spec…", "480 Mb/s (USB 2.1) —…" — which
  defeats the point of a panel whose whole job is to say what a port
  can actually do. `buildPropertyRow` already asked for wrapping, but
  `St.Label` constructs its `ClutterText` with `PANGO_ELLIPSIZE_END`;
  ClutterText forwards both the ellipsize mode and the wrap mode to
  Pango and never sets a layout height, and Pango's default height of
  `-1` means "ellipsize at line one", so the ellipsize mode won and
  `line_wrap` was inert. Clearing it is what makes the wrap take
  effect. The left-hand key label gets the same reset plus
  `y_align: START`, so a narrow panel can no longer truncate the key
  either — the key always renders in full, top-aligned beside a
  wrapped value, and the value column absorbs the squeeze.
- Daemon setup instructions no longer stop after one line. The four
  "usbeehive not installed" / "daemon not running" / "daemon out of
  date" / "daemon too new" empty states carried the same latent bug in
  nine labels: any title, hint or version line long enough to need a
  second line was silently cut instead of wrapping. All nine now pair
  `line_wrap` with an explicit ellipsize reset.

## [2.7.0] — 2026-09-05

Consumes the two purely-additive waves usbeehive shipped on the
**unchanged** `org.usbeehive.Devices5` interface: 13 BOS keys describing
what a device is *capable* of plus the `DataRateDegraded` /
`DataRateRestored` signals, and 11 keys describing the physical
connector, power source, kernel quirks and hardware-database name.

`MIN_USBEEHIVE_VERSION` stays `0.10.0`. Every new key is optional and
absence means *unknown*, never zero — USBee runs unmodified against a
daemon that emits none of them.

### Changed

- **Unknown property keys now render only under "Show technical
  details".** This reverses a decision locked in quick task 260526-c6p
  ("the gate must be an explicit-deny list, not an allow-list"), and the
  reversal is deliberate and user-authorised — see
  `.planning/quick/260905-b0s-bos-trim-consumer-ui/260905-b0s-CONTEXT.md`
  §D-2. The locked call was right while the daemon added a key or two per
  release. These two waves add **24 keys at once**, several opaque to any
  user (`usb_bos_container_id` is a bare UUID), so under the old policy an
  *unmodified* USBee 2.6.0 would print ~12 raw `machine_key: value` rows
  per device the day the daemon updated — no extension release needed to
  cause it. The forward-compat guarantee is narrowed, not dropped:
  unknown keys still never throw, never log, and are one toggle away. A
  new `HIDDEN_KEYS` tier drops six wire-only keys entirely (they remain
  reachable in the daemon's `SnapshotJson`). The whole tiering now lives
  in one zero-import module, `src/property-policy.js`.
- The tile's rate formatter no longer emits a trailing `.0` — a 5 Gbps
  link reads "5 Gb/s", not "5.0 Gb/s". The same `formatRate()` now backs
  the tile and the per-device rows, so they cannot disagree.
- The preferences "Show technical details" subtitle no longer enumerates
  the gated keys (that list grows every daemon release); the
  Notifications group description now covers ports *and* devices.
- The daemon-not-installed state shows the full install chain
  (`cargo install … && usbeehived --install-service && systemctl --user
  enable --now usbeehived`) instead of step two of three.

### Added

- **Per-device link speed, at last.** `link_speed_mbps` / `usb_version`
  were structured fields the popover never rendered. Every device row now
  carries a dim trailing rate caption, and the detail panel opens with a
  `Link` row — for an extension whose core value is "is this the fast
  port?", that was the biggest gap.
- **The BOS verdict, attached to that Link row.** `AtCapability` reads
  "— full capability"; `BelowCapability` reads "— could run at 5 Gb/s on
  a faster port", phrased as a possibility because the device's own
  vendor declares it fully functional where it is; `Degraded` is the only
  warning, and adds a `Fix` row. USBee never derives a warning from
  `usb_capable_speed_mbps > link_speed_mbps` — per the daemon's spec §6
  that comparison fires on 2 of 2 BOS-bearing devices on the reference
  machine, both working as intended. `usb_bos_suppressed` never produces
  a verdict: it means capability is *unknown*, not "USB 2 only".
- **`port.peer_state` explains the verdict.** With a BOS verdict present
  and the SuperSpeed lanes the plausible culprit, the panel says why:
  "The SuperSpeed lines of this connector never linked — a USB 2-only
  cable or port" (`not attached`), "…is unstable — try another cable"
  (`powered` / `reconnecting`), or "This connector's high-speed lanes are
  up, but this device is not on them" (`configured` / `suspended`).
  Without a verdict, or without a companion port, it says nothing — a
  `not attached` companion on a device that makes no capability claim is
  not evidence of anything.
- **Hubs with an issue are shown even when "Show USB Hubs" is off.**
  `port.peer_*` exists only on root-hub ports, so the explanation lives on
  the hub row; hiding it would leave a default-config user with a warning
  and no reachable cause. Only Degraded / over-budget hubs surface.
- **Hub occupancy and bus power**: "Ports — 2 of 4 in use" and "Bus power
  — 188 of 500 mA committed" (amber when committed exceeds the budget).
  Worded as *committed*, never *drawn*: the figure is the sum of the
  children's declared maxima.
- **A tile warning tier.** A cable-limited 30 W charge used to render
  identically to a healthy one. The tile now reads "Charging / 30 W —
  limited", or "Slow USB link / <device>" for a Degraded data rate, and
  the popover header's subtitle slot carries "1 issue" / "N issues".
- **`DataRateDegraded` and `DataRateRestored`**, added to both the
  `IFACE_XML` literal and `dbus-iface.xml`. Degraded raises a persistent
  notification coalesced by the daemon's **string** device id (which
  cannot collide with the existing int Type-C port keys), honouring the
  2.5 s daemon-appear suppression window and mutable per device via a new
  `data-rate-mutes` GSettings key. Restored is dismiss-only. Muted
  devices are listed and can be unmuted in the preferences window.
  `BelowCapability` never notifies.
- **Built-in devices no longer toast.** `port.connect_type == hardwired`
  suppresses connect/disconnect notifications: a soldered-down device
  re-enumerates on suspend/resume and under `RESET_RESUME` quirks,
  producing "Disconnected: … / Connected: …" pairs nobody can act on.
- **`product_db` names the silicon.** It fills in the row headline only
  for a device that publishes no product string at all
  (`8087:0029` → "Intel AX200 Bluetooth"), and otherwise appears as a
  technical `Identified as` row — which is what reveals that a
  "4-Port USB 2.0 Hub" is really an `RTS5411 Hub`, i.e. USB 3 silicon on
  a dead SuperSpeed lane. It never overrides a real product name.
- Technical rows for the rest of both waves: `Generation`,
  `Needs at least`, `Capability`, `Alt mode` (+ failure), `Port`,
  `Connector` (hot-pluggable / built-in), `Powered by` (USB bus / own
  supply) and `Kernel workaround`. Kernel vocabulary (`kernel.quirks`,
  `port.peer_state`) is never translated — only its label is. A
  "Technical details" divider separates the two tiers.
- **The DisplayPort alt-mode failure that is actually actionable.**
  `usb_altmode_state == Unsuccessful` with a `no_usb_pd` reason gets an
  always-visible amber row. Every other Billboard state stays a quiet
  technical fact — a monitor reporting `NotAttempted` on a USB-A-to-C
  cable is not a fault.
- **A `TOO_NEW` daemon state.** usbeehive has cut its interface
  generation four times in four months, keeping the bus name each time —
  so a future daemon owns the name USBee watches while exposing nothing
  its `Devices5` proxy can call, the `Version` read fails, and USBee used
  to tell the user their *daemon* was out of date and offer a
  `cargo install` that would change nothing. The gate still fails closed
  synchronously, then asynchronously introspects the object; if it finds
  `org.usbeehive.Devices<N>` with N > 5, the pill reads "Extension out of
  date" and the popover says so, with no shell command.
- The extension description now discloses clipboard use, per the EGO
  review guidelines, ahead of the next upload.

### Testing

- `tests/forward-compat.test.js` was **dead**: it imported `node:test`,
  which this gjs rejects outright ("Unsupported URI scheme for importing:
  node"), and its module paths were relative to `tests/` rather than to
  the extension directory. It is now a plain-GJS suite of 141 assertions
  covering verdict composition (including every "say nothing" case),
  unknown-key containment, missing-key / old-daemon fallback, the mute
  list and the notification discipline — and it runs in CI alongside the
  other two suites. That logic was deliberately placed in zero-import
  modules (`src/link-verdict.js`, `src/property-policy.js`,
  `src/notify-policy.js`) so bare gjs can test it; the
  gnome-shell-only modules keep source-level structural guards.

## [2.6.0] — 2026-08-21

`MIN_USBEEHIVE_VERSION` stays `0.10.0` — no daemon-side requirement
changed, and USBee still connects to every daemon it did before. This
release is about telling the truth when the daemon version gate rejects
a daemon, plus an EGO review-guideline cleanup.

### Fixed

- **The Quick Settings pill and the expanded popover no longer
  disagree.** When the version gate rejected a daemon, the pill read
  "Daemon not running" while the very same popover, expanded, read
  "usbeehive daemon out of date". Two sources of truth caused it:
  `DBusClient` called `store.setDaemonRunning(false)` before emitting
  `daemon-too-old`, and the pill derived its subtitle from that boolean
  while `src/tile.js` routed the popover from its own private
  `_daemonTooOld` latch. `DeviceStore` now owns a single tri-state
  (`running` / `stopped` / `out-of-date`) plus the detected daemon
  version; `daemonRunning` is derived from it, so every existing call
  site is unchanged, and both surfaces read the one field. The pill now
  reads **"Daemon out of date"**.
- **An out-of-date daemon that then exits returns to the stopped
  state.** `DBusClient._onVanished()` guarded on `!daemonRunning`, which
  is *already* false in the out-of-date state — so the store stayed
  parked there forever and the pill kept claiming the daemon was out of
  date with nothing on the bus. The guard now keys on the explicit
  stopped state.

### Added

- **Both the required and the detected usbeehive version are now
  shown** whenever the gate fails — in the popover ("Requires usbeehive
  0.10.0 or newer — detected 0.11.0") and in the preferences About group
  ("usbeehived 0.11.0 — out of date, requires 0.10.0 or newer"). When
  the daemon's `Version` property could not be read at all, both say so
  explicitly ("detected unknown" / "version unknown") rather than
  silently blaming the user's daemon. A user staring at "Daemon not
  running" while `systemctl --user status usbeehived` says the daemon is
  up had no path forward; a stated version mismatch is a diagnosable
  fact.
- **A copy-to-clipboard button on every command line.** All three
  popover daemon states (stopped, not installed, out of date) now render
  their command through one shared row builder: the existing read-only
  selectable entry plus a copy button that flashes a checkmark for 1.5 s.
  The preferences About group gains a matching **Update command** row,
  visible only when the gate fails, with its own copy button. The two
  processes necessarily use different clipboard APIs (`St.Clipboard` in
  the Shell, `Gdk.Clipboard` in prefs). No command is ever executed —
  they are displayed and copied only (D-18 / EGO PACK-05).
- **`usbee@bitcreed.us/src/daemon-status.js`** — a new module holding
  `MIN_USBEEHIVE_VERSION`, `isVersionAtLeast`, `DaemonState` and
  `UPDATE_CMD`. It deliberately has **zero imports**: that is the only
  shape which loads in the gnome-shell process, in the separate
  preferences process (where the gnome-shell extension resource URI does
  not resolve at all), and under bare `gjs` in CI. `isVersionAtLeast`
  moved here verbatim and keeps its fail-closed semantics — any
  non-3-part, non-integer or non-string input still returns `false`.
- **`tests/daemon-status.test.js`**, covering the version gate, the
  module constants and the cross-file wiring, plus new state-machine
  cases in `tests/dbus-client.test.js`. Both run in CI.

### Changed

- **The displayed update command now restarts the user unit**:
  `cargo install usbeehive --features=dbus && systemctl --user restart
  usbeehived`. `cargo install` replaces the binary on disk, but the
  running unit keeps serving the old code until it is restarted — the
  previous command left users upgraded but still gated.
- Regenerated `po/usbee@bitcreed.us.pot`. It had gone stale since 2.2.0,
  so this pass also picks up the accumulated strings from the device-
  change notification, technical-details and cable-trust work. Two
  translator comments that previously existed only inside the template
  are now `Translators:` comments in the source, so they survive future
  regenerations.
- **Dropped five defensive `try`/`catch` blocks that could never fire**,
  per the EGO ["AI reference"
  guidelines](https://blogs.gnome.org/jrahmatzadeh/2026/07/27/ego-ai-reference/)
  post: `destroy()`, `disconnect()` and `dispose()` do not throw, so
  wrapping them only hides real errors from reviewers and from the
  journal. Cleaned in `src/notifier.js`, `src/popover.js` and
  `src/signal-registry.js`. The now-unused `kind` field was removed from
  signal-registry entries at the same time. Internal only — no
  user-visible behaviour change.

## [2.5.0] — 2026-06-16

### Added

- **Subscribe to `DeviceChanged` signal for present-port re-snapshot.**
  USBee now consumes the daemon's `DeviceChanged` D-Bus signal on
  `org.usbeehive.Devices5`. When a present device or port undergoes a
  benign state transition (status, power role, transport, link speed, USB
  version, active PDO, or driver changed — while remaining attached), the
  tile re-snapshots via `_scheduleRefresh()` and redraws without any
  desktop notification. Fixes stale "Charging N W" readings after an AC
  unplug that leaves the Type-C port present: previously none of
  `DeviceAdded` / `DeviceRemoved` / `CapabilityDegraded` /
  `CapabilityRestored` fired for that transition, so the tile never
  reloaded. `DeviceChanged` was added to usbeehive in **0.11.0** as an
  additive signal (no wire-format bump, no `MIN_USBEEHIVE_VERSION` change).
  `MIN_USBEEHIVE_VERSION` stays `0.10.0`: USBee still connects to 0.10.x
  daemons and simply behaves as before (the signal never arrives, so the
  stale-tile case persists); the fix activates automatically once the
  daemon is **≥ 0.11.0**. The signal is declared in both the embedded
  `IFACE_XML` literal in `src/dbus-client.js` and the on-disk
  `dbus-iface.xml` (byte-equal invariant preserved).

## [2.4.0] — 2026-06-10

Requires usbeehive >= 0.10.0 (up from 0.9.0). usbeehive 0.10.0 cut the
D-Bus interface `org.usbeehive.Devices4` → `Devices5`: USB-PD wattages
on the wire are negotiated ceilings, never measured flow, and the wire
now says so structurally. The per-entry `power` tuple grew a
`contract_mw` field (`(uus)` → `(uuus)`) separating what the sink
*requested* (`power_in_mw`, the RDO operating power) from what the
active contract *allows* (`contract_mw`, 0 = unknown). Motivating case:
a laptop with an 80% battery charge limit holds a healthy 65 W contract
while requesting only 15 W — previously rendered indistinguishably from
a bad cable.

### Added

- **`usb_device` cross-reference label.** The daemon now correlates
  Type-C ports with their enumerated USB device (via the partner's USB
  child node in sysfs) and emits an additive `usb_device` property
  (`usb:<bus_port>`) on ports whose partner enumerated a USB device.
  Ports whose partner has no PD identity now show the USB product string
  (e.g. "Pixel 7") instead of "Device connected" in the subtitle.
  Label added: `usb_device` → "USB device". No wire change;
  `MIN_USBEEHIVE_VERSION` stays `0.10.0`. Older usbee builds render the
  raw key via the standard unknown-key fallthrough.

### Changed

- Track the Devices5 wire: `INTERFACE_NAME`, all three IFACE_XML copies
  (dbus-client.js literal, dbus-iface.xml, prefs.js Version-only stub),
  and the minimum-daemon gate `MIN_USBEEHIVE_VERSION` move to
  `org.usbeehive.Devices5` / `0.10.0`. Older daemons route into the
  existing "daemon out of date" empty state.
- `unpackDeviceEntry` unpacks the new 4-field power tuple
  (`power_role` shifted from index 2 to 3) and exposes
  `power.contract_mw` on every device object.
- Tile subtitle is honest about sink-limited charging: when the daemon
  reports `contract_mw > power_in_mw`, the Charging tile renders
  "up to 15 W" instead of presenting the sink's own request as if it
  were the measured charging rate. Request-≈-contract and
  contract-unknown cases render unchanged ("65 W").
- The new benign `SinkLimit` bottleneck variant flows through the
  existing diagnostic rows (its summary/detail explain the
  battery-charge-limit case); it ships `is_warning == false`, so it
  never raises a degradation notification — no notifier change needed.
- Labels for the two new usbeehive 0.10.0 capability hint properties
  (additive Devices5 keys — no wire or gate change): `cable.no_emarker`
  renders as **"Cable e-marker: not visible (3 A limit may apply)"**,
  `cable.data_speed_limit` as **"Cable data limit: USB 2.0"** (value is
  the daemon's cable-speed label). The related `CableNoEMarker`
  bottleneck flows through the existing diagnostic rows like every
  other variant. Older usbee builds render the raw keys via the
  standard unknown-key fallthrough.

## [2.3.1] — 2026-06-08

### Fixed

- Daemon-state empty popover no longer renders an orphaned, ellipsized
  title (e.g. a stray "u…"). `PopupMenuItem` lays its children out
  horizontally, so the built-in label was starved of width by the
  `x_expand` body box. The title now lives inside the vertical body box
  (new `.usbee-empty-state-title` style) and stacks cleanly above the
  hint and command across all three states: "usbeehive not installed",
  "usbeehive daemon not running", and "usbeehive daemon out of date".

## [2.3.0] — 2026-06-08

Requires usbeehive >= 0.9.0 (up from 0.7.0). usbeehive 0.9.0 cut the
D-Bus interface `org.usbeehive.Devices3` → `Devices4` — a narrow break
that renamed two property keys so they stop reading as live
measurements (each is a declared maximum, not instantaneous draw).

### Changed

- Track the Devices4 wire: `INTERFACE_NAME` and the minimum-daemon gate
  `MIN_USBEEHIVE_VERSION` move to `org.usbeehive.Devices4` / `0.9.0`.
  Daemons older than 0.9.0 (the `Devices3` generation) now route into
  the existing "daemon out of date" empty state instead of connecting.
- Property keys renamed to match the daemon, with honest labels:
  `usb_power_ma` → `usb_max_power_ma` (shown as **"Max bus power"**),
  `cable_current` → `cable_max_current` (shown as **"Cable max
  current"**). Both were declared maxima — the USB `bMaxPower` draw
  ceiling and the cable e-marker current rating — that the old labels
  presented as if they were live readings.

## [2.2.1] — 2026-06-08

### Fixed

- Quick Settings tile no longer stays stuck in the "daemon not running"
  empty state after a `usbeehive` restart. The proxy's
  `notify::g-name-owner` handler previously acted only on the owner-lost
  transition; on reconnect the `bus_watch_name` "appeared" callback
  fires before the proxy propagates the new owner, so `_onAppeared`
  returned early and nothing re-drove the snapshot. The handler now
  routes both transitions (lose → `_onVanished`, acquire →
  `_onProxyOwnerAcquired`), each idempotent so a coincident
  watch-appeared call does not double-fire. The preferences window was
  unaffected because it builds a fresh proxy on every open.

## [2.2.0] — 2026-05-26

Requires usbeehive >= 0.7.0 (unchanged from v2.1.0 — the new
`transport.usb4` property is additive on the existing Devices3 wire, so
USBee 2.2.0 runs against both 0.7.0 and 0.8.0 daemons; the USB4 pill
only renders when the 0.8.0 daemon's thunderbolt sysfs scan emits the
flag).

### Added

- `USB 4` pill in the transport pill strip when the daemon emits
  `transport.usb4=true` (usbeehive 0.8.0+). Renders between USB 3 and
  DisplayPort, preserving the locked
  USB → DisplayPort → Thunderbolt pill order.
- `transport.usb4` added to the `HANDLED_BY_DEDICATED_UI` deny-list so
  it never double-renders as a bare property row.
- "Interesting" predicate now fires on `transport.usb4` directly: a
  USB4 link is glance-worthy on its own, alongside DisplayPort
  alt-mode and Thunderbolt.

### Notes

- Active-PDO inference (the other usbeehive 0.8.0 change — nearest-PDO
  matching against live UCSI voltage) needs no client work. USBee's
  existing belt-and-braces active-PDO check (`is_active` OR `index
  === active_pdo_index`) already picks up the daemon's improved
  inference through the same wire fields.
- D-Bus interface name and signature unchanged from v2.1.0.

## [2.1.0] — 2026-05-26

Requires usbeehive >= 0.7.0. USBee now consumes
`org.usbeehive.Devices3`, surfaces cable trust signals, transport-altmode
pills, and the new structured Charger PDO list.

### Changed (breaking — D-Bus interface)

- Hard cut from `org.usbeehive.Devices2` to `org.usbeehive.Devices3`, no
  alias. `MIN_USBEEHIVE_VERSION` bumped to `0.7.0`; 0.6.x daemons fall
  through to the existing "Daemon out of date" empty state.
- `ListDevices` inner-tuple signature gains two trailing fields:
  `a(usuuuub)` for `pdo_list` and `i` for `active_pdo_index` (full
  signature: `a(ssssssssssqqsa(ss)ius(uus)(bsssb)a(usuuuub)i)`).

### Added

- Cable-trust amber detail row appears whenever any
  `cable.trust.zero_vid`, `cable.trust.vid_unknown`, or
  `cable.trust.reserved_bits` flag fires. Always visible — independent
  of the `show-technical-details` toggle, because cable safety is
  glance-priority.
- Transport pill strip at the top of the expanded device row when the
  device exposes a non-baseline transport: a DisplayPort alt-mode flag,
  a Thunderbolt flag, or a Type-C port that only negotiated USB 2.
  Pills render in fixed `USB → DisplayPort → Thunderbolt` order with
  rounded ends and a theme-neutral muted background.
- Structured `Charger PDOs` block renders one row per advertised PDO
  when `pdo_list` is non-empty. PPS / range-voltage PDOs render as
  `5–11 V`; non-Fixed kinds are appended as `(Kind)`. The active PDO
  gets a `◀` marker and a bolder key label (belt-and-braces:
  `is_active` OR `index === active_pdo_index`). Always visible — not
  gated on `show-technical-details`.
- `formatVolts(mv)` and `formatAmps(ma)` helpers in
  `src/device-store.js` joining `formatWatts` (now exported). All
  three share the WR-05 defensive guard for malformed inputs.
- `.usbee-pill-strip`, `.usbee-pill`, and `.usbee-pdo-active` style
  classes in `stylesheet.css`.

### Filtered

- `cable.trust.*` and `transport.*` property-bag keys are filtered out
  of the generic property-bag loop unconditionally (new
  `HANDLED_BY_DEDICATED_UI` deny-list) so they never double-render
  alongside their dedicated handlers. Forward-compat: unknown keys
  still fall through to the generic loop.
- Legacy `charger_max` row is suppressed in the generic loop when the
  structured `pdo_list` is non-empty; still renders for daemons that
  emit `charger_max` without the structured list.

### Notes

- `shell-version` array unchanged at `["46", "47", "48", "49", "50"]`;
  no GNOME Shell API surface change.
- The embedded `IFACE_XML` in `src/dbus-client.js` and the on-disk
  `usbee@bitcreed.us/dbus-iface.xml` are kept byte-equal (less the
  doctype) per the long-standing 04-02 Task 13 invariant.

## [2.0.0] — 2026-05-14

Requires usbeehive >= 0.6.0 (the value declared in `src/dbus-client.js` as
`MIN_USBEEHIVE_VERSION`). USBee refuses to consume any older daemon, surfacing
a dedicated "Daemon out of date" empty state instead. `MIN_USBEEHIVE_VERSION`
is declared in `src/dbus-client.js` and is the single source of truth for
the gate.

### Changed (breaking — D-Bus interface)

- Migrated to `org.usbeehive.Devices2` (was `Devices1`). 19-field structured
  `DeviceEntry` replaces the v1 prose-bullets shape. `Diagnose(port)` return
  type is now `(bsssb)` with a leading present bool.
- Daemon-version gate: USBee reads the `Version` D-Bus property on proxy-ready
  and refuses daemons older than `MIN_USBEEHIVE_VERSION` (currently `0.6.0`).

### Added

- `src/label-table.js` — machine-key to gettext display-label resolver covering
  `serial`, `mount`, `drivers`, `data_role`, `power_mode`, `pd_revision`,
  `plug_orientation`, `pd_contract`, `cable_speed`, `cable_current`,
  `cable_max_power`, `cable_type`, `cable_vendor`, `charger_max`,
  `usb_power_ma`. Unknown keys render the raw key (forward-compatible per
  D-2.0-06).
- `device_class` enum lookup table for symbolic icons (19 daemon variants).
  Daemon-supplied `icon` field is preferred when it passes the
  `SYMBOLIC_ICON_RE` guard.
- `Status::Sourcing` surfaced in the tile subtitle as "Powering: N W out".
  Sourcing entries do not trigger the issue-first sort.
- `primary_driver == ""` flag: an italic "Driver: not bound" row appears at
  the top of the detail panel for devices the daemon could not bind a driver to.
- `device_subclass` detail-panel row when the daemon emits a non-empty subclass
  string.
- New empty-state variant: "Daemon out of date — please update usbeehive" with
  copy distinct from the existing "Daemon not running".
- Forward-compatibility regression test (`src/forward-compat.test.js`)
  asserting unknown enum values fall through to safe defaults.

### Fixed (GNOME 46 compatibility)

- `St.BoxLayout` rows use the boolean `vertical: true/false` property (not the
  `orientation: Clutter.Orientation.*` enum, which is unavailable on GNOME 46).
- `_setOpenedSubMenu` shimmed on both `this.menu` and `this._rowsSection` to
  satisfy the GNOME 46 `QuickMenuToggle` subclass contract.

### Removed (regex layer)

Deleted from `src/device-store.js`:
- `WATT_RE`, `DIRECTION_RE`, `USB_VERSION_RE` (incl. WR-03 lookahead patch),
  `SPEED_RE`
- `parseWatts`, `parseDirection`, `parseLinkSpeed`, `DIAG_PHRASES`

Deleted from `src/popover.js`:
- `keyForBullet` (regex/keyword label-inference helper)

Deleted from `src/device-icon.js`:
- `KEYWORD_MAP` (driver/headline keyword table) and the headline-scan
  resolution path

Preserved (intentional):
- `SYMBOLIC_ICON_RE` in `src/device-icon.js` (security mitigation T-03-01)
- `formatWatts` in `src/device-store.js` (UI formatting helper)

### Notes

- First EGO submission. v1.0, v1.1, and v1.2 were built but never uploaded
  to extensions.gnome.org per CONTEXT D-2.0-08.
- `shell-version` array unchanged at `["46", "47", "48", "49", "50"]`; no
  GNOME Shell API surface change.

## [1.2.0] — 2026-05-13

Initial public release.

### Added
- Quick Settings tile rendering the live USB / USB-C state next to
  Wi-Fi, Bluetooth, and Sound.
- Subtitle line showing live charging wattage and aggregate link
  speed.
- Popover listing every attached USB device and USB-C port with a
  plain-English diagnostic per row.
- D-Bus client for `org.usbeehive.Devices1` with `DeviceAdded`,
  `DeviceRemoved`, and `CapabilityDegraded` signal handling.
- `Gio.bus_watch_name` integration so the tile shows an empty state
  when the `usbeehive` daemon is absent and auto-lights up when it
  appears.
- `MessageTray.Source` notifications for `CapabilityDegraded` events,
  with a "Don't notify for this port" action persisted in GSettings.
- Preferences window (libadwaita) listing per-port mute toggles.
- GSettings schema `us.bitcreed.usbee`.
- Symbolic-icon resolution with daemon-supplied icon trust + keyword
  fallback (keyboard, mouse, storage, audio, phone, etc.).
- GNOME Shell 46, 47, 48, 49, and 50 support.

[3.2.0]: https://github.com/abrauchli/usbee/releases/tag/v3.2.0
[3.1.0]: https://github.com/abrauchli/usbee/releases/tag/v3.1.0
[3.0.0]: https://github.com/abrauchli/usbee/releases/tag/v3.0.0
[2.11.0]: https://github.com/abrauchli/usbee/releases/tag/v2.11.0
[2.10.0]: https://github.com/abrauchli/usbee/releases/tag/v2.10.0
[2.9.0]: https://github.com/abrauchli/usbee/releases/tag/v2.9.0
[2.8.0]: https://github.com/abrauchli/usbee/releases/tag/v2.8.0
[2.7.1]: https://github.com/abrauchli/usbee/releases/tag/v2.7.1
[2.7.0]: https://github.com/abrauchli/usbee/releases/tag/v2.7.0
[2.6.0]: https://github.com/abrauchli/usbee/releases/tag/v2.6.0
[2.5.0]: https://github.com/abrauchli/usbee/releases/tag/v2.5.0
[2.4.0]: https://github.com/abrauchli/usbee/releases/tag/v2.4.0
[2.3.1]: https://github.com/abrauchli/usbee/releases/tag/v2.3.1
[2.3.0]: https://github.com/abrauchli/usbee/releases/tag/v2.3.0
[2.2.1]: https://github.com/abrauchli/usbee/releases/tag/v2.2.1
[2.2.0]: https://github.com/abrauchli/usbee/releases/tag/v2.2.0
[2.1.0]: https://github.com/abrauchli/usbee/releases/tag/v2.1.0
[2.0.0]: https://github.com/abrauchli/usbee/releases/tag/v2.0.0
[1.2.0]: https://github.com/abrauchli/usbee/releases/tag/v1.2.0
