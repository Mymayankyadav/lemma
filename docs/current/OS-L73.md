# OS-L73 · Workflow activity and recovery

## Trusted state

Run controls take an owner-bound OS-L70 store. The list and detail load
current rows, poll only while visible and refresh on reconnect. A deep link
contains a task and run ID. Optional request identity, generation, epoch,
plan revision and request revision are matching hints only. The owner
projection supplies the current state. The saved plan supplies the step,
bound resource, source version and device requirements. The page shows
the next possible wake, deadline, loop position, activity, effect status
and confirmed output references. It never dereferences file contents.

An account switch resets the page. Concealment and disconnect clear the
projection. Lookup failures and alerts carry fixed messages. No raw error,
file body, page content, grant or input reference is logged or cached.

## Controls

Pause and Resume fetch the current epoch and version again. Resume is
available only for an owner pause with a current permission check and no
unresolved effect. A device pause must be cleared on device. A claimed
write, notification or stage without a receipt needs reconciliation.
Neither the UI nor its simulations dispatch an effect.

Stop remains available without host pickup or custom views. An owner-local
pending marker survives interrupted visits. The returned cancellation
epoch alone cannot clear the marker. The page waits for a fresh terminal
state and offers explicit Retry Stop if delivery cannot be confirmed.

## Owner decisions and proposed changes

The OS-L64 Inbox row is looked up by the exact request ID. The task, request
revision and digest must match. A second owner run lookup checks the same
generation, epoch, version, state and binding. On an eligible phone, the
existing native Drive link opens the card. Signing and the final decision
remain on device. No second Inbox item is created.

Compare a newer saved revision only against the exact revision pinned by
the current run. Check the live cursor again after loading both plans.
The comparison shows additions, removals, moved steps, resources,
permissions, deadline and budget changes. It simulates three synthetic
scenarios. A possible resume point requires the same validated prefix,
a matching step identity and kind, unchanged policy, no active loop and
no unresolved or already issued effect at that position. Other cases
require a fresh run. Review changes no revision, cursor or grant.

## Verification

The `workflows` flag controls the Life library. A valid run link retains
the owner Stop path when that flag is off. Workspace pickup and custom
views are independent. The shipped route uses the OS-L70 owner store,
including the server projection, owner pause and resume, and pinned read.

- `node_modules/.bin/vitest run tests/unit/workflows/ tests/unit/flags.test.ts tests/unit/life-v8-ui.test.tsx tests/unit/v12/os-f8-life.test.tsx tests/unit/v12/os-f8-chrome.test.tsx tests/unit/settings/os-l71-workflow-hosts.test.tsx`
  passed 148 of 148 tests in twelve files in three consecutive runs.
  Thirteen new cases cover stale links, expired or mismatched approvals,
  disconnected writes, pending Stop, owner and device pauses, safe cursor
  mapping, redaction, comparison, account changes and the Life deep link
  against the real store with synthetic owner RPC responses.
- Direct local TypeScript build and strict checks of both OS-L73 test files passed.
- Device delivery, TalkBack, day and night scaling, offline recovery on
  the enrolled phone and native denial remain platform checks. After
  integration pause a live run, reopen through Inbox, deny its staged
  change and confirm that Stop remains reachable.

## Verified editor and host revisions

The second packet retains original active-run head `c51628919f9b1c4122b0f40bfa70c95ecab03a6f` and merges editor head `821bc68e382e51d46d3801763428a18ed1da34e2`. The editor contains the latest interpreter, storage and host revisions. Pause, Resume, Stop, decision links and recovery continue to use the same owner projection and exact version checks. No decision can be signed on the web. The only update beyond inherited files is this task record.

The merged workflow and Life selection passed 148/148 cases across 12 files in each of three consecutive runs. Generated contracts, the full TypeScript build, the strict standalone check for both active-run test files and lint over 3,991 files all exited 0. The suite uses synthetic owner responses. The actual enrolled phone and native decision handoff remain platform checks.

## Signed workflow delivery

