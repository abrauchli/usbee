---
phase: 261223-lio
plan: 01
wave: 1
quick_id: 261223-lio
slug: fix-the-8-verified-review-findings-in-usbee-bitcreed-us-src
date: 2026-12-23
status: planned
batch_mode: quick-batch
type: execute
# Nothing here needs a sibling's result. The siblings 261223-lim and 261223-lin
# touch some of the same files (tests/shell-text.test.js, the .pot), so the batch
# runs them first; this plan finds everything by symbol, not by line number.
depends_on: []
files_modified:
  - usbee@bitcreed.us/src/verdict-text.js
  - tests/shell-text.test.js
  - tests/entry-kinds.test.js
  - po/usbee@bitcreed.us.pot
autonomous: true
must_haves:
  truths:
    - "With contract_ma 5000 and requested_ma 3000, the charging row and the notification title both read 'No cable e-marker visible; charging held to 3 A'. Without requested_ma they read 'No cable e-marker visible', even when contract_ma is present. (F1, F2)"
    - "A sink_limit verdict reads 'Device requests 45 W of a 100 W contract', or 'Device requests less than the contract allows' when a figure is missing. No sentence calls the requested power a draw. (F3)"
    - "A fine verdict with a contract reads 'Charging at up to 65 W'. (F4)"
    - "An unknown_mode verdict that carries the live mode reads 'The monitor's top mode is not known'; one without a live mode reads 'Current mode not known'. (F5)"
    - "When the live mode has at least the top mode's pixels, below_monitor_maximum and adapter_limit both read 'Running at 3840x2160 @ 60 Hz; the monitor's native picture runs at up to 3440x1440 @ 100 Hz'. With fewer pixels the three existing sentences are unchanged. (F6)"
    - "A below_adapter_maximum row says 'below the 1 Gb/s the adapter advertises', whether or not adapter_max_mbps is higher. (F7)"
    - "The limiting-hub sentence is composed in one function; the Link culprit row and the Ethernet Detail row both call it and give the same text. (F8)"
    - "po/usbee@bitcreed.us.pot equals a fresh run of the AGENTS.md command except for POT-Creation-Date, and every tests/*.test.js suite passes."
  artifacts:
    - path: usbee@bitcreed.us/src/verdict-text.js
      provides: "The corrected charging, display and network sentences and limitingHubText()"
      contains: "function limitingHubText(facts, headlineOf)"
    - path: tests/shell-text.test.js
      provides: "Runtime cases for chargingRowText, displayVerdictText, networkLinkRowText and dataRateCulpritText"
      contains: "displayVerdictText"
    - path: po/usbee@bitcreed.us.pot
      provides: "The regenerated template"
      contains: "No cable e-marker visible"
  key_links:
    - from: usbee@bitcreed.us/src/verdict-text.js
      to: usbee@bitcreed.us/src/verdict-text.js
      via: "verdictNotificationText() builds the charging title from chargingRowText().value, so F1 and F2 fix the popover row and the notification in one place"
      pattern: "chargingRowText\\(verdict\\)"
    - from: usbee@bitcreed.us/src/popover.js
      to: usbee@bitcreed.us/src/verdict-text.js
      via: "dataRateCulpritText() and networkLinkRowText() are called with headlineResolver(ctx) and pass it on to limitingHubText()"
      pattern: "headlineResolver\\(ctx\\)"
---

<objective>
Fix the 8 review findings in `usbee@bitcreed.us/src/verdict-text.js` (source: `.planning/review-findings/03.md`).

Purpose: seven sentences in the popover and in one notification say something the daemon did not report: the wrong current, a guess stated as a fact, a request stated as a measurement, a mode called "below" a smaller one. The eighth finding is a duplicated sentence builder.
Output: corrected sentences with runtime tests, one shared hub helper, and a regenerated translation template.
</objective>

<execution_context>
@~/.claude/gsd-core/workflows/execute-plan.md
@~/.claude/gsd-core/templates/summary.md
</execution_context>

