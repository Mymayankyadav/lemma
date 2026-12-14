## OS-L62 · Drive any website: the MCP side

Each part replaces "Not started." under its own heading with its hand-off (specs/OS-L62.md, specs/B48.md § How each part is built). Control adds the integration notes at the end.

## Part A · Wire v3: tools, translation, validation

Not started.

## Part B · Screenshots and the audit

Agent: chat-684219#k7p3

Base: `5f816c7025bfdb051bd7332f3da9c0661d320565`. Implementation head before this hand-off: `5058f818d8a3828e543aff6ebb3b20cd587bb70b` (the hand-off commit itself follows it).

Built: closed v3 screenshot schema and manifest entry; bounded JPEG validation, deterministic owner/session/command object paths, no-overwrite upload, and a metadata/image read projection; additive owner-isolated step-detail table and service-only recorder with field-specific validation. URL details deliberately accept an origin only, never paths, query strings or credentials.

Tests added: `tests/mcp/life/browser-screenshot.test.mjs` covers the helper validation, full JPEG, size, extra fields, storage, read projection and conflicting retries. No suite was run: this connector-only session cannot build, execute tests or use a device.

| Done line | Status | Evidence / gap |
|---|---|---|
| 1. Screenshot result schema | done, unverified | Schema and manifest entry committed. Base generator rejects v3 and decimal scale; Control must extend generator and add manifest fixture. |
| 2. Signed device edge acceptance and upload | not done | Validation/storage helper exists; signed edge integration and queue authority still needed. Do not bypass existing authorization. |
| 3. Screenshot relay and MCP content | not done | Read projection helper exists; audited relay and MCP image allowlist integration still needed. |
| 4. Step detail migration and recording | not done | Table, RLS and service-only function implemented; act relay call, SQL test, and database verification outstanding. |
| 5. What It Saw exact labels and thumbnail | not done | UI and owner-only signed-image authorization outstanding. |

Needs: Control must reconcile the manifest v3 extension with Part A and extend `contracts/generate.mjs` (base only supports v1/v2 and integer fields), add screenshot fixtures and regenerate types. The base SQL `life_browser_begin` allows only existing operations and creates protocol 1 commands; v3 queue schema, begin/poll/release, admission and receipt-family integration need coordinated additive migration work. `life-profile.ts` only permits image content for capture; adding screenshot to the allowlist requires Control's ownership. Existing capture cleanup ignores the new path prefix; establish screenshot retention/cleanup and first-party-owner-only signed URL access before enabling upload or release.

Questions: Confirm screenshot retention policy and v3 queue migration ownership; confirm whether the audit should retain only URL origin (chosen here for privacy). Never widen existing rules to make a screenshot succeed.
