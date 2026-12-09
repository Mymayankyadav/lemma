## OS-L58 · v8 screen audit

The sweep uses the existing default-off, Beta-on `v8Look` flag. The app applies the shared 48 px target and dock rules at the document boundary, including on direct entries, hash navigation, sheets, Pad and standalone consent.

### Screen inventory

| Screens | What changed | Reference |
| --- | --- | --- |
| Calendar Week, Month and Agenda, Tasks and its filter/editor sheets, Time Log and its entry actions | Compact task bars, dock clearance and full-size controls. Tasks and the weekly Time Log have search and first-use actions. Calendar block deletion and Time Log Void and Restore apply immediately and offer a checked Undo. | Existing Calendar and Tasks captures under `docs/v7/golden/ui-audit/` |
| Paths, New path, Path Sources, Sessions, Cards and Exam tabs, Checkpoint and Session | Shared targets and dock clearance. Long source and session lists have search. An empty Sessions tab links to the tutor for that path. | `path-sessions-empty` and existing v7 captures where available |
| Manage sources and Source reader | The manager puts Add source first, with document icons, preparation states, search above six items and swipe and menu actions. Live deletion keeps the upload queue mounted and shows Undo in the sheet using the Reader Library’s owner-scoped journal receipt. The reader keeps the manager's queue and search in place, keeps page controls visible while scrolling, and can show the original scan alongside the transcription on wide screens. It reports when a requested scan page is missing and exports the source's prepared pages from any page. | `source-manager`, `source-reader`, `source-checked`, `source-edit` |
| Review hub, Review finished, Cards, Card detail, Atlas list and layers, Practice, Week and Close the day | Shared targets and the 56 px Close the day bar. Review, Progress and Week use scrollable 48 px chart controls. Card deletion, pause and resume use the existing checked write and a snackbar Undo. Atlas List keeps Edit concept and the version-checked merge impact review. | Existing v7 captures where available |
| Inbox card stack, list, plans and plan detail | Search the list and plans. In v8 the named batch action uses the existing deferred write with a five-second Undo window. Compact headers and 48 px controls apply to the stack, batch and edit actions. | Existing Inbox captures |
| Progress overview, Learning and Time, Life progress | Sized chart controls and an accessible almanac grid. Dock clearance and keyboard access apply to the existing Progress views. | `life-progress` and the existing Progress captures |
| Settings index, Appearance, Reminders, Planning, Study, Subjects, Tutor, Advanced, Data and account, Integrations, Security, Connections and OAuth consent | Supported settings switches continue saving immediately. The colour swatches show their actual theme. Settings links use canonical destinations and standalone consent shares the v8 target rules. | Corresponding `settings-*`, `connections` and `oauth-consent*` families |
| Sign in, both Welcome paths, page not found, browser availability, Pad and Tutor | Removed product walkthrough entries and updated wording for real rendered or reviewed content. Both Welcome path-creation steps use the 56 px app bar. Availability offers a single contextual action. | `not-found`, `welcome-create-path`, `room-welcome-create-path` and the existing v7 screens |
| More, Notebook, Browser and its synced sections | Dock clearance, compact headers and scoped list search against synced data. Device-only sections show their availability. The empty Drive list links directly to Browser safety. Bare Life Browser keeps collection progress and shows actual activity states. Saved section links reach the corresponding Browser section. | `more`, `more-notebook`, `life-browser` |
| Life, Activity link, Mail, Money, Weekly, Web, Memory and the suggestion editor | Shared sizing and dock rules cover the Life list states. The Memory suggestion's pencil is an Edit item in its row menu. Legacy Life addresses land on their canonical destinations. | Corresponding `life-*` families |
| Money overview, review, entries, entry detail/replacement, logging, budgets, bills and rules | Shared target sizing and app bar. Policy and category rules, automatic payment on saved bills and income, and hard limits save from the list, with a version-checked Undo. Bills & income searches long lists locally while keeping the seven-day totals. Editors save the remaining fields. | `money-overview`, `money-review`, `money-spend`, `money-entry*`, `money-log`, `money-budgets`, `money-bills`, `money-rules` |
| Money accounts and editor, settings, chat connections, statements and import, receipts, shared files, Ask, decisions, Wishlist, trials and supplies | The shared targets and dock work apply to the existing pages and sheets. Former workflow addresses resolve to their canonical screens. | Corresponding `money-*` families |
| Money portfolio, Look-through, goals, rebalance, tax, holdings and editor, investment import, Kite sync and plans, Kite basket, saved payees, payment handoff and execution history/detail | Shared sizing and clearance, including on guarded handoff routes. The browser audit uses a synthetic signed-in bridge and reads these routes without sending a Money command. | Corresponding `money-*` families |
| Reader Library, import, reading, Ask, Ask links and unavailable book | Removed the empty Library walkthrough. The existing add-material and arXiv entry open the real import sheet. Both legacy Ask links open the composer over the selected section. Reading has an offline banner, and an unavailable book gives an action back to Library. | `reader-empty`, `reader-library`, `reader-import`, `reader-reading`, `reader-ask` |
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
- `tests/e2e/os-l58-interactions.spec.ts` exercises Time Log search, Void, Restore and Undo. It also covers Calendar block deletion, card deletion across navigation, saving Money switches, the Memory suggestion menu, and Tasks search and offline continuity. The live source deletion case holds one upload in processing and keeps the next queued through deletion and exact journal Undo. The partial connector PDF case checks both the manager menu and the untranscribed reader page for removal of the unavailable handoff. Other source cases cover search, swipe, export from a blank page, page jump, a missing scan and navigation using the original PDF's count. The long-income case filters 32 saved rows, clears search and verifies unchanged forecast totals.
- The `source-reader-checked` and `source-reader-editing` scenes perform Mark checked and enter a transcription edit before capture. The `welcome-create-path` and `room-welcome-create-path` scenes reach the path-creation step. All four capture both viewports in both themes and check the 56 px header.
- The `money-payment` and `money-kite-basket` scenes wait for the populated payee form and basket controls. They use an empty execution status, a chosen purchase proof and an accepted plan in a signed-in fixture that rejects Money command requests.
- In Pad, the Path and Checkpoint selectors sit side by side when both have loaded and desktop popovers are in use. The 700 px interaction test switches between both open lists. The 1024 px case in `editor-surface-contracts.spec.ts` checks search, keyboard focus and switching lists by pointer.
- `tests/unit/audit/time-log-route.test.tsx` checks the version passed to each write after a warm read. It covers the confirmation sheets with `v8Look` off and the immediate Void, Restore and snackbar Undo with it on.
- The desktop Sheet test opens Money Log and Reader Import with `v8Look,v6Shell,-v7Shell`. It checks the right edge and full viewport height at 900 and 1180 px in both modes. The Source Reader scenes cover owned source text and a demo record whose page has no usable transcription.
- Irreversible data removal retains its confirmation. Permission disclosures, native confirmation and payment handoff prerequisites retain their existing owner actions.
- The continuation merged the final OS-L56 PR head and then `origin/main` after OS-L51, OS-F6 and OS-L56 merged. The OS-L56 branch had been deleted, so its recorded PR head was fetched directly. The merge retains the OS-L51 Browser cache prefixes and owner scope, the OS-F6 commitment refresh, and the upstream Pop out and OS-L56 account-deletion tests.

