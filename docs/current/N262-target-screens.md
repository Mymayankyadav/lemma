## N262 · Target screens, existing Beta testing and four colour themes

Owner follow-up, 29 November 2026 · Agent: chat-7305#m4xq.

The owner requested that PR #1903 achieve the attached Today, first-run, Atlas map and Layers, Path, Tutor reading/scratch and Calendar screens, including the additional ZIP references. Three GPT-6.2 Sol agents at max effort work on Today/Calendar, Atlas/Path and Tutor; integration, shared components, theme switching and validation are coordinated in the same branch.

### Rollout

The dedicated `uiFoundations`, `uiScreens` and `todayNextStep` flags are removed. The existing Settings → Advanced → Beta testing preference controls the complete UI preview, including route/loading behavior, sheets, shared states and the target screens. It applies immediately and persists on the device. Unrelated feature flags and backend release checks remain in place.

### Colour themes

Settings → Appearance includes Warm Paper, Warm Graphite, Catppuccin Latte and Catppuccin Latte Dark from the owner's four-theme swatch attachment. Day/Night/Auto operates within the selected colour family. Palette roles and the small theme catalogue are generated from `design-tokens.json`; the saved palette is applied before the app paints and to browser chrome. The warm beta palette retains the earlier approved Option A surface hierarchy.

### Implemented screens

| Reference | Implementation and actual actions | Rendered evidence |
| --- | --- | --- |
| Today, next step | Scheduler-backed Checks → Learn → Practice → Close ribbon; review round preview; next learning step; planned block; time ruler; compact day timeline; Continue paths. Start review uses the same batch selection as its preview. | [Today](N262-target-screens/01-today.png) |
| Atlas map | Focused prerequisite and dependent neighbourhood, real supporting concepts, subject shortcut, Search/List bar, Layers/Recentre, compact checkpoint peek and the main navigation dock. Manual pins retain their stored positions. | [Atlas](N262-target-screens/02-atlas.png) |
| Atlas Layers | Constellations/Themes/Bridges previews, Show and Kind filters, stale switch, status key, and the existing advanced map options. | [Layers](N262-target-screens/03-atlas-layers.png) |
| Tutor reading, including ZIP reference 04 | Compact checkpoint/presence/timer header, pinned current question, readable maths, learner drawings and photos, reply actions, and the composer. | [Reading](N262-target-screens/04-tutor-reading.png) |
| Tutor scratch | Attachment chip, labelled Scratch/Photo/Hint/Stuck/Symbols/Keys tools, pen controls, dotted paper, expand/collapse and direct drawing submission. Colours and widths belong to each stroke and survive recovery, erasing, undo and PNG export. | [Scratch](N262-target-screens/05-tutor-scratch.png) |
| Path | Inline subject heading, progress/target, counted tabs, completed stage disclosure, active checkpoint, tutor proposal review, upcoming checkpoints, collapsed later stages and docked tutor/review actions. Exam setup remains available through More actions when there is no active exam. | [Path](N262-target-screens/06-path.png) |
| Calendar Day | Date/view controls, Schedule/Tasks, week strip, overdue and suggested-time actions, inline suggested blocks, current-time line and overlapping booked/busy events. Month retains its date targets and logged-study legend. | [Day](N262-target-screens/07-calendar-day.png) |
| Today, first run | Three real setup steps, Start a path, example workspace, tutor settings, study availability and Quick focus. Fresh-workspace state no longer inherits a demo connector heartbeat. | [First run](N262-target-screens/09-today-first-run.png) |

Reference 08's shared elements are integrated into these flows: loop ribbon; reusable ruler pickers; weekday capacity painter; truthful tutor presence and copyable handoff; attachment chips and ink tray; map controls; docked action bars; Undo toasts; disclosure rows; and search actions that create a task or open a tutor handoff. The weekday painter follows the saved week-start preference, supports pointer dragging and one-minute keyboard steps, and preserves seven whole-minute values from 0 to 1440. Weekday/weekend presets and Copy last week use the existing save and conflict-handling paths.

Displayed counts and estimates follow the saved workspace. For example, the seeded Today screenshot previews a 20-card review round under its existing after-exam cap while the dock reports 23 cards due. The preview and launched round agree.

### Four-theme evidence

[Settings selector](N262-target-screens/10-settings-themes.png) · [Warm Paper](N262-target-screens/11-today-warm-paper.png) · [Warm Graphite](N262-target-screens/01-today.png) · [Catppuccin Latte](N262-target-screens/12-today-catppuccin-latte.png) · [Catppuccin Latte Dark](N262-target-screens/13-today-catppuccin-latte-dark.png).

