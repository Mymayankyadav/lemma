## OS-L8 · Memories and the Inbox view

`memories` and `life_proposals` keep text and pending Life items owner-scoped. The first-party owner is resolved through the OS-L6 session check. The security-invoker `inbox_items_v` keeps its seven existing columns and adds Life proposals as a third branch.

`supabase/tests/life_04_memory_inbox.sql` compares study and Money rows to the original view, exercises Life rows through the same view and checks owner and OAuth visibility. The existing v7 Inbox suite exercises the unchanged study UI.
