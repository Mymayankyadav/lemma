## OS-L79 · Shared views for goals, runs and Tutor

### Host contract

Import `SharedView`, `GrantReview` and `readLayout` from `src/features/widgets`.
Mount the optional view beside the host's own explanation, history, approval
and Stop controls. A view cannot replace them. The package supplies an
immutable ID, revision, digest and two bounded strings for calculation and
layout. The renderer accepts no HTML, link, CSS, event or callback from it.

The trusted host supplies a current owner session, placement and slot. Its
grant carries the approved digest, source, period, exact ordered fields and
units, purpose, expiry in milliseconds and an abort signal. The broker's
`authorized(view)` must verify the entire package and scope and the live
runtime, including any account, exam and Money restrictions. The broker
must notify through `subscribe` when a mask changes. On withdrawal, abort,
purge the backing data and cancel any outstanding calculation. This module
also watches the account generation, visibility, device beta setting and
expiry. It stores no projections outside React. Loss of permission unmounts
all values, accessible labels, source details and pending draft previews.

Use the OS-L78 worker for calculations before passing the approved sample
projection. Supply `'unknown'` on calculation failure. An absent value in a
valid series is null. Invalid labels, misaligned samples or changed scopes
hide the entire result. An empty projection displays “No values yet”.
With `customViews` off, an unsupported layout or a render failure, approved
values remain available as a plain table. Removal stays with the host.

### Layout and interactions

A v1 document contains only `version` and `root`. A column groups children
in reading order. Text and plot select one field. Compare takes two distinct
fields of the same unit. Table, slider and stepper accept no properties
beyond their kind. The reader rejects duplicate keys, unknown fields,
more than 40 nodes, 8 levels, 16 series, 500 samples or 8,000 expanded
cells. Projection and layout each have a 64 KiB ceiling. The host supplies
every label, unit, observation time, source and period.

The plot and native value table share the same formatter. Sample marks and
table rows pass an index to the trusted host's source inspector. Buttons
and range controls change only a bounded local index. An atomic status
announces the selected row. All controls have text alternatives. The table
stacks series below each sample for large text. Day and night use existing
semantic colors. Only a Tutor host can receive a draft insertion. It
requires preview and confirmation. Sending remains a separate host action.

### Review and versions

The host supplies a separate synthetic fixture and permission to inspect
the proposal before binding live data. The preview has no actions outside
its local controls. The review shows calculation and layout source as
plain text, field scope, placement, expiry and test results. A valid
nonempty preview and all fixture tests passing enable the host decision.
Reviewing the prior revision and rolling back require a still-authorized
grant for that exact previous digest. The host rechecks authorization at
each handoff. OS-L80 owns signing, verification, persistence and version
history. OS-L81 and OS-L82 own the product-specific mounts.

### Verification on OS-F15

The same layout renders in the goal, run and Tutor fixtures. The shared-view tests compare chart and table values, exercise local controls and text fallback, and cover fixture review, removal, rollback, dark mode, 200% text, account changes and revoked access.

All 140 Vitest cases passed across the widget, habit, flag, token contrast and appearance suites. TypeScript, generated contracts, repository lint and the whitespace check passed. TalkBack and physical screen layout are deferred to Mayank’s beta testing.
