## OS-F3 · Life access and browser tools

| Member | Work and verification |
| --- | --- |
| [OS-L16](OS-L16.md) | OAuth Life profile, strict inputs, transactional grant receipts and phone reachability checked against scoped grants |
| [OS-L14](OS-L14.md) | Connections and security, phone reachability, What it saw and iPad Stop verified against PostgreSQL |
| [OS-L19](OS-L19.md) | Four-way rule editor, unsigned web tightening and A9 signature verification |
| [OS-L18](OS-L18.md) | Supported browser command relay including select by snapshot option reference, Drive push, attach expiry and Stop-before-release verification |
| [OS-L21](OS-L21.md) | Lookup approval, bounded tasks, budget and untrusted result projection |

The branch includes the routes, PlatformPort adapters, five additive migrations and the v2 Lookup contract authorized by Control. OS-L15 (#1988) and OS-F1 (#1987) are now on `main`. This continuation merged main `276e9e61852c1d5f51ec515a538c3e3651727d1e` into the existing branch in merge commit `504be9d4024bbb9222c8a97b066bca755e38c224`. Its parents are the prior OS-F3 head and that main commit. No rebase or force-push was used. The existing Life migrations match main byte for byte, including the v2 `tab`/`lookup` constraint and session/grant checks.

The relay uses OS-F1’s exact command grant, versioned claim and stored signature evidence. Site Rules respects OS-F1 group membership and session-scoped decisions. The hosted OAuth boundary is covered by the GoTrue and PostgREST integration test.

Run `node tests/mcp/sql/life-mcp.mjs` for the gateway tests, the local GoTrue OAuth integration and the PostgreSQL fixtures. The PR gate discovers this entry point alongside the existing SQL tests.

### Done and test mapping

- **OS-L16:** `/mcp/life` negotiates both specified MCP versions, discovery and `ttlMs`, publishes sorted strict tools below 8,000 characters, validates the token issuer and identity, and serves the read/propose/access tools through transactions that check grants and write receipts. `profile.test.mjs`, `profile.sql`, `oauth.integration.mjs` and `ranked-memory.sql` cover the protocol, ten tool errors, RLS, audit ordering, reachability and ranked search. The continuation separates `access(status)` from `access(stop)` so an unintended Lookup handle cannot trigger global Stop.
- **OS-L14:** the default-off Life Settings panel has live sessions, revoke/suspend, site rules, Blocked for AI, What it saw, phone state and app-lock-gated Stop. `PlatformPort.life` uses A16's secure-window and app-lock methods and denies unsupported hosts. The iPad `life-security.spec.ts` checks every call kind and queries PostgreSQL for terminated grants and sessions. Security unit tests cover account changes, old hosts, cancelled/successful native unlock and a web PIN set while the Stop dialog is open.
- **OS-L19:** the four-way rules editor includes groups, sites, fixed rows and session rules. Web/iPad choices only tighten. Phone loosening calls A9's `LemmaLife.rulesSet`; Core checks its statement against the enrolled rules key and installed defaults. `rules.test.ts`, `life-rules-port.test.ts`, the web rules E2E case and the SQL rules fixtures cover signature binding and unsigned web rows.
- **OS-L18:** browser read/action calls use the fixed v1 envelope, up to five actions, 20/25-second waits, committed Drive/Watch FCM requests, single-use five-minute attach codes, step budgets and audit-before-release. `browser.test.mjs` and `browser.sql` cover the six outcomes, reuse/expiry, Stop, attachment binding and receipts. The two-queue Realtime test retains main's provider-schema repair.
- **OS-L21:** Lookup lists approved recipe sources, requests 15/30/60-minute windows through FCM, reserves a bounded budget, uses the v2 device queue and returns durable tasks for slow work. `lookup.test.mjs`, `device-result.test.mjs` and `lookup.sql` cover approval timeout, unknown recipes, untrusted output, signed pending/terminal replies and task polling.

### Verification in this continuation

`node --test tests/mcp/life/{profile,browser,device-result,lookup}.test.mjs` passed 25 tests. Contract generation, dependency-free lint and whitespace checks passed. A dependency-free Node check also exercised the real platform/security modules with the public A9 signature vector.

The requested `life-mcp.mjs` replay could not import `tsx`; `life-embedding.mjs` could not start Docker; and `oauth-client-realtime.mjs` could not import PGlite. The checkout has no installed project npm dependencies and started with about 127 MB free. Vitest, TypeScript and the project Playwright suite therefore remain for CI. The design-kit check could not materialize its generated `public/ui-tokens.html` asset before disk exhaustion. Device tests not runnable here (no KVM). No suite or assertion was skipped or relaxed in the committed tests.

### Phone integration boundary

The bundle specification requires Core to build against the fixed contracts and a fake phone while the phone/browser repositories proceed separately. Signed command-result upload and first-party pending-request reads have verified Core paths. Session setup, attach registration and approval writes remain service-only: the fixed A5 frame covers command results, and Control has not defined the signed phone request for those other mutations. The SQL fixtures exercise the service fake phone and reject direct owner-app and OAuth writes. Live AF1 integration needs that fixed proof; Core does not expose an unsigned approval route.
