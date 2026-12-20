## OS-F9 — Phone fixes before release-v2

Task: OS-F9 · Agent: owner-setup-control. Everything is behind `v12Look`; with it off nothing changes (the one
exception is none: no flag-off rule was edited).

### Safe area (Progress header under the status bar)
The Android app is edge to edge. Capacitor's SystemBars (`insetsHandling: "css"`, lemma-android capacitor.config.json)
provides `--safe-area-inset-top`; older WebViews report `env(safe-area-inset-top)` as 0. `--v7-safe-top` is the larger
of the two. Today kept its inset on `.v8-today-top`; the v12 app bar, the page-sheet head (`.v12-pg-head`), v8 sheets and
the Lemma bar read none. The v12 bar now owns the inset (its colour runs under the status bar, controls start below it) on
every route of the v12 audit list; Today's and the tutor page's own padding are removed under v12 so it is not added
twice. Test: `tests/e2e/os-f9-phone-fixes.spec.ts` (simulated `--safe-area-inset-top: 40px`, 16 routes, a sheet).

### Tutor keyboard
`html[data-v8-screen] :is(button, …)` (v8's 48 px minimum) reached the keys with v12Look on, so ten letters needed 480 px.
Keys take their flex share again (`keyboard.css`). Gboard layout kept: q–p / a–l inset / shift z–m backspace / ?123 , maths
space . enter. Checked 320, 360, 390, 430, landscape, 768, 1180.

### Today
- Needs you rows are the frame's chevron rows (tile, title over detail, chevron); the whole row is the action (named for
  assistive technology); the row's "…" menu keeps Deny, Stop, Open bills and the rest (frame draws no menu).
- "…" in the bar: no frame draws a Today menu, so it holds what Today has: Close the day, Quick note, All spaces, Settings.
- Loading is the frame's `today-loading`: bar, search, "Checking your day" with Open calendar, "Ready when you are". The
  next-step card shows those words when the agenda takes longer than 0.8 s (was a long "Finding your next step…"; a quick read
  keeps the step card as it was, which `tests/unit/v12/os-f8-today.test.tsx` checks). A route still loading shows its
  hub bar over the skeleton (was a bar-less grey page).

### Review "No cards yet" (Owner video)
Cause not reproducible without the Owner's data. Findings: Paths' "36 overdue" counts overdue checkpoints
(`project_summaries.scheduleHeadline`), not cards. Today's count comes from the home snapshot / `today_review_projects()`;
Review reads `home_review_outlook` + `review_items`. If those reads come back empty while the snapshot says cards are due,
Review now reads again once and otherwise shows an alert with Retry instead of "No cards yet". Not verified against live data.
Control's reading of the code: `home_summary().due` and `deck_tree()` (inside `home_review_outlook`) apply the same
eligibility (active note, unarchived non-system path, new or due before the day ends) and the same daily quotas, and the
example adapter feeds Today and the deck tree from one `dueSnapshot()`; so on one account the two cannot disagree. The
Owner's "Review 20 cards" screenshot shows the example workspace's Needs you rows (`lemma-notes.example`, from
`src/data/demo/todayNeedsYou.ts`); the recording's Today showed no review. So the recording's "No cards yet" is most likely
right for his live account. The guard keys on Today's `due`, which is 0 for an account without cards, so it never replaces
a correct "No cards yet".

### Calendar Day skeleton
The grid waited for the due rows and overdue tasks (three paged reads). It now waits at most 1.5 s for them.
Test: `tests/unit/v7/os-f9-calendar-grace.test.tsx` holds both reads forever; it fails without the fix (the skeleton stays).
The e2e case in `os-f9-phone-fixes.spec.ts` also passes without the fix, so it is not the proof.
