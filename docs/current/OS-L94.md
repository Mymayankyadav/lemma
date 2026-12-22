## OS-L94 · File intake and the A49 share contract

### Android fixture

New native selection requires a verified signed-in owner matching the saved device session. Demo keeps the browser file input and the prior native delivery protocol.

The web caller uses the existing `shareTake` and `shareAck` methods. The following example describes an unlocked, current session. All identifiers below are synthetic. The session is the existing share-session binding.

```ts
import type {LemmaNativePlugin, ShareTakeOptions, SharedItem} from '../../src/platform/bridge';

const incoming = {session: 'fixture-session', fileIntake: true} satisfies ShareTakeOptions;
const picker = {...incoming, picker: true} satisfies ShareTakeOptions;
const item = {
  id: 'delivery-1', kind: 'file',
  references: [{
    transientRef: 'attachment-1', displayName: 'Chapter.pdf',
    declaredType: 'application/pdf', size: 2048,
    source: 'share', accessState: 'ready',
  }],
} satisfies SharedItem;
const result = {items: [item]};
const acknowledgment = {
  id: item.id, session: incoming.session,
  references: [{transientRef: 'attachment-1', disposition: 'consumed'}],
} satisfies Parameters<LemmaNativePlugin['shareAck']>[0];
```

- Omit `fileIntake` for the existing bridge behavior. With it set, file deliveries use a stable delivery ID and up to five references. Text and Ask shares retain their existing routes. Picking uses `picker: true` and source `picker`. Cancellation returns an empty items array.
- Each reference is an opaque ASCII identifier of 1–128 letters, digits, underscores or hyphens, valid only for the issuing owner and process. Names are display metadata. No URI, path or bytes cross the bridge. Native checks the receiving owner, unlock state, content type and size before exposing a stream. A denied or expired reference uses the corresponding `accessState`.
- A chosen destination reads the reference once from the Android WebView's **local** GET interceptor at `https://localhost/_lemma/selection` with header `X-Lemma-Attachment` set to the reference. No identifier goes in a URL. Intercept only in the app WebView, never forward or redirect the request, and return a complete no-store stream of the declared size, at most 50 MiB. An unavailable reference yields 410. This stream carries the bytes outside the bridge. A read never creates a path, posts a transaction or starts a workflow.
- Acknowledge consumed or discarded references individually. Discard revokes the reference without reading. Native de-duplicates repeat acknowledgments, keeps unacknowledged items available for redelivery and invalidates unconsumed references on lock, account change or process loss. The web view de-duplicates delivery IDs per owner. A new share beside a draft offers a choice before replacing it.

This fixture is for A49 implementation and contract tests. Native integration and device checks are pending.

### Selection lifecycle and destinations

`fileIntake` is off by default and on for beta devices. The Search mount also requires `actionBar` and `universalSearch`. With the flags off, the old Search and shared file routing are unchanged. The regular Quick Capture picker keeps its existing contract.

The selection keeps ordered opaque IDs in an owner-bound, in-memory draft. Move, change and remove update its revision. An expired reference offers Pick again. A change of owner clears the draft. The first confirmation of the sign-in saved on this device keeps it. When Money locks, the row says that its files were cleared and offers Pick again. Time spent away does not clear anything by itself. An ordinary Back uses the existing Search snapshot as an in-memory lookup key. Names, references and bytes are absent from router state and browser storage.

The local chooser filters by type and size, keeps skipped files and shows why they were skipped. One-use reads start only inside the selected destination. A photograph offers Review a payment and Check a balance equally. Existing Study and Money review screens receive only the accepted files. Quick Capture applies its existing 25 MB admission limit after the 50 MB intake limit. The number of files follows the draft: ten in Quick Capture and five elsewhere, for picked, pasted, changed and shared files alike. Android hands over five at a time. Change replaces a file in a full draft, and a refused replacement leaves the old file in place. OS-L95 through OS-L97 can call `registerFileDestination` with their typed destination and receive the intake, exact reference list and revision for their own review screens.

### Verification

