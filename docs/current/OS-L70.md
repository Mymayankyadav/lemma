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
