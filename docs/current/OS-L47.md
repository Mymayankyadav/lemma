# OS-L47 · Research runs

PR #2054 continues on `task/OS-L47-research-runs`, built by
`chat-767003#t2ba`. Research happens in the owner's Claude chat. Lemma stores
the run, performs bounded public reads and saves the cited report; it makes
no model call.

## What changed

- The v2 Research contract describes the lifecycle, phase, page usage,
  timestamps, sources and optional Reader report. Quick is 10 pages / 5 minutes,
  Standard 30 / 15 and Deep 80 / 45. The server derives these limits from depth.
- Four additive migrations add the two private Research tables, a published
  report binding, owner-only reads,
  trusted command functions, grant-checked MCP operations and Reader writes.
  Direct insert, update, delete and truncate are revoked from `anon`,
  `authenticated` and `service_role`. Only the service facade may execute
  commands or carry journal provenance; a forged setting does not grant access.
- The `research` MCP tool implements `start`, `plan`, `status`, `add_source`,
  `note`, `report`, `finish` and `stop`. Research requires the owner's persisted
  `settings.flags.researchRuns` opt-in, an active connector, the Life policy and
  a current `life.lookup` grant. Preparing and saving a report also requires
  `life.propose`. Every stage checks authorization again. A Stop remains
  available after a grant expires, and the existing global Stop cancels runs.
- Each page is reserved under a run lock before any network request. Page
  reservations enforce the server budget and redirects are checked against
  previously visited URLs. Each page is fetched once and cached per run.
  Reservations expire. A short watchdog observes Pause, Stop, revoked access
  and the deadline; the serving transaction checks them again before releasing
  content. Pausing does not extend the wall clock time cap. The last allowed
  page moves the run to Checking; evidence can be written before the same
  deadline without another fetch. An over-cap fetch or expired deadline closes
  the run and refuses all later writes, including reports.
- Public requests use credential-free GETs, pinned public DNS addresses and
  manual, rechecked redirects. They do not use the browser or its logged-in
  profile, execute page code, send cookies, submit forms or follow subresources.
  An origin needs current signed installed-site evidence or a persistent
  phone-approved grant, with live device/rules/approval authority. A local
  browser session grant is not authority for unattended research. Never-ask
  origins, owner exclusions, private addresses and action URLs are refused.
  Redirects, cache reuse and release recheck every visited origin. HTML becomes
  bounded plain text with classified fields redacted, including valid HTML
  that omits a closing head tag.
  Injection-classified pages are quarantined with no text or quotes to cite.
- Complete Deep reports have a bounded 2 MiB MCP input allowance after the
  persisted Research flag is checked. Other operations keep the existing
  32 KiB limit, and generated Markdown still has its independent 256 KiB cap.
  Flag-filtered tool discovery is immediately stale, so the same connected
  chat discovers Research when Start in Claude enables the account flag.
- Reports contain Summary, Findings, Disagreements, What could not be verified,
  and Sources. Every finding and disagreement cites exact text from a read
  source belonging to that run. Numbered citations use text-fragment links;
  sources include access dates. Markdown and raw URLs in supplied prose cannot
  introduce additional active links. The Reader source and heading sections
  and the shelf are one audited, undoable write. Preparing or refusing a report
  creates no shelf or action. Undo preserves later reports sharing the shelf.
  Deleting a run leaves the report; report Undo/redo never recreates the run.
  Private questions, notes and source caches are excluded from the journal and
  legacy export registry. Only the published report binding participates.
  Paused/closed runs return minimal lifecycle receipts to chat, while the
  first-party owner retains the full record. The shelf's Manage report link
  uses existing audited Reader deletion.
- `reader-import` accepts bounded Markdown from a verified first-party session
  with Research enabled. It validates the owned Path, enforces the existing
  import quota and uses an idempotent service writer. The parser handles ATX
  and Setext headings, ignores headings inside fenced or indented code, and
  preserves leading code indentation, handles multiline Setext headings and
  splits long Unicode content without losing characters. Its bounded request
  allowance accounts for JSON escaping without increasing the decoded 256 KiB
  document limit. The arXiv path keeps
  its prior input limit and behavior.
