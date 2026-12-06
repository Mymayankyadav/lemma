## OS-L16 · Life MCP profile

The Life endpoint uses OAuth and is disabled unless `LIFE_MCP_ENABLED=true`. It handles stateless MCP 2026-07-28 discovery and lists and MCP 2025-11-25 initialization and calls. The advertised schemas come from the Life tool template. `access(status)` accepts an optional Lookup handle, and `access(stop)` takes only the operation. Browser and Lookup tools are covered by their own bundle members. [MCP discovery](https://modelcontextprotocol.io/specification/2026-07-28/server/discover)

The gateway accepts a verified Supabase Auth token with a matching issuer, authenticated audience, owner, OAuth client and session. It sends the validated identity and arguments to one database transaction per tool. The transaction evaluates owner access and records the use before returning a result. Proposals remain pending in the Inbox with the submitted payload intact and the reason, evidence and other call context in a separate field. Memory reads respect the category’s chat-access setting.

The MCP read projection withholds records with recognizable password, verification-code, authentication-code, PIN or payment-card cues and card-number patterns before shortening or returning their text. It checks mail subjects with their snippets and applies the same check to the linked Activity copy. The filter also covers memory bodies, collection fields, calendar titles and other Life item text. Owner storage keeps the original records. The SQL fixture saves synthetic mail through `life_command` and checks that audited search, context and get omit two-factor authentication codes and their linked Activity items. It also checks that ordinary mail can mention two-factor authentication and that the full mail body stays on the phone.

Open proposal payloads validate every nested JSON string and property name before dispatch. NUL characters and unpaired UTF-16 surrogates return the protocol's invalid-input error instead of failing PostgreSQL JSON decoding outside the audited transaction. The profile regression covers both invalid names and values and a valid supplementary character.

The request reader also compares every numeric token with the decimal value that JavaScript would send onward. A value that would be rounded or underflowed returns an invalid-parameters error with the original request ID before any RPC. Exact large identifiers and decimal values can be sent as strings in the open proposal payload. The regression uses raw JSON, exercises the actual gateway and checks that no lossy proposal reaches its writer.

Context dates and search timestamps reject values the database cannot represent before dispatch. Valid calendar dates and numeric UTC offsets through ±15:59 are accepted, and search filters keep their microsecond precision. A date that reaches a serving transaction and fails its cast check returns a recorded `refused` outcome. The profile fixtures cover both paths. [PostgreSQL date and time types](https://www.postgresql.org/docs/17/datatype-datetime.html)

Phone reachability uses the existing app-device heartbeat. An Android phone counts as reachable for 30 seconds after its last activity while its Life device key is active. The `access(status)` response shows this signal to clients with an active grant.

| Check | Evidence |
| --- | --- |
| Protocol versions, sorted tools and 8,000-character list | `node --test tests/mcp/life/profile.test.mjs` |
| Closed input schemas, OAuth claims and every documented tool error | `node --test tests/mcp/life/profile.test.mjs` exercises both access shapes and verifies the ten documented Life error codes |
| RLS, transactional checks, grant audit and Stop | `tests/mcp/life/profile.sql` checks OAuth table isolation, a single receipt per call, rollback on receipt failure and access after Stop |
| Open proposal payloads and Inbox context | `tests/mcp/life/profile.sql` checks that a collection payload preserves caller-defined fields, the owner can view the separate call context, OAuth cannot read the row and the proposal has one receipt |
| Context and access status include phone reachability | `tests/mcp/life/profile.sql` covers a fresh owner phone, stale and revoked devices, another account and clients without approved grants |
| Memory-only search uses OS-L23 ranking | `tests/mcp/life/profile.sql` checks category and date filters, full-text fallback and cursor paging. `node tests/mcp/sql/life-embedding.mjs` checks a vector-only match, its audit receipt and paging through inference loss and recovery on PostgreSQL 17 with pgvector. |
| OAuth issuance, issuer check, table isolation and audit before response | `tests/mcp/life/oauth.integration.mjs` uses the OS-L15 GoTrue and PostgREST configuration to check an issued PKCE token and its committed receipt |

The Edge entry point and `20261218023300_life_mcp_profile.sql` are wired in this branch. The integration test applies the OS-L15b PostgREST hook and verifies that an OAuth token can use MCP while its direct table read and RPC receive HTTP 403. It also tests grant issuance through GoTrue and the Life consent RPCs, rejection of the revoked session, and fresh consent for the same registered client. OS-L15’s Playwright tests cover the hosted consent page. [Life connector guide](../guide/life-connector.md)

After integrating main, `node --test tests/mcp/life/{profile,browser,device-result,lookup}.test.mjs` passed all 32 tests. `node tests/mcp/sql/life-mcp.mjs` requires the installed `tsx` and Supabase packages and Docker for its live suites. `node tests/mcp/sql/life-embedding.mjs` requires Docker, and `node tests/mcp/sql/oauth-client-realtime.mjs` requires PGlite. Those dependencies were unavailable during this continuation.
