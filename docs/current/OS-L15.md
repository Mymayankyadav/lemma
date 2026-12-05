## OS-L15 · OAuth consent page and Supabase's OAuth server

The consent page displays the verified client, signed-in account, callback and requested OAuth scopes. Its separate Life permissions use the six OS-L6 scopes. `life.browser` is selected by default. Life data access, proposals, Watch and Lookup require explicit selection. The local integration gates the page with `oauthConsent`, which defaults off and is enabled on Beta testing devices.

The owner-only RPCs prepare the selection against the current Life generation, then verify the approved `S256` authorization and register the client, decisions and grants in one transaction. The browser returns the code after that transaction succeeds. An identical retry uses the same receipt. A stopped policy and stale generations block finalization. A fresh selection replaces that client's earlier standing grants. Denial writes no grants. Clearing an interrupted approval revokes standing grants and prevents older prepared approvals from taking effect.

| Done | Verification |
| --- | --- |
| Show the authorization request and choose standing scopes | `oauth-consent.spec.ts` checks the built route, the displayed client, registered callback and OAuth scopes, the Beta gate, frame blocking, and all six options with only browser selected. |
| Write `life_clients` and `life_grants` | The browser test checks both tables after a real approval and a lost write-response retry. `life-oauth-consent.mjs` verifies the fixed scope list, owner and client checks, grant lifetimes, zero scopes, scope replacement, retries, and Stop. |
| Approve or deny through Supabase OAuth 2.1 | The browser test checks PKCE, replay, denial and state. It also checks that an interrupted approval requires fresh explicit consent before a code reaches the client. |
| Make Money reuse possible | `ConsentForm` accepts a scope catalogue and decision callback. `loadConsent` and `decideConsent` use the provider for both outcomes. Life's catalogue and writer are passed separately. |

## Owner dashboard settings

In project `yemqnhnztlbyxmjxidis`, use **Authentication → URL Configuration** to set the Site URL to `https://mymayankyadav.github.io/lemma/` and add `https://mymayankyadav.github.io/lemma/oauth/consent/` to Redirect URLs. Under **Authentication → OAuth Server**, set **Authorization Path** to `/oauth/consent/` and leave dynamic registration off. Register each client's exact callback under **Authentication → OAuth Apps** and configure authorization code with `S256` PKCE. Turn on **Enable OAuth 2.1 Server** after the deployment and first-party API isolation prerequisites are met. [Setup and test commands](../operations/life-oauth-consent.md)

## Remaining

The PR includes the consent UI, recovery logic, tests and setup notes. The verification above uses the local integration. The PR needs Control to widen the scope to include the static route, Vite integration, core beta flag and additive migration. The browser and SQL acceptance tests require those files. Hosted activation also requires first-party API isolation for OAuth client tokens.

Recovery still has a race across the Life transaction and Supabase Auth. The Life transaction checks the exact approval the owner reviewed. The subsequent Auth request revokes the client's current approval by client ID. A new approval made between those actions can be revoked by the earlier request. [Supabase Auth revocation handler](https://github.com/supabase/auth/blob/v2.199.0/internal/api/oauthserver/handlers.go#L609-L628)
