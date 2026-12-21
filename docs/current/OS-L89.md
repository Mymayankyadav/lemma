## OS-L89 · Request and review a workspace plan

### Owner flow

In Settings, select an eligible task with a Main participant, confirm the
existing OS-L71 installation and test its pickup. A test consists of a
fixed consultation, an authenticated reply and an owner cancellation.
All three must succeed on the same binding. An unverified connection
stays out of the request chooser. With no binding, the Ask scope offers
Connect a workspace. The original search, local actions and Ask remain.

The review field starts blank. Send request carries just the displayed
text, the selected binding, the request ID, purpose and revision. The
server binds the owner and installation. It blocks a second pending
request. Search text, selected files and account records are absent from
the component interface. The owner can keep searching or cancel before
the reply arrives. The three-second wait reveals local options.

The returned plan is a draft. Review in Workflows saves a local draft
under the signed-in account and opens the existing outline editor. The
editor can simulate and edit it. Choosing a task for publication and
starting are separate actions in Workflows. A cancelled or expired reply
cannot change the selection, activate a row or open a sheet.

### Handoff

| Boundary | Contract |
| --- | --- |
| OS-L71 | The manual consultation uses a fixed start, consult and end plan, one allowed consultation and zero writes. The existing task grant, lease and report receipt remain authoritative. |
| OS-L85 | Accept only schema version 1 Workflow, Clarify, View or Unavailable for their respective request purposes. No navigation or executable response is accepted. Recheck each returned manual plan with the workflow validator. |
| OS-L91 | `consultationStore().receipt(id)` returns request ID, task, binding, revision, cancellation epoch, expiry and a reviewed response. A new read is required before acting. `cancel(id)` invokes Stop and confirms the changed epoch. |
| OS-L103 | `MoneyViewReview` accepts a fixed intent, positive revision, onReview and onClose. Only the generic intent sentence goes out after confirmation. A separate Review view tap returns the validated reference. Resolve and validate the package before presenting any choices. |

For a scoped consultation only, the existing claimed lease gains
`scope` with the approved text, purpose, request ID, one issued candidate,
owner revision, expiry and epoch. The workflow plan revision remains 1.
A typed report appends `proposal` with the generated ActionProposal
envelope, OS-L85 result and, for Workflow, a manual plan. The durable
result reference must match. The value stays within the task for at
most ten minutes. Reads enforce expiry immediately. A scheduled sweep
clears expired payloads each minute where pg_cron is present. Cancellation
clears the payload immediately. Export contains reference metadata only.
Account deletion cascades through the existing task records.

### Verification

TypeScript and the generated contract check passed. Vitest passed 236
tests in twelve files, covering search privacy, the exact outbound text,
owner change, missing binding, both provider fakes, timer handling and a
reply racing cancellation. The edge and host suites passed six tests
including validation of the exact stored consultation plan. PGlite
passed 72 checks of the gates, lease, replay, two owners, cancellation,
expiry, export and account removal.

No live provider pickup has been observed in this environment. These
checks confer no provider eligibility. The Workflow card now sits beside
the local action, outside the results listbox. Capture, private Money
and unresolved financial searches keep the card hidden. Each response
must pass the current request check and the registry's issued-result
comparison. Explicit review rechecks the fresh receipt before opening
the local editor. Tests reject a changed owner selection, epoch,
reference, revision, extra field or expiry. Browser and screen reader
checks remain with CI and beta testing respectively.
