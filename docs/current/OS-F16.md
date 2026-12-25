# OS-F16 · Scoped views, the reviewed run and the check of the whole bar

Five members are integrated on [OS-F14](https://github.com/Mymayankyadav/lemma/pull/2238), together with OS-F15, OS-L76 and the landed OS-L74 history. [OS-L93](OS-L93.md) compares the whole bar with today's Search. With the optional features disabled, built-in Money views, authorized plain text and local actions remain available.

## What the owner sees

| Journey | Observed behavior |
| --- | --- |
| [Stock and a weekly goal](OS-L100.md) | Five servings bought, one eaten personally, one shared and one wasted leave two at home. One counts toward the goal. Moving the serving updates both affected weeks. Undo preserves a newer manual count of 0.5 litres, returns the personal count to zero and leaves the expense unchanged. |
| [Forecast](OS-L100.md) | At 300 ml per day, 600 ml lasts about two days. A 300 ml refill level is one day away. Insufficient history gives a text explanation. |
| [Money measurements](OS-L102.md) | A reading retains the unit, civil window, version, coverage and exclusions. A posted reversal affects spending once. A split never creates an extra expense. Credited interest stays separate from estimated interest. |
| [Search result](OS-L90.md) | The chart, accessible name and table agree on 285 minutes of study, including 195 for Topology and 90 for Analysis. Selecting a day changes only the detail line. Before the owner reveals amounts, the Money result says **Amount hidden** and still offers **Open spending**. |
| [Placement permissions](OS-L90.md) | Search and Money require separate grants. Removing access clears the chart, table and spoken figures immediately. The ordinary destination remains available. |
| [Money views](OS-L103.md) | Both entry points offer up to three fictional previews. The owner tests and selects the package before allowing real measurements. Editing uses a draft and Undo restores the previous layout. Workspace consultation is optional. Both the built-in view and its approved package use today through Sunday for available cash and Monday through Sunday for a weekly goal. |

## One reviewed run

[OS-L91](OS-L91.md) resolves the current saved routine, its revision, the selected phone or workspace and the owner’s file approvals. Approval, publication, scheduling and starting are separate owner actions. Search can prepare a cart review. Only the reviewed task and run identifiers go to the optional phone handoff.

In the local browser check a stale version blocked Resume. The owner reloaded the existing run and resumed once after a fresh review. A simulated approval refusal left the request cancelled. Reopening the same run offered Stop without repeating the handoff or checkout. A changed input file kept the original run paused, with Stop available. In a separate PostgreSQL 17 check, two simultaneous requests for the same paused version produced exactly one success.

## Local verification

The member notes retain commands, tested sources and remaining checks. These runs used synthetic data at successive integration points and overlap.

| Member | Checks |
| --- | --- |
| OS-L100 | 179 integrated unit cases, 62 database assertions and 14 affected Chromium cases. After the demo correction, all 13 stock unit tests passed, including count, level and waste after a serving. |
| OS-L102 | 337 integrated unit cases, two Deno cases, four Chromium cases and the scoped database runner on PostgreSQL and PGlite. |
| OS-L90 | 12 Search and placement cases, 46 placement assertions per database engine and 50 existing package assertions. The eight host tests passed after the visit reveal correction. |
| OS-L103 | 16 choice cases and 13 affected Chromium checks. The calendar correction passed 22 choice cases plus five placement checks. |
| OS-L93 | 16 journey cases in the unit suite and 12 in Chromium, with the wave flags off and on. Taps and first-result times are in its note. |
| OS-L91 | 84 workflow checks, nine input store tests, 195 PGlite and 194 PostgreSQL assertions. The combined proposal, pickup and routine suites passed all 12 checks after merging the current OS-F14 host. |

The supplemental OS-L91 Chromium run used tree `da8d4683` with the real input store and simulated owner, service and phone responses. The first setup stopped on an unresolved PWA module before mounting. Loading the project’s Vite configuration resolved it. All 12 cases passed with unchanged assertions and time limits at 390 × 844 and 1180 × 820, both themes and 200% text.

## Remaining checks

The OS-L93 comparison ran with the OS-L88 capture in this branch and the wave flags off and on. It used the demo account, synthetic fixtures and Chromium. Physical TalkBack, a real phone handoff and live provider pickup remain unverified. Final hosted checks and the owner’s walkthrough follow the integration of both lower stacks.
