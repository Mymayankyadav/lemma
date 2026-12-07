## OS-L38 · Site access: request tool, list and Revoke on every device

Agent: chat-731846#p9m2

Continues PR #2033 on `task/OS-L38-site-access`. Before implementation,
`git fetch origin main && git merge origin/main` incorporated main
`32464459fb72d13ca19b1fb577f73ef7c11faf19`, including merged OS-F3 #1991.
No rebase or force push was used.

### Interfaces and feature gates

Built against lemma-browser B27 PR #24 at
`e66e81b4f2a2fc8a33f7c56556b9437b6a409561`, `specs/B27.md`, and its published
canonical vectors. `supabase/functions/mcp/browser-site-grant.ts` is the one
B27 adapter. It maps the eleven LF-terminated ASCII lines and the separate
approval domain to the enrolled rules and approval keys. Both signatures
must verify, and the grant must match its owner, phone, origin, session,
lifetime and installed defaults revision. A request result additionally binds
the queued request and issue time; a signed inventory can carry an older local
Drive approval without inventing an MCP request.

The screen remains inside OS-L19's existing default-off `life` feature
(`life` is already enabled by the beta defaults). The MCP tool uses the
existing default-off `LIFE_MCP_ENABLED` profile. This task adds no feature
flag, dependency, engine, phone approval sheet or web grant control.

A20's named bridge methods are isolated in
`src/features/security/rules/siteAccessPhone.ts`. Because A20's specification
names the methods without a payload shape, this PR declares these minimum
interfaces for its host adapter:

- `siteAccessList({expected_owner})` returns `{ok: true, owner_id, sites}`.
- `siteAccessRevoke({expected_owner, operation_id, target, revoked_from: 'phone'})`
  returns `{ok: true, owner_id}` after local handling. `target` is the generated
  grant-ID or installed-origin union.

A20 synchronizes its complete active store after enrollment/default changes,
local approval, restore, and session end:

1. Call first-party `life_site_access_sync({p_expected_owner, p_device})`.
   It returns `{command_id, version}` (or `{status: 'unavailable'}` when disabled).
2. Claim that command through `life_phone_command({p_device, p_command,
   p_expected_version})`. The existing private wake also delivers it.
3. Return the generated `SiteAccessListDeviceResult` for `site-access-list`:
   `{defaults_revision, installed: [{origin, level, since}], grants:
   [{origin, grant_id, level, duration, proof}]}`. Installed entries describe
   currently accessible installed origins; grants are the full active store.
4. Sign the exact result JSON with the existing A5 device frame and post
   `{result_json, signature_der_base64}` to `/functions/v1/mcp/life/device-result`.
   Inventory and revoke use the sessionless A5 protocol-1 envelope with
   `outcome: 'done'` and the site-access `payload`. MCP requests have a session
   and use protocol 2 with `result`.
   Every grant still needs the two B27 signatures. A missing active grant in
   a verified full snapshot tightens its mirror without deleting its audit proof.
   The server also checks when the grant was first mirrored: an older inventory
   cannot revoke a grant that reached Core after the inventory was requested.

The owner list and periodic sweep bootstrap enrollment and refresh stale
snapshots through the same command. No browser-supplied inventory can write the
mirror. The snapshot caps installed origins at 500 and grants at 100, below the
existing device-result payload bound. A20 must complete this sync for a new local
grant before returning it through its Settings bridge, so Core can revoke it.
A forced sync supersedes an outstanding inventory command. The owner list checks
active grants against the issuing phone's current keys and defaults revision,
while retaining pending revocations and signed audit rows.

The response owner must match. A local success does not clear Core's pending
revocation; the signed device result does. Android reads the Core mirror
before the native list, preserves Core's pending rows, and fences reads and
writes by the current authentication generation.

### What changed

