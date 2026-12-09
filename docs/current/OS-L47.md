## OS-L47 · Research runs

PR #2054 continues on `task/OS-L47-research-runs`, with the final Life navigation
integration by `codex-C-OS-L47-5`. Research happens in the owner's Claude chat. Lemma stores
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
  persisted Research flag is checked. Other Research operations have a 32 KiB
  limit. Existing Life requests retain the 256 KiB allowance, including escaped
  co-browsing views and large proposals. Generated Markdown has its independent
  256 KiB cap. Flag-filtered tool discovery is immediately stale, so the same
  connected chat discovers Research when Start in Claude enables the account flag.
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
  `betaDefaults`. Both Life layouts link to Research when the flag is on.
  Both Library views also link to the paginated run list,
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
| People/quoting boundary and ≤8,000-character discovery | The separate `research` tool fits in one serialized `tools/list` response with all co-browsing operations. `profile.test.mjs` checks both protocols and flag states with ASCII, escaped and multibyte IDs. `tool-schema.test.mjs` checks browser discovery shapes and bounds. The connector instructions describe Research payload fields and co-browsing targets. Call admission enforces both full schemas. |
| Reversible cited report on the Research shelf | MCP tests verify exact evidence, text fragments, access dates and quarantine exclusion. SQL tests exercise atomic publication/refusal, published-only journal/export, private-note exclusion, shared-shelf Undo, redo and report retention after run deletion. `reading-text-citations.test.ts` opens actual generated report sections with no storage file or source pages and renders the numbered citation through the live Reader adapter. |
| Markdown import split by headings | `research-markdown.test.ts` covers heading hierarchy, fenced/indented code, Setext, bounded Unicode splitting, validation, first-party auth, flag, ownership, quota, real section output and legacy arXiv limits. Existing import tests remain unchanged. |
| Life › Research entry | `tests/e2e/life-hub.spec.ts` checks both Life layouts with the flag on and off, opens the existing Research route and follows its Life breadcrumb back. Both cases failed at the missing link on `2a8d122` and passed with the new link. |
| Flagged Research screens, controls and report retention | `tests/unit/research/page.test.tsx` and `api.test.ts` cover Library navigation, setup, pagination, run budgets/phase, source use, Pause/Resume/Stop, confirmed deletion, kept shelf/report, owner changes and flag-off isolation. `tests/unit/flags.test.ts` checks the default and beta settings. |

## Integration boundaries

The Research screens are mounted through the existing Library route:
`/read?research=1`, with `run=<UUID>` for a run and `new=1` for setup. They have
a Life › Research breadcrumb. Control's 9 December scope update authorizes
`src/features/life/Layout.tsx`. Its v7 and v8 tab lists use the same gated link.

