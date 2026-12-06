## OS-L20 · Collections and memory categories

The Life Inbox lists pending proposals in pages. Saving a collection preserves the ordered column definitions and the declared values as typed JSON. It records up to 500 ordered rows and marks the proposal approved in one transaction. Proposals without column definitions use Title, URL and Note. Life › Web displays the saved values and exports them in column order, with spreadsheet formula escaping for text and exact decimal strings from the database for numeric cells. For declared columns, CSV uses an unquoted empty field for null and a quoted empty field for empty text.

Life › Memory groups owner memories by category and lets the owner load older memories. New categories start private. The owner can turn **Chats can read this** on or off. The Life search RPC verifies the OAuth client, live session and grant, records an access receipt, then filters memory results by owner and category permission before returning them.

`life_09_collections.sql` checks typed collection approval, atomic rollback, RLS, OAuth binding, search filtering and receipts. `life-collections-memory.spec.ts` exercises the collection save, typed CSV download in the example and live views, and the chat-access switch.
