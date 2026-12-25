# OS-L71 · Connect scheduled Claude Code and Codex workspaces

## Installation and activation

Apply the additive host migration after OS-L70 and before serving the two new Life tools. The `workflowHosts` flag is off by default and on in Beta. Access requires server-side Workflows and Drive Tasks settings, Life policy, a valid OAuth session for the active Main participant and a tested binding. A flag grants no resource access. The first-party task chooser works independently of host pickup.

- [Claude Code task instructions](workflow-hosts/claude-code.md)
- [Codex task instructions](workflow-hosts/codex.md)

The adapters check owner, provider, installation, workspace, task, tools, mode, authorization and expiry. Settings creates a synthetic request with a ten-minute maximum lifetime. The selected task echoes the challenge using its own workflow lease. Only the owner can confirm the one-use receipt. Confirmation is per binding and mode. The binding expires at the earlier of task expiry or 24 hours. Test another binding for manual fallback.

**Live verification** · No live workspace was connected in this build. No mode is preverified or enabled. Both adapters ran against fake hosts. Event wake requires a provider that authenticates and consumes each expiring event exactly once. There is no such ingress in this deployment. The service rejects wake configuration. The fake runtime exercises the optional trigger interface and replay rejection.

## Pickup, handoff and privacy

- The new paginated Life tools are `workflow.claim` and `workflow.report`. Calls use dedicated admission receipts and the shared Life rate window. The AI Inbox lease and its operations remain separate.
- A due, enabled schedule can hand off an initial consultation using the approved snapshot. A start requiring earlier work remains pending for the phone. On an active run, only queued consultation deliveries are eligible. Pickup never opens a tab, fetches a file or reads a phone.
- The database serializes pickup against Stop and revoke. A private start reservation blocks the checkpoint runner while a start lease is held. Only a separate workflow request lease is disclosed. Leases last up to 60 seconds, bounded by grant, binding and request deadlines. Quota reports expose 60 seconds of backoff. Another attempt reuses the request ID and rotates the lease.
- The original receipt is returned for an identical report. A changed result, superseded lease, stale epoch, wrong installation, wrong owner or revoked binding fails closed. The first-party `workflow_host_results` handoff returns references for the checkpoint owner to validate and apply. A report does not advance a run.
- Settings surfaces expiry, last pickup, last success, backoff, the nearest pending deadline and requests waiting for the phone. Existing bindings remain visible and revocable after disabling pickup. Host tables deny direct client access. Task deletion cascades to requests, and account deletion removes audit receipts. The audit records tool, outcome, identity references and time only.

## Verification

The initial SQL fixture exited 1 with SQLSTATE `42501` at `lemma_life.workflow_enqueue` line 25 via `public.workflow_advance` line 58. The request paired `node_id=read` with `operation=consult`. An independent inspection identified the declared consultation node `advise` in the same loop. Both checkpoint and request now reference `advise`. All production checks remain intact. The corrected fixture passed 60 assertions. Three more checks cover runner exclusion, release and removal of audit rows.

```sh
node_modules/.bin/vitest run tests/unit/workflows/{os-l71-hosts,os-l70-store}.test.ts tests/unit/settings/{os-l71-workflow-hosts,os-l56-integrations,os-l56-integration-owner}.test.tsx tests/unit/settings-v8/os-f8-v12-settings.test.tsx tests/unit/flags.test.ts
node --import tsx --test tests/mcp/life/{workflow-hosts,profile,drive-task-tool}.test.mjs tests/mcp/drive/workflows.test.mjs
node tests/mcp/sql/os-l71-hosts.mjs
node_modules/.bin/tsc -b
node scripts/ci/lint.mjs
git diff --check
```

All three suites passed three consecutive times with 59/59 Vitest, 46/46 Node and 63/63 PGlite assertions on each run. The offline TypeScript build, lint of 3,956 files and diff check exited 0. Existing OS-L56 integration tests printed React act() warnings and passed.

The seven unit files cover the two provider adapters, owner session changes, flags, Settings and related integration flows. The Node files cover discovery, admission, argument validation and adjacent gateway behavior. The disposable database replays 358 non-storage migrations, checks grants and RLS, then exercises owner isolation, scheduled and manual pickup, quota, replay, expiry, cancellation, revoke and deletion.

## Remaining checks

PGlite serializes database calls. Native database concurrency, a deployed edge runtime and live host entitlement, cadence and cancellation remain unverified. Do not activate a mode until the selected installation passes its own round trip. Owner checks for each available workspace, revocation with pending work visible, day/night appearance, accessible scaling and TalkBack are deferred to Mayank's beta testing.

## Published language and scoped delivery controls

The second packet keeps the original host-adapter head `dfb4a1481967d6b51dbc972087c0557d3046fd5c` and merges OS-L70 `4e44df6f5fe16935cf17e5df3b60ce160b97d5e4`. This imports owner controls and the published OS-L68 revision `03cd901acfb86319214d0d117a2edf8fb39b4ddf`. Only the task record changes beyond those inherited files. Provider checks, tool admission, lease handling, synthetic fixtures, settings and flags retain the original contents. No live provider entitlement or wake path was enabled.

On the merged source, each of three consecutive runs passed 63/63 unit tests, 46/46 Node tests and 63/63 PGlite assertions. The four additional unit cases come from the inherited owner-control checks. Each database run applied 359 non-storage migrations and checked ACLs. Generated contracts, full TypeScript compilation and lint over 3,960 files exited 0. The existing OS-L56 integration tests still report React `act()` warnings. The database is serial and the host adapters used synthetic connections. Neither a native PostgreSQL concurrency result nor a live workspace round trip is claimed.

## Signed phone delivery and landed workflow language

Merge `297750edf7c7c1024f81b2ebcccc9b1bc57fb074` retains the prior host revision `f704434a95c637ceed0a40acc1184176b799f1b7` and incorporates OS-L70 `05564b389cd3439658c050e665250befebb3cc9f`. This includes the landed language `d004d231557ac530787bf26eb9b31aa9cf703e71` and interpreter `aa61e79009f02117489276dde834a7d5e676a2f1`. The merge was conflict-free. Host adapters, migration, tools, settings and tests are unchanged. The signed phone route grants no workspace access. Each installation still needs its own connection test and owner confirmation.

Each of three host runs passed 65 unit tests across seven files, 46 Node tests and 63 PGlite assertions. Each database run replayed 360 non-storage migrations and checked access controls. Full TypeScript compilation, `node contracts/generate.mjs --check` and lint over 3,982 files exited 0. The existing Settings tests still emit React `act()` warnings. No live workspace was connected or enabled.
