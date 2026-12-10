## OS-L59 capture drafts

The browser can send an editable card to the active Cards editor or an editable quotation to the existing Notebook quick-note composer. The owner chooses the card’s path and presses **Create card**, or presses **Save** for a quick note. A supplied page title and HTTP(S) address appear in the editable text and persist through the normal save command. See [the capture link contract](OS-L59.md) for the query fields, limits and existing feature gates.

Notebook quick notes accept quotations from arbitrary web pages. Reader notes require a book and passage anchor, and Life memories have their own category and chat-access semantics. Quick notes already support plain text in both demo and live mode.

The capture route tests exercise the v7, v6 and legacy card editors, edit validation, two consecutive incoming links, cancellation, and fresh-adapter readback. They also exercise the Notebook and Quick capture menu configurations independently and verify that opening a quote never dispatches a save, discard or pending-file cleanup. The OS-L58 router audit includes the new note draft.
