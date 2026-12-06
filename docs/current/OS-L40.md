## OS-L40 · Approval key registration on the existing phone 🔒

Agent: chat-593806#n4qx

### What changed

The additive migration `20261218030100_os_l40_app_device_approval_keys.sql` stores approval keys in `public.app_device_approval_keys`, attached to the phone already registered in `app_devices`. An enrollment has its own ID and revision history; it is never another device or command target.

`register_app_device_approval(p_device_id uuid, p_device_key text, p_approval_key text, p_revision bigint)` requires an authenticated owner and the existing device's matching key. It locks that device before reading the active enrollment, including for the first registration. A new enrollment starts at revision 1; a rotation advances exactly one revision, retires the previous row, and inserts the new row atomically. Repeating the active revision with the same key returns the original receipt. All other revision conflicts raise `stale approval enrollment`.

The RPC first takes a key-share lock on the Auth owner row so a hard account deletion cannot start its cascades midway through enrollment. Normal same-device enrollments serialize on the device row. The active-key lock uses `NOWAIT`: if account cleanup already holds that row, the RPC raises `retry approval enrollment` with retryable SQLSTATE `40001`, rolling back and releasing its parent locks. This avoids the inverse lock order in the existing child-first account purge while preserving parent-first device and Auth cascades.

The function uses an empty search path and UTC timestamp serialization, so retrying from a different session time zone preserves the receipt. The table checks the `p256v1:` namespace, the canonical 33-byte compressed SEC1 encoding and that its point lies on P-256. The N103 account-deletion guard blocks new enrollments and rotations once an account is marked for deletion.

### Done verification

The enrollment cases are in `tests/mcp/sql/device-commands.mjs`, which replays the complete SQL migration chain in the pinned PGlite harness and preserves the existing N160 tests. `tests/mcp/sql/device-approval-contention.mjs` exercises a contended rotation against a real prepared-transaction row lock using the actual registration migrations.

| Requirement | Evidence |
| --- | --- |
| Owner/device-bound table, positive bigint revision, creation and retirement timestamps | Stored first and rotated rows match the returned receipts; non-positive revisions and mismatched owner/device inserts fail; device deletion removes both active and retired keys; deleting an isolated owner removes its device and enrollment while preserving another owner's records. |
| One active key per device and unique `(device_id, revision)` | Direct inserts as the fixture administrator fail for a second active key and a duplicate historical revision. |
| Valid compressed P-256 approval key | Truncated, padded, non-base64url, wrong-version, uncompressed-tag, newline-suffixed and null keys are refused. Compressed encodings with an out-of-field coordinate or no point on P-256 are also refused. Failed rotations preserve the active key. |
| RLS owner reads; no direct `insert`, `update`, `delete`, or `truncate` by `anon` or `authenticated` | The harness grants Supabase-style default privileges before applying the migration, checks the resulting ACLs, and attempts all four forbidden operations under each role. Owners see only their own active and retired keys. |
| Authenticated-owner-only security-definer RPC with empty search path | Function metadata and execute ACLs are asserted. Calls without an authenticated identity, from `anon` or `service_role`, for another owner's device, or with a wrong/null device key are refused. Safe retries repeat the owner and device-key checks. |
| First enrollment, revision-2 rotation, stale/skipped revision rejection, and safe retry | Tests assert first and rotated receipts, complete retirement history, rejection of skipped/null/zero and retired revisions, rejection of a changed key at the same revision, and exact retries including a UTC-to-Asia/Kolkata session change. |
| Receipt `{enrollment_id, device_id, revision, approval_key, created_at}` | Both successful enrollments assert the exact response fields and compare them with the stored rows. Retries return the same enrollment ID and timestamp without adding or changing rows. |
| Device discovery and command delivery unchanged | MCP device discovery is deeply equal before and after enrollment/rotation. An enrollment ID is rejected as a command target and returns no polled commands. The existing phone still receives, reports, rejects, expires, and cancels commands, including recoverable polling. |
| Pending account deletion | Creating the N103 deletion marker refuses first enrollment and rotation. Existing key history is preserved until Auth deletion cascades. |
| Rotation and account-cleanup lock contention | A prepared transaction holds a deleted approval row's lock. Rotation returns the exact retryable `40001` error; rolling back the prepared deletion preserves the active key, and retrying then rotates successfully to revision 2. A child-process watchdog bounds the regression because the pinned WASM engine cannot interrupt a blocked lock wait with `lock_timeout`. |

### Tests run

Using the existing pinned `@electric-sql/pglite@0.5.13` harness (`PGLITE_MODULE` set to its external installation), all passed:

- `node tests/mcp/sql/device-commands.mjs` — OS-L40 enrollment/security/constraints/cascades plus existing N160 delivery tests.
- `node tests/mcp/sql/device-approval-contention.mjs` — real prepared-row lock, retryable refusal, unchanged state after rollback, and successful retry.
- `node tests/mcp/sql/account-controls.mjs` — account controls and connected-device behavior.
- `node tests/mcp/sql/push-fcm.mjs` — device push tokens, outbox, and retries.
- `node tests/mcp/sql/deadlines-platform-acl.mjs` — existing bug #1094 default-privilege regression.
- `node tests/mcp/sql/account-delete.mjs` — account purge, owner isolation, Auth cascades, and stale-JWT storage protection.

The contention test was also run in an isolated fixture with the pre-self-review migration: it failed as expected because rotation blocked on the prepared deletion. The corrected migration passes the same test.

PGlite provides one backend; prepared transactions allow the contention test to hold a real lock under a separate transaction identity. Full concurrent account/device deletion is also checked by reviewing the Auth/device/approval lock order. No Android client, signature verifier, OS-L17 registry, existing migration, dependency, or user-visible feature activation is changed.

Nothing left.
