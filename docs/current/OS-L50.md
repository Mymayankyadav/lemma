## OS-L50 — v8 foundation

Task: OS-L50 · Agent: codex-C-OS-L50-1

The complete v8 foundation is built behind `v8Look`: default off, enabled for Beta testing devices. The approved `docs/v7/golden/` files are untouched. The shared API was published early for the six stacked tasks; verification evidence is recorded below.

### Stable component API for stacked tasks

Import components and their exported prop types from `src/ui/v8`. OS-L51, OS-L52, OS-F6, OS-L55, OS-L56 and OS-L57 can use these contracts when `v8Look` is enabled. `V7Shell` provides both contexts. Independently mounted surfaces can wrap their consumers in the corresponding providers.

| Component | Contract |
| --- | --- |
| AppBar | Requires `title`. Takes optional `eyebrow`, `onBack`, `actions`, `menu`, `menuLabel`, `className` and `headingRef`. An `AppBarAction` is `{label, icon, onClick, disabled?, pressed?}`, with the button event passed to `onClick`. The bar is at least 56 px tall and displays up to two actions and an optional menu of `MenuAction` entries. |
| Sheet | Requires `open`, `onClose`, `title` and `children`. Takes optional `initialDetent` of `peek`, `half` (default) or `full`, `primary: {label, onClick, disabled?}`, `cancelLabel` and a `returnTarget` callback returning an element or `null`. The sheet traps focus and returns it to the launcher or the supplied fallback. Escape and Back call `onClose`. It opens from the side at 900 px and wider. |
| SnackbarProvider | Takes `children` and optional `enabled` (default `true`). The outer provider owns one live snackbar above the dock, which pauses its 5 s default timeout while hovered or focused. |
| useSnackbar | Returns `show({message, action?: {label, onClick}, durationMs?})` and `dismiss()`. `show` replaces the current notice and returns a function that dismisses that particular notice while it is visible. |
| useUndo | Returns a function accepting `UndoOperation` with `message`, `apply`, `revert` and optional `onError`. `apply` runs immediately. Undo waits for a pending `apply` promise before calling `revert`. Both callbacks can return a promise. |
| ListRow | Requires `title`. Takes optional `subtitle`, `leading`, `value`, `onOpen`, `actions`, `swipe` and `menuLabel`. `actions` accepts `MenuAction` or `{label, icon?, disabled?, destructive?, undo: UndoOperation}` entries. Each `left` or `right` swipe entry takes the same undo form and appears in the row menu, which also opens with Shift+F10 or the Context Menu key. |
| IconButton | Requires the accessible `label`. Takes `children`, optional toggle state `pressed` and standard button props. |
| Switch | Requires `label`, `checked` and `onChange`. Takes optional `disabled`. Shows On or Off and calls `onChange` immediately with the new boolean. |
| Checkbox | Requires `label`, `checked` and `onChange`. Takes optional `disabled`. Calls `onChange` with the new boolean. |
| Chip | Takes button props and `children`, plus optional toggle state `selected`. |
| Segmented | Requires `label`, `options`, `value` and `onChange`. Each option is `{value, label, disabled?}`. Values are strings. Native radio controls handle keyboard navigation. |
| Skeleton | Takes optional `rows` (default 3) and `label` (default `Loading`). Reserves the row geometry and displays static bars under reduced motion. |
| ProgressRow | Requires `title`. Takes optional `detail`, `value` from 0 to 100, `onCancel` and `background`. Omit `value` for unknown progress. `background` adds Running in background. |
| Banner | Requires `kind` of `offline` or `error`. Takes optional `title`, `detail`, `onRetry` and `children`. Cached children stay visible. |
| NoResults | Requires `query`. The two actions pass the query to the universal-bar opener as `web` and `ask-claude` intents. |
| UniversalBarSlot | Takes optional `placeholder` and `command`. The 48 px pill requests a `search` intent through the current provider. |
| UniversalBarProvider | Requires `children` and takes optional `onOpen` and `fallbackOpen`, both of type `UniversalBarOpener`. It uses the first available opener from `onOpen`, `fallbackOpen` and the parent context. |

A `MenuAction` takes `label`, `onClick` and optional `icon`, `disabled` and `destructive`. Render headers and sheets with screen-owned navigation and form state.

