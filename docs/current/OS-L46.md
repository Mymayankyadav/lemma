## OS-L46 Co-browsing contracts and MCP

Continues PR #2055 on `task/OS-L46-cobrowse` as `chat-714593#q8mz`. The previous head contained the initial documentation skeleton; the PR had no hand-off comment or review verdict. This implementation follows the specification and its 8 December Control note.

### Contracts and discovery

The manifest registers `browser-view-step`, `owner-capture`, `media-info` and `handoff-turn` as protocol version 2 extensions. `site-rule` adds the separate `media.save` extension. `npm run contracts:gen` generates their TypeScript types and the existing generator also produces Kotlin declarations.

View steps are `say`, `annotate`, `clear_marks`, `highlight`, `dim`, `hide` and `scroll_to`. Each call has at most five steps and cannot mix view and Drive actions. Labels contain at most 80 plain text characters without URLs or markup; annotations contain 1–12 marks. Tagged mark variants require `n` for pins and `label` for labels in the standalone schema. Core enforces the exclusive target forms with `validateBrowserViewStepSemantics`: exactly an element reference, or a capture UUID and rectangle. The current generator cannot generate the untagged target union; the remaining standalone-schema gap is recorded below. Pixel rectangles and media seconds use whole integers. No-page file captures and turns preserve the required URL field as an explicit empty string.

Discovery preserves the exact existing browser operation variants and field bounds. The new view fields have a bounded, kind-required overview; runtime input validation enforces each full view variant, label rule and target semantics. Shared constraints use standard JSON Schema 2020-12, independently checked with Ajv. The committed tools/list snapshot is identical for both supported MCP protocols. The complete modern response is 7,937 characters and the legacy response is 7,786, below the 8,000-character limit. Tool descriptions, initialization/discovery instructions and `docs/v6/capability-registry/life-cobrowse.md` state both boundaries: never identify people by face or compile personal profiles; never save streams/protected media or advise bypassing protection, and suggest legitimate options only.

### Signed phone Send

The existing first-party endpoint `POST /functions/v1/mcp/life/device-result` accepts either its previous result envelope or the closed co-browsing envelope:

```json
{"upload_json":"<exact signed UTF-8 JSON>","signature_der_base64":"<A5 P-256 signature>"}
```

The signed JSON carries `protocol_version: 2`, `sent: true`, `private: false`, the enrolled `device_id`, `session_id`, and the Send context: `generation` and `attachment_version` (explicitly null for an unattached local session). The phone freezes this context when the Owner presses Send; a retry resends those exact signed bytes. `kind: "capture"` includes the capture contract and, for an image, `image_base64`. `kind: "handoff_turn"` includes `turn` with `turn_id`, `sent_at`, question, capture IDs, URL and title. An upload cannot manufacture a read grant or claim a turn. The server checks the signed generation and attachment both before storage and when committing metadata, so Stop/re-enable or a different attached chat cannot inherit a delayed Send.

The phone obtains that context through the authenticated first-party RPC `life_cobrowse_send_context({p_session, p_device})`, which returns `{generation, attachment_version}` or null. It checks the Owner's session and enrolled Android device and returns no page content. `generation` is a nonnegative safe integer; an attached version is a positive safe integer. A rejected stale Send needs a new explicit Owner Send, rather than refreshing the context on the old payload.

The signed domain is `lemma.cobrowse-upload.v2\0`. Its payload contains the owner, device and capture/turn UUID bytes, a session-present byte and session UUID bytes, and SHA-256 of the exact upload JSON; the existing `lemma.a5.local\0` A5 frame wraps it. Duplicate JSON members, changed owner/device/session, a missing Send assertion, private context, malformed outlines and malformed image data fail before storage. Ordinary device-result signatures retain their original domain and byte layout.

Image uploads use the phone encoder's 8-bit sequential Huffman JPEG output, at most 1,048,576 bytes and 1,600 pixels per side. The shared capture schema can describe PNG metadata; the signed MCP image upload requires phone-re-encoded JPEG, as the sharing flow specifies. Core validates actual dimensions, referenced quantization/Huffman tables, complete compressed blocks and terminal framing, excludes Exif/XMP, and stores an immutable object at `<owner UUID>/<capture UUID>` in the private `owner-captures` bucket. A retry must match the original signed digest and stored bytes. Upload success is 204; turn creation returns 200 with the generated turn and its code.

