## OS-L57 — Life and mail actions

Task: OS-L57 · Agent: codex-C-OS-L57-9

PR #2064 was implemented by `chat-739281#q8mz` on the OS-L50 stack. The
builders merged `main` after OS-L50 #2058 landed at `6af24b095c8f` and
resolved the single foundation conflict by taking the merged OS-L50 note.
The branch includes concurrent fixes from `codex-C-OS-L57-3` and
`codex-C-OS-L57-5` through normal merges.
All new screen behavior is behind OS-L50's default-off `v8Look` flag. The
existing flag-off Life, Mail, Memory, Web, Progress and weekly paths remain.

## What changed

Mail and activity share a row interaction: swipe right for Done, swipe left for
the Snooze sheet, long-press or use the labelled overflow menu for Done, Snooze,
Dismiss, Add as task, Add to calendar and Open. Shift+F10 opens the same menu;
every gesture has a visible button or keyboard equivalent. Done, Dismiss and
Snooze update the row immediately and offer the shared Snackbar's Undo. Definitive write
failures restore the row and report the error. An unconfirmed network response
keeps the original command in an owner-scoped recovery panel across Life
navigation. Retry replays its operation ID, including a Snooze whose time has
passed, and exposes the recovered Undo receipt. Concurrent retries are fenced. Offline leaves cached content
available and disables writes.

Snooze offers Later today, Tomorrow, Next week and a chosen date/time in the
owner's time zone. Owner-scoped triage state survives a reload. Due rows return
without a reload, including rows older than the activity feed's usual window.
Mail and its related activity have separate triage states. Snooze cannot extend
the source's retention deadline. Narrow rotation holds preserve a triaged
YouTube/arXiv result when a provider refresh omits it; legacy visibility stays
unchanged. Re-observation reuses its identity, and disconnect, source deletion,
explicit item deletion and TTL purge still clean it up. An early browser clock
retries the due read until the server acknowledges the wake boundary.
The first feed read shares the initial wake check. Refreshes read the server's
wake state before fetching rows, including when the deadline falls between
those requests. A background refresh that observes the deadline before the
timer also refreshes the rows from the new server state. The Life tabs keep
the scheduler active on Money and Memory. The wake query uses the app's bounded
retries for transient failures. On tab focus, a stale feed waits for the shared
wake check before fetching rows, including when its observer refetches first.

Task and Calendar actions open an OS-L50 Sheet prefilled with title, date, time,
place and a validated HTTP(S) link. Date-only deadlines retain their civil date;
confirmed seminar instants convert to the owner's zone; unknown times remain
blank. Calendar adds duration choices and an overlap note. Save creates the
actual task or calendar block, and Undo removes that exact created record with
its creation-version guard. A Task read after creation may already include a
later edit, which Undo preserves. Calendar place/link metadata is stored atomically with the
block in the Life relation. Saved calendar details on Life read the current
Calendar block and its edited place/link, even after the source expires. The
reader follows Calendar edits, deletion and Undo, and links directly to the
current Calendar editor. Save and Undo refresh previously visited
Calendar ranges as well as the active Life queries.

`/life/activity` resolves to `/life` with the new look on. Needs-you rows provide
direct Reconnect and Review controls. The shared AppBar, tab counts, text-and-
icon statuses, Skeleton, Banner, UniversalBarSlot and dock safe area come from
OS-L50. The Life Money glance reuses Money's owner-scoped snapshot and privacy
controls; amount reveal expires after ten seconds, and all bill actions open
Money. Mail has subject/source search before pagination, and the v8 projection
classifies normal Gmail delivery records while leaving the legacy activity
kind intact. Progress and weekly views show accessible charts with data tables,
measured high/low days and an actual saved weekly study goal. The KPI uses the
goal’s own full date range and time zone, separately from the rolling report;
the daily line uses civil days across DST. Sleep’s line is labelled a 7 h
reference. Plan next week opens a date seven days after the report date.

