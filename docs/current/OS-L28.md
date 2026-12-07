## OS-L28 · Browser use v2 in core

In a supervised Drive session, `browser_act` can ask the phone to fill an SMS code or a saved password. Chat supplies the current field reference and fill kind. It receives indexed step statuses. Codes, passwords and approval details stay out of the response.

The additive v2 contracts define `secure_fill`, `passkey_required`, `code_waiting`, `your_turn_payment`, `filled`, `declined` and `expired`. The tool description explains each term. The relay resolves the reference through the current snapshot and checks the command, signed result and release against the same Drive session. Existing Watch, Lookup and v1 callers retain their OS-F3 contracts.

### Owner controls and activity

- **Settings › Connections and security › Browser safety** shows the four permission levels, the fixed UPI handover and the SMS and password switches. Both switches default on. The password list exposes each site's setting. The existing `life` flag gates the entry and its bookmarked route.
- **Site rules** offers Passkey or Block for orders, sending, account creation, account changes and deletion. An owner can tighten a rule on the web. Loosening requires the enrolled phone's signed edit for the exact target and scope. The browser checks the owner's receipt when an acknowledgement is lost.
- **What it saw** shows “Code filled”, “Password filled”, “Approved with passkey” and “Paid in your UPI app (you)” with the site and event time. The owner starts the payment in the UPI app. Only the phone's signed confirmation of payment creates a paid entry. A handover or cancellation creates none, and settlement cannot resume Drive.

### Persistence and the signed phone result

`20261218031300_os_l28_browser_safety.sql` adds five private tables for rule edits, secure-fill batches, owner receipts, in-progress owner decisions and payment handovers. It preserves existing rows and CHECK constraints. The new tables explicitly revoke browser writes, including `TRUNCATE`. The migration extends the existing rule, browser, audit and retention functions with compatible signatures.

The result endpoint verifies the phone's signature over the exact received bytes. Each completed fill also requires an independently verified per-use approval from the enrolled phone. Core stores the result and owner evidence in one transaction, retaining digests and signature evidence without the raw approval frame or its review text. Turning off a fill kind cancels outstanding fills of that kind. Release rechecks policy before returning any step status to the caller.

Core checks the flat B23 secure-fill frame and the B25 review frame against the queued native field, Drive session and command time. The Android policy snapshot keeps older Watch and Drive readers on their seven supported action classes. V2 policy readers can read the effective choice and its exact scope.

A signed `code_waiting` or `passkey_required` records progress on the phone's existing claim. The chat stops polling after 20 seconds. A claimed action can still receive a signed owner decision within its remaining authority, up to two minutes for a passkey or five minutes for SMS. A timed-out ordinary action without signed progress can still report a safety result until a replacement action cancels its claim. `browser_read next` returns the original step statuses once. The phone cannot claim that action again. Stop, session expiry, grant revocation and device replacement close the window.

The initial signed `your_turn_payment` status identifies the handover. If it arrives after the chat call finishes, `browser_read next` can return it once while the owner has control. A second signed receipt can settle the handover. The original owner, phone key, live Drive attachment, command and step must still match. Retries cannot duplicate the paid entry or change a cancellation into a payment.

### Verification

| Requirement | Evidence in this PR |
| --- | --- |
| Additive contracts, closed inputs and six value-free statuses | `contracts/v2/browser-step*.fixtures.json`, `tests/mcp/life/browser-contracts.test.mjs`, `tests/unit/contracts/osl1-contracts.test.ts`, `node contracts/generate.mjs --check` |
| Drive-only dispatch, status descriptions and value-free release | `tests/mcp/life/profile.test.mjs`, `tests/mcp/life/browser.test.mjs` and the Watch, Lookup and Drive cases in `tests/mcp/sql/os-l28-browser-safety.sql` |
| Per-use proof, signed owner result, redaction and retry | `tests/mcp/life/browser-approval.test.mjs`, `tests/mcp/life/browser-safety-audit.test.mjs`, `tests/mcp/life/device-result.test.mjs` |
| Four levels, switches, password sites and fixed UPI policy | `tests/unit/security/browser-safety.test.tsx`, `tests/e2e/life-security.spec.ts`, `tests/mcp/sql/os-l28-browser-safety-rules.sql` |
| Site Passkey/Block and phone-only loosening | `tests/unit/security/site-rules.test.tsx`, `tests/mcp/life/browser-safety-policy.test.mjs`, rules SQL fixture and the Chromium settings test |
| Waiting and terminal results across the chat deadline, retries, purge and Stop | `tests/mcp/sql/os-l28-browser-safety.sql` and the late-result projection in `tests/mcp/life/browser.test.mjs` |
| Owner-only activity with site and time, including a later UPI confirmation | Timeline cases in `tests/unit/security/browser-safety.test.tsx`, signed payment tests in `tests/mcp/life/browser-safety-audit.test.mjs` and PostgreSQL cases in `tests/mcp/sql/os-l28-browser-safety.sql` |
| Migration compatibility | `node tests/mcp/sql/life-mcp.mjs` runs the OS-F3 and OS-L28 fixtures on PostgreSQL 17. `node tests/mcp/sql/n196-agenda.mjs` applies the migration chain. |

OS-F3 (#1991) was merged into this PR in `2531f1d9`, based on main `32464459`. The Core implementation uses the phone interfaces specified by B22–B26 and A18–A19. Hardware behavior belongs to those companion tasks.

### Companion dependency

The installed A9 Android rule signer accepts seven legacy actions. It cannot sign an edit enabling SMS, password fill or a v2 site rule. Core displays this limitation and keeps the saved block in force. A handset update must sign the exact v2 action and Passkey decision with its enrolled rules key before an owner can re-enable it. The legacy-reader regression and compatible-signer regression both run in `tests/unit/security/browser-safety.test.tsx`.
