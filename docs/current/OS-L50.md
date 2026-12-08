## OS-L50 — v8 foundation

Task: OS-L50 · Agent: chat-731482#q9mz

The complete v8 foundation is built behind `v8Look`: default off, enabled for Beta testing devices. The approved `docs/v7/golden/` files are untouched. Implementation and verification are in progress in this early API publication.

### Stable component API for stacked tasks

Import components and their exported prop types from `src/ui/v8`. OS-L51, OS-L52, OS-F6, OS-L55, OS-L56 and OS-L57 may build against these contracts. Render them only in the v8 path. The shell provides the snackbar and universal-bar contexts; independently mounted surfaces should provide those contexts explicitly.

| Component | Contract |
| --- | --- |
| AppBar | `title`, optional `eyebrow`, `onBack`, up to two `actions: {label, icon, onClick, disabled?, pressed?}[]`, optional `menu: MenuAction[]` and `menuLabel`. A 56 px task header with a sans title. |
| Sheet | `open, onClose, title, children`; optional `initialDetent: 'peek' | 'half' | 'full'`, `primary: {label, onClick, disabled?}`, `cancelLabel`, `returnTarget`. Focus is trapped and returned. Escape and the shell Back stack close it. |
| SnackbarProvider / useSnackbar | `show({message, action?: {label, onClick}, durationMs?})` and `dismiss()`. One current message, 5 s by default, paused for hover and focus. |
| useUndo | Returns a function accepting `{message, apply, revert, onError?}`; applies immediately and offers Undo through the current snackbar. |
| ListRow | `title`; optional `subtitle, leading, value, onOpen, actions, menuLabel`, and `swipe: {left?, right?}`. Each swipe action is `{label, icon?, undo: {message, apply, revert, onError?}}`; the same action appears in the keyboard-accessible row menu. |
| IconButton | `label`, optional `pressed`, and ordinary button props/children. |
| Switch / Checkbox | `label, checked, onChange`, optional `disabled`. Switch displays On or Off and invokes the change immediately. |
| Chip | Button props/children plus optional `selected`. |
| Segmented | `label, options: {value, label, disabled?}[], value, onChange`. Native radio keyboard behavior. |
| Skeleton | Optional `rows, label`; stable row geometry and a static reduced-motion rendering. |
| ProgressRow | `title`, optional `detail, value, onCancel, background`. Background work retains its Cancel action. |
| Banner | `kind: 'offline' | 'error'`; optional `title, detail, onRetry, children`. Cached children remain rendered. |
| NoResults | `query`; web search and Ask Claude requests pass through the universal bar. |
| UniversalBarSlot | Optional `placeholder, command`; a 48 px search pill. |
| UniversalBarProvider | Optional `onOpen, fallbackOpen`, plus `children`. Handlers receive `{kind: 'search' | 'web' | 'ask-claude', query?}`. The shell supplies its existing v7 Search sheet as the fallback. |

Usage:

```tsx
const undo = useUndo();
<ListRow title={entry.title} value={entry.amount} actions={[
  {label: 'Remove', onClick: () => undo({
    message: 'Entry removed', apply: () => remove(entry.id), revert: () => restore(entry),
  })},
]} />
<Sheet open={editing} onClose={() => setEditing(false)} title="Edit entry"
  initialDetent="half" primary={{label: 'Save', onClick: save}}>
  {fields}
</Sheet>
```

### Role and layout contracts

Generated variables: `--v8-page`, `--v8-card`, `--v8-raised`, `--v8-overlay`, `--v8-border`, `--v8-control`, `--v8-ink`, `--v8-secondary`, `--v8-muted`, `--v8-link`, `--v8-accent`, `--v8-hover`, `--v8-shadow`, `--v8-radius`, `--v8-control-radius`, `--v8-title-size`, `--v8-card-title-size`, `--v8-serif`, `--v8-sans`, `--v8-focus` and `--v8-on-accent`. Token source remains `src/ui/v7/design-tokens.json`; regenerate with `node scripts/v7/generate-tokens.mjs`.

`--dock-safe-area` reserves the bottom chrome plus 16 px, with a 96 px phone minimum. The navigation items and default navigation stay with their existing owners. OS-L48's optional mini-browser slot is empty by default.

### Verification in progress

- Flag unit tests: default off, Beta on and allowed/forbidden overrides.
- Token table: every retained theme, both modes and high contrast; text at least 4.5:1 and control/focus borders at least 3:1 against page and card.
- Paper/sky migration and route-ground mapping, immediate Muted background, Reduce effects/high contrast/forced-colour exclusions.
- Shared-component interaction tests: Sheet focus/Back/Escape/detents, snackbar timeout/pause/singleton, optimistic Undo, row swipe/menu equivalents.
- Shell isolation, responsive dock and kit interactions.
- `tests/e2e/v8-foundation.spec.ts`: 390×844 and 1180×820, day/night, kit plus Money/Settings/Life/Reader, axe serious/critical checks, no grid, final-row clearance, 320 px and 200% text, background switch and flag-off DOM isolation.
- `tests/e2e/v8-golden.spec.ts`: twelve Owner-approval candidates (Today, Focus, Calendar Day, Atlas, review round and Path map, day/night, 390×844). Writes only `docs/v7/golden-candidates/v8/` and attaches each capture to the test report.

Browser execution is unavailable in this environment: Playwright Chromium download returns HTTP 403; `/usr/bin/chromium` exists but its target `/usr/lib/chromium/chromium` is missing. The browser suites and capture generation are provided for CI. No approved golden is replaced or claimed as verified from an unavailable run.

Final test results and fresh-subagent self-review will be recorded before Ready.
