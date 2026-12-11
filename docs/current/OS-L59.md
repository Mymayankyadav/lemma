## OS-L59 web capture links

Open either link in the signed-in Lemma web app. Both links create an editable draft. Opening, editing or cancelling the draft does not save it. Senders should encode each parameter with `URLSearchParams`, including the source URL’s own query and fragment.

| Destination | Hash route | Owner action |
| --- | --- | --- |
| New card | `#/cards?new=1&front=<front>&back=<back>&source=<url>&title=<title>` | Review or edit both sides, choose a path, then press **Create card**. |
| New quick note | `#/notes/new?text=<quote>&source=<url>&title=<title>` | Review or edit the quote, then press **Save**. |

Every content parameter is optional. Cards require `new=1` to open their editor. A title and a source become editable plain-text lines labelled **Page** and **Source** below the answer or quote. The saved record contains exactly the text the owner confirms through the existing editor. A citation uses an absolute HTTP or HTTPS URL of at most 2,048 UTF-16 units. The editor omits invalid sources and explains why.

The title accepts 160 Unicode code points. A card front accepts 1,500 code points and its back accepts 3,000, including the citation. A quick-note body accepts 4,000 UTF-16 units, matching its existing editor. Oversized capture text is shortened at a Unicode boundary with a visible notice. The source URL stays whole. The editor also reports removing any null character from captured text so the draft can be stored.

The card route uses the active Cards editor. Quick notes use the same command and storage as **More → Notebook → New note** and the **Quick capture** menu. The note link is available when either existing entry point is enabled. Saving returns to Notebook when it is available, otherwise to Today.
