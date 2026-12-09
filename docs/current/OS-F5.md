## OS-F5 · The Lemma bar

PR #2053 delivers OS-L43, OS-L44 and OS-L45 in order. Continuation `codex-C-OS-F5-5` addresses the Rework verdict on `7464f635aa1a6f5ee3d944f8eb3c20c9cca56316`.

| Member | Done and evidence |
| --- | --- |
| OS-L43 | The additive search index uses a bounded body, weighted vector, GIN and owner indexes, one locked-down source trigger and an idempotent batched backfill. The invoker RPC enforces source visibility and owner isolation and supports literal prefixes and snippets. The client returns empty results in demo and offline mode. `search-index.mjs`, `search_01_index.sql` and the client unit tests cover the migration, permissions and read contract. The real collection fixture now returns the matching Reference URL, host and source column, verifies a changed URL, and distinguishes pin identities for the same row. |
| OS-L44 | The default-off, beta-on flag switches the existing search entry points to the Lemma bar. Tests cover answers, commands and Undo, the local Money parser and privacy, provider deadlines, stable ranking, keyboard semantics, and device history and its clearing. Ordinary searches work with Money locked or unavailable. Known Money text remains local through scope changes and navigation Back. Browser tests wait for the actual Today screen, verify Back focus, and assert the clip geometry for both themes and viewport sizes. |
| OS-L45 | The A23 adapter detects native methods independently and bounds Personal Browser and suggestions work. Tests cover absence, errors, timeouts, privacy and secret filtering, ranking, `@tabs`, native settings, and the launcher shortcut. The mounted fake-phone test verifies that an indicated Reference opens and can be pinned separately from the Product page. |

[OS-L43 verification](OS-L43.md) · [OS-L44 verification](OS-L44.md) · [OS-L45 verification](OS-L45.md)

### Test evidence

- 382 unit tests passed across 36 files, including the affected platform, Android bridge, Money, shell, search and privacy suites.
- Nine Chromium tests passed across `os-f5-lemma-bar.spec.ts` and `v7-n190-search.spec.ts`. The four overlay captures include Day and Night at 390×844 and 1180×820. The additional cases exercise flag off, expanded results, Spend and Undo, and legacy Back behavior.
- Eight PGlite suites passed. Coverage includes the search-index and Supabase acceptance SQL, Reader search, access and commands, Life Today, account deletion, task commands and Calendar commands. The non-blocking 50,000-row smoke returned 40 results in 102.8 ms.
- The production build, TypeScript, PWA and asset checks, lint and the local scope/diff checks passed.

### Contract and CI

