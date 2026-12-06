## OS-L12 Life integrations and sync

Settings › Integrations connects Gmail, a public YouTube query, up to five arXiv queries and a GitHub username. Disconnect stops future reads. Gmail disconnect clears the Vault token and asks Google to revoke it. Previously indexed rows expire on their existing schedule. Gmail keeps redacted sender display names, subjects and snippets of at most 200 characters. The index removes e-mail addresses, labelled and recognized street addresses and phone numbers with international digits and separators. Account security mail gets a generic title and an empty snippet. The request excludes body and attachment fields. The worker extracts seminars and deadlines, and Life can open a calendar draft for the owner to confirm. Public video, paper and repository links appear in Life › Web.

The database schedules `lemma-life-sync` every five minutes. The Edge worker takes leases for due sources, and a reconnect or disconnect invalidates the previous lease. Gmail and GitHub refresh hourly, with earlier Gmail runs to continue a page. YouTube and arXiv refresh every six hours. A database reservation caps the project at 100 YouTube search calls per Pacific day. [YouTube quota reference](https://developers.google.com/youtube/data/determine_quota_cost)

### Owner configuration

Set these entries in Supabase project `yemqnhnztlbyxmjxidis` under **Vault**. [Supabase Vault](https://supabase.com/docs/guides/database/vault)

| Vault name | Value |
| --- | --- |
| `life_sync_google_client_id` | Google Cloud OAuth **Web application** client ID. Enable the Gmail API and add the redirect URI below. |
| `life_sync_google_client_secret` | The matching Google OAuth client secret. |
| `life_sync_youtube_key` | A Google Cloud API key restricted to **YouTube Data API v3**, on a dedicated project or quota allocation for this worker. |
| `life_sync_github_token` | A GitHub token for the public events endpoint. Use a fine-grained token with public repository access and no write permissions. |
| `life_sync_cron_secret` | A random string of at least 32 characters shared only with the Edge function. |

In **Edge Functions › Secrets**, set `LIFE_SYNC_CRON_SECRET` to the same value as the last Vault entry. Set `LIFE_SYNC_APP_URL` to `https://mymayankyadav.github.io/lemma/`, the web workspace URL. Supabase supplies its three built-in URL and key settings to the function. Per-account Gmail refresh tokens are written into Vault automatically after OAuth consent.

Set the authorized redirect URI to `https://yemqnhnztlbyxmjxidis.supabase.co/functions/v1/life-sync`. Use `https://www.googleapis.com/auth/gmail.readonly`. Keep the Google consent screen in Testing mode until verification. Add the beta accounts as test users and reconnect each account after its seven-day refresh token expires. [Google OAuth refresh token expiry](https://developers.google.com/identity/protocols/oauth2#expiration)

The Supabase workflow deploys `life-sync` with the gateway JWT check disabled after its source reaches `main`. The function verifies signed-in workspace sessions for Settings and checks the shared secret for cron. [Deployment registration in #1992](https://github.com/Mymayankyadav/lemma/pull/1992)

The Google callback stages a one-time code. The originating Lemma tab confirms it under the same signed-in owner with a separate proof before the worker redeems the code using PKCE. The parser uses dates associated with the deadline or seminar. The calendar draft asks the owner to confirm any missing or ambiguous date or time.

`life-sync.test.ts` exercises all four recorded API fixtures, redaction, Google OAuth and quota handling. Regression cases include numeric, alphanumeric and dotted sign-in or verification challenges, instructions in either order, a security subject paired with a short code snippet, fullwidth digits, apartment and multiline postal addresses, addresses introduced with “is”, comma-punctuated street numbers, PO boxes and comma-separated phones. Ordinary course identifiers, dated reminders that ask the reader to sign in and invitation wording retain their visible details and calendar event. Supplemental Node checks of the production parser passed these cases in this continuation.

The privacy cases also cover grouped sign-in codes, “the following code” instructions and street names with prefixes such as Rue and Calle, while keeping an adjacent calendar date. Deadline extraction recognizes a bare month after “due” and an object in “submit your essay by”; causal “due to” wording stays ordinary mail. These regressions pass through the production parser in the supplemental Node checks and are committed in `life-sync.test.ts` for CI.

Code labels and instructions share punctuation handling, including quotes and dashes, and values can precede their label. Civic numbers share support for letter suffixes, slash components and ranges. The expanded 21-case production check covers these forms and preserves course codes, catalogue references and dated notices. Relative or undated “due” deadlines retain an Add action with date/time confirmation. Date-only source events persist their original civil date; UTC-to-Honolulu and UTC-to-Kiritimati SQL regressions prove that travel preserves it, and confirming an exact time clears that date-only metadata.

The latest privacy regressions cover authentication qualifiers between “code” and its value, auxiliary wording such as “finish signing in”, and explicit temporary account-access or single-use code labels. Street-first postal forms reuse the civic-number grammar across English, French, Spanish and German names. The name scan stops at sentence and calendar boundaries, preserving Route 24 instructions and adjacent seminar dates. All 42 cases in the expanded production-parser check pass; equivalent cases are committed in `life-sync.test.ts`, including both exact review reproductions under a neutral subject.

The authentication matcher also shares complete login purposes: “log in”, “log into your account” and “log in to your account”, with bounded named account or workspace destinations. Regressions cover the code before or after the purpose, qualified code labels, “with” instructions and a subject-bound snippet. A course reference followed by a separate account-login RSVP reminder stays visible.

Sign-in events and requests are also targets of confirmation, verification, validation, approval and authorization. Value-bearing access and recovery code labels share both token orders, while a notice that only mentions a future access code stays readable. Contextual building identifiers such as `B-17` require a delivery or venue cue and a postal continuation before redaction. The additional 64-case production check covers these credential and address families with ordinary course, room and transport controls; equivalent regression cases are in `life-sync.test.ts`.

Code labels now share their determiners, and a bounded app, browser or form phrase can sit next to the authentication purpose. Civic numbers and locality/postcode evidence also identify postal addresses without a known street suffix. The additional 35-case production check preserves course references, online meeting locations and calendar dates. All earlier privacy matrices still pass.

Value-bearing authentication labels also cover verification numbers, authorization codes and two-step or multi-factor qualifiers, in either token order and when the label is in the subject. A venue/location label with a civic number and locality identifies postal addresses without a postcode. The new 102-case production check retains booking references, value-free notices, online venues and dates; equivalent regressions are committed in `life-sync.test.ts`. Passing the exact two credential fixtures and the seminar venue fixture through `life_sync_finish` and reading `life_mail_index_v` confirms that neither code nor the street/locality survives, while the seminar keeps its exact time and owner visibility.

A date-only subject can introduce a more precise event time or offset in the snippet, including a bare date/time snippet. Compatible lower-precision candidates are removed before ambiguity is assessed. Different days, times or offsets and unresolved named zones still require confirmation; unrelated publication and registration dates remain excluded. The production parser passes 44 checks of these field combinations, with regressions in `life-sync.test.ts`.

`life-today.mjs` verifies the deployed schema against a disposable database and a Vault-shaped fixture, including token rotation, owner visibility, the 100-call limit and stale leases; it passed here with PGlite 0.5.13. `life-integrations.spec.ts` verifies connect, persistence and disconnect for each source in the example workspace. The Vitest and browser suites await CI because the frontend dependencies could not be installed within the local disk limit.
