## OS-L28 · Browser use v2 in core

Agent: `chat-472579#s66p`.

Stacked on OS-F3 #1991 (`task/OS-F3-life-mcp`, starting head `c7e6f817a2b3894122441a5f6cf883591724b2d4`).
Merged subsequent base heads `6959f45f0a2b2837140c32ec98d59d15f7d2db7b`, `cf4f0a11594011cd3af662d3adb03dc4d267d822`, and `34b83678181ed80135bbcc3c8068879ad1b434a2` without rewriting history.

### Implementation

- Additive v2 step and result contracts define `secure_fill {ref, kind}` for code/password and `passkey_required`, `code_waiting`, `your_turn_payment`, `filled`, `declined`, and `expired`. Closed schemas prohibit caller-supplied or returned secret values. Existing v1 contracts stay unchanged.
- The relay carries the exact secure-fill step inside the existing signed action envelope. It validates step indices, fill kinds, completion, canonical origins and audit events before releasing a result. Paused, stale and otherwise interrupted mixed batches retain their completed prefix. Public UUID case is normalized. Chat receives step indices and statuses; audit metadata remains owner-only.
- Every filled step requires its separate A18/B25 passkey proof. The closed contract retains the canonical frame and DER signature on the approval event. The relay checks the canonical summary digest and signature against the queued owner's device enrollment before release. Native DOM/step binding, per-use hardware authentication and exact effect-time nonce consumption remain phone responsibilities. All seven published A18 action vectors verify unchanged in Core, including the string-valued send preview. Optional signed `performed_at` metadata binds each event to the actual step time so a later approval wait cannot erase an earlier valid fill; matching second/millisecond timestamps are equivalent.
- Browser safety shows four permission levels, fixed UPI hand-over, SMS and password switches, and password sites. Risky rules offer Passkey/Block. An enrolled phone can request a signed session Passkey over a saved Block; the web choice remains disabled. Re-enabling uses the current phone-signed save path, including exact-proof readback and retry after a lost response.
- What it saw recognizes code filled, password filled, approved with passkey, and paid in your UPI app (you), using fixed labels, validated origins and timestamps.
- Existing `life` gating remains default off and enabled by Beta testing. No dependency or phone implementation was added.

### Verification

| Requirement | Evidence |
| --- | --- |
| Additive requests, six statuses, no secret values | `tests/mcp/life/browser-contracts.test.mjs`, expanded Vitest contracts, generated TypeScript drift check |
| Drive-only relay and signed result validation | `browser.test.mjs`, `profile.test.mjs`, `device-result.test.mjs`; actual queue-mode denial cases in `browser-safety.sql` |
| Per-use approval proof, canonical frame and redaction | `browser-approval.test.mjs`, published A18 vectors, transport-only proof rejection in `browser.test.mjs` and `device-result.test.mjs`; private retention and owner/device binding fixtures in SQL |
| Four levels, settings, password sites and fixed payment | `tests/unit/security/browser-safety.test.tsx`; persisted defaults/settings in `browser-safety-rules.sql` |
| Passkey/Block and phone-only loosening | `tests/mcp/life/browser-safety-policy.test.mjs`, UI tests and SQL policy fixture |
| Four redacted timeline events with site and time | UI timeline test, signed-ingress tests and SQL audit cases |
| Default-off feature exposure | Existing `flags.life` gate and expanded `tests/e2e/life-security.spec.ts` |

Tests run after merging OS-F3 `34b83678181ed80135bbcc3c8068879ad1b434a2` (which includes the merged OS-F1 and current main):

- `node --test tests/mcp/life/*.test.mjs`: 58 passed after the seventh whole-diff review, including the per-step timing fix and latest integrated base.
- `node contracts/generate.mjs --check`, `node scripts/ci/lint.mjs`, and `git diff --check`: passed.
- TypeScript and Vitest could not start: their repository dependencies are absent.
- Playwright E2E could not start: the available runtime has no test command or repository test dependencies.
- The SQL/OAuth entry point could not start: `tsx`, Docker and PostgreSQL are absent.
- The environment initially had approximately 48 MB free; a sparse checkout was necessary. No dependency or lockfile was changed.