- 135 tests passed across 11 affected Vitest suites. The selection and share tests cover mixed types, cancellation, replacement, order, expired handles, the five-file and 50 MB limits, rejected items, owner change, lock, one-use reads, duplicate delivery, existing text and file routes, and Back. The mounted chooser test verifies the image choices and removal.
- Four Chromium tests passed in day and night at 390 × 844 and 1180 × 820, including 200% text, keyboard entry, chip names and size, offline behavior, Back, removal and no file metadata or bytes in requests, route state or browser storage. The same four cases also passed at normal scale. Local Playwright used the locked test package and a verified Debian Chromium headless shell with a local Vite server.
- The existing flags, capture, native share, Money and Search privacy suites passed. There are no financial figures from the acceptance vectors on these screens. Demo-only copy is absent.
- Android delivery, device lock, TalkBack and platform picker behavior require A49 and the device walk. These checks are deferred to Mayank’s beta testing. No device verification is claimed.
- TypeScript passed with `tsc -p tsconfig.json --noEmit`.

### A49 rejection fields and web registration

The optional field SharedItem.droppedCount holds the positive integer number of files beyond the first five. Keep the first five in order, including rejected descriptors. A rejected SharedReference carries accessState denied and optional reason too_large, unsupported_type or unreadable. Expired grants use accessState expired. Never send an exception string. The core chip supplies its own wording.

Use the named export registerFileDestination from src/features/attachments/AttachmentRow.tsx. It returns an unregister callback. Register the destination once when its owner is available and release it on unmount. The supported destination IDs for Study, Workflows and Money are newPath, workflowInput, payment and balance. The handler type is DestinationHandler.

    import {registerFileDestination, type DestinationHandler} from '../attachments/AttachmentRow';

    const review: DestinationHandler = async (draft, acceptedRefs, revision) => {
      const files = await draft.resolve('newPath', revision, acceptedRefs);
      if (!draft.current() || draft.get().revision !== revision) return;
      openSourceReview(files);
    };
    const unregister = registerFileDestination('newPath', review);

The draft type is Intake from src/data/attachments/intake.ts. The destination owns openSourceReview in this example, and the remaining destinations resolve with their own IDs. Registration confers no read or write permission. The host validates the current grants separately and starts work only after the named action.

After the A49 binding clarification, 11 intake and Share tests passed, including the unbound demo picker case.

### Shared editor selection

The Search sheet and its note editor can mount the same selection. Each now holds its own registration. Closing one leaves the other mounted, and the last close releases the files once. Only the receiving dialog handles a paste, even when the editor is busy. Two isolated tests first reproduced the premature release and the duplicate pasted file on 281ac674. Both passed after the correction.

### Android share routing

A share can arrive while its selection is already mounted. The native handoff stops requesting another Search overlay as soon as that selection has a mount. Each attempt checks the original owner session, file intake flag and waiting selection. The registration tests verify the parent still counts after an editor closes. OS-L86 handles waiting shares when the current Search cannot offer a destination. The legacy off routes and the native session contract are unchanged.

### Quick Capture photo preview

In [Chromium job 156554292812](https://github.com/Mymayankyadav/lemma/actions/runs/50732027801/job/156554292812)
at `70cd5439`, the original Quick Capture test could not find `board.png`
in the list named “Attached”. With beta file intake enabled, choosing a
photo populated the shared selection and bypassed the old list and its
thumbnail.

Quick Capture now shows the existing “Attached” list name and a thumbnail
for a supported local image in that same selection. The destination chooser
keeps “Attached files”. The preview uses an already selected web file and
never asks the native picker to read a reference. Files and object URLs
stay out of selection snapshots. Replacing a photo or closing the row
releases its preview. Locking or switching owners clears the selection.

The original browser test and its timeout are unchanged. On the corrected
source, `node_modules/.bin/vitest run --maxWorkers=1 tests/unit/money-files/intake.test.ts tests/unit/platform/file-intake.test.ts`
passed all 14 cases locally. This includes the visible name, one local
thumbnail alongside an unread native reference, replacement and lock
cleanup. A separate combined browser check is still required.

### Time away, the Money lock and Quick capture

The selection used to end after two minutes in the background, at any
device session change and whenever the page was hidden for good, even with
no Money lock set. It now ends in three cases only. The owner changes. A
Money lock that the owner set engages. Or the page itself ends, which a page
kept for Back does not. After a lock the row says “Files were cleared when
Money locked. Pick again.” The files of an open New path belong to that
sheet, so a lock leaves them alone.

Quick capture keeps the rules it had before this member. It takes any file
type, up to 25 MB each and ten files. The five-file limit and the type list
apply to a selection that can still go to other destinations. A file that
cannot be kept never blocks Save. The message says how many were left out.

`tests/unit/money-files/intake.test.ts` holds the new cases. They fail
without the change.
