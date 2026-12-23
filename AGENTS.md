# USBee

A GNOME Quick Settings tile that shows what each attached USB device and
USB-C port can do: link speed, power draw, charging diagnostics, and what
holds a device back. All of its USB knowledge comes from the
[`usbeehive`](https://github.com/abrauchli/usbeehive) daemon over D-Bus.

**Core value:** a glanceable answer to "is this the fast port?" and "why is my
laptop charging slowly?", without opening a terminal.

## Constraints

- **License:** GPL-3.0-or-later.
- **GNOME Shell 46 to 50.** `shell-version` in `usbee@bitcreed.us/metadata.json`
  is the source; test on a new Shell before adding it there.
- **ES modules and GJS only.** No bundled binaries, no minified or obfuscated
  code, documented Shell interfaces only (`QuickSettings`, `PopupMenu`,
  `MessageTray`), no private internals such as `Main.panel._*`.
- **`prefs.js` is the only file that imports Gtk or Adw**, because it runs in
  its own process. That process cannot resolve the Shell's
  `resource:///org/gnome/shell/` URIs, so `prefs.js` may import only the `src/`
  modules that need none: today `daemon-status.js`, `service-probe.js`,
  `notify-policy.js` and `rate-ignores.js`.
- **usbeehive owns the hardware.** USBee reads the interface
  `org.usbeehive.Devices6` and nothing in `/sys` or udev. The minimum daemon
  version and the interface generation are in `src/daemon-status.js`. A feature
  that needs real logic about USB goes into the daemon first.
- **Never block the Shell:** no synchronous D-Bus on its main loop, no
  subprocesses. React to signals instead of polling.
- **Every name watch, timeout and signal handler** of the Shell process goes
  through `src/signal-registry.js`, so that `disable()` releases it. Only a
  handler on a widget USBee itself destroys may do without.
- **Notifications** use `MessageTray`, never `Gio.Notification`.
- **Settings:** the GSettings schema `org.gnome.shell.extensions.usbee`.
- **Every user-visible string** goes through gettext, with `.format()` for its
  values: `_('Connected: %s').format(name)`. Never a template literal;
  `xgettext` skips those silently. English is the only language for now.
- **Daemon text is untrusted.** It reaches the Shell as plain text only, and in
  `prefs.js` it is clamped and markup-escaped, because Adwaita subtitles parse
  Pango markup.

## Modules

`extension.js` mounts and destroys everything. `prefs.js` is the preferences
window. The files in `src/`, by where they load, which also decides how they
are tested:

**No imports, or only modules of this group** (load anywhere):

- `charging-policy.js`: battery, charger and contract decisions
- `daemon-status.js`: version gate, lifecycle states, install commands
- `entry-kinds.js`: network, display and Thunderbolt entries; the Features gate
- `link-verdict.js`: data rate, hubs, alt modes, place in the USB tree
- `notify-policy.js`: what deserves a notification, mutes, their migration
- `property-policy.js`: which `section.key` shows, and in which tier
- `rate-ignores.js`: the devices whose speed mismatch is ignored
- `renumber-coalescer.js`: pairs the events of a display or dock that moved
- `store-mutations.js`: pure list operations of the store
- `tile-policy.js`: which finding the tile shows
- `wire-unpack.js`: the one place that unpacks `GLib.Variant`s

**Only `gi://` besides those** (load under bare gjs):

- `dbus-client.js`: connection, version gate, signals, snapshots
- `device-icon.js`: device class to icon
- `service-probe.js`: is usbeehived installed, start it, which interface it serves
- `signal-registry.js`: everything `disable()` must release

**Also the Shell's gettext** (tests load them through a stub):

- `device-store.js`: the device list and the tile text
- `label-table.js`: labels and value formatting
- `verdict-text.js`: every sentence about a verdict

**Shell UI:**

- `notifier.js`: message tray notifications (tested over fakes)
- `tile.js`: the Quick Settings tile
- `popover.js`: the device list and its details
- `empty-state.js`: what the popover shows without a daemon

Colors: `stylesheet.css` holds the rules. The Shell loads `stylesheet-dark.css`
or `stylesheet-light.css`, which import it; a white overlay in the first needs
a black twin in the light one.

## Tests

From the repository root:

```sh
for t in tests/*.test.js; do gjs -m "$t" || break; done
```

- CI runs the same loop, so a new `tests/*.test.js` needs no registration, but
  it must run without a daemon, a session bus or a Shell.
- `tests/shell-stub.js` imports a copy of `src/` with the Shell's gettext
  replaced by a stub, and `ui/main.js` and `ui/messageTray.js` by the fakes in
  `tests/shell-fakes/`. This is how the gettext group and `notifier.js` run.
- `popover.js`, `tile.js`, `empty-state.js` and `prefs.js` have source-text
  guards only. Put a decision into a module that loads under gjs, and test it
  there.
- CI also runs `shexli`, the lint of extensions.gnome.org (`ci.yml`).

## Distribution status

USBee is **not published on extensions.gnome.org**. A release ends at the
GitHub Release, and users install its zip. The rules of that site (no binaries,
readable code, documented interfaces) are kept because they are sound and leave
a submission possible.

In `usbee@bitcreed.us/metadata.json`, `version` is a plain integer that grows
by 1 per release, and `version-name` is the semantic version people see.

## Packing and local install

Keep this command identical to the one in `.github/workflows/release.yml` and
in `README.md` (`tests/stylesheet.test.js` compares them):

```sh
gnome-extensions pack usbee@bitcreed.us \
  --podir=../po \
  --extra-source=src \
  --extra-source=icons \
  --extra-source=stylesheet-dark.css \
  --extra-source=stylesheet-light.css \
  --force
```

- **A wrong `--extra-source` path is silently ignored**: pack exits 0 and
  prints nothing. Look into the zip before installing it:

  ```sh
  unzip -Z1 usbee@bitcreed.us.shell-extension.zip
  ```

  It must list `src/dbus-client.js`, `icons/usb-symbolic.svg`,
  `schemas/org.gnome.shell.extensions.usbee.gschema.xml`, `stylesheet.css`,
  `stylesheet-dark.css` and `stylesheet-light.css`. `release.yml` checks the
  same paths.
- `dbus-iface.xml` is not packed on purpose. The extension uses the `IFACE_XML`
  literal in `src/dbus-client.js`; the file is its reference copy, and a test
  keeps the two equal.

Install for the current user:

```sh
gnome-extensions install --force usbee@bitcreed.us.shell-extension.zip
```

- **`--force` deletes through a symlink.** If the installed extension is a
  symlink to this repository, the command empties `usbee@bitcreed.us/` here
  before it unpacks. Check first:

  ```sh
  ls -ld ~/.local/share/gnome-shell/extensions/usbee@bitcreed.us
  ```

  With a symlink, skip the install (the working tree is live at the next login
  anyway) or remove the link itself with plain `rm`, never `rm -rf`. To
  recover: `git checkout -- 'usbee@bitcreed.us/'`, which loses uncommitted work.
- **`gnome-extensions info` shows the loaded version**, not the installed one,
  until the Shell restarts (Wayland: log out and in; Xorg: `Alt+F2`, `r`). To
  see what is on disk, read `metadata.json` in the installed directory.
- **The preferences need no Shell restart**, but their process outlives the
  window and caches the modules, so a second launch runs the old code. End it
  first:

  ```sh
  pkill -f org.gnome.Shell.Extensions
  gnome-extensions prefs usbee@bitcreed.us
  ```

  Errors land in `journalctl --user`. The tile and the popover do need a Shell
  restart.

## Translation template

Regenerate `po/usbee@bitcreed.us.pot` when user-visible strings change, with
exactly this command:

```sh
xgettext --from-code=UTF-8 --package-name=USBee \
  -o po/usbee@bitcreed.us.pot \
  usbee@bitcreed.us/prefs.js usbee@bitcreed.us/src/*.js
```

- `prefs.js` comes first. Another order reorders the whole file and hides the
  real change in a diff of several hundred lines.
- No `--package-version`, on purpose: nothing reads that header field, and it
  would only go stale.
- Never edit the template by hand. The diff may show the creation date, line
  references and the strings you touched, nothing else.

## Release

1. In `metadata.json`, raise `version-name` (semantic) and `version` (by 1).
2. In `CHANGELOG.md`, turn `## [Unreleased]` into `## [X.Y.Z] — YYYY-MM-DD` and
   add the `[X.Y.Z]:` link at the bottom. This section becomes the release
   notes.
3. Commit as `chore: release vX.Y.Z`.
4. Create an annotated tag `vX.Y.Z` with the changelog section as its message.
   The tag must equal `version-name`, or the workflow stops.
5. Push the tag. `release.yml` checks the version, runs the tests, packs, checks
   the zip contents and creates the GitHub Release with the zip attached.

The zip is never committed, and `.planning/` is not part of it.

## Working in this repository

- Product changes (features, fixes, refactors, tests) go through a GSD command,
  such as `/gsd-quick` or `/gsd-debug`, so that `.planning/` stays in sync.
- `.planning/research/STACK.md` is the original stack research. It explains
  early choices and is partly outdated; where it disagrees with the code, the
  code is right.
