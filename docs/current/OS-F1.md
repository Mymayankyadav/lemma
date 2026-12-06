## OS-F1 · Life data layer

| Member | Delivered | Verification |
| --- | --- | --- |
| [OS-L7](OS-L7.md) | Owner-scoped source, site, activity and mail tables. Receipt-backed `life_command` actions, canonical HTTPS origins, dedupe and independent mail retention. | `life_03_data.sql` checks owner and OAuth access, both arrival orders, receipt replay, origin bounds, site ID collisions and independent mail expiry and deletion. |
| [OS-L8](OS-L8.md) | Owner-only memories and Life proposals. `inbox_items_v` keeps the original study and money contract and adds Life rows. | `life_04_memory_inbox.sql` compares the original and replacement views and checks Life reads. The existing Inbox browser specs exercise the study flows. |
| [OS-L17](OS-L17.md) | A5 key enrollment, versioned command claims including the v2 lookup transport, retained signed results, editable site groups, scoped browser rules, client-bound attach state, an event queue, redacted step audit and atomic Stop. | `life_02_devices.sql` and `life_08_browser.sql` check enrollment and revocation, grant and claim state, signed evidence, group inheritance, rule scopes, attach and queue ordering, lookup protocol and client binding, audit redaction, owner/OAuth access, fixed decisions, Stop and independent purge deadlines. |
| [OS-L9](OS-L9.md) | Health and usage tables, per-device hashed capture credentials and a text, URL and file capture endpoint. Settings token management and the Apple Shortcut instructions. | `life_05_capture.sql`, `life-capture.test.ts` and `life-capture-settings.spec.ts` check Inbox delivery, hashing, revocation, size limits and access to older credentials. |
| [OS-L20](OS-L20.md) | Collection proposals, atomic saves and CSV exports preserve declared column order and typed values. Memory categories have owner-controlled chat visibility. | `life_09_collections.sql` checks typed approval, rollback, category filtering and grant audit. `life-collections-memory.spec.ts` checks the save, typed CSV, category switch and pagination. |
| [OS-L23](OS-L23.md) | A pgvector index, a revision-aware webhook and `gte-small` worker, and blended memory search. | `life-embed.test.ts` checks fixed vectors and lexical fallback. `life_07_embeddings.sql` checks ranking, privacy, webhook contents and overlapping deliveries. The existing upgrade and registry tests exercise environments without pgvector. |

Run `node tests/mcp/sql/life-data.mjs` and `node tests/mcp/sql/life-embedding.mjs` with Docker. Each runner starts a disposable PostgreSQL 17 cluster with its own roles. The embedding runner uses pgvector. PR gate and main CI discover both through `tests/mcp/sql/*.mjs`. The standard unit and Playwright runners discover the function, Settings, Inbox and Life tests.

OS-L17 applies the browser SQL template's one-day event retention and 180-day step audit retention with the committed wire contracts and merged OS-L6 access schema. [Browser SQL template](https://github.com/Mymayankyadav/lemma-control/blob/main/plan/templates/sql/life_08_browser.sql)

Control enabled `OS-F<n>` titles and registered `capture` and `embed` for deployment on `main`. The remaining release step belongs to the Owner after merge: set the same random secret as the Vault entry `life_embed_webhook_secret` and Edge secret `LIFE_EMBED_WEBHOOK_SECRET`. Memory search uses text while the secret is pending. [Control PR #1992](https://github.com/Mymayankyadav/lemma/pull/1992)

### 6 December continuation

Merged `main` at `42c1ac4a65aa8686e6142870a809c53263203d89` in merge commit `48f59f9e24a41e55b78b0077ef64c5d7edab49a3`. This includes Control's OAuth provider fixture repair for [incident #2004](https://github.com/Mymayankyadav/lemma/pull/2008).

Self-review: two rounds by the independent `self_review` subagent (GPT-6.2 Sol Max). The review checked all six member specs and the full diff, including each prior Rework finding. Its one blocking finding was the L2 CHECK rejecting the agreed v2 `lookup` command. The new `life_08_browser.sql` regression failed with SQLSTATE `23514` before the correction and passed afterward on PostgreSQL 17. It exercises a client-bound lookup session and matching grant, and preserves refusal of v1 lookup, unsupported protocol/kind combinations and a different client's grant. The correction changes one CHECK in this PR's new, unmerged L2 migration.

SQL verification: all 108 entries in the PR gate inventory were verified: 104 original Node commands passed, and the four Docker-backed entries (`life-01-access`, `life-oauth-consent`, `life-data` and `life-embedding`) passed through native PostgreSQL fixture equivalents. The harness used Node 22.23.5, pinned PGlite 0.5.13 and `pg` 8.16.3, PostgreSQL 17.12, and real pgvector 0.8.0. The Realtime boundary test and full migration upgrade rehearsal passed with the repaired provider fixture from main.

Docker and Unix sockets are unavailable in this environment. Each native equivalent used a fresh disposable database and the committed fixture and migration order. The local-only setup guards ran unchanged in PostgreSQL single-user mode; the remaining original SQL, psql includes and assertions ran with `ON_ERROR_STOP=1` on a loopback-only cluster. All 14 shared-PostgreSQL commands passed under the CI image's `en_US.utf8` locale, including notification races, tutor ranking, concurrency, receipt cutover and upgrade. This also resolved the initial C-locale ranking mismatch without a product or test change. The Life fixture sequences passed all six data fixtures and the seventh embedding fixture, including overlapping webhook delivery. The final legacy Atlas comparison covered 1,696 payloads with zero differences.

Application verification:

- `npm test -- --maxWorkers=3 --reporter=dot`: 4,480 passed and one existing skip; the only failure was `audit/editor-data.test.tsx` requiring the process time zone to be UTC. `TZ=UTC npm test -- --maxWorkers=1 --reporter=dot tests/unit/audit/editor-data.test.tsx tests/unit/contract/capability-registry.test.ts` then passed all 10 cases, including the original failure and the schema checks after the correction.
- The seven directly affected unit files passed 41 cases: route loading, capability registry, flags, route prefetch, capture, collections and embeddings.
- `LEMMA_PERF=off npm run e2e` with `life-capture-settings`, `life-collections-memory`, `v7-inbox`, `v7-n150-inbox-keys`, `proposals` and `settings` passed all 44 selected Chromium cases. The expanded run passed 53 of 56 cases; both extra Room layout timeouts passed with unchanged assertions and limits when run alone.
- `VITE_ALLOW_FLAG_OVERRIDES=1 VITE_FLAGS=-v6Shell,-v7Shell npm run build`, the PWA and asset checks, `node scripts/ci/lint.mjs`, and `node scripts/v7/check-kit.mjs` passed. Deno checked `capture/index.ts`, `embed/index.ts` and `mcp/life-search.ts` with `--no-config --no-lock --cached-only --node-modules-dir=manual`, using the locked npm dependencies.

Notes for Control: the extra `v7-n157-room.spec.ts` flag-off onboarding case has an existing loading-state race. It failed twice on this branch and once in two serial runs on base `42c1ac4a`, with the same strict-mode error at line 165: both `Loading screen…` and `Loading Lemma` briefly matched the level-one heading locator. No Room code or test was changed.

Nothing left.