Mail, web results and collection references show the canonical destination host
before opening untrusted links. Confirmation dispatches a real anchor through
the existing V7Shell workspace-link handler, including from a Sheet portal.
That is OS-L48's mini-browser integration point when `miniBrowser` is enabled;
the existing workspace/native/browser fallback remains the handler's decision.
Invalid protocols, credential-bearing URLs and malformed links cannot open.
Prefill skips URLs damaged by Gmail's address/account redaction and selects an
intact alternative when available; it never reconstructs the removed content.
Indexed seminar/deadline uncertainty remains authoritative: prefill does not
infer a rejected schedule again from the shortened mail excerpt.

Memory suggestions support swipe Keep/Dismiss and button Keep, Edit and Dismiss
with immediate Undo, including
edited category/title/body. New categories and manual memories use Sheets.
Saved memories expose their chat-readability status, open a prefilled editor on
tap and offer long-press/menu deletion, with Undo for both operations. Collection
references have swipe/menu removal and pointer/keyboard reordering with Undo.
A sticky Start with 1 action uses the same guarded workspace link. Web search
filters saved collections and recent results. Web results have long-press and
keyboard menus for Open in tab, Add to collection and Remove. Collection add
reads the source on the server, preserves declared types, checks capacity and
parent version, and offers exact Undo without replacing neighboring references. Collection drill-in retains CSV
export and visible hosts. No production placeholder wording was added.

## Data and security

`20261222061761_life_snooze.sql` is the task's single additive migration. New
owner-scoped state is read through RLS-protected tables/views; browser writes
go through first-party RPCs. Direct DML is explicitly revoked from `anon` and
`authenticated`, including with permissive default privileges. Commands do not
take a client-supplied owner. OAuth sessions, foreign-owner rows/categories,
service-role browser impersonation and forged provenance are rejected.
The triage table itself enforces first-party writes, including inverses from
the shared journal: Study's service-role Undo and authenticated OAuth Undo
cannot change a Life decision. Only proved parent cleanup and the trusted
account-purge transaction bypass that boundary; cleanup creates no new history.
The existing export catalog makes the two new journal resources available to
first-party owner exports. Study and OAuth exports exclude Life triage and
Calendar metadata and retain ordinary Calendar records. Direct journal reads
and cached export pages apply the same first-party boundary to the new rows.

Operation receipts make acknowledgement-loss retries idempotent. Undo checks
the state/version it created and refuses to overwrite later changes. Account
generation checks prevent an outstanding action from being applied after an
account switch. Calendar metadata is journaled and restored/deleted together
with its block. Demo decisions are persisted separately from live data and
fail closed if browser storage cannot be written.

Saved-memory and collection inverses expire after fifteen minutes and are
purged by a one-minute cleanup job; the private inverse payload is cleared as
soon as Undo succeeds. Memory Undo restores the original ID, category,
provenance, content and timestamps. Collection Undo preserves typed values and
their exact stored order, with a parent-version check against subsequent edits.
Memory editing counts Unicode characters consistently with the database and
preserves an unchanged body exactly when only its title or category changes.
Missing category metadata is shown as unavailable rather than claiming that
the memory is private. Confirmed stored writes receive a full Undo window even
after a slow response; an early Undo request is honored once. Definitive retry
rejections refresh the resource and release its pending entry, while ambiguous
responses remain recoverable without disabling unrelated items.

The v8 review queue gives Memory, collections and other proposals independent
bounded windows and exact pending totals. Older memory suggestions therefore
retain their inline Review action and badge behind newer captures. Collection
title search filters the index before pagination; the Add to collection picker
retains its unfiltered destinations and offline search identifies its loaded subset.

## Done-line evidence

