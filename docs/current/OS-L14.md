## OS-L14 · Connections and security

The Settings panel uses the existing default-off `life` flag, which Beta testing enables. It shows active sessions, AI connections, the registered phone, links to the rule and audit screens, and Stop. Revoking a connection ends its grants. Suspending disables the connection and cancels its pending requests. Stop uses an owner-bound wrapper around the same database operation as the existing Stop RPC.

What it saw projects Life grant uses and browser step receipts. The day, connection and kind filters work against the owner’s receipts. The Stop confirmation respects the configured web app PIN. On Android the panel waits for the `PlatformPort` secure-window command before rendering private data and uses its app-lock confirmation for Stop.

`tests/e2e/life-security.spec.ts` passes at an iPad viewport, reads every audit call kind, confirms Stop and queries the PostgreSQL grant and session rows. `tests/unit/security/security-centre.test.tsx` verifies that a queued Stop is refused after an account change. The local integration needs Control’s scope confirmation for `SettingsV7.tsx` and `20261218023400_life_mcp_security.sql`. The native host still needs to publish the secure-window and app-lock methods. Device tests not runnable here (no KVM).
