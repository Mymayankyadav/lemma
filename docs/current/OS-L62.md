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

Not started.