### Audited MCP operations

| Operation | Behavior |
| --- | --- |
| `browser_read {op: "capture", capture_id}` | Verifies owner, client, OAuth session, grant and current attachment or claimed turn; records the read before opening storage. Returns untrusted capture JSON plus a separate MCP JPEG image item when present. It rechecks access using the same audit key after loading the image, so revocation during the download releases no image. |
| `browser_read {op: "captures", since?}` | Returns up to 50 authorized captures with no image field or image bytes, a timestamp cursor and `has_more`. Server-generated timestamps are unique and monotonic per owner, preserving page boundaries even for simultaneous uploads. |
| `browser_read {op: "turn", code}` | Atomically claims an open, unexpired turn for the authenticated owner and grants the same client/OAuth session access to its capture IDs. The code is a lookup key, not a credential. A second claim is refused. |
| `browser_read {op: "media_info", tab?, session?}` | Resolves the caller's sole eligible attached session when omitted; multiple eligible sessions require an explicit choice. Uses the signed phone relay, returns only validated media classification and legitimate options, and excludes absolute and page-relative direct media URLs from all projected fields. Signed refusal, pause and stale-tab outcomes retain their status and carry an empty media list. |
| `browser_act {session, steps}` | Classifies each view step as `view`, with no approval. Requires an active attached Watch or Live chat and rejects Lookup, missing attachments, pauses, owner approval waits and payment handovers. The phone can return the indexed `refused:secure_field` result without exposing a field value. |

Media reads compare the original signed payload to the committed audit receipt before projecting the result. Ambiguous URL-like optional display strings are omitted; required download labels receive a neutral fallback and only approved licence-document URLs remain. This keeps ordinary slash-containing titles from suppressing the media classification or available options. Explicit-session media calls also leave pending site-access answers for an ordinary browser read.

Live uses the existing attached-chat binding, with persisted Watch or Drive mode. Co-browsing also checks the exact OAuth session that attached or initiated the phone-approved chat request; another token for the same registered connector does not inherit that access. View calls do not enter Drive approval or clear its page snapshot. The begin, phone-claim and release stages preserve grant, device, attachment and Stop checks. The signed command must match the requested session, correlation and steps; released payloads must match the signed receipt. Per-step view results and their classification are retained in a private audit ledger before the chat receives them, including an applied prefix followed by an Owner pause.

New Watch/Drive requests pass through `life_cobrowse_request_access`, which delegates to the existing approval flow and records the initiating OAuth session in a private ledger. A chat start that predates this ledger can gain the new co-browsing access by redeeming an explicit attach code; its existing browser operations retain their prior behavior.

The Life endpoint emits MCP content items directly rather than through an SDK that only accepts text. Both supported protocols are tested with the image item; no signed-URL fallback is needed. Images are emitted only for `browser_read op=capture`. The bounded request envelope is 256 KiB so five 4,000-code-point `say` steps fit with either literal Unicode or standard JSON surrogate escapes. The decoded argument ledger remains bounded at 128 KiB, preserving the existing device carrier's 8 KiB constraint.

### Additive persistence and expiry

`20261222061800_cobrowse_01_captures.sql` creates `life_owner_captures`, `browser_handoff_turns`, and `life_media_save_rules`, with owner RLS and explicit `INSERT`, `UPDATE`, `DELETE` and `TRUNCATE` revokes from `anon` and `authenticated`. The private ledgers retain device/session bindings, request receipts, rate limits and view audits. Turn codes are stored only as SHA-256 digests, expire after 15 minutes, and are rate limited to five attempts per owner per 15 minutes. Captures expire after 24 hours unless pinned. Command provenance accepts session settings only for `service_role`.

Historical upload bindings retain their device/key IDs when the Owner removes a phone. Removing or revoking that key blocks further authorization without deleting the Owner's captures or turns. Capture/turn expiry and Owner-account deletion retain their own cleanup behavior, and pinned captures survive device removal.