The `/research` command is registered with the Lemma bar from OS-F5 (#2053).
The registry hides the command when `researchRuns` is off. Selecting it opens
Research setup with the optional question bound to the account session in
router state. An account change clears the prefill and invalidates a command
preview from the earlier session. Undo returns to the previous location while
setup is still open. Life and Library link to the run list directly.

Main's OS-L55 Reader update (`a9958887`) is merged. The shared Library conflict
was resolved by retaining its v8 workspace and adding the flagged Research
entry, report shelf and report-management link in both Library variants.

## Self-review

The previous builder ran three independent reviews of the whole diff against
main and fixed their in-scope findings with regression tests.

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
  The Life navigation scope gap was resolved by Control on 9 December.

Continuation `C-OS-L47-5`: fixed the external B2 Life navigation finding.
One fresh non-author reviewer read the updated spec, the full diff against main
and the rubric. It verified the navigation regressions and reported no blocking
finding. Scope and migration additivity checks passed independently.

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

## Continuation verification

- The affected Vitest command above passed again with 287 tests in 11 files.
- `node tests/mcp/sql/life-mcp.mjs` passed with 113 Node tests, including OAuth
  against local GoTrue, plus the PostgreSQL Life fixtures and concurrency checks.
- `node tests/mcp/sql/research.mjs` passed in PGlite and PostgreSQL 17. The
  native run checked concurrent reservations for the final page slot.
- Contract generation, app and strict targeted Edge typechecks, lint,
  the 47-path scope check and migration additivity passed.
- The production build and 44 Chromium tests passed, including both Life
  navigation regressions, Life v8 actions and Reader Library at phone and
  wide sizes. The three specs were `life-hub`, `life-v8-actions` and
  `reader-library`. Deployed Edge wire checks require a deployment.

## Fast-gate continuation

On `eb76676`, static design lint found 44 unguarded hover selectors against
the existing limit of 43. The extra selector was the Research row underline.
It now applies only on devices with hover and a fine pointer. The same lint
assertion passed at 43, and both Life navigation cases passed in Chromium.
The full Chromium design and accessibility shard 2 of 4 passed all 303
tests with the production audit build.

The continuation's independent reviewer found no blocking findings in the
full diff. The 287 affected unit tests, 113 Life MCP and local GoTrue tests,
Life SQL fixtures and Research SQL on PGlite and PostgreSQL 17 passed again.
PostgreSQL also passed the concurrent last-page reservation.
Contract regeneration, app and targeted
Edge typechecks, lint, migration additivity and scope passed.

At `e4455ff`, four `v8-foundation.spec.ts` failures also reproduced on
main. Those tests still looked for the former inline Reading formats controls
after OS-L55 moved them into the Add reading material sheet.

## Verification after the Foundation repair

[PR #2070](https://github.com/Mymayankyadav/lemma/pull/2070) closed
[incident #2069](https://github.com/Mymayankyadav/lemma/issues/2069) and landed
on main at `f9edb08`. Continuation `C-OS-L47-7` merged that base into this
branch. The combined migration chain passes the Research tests and the OS-L52
Today projection tests with and without Research installed.
A fresh non-author reviewed the full diff against `f9edb08`, checked the
Foundation repair and Today integration, and found no blocking finding.

- Vitest passed 325 tests in 13 affected files, including Research, Reader,
  flags, contracts and the Today integration.
- `node tests/mcp/sql/life-mcp.mjs` passed 113 MCP and OAuth tests plus the
  Life fixtures and concurrency tests on local PostgreSQL.
- Research SQL passed on PGlite and PostgreSQL 17. The native test verified
  the concurrent final-page reservation.
- The production build and 131 Chromium tests passed, including all four
  formerly failing Foundation cases. The run covered Foundation, Life,
  Reader Library, the v8 Reader and Today.
- The Chromium static style check passed. Contract generation, targeted
  Edge typecheck, lint, scope and migration additivity passed.

## Co-browsing and Lemma bar integration

Continuation `C-OS-L47-8` merged main at `850ffcc`, including OS-L46 (#2055)
and OS-F5 (#2053). Contract generation includes both sets of extensions.
The four pending Research migrations use versions `20261222061804` through
`20261222061807` because OS-L46 uses `20261222061800` on main. The Research
sequence runs before the Today migrations.

Co-browsing capture maintenance and reads share the Edge handler with the
Research connector and owner controls. The combined tool catalog shows
argument types, enum choices and the browser bounds needed to prepare calls.
The modern discovery and legacy initialization instructions carry the
Research payload guide and browser view target shapes. Both runtime validators
continue checking the full schemas. The shared MCP test runner includes the
co-browsing schema, relay, capture and Research tests.

Self-review reproduced a 413 for an existing 34 KiB Life proposal on the
initial resolution. `profile.test.mjs` now verifies the same proposal
is admitted. It passed after restoring the 256 KiB envelope for existing tools.
`research.test.mjs` verifies that an escaped Deep report over 256 KiB is
accepted only with the persisted flag, that other Research operations keep the
32 KiB limit, and that a large unrelated call cannot use the report allowance.
The run setup regression switches away from the account that opened the
command and then signs that account back in. Both visits start with a blank
question, and the earlier command preview cannot navigate.

The first fresh reviewer identified those two regressions. The second fresh
reviewer checked the updated diff and found no blocking finding.

- Vitest passed 443 tests across 26 affected files, including command
  registration, account isolation, and migration version uniqueness.
- The production Chromium run passed 96 tests across the Lemma bar, Life,
  Reader Library and v8 Foundation. The new Lemma bar case checks flag-off
  visibility, flag-on question prefill and Undo. All 18 Lemma bar and Life
  tests passed again after the account-session fix. The static style check passed.
- The Life MCP runner passed 153 Node tests with local GoTrue. Research SQL
  passed in PGlite and PostgreSQL 17, including the concurrent final-page
  reservation. The co-browsing, search index, Today, Reader commands, Reader
  access, Reader history, export registry and account deletion SQL suites passed.
- Contract generation, app and targeted Edge typechecks, lint, design tokens,
  and the scope and migration additivity checks passed across 52 changed paths.

Nothing left.