The three v2 site-access schemas and their fixtures are registered in the
existing manifest. The existing generator produces TypeScript and Kotlin.
Public answers contain only the request ID, status, and the specified
result fields. Device results carry the signed grant proof separately and
cannot complete a request with `pending`. Exact origins exclude paths,
credentials, wildcards, noncanonical default ports and trailing newlines.
The reason limit is 280 Unicode code points. The list uses a source-tagged
union, so granted entries require a grant ID and a grantable level/duration.
The shared semantic validator additionally enforces unique origins and null
installed grant IDs; these property-level array rules are documented beside
the schema and tested at the gateway and native consumer boundaries.

`browser_request_site` uses OS-L18's command queue and returns `pending`
immediately. The same request ID is durable and idempotent; changed request
arguments are refused. Every invocation has an audit receipt. A terminal
answer can be read even while the same valid session is paused or handed over;
queuing a new request still requires an active session. It is retrieved by
repeating the request or through the session's next
`browser_read`, which keeps its normal browser response and appends the
public answer. The tool text tells the AI to ask only after “not on your
site list” and to use the owner's own words for the reason. An additive v2
contract definition carries `payload.site_refusal: {origin, reason}` on a v1
browser refusal or completed action batch. Its reason is exactly B27's
`notListed`, `neverAsk`, or `grantInvalid`; the signed relay preserves it for
the assistant alongside ordered per-step outcomes. Applied actions remain
in OS-L18's existing step audit for both complete and interrupted batches. The frozen
v1 schema and every existing v1 result shape remain accepted.

Six additive migrations add the owner-only grant mirror, private request,
revocation, per-phone delivery, signed inventory and audit records, and their
command functions. Browser roles
have no direct insert, update, delete or truncate privileges on
`life_site_grants`. Only the service gateway's verified phone-result
transaction can create its grant rows. The transaction rechecks the pinned
enrollment and signed claims before recording the answer and audit.

A browser revocation resets untrusted provenance settings to `app`, its own
tool name and summary. It only tightens: the matching grants get their
revocation time, or the installed origin gets site-level Block rules. The
phone receives a v2 `site-access-revoke` command through the existing queue.
For one origin with multiple active grant IDs, all are revoked and each
phone command must be acknowledged. Installed revokes reach every enrolled
Android phone and remain pending until the currently enrolled phones confirm.
Each phone's ordinary work is held until it applies its block. Deliveries bind
the exact enrolled device key; a retired key is recorded separately from a
signed acknowledgment, so removing a phone cannot leave the other phones or
the row stuck. A grant whose sole phone was already retired also settles
without inventing a delivery or signature. A newly enrolled key must receive
existing installed blocks. Pending retries retain operation IDs;
expired transport attempts can be renewed without loosening anything. A later
phone-approved restore makes the installed origin visible again, and a new
Revoke writes a new Block and queues a fresh operation.

The list has one row per site. Installed origins, levels and dates come from
verified phone snapshots, rather than editable Core group labels. Thus the
website and iPad can list and revoke sites that have no `life_sites` row.
Local phone grants use that same signed sync path even when no MCP request
preceded approval. Local session IDs use B27's bounded identifier grammar;
known Core sessions are also checked for expiry and phone ownership. Android
reads its native inventory and preserves the Core revocation state.

Settings → Connections and security → Site rules → Site access displays
origin, installed/granted source, level, duration, since and grant ID where
applicable. Revoke opens a confirmation sheet on web, iPad and Android. A
pending row shows “Revoking…” across reloads and remains until the signed
phone acknowledgment. There is no grant button. Site request, grant,
refusal and revocation events are included in the existing owner-only
What it saw projection without copying the request's reason text.

### Done-line evidence

