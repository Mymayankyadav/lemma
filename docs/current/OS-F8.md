## OS-F8 — v12 parity for the core web app: VP01 and VP10–VP22 in one branch

Task: OS-F8 · Agent: owner-setup-control

Branch: `claude/os-f8-hspf` · Base: `main` at `b4300b0dae5552bb1affb7b27ec61a2058e39db5` (OS-F7 #2171 merged)

Everything here is behind `v12Look` (with `v8Look`); with `v12Look` off nothing changes. No migrations, no new
dependencies, no test skipped or loosened, lint ratchets unchanged. Frames: lemma-control `assets-v12`
(`v12/frames/*.html`, `v12/png/<day|night>/`), rules `v12/docs/v12-spec.md`, map `parity/v12.md`.

### Beta turns v12 on

`src/flags.ts` `betaDefaults` (on `main` before this task) sets `v8Look` and `v12Look`, so every e2e spec that calls
`setBetaTesting` without pinning `-v8Look` or `-v12Look` runs the v12 screens. Those specs were read against each
change; the names and controls they use are kept (see "Kept for the e2e specs"). Two expectations changed on
purpose: the v12 route audit lists `/goals` and `/mindful`, and expects the checkpoint page's `detail` bar (the
frame's tier).

### Members

| Member | State | What this branch does |
|---|---|---|
| VP01 core chrome | done | v12 chrome rules from the frames; detail bars with parent line and "Back to …"; hub owners for every route; More, Notebook, Inbox (Filters), not found and Life progress pages |
| VP18 money | done (in Scope) | headings, chips and unavailable states to the frames |
| VP17 settings | done | index groups and titles (Q10), page bars and the Beta page |
| VP15 reader | partly | library under Study (tabs, Library current), reading bar (Search book, Reading tools); reader page bodies not done |
| VP19 calendar | partly | day card head, empty state, help line, Tasks count, range labels, money dates behind a menu item |
| VP20 calendar new | partly | 3 days view (`?view=week&span=3`), week and three-day cards with the zone and the phone's day tiles, month card; sheets as detail pages, agenda and the 20 feature frames not done |
| VP16 life / progress | partly | Life detail bars (titles, parent lines, menus), Activity line; hub bodies stay v8 |
| VP14 round / tutor | partly | Focus, review round and welcome bars; tutor bars unchanged |
| VP10 today | done | body redesigned to today-after and today-first-use (Q20) |
| VP13 path | partly | bars match; session bar "Sessions"; Track this course / Log focus time entries |
| VP12 study hub | bars and structure match | no change found needed in jsdom; visual check waits for captures |
| VP11 search | structure matches | Lemma bar chips, groups and footer already match; names kept (below); desktop palette (Q19) not done |
| VP21 goals & habits | done as drawn | overview and the ten sub-screens (`/goals/:screen`: new, detail, edit, plan, log, history, sources, review, milestones, manage), every control off, links only between previews |
| VP22 mindful | done as drawn | library and the seven sub-screens (`/mindful/:screen`: setup, narration, player, paused, transcript, reflection, history), every control off; Focus (idle) offers "Take a mindful pause" |

### Kept where the frame and the app differ (behaviour kept, look matched)

- Today: Needs you rows keep their action button and menu (frame: chevron rows); View all opens the full list
  (frame: Inbox, which here holds only proposals); Why this, Quick focus, Time you have now, exam Up next and Study
  details stay. The strip, targets, Continue, Life card and desktop day grid are v8 only.
- Calendar: grid actions row, desktop day panel, Close the day (frame cal10-25 shows a shutdown flow).
- Life hub bodies stay v8; Life progress keeps a table where the frame draws charts.
- Welcome has no Close; tutor bar chips unchanged.
- Hub bars name their menu after the hub ("Review actions", "Calendar actions", "Progress actions"; frames: More).

### Kept for the e2e specs (frame names differ)

- Money search "Search" (frame "Search Money"), Money menu "Money options" (frame "Money menu"): os-f6-money, os-f6-kite.
- Settings index keeps its search box (frame draws none): mini-browser "Beta Settings search".
- Lemma bar dialog name "Lemma bar", scope group "Search scopes", placeholder (frame head "Search Lemma"): os-f5-lemma-bar,
  os-f6-money and others.

### Checks

- `npx tsc -b`: pass. Static design lint (raw hex / raw z-index / unguarded :hover): 124 / 118 / 43, the baseline.
- vitest full suite: pass (the one failure seen, n156-icons on Today's lucide `Target`, was fixed before publishing).
- New unit tests: `tests/unit/v12/os-f8-*.test.tsx` and `tests/unit/money/os-f8-v12-money.test.tsx`,
  `tests/unit/settings-v8/os-f8-v12-settings.test.tsx`.
- jsdom probe of the real App (Beta on, demo data): bars of every frame with a route compared with the frames.
- Not run here (no browser, no emulator): Playwright captures and e2e. Lemma Control captures the published rounds.

### Questions for Control

1. May a later task rename the e2e-pinned names to the frames' (Search Money, Money menu, no Settings search box,
   Search Lemma)?
2. `path-exam-countdown` shows the parent line "Exam" where `path-exam` shows "Paths"; the app keeps "Paths".
3. cal10-25 (shutdown) or the app's Close the day?
4. Today's View all: the frame links to Inbox; here it opens the full Needs you list. Keep?

### Rounds (Owner's method: compare, one fix pass, re-check)

Captures: Playwright Chromium, flags `v8Look,v12Look` (and the shell flags), Beta on, demo data, day and night, phone 390x844,
tablet 1180x820, desktop 1280x800; side-by-side pairs of every captured frame against its frame. 491 of the 804 core
frames per mode are reachable by one route and a few clicks; the rest are flows the demo cannot reach (reader bodies need a
prepared book, oauth, money writes) or VP20 feature frames with no screen yet.

**Round 1**: 17 gaps listed. Fixed: Goals and Mindful sub-screens (G1, G2), the 3 days view, week and three-day cards, phone
day tiles, month card (G3 to G6), Focus idle (ambient field, mindful pause), Welcome (Close, lockup, footer), Settings index
row icons on phones, path-exam countdown parent line "Exam" (frame). Open after round 1: block details, jump to date and
planning as pages (G10), agenda (G11), settings dialogs and pages (G12), source manager page (G13), reader bodies (G14),
Life hub bodies (G15), 20 VP20 feature frames (G16). Kept: desktop calendar side panel (G17).

Frame bugs (not copied): review-run (round header over the "No review in progress" body), welcome (the mark clipped at the
left edge), calendar day frames (the selected day's header drawn the full width).

**Round 2**: re-captured the changed families (day and night) and compared again: 3 residual gaps, all fixed (the multi-day
grids ran 88 px an hour where the frames draw about 40; Focus idle's ambient field was too faint; the grid's column heads
were not boxed). Remaining after round 2 (small to medium, all open): block details, jump to date and planning as pages
(cal10-14, -06, -16); agenda (cal10-05: week tiles, all-day row, free-time rows); settings dialogs and pages (capacity,
backup, delete, capture token, study goal, tutor connect, subject pages); Manage sources as a page; reader bodies (the demo
has no prepared book, so they could not be captured here); Life hub bodies (chevron rows, two columns); the 20 VP20
feature frames (duplicate, repeat, time zones, travel buffers, sharing, polls, booking and the rest) have no screens;
the desktop calendar keeps its side panel; the Q19 desktop palette. Kept as listed above.

Checks (round 2 head): `npx tsc -b` pass; design lint 124 / 118 / 43 (baseline); full vitest pass (a worktree whose
`node_modules` is a symlink outside the root makes the PDF worker imports fail; with a real copy all 937 files pass);
Playwright Chromium `--trace off`: v12-audit, v12-golden, v12-tutor, os-l51-captures, v6-focus, v6-focus-modes,
v7-focus-desk-clock-menu and the v7-calendar specs pass (148 of 148); v8-foundation 58 of 60 with the dock-clearance
check failing on a different page each run, also on the branch before this round (3 of 3 runs there), so a timing flake
that this task did not cause.
