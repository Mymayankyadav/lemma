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
| VP20 calendar new | not done | 3-day view, phone week tiles, sheets as detail pages |
| VP16 life / progress | partly | Life detail bars (titles, parent lines, menus), Activity line; hub bodies stay v8 |
| VP14 round / tutor | partly | Focus, review round and welcome bars; tutor bars unchanged |
| VP10 today | done | body redesigned to today-after and today-first-use (Q20) |
| VP13 path | partly | bars match; session bar "Sessions"; Track this course / Log focus time entries |
| VP12 study hub | bars and structure match | no change found needed in jsdom; visual check waits for captures |
| VP11 search | structure matches | Lemma bar chips, groups and footer already match; names kept (below); desktop palette (Q19) not done |
| VP21 goals & habits | partly | overview "Coming soon" preview at `/goals`; entries from Progress, More, Today, path, session |
| VP22 mindful | partly | library "Coming soon" preview at `/mindful`; entries from Life, More, Today |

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