```tsx
<AppBar title="Reading list" eyebrow="Library" onBack={goBack}
  actions={[{label: 'Add a book', icon: <Plus />, onClick: addBook}]}
  menu={[{label: 'Reading preferences', onClick: openPreferences}]} />

<Sheet open={editing} onClose={closeEditor} title="Edit entry" initialDetent="half"
  primary={{label: 'Save', onClick: saveAndClose}} returnTarget={() => editButton.current}>
  {fields}
</Sheet>
```

Treat switches, checkboxes, chips and segments as controlled inputs when they represent saved or selected state.

```tsx
<IconButton label="Bookmark" pressed={bookmarked} onClick={toggleBookmark}><Bookmark /></IconButton>
<Switch label="Muted background" checked={muted} onChange={setMuted} />
<Checkbox label="Include archived notes" checked={archived} onChange={setArchived} />
<Chip selected={dueOnly} onClick={() => setDueOnly(!dueOnly)}>Due today</Chip>
<Segmented label="Reading view" options={[{value: 'all', label: 'All'}, {value: 'saved', label: 'Saved'}]}
  value={view} onChange={setView} />
```

Within a snackbar provider, the row menu and the swipe gesture share the undo operation. Screen actions can also call the hook directly.

```tsx
function EntryActions() {
  const {show} = useSnackbar();
  const undo = useUndo();
  const archive = {message: 'Entry archived', apply: archiveEntry, revert: restoreEntry};

  return <>
    <ListRow title={entry.title} subtitle={entry.date} value={entry.amount} onOpen={openEntry}
      actions={[{label: 'Edit entry', onClick: editEntry}]}
      swipe={{left: {label: 'Archive entry', undo: archive}}} />
    <Chip onClick={() => undo(archive)}>Archive entry</Chip>
    <Chip onClick={() => show({message: 'Could not refresh', action: {label: 'Retry', onClick: refresh}})}>
      Show sync status
    </Chip>
  </>;
}

<SnackbarProvider><EntryActions /></SnackbarProvider>
```

Use loading rows while fetching and pass cached content as banner children when refresh fails.

```tsx
<Skeleton rows={3} label="Loading your Library" />
<ProgressRow title="Importing notes" detail="3 of 5 pages" value={60} onCancel={cancelImport} />
<ProgressRow title="Indexing the Library" background onCancel={cancelIndexing} />
<Banner kind="offline" detail="Your saved books are available." onRetry={refresh}>
  {cachedBooks}
</Banner>
```

`UniversalBarOpener` receives `(intent, trigger)`. The intent includes `kind` and an optional `query`, and `trigger` is the actual `HTMLButtonElement` for returning focus. OS-F5 plugs into the shell through `openUniversalBar`. When the prop is omitted, `V7Shell` opens the existing v7 Search sheet and prefills the query when present.

```tsx
const openUniversalBar: UniversalBarOpener = (intent, trigger) => {
  setBarRequest({intent, returnFocusTo: trigger});
};

<V7Shell openUniversalBar={openUniversalBar}>
  <UniversalBarSlot placeholder="Search or ask Lemma…" command="⌘ K" />
  <NoResults query={query} />
</V7Shell>

// For a surface mounted outside V7Shell.
<UniversalBarProvider fallbackOpen={openSearch}>
  <UniversalBarSlot />
</UniversalBarProvider>
```

### Role and layout contracts

Generated variables: `--v8-page`, `--v8-card`, `--v8-raised`, `--v8-overlay`, `--v8-border`, `--v8-control`, `--v8-ink`, `--v8-secondary`, `--v8-muted`, `--v8-link`, `--v8-accent`, `--v8-hover`, `--v8-shadow`, `--v8-radius`, `--v8-control-radius`, `--v8-title-size`, `--v8-card-title-size`, `--v8-serif`, `--v8-sans`, `--v8-focus` and `--v8-on-accent`. Token source remains `src/ui/v7/design-tokens.json`; regenerate with `node scripts/v7/generate-tokens.mjs`.

`--dock-safe-area` reserves the bottom chrome plus 16 px, with a 96 px phone minimum. The navigation items and default navigation stay with their existing owners. OS-L48's optional mini-browser slot is empty by default.

### Done verification