| Requirement | Evidence |
| --- | --- |
| Done/Snooze/Undo and equivalent row actions | `tests/unit/life-actions.test.ts`, `tests/unit/life-v8-ui.test.tsx`, SQL triage/Undo cases in `supabase/tests/life_snooze.sql`, and swipe/menu/long-press cases in `tests/e2e/life-v8-actions.spec.ts` |
| Snooze hidden until its time, then returned | `life-snooze-clock.test.tsx` covers clock skew, transient read failures, initial and scheduled wakes, background reads and tab focus; `life-actions.test.ts` verifies exact boundaries and Undo; SQL exercises rotation, due return, recurrence and cleanup; the phone case advances a picked Snooze without reload |
| Prefilled task/calendar save with Undo | Deadline, normal Gmail delivery and seminar parser tests; actual Task/Calendar creation; `life-actions.test.ts` exercises the live adapter's creation guard with a later edit; `life-calendar-details.test.ts` checks edited metadata, remount, rescheduling, deletion and Undo; mounted reader regression; phone Sheet/save cases |
| Lost acknowledgement recovery | `life-write-recovery.test.tsx` commits and drops the response, hides the row, remounts Life, retries the same operation ID and undoes exactly once; covers Mail, saved Memory, owner switching, malformed responses and past Snooze replay; browser recovery case |
| Mail search and delivery classification | `life-actions.test.ts` uses the real Gmail indexer, literal wildcard search and pagination ordering; mounted Mail search case and SQL delivery/bounce/search projections |
| Follow a delivery on v8 Today | `life-today-delivery.spec.ts` exercises the live Mail switch, the Today workspace request and the next refresh after delivery. `life-today-preference.test.tsx` covers cache isolation and cancellation. SQL covers eligible selection, owner access, and separate Gmail confirmations for the same and different tracking references. |
| Goal charts and next-week planning | `life-study-goal.test.tsx` tests differing report/goal windows, pagination, travel time zones, DST pace and tied/zero/missing extrema; mounted weekly 0% and Tuesday-next-week route regression |
| Unified landing and inline actions | `/life/activity` redirect and Reconnect/Review controls in `Page.tsx`/`LifeSources.tsx`; activity browser case and both route captures |
| Workspace links and real host disclosure | `tests/unit/v7/workspace-browser-links.test.tsx` mounts the actual shell handler, tests confirmed/cancelled links and fallback behavior; web collection browser case checks the real anchor and canonical host |
| Immediate Memory actions with Undo | `tests/unit/life-memory-undo.test.tsx` tests Keep/Dismiss, edited content/category, owner-only RPC calls and exact restoration; SQL tests duplicate requests and later-edit conflicts |
| Saved-memory and collection reference actions | `tests/unit/life-saved-changes.test.ts`, mounted saved-memory/collection cases in `tests/unit/life-v8-ui.test.tsx`, SQL exact restoration and stale-Undo cases, and phone edit/delete/reorder/remove browser cases |
| Loading, empty, offline, counts, status and dock | UI tests retain cached mail offline and give empty mail one action; browser tests cover Skeleton-to-data, empty and offline; capture matrix checks horizontal overflow, dock clearance for the last action (including the Progress daily table), page errors and production copy |
| First-party data boundary | Full-migration `life_snooze.sql` covers owner-only direct reads and writes, Study `mcp_commit` Undo denial, Study `mcp_read` export exclusion, first-party and OAuth keyset/snapshot behavior, journal read scope, cached snapshot paging, and ordinary Calendar exports |
| Flag-off behavior | Existing Life unit suites, explicit legacy Mail UI/browser cases, existing workspace-link tests and unchanged legacy render branches |

## Browser capture matrix

`tests/e2e/life-v8-captures.spec.ts` covers the named Life, Mail/detail,
Memory/state, Money, Progress, Web/collection and weekly reference families,
plus changed action Sheets, link confirmation, the activity detail, the
navigation-B collection route, the followed delivery on Today, and empty and
disabled states. Every scene runs at 390×844 and 1180×820, in day and night,
with `v8Look` enabled. Captures attach
their image and exact `assets-v9` reference URL for the independent reviewer.
Approved v7 goldens are not modified.

The matrix has 136 captures across 34 scenes, two viewports and two themes.
The scenes include Mail search, the web-result menu and collection picker,
saved Calendar details, unconfirmed and recovered writes, and saved study goals
on Progress and Weekly. The Today follow uses the existing Life highlights
card and attaches the `today-after` reference.

