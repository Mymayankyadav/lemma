## OS-L15 · OAuth consent page and Supabase's OAuth server

The consent page displays the verified client, signed-in account, callback and requested OAuth scopes. Its separate Life permissions use the six OS-L6 scopes. `life.browser` is selected by default. Life data access, proposals, Watch and Lookup require explicit selection. The `oauthConsent` flag defaults off and is enabled on Beta testing devices.

The owner-only RPCs prepare the selection against the current Life generation, then verify the approved `S256` authorization and register the client, decisions and grants in one transaction. The browser returns the code after that transaction succeeds. An identical retry uses the same receipt. A stopped policy and stale generations block finalization. A fresh selection replaces that client's earlier standing grants. Denial writes no grants. When Supabase reuses an earlier sign-in approval, the page still requires a decision on the Life scopes for the current request. [Supabase Auth authorization handler](https://github.com/supabase/auth/blob/v2.199.0/internal/api/oauthserver/authorize.go#L231-L269)

| Done | Verification |
| --- | --- |
| Show the authorization request and choose standing scopes | `oauth-consent.spec.ts` checks the built route, the displayed client, registered callback and OAuth scopes, the Beta gate, frame blocking, and all six options with only browser selected. `flags.test.ts` verifies the default and Beta flag values. |
| Write `life_clients` and `life_grants` | The browser test checks both tables after a real approval and a lost write-response retry. `life-oauth-consent.mjs` verifies the fixed scope list, owner and client checks, grant lifetimes, zero scopes, scope replacement, retries, and Stop. |
| Approve or deny through Supabase OAuth 2.1 | The browser test checks PKCE, replay, native denial and state. It also checks that a new request after an interrupted approval requires an explicit Life decision. Reused sign-in approvals keep the original provider consent and return a code only on Life approval. |
| Make Money reuse possible | `ConsentForm` accepts a scope catalogue and decision callback. `decideConsent` delegates pending requests to Supabase. Life's catalogue and writer are passed separately. |

The consent page uses Lemma's shared light and dark palette, verified by the static design rules. SQL migration replays load the GoTrue OAuth tables and the PostgREST connection role before applying the consent migration and the token boundary. `oauth-client-token-boundary.mjs` checks the merged schema.

## Owner dashboard settings

In project `yemqnhnztlbyxmjxidis`, use **Authentication → URL Configuration** to set the Site URL to `https://mymayankyadav.github.io/lemma/` and add `https://mymayankyadav.github.io/lemma/oauth/consent/` to Redirect URLs. Under **Authentication → OAuth Server**, set **Authorization Path** to `/oauth/consent/` and leave dynamic registration off. Register each client's exact callback under **Authentication → OAuth Apps** and configure authorization code with `S256` PKCE. Turn on **Enable OAuth 2.1 Server** after OS-L15, OS-L15b and OS-L15c have merged and deployed. [Setup and test commands](../operations/life-oauth-consent.md)

## Remaining

Nothing left for OS-L15. Hosted activation remains an Owner step after the consent route and both token boundaries are deployed. [OS-L15b](https://github.com/Mymayankyadav/lemma-control/blob/main/specs/OS-L15b.md) · [OS-L15c](https://github.com/Mymayankyadav/lemma-control/blob/main/specs/OS-L15c.md)
