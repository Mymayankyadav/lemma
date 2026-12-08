## OS-L43 · Account search index

`20261222004000_search_01_index.sql` adds a derived, owner-readable index. Search documents use title/body weights, bounded text, a GIN index and a recent-by-owner index. The RPC uses invoker rights, literal prefix search, term coverage and recency, and returns a headline for the selected results. There is no query journal. Anonymous callers cannot execute the RPC, and authenticated callers cannot write the index. Life rows retain the first-party account restriction.

The trigger and batched backfill share the source projection. App cards come from their searchable note records; the physical card rows carry scheduling state. Life note proposals supply notes. Reader sources and active section headings supply books and sections. General captures include Quick Capture and Life captures. Web activity supplies titles and link metadata, and mail supplies only subjects and snippets. Collection row identity includes the owner, collection and position.

`pinned_answer` and `research_report` are reserved kinds. Main has no durable record for a pinned answer or research report. Existing Reader answers do not distinguish pins, and the research tables belong to OS-L47. Sources and memories are searchable, but their current tables do not have a saved external URL field. Their results link to the existing app destination.

- `tests/mcp/sql/search-index.mjs` applies the actual migrations and runs `supabase/tests/search_01_index.sql`. It verifies owner isolation, RLS and privileges (S-14), prefix/filtered queries, metacharacters, source update/delete, bounded bodies, repeat backfill, heading-only Reader projection, and Life first-party access and link metadata.
- `tests/unit/data/searchEverything.test.ts` verifies the typed, abortable RPC envelope and the empty adapter in demo/offline mode. All three tests passed.
- Perf report (non-blocking): `SEARCH_INDEX_PERF=1 node tests/mcp/sql/search-index.mjs` returned 40 results from a 50,000-row PGlite index in 30.2 ms for a warmed multi-word prefix query. It has no timing assertion.

Nothing left.
