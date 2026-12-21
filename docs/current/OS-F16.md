# OS-F16 · Scoped views, the reviewed run and the check of the whole bar

This stacked build starts from OS-F14 in [#2238](https://github.com/Mymayankyadav/lemma/pull/2238).
The initial commit records the verification plan. Product changes and evidence follow in member order.

## Verification plan

| Member | Observable result |
| --- | --- |
| OS-L100 | Correct a serving and compare the affected weeks, remaining stock and original expense. |
| OS-L102 | Grant a typed Money measure, then revoke it and verify that the chart and text disappear together. |
| OS-L90 | Compare the search answer, chart and table. Revoke Search while keeping an independent Money placement. |
| OS-L103 | Compare the proposed views, change a target and undo a layout change. |
| OS-L91 | Review one saved routine, refuse a stale start, follow the same run after recovery and stop it. |
| OS-L93 | Compare existing Search and the action bar across entry points, flags and failure states. |

With optional features disabled, built-in Money views, authorized plain text and local actions remain available.
The final check covers both technology stacks and the existing history and routine flow.
