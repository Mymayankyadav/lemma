## OS-F5 · The Lemma bar

This bundle builds the account search index, the flagged Lemma bar, and the Android browser providers in that order. Each member records its verification in its own current note.

Continuation: `chat-701220#mp5e` continues PR #2053 on its existing branch. The Builder rules, current member specs and Control notes, prior PR description, branch note, and complete discussion/review history were read before changing code. No earlier hand-off or verdict was posted.

The complete bundle remains in this PR: OS-L43, OS-L44, then OS-L45. Independent self-review and Done-by-Done verification are recorded here before Ready.

### Delivered members

| Member | Change and Done evidence |
| --- | --- |
| OS-L43 | Additive index, all available source projections, owner/source RLS, explicit write revokes, safe literal-prefix invoker RPC, single trigger synchronization, batched idempotent backfill and typed empty demo/offline client. `supabase/tests/search_01_index.sql`, the real-migration PGlite harness and the client unit tests verify isolation, privileges, lifecycle, prefix/metacharacter input and replay. The 50,000-document non-blocking smoke took 98.8 ms. `docs/current/OS-L43.md` records every source mapping and absent research schema. |
| OS-L44 | Default-off/beta-on flag; common Search event and keyboard opening; phone/full-screen and wide/640 px overlay; safe intent/answer/Money providers; reversible extensible commands; parallel deadlines and stable ranked groups; keyboard and Back state; device recents/pins/counts and privacy clear. The member note maps the Done lines to engine, command, mounted UI, privacy and Playwright tests. |
| OS-L45 | Exact A23 signatures and independent feature detection, background opening, Personal browser data, settings/secret-guarded suggestions, provider deadlines, Browser and tabs scopes, unified saved links, settings opener, and the approved launcher query route. Pinned fixtures, fake native transport, mounted bar and router tests verify present/absent/error/slow cases, Private exclusion, S-14 and flag off. |

Built against: `Mymayankyadav/lemma-android#28` at `4ea4fa3ca14067c151bf01e4bf32035a273b893b`, using the JSON-equivalent A23 fixture at `tests/fixtures/android/a23-search.json`.

### Verification

The build, typecheck, lint, selected SQL acceptance and affected unit suites pass. Unit evidence includes actual demo API writes and Undo for commands. The SQL suite applies the actual migrations; additional Reader search/ACL, Life sync and account-deletion regressions passed. Final self-review and post-review totals are recorded below before Ready.

The new Playwright suite covers 390×844 and 1180×820 in both themes, including captures, opening, typing, grouping, Tab, Escape and Back. These and the legacy search E2E were discovered, but could not run: Chromium is absent and the browser download returned HTTP 403. No retry, skipped test, threshold change or protected CI edit was made. CI runs the browser checks on the published head.

### Notes for Control

- The current schema has no durable research-report source; its kind is reserved for OS-L47, as the member spec's source-availability check permits. Existing source and memory tables lack external URL columns; their index rows use their app destinations.
- A23's pinned bridge accepts a URL and returns suggestion strings, without a configured-engine query submission. Core opens the Google search destination through the advertised phone opener; selecting the phone's configured engine needs an A23/B28 contract action. This is isolated to the adapter and recorded against the exact dependency head.
- The 50,000-row timing is recorded locally and the harness emits a `perf-report` record. Adding it to the hosted performance workflow requires Control because that workflow is protected.

Nothing left in the Core implementation against the published schema and pinned A23 contract. The exact contract and execution gaps are listed above; no member was split into another PR.
