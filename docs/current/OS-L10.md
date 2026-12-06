## OS-L10 Life hub

Activity groups items that need a decision, deliveries, suggested collections and the week ahead. Mail reads the owner’s index and lets them review a calendar draft for a seminar or deadline. Money opens the existing Money screen. Web and Memory retain the collection and category controls, with a review panel for memory proposals. The decision RPC keeps the memory and proposal disposition in one transaction. Source labels on memories are visible beside their contents.

The live adapter reads owner-scoped data. The Mail index follows each message’s retention and offers a calendar action when its linked seminar or deadline is available. The example adapter serves fictional records independently of provider credentials. The `life` flag defaults off and is on for Beta testing.

`life-feed.test.ts` checks example and live adapter filtering and paging. `life-hub.spec.ts` checks all five tabs, memory edits, the calendar draft, independently retained mail, the flag gate and contrast and layout at 320 px with 200% text in both themes. `life-today.mjs` checks that the Mail view still returns a message after deleting the linked activity.

Activity gives suggested collections and memory proposals independent ten-item pending queues. A busy group cannot hide the other group's waiting decisions behind a false empty state. The feed regression cases exercise both directions with ten newer proposals and one older proposal in the other group; the production-adapter Node check passes both cases.

Activity and Mail retain a date-only event's original `schedule_date`. Activity applies the owner's civil-date window before paging, independently of the stored placeholder instant, and changes its cache key with the owner's time zone. The calendar draft shows the announced date after travel. Adapter, SQL and browser regressions cover the preserved value and calendar handoff.

The 6 December continuation updates the shared daily adapter to the merged capture contract (`dimension` and `key`). It reads complete five-day windows within the 1,000-row API cap, uses category totals with an app-only fallback, and keeps recorded zero distinct from missing data. `life-daily.test.ts` covers mixed dimensions, both single-dimension cases, zero, missing days and a full 1,400-row week. Direct production-adapter checks passed locally; the Vitest suite requires the dependencies listed in `OS-F2.md`.
