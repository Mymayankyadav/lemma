## Rules v4: tasks come from the lemma-control board (2026-12-04)

Coordination moved to https://github.com/Mymayankyadav/lemma-control. Control (the Owner's Claude session) is the only writer of the board and the rules; a foreman script there publishes `board/tasks.json`, which core CI reads.

What changed in this repository:
- `AGENTS.md` is v4: no coordinated assignments, no run-log Plan/Result comments, no leases, no agent splits. Builders open `OS-L<n> <title>` (or `bug #<n> <summary>`) PRs with line 1 `Task: <ID> · Agent: <name>`; Codex agents sign `codex-<order id>`.
- `scope` (`scripts/ci/scope.mjs`, `scripts/ci/board.mjs`) maps a PR to its board task by the task's `pr` field (PRs opened before v4 keep their title and line 1), by an `OS-L` or N-id title, or by `bug #<n>` → `BUG<n>`. New rules: TASK-BOARD, TASK-ID, TASK-DONE, TASK-CONTROL, TASK-LINE-1 and TASK-SCOPE (changed paths must match the spec's `Scope:` globs, plus `docs/current/<ID>.md` and `NEXT.md`; bugs-lane tasks have an open Scope; a Scope line with prose only produces a reviewer hint). Board tasks skip ITEM-ID and NEXT-MD-DONE, and a bug on the board needs only the `bug` label. Every other rule is unchanged.
- The merge bot (`scripts/ci/approve.mjs`) merges a board task when `Ready · Head: <sha>` (next line `Agent: <name>`, any valid agent so a continuation can finish) and the order-signed approvals (`Approve`, then `Order: <id> · Head: <sha> · Agent: codex-<id>`; 2 for a task with `lock: true`, else 1) name the current head, each order is an `order-reviewer` issue in lemma-control, no approver has an `Agent:` commit trailer in the PR, the PR has the `ready` label and no `hold` label, `scope` and `fast-gate` are green and no S0 is open. `Rework` and `Spec question` count as changes requested. Legacy N-items that are not on the board keep the v3 signals.
- `fast-gate` runs only with the `ready` label (`pr-gate.yml`); adding the label dispatches the gate on the PR head (`ready-label.yml`). Without the label every gate job is skipped, never failed.
- The sweep no longer adds `lease-expired` and removes any it finds. New labels: `ready`, `hold`.
- `NEXT.md` keeps only six legacy items (N256, N258, N254, N240, N199, N200); the 35 finished items and N311–N332 were removed.

Depends on lemma-control being public (CI reads `board/tasks.json` from raw.githubusercontent.com and lists `order-reviewer` issues with the Actions token). While it is private, the merge bot falls back to `CI_BOT_TOKEN`, but `scope` cannot read the board and fails OS-L PRs with TASK-BOARD.
