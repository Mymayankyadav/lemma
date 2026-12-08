# OS-L57 — Life and mail actions

Task: OS-L57 · Agent: chat-739281#q8mz

PR: #2064. Stacked on OS-L50, PR #2058, branch `task/OS-L50-v8-foundation`.
All new screen behavior is behind OS-L50's default-off `v8Look` flag. The
existing flag-off Life, Mail, Memory, Web, Progress and weekly paths remain.

## What changed

Mail and activity share a row interaction: swipe right for Done, swipe left for
the Snooze sheet, long-press or use the labelled overflow menu for Done, Snooze,
Dismiss, Add as task, Add to calendar and Open. Shift+F10 opens the same menu;
every gesture has a visible button or keyboard equivalent. Done, Dismiss and
Snooze update the row immediately and offer the shared Snackbar's Undo. Write
failures restore the row and report the error. Offline leaves cached content
available and disables writes.

Snooze offers Later today, Tomorrow, Next week and a chosen date/time in the
owner's time zone. Owner-scoped triage state survives a reload. Due rows return
without a reload, including rows older than the activity feed's usual window.
Mail and its related activity have separate triage states. Snooze cannot extend
the source's retention deadline.

Task and Calendar actions open an OS-L50 Sheet prefilled with title, date, time,
place and a validated HTTP(S) link. Date-only deadlines retain their civil date;
confirmed seminar instants convert to the owner's zone; unknown times remain
blank. Calendar adds duration choices and an overlap note. Save creates the
actual task or calendar block, and Undo removes that exact created record with
its version guard. Calendar place/link metadata is stored atomically with the
block in the Life relation; the existing Calendar renderer continues to show
its supported title/time fields. Save and Undo refresh previously visited
Calendar ranges as well as the active Life queries.

`/life/activity` resolves to `/life` with the new look on. Needs-you rows provide
direct Reconnect and Review controls. The shared AppBar, tab counts, text-and-
icon statuses, Skeleton, Banner, UniversalBarSlot and dock safe area come from
OS-L50. The Life Money glance reuses Money's owner-scoped snapshot and privacy
controls; amount reveal expires after ten seconds, and all bill actions open
Money. Progress and weekly views show accessible charts with their data tables
and honest absence of data.

Mail, web results and collection references show the canonical destination host
before opening untrusted links. Confirmation dispatches a real anchor through
the existing V7Shell workspace-link handler, including from a Sheet portal.
That is OS-L48's mini-browser integration point when `miniBrowser` is enabled;
the existing workspace/native/browser fallback remains the handler's decision.
Invalid protocols, credential-bearing URLs and malformed links cannot open.

Memory suggestions support Keep, Edit and Dismiss with immediate Undo, including
edited category/title/body. New categories and manual memories use Sheets.
Saved memories expose their chat-readability status, open a prefilled editor on
tap and offer long-press/menu deletion, with Undo for both operations. Collection
references have swipe/menu removal and pointer/keyboard reordering with Undo.
A sticky Start with 1 action uses the same guarded workspace link. Web search
filters saved collections and recent results. Collection drill-in retains CSV
export and visible hosts. No production placeholder wording was added.

## Data and security

`20261222061761_life_snooze.sql` is the task's single additive migration. New
owner-scoped state is read through RLS-protected tables/views; browser writes
go through first-party RPCs. Direct DML is explicitly revoked from `anon` and
`authenticated`, including with permissive default privileges. Commands do not
take a client-supplied owner. OAuth sessions, foreign-owner rows/categories,
service-role browser impersonation and forged provenance are rejected.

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

## Done-line evidence

| Requirement | Evidence |
| --- | --- |
| Done/Snooze/Undo and equivalent row actions | `tests/unit/life-actions.test.ts`, `tests/unit/life-v8-ui.test.tsx`, SQL triage/Undo cases in `supabase/tests/life_snooze.sql`, and swipe/menu/long-press cases in `tests/e2e/life-v8-actions.spec.ts` |
| Snooze hidden until its time, then returned | Data test checks reads before and exactly at the boundary, UI test advances the real wake timer, SQL tests the triage views, and the browser case advances a picked Snooze without reload |
| Prefilled task/calendar save with Undo | Deadline, delivery and seminar fixture parser tests; actual Task/Calendar API creation and deletion tests; existing Calendar range cache regression; phone Sheet/save cases |
| Unified landing and inline actions | `/life/activity` redirect and Reconnect/Review controls in `Page.tsx`/`LifeSources.tsx`; activity browser case and both route captures |
| Workspace links and real host disclosure | `tests/unit/v7/workspace-browser-links.test.tsx` mounts the actual shell handler, tests confirmed/cancelled links and fallback behavior; web collection browser case checks the real anchor and canonical host |
| Immediate Memory actions with Undo | `tests/unit/life-memory-undo.test.tsx` tests Keep/Dismiss, edited content/category, owner-only RPC calls and exact restoration; SQL tests duplicate requests and later-edit conflicts |
| Saved-memory and collection reference actions | `tests/unit/life-saved-changes.test.ts`, mounted saved-memory/collection cases in `tests/unit/life-v8-ui.test.tsx`, SQL exact restoration and stale-Undo cases, and phone edit/delete/reorder/remove browser cases |
| Loading, empty, offline, counts, status and dock | UI tests retain cached mail offline and give empty mail one action; browser tests cover Skeleton-to-data, empty and offline; capture matrix checks no horizontal overflow, dock clearance, page errors and production copy |
| Flag-off behavior | Existing Life unit suites, explicit legacy Mail UI/browser cases, existing workspace-link tests and unchanged legacy render branches |

## Browser capture matrix

`tests/e2e/life-v8-captures.spec.ts` covers the named Life, Mail/detail,
Memory/state, Money, Progress, Web/collection and weekly reference families,
plus changed action Sheets, link confirmation, the activity detail, the
navigation-B collection route, and empty/disabled states. Every scene runs at
390×844 and 1180×820, in day and night, with `v8Look` enabled. Captures attach
their image and exact `assets-v9` reference URL for the independent reviewer.
Approved v7 goldens are not modified.

Playwright discovers 121 new checks: 13 behavior/state cases and 108 captures
(27 scenes × 2 viewport sizes × 2 themes).

Chromium execution is unavailable here: the Playwright browser download
returned HTTP 403, the system Chromium launcher has no backing binary, and
Playwright's launch probe reports its headless-shell executable missing.
Browser interaction tests, responsive captures and the existing flag-off
capture suites therefore require CI. No local image comparison is claimed.

## Verification record

- Dependency installation: passed, without adding a package or changing the lockfile.
- Contract generation: passed.
- Typecheck, repository lint, contract generation and whitespace checks passed.
- Production build passed, including PWA release verification and asset lint.
- The additive migration parser reports no findings.
- Data checks: 595 initial Life unit cases and the new SQL replay passed; the
  later saved-memory/collection data run passed all 13 selected cases.
- Latest UI/link/Memory/collection run: 64 affected unit cases passed.
- The full unit run and fresh-subagent review are in progress. Final integrated
  results and the review record replace this paragraph before completion.

## Completion

Implementation is complete; independent self-review and the final integrated
test record are in progress. Ready is withheld while the required foundation
is unmerged. After #2058 merges, fetch and merge
`origin/main` (no rebase or force-push), rerun the tests and post Ready for the
resulting pushed head.

Waiting for base: #2058
