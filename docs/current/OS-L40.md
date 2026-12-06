## OS-L40 · Approval key registration on the existing phone 🔒

Agent: chat-593806#n4qx

### Scope

Add approval-key enrollment and rotation for an existing `app_devices` row in one additive migration, with owner-bound registration, strict key validation, safe retries, direct-write protection, and unchanged device discovery and command delivery.

### Verification

Implementation, pinned PGlite SQL tests, affected tests, and fresh-subagent self-review are in progress. Evidence for every Done requirement will be recorded here before Ready.
