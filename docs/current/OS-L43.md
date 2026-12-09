## OS-L43 · Account search index

`20261222004000_search_01_index.sql` creates `search_documents` with a 2,000-character body limit, weighted title and body vectors, a GIN index, an owner/kind/date index and unique source keys. The private, fixed-path definer trigger synchronizes each source change. The one-time backfill uses the same projection in batches of up to 500 and leaves existing index rows intact on replay. Both write paths target the derived table.

`search_everything` executes with the authenticated caller's privileges. Owner-only RLS retains the source visibility rules for archived Paths, active Reader sections, and first-party Life access and retention. The RPC quotes the lexemes of whitespace-delimited words, prefixes the final searchable word, ranks title and body matches with recency and generates headlines for the selected results. Query processing is read-only. Table grants deny browser writes and function grants restrict the RPC to authenticated callers.

| Kind | Source projection |
| --- | --- |
| `card`, `concept`, `project` | Study note fronts and backs, concept names and blurbs, and Path titles and goals. |
| `source`, `book`, `book_section` | Study source metadata, Reader book metadata, and active section titles and labels. |
| `task`, `calendar_block`, `deadline`, `proposal` | Task and Calendar records and Study and Life proposals. |
| `note`, `pinned_answer` | Reader note marks and Life note proposals. Reader pins answered turns to the original passage, so their questions and saved replies supply pinned answers. |
| `memory`, `collection`, `collection_row`, `capture` | Life memories, collections and their rows, and Quick Capture and Life capture records. Collection row identities include owner, collection and position. |
| `activity`, `mail` | Life activity, including saved web titles and links, and mail subject and snippet. |

Saved collection rows, captures and web activity match by saved hostname and path words. Their source URLs are returned for navigation. Sources and memories have in-app destinations because their deployed schemas lack external URL fields. Money and native browser history and bookmarks stay on their existing paths. `research_report` is reserved for OS-L47 because the current database has no durable research-report source.

`src/data/search/searchEverything.ts` provides the typed, abortable client call for OS-L44. Demo and offline searches return an empty result locally.

- `node tests/mcp/sql/search-index.mjs` passed using PGlite 0.5.13. It applies all migrations and runs `supabase/tests/search_01_index.sql`. Coverage includes source projections and lifecycle, owner isolation and write grants (S-14), source visibility during archive and expiry, prefix matching, query metacharacters, link metadata, bounded text and an unchanged replay of the backfill.
- `npm test -- --maxWorkers=2 tests/unit/data/searchEverything.test.ts` passed all four tests for the RPC envelope, Unicode query boundary, defaults, cancellation, offline behavior and live errors.
- The opt-in `SEARCH_INDEX_PERF=1` run emitted `perf-report (non-blocking) search_everything: 50000 rows, 40 results, 102.8 ms`. The warmed PGlite query used one account with 50,000 synthetic task documents. This is an observation without a timing assertion, recorded locally because the shared hosted workflow's SQL list is protected.

Independent self-review also exercised the existing typed collection command. The projection now selects declared URL cells by their key (or name), preserving column order, and keeps query tokens out of searchable text. The regression in `tests/mcp/sql/search-index.mjs` approves a collection through `life_save_collection`, verifies path/host lookup for both key shapes, checks first-party access, and verifies cascade deletion. The real-migration PGlite acceptance suite passed after the fix.

Declared text, number and boolean cells are searchable. Each saved URL stays paired with its column and the collection name. A URL match opens that saved address, a row-text match uses the primary address, and a match spanning several addresses opens the Collections page. A URL-only row uses the selected address's hostname and path as its result title. Link results have separate identities for pinning and prior-open counts while the index keeps one record per collection row. The real-migration fixture verifies titled and URL-only Reference matches, mixed row-text/path queries, the Product page fallback, distinct result identities, an edited Reference, cascade deletion, and exclusion of URL query tokens. Timed deadlines open the correct day in the Calendar account timezone through invoker-RLS reads, including after a timezone change.

Nothing left for the deployed source schema.
