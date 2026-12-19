# OS-L75 · Approved habit measures

`listMeasures` exposes the v3 `HabitMeasureDescriptor` registry. It describes the
unit, aggregation, supported windows, grant, sensitivity, coverage and version.
Discovery never reads a source. The `habitGoals` flag is off by default and on
for Beta devices. An enabled flag gives no permission to read an aggregate.

| Measure | Unit | Projection |
| --- | --- | --- |
| money.expense | minor_inr | Gross posted INR expenses by civil valueOn date |
| study.completed | count | Saved, non-voided study entries linked to checkpoints |
| focus.seconds | seconds | Saved focus intervals clipped to the period, less per-entry exclusions, with overlaps counted once |
| manual.checkins | count | Distinct checked days for the approved alias |
| time.logs | count | Saved non-voided Time log entries by save instant |
| device.app_seconds | seconds | Independent local app total |
| device.location_match | boolean | One foreground observation, derived value only |
| site.visits | count | On-device total for a local alias |
| site.active_seconds | seconds | On-device active time for a local alias |

## Read and revoke

A trusted host calls `approveMeasure` after confirming an exact scope. The
scope identifies the measure, unit, alias, civil period, zone, window, purpose,
placement and digest of the bound rule, workflow or widget. Day and week
windows span one and seven civil dates. Rolling windows span 1–31 days.
Bounds are half-open. Expiry is at most 31 days. A weekly approval returns
only its aggregate. Changing the scope requires separate approval.

The app uses the existing first-party session client. Server functions resolve
the owner and live session, reject OAuth or expired sessions and bind each
grant to its original scope. Both new tables have owner RLS, cascading Auth
foreign keys and public user_id columns covered by the existing account purge.
No app-supplied owner or service credentials are accepted.

Each `access.read()` checks the account generation, session, expiry and
visibility around the read. There is no aggregate cache. Only complete
readings expose a typed value, opaque source version and as-of time. A
complete empty period returns zero. Missing coverage, stale data, denied
access, hidden amounts and unsupported sources carry no value. Readings
older than 60 seconds or dated in the future are stale. Callers must refresh
before displaying derived results and discard them on loss of access.

`access.remove()` invalidates the handle immediately, including pending
reads. It returns false if deletion was not confirmed and supports retry.
`remove(true)` also clears the alias's source grants and manual check-ins
or requests a device erase. It preserves original ledger and study records.
`setManualCheckin` accepts one alias and civil day, with repeat writes
idempotent. Removal remains available with the feature disabled.

## Privacy and deployment

Apply the additive migration before enabling reads. The Money projection uses
the existing trusted Entry representation once per current primary key and
version. It counts the absolute signed expense amount once, ignores splits,
credits, transfers, drafts, reversed originals and linked reversals, and
never sends entries to widgets. A locked or hidden host, absent visibility
predicate, masked server settings or unavailable source suppresses derived
amounts. The host can use `useMoneyMeasureVisibility` for live visibility.
Server masking remains authoritative even during a local reveal.

Device and site sources require an installed, consenting local provider.
Without it their descriptor reports unavailable. The app sends no device
or site data through the server RPCs. On-device collection, retention and
foreground permission enforcement belong to the Android hosts. The broker
does not persist grant references across remounts. A new host must obtain
fresh approval. Source summaries are provisional until the goal period closes.

## Verification

- `node contracts/generate.mjs --check` and `npm run typecheck` passed.
- `node_modules/.bin/vitest run tests/unit/habits/ tests/unit/flags.test.ts tests/unit/money/session.test.ts tests/unit/money/app-lock.test.tsx tests/unit/money/n302-amount-reveal.test.ts`
  passed 41 tests in six files on three consecutive runs.
- `node --test tests/node/habit-measure-contract.test.mjs tests/node/companion-contracts.test.mjs`
  passed three tests on each of three runs.
