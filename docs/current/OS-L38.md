## OS-L38 · Site access: request tool, list and Revoke on every device

Agent: chat-731406#q8mz

Implementation in progress against OS-F3 PR #1991 at
`8c44f865c90e0826bc501422f8bcc01ac03e9e27` and lemma-browser B27 PR #24 at
`e66e81b4f2a2fc8a33f7c56556b9437b6a409561`.

### Scope

- Generated v2 site-access request, revoke and list contracts with fixtures.
- Life MCP request relay, durable idempotency, answer delivery and a small B27 adapter.
- An owner-only signed grant mirror and tightening-only, audited revoke commands.
- Site access inside the existing rules editor, with confirmation and phone acknowledgment on web, iPad and Android.
- Contract, SQL, MCP, mounted UI, Android bridge and web end-to-end coverage.

### Verification

Pending implementation and fresh-subagent review. This note will record each Done line's evidence.

### Stack

Waiting for base: #1991. No Ready signal while the base remains unmerged.