Built against [A23 at d71e55914474fef6d87c0e31ae5815faf602a242](https://github.com/Mymayankyadav/lemma-android/tree/d71e55914474fef6d87c0e31ae5815faf602a242). The fixture at that head matches the Core test fixture. The native opener accepts destination URLs, so configured-engine search on the phone still needs a native query action. Core uses the documented Google destination through the available opener. Android device tests not runnable here (no KVM).

The shared PR gate covers typecheck, lint, affected unit and browser tests, smoke E2E, and the migration harness. The full E2E workflow runs the broader suite. The 50,000-row timing is recorded locally under the existing non-blocking performance policy. The deployed schema has no durable research reports or external URL columns on sources or memories. The index reserves the research kind and uses the existing app destinations for sources and memories.

Review added the `search_documents` capability registry and switched the bar to the current v7 focus, selection and link tokens. Calendar block results use the Calendar's current account timezone, with a migration regression test covering a block that crosses the date boundary after a timezone change. The beta platform audit checks the Lemma bar shortcut and the Privacy entry. The legacy motion audit keeps exercising the Search sheet's Escape-to-clear transition, and the Lemma bar screenshots and keyboard tests cover the new overlay.

### Independent self-review

Three fresh reviewers checked the full bundle against the member specs and the Builder rubric. Round one identified that Product and Reference links shared a pin identity. The destination-specific IDs and the SQL and mounted pin regressions fixed it. Round two found that a URL-only row still showed the primary address when a secondary link matched. The selected-link title and the real-migration URL-only fixture fixed it. Round three reported no blocking findings on `0fcd721b389b9897537082b50c748cc2e180be69`.

Nothing left in the Core implementation against the published schema and A23 contract. The available sources and native contract gaps are recorded above.

### Merge with main

Order `C-OS-F5-6` merged `bcf2898ae6eef0b79157ad014c817de0ad44a278` into the existing PR branch at reviewer head `7564debfc61b41d1811942cb9909430c9bd085fc`. The merge keeps the v8 shell and Settings changes, the Today search slot and Needs you, and the OS-F5 overlay, shortcuts, flags and Privacy controls. The legacy motion audit disables both `v8Look` and `universalSearch` so it still exercises the two Escape transitions.

The new browser regression in `os-f5-lemma-bar.spec.ts` opens the flagged overlay from v8 Today, reads the calculation result and checks focus returns to the Today trigger. The original Beta Money search regression failed on its legacy dialog locator. `money-ui.spec.ts` now exercises both dialogs and verifies the holding detail, masked amounts, merchant filter and filtered ledger.

A23's fixture was verified against [the Android merge commit](https://github.com/Mymayankyadav/lemma-android/commit/ad1866a8a839c26546fb69d2623ff1096712fe8f). Its published fields match Core, so the adapter retains its existing calls.

- 528 affected Vitest tests passed across 56 files. All 86 Chromium cases passed across `os-f5-lemma-bar`, `v7-n190-search`, `v7-platform-audit`, `surface-motion-audit`, `v8-today` and `money-ui`, including the four Lemma bar captures.
- Nine isolated PGlite suites passed: `search-index`, `today-needs-you`, `reader-search`, `reader-access`, `reader-commands`, `life-today`, `account-delete`, `task-command` and `study-command`. The non-blocking 50,000-row search smoke returned 40 results in 70.9 ms.
- The production build, typecheck, PWA and asset checks, v7 kit audit, lint, scope and diff checks passed. The PR contains no workflow changes.
- The first independent self-review caught the Beta Money regression. Both Money paths passed after the coverage fix. The second independent review checked the full bundle and both merge parents and found no blocking issues.

Nothing left in Core against the published contracts. Android device tests were not runnable here (no KVM). At that review, the repository-wide merge freeze was tracked in [issue #2069](https://github.com/Mymayankyadav/lemma/issues/2069).

### Fast-gate repair

The [fast-gate run on `4a45004c`](https://github.com/Mymayankyadav/lemma/actions/runs/48201415388) reported two OS-F5 regressions in browser coverage. The dirty Capture test expected the legacy Search dialog even though Beta opened the Lemma bar. It now forces the Search chunk to fail in both dialogs and checks Retry, Close, the unsaved draft, and the original document.

The demo source case now exercises legacy Search explicitly and keeps its original focus, Back, history, and screenshot assertions. The new signed-in Lemma bar case checks the `search_everything` request, the source destination and heading focus, restored query and selection on Back, and exclusion from local search history.

The four v8 Foundation failures also reproduced on `main` because Reader moved its import formats into the Add reading material sheet. [Incident PR #2070](https://github.com/Mymayankyadav/lemma/pull/2070) fixed those cases and landed on `main` at `f9edb081`. OS-F5 merged that commit from `main`.

- The affected selection passed 528 unit tests across 56 files, all 122 Chromium cases across the Lemma bar, navigation and motion, legacy source and Settings search, platform, Money and Today specs, plus all 42 Foundation cases after the merge.
- Nine PGlite suites passed, including the search-index acceptance SQL. The opt-in 50,000-row smoke returned 40 results in 293.5 ms during the local test run. The test is non-blocking.
- Production build, typecheck, PWA and asset checks, lint, v7 kit, and all 61 changed paths passed the local checks. One fresh self-review of the full task diff found no blocking finding. The task diff was identical after merging the Reader incident from `main`.

Nothing left in Core against the published contracts. The Core fixture matches the merged A23 contract. Android device tests were not runnable here (no KVM).
