## OS-L24 Morning brief and weekly review

Today opens a Morning brief sheet. The sheet links to the weekly review at `/life/weekly`. Both use calendar blocks, saved focus intervals, deliveries, seminars, deadlines and daily device aggregates. The weekly review pairs sleep with study and screen time with study using each measure’s recorded days. The Morning brief uses yesterday’s screen and study totals when the Android collector has only completed-day data. The rules preserve the difference between a zero and an untracked day.

The **Write with a chat** action prepares a prompt and a result shaped by the `life_context` contract. The owner can copy the aggregates into a chat for a narrative. The copied context excludes mail, calendar and provider titles. The workspace calculates the report locally. It starts no server generation or notification.

`lifeBriefing` defaults off and Beta testing enables it. `life-brief.test.ts` verifies the rules, tracked-day comparison, time-zone boundaries and the context contract. `life-brief.spec.ts` verifies the Today sheet, its data, the weekly review, chat prompt preview and the flag gate in the example workspace.

The 6 December continuation preserves date-only seminars through their civil day instead of treating the database's placeholder hour as a known start time. A regression checks the same-day seminar, a prior-local-day deadline whose UTC date is today, and elapsed/upcoming events with exact times. Shared daily reads now follow the merged category/app capture schema without counting the same screen time twice or truncating a full week. Direct checks against the production rules and adapter passed; the listed Vitest and browser suites remain for CI in this disk-constrained environment.

Brief reads, range checks, ordering and displayed dates use the preserved `schedule_date` for date-only items. The date filter runs before pagination. Travel regressions in Honolulu and Kiritimati retain today's announced event and the last included day while excluding yesterday and the day after the window, even when their placeholder instants cross those boundaries.
