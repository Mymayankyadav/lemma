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

`visitAuditScene` measured before lazy sheets, the Pad keyboard and the iPad rail had finished mounting, so lint and axe results varied with timing. The helper now waits for deep-linked sheets (`expect: 'dialog[open]'` in the catalogue), a bounded network-idle and running finite animations; for the Atlas map it waits for the drawn sky. It also waits for visible `Loading…` statuses and loading surfaces to clear, because Today's side Day grid sometimes mounted after the measurement. The lint's `actionColorEdge` rule treats a focused text field's border in the focus-ring colour as a focus indicator, as it already did for outlines.

Settled measurement in the `node:22-trixie` image with the pinned Chromium 153 passed every accessibility scene. With the Owner's approval, `tests/e2e/ui-lint-ratchet.json` was re-recorded from a complete settled run with `node scripts/ui-audit/ratchet-files.mjs collect`. Scene violations fell from 6,656 to 5,606; 814 limits are lower, and the static limits fell (raw z-index 134 → 118, unguarded hover 48 → 43). 95 limits are higher, all from layers the old run measured before they finished mounting. Of these, 86 are `extraButtonStyles` (mostly +1, such as the iPad rail's Library "More" and Capture's type-suggestion chip), 5 are `shortTargets` (design-kit, desktop Capture, iPad Week) and 4 are `offScaleText` (the Pad keyboard). `ratchet-files.mjs compare origin/main` passes because the base has no ratchet.

### Screenshot baselines

The full two-browser matrix was recorded once in that image (808 scenes each, about 124 MB), and a repeat run differed on about one in eight Chromium scenes. Three causes were fixed:

- The demo's two overlapping commitments had random ids, so the overlap card swapped their names. They now have fixed ids.
- Today's desktop Day grid chose its opening scroll before its height settled. It now re-applies the opening position until the reader scrolls (only where no anchor is passed).
- Chromium's multi-threaded partial raster changed single antialiased edge pixels by one colour step. The gate's Chromium project runs with `--num-raster-threads=1 --disable-partial-raster`; a static scene then matched 48 of 48 times. The comparison is unchanged (`threshold: 0`, `maxDiffPixels: 0`).

The Owner then chose to narrow the gates. The full matrix was not committed; 60 core-screen Chromium images are, as a non-blocking report. See the 29 Nov sections of `N263.md` and `N290.md`.

A final settled run re-recorded two blocking entries that had been measured while their panels were still loading. On iPad landscape at Night, Today now always includes its Day grid, so it has 2 short targets, as in Day. Desktop Night Capture now has 2 short targets, as Desktop Day already had. In that image every blocking design-lint and axe test passed, and the four affected scenes passed 32 of 32 repeats.

### 29 Nov — repair after `f88ffac` CI (chat-7305#m4xq)

- The token check reported the missing CSS declaration of `--v7-toast-clearance`. The toast host now declares its zero-pixel default; its existing runtime measurement still overrides it inline.
- Atlas action-sheet Tab/Shift+Tab failed on all three CI attempts. The focus trap now queries the live step only and excludes inert descendants, including the animated outgoing copies that still have layout rectangles and tab indices. The existing failing keyboard regression is unchanged.
- The legacy review screenshot runner's theme discovery assumed an unqualified `html[data-theme]` selector, but the generator emits `html:not([data-v7])[data-theme]`. It now reads the theme attribute regardless of the qualifier, still requiring exactly the two approved themes. The QA-4 matrix workflow builds the legacy shell explicitly using the same test-only flags as `playwright.config.ts`; the full route and image assertions remain unchanged. Production flag defaults and the new N290 audit gates are unchanged.

CI logs confirmed these three failures on `f88ffac`; the four blocking UI-audit shards, smoke, unit, SQL, Android and gallery jobs passed. The new commit was prepared via the GitHub connector: no local checkout or browser validation was available. Fresh CI is required; physical-device, owner visual and performance acceptance remain open.

### 29 Nov — legacy screenshot matrix isolation after `42f58e3`

The rerun passed the theme check, captured both five-screen sheets and completed six of eight QA-4 matrices. It then timed out waiting for `#main-content` during the Night stress 360px matrix and uploaded 208 PNGs. The logs did not record the scene or page errors, so the underlying boot failure was not confirmed. The matrix previously reused one page/context for every route, profile and interaction, allowing prior demo writes, persistent Atlas state, renderer history and service-worker state to affect later scenes. Each matrix scene now uses its own fresh context, with service workers blocked for this deterministic online capture (not for application/PWA tests), and closes it in `finally`. Failures now report the exact scene, page/console/network errors and bounded DOM state, and upload a diagnostic screenshot outside the validated inventory. No scene, route assertion, image check or timeout is removed or relaxed. Local browser execution was unavailable; fresh CI must validate the change.
