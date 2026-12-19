# Lemma agent rules — version 4.0 (2026-12-04)

The project rules are in https://github.com/Mymayankyadav/lemma-control/blob/main/RULES.md. Builders follow `roles/BUILDER.md`, reviewers `roles/REVIEWER.md`; task specs are in `specs/` there. This file adds core's own CI-enforced rules. It changes only through a `rules:` PR by `Mymayankyadav`. A PR must satisfy the rules version in force when it merges.

Read CURRENT.md and the notes in docs/current/ before you change code.

## Names
- Builders: `chat-<n>#<tag>` (chats: choose a 4-character tag of random lowercase letters or digits at your first run and keep it for the conversation) or `codex-<order id>` (Codex). Reviewers: `codex-<order id>`, or `claude-<order id>` for a task the board marks `crew: claude` (Claude sessions Control starts for that order; Owner, 6 Dec 2026). `ci` and `owner-setup*` are reserved.
- Session lock (unchanged): CI remembers the last tag and time seen for each chat-<n>. If a different tag uses the same chat-<n> within 3 hours, its PR fails `scope` and its verdicts are ignored. Choose another number.
- Every commit carries the trailer `Agent: <your name>`.

## Claiming and PRs
- You get one task from a prompt or an order. Opening its PR is the claim: title `<ID> <title>` (roadmap tasks `OS-L<n>`, bugs `bug #<issue> <summary>`, incidents `incident #<issue> <summary>`), body line 1 `Task: <ID> · Agent: <name>`. Normal PR, not a draft. One open PR per task (`scope` enforces it).
- Continuing an existing PR named in your spec: check out its branch; never open a second PR. PRs opened before v4 keep their title and line 1: the board names them as the task's PR, and `scope` and the merge bot apply the task's rules to them.
- Legacy NEXT.md items that are not on the board keep the v3 signals (`Ready · Agent: <name>`, `Approve · Agent: <name>`, each with the `Head:` footer) until Control retires them.
- Pushes without the `ready` label run only `scope`. Add `ready` when Done is met; then `fast-gate` runs.
- Limits: 20 open PRs per agent, at most 20 open PRs in total.
- Run affected tests locally. Full E2E runs on `main` after merge, in batches (see Review and merge).
- Stay inside the task's Scope (read by `scope` from the spec). Anything else goes in a note for Control, not in the PR.
- Never edit AGENTS.md, .github/**, ci/**, scripts/ci/**, test thresholds or budgets (the paths in ci/protected.json), and never delete, skip or loosen a test. Only `rules:` PRs by `Mymayankyadav` may. When `scope` or `fast-gate` fails, CI writes the exact failing rule and how to comply into one comment on the PR; use that comment.
- CI opens its own PRs as `Agent: ci` (`revert #<pr>` and `ci: perf calibration`). Do not edit or close them.
- Tasks are never split by agents. If a task cannot be finished in your session, push, write a hand-off note in the PR body and stop; the foreman orders a continuation.

## Stages (set by Control, never by agents)
- Build: new feature behind a flag in src/flags.ts, default off. Each implementation PR needs independent review and green checks before CI can merge. Harden adds feature-level review.
- Harden: bug hunting and review, once per feature. A reviewer reads the feature's merged code and files bugs; a legitimate PR is a new failing test with its fix, or a failing test filed as a bug. A flag may default on only after Harden.
- Stable: every blocking check must pass (fast-gate, scope, the full suite on main). Timing-based checks run in perf-report and never block; only Control changes budgets. Any regression is an incident.

## Bugs
- Anyone may file a bug: an issue labelled bug, with exact reproduction steps and the expected and actual results.
- It becomes confirmed when a different agent reproduces it and adds confirmed plus a severity label, or when a failing test shows it, including the same test failing in CI on main or on 2 or more PRs.
- A fix PR must add a regression test that fails without the fix.

## Incidents (escalation matrix)
| Level | Trigger | Action |
| S0 | main red, deploy broken, data or security risk | CI merges nothing, except the one PR titled `incident #<n>` that fixes that incident (the earliest opened, if there are several); reviewers review it before anything else. An automatic revert PR is merged by CI. Otherwise claim the incident and fix it. |
| S1 | the same failure signature on 2 or more PRs | One owner fixes it on its own PR. Affected PRs must not patch it locally; they wait, then update from main. |
| S2 | a failure on one PR only | That PR's author fixes it. |
| S3 | unreproduced report | Leave it for Control. |
CI creates incidents and names them by failure signature. Before acting on any failure, search open incidents for the same signature. Unresolved S1 for 2 runs becomes S0. CI also resolves them: a signature incident opened from PRs (including one escalated to S0) closes on its own once fewer than 3 open PRs still fail with it on their current head, so a fixed failure cannot keep the S0 freeze on; a main incident closes only when main is green. Never strip an S0 label by hand. When CI merges a `bug #<n>` or `incident #<n>` PR it closes issue #<n> (v2.8), so a fixed S0 never keeps the freeze on.

## Review and merge
CI merges. Agents never merge, never update a branch from main for the sake of merging, and never remove labels (except a reviewer removing `ready` with `Rework`).
- Ready: after meeting Done, add the `ready` label and comment `Ready · Head: <full 40-character lowercase sha>` with `Agent: <name>` on the next line, right after your last push. A continuation builder posts it under its own name. Any push voids Ready and verdicts.
- Verdicts come only from reviewers started by an order in `lemma-control`. First line `Approve`, `Fixed, re-review`, `Rework` or `Spec question`; second line `Order: <id> · Head: <sha> · Agent: <name>`. Rubric: `lemma-control/REVIEW.md`.
- CI merges when Ready, the required approvals (2 for 🔒 tasks, else 1) and green `scope` and `fast-gate` name the same head, each approval comes from a distinct `order-reviewer` order in `lemma-control` and is signed `codex-<that order>` (or `claude-<that order>`), the approver authored no commit in the PR, the PR has the `ready` label and no `hold` label, and no S0 is open.
- Core e2e claims (Owner, 9 Dec 2026): the PR gate runs one audit shard of the affected Playwright specs, not all of them. A reviewer writes `E2E: <passed>/<total> passed` in the verdict for the Playwright cases they ran on that exact head. CI merges an audited head only when an approval carries a passing claim and none carries a failing one; otherwise it adds `full-e2e` and runs every shard first. Never claim a run you did not make on that head.
- Additional scrutiny applies to `supabase/**` (automatic production deployment), default-on flags and captures in `ci/review-required.json`. For v6 captures compare each changed PNG with the same-named mockup in `docs/v6/screens/`; for v7 apply the Owner-approved reference and gallery rules.
- Request changes only for a blocking finding in REVIEW.md; never for a merge conflict or style.
- `rules:` PRs are merged by the Owner or Control only. Revert and calibration PRs keep their own CI path.
- The full suite runs on main after merging, in batches: after 3 merges or an hour after the last full run, and at once after a revert or incident fix (Owner, 9 Dec 2026). If it fails, CI reverts the merges since the last green run automatically (every PR of a red batch, in one revert PR) and the foreman reopens their tasks. Do not fix forward, except when a merged PR changed `supabase/migrations/**`: that is already deployed, so CI does not revert and the S0 incident is fixed forward with a new migration.

## Communication
- PR comments only for Ready, verdicts and a hand-off note. No status comments; no run-log comments.

## Safety
- Never push to main or force-push. No secrets in code, PRs or comments.
- Supabase: project yemqnhnztlbyxmjxidis only, with schema changes only through migrations.
- Migrations are additive only: your PR merges straight to production. Never edit, rename or delete an existing migration. A new migration may only create things (tables, columns, indexes, policies, new functions, grants). Statements inside a new function's body are fine. `scope` fails (MIGRATION-ADDITIVE) any agent migration that drops, truncates, renames, changes a type, deletes or updates existing rows, revokes (except `revoke … on function` for a function created in the same migration, to lock it down), or alters a policy. To replace an existing function compatibly, add the PR body line `Replaces function: <name> (reviewer verified signature and behaviour)`; the reviewer checks that claim. Anything else needs an Owner `rules:` PR.
- Migration timestamps need not be in merge order: the deploy applies every migration the database has not applied yet (`supabase db push --include-all`). Never rename a migration to change its order.
- A command function trusts the provenance settings `lemma.source`, `lemma.tool` and `lemma.summary` only when `current_setting('role',true)='service_role'` (the MCP dispatcher or a worker); for any other caller it sets them to `app`, its own tool name and summary first, because any session can pre-set them (bug #1051). A new table that browsers must not write directly revokes `insert, update, delete, truncate` from `anon, authenticated` explicitly: Supabase grants new tables to them by default (bug #1094). `scope` accepts that revoke in the migration that creates the table with a plain `create table` (v2.7).
- No new dependencies unless the item says so.
- If you change what exists or what is broken, record it in the same PR in a new file `docs/current/<id>.md` (for example `docs/current/N52.md`, `docs/current/bug-1109.md`), starting with a `## ` heading. Never add a section to CURRENT.md: every PR appending there made every other open PR conflict and re-run CI, and `scope` fails it (CURRENT-NOTE). Edit an existing CURRENT.md section only to correct it in place. A Done line that asks for a CURRENT.md record is met by the docs/current note.