The continuation ran the browser checks and capture matrix with the system
Chromium and the workspace Playwright launcher configuration. The capture
check includes the native daily-table disclosure when measuring the final
control on Life Progress. Reviewers can use the reference links attached to
the captures for the design comparison.

## Pre-merge verification record

- Dependency installation passed without adding a package or changing the lockfile.
- `TZ=UTC npm run typecheck` passed on the final task implementation.
- `node scripts/ci/lint.mjs` passed (3,299 files); contract generation `--check` passed.
- `TZ=UTC npm run build` passed, including PWA verification and 55-asset lint.
- Additive migration parser and `git diff --check` passed.
- Final full unit run on `c082020c`, before the last foundation integration:
  `TZ=UTC LEMMA_PERF=off npm test -- --maxWorkers=2` passed all 787 files,
  with 6,628 tests passed, one existing conditional JVM compiler test skipped,
  and zero failures. This supersedes the initial failure and interrupted runs.
  The capability inventory explicitly covers the new Life tables/column with
  strict missing/stale checks, and the editor audit passes in UTC.
- After merging foundation `096ea497`, the focused Life/v8/legacy integration
  run passed 27 files and 809 tests, with no failures or skips. The production
  build, PWA verification, 55-asset lint, generated-token check, and kit gate
  passed again on the merged code. All 59 task-owned changed paths remain in scope.
- Integrated first-round regression run: 10 files and 121 tests passed, covering
  Snooze, recovery, Calendar, goals, UI, data, Memory, capability inventory and
  the real workspace-link handler. The full selected command is recorded in
  the PR verification notes.
- Broader integration on the current foundation: 27 files and 788 tests passed,
  covering legacy Life, v8 components, capability inventory and workspace links.
- Second-round focused regressions: 3 files and 59 tests passed. New cases
  reproduce descendant touch-capture transfer in both directions, real Gmail
  redaction followed by prefill, and title-only edits of an 8,000-character
  Unicode body. The phone swipe helper now sends real Chromium touch input.
- Second-round full SQL replay passed, including actual Study `mcp_commit`
  denial, first-party Undo, Unicode preservation, and account purge during a
  live provider lease.
- Third-round focused regression run: six files and 87 tests passed. A subsequent
  interaction run passed three files and 46 tests, including early Undo during
  a delayed success and the separate legacy/v8 review-query contracts.
- `PGLITE_MODULE=... node tests/mcp/sql/life-snooze.mjs` passed full migration
  replay and all new owner, rotation, Calendar, Memory and Collection assertions.
- The same runtime with `node tests/mcp/sql/life-today.mjs` passed unchanged
  Today and Life sync cases. The unchanged `life_09_collections.sql` assertions
  passed in a fully migrated PGlite fallback. The legacy `life-data.mjs` wrapper
  cannot run because Docker is not installed (`spawnSync docker ENOENT`).
- The original builder verified browser discovery. The merged-branch browser
  results are recorded below.
- `node scripts/v7/check-kit.mjs` passes after foundation integration. The earlier
  inherited raw-colour failure was resolved by OS-L50's generated-token changes.

## Self-review

Round 1 used a fresh code-free GPT-6.2 Sol Max reviewer against the full diff and
REVIEW.md. All eight task findings were fixed by the builder with regressions:
Snooze clock skew; rotation retention; lost acknowledgement recovery; readable
saved Calendar details; normal Gmail delivery classification; Mail search;
next-week navigation; and web menus/add, suggestion swipes and goal chart details.
The inherited hash-route boot finding was resolved by merging OS-L50 `3fd7d632`.
Round 2 used another fresh code-free GPT-6.2 Sol Max reviewer. Its four blocking
findings were fixed by the builder with regressions: the shared-journal triage
boundary, touch capture transfer, links damaged by redaction, and Unicode body
preservation during a title-only memory edit. A third fresh reviewer examined
the resulting whole diff as the final self-review under the three-round cap.

