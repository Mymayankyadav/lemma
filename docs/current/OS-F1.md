## OS-F1 · Life data layer

| Member | Delivered | Verification |
| --- | --- | --- |
| [OS-L7](OS-L7.md) | Owner-scoped source, site, activity and mail tables. Receipt-backed `life_command` actions, canonical HTTPS origins, dedupe and expiry. | `life_03_data.sql` checks owner and OAuth access, both arrival orders, receipt replay, origin bounds and retention. |
| [OS-L8](OS-L8.md) | Owner-only memories and Life proposals. `inbox_items_v` keeps the original study and money contract and adds Life rows. | `life_04_memory_inbox.sql` compares the original and replacement views and checks Life reads. The existing Inbox browser specs exercise the study flows. |
| [OS-L17](OS-L17.md) | App-device enrollment for separate P-256 signing keys, device commands and results, owner-only site groups and rules, browser sessions and atomic Stop. | `life_02_devices.sql` and `life_08_browser.sql` check Android A5's key format and fingerprint, enrollment and revocation, wire formats, access restrictions, fixed rules and audit decisions, owner-only Stop and both purge deadlines. |
| [OS-L9](OS-L9.md) | Health and usage tables, per-device hashed capture credentials and a text, URL and file capture endpoint. Settings token management and the Apple Shortcut instructions. | `life_05_capture.sql`, `life-capture.test.ts` and `life-capture-settings.spec.ts` check Inbox delivery, hashing, revocation, size limits and access to older credentials. |
| [OS-L20](OS-L20.md) | Collection proposals, atomic saves and CSV exports. Memory categories with owner-controlled chat visibility. | `life_09_collections.sql` checks the category filter, grant audit and rollback. `life-collections-memory.spec.ts` checks the save, CSV, category switch and pagination. |
| [OS-L23](OS-L23.md) | A pgvector index, a revision-aware webhook and `gte-small` worker, and blended memory search. | `life-embed.test.ts` checks fixed vectors and lexical fallback. `life_07_embeddings.sql` checks ranking, privacy, webhook contents and overlapping deliveries. The existing upgrade and registry tests exercise environments without pgvector. |

Run `node tests/mcp/sql/life-data.mjs` and `node tests/mcp/sql/life-embedding.mjs` with Docker. Each runner starts a disposable PostgreSQL 17 cluster with its own roles. The embedding runner uses pgvector. PR gate and main CI discover both through `tests/mcp/sql/*.mjs`. The standard unit and Playwright runners discover the function, Settings, Inbox and Life tests.

OS-L17 applies the browser SQL template's one-day event retention and 180-day step audit retention with the committed wire contracts and merged OS-L6 access schema. [Browser SQL template](https://github.com/Mymayankyadav/lemma-control/blob/main/plan/templates/sql/life_08_browser.sql)

Control enabled `OS-F<n>` titles and registered `capture` and `embed` for deployment on `main`. The remaining release step belongs to the Owner after merge: set the same random secret as the Vault entry `life_embed_webhook_secret` and Edge secret `LIFE_EMBED_WEBHOOK_SECRET`. Memory search uses text while the secret is pending. [Control PR #1992](https://github.com/Mymayankyadav/lemma/pull/1992)
