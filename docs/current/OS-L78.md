# OS-L78 · Bounded calculations for custom views

`runCalculation({source, bindings}, signal)` in `src/widgets/calculation` starts one
module worker per refresh. Both fields are JSON strings. The host supplies only
approved projections and aborts the signal on account, grant or placement changes.
The worker has no resolver for owner records. The host remains responsible for
hiding revoked values and discarding any earlier derived results.

## Expression format

Version 1 uses an exact JSON tree. The public TypeScript types are `Calculation`,
`Expression`, `Bindings` and `CalculationResult`. A daily limit calculation can use
this source.

```json
{
  "version": 1,
  "inputs": {
    "totals": {"shape": "series", "unit": "minor_inr", "nullable": true},
    "limit": {"shape": "scalar", "unit": "minor_inr", "nullable": false}
  },
  "expression": {
    "op": "map",
    "series": {"op": "read", "name": "totals"},
    "body": {"op": "lt", "left": {"op": "item"}, "right": {"op": "read", "name": "limit"}}
  }
}
```

The authorized aliases for a synthetic example are

```json
{"totals":{"unit":"minor_inr","value":[0,19999,20000,20001,null]},"limit":{"unit":"minor_inr","value":20000}}
```

The result is a nullable boolean series, `[true,true,false,false,null]`. A null
represents an unknown entry. Coverage, choice of civil day and reversals belong
to the broker. No raw entries are needed to evaluate this comparison.

The compiler checks the version, every key, alias names, exact types, lexical
scope, both arms of a branch and all operators before evaluating any branch.
Duplicate keys are rejected, including equivalent escaped spellings. Literals
and bindings use finite numbers, booleans, bounded text or typed null.
`minor_inr` and `count` are safe integers, including intermediate results.

| Operators | Rule |
| --- | --- |
| `literal`, `read` | A typed value or one declared alias. Aliases are exact names, with no property access. |
| `add`, `sub`, `lt`, `lte`, `gt`, `gte`, `eq` | Match units. Only equality also accepts text or boolean. |
| `mul`, `div` | Scale by a dimensionless number (`none`). Dividing equal units returns a dimensionless ratio. Zero divisors fail. |
| `if` | A boolean selects one same-unit scalar branch. A null test returns null. |
| `map`, `filter`, `group` | Evaluate a scalar body for each `item`. Keep input order, grouping by first occurrence. Unknown predicates or grouping keys fail instead of undercounting. |
| `fold` | Start with `initial` and produce one scalar of the same unit using `item` and `acc`. |

No expression can call a function, import code, follow an object path, loop
unboundedly, mutate state or request network, storage, credentials or DOM access.
Each operator uses only checked values. The clock enforces limits and is invisible
to expressions.

## Budgets and fallback

The host and worker bound UTF-8 source to 64 KiB and bindings to 128 KiB.
The compiler permits 32 aliases, 24 expression levels and 512 nodes. Individual
text values are at most 1 KiB. All bindings together allow 500 entries, counting
each scalar once. A refresh allows 10,000 steps including compilation, input
checks, node visits and iterations. The UTF-8 JSON result including its type and
step count is at most 64 KiB.

The host allows two seconds for the worker to load before sharing inputs.
It then arms a 50 ms wall-clock watchdog. The worker independently checks its
elapsed time throughout the calculation. The host rejects late replies and
terminates the worker on every exit, including abort and reported exhaustion.
Wall time includes scheduling delays, so a busy device may reject work early.
There is no synchronous execution fallback.

Failures report `{ok:false,value:"unknown",error:{phase,code}}` without input
data. The phase distinguishes compile and runtime failures. The host can retain
its ordinary display while respecting the current grants. The `customViews`
flag defaults off, on for Beta devices. A working module worker is also required.
The flag never authorizes reads. Rendering, grant issuance and owner-facing
controls are outside this task.

## Verification

- `npm run typecheck` passed. A strict TypeScript check including the new test
  files passed as well.
- `node_modules/.bin/vitest run tests/unit/widgets/ tests/unit/flags.test.ts`
  passed three consecutive times, 50 tests across four files each time.
  This covers strict Money and Tutor examples, invalid trees and disallowed
  operations, unit and missing-value failures, all budget classes, host timeout,
  revocation, unavailable workers, disabled and Beta flags, and an isolated
  Node thread running the worker entry.
- An in-memory Vite production build of the calculation entry emitted a separate
  worker asset. Its bundle contained the interpreter and no host APIs for
  network, persistent storage, DOM or dynamic script execution.
- Full CI and any browser or device journeys remain with integration testing.
  The Node worker test and mocked host timers do not measure device performance.

## Landed workflow language

Merge `9368bd7c2d474f5eb1937743d6c514ca08f2dd4c` preserves calculation
revision `be3e151178aa87f0965864c3de85f08492935e65` and includes the
landed OS-L68 revision `d004d231557ac530787bf26eb9b31aa9cf703e71`.
Only the expected Beta flag list required reconciliation. Both `workflows`
and `customViews` default off, enable on Beta and retain their override checks.
The calculation worker and its tests are unchanged.

The focused Vitest command above passed 51 tests in four files in each of
three runs, including the additional OS-L68 flag test.
Full compiled-project type checks (`node_modules/.bin/tsc -b`), generated
contract verification (`node contracts/generate.mjs --check`) and lint
(`node scripts/ci/lint.mjs`, 3,958 files) all exited 0.
