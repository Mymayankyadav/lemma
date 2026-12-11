## OS-L60 · Site-access epoch and Android lease

A27 can invalidate an in-memory B37 lease when the owner tightens a site rule or revokes a grant on another device. The lease is a first-party Android RPC. A27 listens on the phone's existing private command channel and refuses a lookup while the lease is stale or the channel is down.

### What advances the epoch

`lemma_life.site_access_epochs` stores one `bigint` epoch and its `changed_at` timestamp per owner. An enrolled phone with no epoch row reads 1. The first change inserts 2, so its broadcast invalidates a lease issued before rollout. Subsequent advances increment the stored value under the same row lock. Account deletion cascades to the epoch. The private table has RLS enabled and has no policies or table grants. An owner reads the epoch through the security-definer lease RPC.

| Source | AFTER trigger events |
| --- | --- |
| `lemma_life.rule_policy_revisions` | Insert or update, including revisions written by the existing rule editor and legacy site-rule path |
| `public.life_site_groups` | Insert, delete or update of `sites` |
| `public.life_site_grants` | Insert or transition from active to revoked |
| `public.life_device_keys` | Insert of a rules key or transition of either key purpose from active to revoked |

A membership edit also advances the existing policy revision, so it can advance the epoch twice. Clients treat any newer epoch as an invalidation. `lemma_life.advance_site_access_epoch(uuid)` sets `changed_at` to `now()` and sends `site_access_epoch` with payload `{"epoch": <new value>}` and `private = true` on `life-command:<owner UUID>:<device key UUID>` for each active device key. The topic uses the key row ID, distinct from the app-device ID supplied to the RPC. The send runs in the changing transaction when Realtime is installed. The epoch table stays outside Realtime publications.

### Lease and contract

`public.life_site_access_lease(p_expected_owner uuid, p_phone uuid)` grants execution to `authenticated`. It verifies the first-party owner, Android app-device ID and both active keys on that device. Its stable, security-definer query takes the policy, epoch, groups, grants and enrollment from the calling statement's snapshot. Its empty search path and qualified object references also apply when a caller supplies their own session settings. The new functions use no caller-supplied provenance settings.

| Response field | Source |
| --- | --- |
| `owner`, `phone` | Verified owner and Android app-device UUIDs |
| `epoch`, `issued_at` | Owner epoch and UTC ISO-8601 statement timestamp |
| `policy`, `revision` | One call to `public.life_site_rules_snapshot(owner)` and its `revision` field |
| `groups` | Owner's `{id, sites}` rows in group-ID order |
| `grants` | All owner-selectable columns of the owner's unrevoked grants for this phone, ordered by the grant identifier `grant_id` |

`contracts/v2/site-access-lease.schema.json` and its valid and invalid fixtures describe the response; they are validated directly and are not a generated manifest entry (see OS-L60-contract.md). A27 consumes the same eight fields after both branches are integrated.

### Verification

- `node tests/mcp/sql/os-l60-epoch.mjs` runs the database suite through the SQL gate's discovery path. Nine focused cases and their enclosing test passed after all 325 migrations replayed in PGlite. They cover pre-migration leases, every trigger source, direct reads and writes denied for both API roles, RPC permissions, key retirement, owner and phone mismatches, the returned rows, private broadcasts and account deletion.
- The suite calls the existing web revocation RPC and checks the new epoch and removed grant before commit, then checks that rollback restores both. A separate statement-snapshot case executes a revocation inside a materialized CTE. The lease issued in that statement sees the complete previous state, and the next statement sees the complete revoked state.
- The three existing site-access, site-access contract and browser-safety policy suites passed 16 tests. The capability registry passed 9 tests. Repository lint and the additive migration check passed.

### Existing suite adjusted at integration (Control, 11 Dec 2026)

`supabase/tests/today_needs_you.sql` stubs `realtime.send` and asserted that a Watch on a Drive session sent exactly one message. Starting that Drive session advances the rule revision, so OS-L60 now also sends `site_access_epoch` to the owner's two device-key topics in the same window, and fast-gate's `sql` job failed. The stub now records `site_access_epoch` in a separate `today_epochs` table, so every existing command-wake assertion keeps its exact count. A new assertion after the Watch wake requires at least one epoch broadcast, each private, carrying only `epoch`, on an active device-key topic of that owner.