- `node tests/mcp/sql/os-l75-measures.mjs` passed 23 SQL assertions on each
  of three runs with the CI-pinned PGlite harness and non-storage migrations.
  The fixture covers two owners, expired grants and sessions, scope changes,
  masking, an empty day, a split expense, a later reversal, interval overlap,
  manual correction, RLS and erase.
- `node tests/mcp/sql/money.mjs` passed the existing ledger and interaction
  suites three times. Standard CI and integrated Android checks remain.
  No live owner database, browser or device suite was used.

## Published integration check

The second packet preserves the original approved-measures head
`8b0390c998e52c7c8e31bf025eae0c286fd1a227` as its first parent and merges
`4135231ddfa8d5d0bbc79ebe5e3aa656faf583db` as its second parent.
All ten routing files and the routing regression test match the published
integration tree byte for byte. The measures implementation, migration,
fixtures and assertions are unchanged.

With the workspace temporary directory set, `node contracts/generate.mjs --check`
and `node_modules/.bin/tsc -b` passed. Adding
`tests/unit/ci/guard-core-route.test.ts` to the Vitest command above brought
the total to 57 passing tests across seven files on each of three runs.
Each run also passed the three Node tests, all 23 measures SQL assertions
after 357 non-storage migrations and both Money SQL suites.
Published-head CI and owner checks on an integrated device remain outstanding.

## Native application consumer

The public `approveMeasure` entry point now resolves the actual Android
`LemmaLife.localMeasure` promise method when a local source has no explicit
host override. Existing goal, workflow and widget callers keep their exact
scope and separate owner action. Discovery does not approve or read a source.
The shared platform port requires the trusted top-level app origin, an Android
native runtime and the advertised promise method. Web, demo, disabled and
unsupported hosts report unavailable.

Protocol version 1 carries the current owner and session on every availability,
approval, read and removal request. Replies must match that identity and their
exact envelope. The adapter rechecks the account generation, first-party session
and original transport around asynchronous work. Capability discovery expires
after 30 seconds; no reading is cached. The existing broker validates returned
aggregate coverage, freshness, unit and projection. Android still owns exact
source selection, native consent, retention, platform permission and revocation.
Source removal remains usable after a feature is disabled or the same owner's
session refreshes. It creates no replacement read permission.

The first full typecheck found TS2454 in the discovery task's self-reference.
An independent lane diagnosed the immediate async body and the correction
defers it through a promise continuation, preserving the account and pending
task guards. The raw first failure is retained with the packet evidence.
The corrected feature passed `node_modules/.bin/tsc -b`, contract generation
and lint over 3,947 files. Three consecutive focused runs passed 79 tests in
ten files, adding the real native header gate, platform port and phone-data
tests to the previous focused set. The default public entry point is covered
through availability, approval, aggregate reading and removal without a test
host override. Native Android linkage and published-head CI remain outstanding;
these checks do not claim an integrated APK or a device run.

The replacement then true-merged actual integration
`2dcbdda7c531df3146944c8545c5a9346e7dd51c`, including Reader
`8f00e01e38768a811b3bca0febdfe7664084b138`. All 19 inherited changed
paths match that public integration exactly. On the combined source tree,
the full TypeScript check and contract generation passed, lint checked 3,955
files, and three focused runs each passed 108 tests in 16 files. These runs
include the six new Reader, transcription and Money regression files as well
as the native measure, platform and existing account-boundary tests. The
earlier packet and all ordered merge parents remain preserved.

## Actual landed workflow-language base

After OS-L68 landed, this task true-merged integration
`d004d231557ac530787bf26eb9b31aa9cf703e71` while preserving
`22a44726fa197d3dfef53179a4d6b707523efe14`. The only manual merge
resolution combines `workflows` and `habitGoals` in the Beta flag fixture.
Both parents' exact assertions remain. The measures runtime, native client,
SQL migration and fixtures are unchanged by this carry.

