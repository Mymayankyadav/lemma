## OS-L96 · Files for one workflow run

### Contract for OS-L91

Use `fileInputStore(task)` from `src/data/workflows/fileInputs.ts`.
A draft belongs to one task, draft UUID, plan ID and revision. Call
`draft(context)` for the current unlaunched mappings. Each `InputBinding`
returns the task, binding ID, port, file resource alias, opaque version,
display number, name, reader, expiry and state. Keep this record outside
the portable plan. The access review starts with reading unticked.

Call `check(row, phase, runId)` on launch and **before every read**.
For preview use `check(row, 'preview')` without a run ID. Only a successful
launch binds the record to one published occurrence and reader.
A second run needs a fresh binding. No scheduled access carries over.

### Owner Resume for a file-dependent run

The v3 plan schema declares up to 32 inputs. A port contains only
`name`, `value_type` and `unit`. Each file input requires one file.
There is no optional or list-valued file port in this version. A null
simulation sample cannot waive that requirement.

1. Keep the latest run view from `workflowStore(task).runs(runId)`. Its
   `run_id`, `generation`, `epoch`, `version`, `plan_id` and `revision`
   form the exported `RunKey`. Keep the node and loop projection for
   reconciliation.
2. Call `bound(run)` for `{rows, ready}`. The server looks up one current
   mapping per document or capture input with a compatible file resource.
   The results follow plan order. The lookup cannot launch, resume,
   acquire a lease or read a file. Missing or ambiguous mappings block
   Resume. On expiry or replacement, leave the run paused, clear
   preview and approval, then have the owner review the exact new
   version and approve access for a fresh run. Never adopt a new
   draft binding on the paused run.
3. After explicit owner confirmation call `resumeBound(run)` once with
   the same key. The server locks the task, run and bindings, compares
   the full checkpoint with the pause event, rechecks the reader,
   admission, version and grants, then resumes in that transaction.
   A run waiting for an owner decision still needs that decision.
   Keep Stop and revoke available. Never unpause first. The older
   `check(row, 'resume', runId)` requires an already active run.
4. On an uncertain response, reload the run and inspect
   `controlReceipt(runId, priorVersion)`. A single matching
   `owner_resume` at the next version must have the same run,
   generation, epoch and retained node and loop. Reconcile any missing
   receipt, extra control or worker progress without automatic replay.
5. Before reading, require `check(row, 'read', runId)` and independent
   authorization from the Drive service. The OS-L91 caller owns this
   routing. No existing run control or file grant changed.

### Input status

| State | Action |
| --- | --- |
| Ready | Continue to the existing Drive permission check. This response conveys no bytes or read authority. |
| Waiting for manager | Keep the offer in the task and wait for the workspace manager. |
| Waiting for read access | Pause for an explicit decision and a current OS-L63 grant. |
| Expired — choose again | Stop and ask for another file. |
| Replaced — review again | Clear preview and dependent approval. Review the changed input. |

A rejected request also stops the run. Preview and simulation never
resolve a file. With an explicit offer, the owner can stage a new object
once in the private task workspace. Manager admission, OS-L63 file grants
and any website upload decision remain separate. Mapping export is
available with `workflow_input_export()`.
Deleting an account removes its task mappings through the task foreign key.

### Read access and Revoke

Read access follows the input's approval. The agent's reply gives the reason
for a refused read: `The owner has not allowed reading this file yet. They
can allow it in the workflow’s inputs.`

Revoke ends read access before the next read. A later read needs a new
binding and a new Drive grant. The app shows `Access removed` only after the
server confirms.

A file input ends with its run, or when the file is replaced, in the same way
as Revoke. A paused run keeps its input, and so does a file that another open
input uses. The same file without the tick waits until the owner allows it. A
Drive grant given afterwards is enough.

The task's workflow library lists the inputs that still count under `Open
file inputs`, and a run's page under `Files for this run`, each with Revoke.
With the features off the run page loads that list only when the owner taps
`Check access`.

`workflow_input_access` and `drive_file_read` were replaced with the same
signatures and grants in `20261224014000_os_l105_input_access.sql`.
`20261224020000_os_l106_input_access.sql` replaced `drive_file_read` and
`workflow_input_bind` in the same way.
`tests/mcp/sql/os-l105-input-access.mjs` passed 174 checks.

### Checks

The focused editor, interpreter, store and input suites passed 52 tests in
five files. Simulation covers a required document with an example handle
and the missing input refusal, without network access. The PGlite runner
passed 29 checks, including another owner, non-manager refusal, staging,
grant loss, changed versions, repeated runs, expiry and account deletion.
TypeScript passed. Browser execution remains with CI. The selected
`workflowInput` destination now stages only approved files in memory.
The mounted test picks the first document and rejects a second one.
Removing the original disables the manager request before binding or
upload.

The expanded database fixture passed 195 PGlite checks. An initial
test tried to join controls across changed checkpoints. The corrected
fixture verifies three ordered controls at the same checkpoint and
rejects the longer history after a change. The input and editor suites
passed 18 tests including stale ownership and lost responses. PGlite
tested sequential replay. The two-connection case needs native Postgres.
