## OS-L94 · File intake and the A49 share contract

### Android fixture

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
