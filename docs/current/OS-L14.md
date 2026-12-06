## OS-L14 · Connections and security

The Settings panel uses the existing default-off `life` flag, which Beta testing enables. It shows active sessions, AI connections, the registered phone, links to the rule and audit screens, and Stop. Revoking a connection ends its grants and requires fresh owner consent to reconnect. The GoTrue PKCE integration verifies that earlier sessions and late exchanges of earlier codes stay denied. Core links the renewed session to the recorded receipt in the provider’s exchange transaction. Suspending disables the connection and cancels its pending requests. The Settings and MCP Stop paths share a transaction that ends work, advances the policy epoch and queues that epoch to the phone through the existing FCM setup.

What it saw projects Life grant uses and browser step receipts. The day, connection and kind filters work against the owner’s receipts. Stop checks the current web app PIN requirement when the owner confirms. On Android the panel waits for `PlatformPort.life.setSecureWindow` before rendering private data and uses `confirmAppLock` for Stop. An older host shows “Update the app” and blocks the affected screen or action.

Audit history pages by timestamp and receipt ID, retaining the selected filters. “Show earlier activity” exposes receipts beyond the first 100. `tests/mcp/life/security.sql` verifies 101 same-time receipts without omissions or duplication; `tests/unit/security/what-it-saw.test.tsx` exercises the control and the cursor passed to the next request.

This phone shows recent activity alongside session and revocation state. It uses the same Android heartbeat signal as the Life MCP profile.

`tests/e2e/life-security.spec.ts` checks an iPad viewport, phone reachability, every audit call kind, Stop, and the PostgreSQL grant and session rows. `tests/unit/security/security-centre.test.tsx` covers old hosts, Android app-lock cancellation and success, a PIN set while the Stop dialog is open, and queued Stop after an account change. The Android methods are in A16. Device tests not runnable here (no KVM).
