## Part A · Task records

Added five owner-scoped tables, service-only lifecycle RPCs and the v2 closed union and fixtures. Tests authored for invitation reservation, activation, revocation, Stop and direct writes. Not verified: no runtime available. Remaining: full SQL acceptance coverage, generated contracts (must run generator; do not edit manually).

## Part B · Task workspace

Added private bucket metadata, staged and immutable admitted path records, service-only offer, candidate, admit, read, list and cleanup RPCs, and shared-secret cron cleanup. Added staging expiry, non-manager refusal and cleanup retry tests. Unverified: no runtime. Remaining: full admitted-version acceptance coverage, strict storage upload token expiry (native signed uploads have a longer lifetime), explicit grant reapproval has now been added; verification pending.

## Part C · Service layer

Added opaque reference checks, typed OAuth membership and main-only lifecycle wrappers, a separate device-owner adapter for OS-L64, and workspace offer/admit/read/list wrappers. Admission hashes actual staged bytes and uploads to a separate immutable path with upsert disabled. Read signing is bounded to 10 seconds and rechecks authorization. Added MCP boundary tests for nonmembers, worker role and staging-only upload. Unverified: no runtime. Remaining: strict instantaneous revocation of already-issued signed URLs is not supported by native Storage signing; strict upload transport expiry also needs a design decision. No tools or phone handlers registered.

### Static review correction

Pending invitation reservations and output approvals are generation-bound. A new session requires a matching attached Drive browser/client; session transitions retire unconsumed invitations and expire requested participants. Added device-only explicit generation-bound grant/revoke and output reapproval RPCs (OS-L64 must verify the signed statement before invoking); storage paths no longer expose owner UUIDs. Added expiry, revoked output and grant-generation negative assertions; expanded contract fixtures across bounds. No test, generator, or database could be run. Remaining blockers: strict native signed URL revocation/lifetime, full pgTAP lifecycle and admitted-version coverage, generated output, independent review. Keep inactive.
