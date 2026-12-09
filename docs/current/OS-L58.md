## OS-L58 · v8 screen audit

The sweep uses the existing default-off, Beta-on `v8Look` flag. The app applies the shared 48 px target and dock rules at the document boundary, including on direct entries, hash navigation, sheets, Pad and standalone consent.

### Screen inventory

| Screens | What changed | Reference |
| --- | --- | --- |
| Calendar Week, Month and Agenda, Tasks and its filter/editor sheets, Time Log and its entry actions | Compact task bars, dock clearance and full-size controls. Tasks and the weekly Time Log have search and first-use actions. Calendar block deletion and Time Log Void and Restore apply immediately and offer a checked Undo. | Existing Calendar and Tasks captures under `docs/v7/golden/ui-audit/` |
| Paths, New path, Path Sources, Sessions, Cards and Exam tabs, Checkpoint and Session | Shared targets and dock clearance. Long source and session lists have search. | Existing v7 captures where available |
| Manage sources and Source reader | The manager puts Add source first, with document icons, preparation states, search above six items and swipe and menu actions. Pending connector PDFs can open a Claude transcription prompt. Live deletion reuses the Reader Library’s owner-scoped journal receipt for Undo. The reader keeps the manager's upload queue and search in place, keeps page controls visible while scrolling, and can show the original scan alongside the transcription on wide screens. It reports when a requested scan page is missing and exports the source's prepared pages from any page. | `source-manager`, `source-reader` |
| Review hub, Review finished, Cards, Card detail, Atlas list and layers, Practice, Week and Close the day | Shared targets and the 56 px Close the day bar. Review, Progress and Week use scrollable 48 px chart controls. Card deletion, pause and resume use the existing checked write and a snackbar Undo. Atlas List keeps Edit concept and the version-checked merge impact review. | Existing v7 captures where available |
| Inbox card stack, list, plans and plan detail | Search the list and plans. In v8 the named batch action uses the existing deferred write with a five-second Undo window. Compact headers and 48 px controls apply to the stack, batch and edit actions. | Existing Inbox captures |
| Progress overview, Learning and Time, Life progress | Sized chart controls and an accessible almanac grid. Dock clearance and keyboard access apply to the existing Progress views. | `life-progress` and the existing Progress captures |
| Settings index, Appearance, Reminders, Planning, Study, Subjects, Tutor, Advanced, Data and account, Integrations, Security, Connections and OAuth consent | Supported settings switches continue saving immediately. The colour swatches show their actual theme. Settings links use canonical destinations and standalone consent shares the v8 target rules. | Corresponding `settings-*`, `connections` and `oauth-consent*` families |
| Sign in, both Welcome paths, page not found, browser availability, Pad and Tutor | Removed product walkthrough entries and updated wording for real rendered or reviewed content. Availability offers a single contextual action. | `not-found` and the existing v7 screens |
| More, Notebook, Browser and its synced sections | Dock clearance, compact headers and scoped list search against synced data. Device-only sections show their availability. The empty Drive list links directly to Browser safety. Bare Life Browser keeps collection progress and shows actual activity states. Saved section links reach the corresponding Browser section. | `navigation-after`, `life-browser` |
| Life, Activity link, Mail, Money, Weekly, Web, Memory and the suggestion editor | Shared sizing and dock rules cover the Life list states. The Memory suggestion's pencil is an Edit item in its row menu. Legacy Life addresses land on their canonical destinations. | Corresponding `life-*` families |
| Money overview, review, entries, entry detail/replacement, logging, budgets, bills and rules | Shared target sizing and app bar. Policy and category rules, automatic payment on saved bills and income, and hard limits save from the list, with a version-checked Undo. Editors save the remaining fields. | `money-overview`, `money-review`, `money-spend`, `money-entry*`, `money-log`, `money-budgets`, `money-bills`, `money-rules` |
| Money accounts and editor, settings, chat connections, statements and import, receipts, shared files, Ask, decisions, Wishlist, trials and supplies | The shared targets and dock work apply to the existing pages and sheets. Former workflow addresses resolve to their canonical screens. | Corresponding `money-*` families |
| Money portfolio, Look-through, goals, rebalance, tax, holdings and editor, investment import, Kite sync and plans, Kite basket, saved payees, payment handoff and execution history/detail | Shared sizing and clearance, including on guarded handoff routes. The browser audit uses a synthetic signed-in bridge and reads these routes without sending a Money command. | Corresponding `money-*` families |
| Reader Library, import, reading, Ask, Ask links and unavailable book | Removed the empty Library walkthrough. The existing add-material and arXiv entry open the real import sheet. Reading has an offline banner, and an unavailable book gives an action back to Library. | `reader-empty`, `reader-library`, `reader-import`, `reader-reading`, `reader-ask`, `reader-ask-reply` |
| Shared Sheet and component kit | The v8 Sheet positions itself when the v6 shell is active. The kit’s existing component specimens are audited, with its fixture copy exempt from the wording check. | `money-log`, `reader-import`, `kit`, `components-*` |

