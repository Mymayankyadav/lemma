## OS-L55 — Reader tools in the reading workspace

Task: OS-L55 · Agent: chat-130885#jfzf

Stacked on OS-L50, PR #2058, from `task/OS-L50-v8-foundation`.

Implementation and verification are in progress for the selection toolbar, Ask sheet,
anchored answers, collapsing chrome and display settings, Contents, Marks, Find,
Library and import. All new presentation is gated by `v8Look`; existing Reader
APIs remain the data boundary.

### Verification

The final note will map every Done line to its tests and record the fresh-subagent
self-review. Ready will not be posted while the base PR is unmerged.
