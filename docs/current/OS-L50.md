## OS-L50 — v8 foundation

Task: OS-L50 · Agent: chat-731482#q9mz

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

- Flag unit tests: default off, Beta on and allowed/forbidden overrides.
- Token table: every retained theme, both modes and high contrast; text at least 4.5:1 and control/focus borders at least 3:1 against page and card.
- Paper/sky migration and route-ground mapping, immediate Muted background, Reduce effects/high contrast/forced-colour exclusions.
- Shared-component interaction tests: Sheet focus/Back/Escape/detents, snackbar timeout/pause/singleton, optimistic Undo, row swipe/menu equivalents.
- Shell isolation, responsive dock and kit interactions.
- `tests/e2e/v8-foundation.spec.ts`: 390×844 and 1180×820, day/night, kit plus Money/Settings/Life/Reader, axe serious/critical checks, no grid, final-row clearance, 320 px and 200% text, background switch and flag-off DOM isolation.
- `tests/e2e/v8-golden.spec.ts`: twelve Owner-approval candidates (Today, Focus, Calendar Day, Atlas, review round and Path map, day/night, 390×844). Writes only `docs/v7/golden-candidates/v8/` and attaches each capture to the test report.

Browser execution is unavailable in this environment: Playwright Chromium download returns HTTP 403; `/usr/bin/chromium` exists but its target `/usr/lib/chromium/chromium` is missing. The browser suites and capture generation are provided for CI. No approved golden is replaced or claimed as verified from an unavailable run.

The consent entry loads the same generated styles through URL assets, keeping `flags.ts` usable by the Node build configuration. `tests/unit/v8/consent-config.test.ts` exercises the real Vite configuration and consent bootstrap. `tests/unit/v8/beta-capture.test.ts` verifies that existing capture helpers keep the established flag-off baseline while explicit v8 captures remain enabled.

Completed verification:

- `TZ=UTC LEMMA_PERF=off npm test -- --maxWorkers=4 --reporter=dot`: 778 files passed; 6,506 tests passed and one existing skipped test on the integrated implementation head.
- First-review fixes: 52 tests pass across `tests/unit/v8`, `v8-paper` and `v8-token-contrast`, including the new sibling-Pad/cold-entry and no-flags-navigation regressions.
- `node scripts/v7/generate-tokens.mjs --check`, `node scripts/ci/lint.mjs`, and `git diff --check` pass.
- Playwright discovers 44 cases. The foundation suite now also checks primary-action hover contrast, standalone Pad navigation/reload, and actual Reader format-label bounds at 320 px and 200% text.

The first fresh review reported four blocking findings, fixed with regression tests: primary-hover contrast, document appearance across the sibling Pad route, Reader format reflow, and preservation of ordinary no-flags URLs in the capture helper.

The second fresh review reported six blocking findings, also fixed with regressions: unusual hash paths reach the router without crashing appearance boot; enlarged selected tab labels wrap within the unobscured track; touch capture transfer keeps row swipes and sheet drags active; tablet keyboard commands retain their 700 px breakpoint independently of the 900 px rail; exported share cards omit graph rules under v8; Reader control borders and pressed switch labels meet the contrast roles. The affected run passed 54 tests in nine files. Added browser cases measure actual selected-label bounds and rendered border/pressed-label contrast.

`TZ=UTC npx vite build` passed, and `TZ=UTC npm run postbuild` verified PWA release artifacts and all 55 brand assets. The final combined build could not complete TypeScript checking: the process was killed with exit 137 even when run separately with a 4 GB Node heap. Earlier implementation typechecks passed; the Ready head's complete typecheck must run in CI. No budget, dependency, gate or test was loosened.

The third and final fresh review and final affected checks follow on the pushed fixes.

### Remaining verification

No implementation is intentionally deferred. The exact environment gap is browser execution: the 32 foundation checks, 12 golden-candidate captures, and existing v7 golden/capture runs require CI's Chromium. Consequently the twelve candidate images have not been generated locally and still require capture and Owner approval. Approved goldens remain untouched.
