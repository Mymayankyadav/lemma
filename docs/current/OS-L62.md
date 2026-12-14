## OS-L62 · Drive any website: the MCP side

Each part replaces "Not started." under its own heading with its hand-off (specs/OS-L62.md, specs/B48.md § How each part is built). Control adds the integration notes at the end.

## Part A · Wire v3: tools, translation, validation

Not started.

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
