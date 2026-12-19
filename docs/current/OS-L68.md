# OS-L68 · Workflow language and limits

## Publishing a revision

The registry adds `contracts/v3/workflow-plan.schema.json` alongside the existing v3 contracts. Generate TypeScript and Kotlin through the existing contract generator. A PlanRevision carries protocol version 3 and plan version 1.

Call `validatePlan(data)` from `src/workflows/plan` before publishing a draft or accepting wire data. It returns a detached, deeply frozen plan and the maximum costs. A `PlanError` identifies the offending field or node. The decoder reads only the closed vocabulary in the bundled schema.

The companion fixtures travel with the schema for core, Android and the browser. Each consumer must accept `valid`, reject `invalid` on wire shape and reject each `semanticInvalid[].plan` on binding or cost checks. A schema pass alone is insufficient.

## Rules for producers and consumers

- The trigger creates an occurrence. A calendar uses local minutes and ISO weekdays 1–7 in the specified zone. Approved events and goal transitions refer to a matching resource alias. The active and missed policies apply independently. A wait resumes the current run.
- Begin with Start. Walk blocks in order. Branches and repeats own their child blocks. End terminates a path and must bind every declared result. A step sees inputs, earlier outputs in its lexical scope and the zero-based indices of active loops. Every node and assignment has a unique ID.
- Compare equal types and units. Only numbers carry units or allow ordering. An explicit unknown policy handles unavailable predicates. A while test runs before each pass. Its optional next_left port carries a matching body value into the next test. Fixed counts span [0, count).
- Read only the ports declared for that resource version. Map named fields into a record, filter a table by a boolean selection, combine matching values or format a document. Source IDs and versioned aliases retain provenance. Missing data takes the declared pause or failure path.
- A parallel group sends 2–4 independent read-only assignments. Each has scoped inputs, one named result and a deadline within the join timeout. Publish results by assignment ID only after the all-results join. No sibling consumes a pending result.
- A write references a matching stage and one approval request in the same block. An executor must still resolve the owner, grants and resource version, obtain a fresh signed decision and check the current generation before acting. None of those permissions live in a plan.
- A revision has at most 100 nodes and 12 levels of blocks. Count each test including the exit, each action and each safe read retry. Account separately for terminating and continuing branch paths. A zero-pass repeat still validates the body.
- Run ceilings are 100 steps, 12 total passes, 4 agent calls, 2 read retries and 1 repair per failure. All active paths share the declared limits. The run deadline is a positive duration in milliseconds from start. Loop and join durations fit their enclosing deadlines and never extend them.

## Verification

Node 24.24.0, npm 11.21.3. The contract generator produced both language targets in memory. `node contracts/generate.mjs --check` passed. `node scripts/ci/lint.mjs` passed on 3,938 files.

The first typecheck identified inferred optional fields in the JSON schema union. The decoder now checks the field exists before use. The focused TypeScript check and full `npm run typecheck` passed after that correction.

The following command passed three consecutive times with 136/136 tests each. The 47 workflow tests cover nested round trips, all four triggers, stale or missing references, unit and effect checks, cross-branch and repeat scope, assignment isolation, finite budgets and zero trips.

```sh
npm test -- tests/unit/contracts/os-l68-workflow-plan.test.ts \
  tests/unit/contracts/osl1-contracts.test.ts tests/unit/contracts/os-l63-drive-task.test.ts \
  tests/unit/contracts/os-l64-security.test.ts tests/unit/contracts/os-l66-private-companion.test.ts \
  tests/unit/flags.test.ts
```

Legacy coverage includes all registered Drive wire fixtures, generator drift checks and the dedicated Drive, security and companion suites. Existing wire files are unchanged.

## Rollout and remaining checks

The workflows flag defaults off and is on for Beta devices. Tests exercise both states, allowed overrides and ignored production overrides. The flag provides no grants. This contract introduces no UI, execution, live resources, network access, database changes or dependencies.

The interpreter and persistence are separate tasks. Cross-platform execution, native decisions, device capabilities, accessible rendering and end-to-end checks remain with their respective consumers and CI.
