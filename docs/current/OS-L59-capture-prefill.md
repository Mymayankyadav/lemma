## OS-L59 capture drafts

The browser can send an editable card to the active Cards editor or an editable quotation to the existing Notebook quick-note composer. The owner chooses the card’s path and presses **Create card**, or presses **Save** for a quick note. A supplied page title and HTTP(S) address appear in the editable text and persist through the normal save command. See [the capture link contract](OS-L59.md) for the query fields, limits and existing feature gates.

Notebook quick notes accept quotations from arbitrary web pages. Reader notes require a book and passage anchor, and Life memories have their own category and chat-access semantics. Quick notes already support plain text in both demo and live mode.

The capture route tests exercise the v7, v6 and legacy card editors, edit validation, two consecutive incoming links, cancellation, and fresh-adapter readback. They also exercise the Notebook and Quick capture menu configurations independently and verify that opening a quote never dispatches a save, discard or pending-file cleanup. The OS-L58 router audit includes the new note draft.

### Verification

The affected Vitest run passed 113 tests across 20 files, including 25 new capture tests. The rendered tests exercise the real demo save adapters and read saved cards and notes back through a fresh adapter. An additional delayed-save case verifies that completion of an earlier save leaves a newer draft on screen.

```sh
./node_modules/.bin/vitest run tests/unit/capture tests/unit/cards tests/unit/cards-v6 \
  tests/unit/v7/n303-quick-capture-sheet.test.tsx tests/unit/v8/notebook.test.tsx \
  tests/unit/app/routes-lazy.test.ts tests/unit/ritual/record-picker-identities.test.tsx \
  tests/unit/ritual/record-picker-empty-choices.test.tsx tests/unit/v7/n157-u4.test.tsx \
  tests/unit/v7/release-r0.test.tsx
./node_modules/.bin/tsc -b --pretty false
npm run build
```

TypeScript and the production build passed. The postbuild checks verified the PWA manifest, service worker, icons and all 55 brand assets. The Playwright scene awaits browser execution. The local Chromium executable was unavailable, and the Playwright browser download returned HTTP 403.
