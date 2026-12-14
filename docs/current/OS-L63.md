## Part A · Task records

Added five owner-scoped tables, service-only lifecycle RPCs and the v2 closed union and fixtures. Tests authored for invitation reservation, activation, revocation, Stop and direct writes. Not verified: no runtime available. Remaining: full SQL acceptance coverage, grant reapproval after a session, generated contracts (must run generator; do not edit manually).

## Part B · Task workspace

Added private bucket metadata, staged and immutable admitted path records, service-only offer, candidate, admit, read, list and cleanup RPCs, and shared-secret cron cleanup. Added staging expiry, non-manager refusal and cleanup retry tests. Unverified: no runtime. Remaining: full admitted-version acceptance coverage, strict storage upload token expiry (native signed uploads have a longer lifetime), explicit grant reapproval.

## Part C · Service layer

Pending.
