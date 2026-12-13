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
| VP19 calendar | done as far as the frames go | day card head, empty state, help line, Tasks count, range labels, money dates behind a menu item; round 3: block details, jump to date and planning are pages; agenda to the frame |
| VP20 calendar new | partly | 3 days view (`?view=week&span=3`), week and three-day cards with the zone and the phone's day tiles, month card, agenda (round 3), sheets as pages (round 3); the 20 feature frames are the Owner's |
| VP16 life / progress | partly | Life detail bars (titles, parent lines, menus), Activity line; round 3: Activity rows as chevron rows and "Your Life workspace"; other hub bodies stay v8 |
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

**Round 3** (Owner: fix the open gaps; the VP20 feature frames go to the Owner): with `v12Look` on, a sheet can be drawn as a
page: `Sheet` takes `page="<parent line>"` and then draws the detail bar (Back, title, parent line) over a full-height layer
beside the rail, in place of the grabber head. The dialog keeps its accessible name (the old title stays as hidden text),
Escape, focus and history, so no e2e name moved. With `v12Look` off `page` is ignored.

Fixed:
- Block details (cal10-14): page "Block details / Calendar", date and path line, View day, Save changes, Cancel (kept; the frame
  says Reset), the study dossier card with the fields in the frame's pairs, and on wide screens the "Selected time block" card
  with the blocks before and after it. Kept for the e2e specs: the More disclosure, the Length chips, Delete.
- Jump to date (cal10-06): page with Today, the month picker (dots from the loaded range) and the Destination card with Show
  agenda. The dialog is still "Choose a date" with its `data-day` buttons; picking a day goes there at once.
- Planning (cal10-16): page "<Weekday> planning sheet" with the task selection card and the daily allowance card (fixed, chosen,
  still open from the planner's capacity); the dialog is still "Plan study tasks".
- Agenda (cal10-05): each day is a card; the picked day carries the week's tiles; blocks are tinted cards with the time on top;
  gaps of 15 minutes or more between blocks are dashed free-time rows that start a block at that time.
- Settings sheets (study goal, target recall, advanced planning, avoid busy times, delete account, subject editor) and
  Manage sources are pages with the parent line the frames show (Planning, Data and account, Subjects, Library).
- Life Activity: rows end in a chevron (the Review and Reconnect controls stay, drawn as the chevron) and on wide screens a
  second column "Your Life workspace" (Weekly review, Phone data, Browser and Claude, Life security).

Still open (small to medium):
- Settings: the frames' dialogs for weekly capacity, backup preview, capture token and connector setup have no counterpart
  in the app (inline sections here; new flows), the subject page body differs from the frame's edit form. Frame bug: these
  frames draw the detail bar over a dimmed page and a legacy sheet head; the app follows the bar.
- Manage sources: the page has the frame's bar but the body is the source manager's list, not the frame's overview.
- (Fixed in round 3b) Pages drew over the bottom navigation on phones; they now stop above it.
- Agenda: no all-day band (the data has no all-day events); the picked day's list still runs 14 days; the desktop side panel
  stays (G17).
- Life: Mail, Web and Memory bodies keep their v8 sections (frame sections differ: Memory categories and chat access,
  Mail search and filters); tab counts and Research tab stay.
- Q19 palette: structure and width match; the frame's typed state and the footer key hints are not drawn (no Browser scope).
- Reader bodies (no prepared book in the demo), the 20 VP20 feature frames (Owner).

Checks (round 3 head): `npx tsc -b` pass; design lint 124 / 118 / 43 (baseline); vitest on calendar, v12, v7, settings,
settings-v8, planner, life and project: 175 files, 1942 tests pass, plus the new `os-f8-pages.test.tsx` (3); Playwright Chromium
`--trace off` on v12-audit, v12-golden, v12-tutor and the calendar, focus, settings, Life and sheet specs touched: 445 of 448
pass. The 3 others: `life-hub.spec.ts:78` (axe contrast at 320 px, passed on re-run) and `os-l56-settings.spec.ts:9` and `:575`
(`navigation` variant; the settings section page has no "Search settings" button or sections nav in the v12 look; `:575` fails the
same way on the round 2 head, so not caused by this round).

**Round 3b**: `os-l56-settings.spec.ts:9` and `:575` pass on main (b4300b0d), so the v12 settings page had broken them. Restored:
"Search settings" is in the bar of every settings page, and from 900 px the sections list (nav "Settings sections") stays beside
the page, as on main. Pages on phones stop above the bottom navigation, which stays visible (the frames show it under detail
pages); the navigation is inert while a page is open, because the page is a modal dialog. Checks: tsc pass; design lint
124 / 118 / 43; Playwright Chromium `--trace off` on os-l56-settings, v8-foundation, v12-audit and the calendar specs: 287 of 288
on the first run (the dock-clearance check on Life failed once, then 17 of 17 and again on re-run; the known timing flake).

**Fast-gate fixes (head after round 3b)**: the Settings unit test now expects the sections list and Search settings (round 3b);
Import investments reads "Check holdings before adding…" (the Money specs reject the word "preview"); the Advanced page keeps
its title "Advanced" (os-l56-captures); the reader keeps a visible "Read with Claude" button under the bar besides the Reading
tools menu item (reader-ask). Verified: os-f6-money, os-l56-captures, reader-ask, reader-crash-plan, os-l56-settings and
v12-audit, 376 of 376; vitest on settings-v8, money, reader and v12 pass; tsc and design lint at baseline.

### Test expectations changed (v12 only)
- `tests/e2e/v12-audit.spec.ts`: the checkpoint page tier is `detail` (was `focus`), as the frame draws it.
- `tests/unit/v12/v12-foundations.test.ts`: `v12CurrentHub` for `/proposals` is 1 (was 0) and for `/more` is 0 (was 3), plus cases for the new routes.
- `tests/unit/settings-v8/os-f8-v12-settings.test.tsx` (added in this PR) expects the sections nav and "Search settings" on wide settings pages since round 3b.