Round 3 completed the whole 121-path diff against main on `303905ab`, including
all 58 task paths and inherited foundation changes. Its six blocking findings
were fixed by the builder with regressions: authoritative Gmail uncertainty;
delayed-success Undo; terminal recovery release; unknown category access;
review-queue totals and independent windows; and collection search before paging.
The full-window Undo tests include Keep, Dismiss, edited Keep and early Undo.
The original builder finished the three implementation rounds and tested the
last corrections. The `codex-C-OS-L57-1` post-merge reviewer read the complete scoped diff
and checked its OS-L50 integration. The reviewer found a browser assertion that
could run ahead of the confirmation RPC. The test now waits for the confirmed
Undo control before comparing the intercepted request and retry payloads. The
Calendar/Undo unit case also waits for the real Calendar adapter and verifies
the block is absent before saving.

The first `codex-C-OS-L57-3` continuation review found three blockers. The
regressions cover a wake boundary crossed between server reads, Task creation
Undo after another device's edit, and Life-only resources exposed by Study and
OAuth exports. All three reproduced before the fixes.
The second review found that a background refresh could release a snooze on
the server before the browser timer without refreshing the cached row. A new
regression holds the wake response until after the feed read and confirms the
row returns while the browser timer is still pending.

A continuation review verified the bounded wake retry, the journal and
cached export guards, and compatibility for the three replaced export helpers.
The regressions reproduced the missing retry and the journal access gap before
the fixes. The follow-up reviewer found no blocking findings.
The third `codex-C-OS-L57-3` whole-diff review found no blockers on `2ee979d2`.
The integrated follow-up adds the transient read retry, cached export
authorization and focus-refresh regression.

The `codex-C-OS-L57-5` continuation ran three independent rounds. The first
found a due row could stay hidden when the server crossed the deadline between
two reads. A delayed-response regression covers the fix. The second found the
new export filter replaced a base view. A new catalog view and compatible
export helper replacements preserve the existing projections and redaction.
The third reproduced the Snooze race on tab focus and verified the fix using
the installed query runtime. The legacy brief test checks that flag-off reads
skip the Snooze query. The Calendar UI test waits for the observed save and
Undo to finish. All reported findings were resolved.

## Post-merge verification

The previous builder recorded these results before the final continuation fixes.

- The scoped integration run passed 809 tests across 27 files. The Calendar
  and study-goal rerun passed all 33 tests on `8c62dc63`. Progress and Weekly
  use compact High and Low labels so the status fits inside each chart column
  at 390 px.
- The Life Snooze and Life Today tests passed against the migration history in
  PGlite. The Life data, access, OAuth consent and embedding suites passed on
  disposable PostgreSQL containers. The Life MCP gateway passed all 98 Node
  tests, followed by the PostgreSQL fixtures and concurrent Lookup checks.
- The four Life Playwright specs passed 162 distinct checks after the Progress
  dock-check fix and targeted rerun. This covers 16 interaction and state cases,
  14 existing Life and Today cases, and 132 captures. The final build reran all
  eight Progress and Weekly captures and the lost-confirmation recovery case.
  The OS-L50 foundation suite passed 21 dock, accessibility and flag-off checks.
- Typecheck, lint, contract generation, kit and token checks, the Playwright
  build with PWA validation, and the 55-asset lint passed. The scope and
  additive-migration checks passed against the merged `main`.
- The full unit run on `f6efdaa4` passed 6,629 tests in 787 files, with the
  existing conditional compiler test skipped. After integrating the concurrent
  fixes and the final review changes, the same 27 focused files passed all
  813 tests, including the wake retry and legacy brief. Full-migration Snooze
  and Today SQL suites passed with the new journal and cached export assertions.

### C-OS-L57-3 verification

- The full unit run during branch reconciliation passed 6,630 tests and
  skipped the conditional compiler test. The legacy brief mock and chart test
  failed during that run. Both passed after the corresponding test and source
  changes were integrated. The 27 affected files passed 814 tests on
  `369c7147`. Five files covering the latest changes passed 78 tests on
  `d7443ef1`, including all six Snooze clock cases and both earlier failures.
- Chromium passed 162 Life checks, including 132 responsive captures. The
  production build rerun passed all 16 Life interactions and eight refreshed
  Progress and Weekly captures. The existing flag-off golden suite passed all
  16 captures. The latest production build passed timed Snooze, loading and
  offline cases. All five flag-off iPad Today audit cases passed on the serial
  and isolated reruns.
