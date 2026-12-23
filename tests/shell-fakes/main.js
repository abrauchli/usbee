// SPDX-License-Identifier: GPL-3.0-or-later
// tests/shell-fakes/main.js
//
// Test-only stand-in for resource:///org/gnome/shell/ui/main.js: only
// messageTray.add(), which src/notifier.js calls. See messageTray.js here.

export const messageTray = {
    // Every source ever added, oldest first.
    sources: [],
    add(source) {
        this.sources.push(source);
    },
};