Self-review: round 1 reported seven blocking findings. Its two relay behavior findings have failing-before/passing-after regression tests; the approval contract and verification portion of the signature finding now has actual A18 vectors and transport-only rejection tests. Round 2 found the ordinary-prefix and native send-format bugs; both now have regression coverage, and all seven native action vectors pass. Round 3 found a batch-deadline bug: an SMS filled while valid must remain recorded even if a later ordinary step finishes after its deadline. That failing-before/passing-after regression now passes. Round 4 found two additional v1 compatibility regressions: completed v1 refusal/pause/stale receipts were misclassified as v2, and mixed legacy interruptions lost an applied/refused prefix before secure fill. Both have failing-before/passing-after tests at the signed-ingress and relay boundaries. The five remaining findings concern live persistence, waiting and payment lifecycle, settings RPCs, durable verified audit, and SQL fixture wiring as described below. Round 5 found that an ordinary refusal inside an otherwise valid v2 mixed batch was still rejected; a regression now covers that prefix before a wait, an audited action and a completed fill. The secure-fill terminal checks remain in place. Round 6 identified a longer-batch approval expiry issue and the valid-large-proof storage gap. Optional signed per-step timestamps now fix the first with a failing-before/passing-after regression. The capacity issue belongs to the pending separate evidence storage below. Round 7 reviewed `eff1841d0530232b84cf46ba96aa41573cd5ee4c` and confirmed six remaining blockers: queue/result persistence, waiting/payment completion, live settings, durable verified audit, valid large proof batches, and SQL fixture wiring. Those depend on the integration excluded by the current Scope. This is not a clean self-review.

### Status

Waiting for base: #1991

The existing database constraints and projections reject secure-fill receipts and passkey edits. An additive migration draft is prepared for `supabase/migrations/20261218023800_os_l28_browser_safety.sql`: separate v2 policy/audit ledgers, a browser-call metadata column, compatible RPC replacements, a private approval-key authority and exact passkey evidence retention. Existing CHECK constraints remain intact. SQL regression fixtures are present. The SQL harness must apply the existing account-deletion guard and OS-L40 enrollment migrations, then this add-on, and run the rule, audit and lifecycle fixtures after the baseline fixtures. The written SQL fixtures have not been executed here and do not establish live integration by themselves.

The migration path is absent from the task Scope. Authorization to include it and necessary signed-result integration has been requested; neither is yet in this PR. Finishing requires a nonterminal waiting action that can later report completion, a real handover/UPI-return receipt path, and durable owner audit at signed-result ingestion even if chat disconnects or Stop suppresses delivery. The latter needs a minimal hook in `supabase/functions/mcp/life-device-edge.ts`, also outside Scope, with verification logic kept in `browser-*.ts`. An unapplied integration proposal is being reviewed outside the PR. It includes independent signed ingress, bounded continuation and manual payment state, separate large-proof storage, a site/action/nonce-bound pre-effect authorization for the native host, durable audit and actual SQL fixture wiring. Its required native calls are explicit Core interfaces; phone adoption and end-to-end integration have not been verified. Four independent proposal reviews have run, with fixes and regression cases in progress. The fourth also found an unconditional saved-Block restriction in the committed Site Rules UI; that restriction is fixed with mounted Android/web regression cases. The mounted cases could not run locally because Vitest is absent; all 58 dependency-free MCP tests still pass. The proposal must be integrated and receive a fresh whole-diff review after the Scope decision. No Done claim is made for live persistence/queue integration, durable ingestion or SQL fixture wiring yet.

No Ready label or comment until integration is complete, fresh self-review has no blocking findings, and every base has merged.
