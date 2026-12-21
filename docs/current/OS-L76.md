# OS-L76 · Compound goal periods and corrections

## Contract and storage

The `habitGoals` flag enables the signed-in data adapter. Apply the additive
revision migration after the measure migration. The server resolves its
first-party owner, enforces owner RLS and serializes writes per owner and
rule. Only the next version can be appended. Each immutable revision stores
the effective civil day, zone, rollover hour, cycle, eligible weekdays,
coverage and streak policies, typed source bindings and condition tree.
Reading a rule grants no data access. An owner can remove history with the
flag off. The existing account purge covers the new user_id table.

`saveGoal` defaults to a future edit. If the zone changes late in the day,
the first unopened period in the new zone wins. Pause and resume apply to
the current period. Historical edits require a confirmed backfill and the
first affected period. Prior versions remain available for explanation.

`openGoal` creates a local `GoalHistory` from the authorized revisions.
Call `refresh(day, now)` for each visible period, passing the civil date and
an instant in milliseconds. The history retains the period, rule version,
source versions and condition results in memory. It clears on close or a
device session change. No observations, site history or resulting streak
are persisted. Reopening requires current source grants.

## Evaluation

The existing study clock resolves each half-open period in its own zone.
A week has a configured first weekday. A rolling window includes its anchor
day and up to 30 prior civil days. The anchor determines eligibility. A
closed strict limit compares integer minor units directly. While open it
reports within or at-or-above. Other open results stay provisional.

The condition tree allows 12 levels and 64 nodes. All fails on a known
false and Any succeeds on a known true. Otherwise a missing deciding input
returns unknown. A denied or hidden source suppresses the whole trace and
streak. An eligible miss resets the streak. Paused or ineligible periods are
neutral. Missing eligible history suspends confirmation until resolved or
a later miss resets it.

`approvedGoalReads` checks the exact digest, alias, purpose, placement, zone
and dates before requesting an OS-L75 total. Totals cannot authorize ordered
events. The host must supply a separately approved event projection for
sequences. Event IDs contribute once at their newest version. Deletions
remove earlier versions. Time ties use stable IDs. Sequence matches consume
each event once. Clipped duration intervals are unioned before counting.
Custom boolean leaves use the OS-L78 worker and its `customViews` gate.
A disabled worker or failed calculation yields unknown.

A refresh checks source versions and values again before materializing
results. Conflicts return unknown without retaining mixed evidence.
`apply` replays affected revisions. Use `correct(alias, changedDay, now)` for
each corrected civil day, including both days of a moved entry. This
invalidates every intersecting trailing window before reading again.
`revoke` cancels in-flight work and removes traces immediately. Reauthorize
only after replacing the grant. Replay has no mechanism for external actions.

## Verification and limits

- `npm run typecheck` passed.
- `node_modules/.bin/vitest run tests/unit/habits/ tests/unit/widgets/ tests/unit/flags.test.ts tests/unit/lib/derive.test.ts tests/unit/study-goals/ tests/unit/time-log/n121-local-time.test.ts`
  passed 109 tests in 11 files on three consecutive runs. The 17 new cases
  cover 23- and 25-hour days, midnight, threshold equality, ordering, overlap,
  mixed versions, masking, replay after reversal, pause, deletion and backfill.
- `node tests/mcp/sql/os-l76-goals.mjs` passed all 16 assertions three times
  using the CI-pinned PGlite harness with non-storage migrations. Cases include
  two owners, expired sessions, immutable writes, conflicts and deletion.
- Host integrations must refresh after corrections and forward loss of
  access. Non-midnight v1 aggregate reads are unavailable for sources
  other than civil Money and manual entries. Event projections require
  explicit host support. The engine never invents events from totals.
- Standard CI and the downstream Progress and Android journeys remain.

## Integration check with the updated measures dependency

This update retains the original goal engine at
`9b30055f14e13297bcd504e26ab39394ad8cedce` and the OS-L78 calculation
contract. It merges the OS-L75 update `34d599177842a7a51efe5951bc470faf06b899ab`,
which includes published Core integration
`4135231ddfa8d5d0bbc79ebe5e3aa656faf583db`. All incoming files match the
OS-L75 parent. The goal implementation, migration and tests are unchanged.

On merged code `a2c285bbd43e2a50592ef73d9083d36871e21651`,
`node_modules/.bin/tsc -b` passed. With the workspace temporary directory
and shared build lock, the Vitest command above passed 109 tests in 11
files on each of three runs. The goals SQL command passed 16 assertions
after 358 non-storage migrations in each run. Published CI and integrated
Progress and Android checks remain after the lower tasks land.

## Verification with native measures and the published workflow language

The dependency merges retain this task at
`cff7f61788d1867acc3ca51bf7004e3417365df5`, add the OS-L78 worker at
`598f2897c841b4f68ccedc50734128517b3a5c3c` and the OS-L75 native measure adapter at
`fc88a1cdefeabb36adadd66c02120d5f152a10d5`. Both include the published Core integration
`d004d231557ac530787bf26eb9b31aa9cf703e71`. The only merge conflict was
the shared Beta expectation in `tests/unit/flags.test.ts`. It now includes
`workflows`, `habitGoals` and `customViews` together. All three remain off by
default. The existing override assertions and task implementation are unchanged.

