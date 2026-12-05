## OS-L23 · Memory embeddings and blended search

A database webhook queues the owner, memory ID and content revision for the `embed` Edge Function. The worker reads only that pending revision and uses Supabase's built-in `gte-small` model. Content edits clear the old vector. A stale or repeated delivery cannot overwrite the current vector, and the queue retries missed deliveries. [Supabase built-in inference](https://supabase.com/docs/guides/functions/ai-models)

Memory search combines PostgreSQL text rank with cosine similarity and applies the grant and category filters to both candidate lists. Supabase installs the indexed vector column, which stays outside the owner Data API projection. Databases without pgvector retain lexical search.

`life-embed.test.ts` exercises the worker with fixed vectors and the search adapter's text fallback. `life_07_embeddings.sql` runs on PostgreSQL 17 with pgvector and checks ranking, category filtering, webhook contents, stale writes and two overlapping deliveries. The shared PostgreSQL and PGlite suites verify that the full migration history also applies with lexical search when pgvector is absent.

For deployment, register `embed` with the legacy gateway JWT check disabled. Configure the same random secret of at least 32 characters as the Supabase Vault entry `life_embed_webhook_secret` and the Edge Function secret `LIFE_EMBED_WEBHOOK_SECRET`. The database dispatches pending work when the matching secrets are available.
