## OS-L66 · Private Companion

### Part A · Private uploads and Claude's read

Signed private ingress added: closed envelope and payload checks, same exact-byte P256 verification and authority, isolated `private_companion_put`/`private_companion_close` calls, JPEG validation without Storage, and refusal on missing or failed RPC. Private wire carries a signed `tab_ref`, `sent_at`, and optional `site_domain`; image metadata has no `blob`. Tests in `tests/mcp/life/cobrowse-private.test.mjs` exercise signed messages/captures/close, negative cases, and legacy messages; not run. Private read routing and strict release receipts added for turn/capture/list, with the live-only warning and validated JPEG returned as MCP content; a disjoint hand-off code prefix avoids ambiguity with existing durable code generation. Existing durable read test setup now asserts the extra routing probe and retains all legacy assertions. The SQL implementation is present in Part B. Continuation (chat-220616#0iev): the live turn stores the server-classified Personal/Private capture references in signed order. The claimed turn returns an opaque timestamp-shaped `since` cursor in a reserved future range; use that cursor for the first page and the returned cursor for subsequent pages. Four slots per page advance by original ordinal, including a `gone: true` slot for an expired or closed capture. Private slots are read only from the live table. A direct missing Private capture returns refused/gone, not a legacy read. A mixed-turn Personal capture can use the existing Storage image path only after its live-turn authorization, rechecked before release. Missing Private RPCs fail closed. Ordinary Personal operations retain their explicitly routed legacy path. Added Node receipt/routing tests and pgTAP mixed pages, Personal/Private page boundary and expiry-between-pages cases; done, unverified.

### Part B · The store, the sweep and the contract

Added the unlogged items and close-barrier tables, restricted service-role RPCs, owner/generation/device/attachment checks, audit metadata, minute sweep, and synchronous Stop/grant-revoke triggers. Added the v2 schema, manifest and Ajv fixtures. Optional wire fields use omission (converted to SQL null) because the existing generator cannot represent nullable integer bounds; no generated file was hand-edited. Continuation: restored explicit browser write revocations and REVOKE ALL on all three new tables in the undeployed migration (timestamp 20261223214507 unchanged). Effective ACL pgTAP assertions cover the live items, close barrier and audit tables. All retain RLS and no policies; service access is through security-definer functions. The audit-domain SQL module contains a single conservative suffix table, picks the longest recognized suffix and records only one registrable label plus that suffix; unknown, malformed, missing or suffix-only inputs record literal `omitted`. Tests cover known single-label and two-label suffixes and omitted cases. Design 5 is done, unverified; this is intentionally not a complete public-suffix resolver. Database and contract tests cannot be run from this connector.


Added `supabase/tests/os_l66_private_companion.sql` pgTAP assertions using synthetic Life owner fixtures for the store ACLs, wrong owner/generation, hand-off claim and read, tab close, sweep, Stop and redacted audit. The file now has 47 pgTAP assertions. Neither this test nor the Node/Ajv tests have been executed. Control must arrange the disposable fixture environment, check the transactional expiry/revocation/close paths and actual grants, regenerate the contracts, run type checking and the affected tests, and verify CI. MAX-OPEN-PRS remains Control's responsibility. Review the optional-field wire choice with B51/A39 and deployment backup/logging configuration: PostgreSQL unlogged is not a guarantee of physical memory-only storage. All Done lines are implemented, unverified.

### Rework on PR #2181 · Agent chat-583104#q7m2

- Design 2: browser write revocations follow each new CREATE TABLE, and REVOKE ALL applies on all three; pgTAP checks effective table privileges.
- Design 5: successful claimed capture pages, including empty turns, write a page-level categorical audit; pgTAP verifies exactly one new audit for the zero-capture case.
- B1: ordinary attached lists merge authorized Personal captures with live Private items in chronological pages. Only explicit future-range cursors select claimed turns. A 52-item SQL regression crosses the 50-item page boundary; Node covers fallback on later Personal-only pages.
- Design 4: pgTAP checks synchronous grant-revocation deletion of every tab in the linked session, preserving unrelated items.
- Tests: the new regressions and retained earlier assertions are present. Local checkout unavailable (GitHub DNS resolution failed); npm ci, Node, Vitest and disposable PostgreSQL/pgTAP could not run here. CI on the pushed head is the executable verification gate. Nothing left in the specified implementation findings.

- CI follow-up: the first SQL fast-gate run also exposed an unrelated N94 parity fixture race: the queue's current item need not be its newly inserted card. The parity regression now selects and versions the actual current pending item while retaining the same replay/undo checks; the OS-L66 synthetic Personal rows now retain a valid `tab_ref` in their wire shape.

### Verification and permanent SQL coverage — chat-414486#ixrs

The signed ingress, live-only routing, Personal fallback and mixed-page reads passed 36 Node co-browse tests. The two Vitest contract tests passed. Generating the contracts again left the generated index unchanged, and TypeScript and the contract drift check passed.

A fresh PostgreSQL 17.11 instance with pgTAP and synthetic Life owners applied all 326 branch migrations and passed all 63 assertions in `supabase/tests/os_l66_private_companion.sql`. The empty-page audit assertion now counts the audit rows independently of the saved baseline. The claimed hand-off closes explicitly before the ordinary attached list starts, and Stop begins with a separate live tab. Added assertions verify both preconditions. The retained assertions check table privileges, mixed Personal and Private pages, empty-page audit, expiration, close, Stop and immediate sibling-tab cleanup on grant revocation.

The SQL CI gate discovers `tests/mcp/sql/os-l66-private-companion.mjs`. It applies the full migration chain in a disposable PostgreSQL 17 container and checks the plan and every numbered assertion, rejecting skipped or failed tests. Local verification exercised the same fixtures and result checks using native PostgreSQL. Docker itself is unavailable here, so CI verifies container setup. Nothing remains in the four requested rework findings. Control still owns deployment logging and backup review and cross-device verification.

### Rework R-OS-L66-96358ab-1 and -2

An ordinary list can enter the merged route when its first Private capture is beyond the current page. A full Personal page now records the grant and scope returned together by `cobrowse_list_grant`. A page that actually returns a Private item continues to use its verified `life.browser` grant. The per-item authorization and page cursor checks are unchanged.

The regression places 51 Personal captures under a `life.watch` attachment before a live Private capture from a separate `life.browser` handoff. It checks both returned pages and joins the exact request keys to `life_grant_uses` and `mcp_call_details` for both receipts. Against the prior migration only assertion 40 failed. The updated migration passed all 67 assertions after all 326 migrations on disposable PostgreSQL 17.11 with pgTAP. The CI runner now requires all 67. The fixture uses one statement timestamp for each synthetic approval and its creation time to avoid a sub-millisecond ordering race.

The clean package install, 36 co-browse Node tests, 2 contract Vitest tests, SQL runner syntax check, generated contract comparison and TypeScript build passed locally. The deployed logging and backup checks remain with Control.


### Merge main after OS-L63

The completed OS-L63 task reached main as 6b44e71e438e0458c60c2e194b6f02a45f5526f7. This continuation merges that main commit into the reviewed Private Companion work with a true merge. The manifest retains both Drive task and Private Companion schemas, and the generated TypeScript includes both sets of types. The N94 parity conflict retains the real queued card assertion, verifies that the first pending item matches the resumed run position, advances its actual card version, and keeps the original receipt, replay and undo assertions. No task migration or runtime behavior changed while resolving the shared files.

Independent validation of the merged source passed a clean package install,
contract regeneration with no drift, TypeScript, 54 Node checks and three
contract Vitest checks. Disposable PostgreSQL 17.11 replayed all 329 migrations
and passed 67 Private Companion assertions plus the 47 task, 65 workspace and
12 account-deletion assertions inherited from OS-L63. The actual N94 parity
runner passed all 42 resource families. Two independent merge reviews found no
blocking finding. Current-head CI is required again after this merge.
