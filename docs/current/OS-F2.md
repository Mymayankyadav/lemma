## OS-F2 Life hub, navigation, Today's Life card, life-sync and the morning brief

This bundle builds on the Life data layer in #1987. Each release flag defaults off. Beta testing enables `life`, `osNav` and `lifeBriefing` on that device.

| Member | Shipped | Verification |
| --- | --- | --- |
| OS-L10 | Activity and Needs You, Mail and calendar drafts, the existing Money screen, Web collections and Memory review in the Life hub. | `life-feed.test.ts` and `life-hub.spec.ts`, including contrast and 320 px at 200% text size in both themes. |
| OS-L13 | Five-destination navigation, Study, the Progress Life section, Library links and a persistent Beta choice of Option A or B. | `os-navigation.spec.ts` checks navigation and geometry at 320, 700 and 1100 px. |
| OS-L11 | A compatible `home_summary()` replacement and an optional Life card with a single Money row. | `life-today.mjs` checks Home, exam and Money compatibility and owner access. `life-today.spec.ts` checks requests, the DOM budget, four rows and the hide setting. |
| OS-L12 | Gmail read-only index, YouTube search, arXiv queries and GitHub public activity through the `life-sync` worker. | `life-sync.test.ts`, `life-today.mjs` and `life-integrations.spec.ts` cover the recorded providers, OAuth, Vault, quota, redaction and Settings. |
| OS-L24 | Morning brief, weekly review and a copyable `life_context` for a chat narrative. | `life-brief.test.ts` and `life-brief.spec.ts` exercise the report rules, demo data and chat context. |

### Continuation after the base merged · 6 December 2026