| Done requirement | Implementation and evidence |
| --- | --- |
| Flag and unchanged off path | `v8Look` defaults false, is true in `betaDefaults`, and sets the document attribute only while enabled. The 14 flag tests and shell tests verify overrides, unchanged destinations/classes, and absence of v8 attributes/classes with the flag off. Capture helpers pin explicit legacy capture URLs while preserving ordinary no-flags navigation URLs. |
| Roles, themes and typography | The existing generator emits the v8 roles into `src/styles/palette.css` from `design-tokens.json`. Twelve contrast-table cases cover all six palettes and high contrast. The Night popover test measures its lift above the sheet and the hovered option's contrast. Scoped styles use Instrument Sans for the interface, Newsreader for content and overview titles, and the compact AppBar. Browser checks cover 320 px with 200% text, including Reader formats, Money values and selected-tab bounds. |
| Quiet Grounds and migration | The 26 paper/ground cases cover the legacy choices, persistent Muted background, off-path preservation and route mapping. Shell regressions cover cold Pad entry and navigation outside AppShell; consent tests cover its separate entry. Eight share-card tests verify grid-free v8 PNG drawing and the unchanged 60 legacy grid/margin rules when off. Browser cases cover immediate switching, Reduce effects, high contrast and forced colours. |
| Shared components | Fifteen focused component tests cover Sheet focus/trap/return/Back/Escape/detents and touch capture, Snackbar timeout/pause/singleton/Undo, ListRow swipe/menu equivalence and touch capture, and universal-bar delegation/fallback. The paired Day/Night kit uses the real components; shell tests verify both panels, no forbidden prototype wording and the actual Search fallback. |
| Dock, rail, page tabs and safe area | The shell tests cover preserved destinations, scroll edges and selected-tab reveal, measured dock hide/return, rail changes and the retained 700 px keyboard breakpoint. The visual rail starts at 900 px. Browser tests measure final-action clearance and enlarged selected labels, including beside a running focus session. The empty `.v8-shell-mini-browser-slot` remains available for OS-L48. |
| Captures and accessibility | `v8-foundation.spec.ts` checks the 390×844 and 1180×820 day and night area matrix, final-control clearance and axe serious or critical violations. `v8-golden.spec.ts` writes the twelve 390×844 Owner candidates to `docs/v7/golden-candidates/v8/` and attaches them to the test report. |

### Initial builder verification

- Full non-timing unit run on the integrated implementation: `TZ=UTC LEMMA_PERF=off npm test -- --maxWorkers=4 --reporter=dot` — **778 files passed; 6,506 tests passed, one existing skipped test**.
- Final affected run after all self-review fixes — **16 files, 130 tests passed**, including a production build that checks the generated document preloads against the existing gzip budget:

```sh
TZ=UTC LEMMA_PERF=off npx vitest run \
  tests/unit/flags.test.ts tests/unit/v8 tests/unit/ui/v8-*.test.tsx \
  tests/unit/v7/v8-paper.test.tsx tests/unit/v7/v8-token-contrast.test.ts \
  tests/unit/v7/colour-themes.test.ts tests/unit/v7/a-assets.test.tsx \
  tests/unit/v7/n239-shell-boundaries.test.tsx tests/unit/app/route-lifetime.test.tsx \
  tests/unit/bootstrap/document-preloads.test.ts --maxWorkers=2
```

- `node scripts/v7/generate-tokens.mjs --check`, `node scripts/ci/lint.mjs` and `git diff --check` — pass.
- `TZ=UTC npx vite build` — pass. `TZ=UTC npm run postbuild` — PWA artifacts verified and 55 brand assets pass. The final affected run's preload test also builds the final code successfully.
- `npx playwright test tests/e2e/v8-foundation.spec.ts tests/e2e/v8-golden.spec.ts --list` — **44 tests discovered**.
- **Unavailable here:** the final complete typecheck / combined `npm run build` is killed during TypeScript checking with exit 137, including an isolated run with a 4 GB Node heap. Initial implementation typechecks passed; the Ready head's full typecheck remains for CI. No dependency, budget or test gate was changed.
- **Unavailable here:** `v8-foundation.spec.ts`, `v8-golden.spec.ts`, and the existing `v7-golden.spec.ts` / `v7-screens.spec.ts` and related capture suites could not execute. The Playwright Chromium download returns HTTP 403, and `/usr/bin/chromium` targets the missing `/usr/lib/chromium/chromium`. No browser result or candidate image is claimed from these unavailable runs.

### Initial builder self-review

Three fresh reviewers, none of whom authored the implementation, were each given the spec, the full diff against the PR base, and REVIEW.md. The builder fixed all reported blockers with regression coverage:

1. **Four findings fixed:** primary-hover contrast, the sibling Pad appearance lifetime, Reader format reflow, and ordinary capture-helper URL preservation.
2. **Six findings fixed:** unusual hash-path boot safety, enlarged selected tabs, touch capture transfer, tablet keyboard shortcuts, grid-free share cards, and rendered border/pressed-label contrast.
3. **Three findings fixed:** Kit trailing-slash/case variants receive their providers, the enlarged Invest-tab regression identifies one current link, and the pressed Off switch track/knob uses sufficient contrast.