The captured pages use the real Settings selection and application rendering. The phone viewport is 390 × 844; the demo clock is 9 November 2026 at 13:43 Asia/Kolkata to match the references. These are implementation review captures, separate from the approved-baseline workflow. The capture manifest records image dimensions and hashes.

### Validation

- The production build, PWA release-artifact verification, asset lint, TypeScript, source lint, generated-token drift check, semantic contrast checks and static design thresholds pass. The generated TypeScript theme catalogue is recognized as a token source alongside the generated CSS; the existing design thresholds are unchanged.
- CI checkpoints `190b964` and `1ece04a` each passed all 3,988 unit tests across 613 files. The local UI/shell suite also covered 575 tests; the heavy 600-concept layout passed in isolation after a loaded parallel run exceeded its normal test timeout. Route lifetime assertions now wait for the actual completed entrance, retaining the single-mount/no-unmount checks.
- The 65-case shared browser sweep passed after the six reported integration issues were repaired and rechecked. Additional Atlas label, Layers, Path proposal, and dock checks pass on phone and tablet. Timing-sensitive Atlas and reduced-motion cases were rerun with one worker, without changing their assertions or timing limits.
- Today/Calendar passed 25 production browser checks, five focused follow-ups including 200% text and animation, and both weekday save/copy flows. Tutor passed 21 targeted Chromium checks and 54 unit checks, including mixed-brush IndexedDB recovery and the colours in the submitted PNG.
- Four-palette axe scans cover Today, first run, Calendar Day/Month, Tutor reading/scratch and Appearance. The painter modal is also checked. Scrollable maths now exposes keyboard focus for either overflowing axis while fitting formulas remain outside Tab order. Atlas/Layers/Path are checked on phone and tablet.
- The current integrated production build also passes after the combined Beta follow-up. On `1ece04a`, Android, gallery snapshots, review screenshots, smoke flows, SQL and all four design/accessibility gates pass.
- The old UI flag names are absent from the flag catalogue and ignored by overrides. Browser checks toggle the existing Beta switch, switch every colour theme, reload the page, and exercise Auto within the selected family.

The broad CI follow-up also checks older Beta scenarios against the combined preview. Appearance pixel tests select the exact Theme group alongside the new Colour theme selector. Cold navigation checks its immediate destination skeleton and delayed progress line; the desktop rail exit is exercised with native view transitions unavailable. Atlas editor checks retain the title-first focus, keyboard loop and Escape restoration. Geometry, focus and contrast thresholds are unchanged; loading checks now assert the immediate Beta shell and its delayed progress line. The settled landscape review recommendation keeps its primary action in the first 60% of the screen. Enabled Cancel buttons retain their outlined footer paint, and the Warm Night lifted surface clears the existing 1.14:1 separation requirement. The supplied Catppuccin base colours are unchanged. The hover probe now includes its actual uniform state overlay, with an equivalent-solid-fill regression. The strict offline settings projection and handoff preserve an optional valid colour family alongside the mode; legacy mode-only snapshots remain accepted, and malformed families or unknown fields remain rejected. Notebook startup still intentionally excludes partial Settings hydration.

Follow-up verification passed 17 appearance/Today cases, the three exact appearance/landscape cases on Chromium 153 as well as 158, three navigation cases, five Atlas editor cases, four Atlas motion cases, and twelve palette/adjacent-control cases. The final Layers off-thumb polish was checked for keyboard toggling, focus, movement and reduced motion in all four palettes; its updated capture is included above. The offline appearance follow-up passed all 31 focused offline, colour-theme and appearance unit tests, including actual handoff round trips. The Beta Atlas audit scene now reaches the current search and collapsed peek controls; all three production design-role cases (map, list and peek) pass without changing their measurements or thresholds.

The final broad-run motion repairs keep the actual product contracts explicit. The fixed after-exam fixture launches the Beta manageable round, while legacy Review continues to use its original action. The sheet audit checks the supplied 220 ms Beta exit, scroll unlock, focus restoration and input shield; Beta off retains immediate teardown with no exit curtain. The legacy round-completion test now waits for the next question or the completed-round heading, avoiding a stale click while the lazy results chunk loads. Its grade counts, 90-second timeout, transcript and missed-only retry checks remain intact. Verification passed all 12 study-motion cases, 16 journey variants, both sheet ownership modes and four legacy Euclid variants; a delayed results chunk reproduced the old race and passed with the corrected readiness check.

Physical iPad Safari/VoiceOver, Android WebView/TalkBack, desktop NVDA, Pencil and native dictation acceptance still require real-device verification. No physical-device approval or owner visual sign-off is claimed by these automated checks.