| Requirement | Evidence |
| --- | --- |
| Request, revoke and list schemas, fixtures and generation | `tests/unit/contracts/osl1-contracts.test.ts` validates every manifest entry; `tests/unit/contracts/site-access.test.ts` validates device-message definitions and case coverage; `tests/mcp/life/site-access-contract.test.mjs` checks gateway/schema fixture parity and both generated languages. All 105 schema fixture cases passed the available Python Draft 2020-12 validator; the Node suite also rejects three semantic invalid-list cases. |
| Request relay, per-ID idempotency and answer delivery | `tests/mcp/life/site-access.test.mjs` exercises the real Life MCP profile and relay; `tests/mcp/life/site-access.sql` checks durable duplicate requests, mismatched arguments, scoped delivery and timeout. |
| Never-ask refusal | The signed never-ask test verifies the phone result and returns `refused` through the next browser read and the repeated request. |
| Phone-only signed grants | The MCP tests use real P-256 signatures for the device frame and both B27 domains, exercise both grant durations and levels, and reject tampered claims, missing or swapped signatures, wrong enrollment, duplicate nested JSON members and leaked proof fields. The signed inventory test verifies older local approvals, empty stores, wrong owners/phones, duplicate origins/IDs and signature substitution. The SQL fixture mirrors an installed origin without any Core seed and a local Drive grant without any MCP request, then revokes it from web and rejects resurrection. |
| RLS and direct-write denial | `tests/mcp/life/site-access.sql` checks the owner/other-owner/OAuth/anon boundaries and denied table and function privileges. |
| Provenance, tightening and confirmed revocation | The SQL fixture checks spoofed settings, idempotent pending revocations, installed Block rules, grant lifetime, multi-grant and two-phone revocation, partial/final signed acknowledgments, and revoke → passkey-backed restore → revoke, late inventory after new grants, retiring an unacknowledged phone without blocking the remaining phone, and retirement before the first grant revoke. Paused/handed-over receipts remain readable while new requests are refused. A real browser release retains both applied and refused step-audit entries alongside the site refusal. The signed refusal regression checks that its terminal answer commits without PL/pgSQL variable-name ambiguity. |
| Web and iPad list/revoke | `tests/e2e/life-site-access.spec.ts` checks displayed metadata, cancellation, the exact grant/origin targets, web/iPad provenance, reload persistence and removal only after phone confirmation. |
| Shared Android screen and bridge | `tests/unit/security/site-access.test.tsx` mounts the same editor with the real platform port and mocked native transport. It checks both bridge methods, confirmation, owner mismatch, stable-ID retry, pending state and delayed replies after an account change. |
| Existing behavior and default-off gates | The existing Life MCP profile, browser, device-result and Lookup suites pass alongside the new tests. Existing UI and gateway flag boundaries remain in place. |

### Validation in this workspace

Passed:

- `node --test tests/mcp/life/profile.test.mjs tests/mcp/life/device-result.test.mjs tests/mcp/life/browser.test.mjs tests/mcp/life/lookup.test.mjs tests/mcp/life/site-access.test.mjs tests/mcp/life/site-access-contract.test.mjs`: 59 tests.
- `node contracts/generate.mjs` and `node contracts/generate.mjs --check`.
- All 105 schema fixtures with Python's Draft 2020-12 JSON Schema validator,
  including public results, all three device command/result definitions, and
  browser site refusals. The Node suite also checks three invalid semantic lists.
- Available bundled Babel parser for the changed UI and UI test paths; an
  executable Node check of the real Android platform port and site-access
  adapter with synthetic native transport, owner mismatch and host rejection.
- The repository additive-migration guard with the five declared compatible
  function replacements; unique migration versions; Git whitespace checks.

Unavailable locally; CI's fast-gate runs these on the published head:

- `npm run typecheck`: `tsc` is not installed.
- Vitest contract, security screen and platform suites: `vitest` is not installed.
- `npm run e2e -- tests/e2e/life-site-access.spec.ts`: project Playwright/Vite
  dependencies are absent; the available standalone CLI has no test runner.
- `node tests/mcp/sql/life-mcp.mjs`: `tsx` is absent, as are Docker/PostgreSQL
  for the disposable SQL fixture and real OAuth integration.
- Full repository lint needs assets and workflow paths omitted from the sparse
  checkout. The available changed-file and migration checks pass.

