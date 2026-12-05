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

The PR gate and main CI PostgreSQL 17 jobs discover the runner through `tests/mcp/sql/*.mjs`. It selects the official `postgres:17` service published on the port in the localhost `lemma_test` URL. It runs the SQL fixture in a fresh, randomly named database over the service's Unix socket. `psql` uses `ON_ERROR_STOP` so assertion failures fail the job. The runner drops the database and removes its temporary files after each run. [CI runner](../../tests/mcp/sql/life-01-access.mjs)

To run the CI entry point locally, use `pg@8.16.3` from the SQL jobs' isolated harness and start the disposable service.

```sh
docker run --rm --detach --name lemma-os-l6-sql --publish 127.0.0.1:55432:5432 \
  -e POSTGRES_DB=lemma_test -e POSTGRES_PASSWORD=test-only postgres:17
```

Once PostgreSQL accepts connections, run the fixture and stop the service.

```sh
NOTIF_TEST_DATABASE_URL=postgres://postgres:test-only@localhost:55432/lemma_test \
  node tests/mcp/sql/life-01-access.mjs
docker stop lemma-os-l6-sql
```

To run the SQL directly, create an empty `lemma_os_l6_test` database on a disposable PostgreSQL 17 cluster with the bundled `dblink` extension available. Connect over a Unix socket and run `psql -X -U postgres -d lemma_os_l6_test -f supabase/tests/life_01_access.sql`. The fixture uses synthetic Auth rows and claims and separate database sessions for lock checks. [SQL fixture](../../supabase/tests/life_01_access.sql)

Nothing left
