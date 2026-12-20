# OS-L70 · Scoped workflow storage

## Durable contract

Apply the additive migration `20261224000701_os_l70_workflows.sql` before exposing the storage adapters. The v3 manifest adds WorkflowAdvance and its fixtures. Existing Plan and Drive contracts are unchanged.

- `workflowStore(task)` uses an isolated signed-in session and verifies the current identity before and after RPCs. The server derives the first-party owner from the verified session. A stale owner or unexpected revision invalidates the response.
- Publish validates Plan v1 and stores an immutable revision. List and read return validated saved revisions with separate schedule state. Enabling one revision replaces the previous schedule for that plan. A manual start remains separate from a scheduled occurrence.
- A slot is unique per task, plan and revision. An owner start grants one active Drive Main participant a workflow binding until a finite expiry. The run pins the task generation and participant epoch. No browser, file or external effect permission follows from this grant.
- The service adapter `workflowWorker` checks verified Drive membership. The database locks task then run and rechecks owner, actor, binding, grant, generation and epoch. One lease can advance the checkpoint. It lasts at most 60 seconds and cannot exceed the grant or run deadline.
- A batch carries the expected version, lease and event ID. An exact completion replay returns the stored response. A conflicting event, superseded lease or stale epoch cannot move the cursor. Each accepted event commits the checkpoint, outbox and receipt changes together.
- The logical assignment key uses run ID, node ID, zero-based loop path and ordinal. Each safe read retry retains that identity and receives a fresh delivery ID. Only queued deliveries are handed out. An uncertain effect must be reconciled against its original delivery.
- A checkpoint stores state, node, loop path, steps and an opaque value reference. Device data stays in the caller's scoped journal. Effect records carry references and timing. Keep page content, financial values, file bodies, coordinates and credentials out of these references.
- Stop increments the cancellation epoch, invalidates the lease and cancels outstanding work. Schedule pause leaves active runs independent. Each table uses first-party owner RLS. Task-root cascades reuse the existing account purge after Drive storage cleanup.

## Verification

The first Node fixture passed fractional seconds to an existing caller check that requires integer expiry. The fixture now uses whole seconds. Production checks and all assertions remain intact.

```sh
npm test -- tests/unit/workflows/os-l70-store.test.ts \
  tests/unit/contracts/os-l68-workflow-plan.test.ts tests/unit/contracts/osl1-contracts.test.ts \
  tests/unit/contracts/os-l63-drive-task.test.ts tests/unit/contracts/os-l64-security.test.ts tests/unit/flags.test.ts
node --import tsx --test tests/mcp/drive/workflows.test.mjs tests/mcp/drive/records.test.mjs \
  tests/mcp/drive/events.test.mjs tests/node/account-delete-drive.test.mjs
node tests/mcp/sql/os-l70-workflows.mjs
```

All three commands passed three consecutive times each with 139/139 unit tests, 25/25 Node tests and 65/65 PGlite assertions per run. The SQL checks include owner isolation, participant changes, assignment retry identity, expiry, atomic rollback, Stop and account deletion.

The full TypeScript check, generated contract check and lint passed with Node 24.24.0. Lint covered 3,945 files. Database checks used the existing PGlite harness, 357 non-storage migrations, the workflow ACL suite and transaction assertions.

## Remaining checks

PGlite serializes statements. The local suite proves rollback on a later invalid insert. CI uses the existing isolated PostgreSQL fixture to require actual blocking between two connections, terminate a backend before commit and verify recovery on the original command.

The workflows flag remains off by default and on in Beta. Stop and schedule pause remain callable after flag rollback. This task adds no host registration, agent invocation, UI or device dispatch. End-to-end, native host, deployed migration and real concurrent server checks remain outside local verification.

## Owner projection and checkpoint controls

The additive `20261224000703_os_l70_owner_controls.sql` migration supplies the owner and device contract used by OS-L73 and A42. It follows the original storage migration. The new RPCs accept only authenticated first-party sessions.

- `workflowStore(task).runs(runId?)` returns scoped run state, revision, cursor, upcoming wake, deadline, owner pause status, timeline and effects. Only a confirmed delivery exposes an output reference. Command bodies, input references and worker leases stay out of this projection. An approval link requires a unique pending assignment matching both the durable Personal request and the owner's live Drive Inbox row at its exact revision and digest. A private, missing, ambiguous or stale request has no link.
- `setPaused(runId, epoch, version, paused)` serializes against the task and run, compares both counters, clears the worker lease and adds one event without changing the checkpoint. Owner resume requires the original task generation and participant epoch, valid Main and client, unexpired grant and deadline, enabled workflows and no unresolved stage, write or notification. A native pause cannot be resumed from this API. The worker needs a fresh lease.
- `controlReceipt(runId, fromVersion)` returns null unless every intervening version is an alternating owner pause or resume event with the same generation, cancellation epoch and complete checkpoint, ending in a resumable state. The receipt includes that checkpoint for exact comparison by the trusted device. It carries no authority to restart native work or to dispatch an effect. A gap, worker event, Stop, expired grant or changed checkpoint prevents the bridge.
- A trigger retains whether a wake was claimed before cancellation. For older cancelled rows that cannot be distinguished, unresolved external effects remain uncertain. No automatic retry follows from an uncertain outcome. With the rollout off, history, saved revisions, pause and Stop remain available.