The disk filled during the second self-review fixes. Those changes were
preserved through the repository connection and then reconciled into the local
checkout when the sandbox recovered. The available tests and source checks
above were rerun after the third-round fixes. No dependency installation was
attempted, and no test was deleted, skipped or weakened for this environment.
SQL and mounted UI suites are included but their local execution is not claimed.

### Completion

Nothing left to implement; no reported blocking finding remains open.
Three fresh independent reviews examined the whole diff. Findings fixed with
regressions: round 1 — 7; round 2 — 2; round 3 — 3. The last three fixes are
included and validated above. No fourth self-review was started, respecting
the requested cap. The PR body records the final validation and Ready head.

### Control-directed review repair · 7 December 2026

Continued the same branch from `e9770bcb5ca5f36bbd5c652887a7dc88ba76a1ad`
for review order `R-OS-L38-e9770bc-2`, following the Control note added to
`specs/OS-L38.md` at 14:02 UTC. All three requested repairs stay within the
updated Scope:

- Added `docs/v6/capability-registry/life_site_grants.json` in the existing N40
  version-1 format. All 17 columns have a classification and app, MCP, export
  and deletion policies. The inventory records owner-readable audit proof,
  its omission from list/MCP projections and portable export, and retention
  through revocation until account deletion. Migration and registry inventories
  now both contain 233 tables.
- Contextually typed the rule draft with `satisfies Omit<RuleChange, 'decision'>`
  so its scope remains the `permanent | session` union. The phone adapter now
  narrows an unknown Capacitor value by checking for an object and a callable
  `nativePromise` before dispatch, retaining the platform and owner checks.
  The new `site-access.test.tsx` regression refuses a function masquerading as
  that bridge; the pre-fix adapter accepts it.
- Gave the SQL fixture its own OAuth client/session and active Life client,
  with a standing 15-minute `life.browser` grant. It still uses the enrolled
  security-fixture phone and both real Drive approval steps. All SQL following
  fixture setup, including every existing assertion, is unchanged. The earlier
  Lookup fixture's exhausted client budget no longer belongs to this fixture.

Validation for this repair:

- The unchanged N40 migration scanner, inventory loader and all eight coverage
  cases passed using Node 24 type stripping and Node assertion equivalents for
  the unavailable Vitest runner. Before the new entry, the same checks reported
  233 tables versus 232 entries and the missing `life_site_grants` inventory;
  after it, they verified 233/233 and all 17 columns.
- The 59 focused Life profile, device-result, browser, Lookup, site-access and
  site-access contract tests passed with Node's test runner; none were skipped.
- `node scripts/ci/lint.mjs` passed for 3,202 files after materializing the
  required test, workflow and asset paths. Contract generation check and Git
  whitespace checks passed.
- Direct execution of the real phone adapter and platform port passed valid
  transport/receiver binding, exact arguments, absent/legacy/malformed bridge,
  owner mismatch, native rejection and disallowed-origin checks. The malformed
  function regression fails on the old adapter and passes on the repair.
- The SQL fixture setup was traced against the preceding Lookup fixture;
  its post-setup SQL and all assertions remain byte-for-byte unchanged.

The requested normal commands were attempted but cannot complete in this
workspace: `npm run typecheck` and the Playwright production build stop at
missing `tsc`; Vitest coverage and mounted UI suites stop at missing `vitest`;
the whole `node tests/mcp/sql/life-mcp.mjs` suite stops at missing `tsx`, and
the required Docker/PostgreSQL runtime is absent; the web/iPad
`tests/e2e/life-site-access.spec.ts` run cannot load `@playwright/test` or the
project's Vite dependencies. These are not claimed as local passes. The disk
has less than 200 MB free, so no dependency installation was attempted, in
accordance with BUILDER.md's environment-limit instruction. CI fast-gate must
run the unavailable suites on the published head.

Nothing left in the three requested code repairs. The previous three-round
self-review record is retained; no fourth whole-diff review was started.
The `ready` label is retained and Ready is reposted for the new head. No main
merge or S0 #2035 changes were made; the merge freeze belongs to Control.
