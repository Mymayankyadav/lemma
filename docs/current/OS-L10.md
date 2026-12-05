## OS-L10 Life hub

Activity groups items that need a decision, deliveries, suggested collections and the week ahead. Mail reads the owner’s index and lets them review a calendar draft for a seminar or deadline. Money opens the existing Money screen. Web and Memory retain the collection and category controls, with a review panel for memory proposals. The decision RPC keeps the memory and proposal disposition in one transaction. Source labels on memories are visible beside their contents.

The live adapter reads owner-scoped data. The Mail index follows each message’s retention and offers a calendar action when its linked seminar or deadline is available. The example adapter serves fictional records independently of provider credentials. The `life` flag defaults off and is on for Beta testing.

`life-feed.test.ts` checks example and live adapter filtering and paging. `life-hub.spec.ts` checks all five tabs, memory edits, the calendar draft, independently retained mail, the flag gate and contrast and layout at 320 px with 200% text in both themes. `life-today.mjs` checks that the Mail view still returns a message after deleting the linked activity.
