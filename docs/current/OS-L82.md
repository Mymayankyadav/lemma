## OS-L82 · Attach a versioned widget to a Checkpoint Tutor reply

### Reply contract

Both Tutor transports accept an optional `widgetRef` alongside a complete `body`.
A valid example accompanies the answer “The slope of x² is 2x. At x = 2 the slope is 4.”

```json
{
  "id": "tangent",
  "revision": 1,
  "digest": "d7ecce69875b7c01fb33bd0c5a609eb56e472da5c8473795d45294008be2638c",
  "fallback": "At x = 2 the slope is 4."
}
```

The digest here illustrates the wire format. Actual references require the exact owner-approved package bytes. A fallback is a nonempty plain-text excerpt from this answer, at most 2,000 UTF-16 code units. This keeps the alternative available in old clients, text copy, offline history and after revocation. No source code, grant, input row or identity field is accepted in the reference. The connector strips it before normal command validation and receipt matching. Invalid proposals still submit the original reply. Pasted text and manual imports remain inert.

### Trusted binding

Apply the additive OS-L82 migration after OS-L80 and before deploying either connector. The service-only wrapper uses the existing checkpoint transaction lock and invokes the current authenticated grant or ordinary connector writer. Authorization, lease and text errors propagate. A separate recoverable insertion runs only on the transition from pending to completed. An existing receipt, manual winner or recovered draft cannot add or replace the binding.

The writer matches the durable owner, checkpoint, thread, turn, generation, successful attempt, connector provenance and exact final message ID. It checks the approved package ID, revision and digest against the current signed OS-L80 grant for placement `tutor` and slot equal to the checkpoint UUID. Its approving first-party session must be live. A Goal or Run grant gives no Tutor permission. Active exam projects and dedicated exam turns cannot attach a widget. No assessment, progress or questionnaire writer changes.

RLS and revoked table privileges keep direct reads and writes closed. The owner-only `tutor_widget_refs` lookup accepts the checkpoint, thread and up to 100 turn IDs. It rechecks session, current pin and transcript membership, including deletion markers. Removing the question or reply purges the binding. Thread, reply, package and account foreign keys cascade. Deleting a message leaves independent placement grants intact. The owner export includes the binding.

### Client and rollback

`tutorWidgets` defaults off and is enabled for beta devices. It and `customViews` must both be enabled on the client and owner settings. Neither grants access. The live owner adapter hydrates `finalReply.widgetRef` separately from the ordinary transcript. It caches only the original text and reply fields. Any failed or ambiguous lookup falls back to text.

`resolveTutorWidget(target, authority)` delegates package checks, calculations and host permissions to OS-L80. It verifies the message binding and owner generation at resolution and again during refresh and calculation. Call `revalidate()` immediately before a host action and `dispose()` on unmount. Confirmed deletion, sign-out, source revocation or a failed read invalidates access. Unsupported hosts retain the explanation. Disable either flag to restore ordinary replies. Keep the schema and fix forward. OS-L83 owns the inline UI.

### Verification on OS-F15

The completed reply retains a text equivalent and a separately resolved widget revision. The tests cover ordinary replies, manual imports, duplicate attempts, wrong or deleted turns, owner changes, session changes, revocation and independent placement grants. The Tutor flag is off by default and enabled in a separate beta assignment.

All 66 Vitest cases, 16 Node cases and 5 Deno connector cases passed. The isolated PostgreSQL harness applied 364 migrations, checked permissions and passed 116 Tutor assertions plus 50 package assertions. TypeScript, generated contracts, repository lint and whitespace checks passed. Deno’s registry fetch had stalled, so the connector cases used the same pinned modules from the official npm registry in a local cache. Native concurrent PostgreSQL and device checks remain pending.
