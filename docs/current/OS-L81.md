## OS-L81 · Optional views and links between goals and workflows

### From a workflow to a goal

Choose **Completed workflow runs** in a goal condition and pin a task,
workflow and immutable revision. The local goal registry defines
`run.summary` as a total in count units. It does not add a new remote
measure permission. The source reference participates in the complete
rule digest. The owner approves one rule and period for fifteen minutes.
The adapter rechecks owner, task membership and the stored revision.
Only unique, confirmed completions in the half-open period count. Missing
completion evidence yields partial coverage and a stale match hides the
result. No inputs, output handles or workflow events enter goal history.
Removing access clears the projection without editing the run.

### From a goal to a workflow

In the workflow editor choose a goal trigger, an active goal revision
and Met or Missed. The trigger alias resolves to a goal resource bound
to the rule digest and version. Remove manual inputs for automatic starts.
Publishing and enabling are separate owner actions. Saving either linked
definition, enabling the plan and dispatching a transition check the
dependency graph for indirect cycles across task and plan identities.
Each definition retains its own immutable revision.

A visible goal detail screen with current evidence can observe a period
close. The prior open period must match the owner, goal, revision and
exact interval. A close older than one minute is ineligible. Restoring
history, navigating to a closed period, correcting an entry or backfilling
does not dispatch work. Scheduled starts need an enabled plan, a fresh
participant grant and one verified workspace. The host receives an opaque
input reference. Effects still require their ordinary permissions and
decisions. There is no background delivery guarantee.

The owner-local journal keeps the last 256 transition keys, timestamps
and suppression reasons. It never stores observations or effect receipts.
The first dispatch reserves its key before any asynchronous request.
Unconfirmed starts stay uncertain. The existing server occurrence key
includes the task, plan and revision, and a stable slot derived from the
goal digest, rule version, civil period bounds and transition. A second
device or a cleared local journal therefore resolves the same occurrence.

### Optional result views

The goal and run detail screens retain their normal evidence, activity,
output table and controls. **Change view** opens the tested package
review for the exact goal or run slot. The host verifies the pinned digest
and source permission independently. The one allowed input is either
`goal.summary/met` as a boolean on a closed result or
`run.summary/outputs` as the confirmed output count. The calculation
receives only that scalar or a one-element series. The host never passes
a command, approval or write callback to a layout.

Removing a view revokes the selected placement. The underlying goal,
workflow and their histories remain intact. Unavailable calculations
show Unknown. Hidden results are withheld. The ordinary host remains
available when a view fails. The `customViews` flag governs the optional
renderer. `habitGoals` and `workflows` govern their respective sources.
Automatic dispatch also requires `workflowHosts`.

### Verification on OS-F15

The link and result-view tests attach a read-only view to a goal and a run, then remove it while retaining history and controls. They count unique workflow completions, exercise the reverse trigger, reject cycles on both save paths and suppress corrected or backfilled transitions. Independent feature switches and a stale approval leave the built-in surfaces available.

All 385 Vitest cases passed across habits, workflows, widgets, Tutor, Progress, navigation, settings and flags. Live automatic dispatch and physical devices were outside the local fixture run.

TypeScript, generated contracts, repository lint and whitespace checks passed.

### Goal controls and workflow links

The goal picker and workflow save check use the current effective rule from
the v2 catalog. A queued target saved while paused can become selectable after
an explicit resume. A plan still pins the exact goal digest and revision.
The closing transition checks the final instant inside the period, its ordinary
revision and any separate control version against the fresh catalog. A mismatch
before reservation starts nothing. A stale reply after reservation retains that
occurrence's replay protection.

The initial combined local run passed 30 of 31 cases. One new fixture expected
a deliberately stale reservation to start again. The corrected fixture uses
two goal identities. Fresh evidence starts one occurrence and a repeat replays.
A changed catalog rejects the stale result, a later attempt replays and no
workflow starts. The first mismatched control still stops before catalog access.
The one-worker workflow selector then passed all 13 cases. The correction
changed the new fixture only. Original assertions and dispatch guards remain.

### Saving a paused goal

An explicit Pause can still disable a linked goal without loading the workflow
catalog. A paused edit or confirmed backfill can change its bindings, so both
must pass the same dependency check as a running goal. Resume also rechecks
the current catalog. Previously saved revisions remain immutable.

On the pre-fix source all three new cases reached an unexpected save through
the real goal code and a simulated owner service. With the narrower exemption,
all 16 cases in the one-worker link selector passed. Both cyclic changes stop
before either write, an unrelated trigger can still start, and missing workflow
access blocks editing and resuming while allowing an explicit Pause.