- The Life Snooze and Today SQL suites and the existing receipt export suite
  passed against the full migration history with PGlite. The Life data suite
  passed against disposable PostgreSQL 17.
- Typecheck, lint, generated contracts, kit and token checks, the browser
  build, PWA verification, brand asset lint and `git diff --check` passed.

### C-OS-L57-5 verification

- The affected Life, shared v8, workspace link and capability registry unit
  suites passed all 815 tests across 27 files, including six Snooze clock cases.
- All 16 Life actions and states passed in system Chromium, covering touch
  swipe, keyboard, saved-record Undo, recovery, loading, empty and offline.
  The 132-case capture matrix and 16 flag-off golden captures passed under
  the integration verification above. Four legacy browser cases passed on
  the serial rerun after their loading assertions timed out in parallel.
- The Life Snooze and Today migration tests and the receipt export checks
  passed in PGlite. The legacy Life data tests passed in PostgreSQL 17.
- Typecheck, lint, contracts, token generation, kit, the browser build, PWA
  verification, and scope passed. GitHub reported the branch mergeable.

## C-OS-L57-7 rework

- **Snooze.** A short-retention provider result can use the Next week preset.
  When the default wake would outlive the row, the sheet offers a wake one hour
  before expiry and shows the actual date and time. The SQL retention limit
  stays in force. A Chromium regression opens a Dec 7 arXiv result on Dec 8,
  checks the server request's Dec 14 wake, and undoes it. The SQL fixture also
  exercises ingestion and the expiry boundary.
- **Mail.** The Unread filter runs before pagination for Gmail and IMSc. Opening
  an indexed message records that it was read in Life and removes it from the
  filtered list without closing the detail. The index explains that each mail
  provider manages its own read status. Tests cover direct entry, reload and
  first-party access.
- **Delivery.** Owners can turn on Add to Today until delivered from the indexed
  detail. An active follow ends when the indexed delivery records confirmation,
  the owner turns it off or marks the item Done, or the source expires. Separate
  mail messages need an existing shared resource identity to confirm the same
  delivery. The owner-only Today snapshot carries the active follow separately
  from the ordinary highlight rows.
- **Web.** The result menu opens Ask Claude with a prompt that asks the owner
  for the link. A collection reference can be marked Prepared, Read or Unread.
  A confirmed link open marks the reference Read. Progress stays with its
  identity through reorder and Undo. Browser navigation B and the Life Web
  collection use the same reference progress. The existing MCP collection
  response retains its original fields.
- **CI.** Memory Keep Undo refreshes the Saved memories query before restoring
  the suggestion. The browser case checks each list separately and verifies
  persistence and restoration. Two Life stacking values use the existing z-index
  tokens, and the shared design lint passes with the original budgets.

The C-7 Chromium run passed 212 Life and foundation checks, including all 132
capture cases. The four rework-specific unit files passed 48 tests. The full
migration Snooze and Today suites passed on PGlite, and the Life data suite
passed on PostgreSQL 17. All 16 flag-off v7 captures matched `6af24b095c8f`
pixel for pixel. The static style rules and additive migration check passed.
The final four-case Chromium run passed the revised demo follow flow, the live
flag-off case with a stored follow, the expiring arXiv Snooze and memory Undo.
The full unit run on the rework passed 6,646 tests in 789 files, with the
existing conditional JVM test skipped. After the Browser progress fix, all 826
affected unit tests passed in 29 files. A 15-case Chromium rerun passed,
including the new cross-route reference test and eight collection captures.
The final seven-case Chromium run verified the cross-route flow in both shells,
four Browser captures and live flag-off Today. The memory gate regression also
passed three consecutive runs.

