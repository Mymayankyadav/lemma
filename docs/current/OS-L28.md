## OS-L28 · Browser use v2 in core

Agents: `chat-472579#s66p` (contracts, relay, UI), `chat-583027#v4nq` (migration, durable ingestion, SQL wiring, continuation).

Stacked on OS-F3 #1991 (`task/OS-F3-life-mcp`). Base heads were merged in, never rebased.

### What exists now

- **Contracts (additive).** `contracts/v2/browser-step.schema.json` adds the step `secure_fill {ref, kind: code | password}`; `contracts/v2/browser-step-result.schema.json` adds the step statuses `passkey_required`, `code_waiting`, `your_turn_payment`, `filled`, `declined`, `expired` and owner audit events. Closed schemas have no field that can carry a code, password or other value. v1 contracts are unchanged.
- **MCP.** `browser_act` accepts `secure_fill` and its description explains each status in one sentence (`supabase/functions/mcp/browser-tools.ts`). The relay sends it only into a Drive session; Watch and Lookup are refused before polling. Chat receives step indices and statuses only (`browser-relay.ts`, `browser-wire.ts`). Each filled step needs its own A18/B25 passkey proof, verified against the queued phone's approval key (`browser-approval.ts`).
- **Migration `supabase/migrations/20261218031300_os_l28_browser_safety.sql` (additive).** New private tables: `lemma_life.browser_v2_policy_edits` (Passkey and Block for order, send, account.create, account.change, delete and the two fill kinds), `lemma_life.browser_call_steps` (step kinds of a batch with a secure fill) and `lemma_life.mcp_browser_safety_receipts` (owner journal: v2 statuses, the four events with site and time, and each exact per-use proof with its public key; a proof is accepted once). Browsers cannot write them (all privileges revoked from anon, authenticated and service_role). Existing CHECK constraints and rows are untouched. Compatible replacements keep their signatures: `rule_decision_rank`, `rule_override`, `rule_choice`, `rule_site_origins`, `track_rule_group_membership`, `save_rule_edit`, `life_site_rules_snapshot`, `life_browser_begin`, `life_browser_release`, `life_security_audit`, `purge_mcp_step_receipts`. New functions: `life_browser_approval_authority`, `life_browser_record_safety` (service role only) and private helpers.
- **Persistence.** Browser safety switches are rules on the reserved group `_browser_safety`; both default on. Turning one off is an unsigned tightening and cancels queued or claimed fills of that kind; turning it on needs the phone-signed proof (I3). `life_browser_begin` refuses a fill whose kind is off. `life_browser_release` refuses (without details) a result whose kind was turned off after enqueue, a proof from another phone or enrollment, or a replayed proof, and still keeps completed fills in the owner journal.
- **Durable ingestion.** `life-device-edge.ts` calls `recordSafetyAudit` after a signed result is stored: it verifies each approval signature, then `life_browser_record_safety` journals the stored result's events. The owner sees fills, passkey approvals and UPI payments in What it saw even when the chat never receives the reply, as long as the phone posts the result while its command is still live (before the chat call is released or the command is cancelled). A failed approval-key lookup or journal write returns 503 so the phone resends the same signed result (both writes are idempotent).
- **Security centre.** Settings › Browser safety (`src/features/security/BrowserSafety.tsx`): the four levels with Passkey, Pay in your UPI app (fixed and explained), SMS codes and password fill switches (default on) with the password sites list. Site rules offer Passkey and Block for order, send, account and delete. What it saw shows "Code filled", "Password filled", "Approved with passkey" and "Paid in your UPI app (you)" with site and time, never a value.
- **Flag.** Everything stays behind the existing `life` flag (default off, on in Beta testing).

### Verification

| Done line | Evidence |
| --- | --- |
| Additive contracts, six statuses, no value returned | `tests/mcp/life/browser-contracts.test.mjs`, `tests/unit/contracts/osl1-contracts.test.ts`, `node contracts/generate.mjs --check` |
| `browser_act` in Drive only, description per status | `tests/mcp/life/browser.test.mjs` (secure fill refused in Watch and Lookup; results carry no value), `tests/mcp/sql/os-l28-browser-safety.sql` (Watch denied, Lookup expired, nothing queued) |
| Browser safety settings | `tests/unit/security/browser-safety.test.tsx`; persisted defaults and switches in `tests/mcp/sql/os-l28-browser-safety-rules.sql` |
| Passkey and Block in the site rules editor; loosening needs the phone | `tests/unit/security/site-rules.test.tsx`, `tests/mcp/life/browser-safety-policy.test.mjs`, rules SQL fixture (unsigned re-enable refused, signed one accepted and not replayable) |
| What it saw lists the four events with site and time | `tests/unit/security/browser-safety.test.tsx` timeline cases; SQL audit cases (events expose only date, site and fixed labels) |
| Durable owner audit at ingestion | `tests/mcp/life/browser-safety-audit.test.mjs` |
| Migration applies in the full chain | `tests/mcp/sql/n196-agenda.mjs` against a local PostgreSQL 16 (applies every migration in order) |

The SQL fixtures run from `tests/mcp/sql/life-mcp.mjs` after OS-L40's approval-key migration; the existing `rules.sql` and `browser.sql` fixtures run again after OS-L28 to cover the replaced functions.

### Known limits (Notes for Control)

- A waiting status (`passkey_required`, `code_waiting`, `your_turn_payment`) ends that call. The phone reports `filled` or `applied` with its event only within the command's lifetime (at most 25 seconds); after that the chat asks again. A payment finished in the UPI app after a `your_turn_payment` reply has no signed event in the v2 contract, so it is not journalled.
- A result posted after the chat call was released (timeout, disconnect) or after a switch-off cancelled a claimed command is rejected (409) as in v1, so a fill the phone performed just before that has no audit entry. What the phone does with a cancelled command is phone scope.
- Core enforces the global switches. The per-site password list is saved and shown; the phone enforces it at fill time (phone code is out of scope).
- When release refuses a result (proof from another phone, replayed proof, or a kind turned off after enqueue), the step status the phone reported is still kept in the owner journal; no event or proof row is written for it.
- A result whose payload exceeds the existing 384 KiB result store (for example five large send previews with proofs) is rejected at ingestion, as in v1.

Nothing else left.
