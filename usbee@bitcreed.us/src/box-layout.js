// SPDX-License-Identifier: GPL-3.0-or-later

import Clutter from 'gi://Clutter';
import St from 'gi://St';

// GNOME 46 and 47 have only 'vertical'. GNOME 51 removed it.
const verticalOrientation = St.BoxLayout.find_property('orientation')
    ? {orientation: Clutter.Orientation.VERTICAL}
    : {vertical: true};

export function verticalBoxLayout(params) {
    return new St.BoxLayout({...params, ...verticalOrientation});
}
