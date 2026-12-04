## OS-L6 · Life access tables and revocation

One additive migration creates `life_clients`, `life_grants`, `life_grant_uses`, `life_access_requests`, and `life_policy`. Policy rows and client registrations default disabled. A first-party owner can read their own rows. The service role can append and read decision receipts. [Migration](../../supabase/migrations/20261203083839_life_01_access.sql)

Owner access requires authenticated, non-anonymous claims from the Lemma Auth issuer and a matching live Auth session. Both the top-level OAuth client claim and the OAuth association on the session deny first-party access. The private grant check requires an approved request, a live matching OAuth session and a grant bound to the owner, client, scope and current policy generation. A gateway must hold its policy lock through the authorized operation in the same transaction.

`life_stop_all()` derives the owner from the session and locks that owner's policy. It disables access, advances the generation, revokes unexpired grants and cancels pending requests in one transaction. It records the actual Stop time even when the wall clock has moved backward. Audit receipts survive Stop. A repeat call returns the existing receipt while the stopped state is unchanged.

| Done | Verification |
| --- | --- |
| Five tables, owner RLS, browser write revokes and OAuth-client refusal | PostgreSQL 17 fixture exercises first-party owners, anonymous access, OAuth claims and sessions, and service-role receipt privileges. |
| Fixed scopes and expiry limits | The fixture checks the permitted scope set, grant and request duration bounds, and expired access. The limits are 24 hours for `life.context.read` and `life.items.read`, one hour for `life.propose`, and 15 minutes for `life.browser`, `life.watch`, and `life.lookup`. |
| Capability registry entries | `tests/unit/contract/capability-registry.test.ts` checks every public column against its registry entry. The five records describe read, export and deletion behavior. |
| Atomic owner Stop | The PostgreSQL 17 fixture checks owner isolation, revocation, request cancellation, rollback, repeat calls and contention on the policy row. |

Run `psql -X -U postgres -d lemma_os_l6_test -f supabase/tests/life_01_access.sql` over a Unix socket on a disposable PostgreSQL 17 cluster. Use an empty `lemma_os_l6_test` database with the bundled `dblink` extension available. The fixture uses synthetic Auth rows and claims and separate database sessions for lock checks. [SQL fixture](../../supabase/tests/life_01_access.sql)

Nothing left in the migration scope. The shared CI jobs exercise the migration through their existing suites. The dedicated SQL fixture ran locally and needs a Control-lane change for CI discovery.