Merge `5415dda86427d6a0195c509919b6712a58a09cb9` retains active-run revision `f879aaf625dcb9fabc15902dbf0add8916b77254` and includes editor revision `84dbe0c4ee3ed26b65380d19c443d8ebdd328915`. That revision contains OS-L71 `6f0f75ec5ec5a793539edf73d4b1b9a0b2a30e4e` and signed OS-L70 `05564b389cd3439658c050e665250befebb3cc9f`. The merge required no conflict resolution. The active-run UI, owner checks, repair comparisons and test cases are unchanged.

The native handoff still requires a current owner projection and matching Inbox row. It opens the existing Drive request on the phone. The web page cannot approve or sign. A pending Stop still needs a confirmed terminal state. The web checks use synthetic owner responses and cannot establish device delivery, signing or notification timing.

The workflow and Life suite passed 150/150 tests in twelve files on each of three runs. Full TypeScript compilation, strict standalone compilation of both active-run test files with the ambient declarations, generated contract verification and lint over 4,004 files all exited 0.

## Stop on this device

The owner’s Stop and Retry Stop actions use the same workflow store. After checking the run ID, live mode, account and authentication generation, the store immediately invalidates the current workflow measure window. It then attempts `LemmaLife.localMeasure` with `stop_workflow` through the OS-L75 adapter. The native request contains only the protocol version, current owner, current session and action. The workflow permission covers that owner’s workflow reads on this device, so stopping one run retires that permission for other workflow reads too. Goal and widget permissions remain separate.

The store starts the existing server cancellation independently of the native response. The server still receives only the task and run. An unavailable, slow or refusing phone cannot delay server cancellation. A local receipt does not acknowledge the server action. The page retains pending Stop and explicit retry until a fresh owner projection confirms a terminal state. Pause and Resume preserve the measure window and use the existing version checks. Turning off `workflows` and `habitGoals` leaves Stop available.

These checks use a simulated Android promise bridge and synthetic owner responses. They do not establish on-device delivery, withdrawal on another device, or the timing of server reconciliation. Check the approved Android build with a current owner before enabling the integrated journey.

The new UI test runs the actual Run page, owner store and OS-L75 transport with a simulated host. A pending native call does not prevent Stop, server failure leaves Retry Stop visible, and a successful retry waits for the owner projection. Other cases exercise missing, failed and refusing hosts, a native success followed by a server error, Pause and Resume, invalid identifiers and an account change before or during a request. The existing store fixture now retains the actual account-change listener. All earlier assertions remain.

The initial two-file selection passed 19 of 19 tests. The following selection passed 158 of 158 tests in 13 files on each of three consecutive runs. Full TypeScript compilation, the strict standalone check of the four affected test files, generated contracts and lint over 4,017 files also passed.

```sh
node_modules/.bin/vitest run --maxWorkers=2 tests/unit/workflows/os-l73-native-stop.test.tsx tests/unit/workflows/os-l70-store.test.ts
node_modules/.bin/vitest run --maxWorkers=2 tests/unit/workflows/ tests/unit/flags.test.ts tests/unit/life-v8-ui.test.tsx tests/unit/v12/os-f8-life.test.tsx tests/unit/v12/os-f8-chrome.test.tsx tests/unit/settings/os-l71-workflow-hosts.test.tsx
node_modules/.bin/tsc -b
node_modules/.bin/tsc --noEmit --strict --skipLibCheck --target ES2022 --module ESNext --moduleResolution Bundler --jsx react-jsx --allowImportingTsExtensions src/vite-env.d.ts src/data/adaptive/shared.d.ts tests/unit/workflows/os-l73-life.test.tsx tests/unit/workflows/os-l73-runs.test.tsx tests/unit/workflows/os-l73-native-stop.test.tsx tests/unit/workflows/os-l70-store.test.ts
node contracts/generate.mjs --check
node scripts/ci/lint.mjs
```

Tested source `646b2f5a24f8a96899201b25d27e23b1cd6c5f84` follows merge `50ff9d830372fec44fd0296ac8b9b1a323620674`, which preserves `2cbc50b9314dc706f9443c1bc09645a3dbb40c54` and OS-L75 `94c3b7a16cd907a18cd500cd5328f6619f3995d3`. The feature flag test retains both the workflow host and habit goal expectations. Merge `20d5e80faa29100b0847ab487e9bdea6146b5738` incorporates OS-L75 `d66bedbf920b82a2b97544d6ba8cc68aabd7caa3`. Its only change from the tested source is the OS-L75 task record.