- The default-off `researchRuns` flag has an OS-L47 comment and is enabled in
  `betaDefaults`. Both v7 and v8 Library views link to Life › Research, with a paginated run list,
  question setup and run detail showing phase, elapsed/page budgets, sources
  and their “used for” text. Pause, Resume, Stop and confirmed Delete use a
  first-party authenticated endpoint. Start in Claude saves the Edge opt-in
  before handing the question to the owner's chat. Account changes invalidate
  pending responses, and a disabled flag sends no Research traffic.

## Done evidence

| Spec requirement | Implementation and verification |
| --- | --- |
| v2 contract, manifest, generation and invalid fixtures | `research-run.schema.json` is in the manifest and generated into `src/contracts/index.ts`. Fixtures reject mismatched depth/budget and quarantined quotes. The SQL lifecycle validates actual returned runs against the schema. |
| Owner RLS, explicit write/TRUNCATE revokes, trusted provenance | `tests/mcp/sql/research.mjs` installs the real migration chain, checks effective privileges and attempted writes for all three API roles, tests two owners and an OAuth session, and rejects forged provenance. |
| All eight operations, public read-only profile, server caps and audit | `tests/mcp/life/research.test.mjs` exercises actual MCP dispatch and public transport: pinned credential-free GET, redirects, never-ask rules, owner exclusions, budget refusals, cache reuse, BF4 traps, cancellation and audit-before-result. SQL tests enforce grants, page/time limits and late release denial. |
| People/quoting boundary and ≤8,000-character discovery | The separate `research` tool fits in the entire serialized `tools/list` envelope. `profile.test.mjs` checks both protocols, flag on/off, UUID/64/300-character IDs and encoded UTF-8 boundary cases. Discovery IDs have a 320-byte encoded bound and an 8,000-byte response guard. Compact discovery preserves the accepted browser step shapes; runtime operation validation retains the full original schemas. |
| Reversible cited report on the Research shelf | MCP tests verify exact evidence, text fragments, access dates and quarantine exclusion. SQL tests exercise atomic publication/refusal, published-only journal/export, private-note exclusion, shared-shelf Undo, redo and report retention after run deletion. `reading-text-citations.test.ts` opens actual generated report sections with no storage file or source pages and renders the numbered citation through the live Reader adapter. |
| Markdown import split by headings | `research-markdown.test.ts` covers heading hierarchy, fenced/indented code, Setext, bounded Unicode splitting, validation, first-party auth, flag, ownership, quota, real section output and legacy arXiv limits. Existing import tests remain unchanged. |
| Flagged Research screens, controls and report retention | `tests/unit/research/page.test.tsx` and `api.test.ts` cover Library navigation, setup, pagination, run budgets/phase, source use, Pause/Resume/Stop, confirmed deletion, kept shelf/report, owner changes and flag-off isolation. `tests/unit/flags.test.ts` checks the default and beta settings. |

## Integration boundaries

The Research screens are mounted through the existing Library route:
`/read?research=1`, with `run=<UUID>` for a run and `new=1` for setup. They have
a Life › Research breadcrumb. The existing Life route and navigation files are
outside this task's Scope, so this PR does not alter them.

Following Control's 8 December adapter rule, the flag-gated `/research` command
row is contained in `src/features/search/commands/research.ts`. It exports the
navigation row and carries the optional question in router state. OS-L44 owns
the command registry in OS-F5; its checked branch has not supplied that registry
yet. The row is ready for that registry to consume, while Library navigation
and setup already work independently.

Main's OS-L55 Reader update (`a9958887`) is merged. The shared Library conflict
was resolved by retaining its v8 workspace and adding the flagged Research
entry, report shelf and report-management link in both Library variants.

## Self-review

Three fresh reviewers who wrote none of the implementation reviewed the whole
diff against main. All in-scope findings were fixed by the builder with
regressions and pushed; no fourth round was started.

- Round 1: fixed leading Markdown indentation and the input allowance for a
  complete Deep report. The Life navigation scope gap was left explicit.