The audit attaches 390×844 and 1180×820 day and night PNGs and names the matching v8 reference family in the test report. The phone comparisons covered Browser, Appearance, Reader Library, Money Rules, Source Manager and Source Reader. The Source Manager comparison uses document icons and the preparation table with the upload action above the list. The Source Reader comparison uses the named app bar and a sticky page bar, with split transcription and scan on desktop. [Owner’s v8 reference set](https://github.com/Mymayankyadav/lemma-control/tree/assets-v9/plan/v9/v8-reference/screens)

### Golden exemptions

| Approved golden | Reason |
| --- | --- |
| Today | Frozen Today core. The stacked OS-L52 work owns Needs you and the Lemma bar. |
| Focus | Frozen immersive timer. |
| Calendar Day | Frozen day ruler and schedule. A bare route defaults to Day on phones and Week on desktop. Week, Month and Agenda are audited independently. |
| Atlas | Frozen Atlas map. The explicit list and the list that opens for dense graphs are audited. |
| Review round | Frozen grading layout. Review hub and completion are audited. |
| Path map | Frozen Path overview and map. The other Path tabs, Checkpoint, Session and Tutor are audited. |

### Evidence

- `tests/e2e/os-l58-screen-audit.spec.ts` compares its inventory with the active router and checks non-frozen screens at 390×844 in both modes. It reports undersized or clipped controls, dock overlap at the last focusable control and pinned primary actions, scaffolding copy, and serious or critical axe violations.
- The shared broken page is exercised in Vitest and in Chromium. The Chromium test verifies all four checks against real layout and axe.
- `tests/e2e/os-l58-interactions.spec.ts` exercises Time Log search, Void, Restore and Undo. It also covers Calendar block deletion, live source deletion with exact journal Undo, source search, swipe and transcription handoff, card deletion across navigation, saving Money switches, the Memory suggestion menu, and Tasks search and offline continuity. Source Reader cases cover a pending upload queue, export from a blank page, page jump, a missing scan and navigation using the original PDF's count. A partially transcribed connector PDF retains its handoff while recorded metadata gives only the highest saved page.
- The desktop Sheet test opens Money Log and Reader Import with `v8Look,v6Shell,-v7Shell`. It checks the right edge and full viewport height at 900 and 1180 px in both modes. The Source Reader scenes cover owned source text and a demo record whose page has no usable transcription.
- Irreversible data removal retains its confirmation. Permission disclosures, native confirmation and payment handoff prerequisites retain their existing owner actions.
- The continuation merged the current OS-L51, OS-F6 and OS-L56 heads in that order. The Money branch was deleted after merge, so its recorded PR head was fetched directly. The OS-L51 cache prefixes and owner scope were combined with the Browser search term, and the current Money commitment refresh was combined with the list switches.

### Verification

- Build checks use `npm run typecheck`, the Vite production and Playwright builds, `node scripts/check-pwa.mjs`, `node scripts/brand/asset-lint.mjs` and `git diff --check`. The Playwright build exposes the route inventory to the audit.
- The two OS-L58 Playwright specs are run in Chromium. The continuation's capture output is `test-results/os-l58-c-release`. The PR records the results against the tested head.
- The legacy transcription touch test renders both legacy variants and checks the selector granting a 44 px target for Retry, Save page, Cancel, Edit page and Mark checked. The Memory tests retain all write and Undo assertions and reach Edit through the row menu.
- The scope check for the continuation compares its delta against the ordered stack. The gate covers the stacked PR as a whole after the remaining base merges.

Nothing left in the implementation. The merge from `main` and Ready wait for the remaining base PRs.