### Verification

- Build checks use `npm run typecheck`, the Vite production and Playwright builds, `node scripts/check-pwa.mjs`, `node scripts/brand/asset-lint.mjs` and `git diff --check`. The Playwright build exposes the route inventory to the audit.
- The two OS-L58 Playwright specs run in Chromium. Each route audit attaches its named captures to the test report. The PR records results against the tested head.
- The legacy transcription touch test renders both legacy variants and checks the selector granting a 44 px target for Retry, Save page, Cancel, Edit page and Mark checked. The Memory tests retain all write and Undo assertions and reach Edit through the row menu.
- The existing `life-memory-edit` capture opens that menu for “Prefers lecture series” and verifies the title in the suggestion editor before taking each phone and desktop screenshot in day and night.
- The audit checks the design reference for the checked and editing Source Reader and each More route. It holds back the section response on the Reader, Ask and answer links and verifies that each capture waits for the original passage.
- The scope check compares the complete OS-L58 delta with the merged bases on `main`.
- After OS-L48 merged, the shell kept the current route for external links, the original PDF kept its link annotations, and the tutor kept its embedded browser controls. The mini-browser, Reader and OS-L58 tests exercise those paths alongside task headers and scan page counts.

Nothing left in the Control-defined merge bar.

### Known gaps (Harden)

- At 390×844 with `v8Look,v6Shell,-v7Shell`, open demo Sign in, Insights or Settings. Sign in and Settings show “example workspace” wording. Insights shows “Example workspace · demonstration history,” and its range and view selectors remain 44 px. The Settings Menu target also remains 44 px. The beta sweep uses the v7 shell. [Sign-in and Insights findings](https://github.com/Mymayankyadav/lemma/pull/2065#issuecomment-7544680912) · [Settings finding](https://github.com/Mymayankyadav/lemma/pull/2065#issuecomment-7545044092)
- In the older OS-F6 account-deletion fixture, restore a conflicted live journal, open Settings and start account deletion. On stack parent `544d66cf`, the test stopped at a Settings render error before reaching the deletion. OS-L56 later updated that test to use the current v8 Settings and confirmation flow. [Account-deletion finding](https://github.com/Mymayankyadav/lemma/pull/2065#issuecomment-7544680912)
- A connector PDF with a three-page scan and `page_count = 1` can show pages 2 and 3 in the reader. Asking the connector to save page 2 fails at its saved page limit. Control deferred the handoff until its save path can support the remaining pages. [Control’s triage](https://github.com/Mymayankyadav/lemma-control/blob/main/specs/OS-L58.md)
