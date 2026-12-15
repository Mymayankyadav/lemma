## OS-L62 integration · chat-449707#js9r

This section supersedes the pre-integration hand-offs below. Main, Part A and Part B joined through merge commits. The two parts' original heads remain in history.

| Done item | Integrated result |
| --- | --- |
| A1 | Step and snapshot v3 schemas, valid and invalid fixtures, generated TypeScript. Runtime checks the aggregate 8,000 character text budget and the target kind rules. The actual A36 JVM last-page fixture covers tri-state controls. |
| A2–3 | New shapes and ladder descriptions appear in a paged Life catalogue. Existing clients retain the old catalogue without the Life flag. Both pages keep the current byte cap. |
| A4 | The shared queue uses non-sensitive drive_protocol and drive_kind markers. Only the service can read the arguments. Claim reconstructs the v3 command. Signed results keep command, device and session binding. Snapshot aliases remain live across pages of the same snapshot. Existing secure fills keep their original proof checks. Control's 15 Dec clarification keeps secure_fill alone on the legacy proof, wait and audited release path. Admission explains how to send it separately. The service-only v3 SQL path also rejects secure fills. The legacy internal RPC keeps its earlier proof and release behavior for compatibility with pending receipts and OS-L28. |
| A5 | The relay maps every queued kind through receiptFamily before SQL records a batch. SQL exposes the device kind on the phone and the six existing families on receipts. |
| A6–7 | Signed unsupported_step shows the phone update hint. Existing v1 snapshots and legacy actions retain their original wire shape. |
| B1–2 | Closed screenshot metadata and bounded JPEG checks precede a no-overwrite upload under browser-screens in owner-captures. The device signature covers the exact JSON including image_base64. Only the metadata, digest and signature cross the SQL result boundary. |
| B3 | The relay downloads the bound image before the final grant and attachment check. MCP receives untrusted text and an image only after release. Image labels keep the painted number. Only live refs from the same tab receive chat aliases. |
| B4 | A service-only recorder stores safe arguments after the batch receipt. SQL validates fields and screenshot identity. Origins exclude paths and query strings. Release erases the transient map and arguments. The hourly cleanup worker covers browser images older than 24 hours while preserving capture cleanup. |
| B5 | Authenticated first-party owners can enrich their receipt IDs and sign matching screenshots. The thumbnail opens the full image in either appearance. |

The v3 relay and queue budget 20 seconds for dispatch and the result, plus each wait's explicit duration and up to eight seconds of settling per step. Five maximum waits therefore have an 85-second ceiling. Stop, grant expiry, session expiry, attachment, OAuth and owner supervision still apply. The legacy relay deadlines stay unchanged.

Local verification included npm ci from cache, contracts:gen, the app build typecheck, strict targeted edge typechecking, the contract and security Vitest suites, Node Life tests with the full migration chain, and PostgreSQL 17 pgTAP. The queue tests exercise a real claim, poll, release, stale points, aliases, both cleanup prefixes and Storage row policies for two authenticated owners. Screenshots use synthetic JPEG fixtures. No production data or device deployment was used.

Waiting for base: lemma-android A36

The Canary phone integration and reviewer sign-off remain external checks.

---

## OS-L62 · Drive any website: the MCP side

Each part replaces "Not started." under its own heading with its hand-off (specs/OS-L62.md, specs/B48.md § How each part is built). Control adds the integration notes at the end.

## Part A · Wire v3: tools, translation, validation

Agent: chat-684219#q7mv  
Base: `5f816c7025bfdb051bd7332f3da9c0661d320565`  
Implementation head: `cb6bed94cfaa5316dd37f2c77f57667cea1c2675` (the following documentation-only commit is the hand-off head).