<context>
@AGENTS.md
@.planning/STATE.md
@.planning/review-findings/03.md
@usbee@bitcreed.us/src/verdict-text.js
@tests/shell-text.test.js

## Finding coverage

All 8 were checked against the source at af410fe and against the usbeehive producer code. All 8 still apply; none is skipped. Re-check each one before editing, because the two sibling items run first.

| ID | Finding | Severity | Task |
|----|---------|----------|------|
| F1 | "held to" shows contract_ma instead of requested_ma | Major | 1 |
| F2 | A missing e-marker is stated as fact | Minor | 1 |
| F3 | Requested power is worded as measured draw | Minor | 1 |
| F4 | `fine` claims charging at the full contract | Minor | 1 |
| F5 | `unknown_mode` always blames the current mode | Minor | 2 |
| F6 | A refresh shortfall reads as "below" a smaller mode | Minor | 2 |
| F7 | The advertised maximum is called what the adapter supports | Nit | 2 |
| F8 | The limiting-hub sentence is composed twice | Nit | 2 |

Every string change also needs the .pot regenerated (Task 3).

## What the daemon sends (usbeehive `src/verdict.rs`, `src/diagnostic.rs`)

- `cable_no_emarker` carries `contract_ma` and `requested_ma`. It is raised only when contract_ma is above 3100 and requested_ma is from 2900 to 3100. A figure of 0 is not sent.
- `sink_limit` carries `requested_mw` and `contract_mw`; `fine` carries `contract_mw` only.
- `unknown_mode` carries the `max_*` facts when the top mode is known. It carries the `live_*` facts only when the live mode was read and the top mode is unknown. With neither, it has no facts.
- `below_monitor_maximum` and `adapter_limit` carry all six mode facts. They are also raised when the live mode has at least the top mode's pixel count (width x height) and only the refresh rate is lower.
- `below_adapter_maximum` always carries `advertised_max_mbps`; `adapter_max_mbps` is optional and can be higher.

## Rules of the code

- Every user-visible sentence is a literal inside `_('…')` followed by `.format(…)`; never a template literal. A string that contains an apostrophe uses double quotes, as in `_("Don't list ports with nothing attached")` in prefs.js.
- `tests/shell-text.test.js` loads `verdict-text.js` through `tests/shell-stub.js`, whose gettext returns the English text, so its assertions compare English sentences.
- `tests/entry-kinds.test.js` and `tests/notify-policy.test.js` check parts of `verdict-text.js` as source text. The `case '…':` lines, the exported signatures and `displayVerdictText`'s read of `verdict.summary` must survive the edits.
- The two sibling items change `tests/shell-text.test.js` (its import block among others). Merge into what is there.

## Limits

This is a public repository: no local filesystem paths in code, commits or planning files. Never push. Never install the extension or restart the Shell. Do not create a CLAUDE.md. Commit per task with explicit paths after `--`, test and fix together, after the failing run has been seen. Record the failing assertion names in the SUMMARY.
</context>

<tasks>