[OS-F1 PR #1987](https://github.com/Mymayankyadav/lemma/pull/1987) is merged. Merge commit `901b8bb224c12d5d27132bd2792492b597db37d3` preserves the previous OS-F2 head `45d5463d6d4fcb1c3ad0666befd89cff45948105` and main `276e9e61852c1d5f51ec515a538c3e3651727d1e` as its two parents. No rebase or force-push. Main's phone-capture, OAuth fixture, browser-link and Reader changes are retained; previously merged migrations and protected paths match main.

This continuation adapts daily usage reads to the merged `dimension`/`key` schema, avoids double-counting category and app totals, and reads every day of a full week within the API cap. It also keeps date-only seminars visible through their local day and extends the navigation geometry audit to both Beta layouts. The new regression cases are in `life-daily.test.ts`, `life-brief.test.ts` and `os-navigation.spec.ts`.

Gmail now suppresses ordinary sign-in challenges and redacts additional postal-address and phone formats while retaining dated RSVP reminders. Cold Today batches its Home, Settings, device setup and journal checkpoint in one first-party RPC; the browser budget counts every REST and Edge request. Tests cover returning sessions, later polling, command claims, offline hydration and account changes.

The next review fixes independently bounded Activity decision groups, apartment and multiline address redaction, additional ordinary verification-code wording, and date-only Today events after their placeholder time. Account bootstrap and a changed browser time zone now share one setup RPC, keeping a returning owner within the three-request Today budget. Each correction has a regression case in its member's tests.

Further review coverage adds grouped codes, prefixed street addresses and ordinary due/submit deadline wording. Today now revalidates on return from Calendar, while pending or late original reads cannot overwrite a newer visit. The hook regressions retain one shared cold read and show the saved blocks while the updated schedule loads.

Additional coverage shares code-label punctuation and civic-number grammar, keeps relative deadlines available for date confirmation, and preserves date-only events across time-zone changes in every Life surface. OS navigation keeps its Library links and valid destinations when Life data is independently off. Non-Beta Today retains its existing local review estimate within the same request budget.

The latest privacy review adds authentication qualifiers and auxiliary sign-in wording, plus postal addresses that put the street before the civic number. Shared grammar covers the reported failures and related English, French, Spanish and German forms while retaining ordinary course, RSVP and route notices. Each finding has committed parser regressions under a neutral message subject.

Complete login purposes share joined and split prepositions and bounded account destinations, so “log into your account” and “log in to your account” work in every instruction position. The regression matrix retains ordinary academic references followed by a separate login reminder.

The latest review adds sign-in confirmation targets, value-bearing access and recovery codes, and delivery or venue addresses with alphanumeric building identifiers. Postal continuation distinguishes these addresses from ordinary room and transport labels. Existing Beta audits now follow Study and its sections, all twelve Library links and all eleven Settings sections while preserving their focus, geometry, motion, first-frame and timing assertions.

Activity now pages deliveries and the weekly feed independently, applying each group filter before the owner/date window is paged. A busy source cannot make the other group appear empty, and Load more advances only streams with more rows. Gmail redaction also handles definite code labels, bounded app/form wording and postal addresses identified by a civic number and locality/postcode. Repeated compatible event dates refine to the available time or offset; conflicting evidence still requires confirmation.

Authentication code and number labels now share purpose and factor qualifiers, including a subject label paired with a bare snippet value. Explicit venue labels recognize civic addresses with a locality even without a postcode. The regression cases preserve booking references, online venues and adjacent calendar dates.

### Verification in this continuation

- `node scripts/ci/lint.mjs`, `npm run contracts:gen -- --check` and `git diff --check origin/main` pass.
- Supplemental Node 24 checks execute the production Life feed and daily adapters, flag/navigation preferences, all four recorded sync providers, OAuth/cron and quota paths, and briefing/context rules. The daily adapter checks cover 1,400 usage rows and reproduce the old `app_category` failure before the fix. These checks use transport/runtime stubs and are not reported as Vitest, browser or SQL runs.
- A supplemental check using the real Query Core 5.105.0 client passes shared startup, zero/nonzero one-shot checkpoints, the account-setup barrier, stale saved copies, account fences, navigation/error fallbacks and the production device runner's recovered/polled command claims and acknowledgements.
- Direct production-adapter checks pass both crowded Activity decision groups and the Today setup path for Asia/Kolkata, including unchanged flag-off/other-route behavior, missing-endpoint fallback and an authorization rejection without a fallback write. Production parser checks pass the new privacy cases while preserving ordinary course and calendar notices.
- A supplemental check of the actual `useHome` hook with Query Core reproduces the prior stale re-entry and late-response races, then passes the corrected settled, pending-read and late-boot paths for both hash events and ordinary router pushes. Further parser checks pass grouped codes, prefixed postal addresses, due/submit deadlines and the causal due-to control case.
- An expanded 21-case production parser check passes code-label order, punctuation and quotes, civic-number suffixes/ranges and ordinary notice controls. Production estimate and gate checks pass the no-extra-request review estimate and independent navigation flag behavior. The committed SQL travel regression passes westward/eastward civil-date preservation and later exact-time confirmation.
- The expanded 42-case production parser check passes qualified authentication challenges and street-first addresses, with positive controls for course identifiers, catalogue references, RSVP instructions and route numbers beside dates.
- A further production-parser matrix passes 100 complete-login-purpose cases and retains all 12 ordinary-notice controls. Fifty representative cases across the instruction positions are committed in `life-sync.test.ts` and also pass directly through the production parser here.
- The additional 64-case parser matrix passes confirmation targets, value-bearing code labels and contextual building addresses, with ordinary-notice controls. Node parses the changed TypeScript source and audit specs successfully; this is a syntax check, not a TypeScript typecheck or browser run.
- The next 35-case privacy matrix and 44 calendar-field checks pass. A production-adapter check with real Query Core verifies both directions of crowded Activity groups, tied timestamps, civil-date boundaries, dismissed-row exclusion and independent lookahead paging. The committed live browser fixture applies the request's group, offset and limit, so the old global page fails before Load more; browser execution remains with CI.
- The additional 102-case privacy matrix and all 141 earlier credential/address checks pass. A production parser → `life_sync_finish` → owner Mail index check confirms that both reported authentication values and the postcode-free venue address are absent from persisted fields; the seminar retains its exact time and importance, and the connector cannot read these rows.
- TypeScript, the production build, focused/affected Vitest, Chromium application e2e and the full design/surface audit could not run: the checkout has no frontend dependencies, and free disk space has fluctuated between zero and 128 MB. `npm run typecheck` reports `tsc: not found`; `npm test` reports `vitest: not found`; the surface audit requires `typescript`. Chromium is installed, but the application and its pinned Playwright test dependency are not built/installed.
- With an isolated PGlite 0.5.13 runtime, `life-today.mjs`, `first-study-upgrade.mjs` and `oauth-client-realtime.mjs` pass. This includes the new startup RPC's time-zone setup, device recovery, owner isolation and journal checkpoint assertions, date-only Today events, Home/Money compatibility and Life Sync OAuth/Vault/quota coverage.
- `life-data.mjs` and `life-embedding.mjs` cannot start Docker; `life-oauth-consent.mjs` requires an unavailable isolated PostgreSQL service. Deno is not installed for the Edge check. Device tests are not runnable here (no KVM). A small TypeScript/React Query install exhausted disk during extraction; incomplete packages and its download cache were removed. The working PGlite and Query Core runtimes are isolated from the repository and do not change its dependencies.
- Earlier verification on `45d5463d` recorded 73 focused Vitest tests, 27 Chromium checks and the Life Today/Data/Embedding/First Study/OAuth Consent SQL suites passing. Those results describe the prior head, not this continuation. CI's fast-gate runs the unavailable suites on the new head under the current Builder protocol.

Nothing left.

The protected scope check recognizes bundle titles, and the Supabase workflow deploys `life-sync` once its source reaches `main`. [Merged Control PR #1992](https://github.com/Mymayankyadav/lemma/pull/1992)

The Owner sets the provider and cron credentials using the [OS-L12 setup](./OS-L12.md).
