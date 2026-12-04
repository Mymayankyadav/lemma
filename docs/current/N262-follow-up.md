## N262 · Target-screen verification and remaining interaction fixes

29 November 2026 · Agent: chat-7305#m4xq · PR #1903.

This pass resumes the existing implementation at `1ece04a` with three GPT-6.2 Sol agents at maximum reasoning. The attached Today, first-run, Atlas, Layers, Path, Tutor reading/scratch and Calendar references are checked against the actual app. The four-theme attachment supplies Warm Paper, Warm Graphite, Catppuccin Latte and Catppuccin Latte Dark. Concurrent branch work through `81c279d` was integrated without overwriting it; checkpoint `6424a72` contains the combined work.

### Screen and interaction changes

- Today uses a compact two-column recommendation/action arrangement on short landscape screens, keeping the primary action within the existing top-60% limit and preserving its touch target. Phone spacing, subject markers, first-run copy and the compact timeline follow the references more closely.
- Calendar has a tighter date/week header, clearer inline suggestions, a fully contained current-time label and a 44px overdue action. Real busy overlaps use the existing Calendar hatch primitive; the design checker and its limits remain unchanged.
- Atlas search returns from Themes or Bridges to the selected concept on the map. The compact peek supports dragging as well as the explicit keyboard expansion button. The focused neighbourhood gives the active concept more room; the complete Layers key fits the 390 × 844 phone viewport.
- Path aligns its emblem, wrapping goal, progress and tabs. Active exam mode and the tabs commit together, so delayed exam data cannot insert a toolbar above an already visible Plan. A deliberately held exam chunk reproduces the defect on the prior build and passes with this fix. The native transition measures zero layout shift.
- Tutor preserves an unfinished drawing while adding a photo, reserves its attachment slot, and sends both through the existing durable pipeline even after Scratch is collapsed. Its live timer and honest presence status fit beside the checkpoint title at 390px; all header controls retain 44px targets and remain contained at 320px.
- A fresh tutor heartbeat is evaluated against the current time after idle, instead of a stale cached clock tick. The regression failed before the fix, then passed and verified expiry.
- Auto mode updates the checked colour-theme card and the Settings summary when the system changes between Day and Night. The browser regression first reproduced the stale selected card.

### Existing Beta setting and themes

The complete preview uses **Settings → Advanced → Beta testing** and persists on the device. The dedicated `uiFoundations`, `uiScreens` and `todayNextStep` flags are absent from the catalogue and ignored by overrides. Duplicate Beta selectors and a dead chart selector left by that migration have been removed.

**Settings → Appearance → Colour theme** always exposes the four supplied palettes. Theme selection persists through reload, Auto follows the chosen family, and the strict offline settings projection retains the family. No unrelated release flags or study/scheduling algorithms were changed in this pass.

### Regression and review evidence

- Focused unit run: **964 passing tests across 117 files**. The Tutor/ink subset separately passed 429 tests across 44 files. The new presence regression passed, and the integrated offline-cache/flag run passed 29 tests.
- Shared browser run: **13/13 passed**, covering the existing Beta switch, every colour theme, reload persistence, Auto, textures, semantic colour roles, keyboard controls and the Beta-off surface hierarchy.
- Today/Calendar: **26/26 production browser cases**, followed by **11/11 integrated cases**, including both landscape limits, first run, the actual preview/launched review round, 200% text, focus states, Calendar opening/suggestions, busy overlap editing and the 44px move handle.
- Atlas/Path: **20/20 initial production cases**, then **9/9 final targeted checks** including delayed exam loading, zero-CLS native transition, intermediate CSS fallback frames, editor focus, full Layers key and Path touch targets. **24 axe samples** cover Atlas, Layers and Path in four themes on phone and wide viewports, with zero serious or critical violations.
- Tutor: **23 unique production browser checks passed**. The mixed-brush run now waits for the actual leaving-sheet curtain before raw pointer drawing; all colour, reload, erasing, undo and exported PNG checks are retained. The new narrow-header test failed on the old CSS, then passed against source and the final production build.
- TypeScript/build, source lint, token generation, semantic contrast/CVD checks, the shared surface contract, PWA release artifacts and asset lint pass. No test assertions, budgets or design limits were weakened.

The two Appearance texture failures were ambiguous `Theme` locators after adding `Colour theme`; exact group names preserve all texture and persistence assertions. Atlas tests now verify the intended title-first focus, full focus loop and restored focus, and the design scene uses the real Search control and compact peek.

[The screen index](N262-target-screens.md) links the refreshed review images. Captures use the real rendered app and UI actions, a 390 × 844 viewport at 2×, and the reference clock in Asia/Kolkata. The Today examples use a 40-minute focus preference saved through Settings; the displayed review count is the real capped 20-card round while 23 remain due. No scheduling result or connector presence is fabricated for a screenshot.

Hosted CI results for the final commit are recorded in the PR. Review images remain separate from approved visual baselines. Physical iPad Safari/VoiceOver, Android WebView/TalkBack, desktop NVDA, Pencil and native dictation acceptance still require real devices; no physical-device or owner visual approval is claimed.