<task type="tracer" tdd="true">
  <name>Task 1: Charging sentences say only what the daemon reported (F1-F4)</name>
  <files>tests/shell-text.test.js, usbee@bitcreed.us/src/verdict-text.js</files>
  <read_first>
    usbee@bitcreed.us/src/verdict-text.js: `chargingRowText` (cases cable_no_emarker, sink_limit, fine) and the charging branch of `verdictNotificationText`.
    tests/shell-text.test.js: the header comment, the `importWithShellStub` destructuring and the first section, for the style of the cases.
  </read_first>
  <behavior>
    chargingRowText, reading `.value` unless stated:
    - cable_no_emarker, severity warning, {contract_ma: 5000, requested_ma: 3000}: 'No cable e-marker visible; charging held to 3 A'; detail stays 'Cables without an e-marker are limited to 3 A.'
    - cable_no_emarker, {contract_ma: 5000}: 'No cable e-marker visible'
    - sink_limit, {requested_mw: 45000, contract_mw: 100000}: 'Device requests 45 W of a 100 W contract'
    - sink_limit, {contract_mw: 100000}: 'Device requests less than the contract allows'
    - fine, {contract_mw: 65000}: 'Charging at up to 65 W'
    - fine, {}: 'Charging normally' (unchanged, passes before the fix too)
    verdictNotificationText('charging', the first verdict, {headline: 'X', portNumber: 0}):
    - title 'USB-C Port 0 — No cable e-marker visible; charging held to 3 A'
  </behavior>
  <action>
    First add a section "chargingRowText" to tests/shell-text.test.js with the cases above, add `chargingRowText` to the verdict-text.js names taken from importWithShellStub, and add a line for the charging sentences to the coverage list in the header comment. Run the suite and confirm that every new case except the 'Charging normally' one fails, and that the first fails because the row names 5 A.

    Then edit chargingRowText:
    - F1 (Major): in the cable_no_emarker case read the `requested_ma` fact instead of `contract_ma`, name the local for it, and use it both for the null check and for formatAmps. contract_ma is the current the active PDO allows; requested_ma is what the cable holds the device to. The function then no longer reads contract_ma; do not add it back as a fallback, since that would restore the wrong figure.
    - F2: hedge both variants, exactly 'No cable e-marker visible; charging held to %s' and 'No cable e-marker visible'. The daemon cannot tell a cable without an e-marker from firmware that exposes no cable node. Leave the detail sentence as it is; it is true of such cables in general.
    - F3: word sink_limit as a request, exactly 'Device requests %s of a %s contract' and 'Device requests less than the contract allows', and update the example in its translator comment to match ("Device requests 15 W of a 65 W contract").
    - F4: word fine with a contract as exactly 'Charging at up to %s', and update the example in its translator comment ("Charging at up to 65 W"). `fine` is also what the daemon reports when the request is unknown, so the row must not claim the full contract is used.

    verdictNotificationText needs no edit: it takes its title from chargingRowText.
  </action>
  <verify>
    <automated>node --check usbee@bitcreed.us/src/verdict-text.js && gjs -m tests/shell-text.test.js && gjs -m tests/notify-policy.test.js && gjs -m tests/charging-policy.test.js</automated>
  </verify>
  <done>The six new-wording cases were seen failing before the fix and pass after it. The popover row and the notification title give the same corrected sentence. The three suites exit 0.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Display and network sentences, and one limiting-hub helper (F5-F8)</name>
  <files>tests/shell-text.test.js, tests/entry-kinds.test.js, usbee@bitcreed.us/src/verdict-text.js</files>
  <read_first>
    usbee@bitcreed.us/src/verdict-text.js: `dataRateCulpritText`, `networkLinkRowText`, `modeFact` and `displayVerdictText`, each with its doc comment.
    tests/entry-kinds.test.js: the sections "structure: the display text" and "structure: the network verdict text".
  </read_first>
  <behavior>
    TOP is max 3440x1440 at 100 Hz. displayVerdictText, reading `.value`:
    - unknown_mode with only live 1920x1080 at 60: "The monitor's top mode is not known"
    - unknown_mode with only TOP, and with no facts: 'Current mode not known' (unchanged)
    - TOP and live 3840x2160 at 60, for below_monitor_maximum, for adapter_limit with culprit adapter, and for adapter_limit with culprit unknown: "Running at 3840x2160 @ 60 Hz; the monitor's native picture runs at up to 3440x1440 @ 100 Hz"
    - TOP and live 3440x1440 at 60 (same pixels), below_monitor_maximum: "Running at 3440x1440 @ 60 Hz; the monitor's native picture runs at up to 3440x1440 @ 100 Hz"
    - TOP and live 2560x1440 at 60 (fewer pixels), unchanged:
      - below_monitor_maximum: 'Running at 2560x1440 @ 60 Hz, below the 3440x1440 @ 100 Hz the monitor supports'
      - adapter_limit, culprit adapter: 'The adapter limits this display to 2560x1440 @ 60 Hz; the monitor supports 3440x1440 @ 100 Hz'
      - adapter_limit, culprit unknown: 'Limited to 2560x1440 @ 60 Hz; the monitor supports 3440x1440 @ 100 Hz'
    - adapter_limit with dp_lanes 2 and live 3840x2160 at 60: detail 'DisplayPort on 2 lanes' (unchanged)
    - below_monitor_maximum with only the live facts: 'Running below the top mode the monitor supports' (unchanged)
    networkLinkRowText('100 Mb/s full duplex', …):
    - below_adapter_maximum with net_speed_mbps 100, advertised_max_mbps 1000, adapter_max_mbps 2500: '100 Mb/s full duplex, below the 1 Gb/s the adapter advertises'
    Limiting hub, with a resolver that knows 'usb:1' as 'Dock hub': dataRateCulpritText (below_capability, culprit hub) and the detail of networkLinkRowText (usb_link_limits, culprit hub) are equal for each of:
    - limiting_hub_id 'usb:1': 'Limited by the hub Dock hub'
    - limiting_hub_id 'usb:9', and no limiting_hub_id: 'Limited by a slower hub on the path'
  </behavior>
  <action>
    First add the cases above to tests/shell-text.test.js in two sections (display; network and hub), with `displayVerdictText`, `networkLinkRowText` and `dataRateCulpritText` added to the imported names and the header's coverage list extended. Run the suite: the unknown-top-mode case, the four refresh-shortfall cases and the adapter-advertises case must fail; the unchanged cases and the hub cases pass already and guard the refactoring.

    Then edit verdict-text.js:
    - F5: in the unknown_mode case return "The monitor's top mode is not known" when `live` is not empty, else keep the present sentence. The daemon sends the live facts with this code only when the top mode is the unknown one. Correct the unknown_mode line of the doc comment: one of the two modes is unknown, and the live facts tell which.
    - F6: let below_monitor_maximum and adapter_limit share one branch, keeping both `case` lines. In order: when either mode is unknown, the present sentence without modes; when live width x height is at least max width x height, the one neutral sentence "Running at %s; the monitor's native picture runs at up to %s" with live then top; otherwise the three present sentences chosen by code and culprit, unchanged. Compute the pixel counts only after both modes are known, since only then are the four size facts known to be positive integers. Give the new sentence a translator comment with the 3840x2160 and 3440x1440 example, and a code comment with the reason: the shortfall is the refresh rate, and "below" a smaller picture would be false. The neutral sentence applies to culprit adapter too, as the finding asks. Update both lines of the doc comment.
    - F7: change the below_adapter_maximum sentence with a figure to exactly '%s, below the %s the adapter advertises', in every case and without reading adapter_max_mbps. Update its translator comment and the below_adapter_maximum line of the function's doc comment to say "advertises". The sentence without a figure stays.
    - F8: extract a module-private function limitingHubText(facts, headlineOf) above dataRateCulpritText. It reads limiting_hub_id through daemonText, resolves it when headlineOf is a function, and returns the sentence with the hub's name or the one without it; its body is the present code of the two callers, with the translator comment. Call it for culprit hub from dataRateCulpritText and from the usb_link_limits case of networkLinkRowText.

    In tests/entry-kinds.test.js the guard that networkLinkRowText contains the hub sentence no longer holds. Replace it with two: networkLinkRowText calls limitingHubText(facts, headlineOf), and the gettext call for 'Limited by the hub %s' occurs exactly once in verdict-text.js.
  </action>
  <verify>
    <automated>node --check usbee@bitcreed.us/src/verdict-text.js && gjs -m tests/shell-text.test.js && gjs -m tests/entry-kinds.test.js && gjs -m tests/notify-policy.test.js && gjs -m tests/forward-compat.test.js</automated>
  </verify>
  <done>The six new-wording cases were seen failing before the fix and pass after it. The unchanged sentences still pass. limitingHubText is the only place that composes the hub sentence. The four suites exit 0.</done>
