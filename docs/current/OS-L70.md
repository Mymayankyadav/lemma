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
