# OS-L69 · Deterministic workflow simulation

## Portable instructions

Use `compilePlan(data)` from `src/workflows/interpreter` to check a Plan v1 revision and freeze a linear instruction list. Instruction version 1 uses zero-based offsets. Branches choose then_pc or else_pc. Repeat bodies return to their own test. End has no successor.

The header retains the revision, schemas, resources, trigger, operations, policies and maximum costs. Only the compiler assigns offsets. Keep the compiled program pinned to its revision throughout the run.

## Transitions and replay

- `startRun(program, runId, inputs, clock)` pins typed inputs and a finite deadline. A missing input follows the declared policy. Null is an unavailable sample. Records, tables, documents and captures travel as opaque handles.
- `transition(program, prior, event, clock)` returns a checkpoint and zero or more intents. A tick visits one instruction. Reuse the original run, revision, epoch and version stamp on replay. Duplicate reports and mismatched deliveries cannot advance the cursor.
- Stop increments the epoch even if a concurrent transition advanced the cursor. It wins at the deadline. The deadline wins over an eligible signal or result. Success consumes the pending request. Only a confirmed safe read failure can retry.
- The logical key encodes [run ID, node ID, loop index path, ordinal] as a compact JSON array. Attempts keep the key. Repeated passes use distinct paths. The host must atomically persist the checkpoint and outbox before dispatch and revalidate all target bindings.
- A missing write receipt leaves the operation visible for reconciliation. Pause preserves the cursor. Wait timeouts follow their declared edge. A timer or signal never counts as a successful predicate.
- `simulate(program, inputs, samples)` accepts synthetic replies by node or assignment ID. It returns the trace, checkpoint and maximum costs. A request without a sample stays pending. No phone, network or decision service is called.

## Android vectors

`tests/unit/workflows/os-l69-android-vectors.json` contains three compiled programs and six independent histories with 47 timed events. Start at start_ms with the named run and inputs. Feed each stamped event at its at_ms and compare the resulting projection with expect. Requests are ordered result IDs.

The vectors cover zero trips, duplicate and stale signals, wait timeout, deadline, Stop, and a nested run with a retry, out-of-order join, approval and an interrupted write. The unit suite replays every suffix from a serialized checkpoint and compares complete checkpoints and intents.

## Verification

Node 24.24.0 and npm 11.21.3. Three consecutive focused runs passed 153/153 each. The totals include 26 interpreter, 47 Plan, 63 registry and 17 flag cases. The interpreter suite also covers unknown predicates, intervals, nested counts, denial and revision mismatch.

```sh
npm test -- tests/unit/workflows/os-l69-interpreter.test.ts \
  tests/unit/contracts/os-l68-workflow-plan.test.ts \
  tests/unit/contracts/osl1-contracts.test.ts tests/unit/flags.test.ts
```

The initial focused typecheck exposed a timeout union that also admitted the wait-only continue policy. The pending-operation guard now excludes waits. The focused TypeScript check and full `npm run typecheck` then passed. `node scripts/ci/lint.mjs` passed on 3,947 files.

The workflows flag from OS-L68 remains off by default and on in Beta. There are no flag or wire changes. Runtime capability, native decisions, persistence and device conformance are separate checks. No end-to-end or device suite ran locally.

## Published language revision

The second packet keeps the original interpreter head `c014f2116785cfd24ee91925a5ef6aff1082f6a0` as first parent and merges the published OS-L68 head `03cd901acfb86319214d0d117a2edf8fb39b4ddf` as second parent. That revision includes integration `4135231ddfa8d5d0bbc79ebe5e3aa656faf583db`. Only this task record changes beyond the inherited files. Compiler, transitions, simulator, Android vectors, flags and assertions are byte-for-byte unchanged.

The offline host checks use the installed `node_modules/.bin/vitest run` for the same four paths above, `node contracts/generate.mjs --check`, `node_modules/.bin/tsc -b` and `node scripts/ci/lint.mjs`. The temporary directory is the existing workspace tools/tmp directory. The focused set includes all 26 interpreter cases and 127 related cases. No Android, live decision or end-to-end run is part of these host checks.

The merged host run passed 153/153. Generated contracts, full TypeScript compilation and lint over 3,949 files all exited 0. The Android replay data still contains three programs, six histories and 47 timed events.

## Landed workflow language

Merge `a602a65e0dd8a1236e4c7c40735053a8a1e99be9` keeps the previous interpreter revision `6bd155bf457c86164159a2e81136c6a5f2308d13` and includes the landed language revision `d004d231557ac530787bf26eb9b31aa9cf703e71`. The merge required no conflict resolution. The interpreter, Android vectors, flag defaults and their tests match the previous interpreter revision byte for byte.

On the landed language, the four-file offline Vitest command above passed 153/153 tests on all three runs. Generated contracts, the full TypeScript build and lint over 3,957 files all exited 0. These host tests use the replay fixtures and perform no device actions.