The first carry fixture exited 1 at SQLSTATE `23514` on `settings_connector_secret_check`. An independent check found the fixture used 48 characters outside the hexadecimal alphabet. Its replacement uses 48 synthetic hex characters. The production constraint and prior tests are unchanged.

```sh
node_modules/.bin/vitest run tests/unit/workflows/os-l70-store.test.ts tests/unit/contracts/{os-l68-workflow-plan,osl1-contracts,os-l63-drive-task,os-l64-security}.test.ts tests/unit/flags.test.ts
node --import tsx --test tests/mcp/drive/{workflows,records,events}.test.mjs tests/node/account-delete-drive.test.mjs
node tests/mcp/sql/os-l70-workflows.mjs
node_modules/.bin/tsc -b
node contracts/generate.mjs --check
node scripts/ci/lint.mjs
git diff --check
```

The carry exercises stale owners, OAuth and role exclusion, stale version and epoch, missed controls, native pause protection, pending output masking, grant expiry, worker fencing and Stop. PGlite replays 358 non-storage migrations and the ACL checks. It does not exercise native PostgreSQL contention or a live device. Real decision handoff and device lifecycle checks are deferred to Mayank's beta testing.

All three carry suites exited 0 on three consecutive runs with 143/143 unit tests, 25/25 Node tests and 118/118 database assertions each time. The TypeScript build, generator, lint of 3,947 files and diff checks also passed.

## Published language revision

The third packet preserves the owner-controls head `547e5bf13629e07b64dc69051459e6cedd0a556e` as first parent and merges the published OS-L68 head `03cd901acfb86319214d0d117a2edf8fb39b4ddf` as second parent. Integration `4135231ddfa8d5d0bbc79ebe5e3aa656faf583db` comes through that revision. Beyond the inherited files, the only change is this task record. The SQL migrations, controls, receipts, ACLs, account-deletion behavior, wire fixtures, tests and flags retain their original contents.

The merged verification uses the three owner-control suites above, the full TypeScript build, generated contracts and lint. The local database harness uses the installed disposable PGlite module. Two-connection lock contention and backend termination remain with isolated PostgreSQL in CI.

On the merged source, each of three consecutive runs passed 143/143 unit cases, 25/25 Node cases and 118/118 PGlite assertions with 358 non-storage migrations and ACL checks. The generator, full TypeScript build and lint over 3,949 files exited 0. Before the first test run, an external shell helper was extended while its previous version was executing. The wrapper exited 127 after its three successful build checks. The focused suites then ran through a fixed, hashed copy of the same commands. No application or assertion changed.

## Signed Android handoff

The 19 December carry uses the existing Life first-party device endpoint and Drive P-256 transport. The server resolves Main from the authenticated task and verifies the current Android enrollment, capability, owner-signed session, Personal tab and generation. It compiles the stored revision with OS-L69 and returns exact program bytes plus a SHA-256 digest. A lease stays with one device, browser session and tab version. The service role never travels to the phone.

An explicit `workflow_start_inputs` call creates a manual run and privately records one bounded set of fresh typed values in the same transaction. Only the signed claim for that session can obtain them. A first transition or Stop clears the values. An unused snapshot stops authorizing access after at most five minutes and is cleared on subsequent signed access or task deletion. History, events, and assignment telemetry contain opaque handles. Existing reference-only and workspace starts never become phone grants.

A calendar alarm is a hint. The server derives the slot from the owner-enabled immutable revision, calendar zone and permitted window. Only supported empty-input plans can start this way. A typed plan reports `needs_input`. The current owner controls, device capability and grants are checked on each call. Notification eligibility uses the existing live reminder preference and quiet-hour calculation. Android still checks its own opt-in and OS permissions.

A file write requires an existing approved Drive grant, the exact current destination version, and the next uploaded candidate offered by Main. A tab or workspace grant named in a plan uses `g` followed by its actual Drive grant reference. The phone can stage one owner-selected document argument, classify the Personal tab, then use the existing native signer to approve the bound candidate digest. Only the independent workspace manager using the existing byte-verifying admission path can commit that version. A confirmed result links its immutable admitted version and actual receipt. A signed reconciliation retrieves the fact without repeating dispatch. Losing the lease, grant, generation, current version, capability, or approval blocks admission. No manager or staged bytes means no write capability.