Built: v3 step/batch and snapshot JSON schemas with fixtures and manifest entries; pure step translation, bounded validation and receipt-family mapping; new read/act tool shapes and ladder descriptions; v3 protocol-selection marker for the supervised queue, command/result validation, exact release binding and unsupported-step update hint. The original legacy translation and receipt paths remain in place. The v3 path refuses mixed secure-fill batches rather than accepting them without their existing approval-proof semantics.

Tests added: `tests/mcp/life/browser-v3.test.mjs` covers all Claude/device shapes, bounds, point batch order, legacy protocol, paged reads, snapshot caps and session binding, result fields and handoff, receipt families, unsupported-step release and downgrade refusal. Added valid/invalid contract fixtures. Tests, contract generation, typecheck, lint and device checks were **not run** (connector-only environment). Static inspection only; do not merge or deploy this as a completed v3 feature.

| Done | Status | Evidence / remaining work |
|---|---|---|
| 1. v3 schemas, batch rules, fixtures | not done | Both schemas and manifest entries committed; per-step/batch fixtures and snapshot cap fixtures added. Aggregate text budget and field/choice semantics are checked in runtime validation rather than expressible by the current generator's schema subset. Generator rejects v3 manifest extensions and additional schema keywords; Control must extend it and verify all fixtures/caps. |
| 2. Read/act tool shapes | done, unverified | All new shapes added; existing view and secure-fill shapes retained. Admission rejects invalid batch ordering via translation. Discovery size and compatibility need checking. |
| 3. Tool descriptions and ladder | done, unverified | Required sentences included, including untrusted content and owner's turn. |
| 4. Translation, protocol and result validation | not done | Translation and validators committed; old calls keep old argument shape. The queue currently creates protocol 1 commands and resolves refs using v1 assumptions. The v3 marker needs queue support; v3 result approval/audit and mixed secure-fill compatibility remain blocked. |
| 5. Receipt family mapping | not done | Pure `receiptFamily` covers every kind, tested in source; actual `step_kind`/`step_kinds` writes are in SQL outside Part A ownership and still need mapping at the recording boundary. |
| 6. Unsupported-step update message | done, unverified | Exact text emitted as an update hint on a verified v3 refusal, or message on a verified done receipt; relay mock test added. Live queue support still required. |
| 7. Legacy snapshots | done, unverified | v1 validation and ordinary snapshot args retained; regression assertion added. |

**Needs**
- Control: extend contract generation and fixture validation to accept v3 and its batch constraints/key vocabulary; regenerate `src/contracts/index.ts` only in Control. Existing `contracts/generate.mjs` allows at most the v2 extension and only v1/v2 schema paths.
- Control: additive SQL changes to the supervised begin/claim/poll/result/release paths, including extracting the `p_args.protocol_version` marker into the command envelope, mapping receipt families without substituting device kinds, maintaining snapshot ref bindings until document changes, pagination, screenshot freshness/size binding and preserving grants, approvals, request gate, budgets, signature/audit and owner handover semantics. Existing `life_browser_begin` and poll hard-code v1 and derive step kinds directly; do not bypass them. Confirm v3 result release can retain the validated payload (or explicitly bind any safe projection) and sign/verify proof-bearing v3 receipts before allowing secure-fill mixes. No SQL or generated file changed here.
- Part B/Control: screenshot result storage and image reply, detail recording RPC, and permit screenshot image output in `life-profile.ts` (currently only capture allows images). No detail recording call added without the function contract. Confirm new actions pass the device classifier, site rules and screenshot freshness checks before enabling discovery/dispatch.
- Run generation, typecheck, lint, all contract fixtures and `tests/mcp/life/browser*.test.mjs` plus the existing discovery/authorization and SQL tests. Existing discovery has an 8,000-byte response limit; do not raise it, compact without weakening bounds. No test threshold, dependency, migration, base branch, PR, label or comment changed. No complete caller/diff review or execution was possible in this session.

