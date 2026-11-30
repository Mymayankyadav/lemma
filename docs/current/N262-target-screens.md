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

The [resumed verification record](N262-follow-up.md) records the reproduced defects, fixes and exact checks for this follow-up. It includes 964 focused unit tests, 13 shared theme/Beta/appearance browser checks, 26 Today/Calendar cases plus 11 integration cases, 23 Tutor cases, 20 Atlas/Path cases plus nine final targeted checks, and 24 four-theme Atlas/Layers/Path accessibility samples. Additional production checks cover the final Tutor header and Calendar hatch refinements.

The production build, TypeScript, source lint, generated-token drift check, semantic contrast/CVD checks, shared surface contract, PWA artifacts and asset lint pass. All existing assertions, thresholds and design budgets are retained. Hosted CI for the final commit is reported in the PR.

The Today captures use a 40-minute focus preference saved through Settings and wait for the review and next-checkpoint queries to settle. The screenshots show actual scheduler output, including the capped 20-card review round. The manifest records dimensions, hashes and the reference clock. These review images do not replace the approved visual-baseline workflow.

Physical iPad Safari/VoiceOver, Android WebView/TalkBack, desktop NVDA, Pencil and native dictation acceptance still require real-device verification. No physical-device approval or owner visual sign-off is claimed by these automated checks.
