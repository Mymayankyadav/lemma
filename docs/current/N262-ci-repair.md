## N262 · CI repair after takeover (chat-7305#m4xq)

The PR was taken over from `dbf9d3b`. The earlier session's unpushed checkpoint and its local screenshot baselines were lost with that container, and the Owner's audit pack holds JPEG evidence of the pre-change build, so it cannot serve as baselines.

### Fixed

- **Pickers.** A wide picker's popover is the `listbox` again, as on main, so it is the `:popover-open` element and owns its search field. A phone step picker focuses its step title only under `uiFoundations`. Without that flag it focuses the current choice, as before.
- **Week and Agenda.** The suggested-block button's name is `Add suggested block <title>` again; the time is its tooltip. In an overlap lane too narrow for four characters at the current text size, the title is hidden; the block keeps its colour and full spoken name. In Agenda, an overlap action names a long event on one line with an ellipsis, and its accessible name is unchanged.
- **New path.** The sheet opens for typing, so it focuses Name (N265: title focus is for sheets not opened for typing).
- **Path → Prepare for an exam.** The exam editor chunk is warmed after the Path paints and renders in the same commit once loaded. The menu scrim no longer drops while the chunk downloads.
- **Toasts.** In-flow bottom bars marked `data-v7-toast-clear` (the tutor selection bar) push the toast above them, so it no longer covers Delete after Copy.
- **Night danger text on a lifted sheet.** It uses `status-danger-menu`. Night "Discard changes" measured 3.97:1 on the lifted surface; the new text colour has 4.5:1 or more.
- **Tests.** The review-selection unit test mocks the modules the hub now imports. Updated locators: Search groups are `group`s (`v7-n156-icons`). Below 600 px, Week moves by day (`v7-night-critique`). Atlas opens the three-day window that holds Thursday's suggestions (`v7-atlas-v2`).

### Gate measurement

`visitAuditScene` measured before lazy sheets, the Pad keyboard and the iPad rail had finished mounting, so lint and axe results varied with timing. The helper now waits for deep-linked sheets (`expect: 'dialog[open]'` in the catalogue), a bounded network-idle and running finite animations; for the Atlas map it waits for the drawn sky. The lint's `actionColorEdge` rule treats a focused text field's border in the focus-ring colour as a focus indicator, as it already did for outlines.

In the `node:22-trixie` image with the pinned Chromium 153, the settled run passed every accessibility scene. Design lint still exceeds the recorded ratchet on 87 scenes. Re-measured counts are lower overall (6,648 → 5,575 scene violations; 808 lower limits), but 94 entries are higher: 86 `extraButtonStyles` (mostly +1, such as the iPad rail's Library "More"), 5 `shortTargets` and 3 Pad `offScaleText`. Re-recording the ratchet, and recording the Chromium and WebKit screenshot baselines, await the Owner's decision. Neither is in this commit.
