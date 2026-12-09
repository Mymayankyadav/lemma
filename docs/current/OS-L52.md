## OS-L52 — Today: the Lemma bar and Needs you

Task: OS-L52 · Agent: chat-731846#n4xq

This continues PR #2060 on `task/OS-L52-today-needs-you`. OS-L50 #2058 merged as `6af24b095c8ff04e70d6c8c76bb26e0453a3cc08`; this branch already contains that published foundation. Built against: OS-F5 #2053 at `9faa732889405e94c6f681b1eea217e16192b463`; OS-L47 #2054 at `dbf1ad0b96cfca6d308cc90cc89741f9472c5cde`.

### Accepted phone contract

[Control's 8 Dec 2026 22:20 UTC note](https://github.com/Mymayankyadav/lemma-control/blob/main/specs/OS-L52.md) resolves the previous hand-off and [external rework](https://github.com/Mymayankyadav/lemma/pull/2060#issuecomment-7527128065). Immediate Deny with Undo applies only while an approval is queued, under the same policy lock as the phone claim. Success and Undo appear after the database commits. Claimed approvals display **Deny on phone**; a racing claim keeps the row and offers the selected phone handoff without a successful web denial or Undo receipt. Granting remains on the phone.

Open and Watch send the selected approval or Drive session through the existing private wake transport and preserve that selection in the in-app handoff. Open explicitly says to approve or deny on the phone. **Open Browser on this phone** remains a separate, accurately labelled generic launch. Exact native routing and claimed-approval web Deny/Undo are later work explicitly excluded by Control; OS-L52 has no Android dependency and does not wait for one.

### What changed

With `v8Look` enabled, Today keeps its date and Settings entry and places OS-L50's full-width 48 px `UniversalBarSlot` above Needs you. The frozen overview below it keeps its layout. The adapter in `lemmaBar.ts` dispatches OS-F5's `v7:search` contract when `universalSearch` exists and is enabled, otherwise opening the existing Search sheet. OS-L50 owns the default-off flag and shared components; no new flag or dependency is added.

Needs you shows up to five rows, then **See all (N)**, ordered as approvals, running Drive tasks, bills due today through three days ahead, Life mail deadlines, reviews due, finished research reports when their data exists, and the current book. Each row has an icon-and-text status, inline primary action and overflow menu. An empty list disappears. Hidden Life removes its rows, and Money's hide, lock and amount-reveal preferences apply to bills.

Mark paid and Undo use Money's versioned command and exact receipt. Demo payments use the shared Money ledger and preserve unrelated edits and receipts. Stop uses the existing global Life Stop and native wake. The mail action opens the existing Calendar editor with a prefilled draft inside Today. Continue reading restores the owner's bookmark or carries the progress-only book's section and layer. Loading uses shared skeletons; an error retains cached Today beneath a slim Retry banner; first use has one next step.

Overlapping phone wakes keep the most recently selected handoff and discard older success/error completions. Demo payment stages a complete reversible checkpoint before changing the shared ledger; once established, its complete state remains available in memory if storage fills, including subsequent edits and command receipts. The cold workspace-error path observes the existing owner-cleared Home cache and its timestamp without a new request, responds to late cache hydration, and removes the fallback on sign-out.

Demo Deny/Undo and Stop also retain successful changes in memory when storage reads still work but writes fail. That pending state takes precedence over the unchanged stale saved value, remains scoped to the demo profile, and yields when the saved copy changes or is cleared. Completed research runs use OS-L47's actual top-level `reader_ref` storage column through the compatible helper replacement in `20261222061902_today_needs_you_research_reports.sql`; the prior projection aliases, owner filter, Reader access checks and missing-table behavior remain supported.

The compatible `home_summary()` replacement in `20261222061900_today_needs_you.sql` adds its owner-only projection only when the existing Home/workspace request opts in. All old fields and values remain. The adapter nests private candidates under `life.needsYou`, so the existing study-cache redaction removes them from durable and tab-handoff snapshots. No new first-paint request is added.

This continuation adds Watch's selected-session wake and a compatible approval-wake update. The native receiver treats `command_pending` as a polling wake and subsequently fetches and validates authoritative commands; the wake itself creates no command, grant, claim, or session change. Drive wakes carry the selected `session_id`, including when the running session has no queued commands. Approval wakes retain the selected command `id` and `version`, including for a still-valid claimed request. The selected item stays visible in the handoff; these wakes do not claim exact native routing. The original migration is unchanged.

The mail draft lives only in the account-keyed Today component and is discarded at account/profile changes or page teardown. Its title and times never enter browser history or a shared query cache. Loading the existing Calendar editor is deferred until the action, and its normal create/Undo flow is reused. An ordinary Today refresh can remove the originating row without closing the owner's open draft.

### Done-line evidence

| Done line | Implementation and verification |
| --- | --- |
| Full-width 48 px bar, retained date/Settings, overlay/Search adapter | `V7Today.tsx`, `lemmaBar.ts`, `V7Shell.tsx`; `today-lemma-bar.test.ts` covers OS-F5 absent, off and on; `v8-today.spec.ts` checks width, height and Search focus return. |
| Seven sources, urgency order, five rows and See all, actions and Undo | `todayNeedsYouModel.ts`, `TodayNeedsYou.tsx`, `todayNeedsYouActions.ts`; `today-needs-you.test.tsx` covers ordering, limits, expiry, every action, exact selected wake/Stop targets, queued Deny/Undo, claimed/raced phone handoff, failed actions, privacy and account boundaries. `today-demo-money.test.ts` verifies the shared ledger and receipt-bound Undo. `today-mail-owner.test.tsx` crosses accounts both in place and through real browser history, with a fresh router/cache, and verifies no originating draft fields reach the second account. |
| Existing requests, compatible Home and owner-only projection | `today-needs-you.test.ts` exercises actual request builders, opt-in preferences, legacy summaries, both offline-cache paths and demo/account isolation. `today-needs-you.mjs` replays the migration history and compares old Home/exam/Money/workspace fields. `today_needs_you.sql` exercises owner/OAuth isolation, actual wake payloads/topics, Deny/Undo, claim orderings, native Stop and real Money history. |
| Loading, cached Retry, first use, hidden Life | `today-v8-states.test.tsx`, `today-v8-cache.test.tsx` and the corresponding `v8-today.spec.ts` states; shared Skeleton and Banner components. The cache regression exercises the real Home hook, failed cold workspace fetch, preserved timestamp/content, successful Retry, late hydration and auth cache clearing with no standard Home request. |
| Flag off unchanged; at most 3 requests and 1,500 DOM nodes | `v8-today.spec.ts` has four unchanged-budget cases covering both widths and both flag settings. Four legacy Today cases in `v7-screens.spec.ts` verify the frozen path. No protected threshold or test configuration changed. |
| Day/night captures at 390x844 and 1180x820 | All 24 committed PNG candidates cover `today-after`, `today-connected`, `today-empty`, `today-loading`, `today-error`, and `life-today-hidden`. This continuation decoded them, compared all 12 phone candidates with the named `assets-v9` references, and inspected all 12 desktop candidates. |

### Tests run in this continuation

- Final affected unit command below — **124 passed in 18 files**, including 26 Needs you action tests, the two cross-account mail draft regressions, the existing eight Calendar editor tests, real-hook cache recovery, demo storage and Money receipts, adapters, privacy and the affected v7 contracts.
- `node tests/mcp/sql/today-needs-you.mjs` — passed with research absent and with the exact pinned OS-L47 migration installed. Each Home entry point projects the selected completed report; old summary fields, owner/OAuth boundaries, selected wakes, queued/claimed/raced approvals, Stop and Money Undo are covered.
- `node tests/mcp/sql/life-today.mjs` — passed, including civil dates, cold boot, Home/exam/Money compatibility and owner isolation.
- `TZ=UTC NODE_OPTIONS=--max-old-space-size=3072 npm run typecheck` — passed after the final code change.
- `TZ=UTC NODE_OPTIONS=--max-old-space-size=3072 npm run build` — passed after the final code change, including TypeScript, Vite, PWA validation and asset lint.
- `node scripts/ci/lint.mjs` — **3,281 files OK**; full-base `git diff --check` passed.
- Local scope/protected-path/additive-migration checks — **56 paths in scope**, no protected-path changes, no non-additive migration operations and no new test skips.
- `TZ=UTC LEMMA_PERF=off npm run e2e -- --list tests/e2e/v8-today.spec.ts` — all **33 cases discovered**. All 24 committed PNGs decoded at the expected dimensions; independent reviewers compared all 12 phone views with the named day/night references and inspected all 12 desktop views.

The final affected command is:

```sh
TZ=UTC LEMMA_PERF=off npm test -- --maxWorkers=2 \
  tests/unit/home/today-needs-you.test.tsx \
  tests/unit/home/today-demo-money.test.ts \
  tests/unit/home/today-v8-states.test.tsx \
  tests/unit/home/today-v8-cache.test.tsx \
  tests/unit/home/today-mail-owner.test.tsx \
  tests/unit/home/today-lemma-bar.test.ts \
  tests/unit/data/today-needs-you.test.ts \
  tests/unit/data/today-demo-storage.test.ts \
  tests/unit/home/life-workspace-boot.test.ts \
  tests/unit/home/life-workspace-reentry.test.tsx \
  tests/unit/calendar/block-sheet.test.tsx \
  tests/unit/v7/n156-icons.test.tsx \
  tests/unit/contract/capability-registry.test.ts \
  tests/unit/repo/migration-versions.test.ts \
  tests/unit/v7/a-assets.test.tsx \
  tests/unit/audit/editor-data.test.tsx \
  tests/unit/v7/search-privacy.test.tsx \
  tests/unit/v7/search-browser.test.tsx
```

SQL commands use the isolated CI-version PGlite 0.5.13 harness through `PGLITE_MODULE`; no package or lockfile is changed:

```sh
node tests/mcp/sql/today-needs-you.mjs
node tests/mcp/sql/life-today.mjs
```

**Unavailable in this environment:** execution of `tests/e2e/v8-today.spec.ts` (including request/DOM budgets and regenerated captures) and the four Today capture cases in `tests/e2e/v7-screens.spec.ts`. `/usr/bin/chromium` points to a missing `/usr/lib/chromium/chromium`, and the single Playwright installation attempt returned HTTP 403. No retry or new browser pass is claimed. The 24 committed candidates are unchanged. The prior builder and external verdict recorded 33 passing Today browser cases and byte-identical flag-off captures; those are historical results, not runs on this continuation's final head. CI's fast-gate runs the unavailable browser suites on the Ready head. Device tests are not runnable here (no KVM); no native code is changed or required by the revised spec.

### Self-review

Self-review: **3 rounds**; findings fixed per round: **4, 2, 1**. The third round found one B5 issue; the builder fixed it and verified its regressions after that review. **No blocking finding remains open.** The three-round cap is honored; no fourth self-review was started.

- **Round 1:** a fresh subagent reviewed the whole diff and found stale phone-wake completions, demo payment without a reliable inverse during storage failure, missing cached Home on a cold workspace error, and a research fixture collision with an installed table. All four were fixed with failing-before/passing-after regressions.
- **Round 2:** a different fresh subagent found the mismatch between research storage and its JSON wire, plus demo Deny/Undo/Stop discarding memory state when reads worked but writes failed. Both were fixed with regressions. The test fixture is pinned to OS-L47's exact published storage migration and was compared with that upstream file.
- **Round 3:** a third fresh subagent reviewed the full diff, passed 113 then-current tests and both SQL harnesses, inspected all captures, and found a mail draft crossing accounts through browser history. The builder moved the existing Calendar editor into the account-keyed Today component. Both same-page account switching and returning through browser history with a fresh router/cache failed before and pass after the fix. The final 124-test run also verifies an open draft survives an ordinary Today refresh and the existing Calendar create/edit/Undo behavior. The fixture's extra EOF blank line was removed.

Each reviewer wrote none of the implementation and received the current spec, the whole diff, and `REVIEW.md`, without a builder finding list. The final privacy fix has regression and affected-suite coverage; it was applied after the third review, as required by the cap.

### Notes for Control

Exact native routing and claimed-approval web Deny/Undo are the later work described by Control's clarification; neither is an OS-L52 gap or dependency. OS-F5 and OS-L47 remain independent unmerged integrations, with their required fallback and missing-data behavior covered here.

**Nothing left.**
