## OS-L60 · Site-access lease contract

The lease binds the signed-in owner and Android phone to an epoch and a rules snapshot. The phone reads its epoch through this RPC. Its groups describe the owner's site memberships. Its grants contain the active grant rows for that phone, including the evidence already readable by the owner.

The v2 manifest registers `site-access-lease.schema.json` with one valid lease and two invalid leases. The invalid examples use a zero epoch and a grant with a revocation time. The exported TypeScript interface is `SiteAccessLease`. The epoch may exceed a 32-bit integer. The existing rules snapshot supplies the policy, including its signing window and browser safety settings. The top-level revision comes from that same policy.

The grant table's identifier is `grant_id`. The lease orders by that column and includes the 17 columns the authenticated owner can select from `public.life_site_grants`. An active row has null `revoked_at` and `revoked_from`. Grant timestamps preserve the database session’s time zone. In Asia/Kolkata the until-revoked timestamp is `10000-01-01T05:29:59+05:30`. The lease’s own `issued_at` remains UTC.

`tests/unit/contracts/os-l60-site-access-lease.test.ts` checks the registered examples, a large epoch, timestamp precision, required fields and grant columns. `tests/mcp/life/os-l60-lease-adversarial.test.mjs` applies the entire migration chain. It compares the live lease to the owner's snapshot and selectable rows, checks a rule tightening and a grant revocation within one transaction, and covers rollback, group deletion, both halves of rules-key rotation and an authenticated owner switch.

The four adversarial cases all fail on the original migration chain with PostgreSQL `42883` (missing lease function). With the private epoch migration applied, both SQL suites pass all 14 tests. The rotation test reads the intermediate epoch through a second enrolled phone while the first has no active rules key.

### Generator compatibility

The existing generator rejects the positive bigint epoch with `Integer exceeds Kotlin Int bounds`. It also accepts only lowercase snake_case wire fields and has no null-only scalar. The existing policy contains camelCase fields, and both revocation fields are always null in a lease. Generating the checked-in TypeScript from this schema requires adding these three capabilities to `contracts/generate.mjs`, which is outside the published OS-L60 scope.
