## OS-L62 · Drive any website

Task: OS-L62 · Agent: chat-511426#jr5c

Continued `task/OS-L62-drive` at `06480492312b9207247790c6fd1e91451284dfc9`. The earlier wire and screenshot parts and their integration remain in Git history. Merge `18f3f4d30f386937c251d307df473bda73842cc9` joins main `f18f5019624f5d32ec32c63d427978651b824333`. It keeps Private Companion routing and shares the image bucket across both read paths. The generator produced both extensions with no manual edits to generated output.

### Part A · Wire and admission

Implementation commit `c35748ec79ddc1ffcd7d87e46c2e40c3982e53bf`. The existing default-off Life setting controls discovery and admission. Reads and steps keep the legacy command formats unless they need v3. The supervised v3 queue uses non-sensitive markers. Actual arguments and results remain service-only. It budgets the 20-second transport window plus each requested wait and up to eight seconds of settling per step, bounded by grant and session expiry.

| Done | Status | Evidence |
| --- | --- | --- |
| A1 · Device schemas, bounds and fixtures | done | Manifest fixtures for all steps, bounded batches, snapshot shapes and screenshot metadata pass the contract suite. Browser-v3 tests check the 8,000-character aggregate at runtime, 151 targets, 50 choices, a terminal A36 map and tri-state controls. |
| A2 · Tool shapes | done | Browser-v3 tests translate all 20 forms, reject two points, a ref after a point and invalid bounds, and verify the old catalogue with Life off. |
| A3 · Read and action guidance | done | Both paged catalogues stay within 8,000 bytes. Discovery tests check untrusted content, snapshot and screenshot guidance and limits on repeating actions. |
| A4 · Protocol choice, result validation and secure fill | done | The Android terminal snapshot fixture, fresh-map checks, advancing cursor, pause without page data, changed and settled fields, and signed command tests pass. The mixed-fill MCP test refuses before enqueue. A standalone fill keeps the legacy approval wait, signature and audited release. |
| A5 · Receipt families | done | The receiptFamily test covers all 20 kinds and exactly six storage families. Queue pgTAP verifies family mismatch rejection, click receipts, claim reconstruction, live aliases and stale image bounds. |
| A6 · Unsupported phone | done | The relay and MCP tests now verify the released refusal shows “Lemma on the phone needs an update for this step” as its message. |
| A7 · Older phones | done | Legacy device-command and result fixtures, ordinary snapshot and unchanged v1 batch checks pass alongside the existing v2 suites. |

### Part B · Screenshots and audit

Implementation commit `f54204240526e5cd706d1e50778656b94b6639df`. The device-result route validates the signed upload before storage. Release checks current authority after the download. The owner sees precise action labels and can open images attached to signed receipts. The imported Private Companion schema uses the same TypeScript assertion as the v3 schemas. Its runtime checks are unchanged.

| Done | Status | Evidence |
| --- | --- | --- |
| B1 · Screenshot contract | done | Contract fixtures and screenshot tests exercise dimensions, area, scale, marks, byte count and closed fields. |
| B2 · Signed upload and immutable JPEG | done | A complete 1,000,000-byte fixture passes. One extra byte, wrong length, invalid base64, PNG, altered signature and extra fields fail. Conflict tests verify the exact owner/session/command path and no overwrite. The signed screenshot limit is 1,500,000 bytes. Other results retain the 1 MiB ceiling. |
| B3 · Read and MCP content | done | The signed screenshot integration test verifies text followed by JPEG, live ref mapping, and refusal after revocation during download. |
| B4 · Step details and guarded recording | done | Both pgTAP suites cover role privileges, owner isolation, typed text rejection, bound image paths, release and cleanup. The relay test records one safe detail per step only after release, omits typed values and paths, and handles a missing RPC. The cleanup window for browser images is 24 hours. |
| B5 · Labels and thumbnail | done | WhatItSaw tests verify HTTP and HTTPS site labels without paths or queries, key repetition, double taps, tab identity, wait duration and a signed thumbnail that expands in either appearance. Site-grant and approval origins retain their existing HTTPS rules. |

### Verification and remaining work

The shared clean install matched the repository lockfile. App and targeted strict MCP TypeScript checks, CI lint, generation, generated-file drift and all 107 browser and co-browse Node tests passed. Vitest initially passed 238/238. After the final implementation changes all security tests passed, with 236/238 overall. Two unrelated OS-L1 generator tests hit the 5-second limit. Separate direct checks confirmed deterministic TypeScript and Kotlin, preservation of all 127 TypeScript and 128 Kotlin v1 declarations, and rejection of invalid extensions and stale output. The broader Life suite passed 201/201 on Part A. In the final run 199 passed and the os-l60-lease-adversarial test file exited unsuccessfully without further diagnostics. Both final failures need evaluation on CI. Test limits and files for these checks are unchanged.

PostgreSQL 17.12 with pgTAP 1.3.3 applied all 331 migrations in an isolated local cluster. The two task suites passed 8 and 28 assertions. The inherited Drive task, workspace and deletion suites passed 47, 65 and 12 assertions plus 18 Node checks. No production service was contacted.

`npm run contracts` has no entry in this checkout. `npm run contracts:gen` and `node contracts/generate.mjs --check` are the available generation and drift commands. The local Playwright browser download returned HTTP 403. The Life security walk's database fixture requires a Unix socket, which this host denies. The socket check remains in place. No Chromium or phone pass is claimed.

Waiting for base: lemma-android A36

Needs — Control verifies the full Vitest and Life suites on CI, runs the affected Chromium security suite with its disposable PostgreSQL 17 socket fixture, verifies the Canary walk after A36, and obtains two independent reviews. Nothing remains in the implementation checklist. No open product questions.

### Delivery 2 · Release archive

Control reported that the release fixture in gate `49638003394` rejected the v3 manifest. The packer and verifier now admit version 3 alongside versions 1 and 2. The filename, suffix, duplicate, archive inventory and source digest checks are unchanged. One regression requires all six v3 browser schema and fixture entries with their exact source sizes and SHA-256 digests. This correction starts at `266df3ebb38610ef749c43c0c8a0168e859784f0`. The handoff and Canary requirements above still apply.
