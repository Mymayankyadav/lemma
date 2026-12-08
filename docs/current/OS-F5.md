## OS-F5 · The Lemma bar

This bundle builds the account search index, the flagged Lemma bar, and the Android browser providers in that order. Each member records its verification in its own current note.

Continuation: `chat-701220#mp5e` continues PR #2053 on its existing branch. The Builder rules, current member specs and Control notes, prior PR description, branch note, and complete discussion/review history were read before changing code. No earlier hand-off or verdict was posted.

The complete bundle remains in this PR: OS-L43, OS-L44, then OS-L45. Independent self-review and Done-by-Done verification are recorded below.

### Delivered members

| Member | Change and Done evidence |
| --- | --- |
| OS-L43 | Additive index, all available source projections, owner/source RLS, explicit write revokes, safe literal-prefix invoker RPC, single trigger synchronization, batched idempotent backfill and typed empty demo/offline client. `supabase/tests/search_01_index.sql`, the real-migration PGlite harness and the client unit tests verify isolation, privileges, lifecycle, prefix/metacharacter input and replay. The final 50,000-document non-blocking smoke returned 40 results in 62.6 ms. `docs/current/OS-L43.md` records every source mapping and absent research schema. |
| OS-L44 | Default-off/beta-on flag; common Search event and keyboard opening; phone/full-screen and wide/640 px overlay; safe intent/answer/Money providers; reversible extensible commands; parallel deadlines and stable ranked groups; keyboard and Back state; device recents/pins/counts and privacy clear. The member note maps the Done lines to engine, command, mounted UI, privacy and Playwright tests. |
| OS-L45 | Exact A23 signatures and independent feature detection, background opening, Personal browser data, settings/secret-guarded suggestions, provider deadlines, Browser and tabs scopes, unified saved links, settings opener, and the approved launcher query route. Pinned fixtures, fake native transport, mounted bar and router tests verify present/absent/error/slow cases, Private exclusion, S-14 and flag off. |

Built against: `Mymayankyadav/lemma-android#28` at `4ea4fa3ca14067c151bf01e4bf32035a273b893b`, using the JSON-equivalent A23 fixture at `tests/fixtures/android/a23-search.json`.

### Verification

The affected unit selection passes all 374 tests across 36 files, including the final review repairs. It covers search, the client wrapper, platform and Android adapters, flags, mounted bar/phone/shortcut/Spend/Undo/privacy tests and adjacent navigation and Money search. Unit evidence includes actual demo API writes and Undo for commands. Typecheck, production build with PWA/asset checks, lint (3,265 files) and `git diff --check` pass.

The real-migration PGlite 0.5.13 acceptance suite is `tests/mcp/sql/search-index.mjs`; its `SEARCH_INDEX_PERF=1` mode records the non-blocking timing above. Adjacent SQL suites also pass: `reader-search.mjs`, `reader-access.mjs`, `life-today.mjs` and `account-delete.mjs`.

The new Playwright suite covers 390×844 and 1180×820 in both themes, including captures, opening, typing, grouping, Tab, Escape and Back. It also covers flag off, Spend/Undo and scrolling 20 expanded rows while retaining the phone footer. All nine cases across this suite and `v7-n190-search.spec.ts` were discovered, but could not run: Chromium is absent and the browser download returned HTTP 403. No retry, skipped test, threshold change or protected CI edit was made. CI runs the browser checks on the published head. Android device tests are not runnable here (no KVM).

### Independent self-review

Three fresh GPT-6.2 Sol Max subagents, none of whom wrote implementation code, reviewed the whole diff against `REVIEW.md` and all three member specs. The implementation itself used the three requested GPT-6.2 Sol Max subagents.

| Round | Blocking findings fixed with regressions |
| --- | --- |
| 1 | Six: full Money grammar privacy, real Spend entry points, reachable command Undo, new-review Undo, explicit offline local Browser search, and typed collection URLs. |
| 2 | Seven: labelled-code suggestions, signed ledger-amount privacy, snapshot-error classification, financial addresses, typed collection text/multiple links, timed-deadline destinations, and signed date answers. |
| 3 | Three: raw Money matching before display masking and shared amount notation, clearing recognized scope prefixes, and the phone's flex constraint for expanded results/footer reachability. |

All reported blockers are fixed. The final round's Money and scope regressions failed before their fixes and pass afterwards; the expanded-results browser regression is present but awaits CI's browser. Review stopped at the required three-round cap, with no fourth review and no reported blocker left open.

### Notes for Control

- The current schema has no durable research-report source; its kind is reserved for OS-L47, as the member spec's source-availability check permits. Existing source and memory tables lack external URL columns; their index rows use their app destinations.
- A23's pinned bridge accepts a URL and returns suggestion strings, without a configured-engine query submission. Core opens the Google search destination through the advertised phone opener; selecting the phone's configured engine needs an A23/B28 contract action. This is isolated to the adapter and recorded against the exact dependency head.
- The 50,000-row timing is recorded locally and the harness emits a `perf-report` record. Adding it to the hosted performance workflow requires Control because that workflow is protected.

Nothing left in the Core implementation against the published schema and pinned A23 contract. The exact contract and execution gaps are listed above; no member was split into another PR.