Independent self-review found that the followed delivery leaked into flag-off
Today and that the completion check missed common confirmations. The SQL now
returns the follow separately, and regressions cover retained ordinary rows,
the flag-aware row selector, shared delivery identity, common confirmations,
and owner-only access. Round 2 also found that confirming a link through the
Browser route left its Web collection reference unread. A shared progress
handler and the cross-route Chromium case cover that fix.
Round 3 reproduced a Browser render crash in the v6 shell, which does not
provide the Snackbar context. The v8 Browser collection now provides the
context locally, and the cross-route test runs in both shells.

## C-OS-L57-8 live Today verification

The existing Life-owned Today preference hook projects the followed delivery
into the active owner and generation workspace query. Today uses the same
snapshot request, renderer and layout. The row accessor checks the current
account and `v8Look` even when a canceled refetch restores a cached snapshot.
The standard Home query and the workspace freshness timestamp and serialized
response keep their original values.

The live Chromium regression first reproduced the missing highlight on
`13686cb1`. It now enables Add to Today from the indexed Mail detail, checks
the pin RPC, confirms the followed delivery and sleep row on Today, then
observes the ordinary delivery return on the 30-second workspace refresh.
Demo and live flag-off browser cases also passed. New unit tests verify the
owner-scoped cache, timestamp, serialization and cancellation behavior.

All 965 affected unit tests in 65 files passed, covering Life, Today, Settings,
the UI kit and workspace links. Chromium passed all 220 integration checks on
`855af0f5`, including 136 responsive captures and the live Today request budgets.
The Snooze, Today and receipt SQL suites passed on pinned PGlite, and the Life
data suite passed on PostgreSQL 17. All 16 flag-off golden captures matched
`main` at `6af24b095c8f` pixel for pixel.
Typecheck, lint, generated contracts, kit, the static style gate, the app build,
PWA verification and asset lint passed. A fresh independent whole-diff review
found no blocking finding.

## C-OS-L57-9 separate Gmail delivery confirmations

A later Gmail confirmation can end a Today follow when the dispatch and
confirmation share one complete tracking reference in the existing redacted
mail index. The match uses the same owner and Gmail source, distinct original
message keys, and the existing delivery-completion check. The lookup uses the
existing Today workspace request.

`supabase/tests/life_snooze.sql` reproduced the failure on `2a02b6a`. The
regression sends an unrelated confirmation and checks that the dispatch
remains followed, then sends the matching confirmation with a different Gmail
message key and checks that the follow ends. Older, in-transit, foreign-owner
and other-mailbox controls preserve the original follow. The parser tests cover
case, a complete reference in a capped field, and partial, masked and ambiguous
tokens. The existing Gmail indexer retains the synthetic references used by
the main regression.

The full Life Snooze and Today migration suites passed on PGlite 0.5.13. The
same Snooze migration and fixture replay passed on disposable PostgreSQL 17.12.
All 965 affected unit tests passed. Chromium passed 11 Today and delivery
checks, plus eight Mail and Today delivery captures across 390×844 and
1180×820 in both themes. Typecheck, lint, generated contracts, kit and static
style checks passed.

## Known gaps (Harden)

- A masked or grouped tracking reference can leave a follow active after a
  separate Gmail confirmation. Follow a dispatch with `Tracking number:
  123456789012`, then sync a later message confirming that delivery with the
  same number. The index replaces both numbers with its account-number marker.
  With `482-163` in both messages, the index retains the grouped digits and the
  matcher leaves the follow active. Done, Off and expiry still end the follow.
- Whitespace-grouped alphanumeric codes can share a parsed prefix. Follow a
  Gmail dispatch with `Tracking number: NBOOK-482 163.` and then sync a later
  confirmation for a different parcel with `Tracking number: NBOOK-482 164.`
  in the same mailbox. Both parse as `nbook-482`, so Today hides the followed
  dispatch while its selection stays stored.
- A confirmation with the subject `Notebook parcel delivered via courier` and
  only the matching tracking reference in its snippet leaves the follow active.
  The existing completion heuristic recognizes the simpler `Notebook parcel
  delivered.` fixture.

## Completion

Nothing left for OS-L57's blocking rework.

Life opens links through the workspace handler. OS-L48 #2056 owns the
`miniBrowser` flag and the mini-browser surface. The handler uses its existing
fallback on this base.
