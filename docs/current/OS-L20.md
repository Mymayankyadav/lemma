## OS-L20 · Collections and memory categories

The Life Inbox lists pending proposals in pages. Saving a collection records its ordered rows and marks the proposal approved in one transaction. Life › Web lists saved collections in pages and exports the rows to CSV with spreadsheet formula escaping.

Life › Memory groups owner memories by category and lets the owner load older memories. New categories start private. The owner can turn **Chats can read this** on or off. The Life search RPC verifies the OAuth client, live session and grant, records an access receipt, then filters memory results by owner and category permission before returning them.

`life_09_collections.sql` checks collection approval, atomic rollback, RLS, OAuth binding, search filtering and receipts. `life-collections-memory.spec.ts` exercises the collection save and download and the chat-access switch in the example workspace.
