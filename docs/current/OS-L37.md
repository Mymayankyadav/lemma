## OS-L37 · Crash plans and quick checks

Crash plans open from the reading view, behind the existing default-off `reader` flag. The plan uses a supplied number of hours or an end time, and can link to an exam on the book's Path. It schedules at most 40 blocks from the contents, preferring available Crash, Explained, then Original reading times. Exam-named sections come first, followed by sections with more theorems and then contents order.

The screen shows the deadline's remaining time, each block's state, the current block, reading links, Skip and Replan. Replanning accounts for elapsed time and recorded reading, excludes skipped or completed work from new alternatives, and keeps checked blocks and their IDs so saved questions and answers survive. Refined blocks without imported timing estimates retain their saved duration. A new review includes previously read exam material without treating lifetime book completion as completion of the new plan. Reading navigation retains the plan and block context; Next resolves a new section to its current block and preserves that binding when an old link is reopened. A session-scoped journal restores pending finishes and keeps confirmed sections with their original block after reload, including partial progress within a grouped block. If browser storage is unavailable, the current session continues in memory and server saves still run. A finished block updates ordinary book progress through the existing reader commands. Blocks with a check wait for correct saved answers; a block with no check can be finished after reading. Plan building uses the current section rows and refreshes the reading cache when the book structure has changed.

Quick checks support one choice, several choices, and short answers. Incorrect responses show their explanation and a link to the exact paragraph, including generated layers. Quote context, page hints and raw-source Unicode offsets distinguish repeated text. A saved offset must also match its quote context after a rewrite. Following a paragraph refreshes the same content cache used by the reading view before navigating. Answers persist through reload. Version conflicts refresh the affected state; interrupted saves retain their operation ID and offer an exact retry.

No dependency, flag, migration, calendar or day-plan changes were added. Entry, navigation and progress wiring in `src/features/reader/read/Page.tsx` is the one scope exception expressly approved by the user in this build session on 6 December 2026; the existing reader had no extension hook in `plan/`. Feature logic stays in `plan/`.

### Done verification

| Requirement | Code and evidence |
| --- | --- |
| Hours/end time and optional Path exam | `PlanPage`, `planData`, `examSections`; native budget and blueprint tests; Playwright two-hour exam and end-time cases. |
| At most 40 blocks, budget, layer fallback, theorem/exam order | `planner`; `tests/unit/reader/plan/planner.test.ts`; native suite exercises 240 budgets, valid whole-minute blocks, layer availability and priority. |
| Time left, states/current block, Skip and Replan | `PlanPage` and `replanBlocks`; unit cases cover elapsed time, partial progress, skips, checked-group preservation and limits; phone/wide Playwright flows exercise replacement blocks as the deadline approaches. |
| Three answer kinds, wrong explanation and exact paragraph | `QuickCheck` and `quickCheckModel`; unit/native tests cover grading and quote resolution; both viewport flows answer checks and follow the rendered paragraph link. |
| Saved answers and block/book progress | Existing versioned reader commands through `planCommands`/`planData`; native tests cover lost responses, receipt versions, conflicts and account changes; Playwright verifies reload and the saved book-progress row. |
| Existing default-off reader flag | Entry is inside OS-L33's guarded reader route; no standalone unguarded route or new flag. |

### Tests run

- `NODE_PATH="$CODEX_PRIMARY_RUNTIME_NODE_MODULES" node --test tests/node/reader-plan.test.mjs tests/node/reader-plan-data.test.mjs`: 53 tests passed, using the actual TypeScript modules under Node 24 and the existing runtime's `marked` 17.0.5 (the application pins 18.1.2; CI must verify that installed version). No dependency was added or installed. Five cases exercise the actual plan data adapter with only its I/O boundaries replaced by fixtures. Native regressions were also run against their preceding implementation and failed there: seven in round one, three in round two, three in round three, two in round four, four in round five, three in round six, and six in round seven.
- All 23 planner and nine journal Vitest cases and 39 pure quick-check assertions passed with their assertions executed through local Node compatibility harnesses. The five data-adapter cases share the same assertions between the native and Vitest runners. These do not count as native Vitest or React runs.
- All 20 affected source/test files parsed with the already installed Playwright Babel parser; `git diff --check` passed. The browser spec is `tests/e2e/reader-crash-plan.spec.ts`, at the top level required by the affected-test selector. Its added cases cover already-read books, navigation and reload recovery, untimed refined blocks, layer and structure replacement, and storage failures. `tests/unit/reader/plan/fixture.test.ts` checks fixture construction in all six option modes; it requires CI's installed parser/test dependencies and was not executed locally.
- Full `npm run typecheck`, `npm test -- tests/unit/reader/plan`, production build, and Playwright execution could not run: the initial full clone failed with no disk space, so a compact checkout was used; TypeScript, Vitest, the app dependencies and `@playwright/test` are not installed. The existing global Playwright CLI has no `test` command. No dependency installation was retried on the nearly full disk.
- Full repository lint could not run from the compact checkout because its supporting CI files are absent. The affected source and tests receive the syntax and whitespace checks above.

### Delivery

Stacked from OS-L33 branch `task/OS-L33-reading-view` at `c9bd1a1e9dcadd3f42ec45786609e07ef374d349`, with the updated base `fa7dbc50ddc5205b537b46d4ffd40d38fe2b0d31` merged without rebasing. The first seven independent self-review rounds reported six, four, three, three, four, three and four blocking findings; all twenty-seven have fixes and regression coverage. An eighth independent whole-diff review is next. The task remains unready until the base merges and the required merge from `origin/main` and test rerun are complete.

Waiting for base: #2005
