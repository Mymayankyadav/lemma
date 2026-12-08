## OS-L46 Co-browsing contracts and MCP

Continues PR #2055 on `task/OS-L46-cobrowse` as `chat-714593#q8mz`.

The 8 December Control note resolves the SQL action constraint question: `media.save` is a v2 contract extension backed by a new private ledger. Existing action-class CHECK constraints remain unchanged.

Implementation covers all four contracts, device-signed captures and hand-off turns, audited MCP reads and Watch/Live view steps, and additive storage with expiry cleanup. Verification will be recorded against the finished implementation before Ready.
