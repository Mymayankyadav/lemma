## OS-L58 · v8 screen audit

The sweep uses the existing default-off, Beta-on `v8Look` flag. The app applies the shared 48 px target and dock rules at the document boundary, including on direct entries, hash navigation, sheets, Pad and standalone consent.

### Screen inventory

| Screens | What changed | Reference |
| --- | --- | --- |
| Calendar Week, Month and Agenda, Tasks and its filter/editor sheets, Time Log and its entry actions | Compact task bars, dock clearance and full-size controls. Tasks and the weekly Time Log have search and first-use actions. Calendar block deletion and Time Log Void and Restore apply immediately and offer a checked Undo. | Existing Calendar and Tasks captures under `docs/v7/golden/ui-audit/` |
| Paths, New path, Path Sources, Sessions, Cards and Exam tabs, Checkpoint and Session | Shared targets and dock clearance. Long source and session lists have search. Manage sources groups Edit and Delete under a row menu. Live deletion reuses the Reader Library’s owner-scoped journal receipt for Undo. The maths displayed while editing a source uses the saved title renderer. | Existing v7 captures where available |
| Review hub, Review finished, Cards, Card detail, Atlas list and layers, Practice, Week and Close the day | Shared targets and the 56 px Close the day bar. Review, Progress and Week use scrollable 48 px chart controls. Card deletion, pause and resume use the existing checked write and a snackbar Undo. Atlas List keeps Edit concept and the version-checked merge impact review. | Existing v7 captures where available |
| Inbox card stack, list, plans and plan detail | Search the list and plans. In v8 the named batch action uses the existing deferred write with a five-second Undo window. Compact headers and 48 px controls apply to the stack, batch and edit actions. | Existing Inbox captures |
| Progress overview, Learning and Time, Life progress | Sized chart controls and an accessible almanac grid. Dock clearance and keyboard access apply to the existing Progress views. | `life-progress` and the existing Progress captures |
| Settings index, Appearance, Reminders, Planning, Study, Subjects, Tutor, Advanced, Data and account, Integrations, Security, Connections and OAuth consent | Supported settings switches continue saving immediately. The colour swatches show their actual theme. Settings links use canonical destinations and standalone consent shares the v8 target rules. | Corresponding `settings-*`, `connections` and `oauth-consent*` families |
| Sign in, both Welcome paths, page not found, browser availability, Pad and Tutor | Removed product walkthrough entries and updated wording for real rendered or reviewed content. Availability offers a single contextual action. | `not-found` and the existing v7 screens |
| More, Notebook, Browser and its synced sections | Dock clearance, compact headers and scoped list search against synced data. Device-only sections show their availability. The empty Drive list links directly to Browser safety. | `navigation-after`, `life-browser` |
| Life, Activity link, Mail, Money, Weekly, Web, Memory and the suggestion editor | Shared sizing and dock rules cover the Life list states. The Memory suggestion's pencil is an Edit item in its row menu. Legacy Life addresses land on their canonical destinations. | Corresponding `life-*` families |
| Money overview, review, entries, entry detail/replacement, logging, budgets, bills and rules | Shared target sizing and app bar. Policy and category rules, automatic payment and hard limits save from the list, with a version-checked Undo. Editors save the remaining fields. | `money-overview`, `money-review`, `money-spend`, `money-entry*`, `money-log`, `money-budgets`, `money-bills`, `money-rules` |
| Money accounts and editor, settings, chat connections, statements and import, receipts, shared files, Ask, decisions, Wishlist, trials and supplies | The shared targets and dock work apply to the existing pages and sheets. Former workflow addresses resolve to their canonical screens. | Corresponding `money-*` families |
| Money portfolio, Look-through, goals, rebalance, tax, holdings and editor, investment import, Kite sync and plans, Kite basket, saved payees, payment handoff and execution history/detail | Shared sizing and clearance, including on guarded handoff routes. The browser audit uses a synthetic signed-in bridge and reads these routes without sending a Money command. | Corresponding `money-*` families |
| Reader Library, import, reading, Ask, Ask links and unavailable book | Removed the empty Library walkthrough. The existing add-material and arXiv entry open the real import sheet. Reading has an offline banner, and an unavailable book gives an action back to Library. | `reader-empty`, `reader-library`, `reader-import`, `reader-reading`, `reader-ask`, `reader-ask-reply` |
| Component kit | The audit measures the existing component specimens. Only the kit’s fixture copy is exempt from the wording check. The product build excludes this route. | `kit`, `components-*` |

References are owner-supplied PNGs in [the v8 reference set](https://github.com/Mymayankyadav/lemma-control/tree/assets-v9/plan/v9/v8-reference/screens). The audit attaches the 390×844 and 1180×820 day/night PNGs and records the reference family where a v8 image exists. The v9 changes apply to the v8 references.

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
- `tests/e2e/os-l58-interactions.spec.ts` exercises Time Log search, Void, Restore and Undo. It also covers Calendar block deletion, live source deletion with exact journal Undo, card deletion across navigation, saving Money switches, the Memory suggestion menu, and Tasks search and offline continuity.
- Irreversible data removal retains its confirmation. Permission disclosures, native confirmation and payment handoff prerequisites retain their existing owner actions.
- The six base PRs were integrated in the order in the build order. OS-L52 and OS-L56 overlapped the shell/search audit, and OS-L57 overlapped the Browser-link tests. The merge resolutions preserve both feature paths.

Validation and self-review are in progress.