</task>

<task type="auto">
  <name>Task 3: Regenerate the translation template and run the full suite</name>
  <files>po/usbee@bitcreed.us.pot</files>
  <read_first>AGENTS.md: the section on regenerating the translation template.</read_first>
  <action>
    Regenerate po/usbee@bitcreed.us.pot with the exact xgettext command from AGENTS.md, run from the repository root: prefs.js first, no package version. Do not edit the file by hand. If it conflicts with a sibling's version, regenerate it instead of merging.

    Read the diff. It must hold only the creation date, line references, translator comments and these msgid changes: six reworded strings (two for the e-marker, two for the request, one for "up to", one for the adapter's advertised maximum) and two new ones (the refresh shortfall and the unknown top mode). If a sibling left the template behind its own source changes, name those extra msgids in the SUMMARY.

    Then run every suite once, as CI does, through `heavy`. Start it in the background and wait for its exit status: at plan time it waited more than 10 minutes for room, longer than a foreground call may take. Fix any failure this item caused at its root; report one it did not cause.
  </action>
  <verify>
    <automated>T=$(mktemp -d) && xgettext --from-code=UTF-8 --package-name=USBee -o "$T/fresh.pot" usbee@bitcreed.us/prefs.js usbee@bitcreed.us/src/*.js && diff -I 'POT-Creation-Date' po/usbee@bitcreed.us.pot "$T/fresh.pot" && msgfmt --check-format -o /dev/null po/usbee@bitcreed.us.pot && test "$(grep -cE '^msgid "(No cable e-marker visible|Device requests |Charging at up to |%s, below the %s the adapter advertises|Running at %s; the monitor|The monitor.s top mode is not known)' po/usbee@bitcreed.us.pot)" -ge 8 && heavy sh -c 'for t in tests/*.test.js; do echo "== $t"; gjs -m "$t" || exit 1; done' # [HEAD=0 EXPECT>=8 @af410fe]</automated>
  </verify>
  <done>The template equals a fresh extraction apart from the creation date, holds the eight new msgids, and passes msgfmt. All suites exit 0.</done>
</task>

</tasks>

<threat_model>
## Trust Boundaries

| Boundary | Description |
|----------|-------------|
| USB device or monitor → usbeehive → verdict-text.js | Headlines and facts come from hardware descriptors over the session bus; a device chooses its own product string |

## STRIDE Threat Register

| Threat ID | Category | Component | Severity | Disposition | Mitigation Plan |
|-----------|----------|-----------|----------|-------------|-----------------|
| T-261223-lio-01 | Tampering | limitingHubText (hub headline in a sentence) | low | mitigate | The headline goes through daemonText and is only an argument of `.format`, never the format string; callers put the result into St `.text` or a notification with markup off, as before |
| T-261223-lio-02 | Denial of service | displayVerdictText pixel comparison | low | mitigate | It runs only after formatMode accepted both modes, so absent, zero or non-integer sizes take the sentence without modes; a Task 2 case covers the missing top mode |
| T-261223-lio-SC | Tampering | npm/pip/cargo installs | low | accept | No task installs a package |
</threat_model>

<verification>
- The verify command of each task, and the full suite once in Task 3.
- `git status --short` shows no change from this item outside `files_modified` and its own planning folder.
- Not checked live: the popover would need a Shell restart, which this item must not do. The runtime tests read the same strings the popover and the notifier receive.
</verification>

<success_criteria>
- All 8 findings are fixed; F1 has a test that failed first with the 5 A figure.
- Every changed sentence has a runtime case in tests/shell-text.test.js.
- The template matches the source, and all suites pass.
</success_criteria>

<output>
Create `.planning/quick/261223-lio-fix-the-8-verified-review-findings-in-usbee-bitcreed-us-src/261223-lio-SUMMARY.md` when done, with one line per finding (F1-F8).
</output>