The third round identified findings on its pinned head; the fixes were tested afterward. The requested three-round cap is reached, so no fourth self-review was run. **No reported blocking finding remains open.** The Ready head proceeds to the ordered review and CI.

### Ordered review follow-up

The 700–899 px dock retains the live session's pause and resume controls. Calendar Day keeps the dock visible when its timeline scrolls into position. Money overview cards reflow at 320 px with 200% text, and the tests check both masked and revealed amounts. The pressed On switch has a contrasting track edge on touch screens. Focus uses Quiet Grounds without the subject wireframe behind the timer.

The twelve day and night candidates in `docs/v7/golden-candidates/v8/` were captured at 390×844 with device scale factor 2 using the review workspace's Chromium 156. They are ready for Owner review.

Reviewer checks passed for the production build, generated tokens, lint, all 46 v8 browser cases, and the affected unit tests. The 108 legacy golden and screen capture cases passed on the ordered head.

### CI continuation

The generated palette includes the scoped v8 colours and the lifted picker surface. Dock styles use the shared motion timing, named stacking values and hover media queries. The dock clearance test waits for the down and up scrolls separately before measuring the last control. The Beta helper sets the device preference. Existing v7 fixtures specify their look in their URLs, which keeps hash navigation in the same document and preserves the demo scheduling preference. The large-text audit measures the populated Today action after the fonts load.

The first continuation self-review found clipped amounts on narrow Money pages and an incorrect asset path in the standalone consent test. Shared v8 styles keep Forecast's confidence choices and Money row values within their columns. Browser regressions measure the values with the amounts hidden and revealed on Forecast, Bills, Accounts, Entries and Portfolio. The second review found the consent card still inherited the legacy palette. The card now uses scoped v8 aliases, and its browser regression checks both the rendered Night colour and the `span-study` asset. The third self-review found no blockers.

### Quiet Grounds follow-up

The first self-review for `codex-C-OS-L50-2` found that Focus, the review round and Atlas covered their assigned grounds. Their fullscreen surfaces now let the ground show through. Atlas blends the canvas only while Quiet Grounds are active, with a plain canvas in forced colours. The six day and night checks failed on `99af7838` and passed after the fix. The refreshed candidates show `constant-period`, `counterprint` and `branch-atlas` on those screens. The final capture run verified all twelve 390 × 844 candidates at 2×.

The second self-review found the same opaque page surface on Calendar Week. Close day shared the issue. Both now show their assigned `tidal-almanac` and `a-settled-roost` grounds around their controls. The two Chromium regressions in `v8-foundation.spec.ts` failed on `440bbc7d` and passed after the fix.

### Continuation verification

- The affected Vitest command above passed all 131 tests in 16 files on the final implementation with one worker. This includes the production document preload budget.
- `TZ=UTC LEMMA_PERF=off npm test -- --maxWorkers=2 --reporter=dot` reported 6,516 passes, one existing skip and nine failures during parallel execution. Rerunning the six affected files with one worker passed all 61 tests, including the nine.
- `npx tsc -b`, the production build with test flag overrides, the PWA and brand asset checks, `node scripts/v7/generate-tokens.mjs --check`, `node scripts/v7/check-kit.mjs`, `node scripts/ci/lint.mjs` and `git diff --check` passed.
- Chromium passed the 42 v8 foundation cases across the main run, the consent fix rerun and the Quiet Grounds follow-up. The combined head passed all 16 targeted Quiet Grounds checks, including its 12 capture cases, and regenerated the checked-in PNGs at 390 × 844 and device scale factor 2. All 108 v7 golden and screen capture cases passed.
- The Chromium design and accessibility audit shard 2 of 4 passed all 303 cases. The static design audit counted 124 raw hex values, 118 raw stacking values and 43 unguarded hover rules, at the existing limits.
- The Night popover, saved Agenda preference, large-text platform cases and smoke tests passed across the combined and follow-up browser runs. The combined run hit fixture startup timeouts. The final serial run passed all nine selected cases, including the Settings and Inbox layouts and the Life, Money, OS navigation and theme fixtures.
- Browser tests used the workspace's Chromium 156 with the repository Playwright settings. The Chrome for Testing download was unavailable in the workspace.

Nothing left.
