## OS-L96 · Files for one workflow run

### Contract for OS-L91

Use `fileInputStore(task)` from `src/data/workflows/fileInputs.ts`.
A draft belongs to one task, draft UUID, plan ID and revision. Call
`draft(context)` for the current unlaunched mappings. Each `InputBinding`
returns the task, binding ID, port, file resource alias, opaque version,
display number, name, reader, expiry and state. Keep this record outside
the portable plan. The access review starts with reading unticked.

Call `check(row, phase, runId)` on launch, resume and **before every read**.
For preview use `check(row, 'preview')` without a run ID. Only a successful
launch binds the record to one published occurrence and reader.
A second run needs a fresh binding. No scheduled access carries over.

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
and any website upload decision remain separate. A one-tap revoke ends
this binding. Mapping export is available with `workflow_input_export()`.
Deleting an account removes its task mappings through the task foreign key.

### Checks

The focused editor, interpreter, store and input suites passed 52 tests in
five files. Simulation covers a required document with an example handle
and the missing input refusal, without network access. The PGlite runner
passed 29 checks, including another owner, non-manager refusal, staging,
grant loss, changed versions, repeated runs, expiry and account deletion.
TypeScript passed. Browser execution remains with CI. Integration of the
shared picker awaits the matching OS-L94 base. The access check API is
ready for OS-L91 to call at its runtime boundaries.
