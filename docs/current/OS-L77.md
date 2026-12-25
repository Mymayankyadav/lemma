## OS-L77 · Goals and habits in Progress

Original goal screen by `chat-731283#c3dy`.

### Entry and ownership

Progress gains a Goals and habits section only while `habitGoals` is enabled. The v12 entry opens a real full Sheet at `/insights?section=goals`; the legacy Progress entry uses the same screen. Both retain the existing five navigation roots and existing dialog focus/Back behavior. The editing and calculation modules load on demand. Today loads the optional rows only for a signed-in live owner with the feature enabled. Today reads them from the definitions, names and preferences already saved on this device and sends no account request on entry, so the OS-L52 entry budget of three requests is unchanged. If the goals file cannot be fetched, two automatic retries follow and the rest of Today stays open; only an owner with a goal selected for Today sees `Couldn’t open Goals and habits.` with Retry. The Goals and habits screen shows the same message and Retry in its own sheet, so the app and its navigation stay open. A file the browser keeps as failed still needs a reload. Opening Goals refreshes those definitions; a pause made on another device shows in the Today row after that.

The account stores immutable OS-L76 rule revisions. The feature lists them through the existing first-party owner session and RLS table. Goal names, archive visibility, Today preferences and explicit drafts are stored on this device under the owner ID. No grants, observations, derived values or evidence are persisted. A changed account invalidates pending reads and saves. A save reloads the account revision sequence before appending and refuses to overwrite a version that changed elsewhere.

An unavailable account can display the last saved definitions with an explicit cached notice. Save draft on device keeps an offline edit. A failed account save also retains the proposed edit when local storage succeeds; it never reports an account save as successful. Draft review and discard remain separate actions. Names and Today preferences do not silently synchronize between devices.

### Rules, periods and evidence

The builder provides daily, weekly and rolling calendars, time zone, day boundary, eligible days, target direction, exact units and nested All/Any groups. Counts use whole entries, durations use seconds with minute input, and money uses integer paise with rupee input. A definition digest binds the complete selected rule; removing a condition removes its unused binding before saving. Existing custom and ordered rule definitions retain their structured fields. An ordered rule requires separately approved event access; the aggregate-only screen does not manufacture event timing.

Previous and Next move in the goal's own calendar. The period includes its zone, civil boundary and immutable rule version. Within so far and Target reached so far stay provisional until close. Met and Missed describe closed periods. Unknown explains unapproved, partial, stale and unavailable coverage; Hidden suppresses all contributing evidence when a source is private or withdrawn. Paused and Not scheduled remain distinct. Each condition shows its true/false/unknown outcome, target, approved value when available, source version and a link to the source that can correct it.

Opening a goal grants nothing. An Allow action names the source and exact half-open dates for that goal and rule, with a 15-minute expiry. Source reads use the OS-L75 broker and revalidate the owner, session, scope and privacy gate. The screen re-reads before source freshness or grant expiry, clears values on visibility changes and releases grants on close. Money's existing reveal and app-lock state suppresses both values and derived conclusions. Device and site measures remain unavailable until an actual positively available host adapter supplies their separately approved projections.

Manual check-ins are explicit dated owner writes. The entry date follows the period shown: today when the period includes it, otherwise the nearest day of that period, until the owner picks another. The screen names the day that was recorded or removed. Correction rereads the affected history and source version; a check-in contributes once per date. Removing source access hides evidence before waiting for server confirmation. Pause and Resume append the parent's immediate control revisions. Archive first confirms a pause, then hides the goal on this device and removes its Today preference. Restoring an archived row leaves it paused. A selected Today row links back to Progress and can be hidden independently; it reads no source or observation.

### Done coverage

| Done item | Implementation | Verification |
| --- | --- | --- |
| Usable list, builder, period view and evidence drill-down | Scoped Progress route and legacy entry, owner list, grouped builder, calendar navigation and condition/source explanations | Actual route/Sheet, two calendars, accessible native form controls, group addition, period and unit cases |
| Multiple goals, grouped criteria, manual entry, correction, pause, archive and optional Today rows | Independent aliases and revisions, explicit check-in/correction, confirmed pause before local archive, device preferences | Two independent goals, correction replay, offline and conflict cases, archive failure/restore and privacy withdrawal |
| Explain partial, private and unavailable periods | Parent three-valued evaluator, provisional labels, fresh exact-scope reads and immediate masking | Unknown before approval, open/closed limit, missing next-period grant, revocation, expiry, owner switch and Money masking |

### Verification on OS-F15

The Progress tests create two goals with different calendars, open the group builder and check manual entry, correction, pause, archive and optional Today rows. A completed check-in meets the period. Correcting the entry changes the result to missed with a new source version. The tests distinguish provisional, hidden and unavailable evidence and check offline edits, unit display and week navigation.

All 189 Vitest cases passed across habits, Progress, study goals, navigation, home, local time and flags. Device-only interactions are deferred to Mayank’s beta testing.

TypeScript, generated contracts, repository lint and whitespace checks passed.

### Scheduled edits in Progress

The initial goal, current calendar, source approval and rule lookup use the
same instant. Previous and Next use explicit civil dates. An edit starts from
the latest ordinary target, preserves the current pause state and checks the
latest overall revision on save. The period detail names a separate control
version when it overlays the target. Hidden results withhold this evidence.

The owner list uses the v2 reader. The device cache keeps each legacy rule
definition at twelve fields and saves explicit controls beside the definitions
by goal and version. A pause keeps an unsaved draft for later comparison.
Legacy cached definitions are still readable. Grants and results stay in memory.

The local one-worker Progress selector passed all 19 cases on the combined
caller source. New cases cover the cache and draft round trip, current Kolkata
approval before Los Angeles opens, and editing the queued target after resume.
The separate workflow selector's initial fixture issue is recorded in OS-L81.

### Goal editing and correction links

Switching between activities with the same unit now keeps the displayed
threshold and comparison in the saved rule. For example, changing a weekly
manual check-in target of five to Completed study keeps five in the draft
and account definition. Switching units still selects the new unit's default.

**Correct manual entry** now focuses the date field in the current goal.
The action leaves the Progress hash route and selected goal in place.

The two new rendered regressions in `tests/unit/habits/os-l77-progress.test.tsx`
failed on `8284d6c9`. The stored target was 1 while the input displayed 5,
and the link replaced `#/insights?section=goals` with `#habit-checkins`.
Both passed on `58ad9ea6` with the same assertions and filter. Nineteen
existing cases were outside this focused run. TypeScript reported zero
syntax and semantic diagnostics in the three changed code and test files.
These checks used local jsdom with synthetic account storage and React
Router's hash history. Browser and device verification remain pending.

### Invalid draft targets

A draft uses the current form's validity before binding its rule. If an
entries target is empty or fractional, the builder keeps the typed text,
clears the old save confirmation and leaves the saved draft untouched.

The two new local Progress cases saved a target of 3, then entered 5 followed
by 2.5 or an empty field. Both failed on the previous implementation at
`25d03abb`. It saved 5 over 3 and showed confirmation. With the validity
check both cases passed in one worker with the same assertions. The original
draft remained intact and no account append ran. This focused filter
excluded the other 21 cases. The local account service was simulated.