This path does not generate document bytes from a transform, grant a browser action, or implement arbitrary effects. Unsupported programs stay unavailable. The live host and first-party phone handoffs remain separate. The current native device and platform checks remain integration work.

### Native verification on published integration

The authored checkpoint `19eaf5b8c230588cc011e16a47f931c43ed3b56a` follows the L69 compiler merge. The subsequent true merge `b1b804bf60125b9d1e344fb3b69c0a96a9301867` includes published Core `2dcbdda7c531df3146944c8545c5a9346e7dd51c`. All checks below used the installed offline tools with a shared build lock and workspace temporary directory.

- `node contracts/generate.mjs --check`, `node scripts/ci/lint.mjs` (3,971 files), and `node_modules/.bin/tsc -b` passed.
- `node_modules/.bin/tsc --strict --noEmit --skipLibCheck --allowImportingTsExtensions --target ESNext --module ESNext --moduleResolution Bundler supabase/functions/mcp/drive/owner-statements.ts tests/unit/workflows/os-l70-store.test.ts src/vite-env.d.ts --jsx react-jsx src/data/adaptive/shared.d.ts` passed. The initial standalone command omitted the project's JSX option and existing adaptive declarations. It reported TS6142 on Toast and TS7016 on fsrs.js. Independent review confirmed the missing compiler inputs. No application guard, ambient type, or assertion was changed for this error.
- `node tests/mcp/sql/os-l70-workflows.mjs` passed 261 assertions in each of three runs with 359 non-storage migrations and ACL checks. The signed route uses transient synthetic keys, owner and OAuth denial cases, and actual SQL tables and functions. Fixtures include session changes, grants, replay, late controls, slot identity, a staged file, classified decision, separate manager admission, confirmed reconciliation and account deletion.
- `node_modules/.bin/vitest run tests/unit/workflows/{os-l69-interpreter,os-l70-store}.test.ts tests/unit/contracts/{os-l68-workflow-plan,osl1-contracts,os-l63-drive-task,os-l64-security}.test.ts tests/unit/flags.test.ts` passed 171 cases in seven files in each of three runs.
- `node --import tsx --test tests/mcp/drive/{workflow-phone,workflows,records,decisions,workspace,events}.test.mjs tests/node/account-delete-drive.test.mjs` passed 50 cases in each of three runs. The shared Android approval fixture pins the 558-byte statement SHA-256 `c88f7a3a50a7517035568e916139933f1063b9fc475a15df29b07f36f66bd5b9`. Synthetic signed context, initial lease and due-slot receipts were also captured for Android interoperability.

The SQL harness simulates Storage object metadata. The workspace tests exercise byte checks with synthetic storage. Real multi-connection PostgreSQL races and backend interruption belong to CI. Live device enrollment, alarm delivery, lock and takeover, manager upload, accessibility and actual storage admission still require integrated beta verification. No production account or service credential was used.

### Landed workflow language and compiler

The native head `5268dfdd7decd2de464ee39ff34a25967818206c` now includes
Core `d004d231557ac530787bf26eb9b31aa9cf703e71` through merge
`8c846140463e1707ab217f5c18a8c08519089f78`. Both branches contained the same
workflow plan declaration in `contracts/manifest.json`. The resolution
kept one plan entry and the existing advance entry. The resulting tree
was byte-identical to the native head. The compiler carry
`aa61e79009f02117489276dde834a7d5e676a2f1` then changed only its own task record.

The commands in the preceding verification section passed again on
this source. All three rounds passed 171 unit tests, 50 Node tests and
261 SQL assertions with 359 migrations per round. Contract generation,
the project and standalone TypeScript checks, lint of 3,971 files and
diff checks also passed. No permissions, flags or deployment gates changed.

## Upgrade with existing wakes

Migration 703 adds a nullable claim marker without updating stored wakes.
For older rows the previous state supplies the evidence of a handoff. A
cancelled write without a known outcome stays uncertain. When Stop cancels
work known to be queued, the trigger records that no handoff occurred. The
owner view and resume check use the same interpretation. Migration 704 is
unchanged.

The populated 701 to 703 regression failed on the previous migration. The
repaired SQL suite passed three times with 274 PGlite assertions and three
times with 282 PostgreSQL 17.12 assertions, including competing claims and
interruption before commit. Both modes exercised 359 non-storage migrations
and ACL checks. Each round of the related unit and Node suites above passed
171 and 50 tests respectively. The generated contracts and lint passed.
