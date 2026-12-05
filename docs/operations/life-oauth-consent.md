# Life OAuth consent

The Owner enables the hosted OAuth server after OS-L15, OS-L15b and OS-L15c have merged and deployed. OS-L15b isolates OAuth-client tokens from the first-party Data API, Storage and Edge Functions. OS-L15c covers Realtime and the browser routes in the `mcp` Edge Function. [OS-L15b](https://github.com/Mymayankyadav/lemma-control/blob/main/specs/OS-L15b.md) · [OS-L15c](https://github.com/Mymayankyadav/lemma-control/blob/main/specs/OS-L15c.md) · [Supabase token security](https://supabase.com/docs/guides/auth/oauth-server/token-security)

## Hosted configuration

1. Open the `yemqnhnztlbyxmjxidis` project. Under **Authentication → URL Configuration**, set **Site URL** to `https://mymayankyadav.github.io/lemma/`. Add `https://mymayankyadav.github.io/lemma/oauth/consent/` to **Redirect URLs** and keep the app's existing entries. The page uses this same-origin URL with the `authorization_id` query parameter when returning from Google sign-in. The Google provider continues using `https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1/callback`. [Supabase redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)
2. Under **Authentication → OAuth Server**, set **Authorization Path** to `/oauth/consent/`. Supabase appends this path to the Site URL and sends the browser to `https://mymayankyadav.github.io/lemma/oauth/consent/?authorization_id=…`. Keep **Allow Dynamic Client Registration** off for manually registered clients. Turn on **Enable OAuth 2.1 Server** when the deployment and isolation conditions above are met. [Supabase OAuth server setup](https://supabase.com/docs/guides/auth/oauth-server/getting-started)
3. Under **Authentication → OAuth Apps**, select **Add a new client**. Enter the client name and its exact callback URI, including scheme, port, and path. Use HTTPS for web clients or an HTTP loopback URI for a local client. Select **Public** for a client that cannot hold a secret or **Confidential** for a server client that can. Configure it for authorization code with `S256` PKCE and use the generated client ID. Confidential clients keep their client secret on their server. [Supabase OAuth client registration](https://supabase.com/docs/guides/auth/oauth-server/getting-started#register-an-oauth-client)
4. Enable **Settings → Beta testing** on the browser device that will review consent. Start authorization from the registered client. It uses `https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1/oauth/authorize` and exchanges the code at `https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1/oauth/token`. If it requests `openid`, the project must use an asymmetric Auth signing key. [Supabase OAuth flows](https://supabase.com/docs/guides/auth/oauth-server/oauth-flows)

Supabase handles sign-in scopes such as `openid`, `email`, and `profile`. Lemma stores the selected standing permissions separately and caps their lifetimes with OS-L6. An explicit first approval creates the owner's Life policy and the selected grants. A stopped policy remains stopped. If Supabase reuses an earlier sign-in approval, Lemma still shows the request and asks the owner to choose Life permissions. A fresh Life selection replaces that client's earlier standing grants. If a request is interrupted and its callback is unavailable, start a new request from the client.

## Local verification

With Docker and Playwright available, run `npm run e2e -- tests/e2e/oauth-consent.spec.ts`. The test starts disposable PostgreSQL, Supabase Auth, and PostgREST containers, registers two public clients, and runs code exchange and denial through the real local OAuth server. The stack uses synthetic sessions and local endpoints.

The SQL entry point runs in the repository's PostgreSQL 17 CI job. For a local run, use a disposable service on port 55432 and wait for its TCP listener before running the fixture.

```sh
(
  set -e
  docker run --rm --detach --name lemma-os-l15-sql --publish 127.0.0.1:55432:5432 \
    -e POSTGRES_DB=lemma_test -e POSTGRES_PASSWORD=test-only postgres:17
  trap 'docker stop lemma-os-l15-sql >/dev/null' EXIT
  for attempt in $(seq 1 30); do
    if docker exec lemma-os-l15-sql pg_isready -h 127.0.0.1 -U postgres -d lemma_test; then
      NOTIF_TEST_DATABASE_URL=postgres://postgres:test-only@localhost:55432/lemma_test \
        node tests/mcp/sql/life-oauth-consent.mjs
      exit 0
    fi
    sleep 1
  done
  exit 1
)
```
