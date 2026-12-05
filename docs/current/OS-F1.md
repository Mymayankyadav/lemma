## OS-F1 · Life data layer

| Member | Delivered | Verification |
| --- | --- | --- |
| [OS-L7](OS-L7.md) | Owner-scoped source, site, activity and mail tables. Receipt-backed `life_command` actions, canonical HTTPS origins, dedupe and expiry. | `life_03_data.sql` checks owner and OAuth access, both arrival orders, receipt replay, origin bounds and retention. |
| [OS-L8](OS-L8.md) | Owner-only memories and Life proposals. `inbox_items_v` keeps the original study and money contract and adds Life rows. | `life_04_memory_inbox.sql` compares the original and replacement views and checks Life reads. The existing Inbox browser specs exercise the study flows. |
| [OS-L17](OS-L17.md) | Device keys, commands and results. Owner-only site groups and rules. Browser sessions, audit, fixed action prohibitions, purge jobs and atomic Stop. | `life_02_devices.sql` and `life_08_browser.sql` check protocol compatibility, RLS, OAuth refusal, order and payment constraints, Stop and retention. |
| [OS-L9](OS-L9.md) | Health and usage tables, per-device hashed capture credentials and a text, URL and file capture endpoint. Settings token management and the Apple Shortcut instructions. | `life_05_capture.sql`, `life-capture.test.ts` and `life-capture-settings.spec.ts` check Inbox delivery, hashing, revocation, size limits and access to older credentials. |
| [OS-L20](OS-L20.md) | Collection proposals, atomic saves and CSV exports. Memory categories with owner-controlled chat visibility. | `life_09_collections.sql` checks the category filter, grant audit and rollback. `life-collections-memory.spec.ts` checks the save, CSV, category switch and pagination. |
| [OS-L23](OS-L23.md) | A pgvector index, a revision-aware webhook and `gte-small` worker, and blended memory search. | `life-embed.test.ts` checks fixed vectors and lexical fallback. `life_07_embeddings.sql` checks ranking, privacy, webhook contents and overlapping deliveries. The existing upgrade and registry tests exercise environments without pgvector. |

Run `tests/mcp/sql/life-data.mjs` with the disposable PostgreSQL 17 service and `tests/mcp/sql/life-embedding.mjs` with Docker. The latter starts its own pgvector database. PR gate and main CI discover both runners through `tests/mcp/sql/*.mjs`. The standard unit and Playwright runners discover the function, Settings, Inbox and Life tests.

Control still needs to enable `OS-F<n>` titles in the protected base gate, register `capture` and `embed` in the protected Supabase deployment workflow, and provision the shared Vault and Edge webhook secret. The OS-L17 template path in the control repository was unavailable, so the browser migration follows the member specification and committed wire contracts directly.
