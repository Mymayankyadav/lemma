## Part A · Task records

Five owner-scoped tables, service-only lifecycle RPCs and the v2 closed union, fixtures and manifest are in the PR. Removed the five redundant table revokes under Control's answer 3; RLS, owner-select policies and service-only function ACLs remain. The two migrations are additions to main. The task pgTAP tests cover planning without a browser, session exclusivity and generations, invitation reservation/expiry, activation, revocation, Stop and direct-write denial.

A1/A2: done, unverified. A3: schema, fixtures and manifest done; Control regenerates the contract output with `npm run contracts:gen` after the last builder push (answer 4). No generated file was hand-edited.

## Part B · Task workspace

Private bucket, staging and immutable admitted paths, service-only workspace RPCs and shared-secret cron cleanup remain. Removed the two redundant workspace-table revokes (Control answer 3). `drive_file_offer` now accepts an optional existing opaque file ref: a new file uses the approved output kind and starts at version 1; an append requires a current-generation, unrevoked, unexpired upload or offer grant on the same task/file, and stages max(version)+1 under the task lock. The offer returns an authorization deadline bounded by version, task and grant expiry. Service-only `drive_file_upload_target` rechecks the exact staged version and its offering participant before signing and accepting a PUT. Read authorization still requires a live read grant and admitted unexpired version.

B1/B2/B3: done, unverified. `supabase/tests/os_l63_drive_workspace.sql` now has 51 assertions, including the existing expiry, admission, isolation and cleanup cases plus version 1/2/3, read-only and cross-worker denial, both upload/offer grants, grant and staging deadline caps, expired/revoked grants, output approval revocation, service-only upload target and Stop. Cleanup retry remains covered by `tests/node/drive-workspace-cleanup.test.mjs`.

## Part C · Service layer

The typed membership/role adapters and opaque ref validation remain; no MCP tool registration or phone integration. `workspace.ts` forwards the optional existing file ref, checks the returned staging target before and after signing, and issues read URLs only after a live read RPC with a TTL at most 60 seconds and bounded by grant/version/task/caller expiry. A second read RPC withholds a receipt if authorization changes during signing. A URL already minted may survive up to 60 seconds (Control answer 1).

Native Supabase signed-upload URLs last two hours and cannot enforce this bound. The service instead signs an absolute-expiry, version-bound PUT capability using Web Crypto HMAC with a domain-separated message and the existing `PUSH_SHARED_SECRET`. The existing push edge handles this exact query parameter before notification handling; verifies signature and expiry; resolves the service-only staging target; enforces offered MIME/byte count; rechecks after reading the bounded body; and uploads only to that staging path with upsert false. No new secret, dependency, bucket policy, tool registration or public write grant. The route is within the spec's push scope; it is the chosen transport to meet Control's strict lifetime without a native two-hour token. Admission still checks actual bytes and writes to the separate immutable admitted path.

C1/C2/C3: done, unverified. `tests/mcp/drive/workspace.test.mjs` preserves nonmember, cross-job, staging-only and immutable admission coverage, adds optional-file forwarding, signed PUT deadline and signature validation, revocation during signing and upload, wrong MIME/size, absolute 60-second cap, expired token, and read cap/revoke/expiry/Stop tests.

## Verification and hand-off

Connector-only static review: no checkout, build, generator, test database, pgTAP, Node, lint, typecheck or device execution available. No test execution or independent review is claimed. Control needs to regenerate contracts, verify both new migrations and the real push/MCP signed-URL flow on a branch database, run the affected suites, and obtain two reviews. Scope feedback stopped reporting MIGRATION-ADDITIVE and reported MAX-OPEN-PRS (21 open vs limit 20); unrelated to this branch. All implementation Done lines are addressed; generated output and runtime verification remain with Control.
