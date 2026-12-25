## OS-L86 · One next action in Search

### Contract and implementation

The existing universal sheet hosts the card only with both `universalSearch` and `actionBar` enabled. `fileIntake` separately controls the attachment row. This adds no new route, flag or provider. The owner’s recent destinations, active timer, authorized running workflow and latest path supply the idle groups. The workflow row uses the Life workflow route with the task and run references understood by OS-L73. With that detail screen absent the route opens the workflow library.

Local path matching and local browser providers handle partial typing, and ordinary text also asks the owner-scoped account index while typing, as Search does with the action bar off. Enter on ordinary text submits to the owner’s index or leaves the proposal available for inspection. An explicit internal open or selected internal destination can navigate. A slash command with a write has its own button outside the listbox. Capture text and private Money text stay out of external suggestions. Search keeps the existing Ask action last. An active host binding remains OS-L89’s responsibility. Its reviewed proposals can use the optional host label on `ActionFrame`.

Search preserves the snapshot for Back in memory. A weak association restores the cursor and scroll without routing those values. IME composition holds the last selection until composition ends. Keyboard dismissal keeps the existing shell’s focus return. Late batches append under the selection.

### Verification

- 164 tests passed in 10 files across the search, privacy and flag suites, including the original slash-command, browser and Money checks. Tests cover the flag-off markup, a tied target, delayed results, IME, cursor and scroll restoration, accessible names, workflow selection and Enter without writes.
- Four Chromium checks passed at 200% text in day and night themes at 390 × 844 and 1180 × 820. They exercise Ctrl+K, the owner’s example, the card’s accessible name and button size, Ask placement and Escape.
- The TypeScript check passed before the workflow row was connected. The final bundle check covers the complete tree.

### Remaining device checks

TalkBack and keyboard behavior on the physical phone still need device testing. Browser assertions cover accessible names and focus order. The timer and capture effects belong to OS-L87 and OS-L88.

### Waiting file shares

For a waiting file share, a Search sheet that cannot show the attachment row opens the existing Quick capture editor and chooser. This applies to Money-only Search and to a disabled action bar or universal Search. An existing typed Search stays mounted with the same query. No query preset or route change is necessary. The fallback requires file intake and the same owner generation. An owner change removes the editor. Ordinary Search remains unchanged when no share is waiting.

Four synthetic cases failed before the correction. Six handoff cases then passed, including reuse of a mounted action bar and the unchanged off path. The related intake tests passed for a total of 19 checks in three files. They use native metadata fixtures. Physical Android delivery remains a separate check.

### Back from an account search

Enter on ordinary text submits a search to the current owner’s index. After the owner opens a result, Back can repeat that search and restore the selected row. The in-memory return record must still match the same session, query, scope and selection. It grants no access to private Money text. Typing or choosing a scope clears the submission, even when an edit returns to the same text.

At `70cd5439`, the hosted OS-F5 and OS-L51 cases looked for account results before submitting their queries. The OS-F5 return path also exposed a separate omission. Back restored the field and selection ID but lost the explicit submission. The scoped unit suite `tests/unit/search/action-bar.test.tsx` passed 19 tests in one local run, including the return sequence and rejection of a copied or changed snapshot, owner rotation and private text. The two browser cases require a separate check after their fixture scope is approved.

### Account results while typing

With the action bar on, ordinary text now asks the owner-scoped account index while the owner types, as it already did with the action bar off. The matching paths cached on the device stay beside those results. Before this change, account results appeared only after Enter, and the existing OS-F5 and OS-L51 browser cases failed because they expect them while typing.

The index request is the existing `search_everything` call on Lemma's own database for the signed-in owner. It is read-only and writes nothing an attached agent can pick up. Typing still sends nothing to an attached agent. The Ask row opens only on its own activation, workflow hosts receive no request, and external web suggestions stay off while the action bar is on. Capture drafts, slash commands, calculations and private Money text still send nothing.

Enter on ordinary text still submits the same text to the index and hides the cached path rows. Back restores that submission only for the same session, query, scope and selection.

`tests/unit/search/action-bar.test.tsx` covers results while typing without Enter. A second case types partial and full queries, including an Ask phrase and a task draft. In that case the only request is the owner index with the typed text. Nothing calls the Ask link, workflow hosts, external suggestions, `fetch` or `sendBeacon`. The earlier cases now expect the index request while typing instead of none. They also use a cached path row to show whether a Back submission was restored. Without the engine change, the while-typing case and eight of the earlier cases fail.

### Enter, ordinary words and the rows below a card

Enter opens the selected row when that writes and sends nothing. That covers
an internal page, an address, Reader, Settings and New research, and it
copies a calculated answer. Without a selection it does the same for an
address, a calculation, a Money question or a command, as Search does with
the action bar off. Commands that write keep their own button. Web and Ask
rows send the text to another service, so Enter on a selected one does
nothing. A tap opens them, and Ctrl or Cmd and Enter still searches the web.

A card no longer replaces the search. A path card, a cart request, a saved
routine or a Money view shows at most three other results under
Alternatives, with Ask last. Only the path on the card is left out of them.
A card that cannot open anything leaves out none.

`tests/unit/search/action-bar.test.tsx` covers an address, `12*7`,
`balance`, `/research`, seven ordinary phrases and two paths with similar
names. Those cases fail without the change.