On merged source `7b4b5982781a635d937c67fc8773b7e9db39fa9c`,
`node contracts/generate.mjs --check`, `node_modules/.bin/tsc -b`,
strict standalone TypeScript checks for the native measure tests
and `node scripts/ci/lint.mjs` all exited 0. The Vitest command above now
includes the native measure fixture. It passed all 122 tests across 12
files on each of three consecutive runs.
Each round also passed all 16 assertions in
`node tests/mcp/sql/os-l76-goals.mjs` after applying 358 non-storage
migrations in PGlite. The transaction covers isolation, expired sessions,
backfill, immutable revisions and deletion.

Published CI and integrated Progress and Android checks remain pending.

## Goal evaluation after workflow Stop

The dependency update at `ea9a28e04dedf1f854a2104bac8e79bc3954eceb`
includes OS-L75 `94c3b7a16cd907a18cd500cd5328f6619f3995d3`.
Stopping an owner's workflow invalidates its existing local measure grants
and pending reads. Goal and widget grants retain their independent checks.
The goal rules, calculation worker and existing Beta expectations are unchanged.

The previous Vitest command with `--maxWorkers=2` now includes eleven
synthetic Stop cases. All 133 tests in 13 files passed in each of three
runs. Each run also passed the 16 SQL assertions after 358 non-storage
migrations in PGlite. Full TypeScript, strict checks for both native measure
fixtures, contract generation and lint across 3,978 files passed.
The tests use a simulated phone bridge. Integrated device behavior remains
unverified.

The final OS-L75 update at `d66bedbf920b82a2b97544d6ba8cc68aabd7caa3`
changes only its verification note. The subsequent dependency merge
preserves every tested production and fixture file.

## Verification after OS-L69 landed

The merge at `629d9bf9a33891b6163ade5b1e54a6627507c79b` retains the goal
engine at `e489b8f7baebeb0cdde9f97be71bfc7ca27b3bf7` and OS-L75 at
`a63ece54efb6f4f5106e81eadd19f9842333183c`. All ten incoming files match
the change from Core integration `d004d231` to `c534a107` in path, mode
and contents. The goal implementation, SQL and grant behavior are unchanged.

The previous focused Vitest command with `--maxWorkers=2` and the added
`tests/unit/workflows/os-l69-interpreter.test.ts` passed 159 tests in 14
files on each of three runs. Each run also passed the 16 SQL assertions
with 358 non-storage migrations. Full TypeScript, strict compilation of
the two native measure fixtures, generated contracts and lint over 3,987
files passed. Only this verification note follows those checks.

The actual OS-L75 provider case remains with Control and CI. These tests
used synthetic native replies. The OS-L75 and OS-L78 integration landings,
independent import and published-head checks still need verification.

## Scheduled edits and pause controls

A pause or resume could silently replace a future target. On a one-entry day,
the original one-entry target reported success after a two-entry edit was
scheduled and paused, then resumed. The corrected result uses rule version 2,
its two-entry target and the later control version 4. One entry misses the target.

An explicit control now appends a normal twelve-field snapshot plus an owner-scoped
marker in the same transaction. The v2 reader joins those markers. Old definitions,
unmarked writes and explicit confirmed backfills retain their meaning. Existing
unmarked snapshots cannot reliably distinguish a pause from an identical backfill.
Updated readers and writers require the additive migration before rollout.

When a scheduled target activates, it keeps its calendar and source bindings.
Only the later control's pause state overlays it. Results identify a separate
control version when needed and hide that evidence after revocation. Current
selection uses an instant in each candidate's own calendar. Explicit browsing
uses the chosen period's civil anchor and checks controls at that opening instant.
Corrections retain the original selection, including across a westbound change.

Local checks used synthetic fixtures on the working tree above `78b84430`.

- `node_modules/.bin/vitest run --maxWorkers=1 tests/unit/habits/goals.test.ts`
  reproduced the lost target and then passed 20 cases. Two follow-up cases failed
  on the earlier candidate. All 22 passed after preserving the opening instant
  across the Kolkata to Los Angeles calendar change and a later correction.
- `node tests/mcp/sql/os-l76-goals.mjs` passed 39 PGlite assertions. An earlier
  36-assertion run expired the wrong session in its final fixture and is superseded.
  The corrected test verifies the same owner's visible row, accepts the exact
  next control inside a savepoint, rolls it back and rejects it after expiration.
  Both legacy and v2 reads clear. The migration stayed unchanged.

The account UI and linked workflow callers are tracked separately in OS-F15.
No deployed database, hosted checks or device behavior are inferred here.

## Capability inventory

At `d5e91533`, [hosted unit job 156545753308](https://github.com/Mymayankyadav/lemma/actions/runs/50731299915/job/156545753308)
reported one failure in 8,476 tests. N40 found 260 public tables and only 258
inventories. The missing entries were `habit_goal_revisions` and
`habit_goal_controls`. The goal inventory now lists all six revision columns
and all five control columns. The existing validator checks them against
the migrations and still rejects missing, duplicate and stale entries.

Both tables are first-party only. Neither is registered for portable owner
export. Removing a goal deletes its revisions. Account deletion also deletes
the owner's revisions. The reference constraints cascade deletion to controls.

On the exact source tree committed as `bc50395c`,
`node_modules/.bin/vitest run tests/unit/contract/capability-registry.test.ts`
passed all nine tests locally. The correction changes only test inputs and
their registration. Product code, database behavior and export policy are
unchanged. A new hosted gate and three current focused results remain required.
