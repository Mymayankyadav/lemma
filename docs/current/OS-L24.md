## OS-L24 Morning brief and weekly review

Today opens a Morning brief sheet. The sheet links to the weekly review at `/life/weekly`. Both use calendar blocks, saved focus intervals, deliveries, seminars, deadlines and daily device aggregates. The weekly review compares screen time with study on the same tracked days and reports sleep coverage separately. The Morning brief uses yesterday’s screen and study totals when the Android collector has only completed-day data. The rules preserve the difference between a zero and an untracked day.

The **Write with a chat** action prepares a prompt and a result shaped by the `life_context` contract. The owner can copy the aggregates into a chat for a narrative. The copied context excludes mail, calendar and provider titles. The workspace calculates the report locally. It starts no server generation or notification.

`lifeBriefing` defaults off and Beta testing enables it. `life-brief.test.ts` verifies the rules, tracked-day comparison, time-zone boundaries and the context contract. `life-brief.spec.ts` verifies the Today sheet, its data, the weekly review, chat prompt preview and the flag gate in the example workspace.
