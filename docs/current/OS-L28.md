## OS-L28 · Browser use v2 in core

Agent: `chat-472579#s66p`.

Stacked on OS-F3 #1991 (`task/OS-F3-life-mcp`, starting head `c7e6f817a2b3894122441a5f6cf883591724b2d4`).

### Implementation

- Additive v2 step and result contracts define `secure_fill {ref, kind}` for code/password and `passkey_required`, `code_waiting`, `your_turn_payment`, `filled`, `declined`, and `expired`. Closed schemas prohibit caller-supplied or returned secret values. Existing v1 contracts stay unchanged.
- The relay carries the exact secure-fill step inside the existing signed action envelope. It validates step indices, fill kinds, completion, canonical origins and audit events before releasing a result. Chat receives step indices and statuses; audit metadata remains owner-only.
- Browser safety shows four permission levels, fixed UPI hand-over, SMS and password switches, and password sites. Risky rules offer Passkey/Block. Re-enabling uses the existing phone-signed path.
- What it saw recognizes code filled, password filled, approved with passkey, and paid in your UPI app (you), using fixed labels, validated origins and timestamps.
- Existing `life` gating remains default off and enabled by Beta testing. No dependency or phone implementation was added.

### Verification

| Requirement | Evidence |
| --- | --- |
| Additive requests, six statuses, no secret values | `tests/mcp/life/browser-contracts.test.mjs`, expanded Vitest contracts, generated TypeScript drift check |
| Drive-only relay and signed result validation | `browser.test.mjs`, `profile.test.mjs`, `device-result.test.mjs`; actual queue-mode denial cases in `browser-safety.sql` |
| Four levels, settings, password sites and fixed payment | `tests/unit/security/browser-safety.test.tsx`; persisted defaults/settings in `browser-safety-rules.sql` |
| Passkey/Block and phone-only loosening | `tests/mcp/life/browser-safety-policy.test.mjs`, UI tests and SQL policy fixture |
| Four redacted timeline events with site and time | UI timeline test, signed-ingress tests and SQL audit cases |
| Default-off feature exposure | Existing `flags.life` gate and expanded `tests/e2e/life-security.spec.ts` |

Tests run after merging OS-F3 `6959f45f0a2b2837140c32ec98d59d15f7d2db7b` (which includes the merged OS-F1 and current main):

- `node --test tests/mcp/life/*.test.mjs`: 37 passed.
- `node contracts/generate.mjs --check`, `node scripts/ci/lint.mjs`, and `git diff --check`: passed.
- TypeScript and Vitest could not start: their repository dependencies are absent.
- Playwright E2E could not start: the available runtime has no test command or repository test dependencies.
- The SQL/OAuth entry point could not start: `tsx`, Docker and PostgreSQL are absent.
- The environment initially had approximately 48 MB free; a sparse checkout was necessary. No dependency or lockfile was changed.

Self-review: pending fresh whole-diff review.

### Status

Waiting for base: #1991

The existing database constraints and projections reject secure-fill receipts and passkey edits. A complete additive migration is drafted for `supabase/migrations/20261218023800_os_l28_browser_safety.sql`: separate v2 policy/audit ledgers, a browser-call metadata column, and compatible RPC replacements. Existing CHECK constraints remain intact. SQL regression fixtures are present.

The migration path is absent from the task Scope. Authorization to include it has been requested; it is not yet in this PR. Live persistence/queue integration and SQL fixture wiring remain blocked on that scope decision. No Done claim is made for those live paths yet.

No Ready label or comment until integration is complete, fresh self-review has no blocking findings, and every base has merged.
