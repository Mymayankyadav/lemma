# OS-L74 · Create a named routine from selected history

## Recording

In Life, open Workflows and select a task. Choose **Create from history**,
select an active run, then **Record selected session**. Selecting a session
alone starts no recording. At opt-in the first-party owner store resolves
the immutable plan, reloads the selected run and takes its current version
as a baseline. Only subsequent, consecutive events on the same owner,
account generation, task, run, plan revision, task generation and
cancellation epoch qualify.

Capture ends at Stop recording, 24 actions, 15 minutes or the end of the
run. A gap, stale grant, unavailable owner or lost session discards the
selection. The owner projection cannot establish the current profile of
a browser tab. Browser and capture sessions remain excluded. The recorder
also rejects Private, secret, unrelated and out-of-window events. No DOM
observer, screen capture, historic search or remote proposal service runs.

Only action kinds, step ordinals, typed reference categories, relative
wait limits, version numbers and confidence markers enter session storage.
There are no input values, absolute timestamps, source identifiers, file
contents, credentials or approvals. Cancelling, leaving, changing accounts,
expiring review or opening the new draft clears that trace. Discard draft
removes the converted plan from the owner's local draft store.

## Review and publication

Trim individual actions, then request the proposal. The review shows
the selected source range, confidence and suggested inputs. Adjacent
repeated blocks of identical, evidenced semantic steps can become
fixed-count loops. A gap or uncertain step breaks inference. Without a version-specific
receipt, even a previously successful effect appears uncertain. Uncertain
branches use explicit owner waits until edited. The proposal gives
every write a new stage, approval request and matching version check
inside its own body. A missing decision pauses before the write.

Choose the name and typed substitutions, inspect the listed effects and
test with synthetic values. Conversion opens the ordinary OS-L72 editor
for binding review, alternative previews and publication. Publishing
stores the validated revision without enabling a schedule or starting it.

## Starting a saved revision

Run beside a saved title requests fresh values for that exact revision.
Changing the destination clears the form. The client checks the signed-in
owner, session generation, flags, current destination and immutable plan
again before registering an occurrence. Every run has a new slot and
random input reference. A registration receipt confirms only the start.
Check active runs before repeating an unconfirmed request.

### Connected Drive phone

Enable workflows and open the selected task in Drive. Choose the connected
phone explicitly, review the effects, enter this run's values and select
Send to selected phone. The task must have a current, owner-signed Drive
session and an active Main participant. Workspace access is independent.
Choose the registered run on that phone within five minutes or before
the grant or plan deadline, whichever comes first.

The owner RPC stores the typed input snapshot and occurrence atomically.
Only a fresh signed claim for the bound run can retrieve the snapshot.
The form never places it in browser storage or a local runner's cache.
A changed participant, session, generation or revision stops the handoff.
A failed phone check never sends these values to a workspace.

Phone plans support structured control flow, time and page-ready waits,
and at most one staged document write. Use an offered version reference
for the candidate document. For a file, workspace or tab, replace the
resource placeholder in the editor with `g` followed by the current Drive
grant reference and pin its version. The existing grant, signed
decision and manager admission are separate checks. The form cannot
upload content, issue an approval or guarantee delivery. Plans that
need unsupported operations stay unavailable on the phone.

### Verified workspace

This path requires both workflows and workflowHosts. The server receives
an opaque reference only. Arguments stay in the originating page's
memory for one use, at most five minutes. A trusted local runner must
present the matching task, run, binding, plan and revision, verify
the current run and recheck its resource policy before taking them.
Leaving the page or losing the owner invalidates access.

The MCP runner accepts an owner input handle only on an empty initial
checkpoint. It refuses delegation through a delivery, advancement,
receipt or host report. Signed phone claims also validate their typed
snapshot before projecting it. No additional MCP tool is introduced.

## Verification

- `node_modules/.bin/vitest run tests/unit/workflows/ tests/unit/flags.test.ts tests/unit/life-v8-ui.test.tsx tests/unit/v12/os-f8-life.test.tsx tests/unit/v12/os-f8-chrome.test.tsx tests/unit/settings/os-l71-workflow-hosts.test.tsx`
  passed 150 of 150 tests across 12 files in three consecutive runs.
  Fifteen new tests exercise exclusion, consent, gaps, bounds, revocation,
  cancellation, deletion, uncertain evidence, inferred loops, substitutions,
  sample preview, immutable publication, fresh inputs, changed selectors
  and denial before an attempted write. All fixtures are synthetic.
- `node --import tsx --test tests/mcp/drive/{os-l74-routines,workflows,records,events}.test.mjs tests/mcp/life/{workflow-hosts,profile}.test.mjs`
  passed 55 of 55 in each of three runs. Two new cases enforce the
  initial-checkpoint boundary and reject forwarding or reusing handles.
