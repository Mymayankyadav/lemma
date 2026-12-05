## OS-F3 · Life access and browser tools

| Member | Work and verification |
| --- | --- |
| [OS-L16](OS-L16.md) | OAuth Life profile, strict inputs, transactional grant receipts and phone reachability checked against scoped grants |
| [OS-L14](OS-L14.md) | Connections and security, phone reachability, What it saw and iPad Stop verified against PostgreSQL |
| [OS-L19](OS-L19.md) | Four-way rule editor, unsigned web tightening and A9 signature verification |
| [OS-L18](OS-L18.md) | Supported browser command relay including select by snapshot option reference, Drive push, attach expiry and Stop-before-release verification |
| [OS-L21](OS-L21.md) | Lookup approval, bounded tasks, budget and untrusted result projection |

The branch includes the routes, PlatformPort adapters, five migrations and the additive v2 Lookup contract authorized by Control. OS-L15 (#1988) is on `main`. OS-F1 (#1987) is the remaining stacked base. Its v2 command constraint needs to accept the `lookup` kind before Lookup can enqueue through the shared device queue. Control also needs to specify how Core authenticates signed phone approval, session setup and attach registration. The signed result upload and first-party approval read have their own verified paths.

The relay uses OS-F1’s exact command grant, versioned claim and stored signature evidence. Site Rules respects OS-F1 group membership and session-scoped decisions. The hosted OAuth boundary is covered by the GoTrue and PostgREST integration test.

Run `node tests/mcp/sql/life-mcp.mjs` for the gateway tests, the local GoTrue OAuth integration and the PostgreSQL fixtures. The PR gate discovers this entry point alongside the existing SQL tests.
