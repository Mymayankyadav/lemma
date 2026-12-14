## OS-F11 · The AI Inbox and Companion contracts: Control's backend part (step 1 of the Order)

Agent: owner-setup-control · Branch: `task/OS-F11-ai-inbox` (from `main` 8af75863) · Part L (the Inbox, Approval rules, Settings › AI, Mail's AI pieces) is not built here.

Nothing here has touched a production or hosted database. Every SQL result below ran on PGlite in this container. **Control must run the migrations against a real Postgres before merge** (`supabase/**` deploys on merge).

### What was built

**Base.** `origin/task/OS-F10-k-ai-contracts` and `origin/task/OS-F10-m-companion-contracts` merged with merge commits. Every conflict was a file that K or M touched only because they branched from `task/OS-F10-phase1` (OS-F10 parts A–C: adaptive, calendar, cards, home, money, review and settings sources, their tests, and `docs/current/OS-F10.md`); main's OS-F10 version won in each. The capability-registry JSON from `b8211745` was re-added (11 files) and extended for the new tables.

**Known defects.**
- `column reference "source" is ambiguous` (42702): it was in the *test* (`os_f10k_ai_intake.sql`, line 154). The test's own variable `source` (a new variable in this branch) shadowed `ai_item_tags.source`. Fixed by qualifying the column (`t.source`, `t.removed`, …). The migrations were not the cause.
- `An action cannot modify multiple owners` (P0001): `log_change()` allows one action per transaction and one owner per action. `today_needs_you.sql` is one transaction, and Part K's block seeded `proposals`, `life_proposals` and `money_proposals` for **both** fixture owners in one statement each, so the second owner's row hit the guard. Fixed in the fixture: the block seeds those rows with `session_replication_role=replica` (change-log triggers off) and restores `origin`. The guard is untouched.
- `os-f10k-ai-storage.mjs` needs Docker: **not run** (no Docker daemon in this container; CI runs it). Its two migrations and two SQL files, in its order, were run under PGlite instead and passed (a throwaway copy of `tests/mcp/sql/cobrowse.mjs`, not committed).

## Part K — Control

**Backend** (migrations 100–103 edited in place: they are not on main).
- *Sidecar for the new kinds.* `public.ai_requests` (kinds `spending` money, `clarify` any family, `tag` and `watch` life) plus `ai_request_effects` (what an applied request made, its 7-day undo window) and `ai_propose_receipts` (idempotency). No existing kind CHECK is altered. Row-level security is owner-only, `insert, update, delete, truncate` are revoked from `anon, authenticated`, and the account-deletion write guard is attached. A life `task` request (the default "tasks from mail") is a normal `life_proposals` row with the new metadata columns.
- *Connector.* One MCP tool, `ai_intake`, with `op` = `start`, `next`, `annotate`, `watch`, `tag`, `propose`, `finish`, `decide` (the spec's `runs.start`, `intake.next`, `intake.annotate`, `watches.update`, `tags.suggest`, `propose`, `runs.finish` and the "just do it" `decide`). It follows Research exactly: `life_ai_admit` (rate limit and grant), `life_ai_mcp` (one transaction: actor, grant, operation, audit receipt), `life_ai_record_denial`. Reads (`start`, `next`) need `life.items.read`; writes need `life.propose`. **It does not exist for an owner until `settings.flags.aiIntake` is `true`** (default off); a call is denied meanwhile and audited. Files: `supabase/functions/mcp/ai-intake.ts`, `ai-intake-input.ts`, wiring in `life-profile.ts` and `life-edge.ts`.
- *A run belongs to one OAuth connection.* `ai_runs.oauth_client_id`; `next`, `annotate`, `watch`, `propose`, `decide` and `finish` refuse another connection's run (42501). The earlier note "run ownership is not bound to the calling OAuth client" is resolved.
- *propose.* Kinds `task`, `tag`, `watch`, `spending`, `clarify`; closed payload keys; idempotent on `(owner, idempotency_key)` (same input returns the same request with `replayed:true`; changed input is refused); origin item must exist and belong to the owner; a capture origin appends the request id to `quick_captures.proposal_ids`. `tags.suggest` is a `tag` request.
- *Auto-approval.* Applies only when all hold: confidence ≥ 0.9; an undoable kind (`tag`, `watch`, `task`, `spending`); not excluded; the most specific unexpired policy (tag, then origin) is `auto` or `auto_and_tell`; its daily cap (UTC day) is not used up; for spending, `evidence {kind receipt|bank_message, fields ⊇ amount,date,merchant}`, an origin item and an account. An applied request is `approved` with `decided_by = policy:<id>` and undoable for 7 days. A rule that fails to apply (for example a duplicate tag name) leaves the request pending.
- *Write-time exclusions.* `lemma_life.ai_never_auto` refuses (42501) at `propose` any kind that names sending, replying, email, forwarding, publishing, paying, payment, transfers or moving money, investing or trading, executing, deleting, removing, sharing, granting, access, browser steps or permissions, and any `access` or `browser` family. A trigger on `approval_policies` refuses the same kinds with `mode auto`/`auto_and_tell` (access and browser keep the table CHECK, 23514). The only kinds that can ever be applied without the owner are the four undoable ones.
- *decide.* `public.approval_decide(request_id, 'approve'|'reject', edits?)` routes on the family prefix: `ai:` and `life:`-task → the sidecar (edits may change the fields of the request; a `clarify` takes `{choice_id}` or `{text}`); `study:` → `approve_proposal` / `reject_proposal`; `money:` → the ledger's `lemma_money.command` (`money_proposals` approve/reject); `life:` memory → `life_decide_memory_proposal`; other life kinds → 22023 "decide in Life"; `access:` and `browser:` → 42501 (they keep their fingerprint and device rules). The AI's "just do it" is `ai_intake decide`, recorded `ai_on_request`, only for a request made by the same run, never a `clarify`, inside the same exclusions.
- *Undo.* `public.approval_undo(request_id)` within 7 days: removes the AI-created tag, deactivates the watch, cancels the task, reverses the spending with a ledger reversal.
- *View.* `approval_inbox` (migration 106, was 104) now also unions `ai_requests` (family `study|money|life`, id `ai:<uuid>`, `preview` with `payload` and `answer`) and fills `undo_until`. An undone request shows `rejected`.
- *Writers for Part L.* `ai_set_policy`, `ai_upsert_tag`, `ai_upsert_watch` (first party, owner from the session, provenance reset), with types in `src/data/live/database.types.ts` and `src/data/approval-inbox.ts`.

## Part M — Control

**Carrier** (`20261224000107_os_f11_companion_carrier.sql`; the existing closed CHECKs are untouched).
- `lemma_life.cobrowse_owner_questions` (identity, session, attachment version, question, choices, allow_text, deadline ≤ 30 minutes, state `pending|answered|no_answer`; one pending question per attachment) and `public.life_cobrowse_open_question`.
- The signed owner message may now carry `answer_to` (this attachment's pending, unexpired question; reply must be a choice label or, if allowed, text; a late, replayed or mismatched answer is refused) and `tabs` (≤ 20, unique refs, one active, HTTPS origins only, no page URL).
- `life_browser_next` projects `answer_to` and `tabs`, and returns one audited `{kind:'owner_question', answer_to, answer:'no answer'}` for an expired or ignored question, never an owner message.
- Replaces function: `public.life_cobrowse_record_owner_message` (signature kept: `uuid,uuid,uuid,uuid,bigint,bigint,text,uuid,jsonb,bytea`).
- Replaces function: `public.life_browser_next` (signature kept: `uuid,uuid,uuid,bigint,uuid,uuid,integer`).

**Discovery size (Part M regression, fixed).** M's discovery previews put `tools/list` over its 8,000-byte limit: with Research on, the connector answered 503 *before* this work, and four existing `profile.test.mjs` tests plus M's own budget test failed **on the M branch itself**. Now: the `browser_act` and `browser_read` descriptions that existing tests assert are restored; the companion fields (`id`, `question`, `choices`, `allow_text`, `expires_in`, `tab_ref`, `links`) are no longer previewed in discovery and are typed in the connector instructions instead; `ask_owner` stays in the `kind` enum; `browser_request_site`'s "Phone decides; retry ID." moved to the instructions. Sizes (modern protocol, id 71): base 7,111, Research 7,668, Research + `ai_intake` 7,837; the existing limit test leaves ≥ 16 bytes spare.

### Done lines

**Part K**
- New tables and seeds (`ai_tags` seeded with Seminar, Deadline, Delivery, Order; `ai_item_tags`, `ai_item_state`, `ai_watches`, `ai_runs`, `approval_policies`, plus `ai_processing_settings`): **done**, tested (PGlite).
- New columns on the three proposal tables and `quick_captures.proposal_ids`; the capture link is written by `propose`: **done**.
- New kinds spending, clarify, tag, watch: **done** as the additive sidecar. Kinds via `propose`: `task`, `tag`, `watch`, `spending`, `clarify`. **Not done:** `money categorise` and other existing money kinds, `study` kinds, and other life kinds *through the connector* (they need a money grant or a project context that the Life OAuth client does not carry). They still show in the Inbox and the owner decides them through `approval_decide`.
- `approval_inbox` over all five sources, access and browser shown only: **done**; the typed preview is `src/data/approval-inbox.ts`. View `status` is `pending|approved|rejected|expired`; an auto-applied request is `approved` with `decided_by policy:<id>`, as the Auto-approval line says, so the enum value `applied_by_rule` is **not produced** (decision below).
- One `decide`: **done** (routing above; verified for ai, life task, study reject, money reject, access and browser refusal, cross-owner). **Done but unverified:** study and money *approve* routes (only reject ran in a fixture); they call the existing functions unchanged.
- Auto-approval at 0.9, spending evidence and every write-time exclusion: **done**. Default policies: Auto for tags (the `tag` **request** kind, i.e. new tag definitions), tasks from mail and spending records: effective. "Auto for categories" is only the seeded policy row (`money categorise`): **not applied**, nothing can propose it (see above).
- Connector calls and pause: **done** (all seven plus `decide`; the pause switch is honoured by `start` and by every run operation).
- Tests: **done** for SQL (RLS, revoke, view, decide, undo) and MCP (every call, leases, idempotency, owner tags, 0.9, every exclusion, flag, grants, bound runs). **Not run:** `os-f10k-ai-storage.mjs` (Docker). **Not verified:** a real Postgres, a real Supabase Auth OAuth session (the gateway test fabricates `life_clients`, grants and `auth.sessions` rows).

**Part M**
- `ask_owner` contract, `say.links`, per-turn tab list in `contracts/v2` and the MCP validators: done by the M branch; `node contracts/generate.mjs --check` passes.
- SQL carrier for `answer_to`, `tabs` and no-answer: **done** (PGlite, `cobrowse_01.sql`).
- SQL carrier for the **question step itself reaching the phone**: **not done**. `life_cobrowse_begin` still refuses an `ask_owner` step (its allowlist) and the step tables are closed by CHECK (`cobrowse_call_steps.kinds`, `cobrowse_view_receipts.step_kind`, `life_device_commands.kind`; altering a CHECK is not additive). `life_cobrowse_open_question` records the question and its deadline, but nothing calls it, and the phone is not told. Control needs an Owner `rules:` migration for those CHECKs, or a design in which the phone reads the question from the registry. `say.links` needs no SQL: `say` is an allowed kind and the arguments are stored whole.
- Tab list on handoff turns and uploads (`life_cobrowse_create_turn`, the capture upload): **not done**; only owner messages carry `tabs`.
- Replay/late/Stop on the signed upload path: replay and late answers are tested; Stop and generation checks are unchanged from the replaced function (copied, not re-tested for the new fields).

### Commands and results (this container, Node 22, PGlite 0.5.13)

| Command | Result |
|---|---|
| `npx tsc -b` | clean |
| `node tests/mcp/sql/n303-quick-captures.mjs` (runs `os_f10k_ai_intake.sql` and `os_f10k_ai_requests.sql`) | pass |
| `node tests/mcp/sql/today-needs-you.mjs` (five-family view, `approval_decide` routing) | pass |
| `node tests/mcp/sql/cobrowse.mjs` (`cobrowse_01.sql` with the Part M carrier) | pass |
| `node tests/mcp/sql/os-f11-ai-intake-gateway.mjs` (new: every connector call through the real TypeScript tool and the database) | pass |
| `node tests/mcp/sql/n193-tutor.mjs` | pass (see export note) |
| `node tests/mcp/sql/*.mjs` (140 files) | see below |
| `node --test tests/mcp/life/*.test.mjs` (19 files) | all pass except `tool-schema.test.mjs` test 3 (below) |
| `node --test tests/node/companion-contracts.test.mjs`; `node contracts/generate.mjs --check` | pass; exit 0 |
| `npx vitest run tests/unit/contract tests/unit/contracts tests/unit/mcp tests/unit/ci` | 86 files, 696 tests pass |

Sweep of all 162 files in `tests/mcp/sql/*.mjs` and `tests/mcp/*.mjs`: 145 pass. The 17 that fail need what this container lacks: Docker (`life-data`, `life-embedding`, `life-mcp`, `life-sync-edge-cpu`, `os-f10k-ai-storage`), the isolated `lemma_test` PostgreSQL service (`life-01-access`, `life-oauth-consent`) or `N195_PG_SOCKET` (`first-study-concurrency`, `n239-relationship-concurrency`, `n299-path-delete-concurrency`, `n303-quick-capture-concurrency`). Six others (`money-profile.test`, `notif1a-concurrency`, `notif1b-concurrency`, `smoke-diagnostics.test`, `smoke`, `sweep-budget.test`) fail identically on main, so they are environmental too. `notif1b-stress` failed only under the parallel sweep and passes alone. CI must run all of these.

`tests/mcp/life/tool-schema.test.mjs` test 3 ("discovery exposes bounded view fields…") is **failing and left failing**. It is Part M's own test and asserts that discovery accepts every `contracts/v2/browser-view-step.fixtures.json` valid step, including `ask_owner` and `say` with `links`. Discovery closes the step with `unevaluatedProperties:false`, so accepting those fields needs ~90 bytes of previews that the 8,000-byte limit and `profile.test.mjs` (which has 3 spare bytes at its longest id) cannot give. I did not edit the test. Options for Control: raise `toolListLimit`; split a small `browser_ask` tool; or amend that one assertion to skip companion fields (admission still validates them, as `companion-contracts.test.mjs` shows).

### Things Control must check or decide

1. **Real Postgres first.** Run migrations 100–107 on a disposable Postgres (CI's Docker job does `os-f10k-ai-storage.mjs`); PGlite is not Postgres. In particular `lemma_money.command` approve/reject, `approve_proposal` and the new `unique nulls not distinct` policy index.
2. **Migration list (all new in this PR; none is on main).** `100_ai_intake` (edited: `ai_runs.oauth_client_id`; owner-export registration removed), `101_proposal_metadata` (unchanged), `102_run_lifecycle` and `103_intake_commands` (edited: bound to the OAuth connection; new defaulted trailing parameters), `105_ai_requests` (new), `106_approval_projection` (**renamed from 104**; the view now unions the sidecar; `tests/mcp/sql/today-needs-you.mjs` follows the new name), `107_os_f11_companion_carrier` (new). `scope` should accept all of it: only creates, plus the two `create or replace function` above with their signatures kept.
3. **Owner export.** The AI tables are **not registered** with `lemma_export_private.additional_tables`. `owner_export_page` lists tables on one 100-row page, main already lists 99, and `n193-tutor.mjs` (existing) asserts every table is on that page; registering any two more breaks it. Deciding between a paged export test and not exporting AI data is the Owner's.
4. **`applied_by_rule`.** The view's `status` never says it. Part L should key "Applied by AI" on `status='approved'` and `decided_by like 'policy:%' or = 'ai_on_request'`. Say if the enum value should be produced instead.
5. **Seeded policies.** `life/tag` auto means a confident *new tag* request applies itself. If "Auto for tags" meant tagging items, that is `annotate` (not a request) and the seed row for new tag definitions should be `ask`.
6. **Daily caps** count the UTC day. Settings › AI must say so, or this should use the owner's zone.
7. **`ai_intake` flag.** Nothing sets `settings.flags.aiIntake` yet (Part L's Settings › AI). `LIFE_MCP_ENABLED` must also be on. Both default off.
8. **Question step.** See Part M above: the phone does not receive an `ask_owner` step; the companion half is registry-only until the step CHECKs are decided.
9. **`clarify` answers** are stored (`ai_requests.answer`) and shown in the Inbox preview but no connector call returns them to the AI. Add to `start` or a read op if the scheduled task should learn the answers.
10. **Existing-kind decisions** the connector cannot make are listed under Part K "Not done"; say whether `money categorise` should be proposable by the AI (it needs a money grant on the Life client).
11. **Discovery.** Review the choice to type the companion fields in the instructions rather than in `tools/list`; clients that validate arguments against the discovered schema will not know `question`, `choices` and the other companion fields until they read the instructions.
12. The Part L builder gets: `approval_inbox`, `approval_decide`, `approval_undo`, `ai_set_policy`, `ai_upsert_tag`, `ai_upsert_watch`, `ai_set_paused`, `ai_set_item_tag`, with types in `src/data/**`. No UI was built here.

## Part L — chat-111928#thq5

Initial unified Inbox, typed RPC adapter, owner-bound query/mutation hooks, approval rules and AI Settings, default-off aiInbox flag (Beta only). The Inbox uses the approved/decided_by classification and seven-day server undo expiry, with capture grouping, previews and Money lock/Hide safeguards. Access and browser requests are read-only in this surface, preserving the existing device decision boundary. Settings has tag and watch forms, pause, run history, policy modes and the server intake flag. No production migration or data change.

Not complete: live phone Deny/Allow once handoff, full specialized previews and editing, Mail AI UI, quick-capture outcomes, settings search, demo fixtures, view regressions and discovery test 3. No build/test/device available via connector. The existing K/M gaps documented above also remain. Do not mark Ready.

Part L follow-up: owner-bound query snapshots captured before deferred execution; Mail detail tags use ai_set_item_tag, list chips preserve owner removal, filters and loaded-message processing counts, suggested AI-created tags can be selected or pinned for the current mounted view. Capture outcomes read request ID/status only. Added Inbox model regressions. Mail filtering currently applies to loaded pages (explicitly marked where counts are incomplete); suggested pins are not persistent. Build/test execution unavailable.

Discovery follow-up (Part M regression): restored named bounded companion fields in tools/list without changing call admission, the 8,000-byte limit, or test assertions. Moved duplicated ordinary tool descriptions and browser-act view detail to connector instructions; kept the browser read privacy/media phrases and every tested Drive outcome phrase. Updated the independent catalog fixture, not the tests. Static serialized-size calculation on the catalog shows the new overview fits within the previous size. Actual test 3 and all budget regressions remain unverified here. Removed aiInbox from Beta defaults as well, so it is strictly opt-in.

Part L final follow-up: Live site requests now use the existing owner-bound Today RPCs. Deny succeeds only for an unclaimed queued request; otherwise the claimed request is handed to the enrolled phone for denial. Allow once only wakes that phone, never grants access from the web. Expired/malformed rows fail closed. Inbox remounts on account generation changes, and capture batches check scope and Money visibility between decisions. Added rendered view regressions for hidden Money, live countdown and action routing, fixed Access policy, AI/owner chips, owner removals, unprocessed messages, suggested filters and capture counts. Tests not executed; specialized preview/photo and editing gaps, persistent pinning, complete Mail filtering, Settings search and demo coverage remain incomplete. The previous "Not complete" paragraph records the initial checkpoint; subsequent paragraphs supersede it where stated.
