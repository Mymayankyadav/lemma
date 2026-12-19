# OS-L72 · Workflow library and editor

## Life entry

With Life and `workflows` enabled, open Workflows from Life or the Life rail.
The editor uses `/life?section=workflows` and loads on demand. With the flag
off, Life omits the row and a direct visit shows the disabled explanation.
The editor requires a signed-in owner. The existing `workflowHosts` flag
controls host pickup independently.

## Drafts and outline

New workflow opens a local draft before task selection. Alt+N works from the
library. Search matches both drafts and saved plan names. The wire plan ID
is the name. Spaces become underscores. Each valid structural edit writes
an owner-specific draft locally. Back and interrupted sessions preserve the
last such draft. Reordering across a dependency preserves the invalid order
for correction. Incomplete identifiers and fields outside the wire bounds
stay in memory with a warning until valid. An account change resets the
mounted library and invalidates pending work. Simulation samples and live
source or grant contents never enter the saved model.

Choose Add step at the intended gap. Every step has native controls and
its own editable fields. Move up and Move down carry all descendants.
Alt+ArrowUp and Alt+ArrowDown work on step headings. Move into nests a
step inside a preceding branch or loop. Undo restores the previous plan
and bindings, with up to 50 edits per open draft.

Inputs and results declare types and numeric units. Resources bind aliases,
versions, grant references and port lists. A reference cannot approve a
read. Start manually, on a zoned calendar, on a goal transition or on an
approved event. Nonmanual triggers have explicit missed-start and overlap
policies. Branches use typed comparisons and unknown policies. Repeats
support zero fixed passes or a while condition with feedback from the body.
The editor derives the declared effects from the current outline.

## Preview and publish

OS-L68 checks types, lexical scope, ordering, termination and worst-case
costs. An invalid plan identifies the affected row or field and explains
the disabled action. OS-L69 drives Preview with a fake clock, sample
inputs, synthetic operation replies and opaque example handles. Review
both sides of a condition, missing values, requests, maximum costs,
passes, owner approvals and the exit state. The preview has no delivery
adapter and cannot start a run.

OS-L71 supplies unexpired, owner-scoped task titles. Publishing needs an
eligible existing task with a main participant. A failed task lookup leaves
local editing and simulation available. OS-L70 validates and publishes an
immutable revision. Editing a saved version opens a new draft in the same
task, while Duplicate creates a distinct plan. Publication never enables
a trigger. Enabling or pausing a trigger is a separate explicit action.

## Verification

- `node_modules/.bin/tsc -b` passed before and after task discovery.
- `node_modules/.bin/vitest run tests/unit/workflows/ tests/unit/flags.test.ts tests/unit/life-v8-ui.test.tsx tests/unit/v12/os-f8-life.test.tsx tests/unit/v12/os-f8-chrome.test.tsx tests/unit/settings/os-l71-workflow-hosts.test.tsx`
  passed all 131 checks across 10 files on three consecutive runs. The 10 new
  tests cover touch and keyboard editing, restore, account change, invalid
  ordering and repair, both branches, missing inputs, trigger configuration,
  publication, task eligibility, the Life route and disabled states.
- A standalone editor-test typecheck initially omitted the existing
  `src/data/adaptive/shared.d.ts` ambient declaration. Including it with
  `src/vite-env.d.ts` passed under the same strict options.
- Unit tests used synthetic owners, task rows and publication responses.
  Real workspace access, device scaling, TalkBack and the Back journey
  remain for standard CI and owner checks. No run or live trigger was sent.

## Verified workflow dependencies

The second packet starts at editor revision `2fc6bdf2f61ba848d2896fe7a66fcd32b090ede8`. Three consecutive two-parent merges inherit the actual interpreter `6bd155bf457c86164159a2e81136c6a5f2308d13`, storage `4e44df6f5fe16935cf17e5df3b60ce160b97d5e4` and host `f704434a95c637ceed0a40acc1184176b799f1b7` heads. They include published OS-L68 `03cd901acfb86319214d0d117a2edf8fb39b4ddf`. The editor implementation, plan validation, data projection and tests retain their original content. This update grants no workflow, host or device capability.

The merged focused set above passed 135/135 across ten files in each of three consecutive runs. Four additional owner-control tests come from the updated storage contract. Generated contracts, the full TypeScript build, the standalone strict typecheck with both ambient declarations and lint over 3,982 files all exited 0. No live workspace, phone or end-to-end suite ran locally.

## Signed storage and landed workflow language

Merge `02610722d3a8b0b9307a62a33bed6534a9d3bcde` retains editor revision `821bc68e382e51d46d3801763428a18ed1da34e2` and includes host revision `6f0f75ec5ec5a793539edf73d4b1b9a0b2a30e4e`. Its history includes the signed storage revision `05564b389cd3439658c050e665250befebb3cc9f`, interpreter `aa61e79009f02117489276dde834a7d5e676a2f1` and landed language `d004d231557ac530787bf26eb9b31aa9cf703e71`. The merge required no conflict resolution. The editor, owner-local drafts, navigation and task tests are unchanged. Preview continues to use synthetic inputs and never starts a live run.

The merged workflow and Life suite passed 137/137 tests across ten files in each of three runs. Full TypeScript compilation, the strict editor and Life test typecheck with both ambient declarations, generated contracts and lint over 3,995 files all exited 0. Live workspace and accessibility journeys still require the integrated application.
