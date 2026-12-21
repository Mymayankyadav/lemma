## OS-L80 · Let an agent propose, test and revise widgets

### Submission and tests

The Life tool `widget.propose` accepts one `package` field, a JSON string bounded to 64 KiB. A registered client needs an active OAuth session, enabled Life policy and the owner's `customViews` setting. The tool has its own rate admission and returns the ID, revision, digest, pass count and pending status. It cannot approve, sign, read owner data or publish.

A v1 package has a stable `id`, increasing integer `revision`, `host_version` 1, a manifest, ordered input projections, calculation and layout JSON strings, named fixtures and a declared result. See `tests/mcp/sql/fixtures/widget-package.mjs` for a working example. The manifest names the question, purpose, one to 31 days of history and exact placement/slot pairs. Measure fields must match the registered aggregate and unit. Goal summaries, run summaries and Tutor parameters require separate host approval. V1 exposes one calculated scalar or series to the renderer.

The edge evaluates only synthetic cases with the bounded OS-L78 compiler and interpreter. A case contains a name and an expected result. Zero uses zeros, boundary uses 1, 2 and 3 or 19,999, 20,000 and 20,001 minor INR, and missing replaces the middle nullable sample with null. The scalar uses the middle value. The synthetic runner has no resolver for real data. Extra bindings, duplicate keys, wrong units, unknown layouts and failed assertions cannot become proposals. The browser repeats the tests in module workers and validates the synthetic projection through the OS-L79 layout reader before showing Allow.

### Review, grants and rollback

- Mount `WidgetProposals` with a placement and exact slot alongside the host's usual content. The optional revision callback receives a package reference only. A comparison lists changed sections and displays both source definitions, scopes and digests. A failed check leaves the previous version pinned.
- Apply `20261224012000_os_l80_widget_packages.sql` before enabling the tool. The deployment needs its existing pgcrypto extension in the extensions schema. The authenticated first-party owner separately accepts or denies a tested package for a chosen slot. The database verifies the SHA-256 digest over the entire original string. The grant is authenticated using server-side HMAC-SHA-256 over its domain, owner, session, package ID, digest, exact inputs, manifest, placement, slot and expiry. No signing key leaves the database. A new approval defaults to 24 hours. The server caps it at 31 days.
- Each change has a separate record. A stale prior digest, changed purpose, wider projection, extra placement, longer history or extended expiry cannot replace a live approval. Rollback requires both original and current signatures, compatible scopes, the same owner session and live grants. Revoke remains available with custom views disabled. All records deny direct role access, use RLS and are removed on account deletion.
- `resolveWidget(ref, slot, authority)` checks the current pin, session, exact bytes and host permission. Supply a live eligibility check, change subscription, renderer version and abort signal. The caller must guard every source through its own approved broker, abort and purge on withdrawal and dispose the binding on unmount. The worker receives only those projections. Revalidation before input and after calculation rejects intervening revocation. Older renderers and disabled views can use the host's independently authorized native table. The fallback preserves the approved package bytes.

### Review eligibility and optional measure access

The host can supply `canReview(artifact)` to check a package for the current
surface. Tutor requires an explicit check. The host is consulted before
testing, at preview and again before a decision or rollback request. A stale
click dismisses the preview. A denied or unsupported package cannot prevent
an owner from revoking an existing grant.

For a pinned measure package, open **Review measure access**. This shows the
exact period, time zone, placement, field aliases, measures and units.
**Allow these measures once** requests one total for a scalar or one separately
approved total for each day of a series. All windows use local civil days
with an exclusive end date. Testing a proposal, viewing the scope, and
attaching a version perform no measure reads. Existing goal summaries and
run summaries stay with their hosts.

The card uses the OS-L75 broker with purpose `widget`, the exact placement
and approved package digest. It checks the current server pin before each
permit and read and after the worker calculates. The worker receives only
complete typed values. Missing, partial, denied, stale and hidden responses
produce no result. A Money input also needs a current reveal, an unlocked
screen, and the server's mask check. A valid result lasts at most a minute.
Stop, removal, account or device-session changes, leaving the page and
closing the panel discard the result and request removal of its permits
without erasing the underlying totals. The visible card rechecks the
package pin every 15 seconds. Removal remains available with flags off.

The view requires `customViews` and `habitGoals`, plus `workflows` for a run
and `money` for expenses. Native device and site measures on goal and run
widgets remain unavailable under the current placement rules. Neither a
goal grant nor a workflow grant can be reused. Tutor parameters have no
measure permission. A separate opt-in host must explicitly supply both
`canReview` and `allowTutorMeasures` before it can offer a single native
site total. **Choose site and review Share** uses the native chooser and
separate Share decision. A synthetic host exercises this path. The Tutor
reply host only accepts parameters. Packages mixing host summaries and
measure inputs remain unavailable in the measure panel.

### Verification on OS-F15

The proposal tool tests a declared manifest, calculation, layout and synthetic fixtures. The owner can inspect changes, decline wider access, retain the previous version on failure and roll back within a current grant. The tests cover changed bytes, a wrong placement, a rejected test, a broader revision, revocation and a text or table fallback.

The widget, workflow, habit and Money suites passed all 166 Vitest cases. The MCP, Drive and account deletion suites passed 68 Node cases. The isolated PostgreSQL harness applied 363 migrations with access checks and passed 50 package assertions. These checks used synthetic fixtures. Live service and device checks remain pending.

TypeScript, generated contracts, repository lint and whitespace checks passed.
