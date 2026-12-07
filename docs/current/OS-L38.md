## OS-L38 · Site access: request tool, list and Revoke on every device

Agent: chat-731846#p9m2

Continuing PR #2033 on `task/OS-L38-site-access`. Merged `origin/main`
at `32464459fb72d13ca19b1fb577f73ef7c11faf19`, including OS-F3 #1991,
without rebase or force push. Built against lemma-browser B27 PR #24 at
`e66e81b4f2a2fc8a33f7c56556b9437b6a409561`.

### Scope

- Generated v2 site-access request, revoke and list contracts with fixtures.
- Life MCP request relay, durable idempotency, answer delivery and a small B27 adapter.
- An owner-only signed grant mirror and tightening-only, audited revoke commands.
- Site access inside the existing rules editor, with confirmation and phone acknowledgment on web, iPad and Android.
- Contract, SQL, MCP, mounted UI, Android bridge and web end-to-end coverage.

### Verification

- Contracts generate TypeScript and Kotlin, and the generated TypeScript drift check passes.
- All 82 request, revoke, list and device-message fixture cases pass Draft 2020-12 validation.
- The four existing Life MCP suites plus `site-access.test.mjs` pass all 51 tests, including real P-256 verification of both grant signatures and the signed device result.
- Database and shared-screen implementation and tests are in progress. Fresh independent review follows integration.
- Local `npm run typecheck` and Vitest cannot start: the checkout has no installed TypeScript/Vitest dependencies and the disk is nearly full. Available dependency-free checks are being run; CI will run the remaining suites.

### Dependencies

OS-F3 is merged. Control permits building against the unmerged B27 PR above;
its canonical grant and approval signing formats are isolated in
`supabase/functions/mcp/browser-site-grant.ts`.