The `media.save` ledger follows Control's note. It leaves both existing action-class CHECK constraints intact; the phone's Save options and rule semantics remain B36's defined scope. Two compatible function extensions admit the new read operations and project the media command through the existing queue: `lemma_life.mcp_tool_scope` and `lemma_life.phone_command_json`.

An hourly conditional pg_cron job invokes the cleanup endpoint through pg_net with a database-generated maintenance secret. Cleanup drains successive bounded batches through the Storage API to remove expired unpinned images and aged failed-upload objects, then purges their new capture rows. It leaves pinned captures and other buckets intact. Text-only expiry and turn retention also run in the job. Cleanup remains available when `LIFE_MCP_ENABLED` is off; user-facing tools and signed uploads remain behind that existing flag and grants.

### Done and verification

| Done line | Evidence |
| --- | --- |
| Four schemas, fixtures, manifest and generated types; `media.save` extension | `tests/unit/contracts/osl46-contracts.test.ts`, `osl1-contracts.test.ts`, `tests/mcp/life/cobrowse-contracts.test.mjs`, and `npm run contracts:gen -- --check`. Fixtures include overlong labels, 13 marks, URLs/markup, secure-field refusal, Lookup context, disallowed outlines and excessive image sizes/dimensions. |
| Watch/Live view gating, classification and audit | `supabase/tests/cobrowse_01.sql` exercises real attached Watch/Drive, Lookup, wrong attachment, pending approval, claim-time gating, view classification and signed release; `cobrowse.test.mjs` and `cobrowse-surface.test.mjs` verify the relay and strict input boundary. |
| Capture/list/turn/media reads, untrusted results, audit before release and JPEG content | `cobrowse.test.mjs` covers paused audit commits, failed audits, MIME/size/dimension checks, outline validation, lists without images, signed media and revoked access during download. `cobrowse-surface.test.mjs` covers both MCP versions and exact command/release binding. |
| New tables, owner isolation, write revokes, hashed/expiring/single-use/rate-limited turns and expiry cleanup | `PGLITE_MODULE=… node tests/mcp/sql/cobrowse.mjs` executes the production dependency migrations and `supabase/tests/cobrowse_01.sql`, including cross-owner/cross-OAuth-session denial, 52-capture pagination, pinned objects, cleanup and unchanged legacy checks. |
| Device-signed explicit Send and turn creation | `tests/mcp/life/device-capture.test.mjs` tests the real enrolled-key signature verifier, exact bytes, replay binding, storage failures and cleanup ordering; ordinary `device-result.test.mjs` remains green. |
| Boundary text, tools/list budget and existing flags | `cobrowse-surface.test.mjs` compares the full tools/list snapshot for both protocols and checks connector instructions; `tool-schema.test.mjs` verifies advertised legacy variants and bounds with Ajv; `profile.test.mjs` retains the existing gate, authentication and protocol regressions. |

The local Life Node suites, contract/unit suites, adjacent Security/platform/OAuth tests, migration-version tests, capability-registry tests, production migration upgrade rehearsal, strict Edge TypeScript check, app typecheck, lint and generated-output checks passed. The Docker-backed GoTrue/PostgreSQL integration in `tests/mcp/sql/life-mcp.mjs` could not run because Docker is unavailable (`spawnSync docker ENOENT`); CI runs that integration on the pushed head. The independent self-review rounds and final commands/results are recorded in the PR body.

### Remaining scope dependency

The standalone `browser-view-step` JSON Schema still permits a missing or mixed target even though Core rejects it through the semantic validator. Its exact exclusive target union requires a small compatibility change to `contracts/generate.mjs`, which OS-L46's listed Scope omits. The complete draft changes the generator by 12 additions and 3 deletions, adds the exact closed target variants and regression tests, and passed 52 unit contract tests, 14 MCP contract tests, TypeScript/Kotlin generation and the generated-output check in isolation. It is not included in this head pending authorization to include the generator path; Control also needs to extend the spec's Scope for the scope gate. All other blocking findings from the three self-review rounds have fixes and regression coverage. Per the requested three-round cap, no fourth self-review runs; the remaining B2 finding is carried in the PR's Notes for Control.