- Round 2: fixed all nine in-scope blockers: positive phone-approved site
  authority; minimal inactive-run MCP receipts; private-run exclusion from
  legacy export; private-note exclusion from Undo history; report deadline
  enforcement; atomic shelf/report publication and refusal; omitted HTML head
  closure; multiline Setext headings; and bounded discovery with long IDs.
  Also fixed JSON-escaping expansion near the Markdown import limit. The
  Life navigation scope gap remained outside the allowed files.
- Round 3: fixed the first-use tool-discovery cache failure with a regression
  that first failed and then passed for flag changes on the same authorization.
  The reviewer verified the correction at `8ef15030` and the OS-L55 integration.
  Its only remaining blocker is the Life navigation scope gap below.

## Verification

Final checks were run after the third review on code head `8ef15030`:

- `npm run contracts:gen` — passed with no generated diff.
- `node --import tsx --test tests/mcp/life/*.test.mjs` — 112 passed,
  including the full Deep report, inactive-run privacy, discovery size/cache,
  browser safety, grant signatures, Stop and audit ordering.
- Affected Vitest command below — 287 passed in 11 files, including both Library
  variants, Research screens/controls, Markdown import/rendering, flags,
  contracts and capability registry.
- `node tests/mcp/sql/research.mjs` — passed against PGlite with the complete
  current-main migration chain. It exercises effective ACLs, owner isolation,
  site authority/revocation, page/time limits, private export/journal exclusion,
  atomic report rejection/publication, shared-shelf Undo, redo and deletion.
- `npm run typecheck` — passed.
- Strict Edge TypeScript check of `research.ts` and `life-profile.ts` — passed
  (`tsc --noEmit --target ES2024 --module ESNext --moduleResolution bundler
  --allowImportingTsExtensions --lib ES2024,DOM,DOM.Iterable --skipLibCheck --strict`).
- `node scripts/ci/lint.mjs` — 3,353 files passed.
- Migration additivity (`sqlFindings` against main's existing functions) — no
  findings; `git diff --check` — passed.

```sh
TZ=UTC LEMMA_PERF=off npm test -- --run \
  tests/unit/research \
  tests/unit/reader/research-markdown.test.ts \
  tests/unit/reader/import-edge.test.ts \
  tests/unit/reader/reading-text-citations.test.ts \
  tests/unit/reader/library-page.test.tsx \
  tests/unit/reader/library-model.test.ts \
  tests/unit/reader/v8-library.test.tsx \
  tests/unit/flags.test.ts \
  tests/unit/contract/capability-registry.test.ts \
  tests/unit/contracts/osl1-contracts.test.ts \
  --maxWorkers=2 --reporter=dot
```

Earlier session verification:

- Full implementation baseline, before the later main merges and self-review
  fixes: `TZ=UTC LEMMA_PERF=off npm test -- --maxWorkers=2 --reporter=dot` —
  772 files passed; 6,466 tests passed and one skipped.
- `node tests/mcp/sql/reader-commands.mjs` and
  `node tests/mcp/sql/reader-access.mjs` — passed.
- `node tests/mcp/sql/reader-history.mjs`,
  `node tests/mcp/sql/export-registry.mjs` and
  `node tests/mcp/sql/account-delete.mjs` — passed after the report-binding fix.

The MCP Research test is registered in `tests/mcp/sql/life-mcp.mjs`; the existing
SQL gate discovers `tests/mcp/sql/research.mjs`.

Not runnable here: Chromium e2e/smoke/screenshots (Playwright download returned
HTTP 403), Docker-backed GoTrue/PostgreSQL integration (no Docker), deployed
Deno wire checks (no Deno), and the native PostgreSQL concurrent-final-page
branch (no `NOTIF_TEST_DATABASE_URL`). Node, PGlite and unit checks ran locally.
No dependency or CI file changed. These unavailable suites do not hold Ready;
CI's fast-gate/pr-gate runs the applicable checks on the pushed head.

## Exact remaining gap

Known gap for Control: the required Life → Research navigation entry needs a
flag-gated link in both variants of `src/features/life/Layout.tsx`, a file
outside OS-L47's Scope. The screens and controls are complete and reachable
from Library. A one-file scope exception was requested from the owner and has not been
approved in this session. The final reviewer confirmed this as the only open
blocking finding. Per the three-round limit, the branch is posted Ready with
this exact gap in Notes for Control; no out-of-scope file was changed.