The full TypeScript build and contract generation passed; lint checked 3,959
files. Three focused runs each passed 229 tests in 21 files. This adds all
five workflow-language and existing Drive/companion contract files to the
108-test native/Reader/Money selection, together with the new workflow flag
case. These are actual results on the combined source. The previous packet
remains immutable and held; publication requires the replacement receipt and
the normal published-head gates.

## Stopping native workflow measures

The owner Stop action can call
`stopNativeWorkflowMeasures(owner, generation)` from
`src/data/habits/native.ts`. The caller supplies the account and generation
captured for the active workflow. A stale caller cannot change another
account's access. For the current live owner the function immediately
retires local workflow permits and invalidates pending approvals and reads.
This happens before the first asynchronous operation, including when the
feature has just been switched off. Goal and widget grants remain separate.
A later workflow needs new approval.

The broker captures the workflow window before discovery. Each approved
native workflow permit is held in memory with the session, owner, exact
scope and expiry. A read needs the same live permit both before dispatch
and after the response. Unknown tokens, stale selections and late results
yield no value. Source removal remains an independent action.

The existing `LemmaLife.localMeasure` method receives protocol version 1,
the authenticated owner, the active session ID and `action: 'stop_workflow'`.
The request contains no grant, alias, site or measurement. Only the exact
matching response with `ok` and `stopped` both true confirms native Stop.
An absent host, rejected call or invalid response returns false. Local
invalidation persists in each case. The caller must issue the server
workflow Stop independently without awaiting this acknowledgement.

### Core verification

The implementation and 11 new synthetic boundary tests are at
`94c3b7a16cd907a18cd500cd5328f6619f3995d3`, preserving
`fc88a1cdefeabb36adadd66c02120d5f152a10d5`. The tests cover feature
rollback, owner changes, delayed discovery, approval and reading,
withdrawal, strict receipt validation and an unavailable phone. They also
exercise fresh workflow approval and independent goal and widget grants.
The focused suite, project TypeScript and strict standalone TypeScript
checks passed on the first run.

```bash
node_modules/.bin/vitest run tests/unit/habits/os-l75-stop.test.ts
node_modules/.bin/tsc -b
node_modules/.bin/tsc --strict --noEmit --skipLibCheck --allowImportingTsExtensions \
  --target ESNext --module ESNext --moduleResolution Bundler --jsx react-jsx \
  src/data/adaptive/shared.d.ts src/vite-env.d.ts tests/unit/habits/os-l75-stop.test.ts
node_modules/.bin/vitest run tests/unit/habits/ tests/unit/flags.test.ts \
  tests/unit/money/{session.test.ts,app-lock.test.tsx,n302-amount-reveal.test.ts} \
  tests/unit/ci/guard-core-route.test.ts tests/unit/platform/{port,phone-data}.test.ts \
  tests/unit/money/bug-2104.test.tsx \
  tests/unit/project/{transcription-dollar-escapes,transcription-literal-dollars}.test.ts \
  tests/unit/reader/{canonical-native-range,canonical-search-spans,pdf-canonical-hindi-search}.test.ts \
  tests/unit/contracts/{os-l68-workflow-plan,osl1-contracts,os-l63-drive-task,os-l64-security,os-l66-private-companion}.test.ts
node --test tests/node/habit-measure-contract.test.mjs tests/node/companion-contracts.test.mjs
node tests/mcp/sql/os-l75-measures.mjs
node tests/mcp/sql/money.mjs
node contracts/generate.mjs --check
node scripts/ci/lint.mjs
git diff --check
```

All three combined runs passed 240 unit tests across 22 files, three
Node contract tests and 23 measure assertions on disposable PGlite after
357 non-storage migrations. The Money ledger and interaction SQL suites
also passed three times. Integrated workflow UI, Android provider, device
and published-head CI verification remain separate.
Contract generation, lint of 3,960 files and diff checks passed.