**Questions**
- Confirm the version-marker queue interface and exact v3 approval/result projection with Control/A36; keep refusing unproved secure-fill mixes until it is defined.
- The spec provides no title/viewport numeric caps beyond screenshot bounds; the new snapshot schema uses a 500-character title and signed-32-bit viewport/paging integers, with URL and tab checks. Confirm these against A36.
- Confirm how the signed snapshot's target refs are projected by the queue and whether result page metadata is always required; the relay currently requires exact audited v3 release payload, failing closed on a mismatch.

## Part B · Screenshots and the audit

Agent: chat-684219#k7p3

Base: `5f816c7025bfdb051bd7332f3da9c0661d320565`. Implementation head before this hand-off: `d4e2f9dc2bf3c9ed7bebb14117ed1e0d5c97cfc2` (the hand-off commit follows it).

Built: closed v3 screenshot schema and manifest entry; bounded JPEG validation, deterministic owner/session/command storage paths, no-overwrite upload with exact-byte idempotence, and a metadata/image read projection. Additive step-detail table with first-party-owner RLS, service-only recorder, field-specific validation and a guarded call after a verified successful v3 act release. URL details deliberately retain origins only, not paths, queries or credentials. Owner-only audit enrichment RPC and Storage read policy bind screenshot paths to completed audited requests. What It Saw renders exact safe labels, a short-lived signed thumbnail and an expanded image in the existing protected screen, with a v12 styling branch.

Tests added (none run; connector-only session, no build/test/device):
- `tests/mcp/life/browser-screenshot.test.mjs`: helper JPEG/metadata/size validation, invalid payloads, storage and conflicting retries, read projection.
- `supabase/tests/os_l62_browser_step_details.sql`: pgTAP privilege, owner isolation, OAuth denial and typed-text rejection.
- `tests/unit/security/what-it-saw-v3.test.tsx`: exact labels and signed thumbnail expansion in both looks.

| Done line | Status | Evidence / gap |
|---|---|---|
| 1. Screenshot result schema | done, unverified | Schema and manifest entry committed. Base generator rejects v3 and decimal scale; Control must extend generator and add the fixture referenced by manifest. |
| 2. Signed device edge acceptance and upload | not done | Strict validation/storage helpers exist; signed edge integration and queue authority still needed. Existing live edge remains unchanged and refuses unsupported commands. |
| 3. Screenshot relay and MCP content | not done | Image read projection helper exists; audited live relay, reauthorization after download, and MCP image allowlist remain outstanding. |
| 4. Step detail migration and recording | not done | Additive table, RLS, service-only function, guarded successful-v3-act call and pgTAP tests committed. Non-successful release details, authoritative screenshot-path association (relay currently passes null), integrated v3 queue and database verification remain. |
| 5. What It Saw exact labels and thumbnail | done, unverified | UI, first-party owner audit enrichment, receipt-bound Storage policy and UI tests committed. Live screenshot flow depends on lines 2–3 and integrated verification. |

Needs: Control must reconcile the manifest v3 extension with Part A and extend `contracts/generate.mjs` (base only supports v1/v2 and integer fields), supply screenshot manifest fixtures and regenerate types. Base SQL `life_browser_begin` allows only existing operations and creates protocol 1 commands; v3 queue schema, begin/poll/release, admission and receipt-family integration need coordinated additive migration work. `life-profile.ts` only permits image content for capture; adding screenshot to that allowlist requires Control ownership. Existing capture cleanup ignores the new prefix: establish screenshot retention/cleanup before enabling upload or release. Integrate signed image verification/storage and post-download release authorization without weakening existing authority checks. Bind point details to the authoritative screenshot command rather than guessing from a reused screenshot id. Verify the new SQL, Storage policy, existing audit behavior, signed upload/release, and run the three named test files plus regressions before merging. Part B is partial and not merge-ready.

Questions: Confirm screenshot retention policy, v3 queue migration ownership, origin-only audit URL projection, and authoritative screenshot linkage across browser seats. Never widen existing rules to make a screenshot succeed.