- The direct local TypeScript build and strict checks of the two new
  unit test files passed.
- Standard CI and the enrolled-device path remain. Verify delivery,
  grant withdrawal, accessible scaling, TalkBack and both themes on a
  supported device. No live provider or production data was used here.

## Signed phone verification

The original history work at `1603a5ba721e2df9058b14bc29b9ee4a850dcd38`
retains the editor and phone handoff through merges `909ddda154a754aba704d82599600b5f1c7f5bb9`
and `99e77d7f546e20e009485208e0402a2bc8830e24`. The overlap in
`supabase/functions/mcp/drive/workflows.ts` keeps both the owner handle
restriction and the signed snapshot check. The advance route checks both
delegation and binding. Merge `9c62e0ba1b28ce3abad351e5f2094bdad50473d5`
also carries the signed storage revision on landed Core.

All commands used local installed tools. The following results apply to
the combined editor, storage and phone handoff.

- Three runs of the Vitest command above passed 158 of 158 across 12 files.
  New checks cover deliberate selection with workspace access off, cancellation,
  clearing values on destination changes, fresh immutable values, changed
  grants or revisions, sign-out, flag rollback and one staged document.
  The form rejects repeated writes and unsupported operations on the phone.
- `node --import tsx --test tests/mcp/drive/{os-l74-routines,workflow-phone,workflows,records,events}.test.mjs tests/mcp/life/{workflow-hosts,profile}.test.mjs`
  passed 62 of 62 three times. The signed claim rejects malformed inputs
  independently of nonempty routine checkpoints. Wrong bindings and
  forwarded handles are rejected before dispatch.
- `node tests/mcp/sql/os-l70-workflows.mjs` and `node tests/mcp/sql/os-l71-hosts.mjs`
  each replayed 360 non-storage migrations and ACL checks. All three rounds
  passed 261 storage and 63 host assertions on PGlite.
- `node_modules/.bin/tsc -b`, `node contracts/generate.mjs --check`,
  `node scripts/ci/lint.mjs` (4,006 files) and `git diff --check` passed.
- `node_modules/.bin/tsc --strict --noEmit --skipLibCheck --allowImportingTsExtensions --target ESNext --module ESNext --moduleResolution Bundler --jsx react-jsx src/data/adaptive/shared.d.ts src/vite-env.d.ts supabase/functions/mcp/drive/owner-statements.ts tests/unit/workflows/os-l74-history.test.tsx tests/unit/workflows/os-l74-routines.test.ts` passed.

Device enrollment, lock and recovery, live manager admission and concurrent
server sessions remain for integrated verification. No real owner data,
live host or production credential was used.

The final merge combines the tested phone implementation `4530e5fa480a43154aaf33574b7cb82ac5a6918c`
with the editor `84dbe0c4ee3ed26b65380d19c443d8ebdd328915`.
The final merge changed only the inherited task records and this note.
The source, tests and all other tracked files match the three verified rounds.

## Finishing a recording

Stop freezes the cutoff before waiting for a poll already in progress.
The recorder then reads the selected run once more, skipping versions it
already saw. Actions after Stop stay outside the trace. At the 15-minute
limit a delayed snapshot can still contribute an eligible action that
occurred before expiry. Direct recording ends at the original deadline.
Cancellation prevents a pending response from changing a later recording.

On `2e944a24` the new Stop and expiry cases both returned zero actions
instead of one. The cancellation control passed. With the correction,
`node_modules/.bin/vitest run --maxWorkers=1 tests/unit/workflows/os-l74-history.test.tsx tests/unit/workflows/os-l74-routines.test.ts`
passed all 24 tests. The targeted strict TypeScript check passed.
Browser and enrolled-device checks remain separate.

## Pausing and resuming a selected run

Owner pause and resume each advance the run version. When the next event
restores the same node and state, the recorder consumes both versions
without treating the restored checkpoint as another action. Repeated
worker actions on the same node still count separately.

On `2db22403`, pausing and resuming twice at one wait produced two extra
waits. With the correction, the targeted regression in
`tests/unit/workflows/os-l74-routines.test.ts` passed. It checks zero
actions for both control pairs, one transform after a fresh event and
a second transform only when another version arrives. The targeted
strict TypeScript check passed.

An active recording also spans a live owner pause observed by a poll.
Starting a new recording still requires an active run. Stop, expiry,
the action cap, cancellation, a worker pause and loss of access retain
their existing behavior.

On `94b52fb6`, polling during an owner pause ended the recording before
the next transform. With the correction, the targeted mounted regression
in `tests/unit/workflows/os-l74-history.test.tsx` passed. It saw zero
actions during the pause and exactly one after resume and a genuine
transform. Stop retained that single action. The strict TypeScript check
for this module passed.
