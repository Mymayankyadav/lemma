# OS-L65 · Drive task tools for Claude

Agent: chat-511426#jr5c

Continued from chat-449707#js9r.

Waiting for base: OS-L62, OS-L64

Task branch started at OS-L62 `7f9bc4b43f21a1bf68d8de488f5c45f1467c5899` and merged OS-L64 `b89b4435fb8cc17449008c3e9c0cce004c90b234`. The merge combines Companion question semantics with wire v3 and keeps both AI Intake and Research gated in discovery.

The unmodified fixture `tests/mcp/fixtures/tab_open_examples.json` is copied from `tests/profiles/tab_open_examples.json` on lemma-browser at `5f98657115eef7e1a76c84f2d7445be528dbb002` (profiles-v1).

## Part A · Task membership and tool discovery

The default-off driveTasks flag is enabled in betaDefaults. Listing and calling the three tools recheck the owner flag. Discovery retains the existing page budget. Service admission checks the registered connection, Life policy and rate window and records a receipt without task content.

Creation atomically makes the authenticated chat Main without a phone. A join can only reserve a pending invitation. All other operations resolve a live participant and check the task generation and participant epoch. The server returns the public brief, tracks events and mentions, attributes reports to the chat and keeps owner questions within Companion bounds. Only the signed device operation issues a worker invitation. Security appointment status is unavailable through MCP.

Local checks cover the three-tool listing, closed fields, roles, generations, revoked participants, Stop and owner-only issuance. The Task SQL tests exercise a real admission and task creation without a phone.

### Discovery and pending joins · chat-511426#jr5c

The Security join reports pending only for a reserved participant with a valid opaque reference. The public tool schema now advertises the same single clarification round as the closed Security contract. Revision 2 can give a final assessment only. The two new Node regressions failed before these corrections. All 18 Drive tool tests then passed, including the catalogue budget and the flag-off list.

### Requesting a review · chat-511426#jr5c

Control confirmed that only the Owner’s active, registered Main conversation may raise `owner_request`. A Reviewer, Workspace Manager or worker may raise combined disclosure, untrusted influence or conflicting evidence. The handler checks the role before consulting the phone. OS-L64 rechecks both the active account and the participant when resolving policy and again at nomination. A Private send, save, addition or export is automatically held on its exact classified revision. Asking for review cannot relabel that transfer.

## Part B · Workspace and review

The tool delegates one-file staging and short-lived reads to OS-L63, including its grant recheck after URL signing. Proposals resolve the admitted version and signed active tab, then return a request receipt alone.

The server assigns admission to the verified Workspace Manager for staged offers and review to a granted Reviewer for an admitted version. The offer author cannot check their own file. A check never approves an owner request. Service admission rechecks the candidate, verifies the bytes and writes an immutable object. Security uses the released preview and assessment channel only. A conflicting assessment returns a conflict.

Local checks cover withdrawn grants, direct admission refusal, stale roles, digest binding, conflicting decisions and the difference between accepting a check and admitting the verified bytes.

### Integration with OS-L64

The merge with OS-L64 `078b567dff803e3ee2c4fbb8ffb66b62b9d1519b` uses `drive_proposal_live` for staging and leaves authorization to the signed operation checks. The phone classifies each proposed use. The connector accepts the exact file input name (or id when unnamed) and resolves the admitted version and active tab. The optional frame defaults to `top` or names a canonical HTTPS child origin. Only the guarded phone can resolve a unique live route. The service sets the recipient to its own opaque request identifier before computing the digest. The phone checks the actual form action separately. The resulting receipt carries ref, revision and digest. Only the enrolled phone sees `pending_classifications`. Its signed `policy_request` must bind this revision and digest before Security, approval or execution can act. The chat cannot supply classification facts or request the file from a device claim.

Control answer 7741234160 covers the optional frame. The workspace regression requires separate grants for the current site and exact admitted file version. It stages a use against a canonical HTTPS child origin, rejects a top-frame classification and accepts only the matching signed child-frame observation. Even after classification the proposal awaits approval. Another field or frame on the same document gets a fresh request identity and needs its own classification. Withdrawing the site grant stops the waiting use and prevents a new one. All four OS-L65 SQL suites run from `tests/mcp/sql/os-l63-drive.mjs` with their complete pgTAP plans.

### Lost assessment acknowledgements · chat-511426#jr5c

A final review closes the one-case participant. If a second assessment reaches the connector after that closure, the normal active-member path refuses it. The connector can then request just the original receipt from OS-L64. This service-only lookup requires a freshly admitted assessment, the live verified connection, the current generation, a matching case and the original assessor. It cannot write an answer, restore membership or return case contents. A different assessment for that revision reports a conflict. A flag change, withdrawn authorization or Stop blocks the lookup.

The new Node regression reproduced the denial of a legitimate lost reply. All 19 Drive tool checks now pass. The 15 additional pgTAP assertions use the real classified file proposal, appointment, signed release path, chat assessment, membership closure and receipt recovery. The disposable PostgreSQL 17.12 run passed all 504 assertions across the ten plans, both concurrent transition checks and 18 related Node tests.

## Part C · Phone capabilities, tab opening and Private receipts

The fixture still matches the kit’s `tests/profiles/tab_open_examples.json` at pack/B49 `7ac06f3f21748c241a4c7721d31a72330650aadc` byte for byte. Both SHA-256 digests are `5a1b15bf2e74c62274ddd95d89dbbad1bd02f03ee28ef028a4d227b2c0366f86`. All 14 cases run through the translation tests. The mixed-batch test requires both OS-L62’s resolved target snapshot and OS-L65’s linked opening.

A queued task read now binds the tab lifetime and the exact site approval returned by OS-L64. Refreshing the same observation preserves the read. Revoking the approval or closing the tab retires the pending read even when the same site, short reference and version immediately return with a new grant. The two new failure cases reproduced on the earlier branch. All 44 Private assertions, 513 assertions across the ten plans, both concurrency checks and 26 focused Node cases passed after the correction. Contract generation and the drift check produced no additional changes.

The existing device-result endpoint verifies the enrolled device signature over the exact capabilities_json bytes, the request UUID, owner and device. It rejects duplicate members, unknown capabilities, a replaced key and older reports. A signed empty list withdraws support. The success reply returns the separate driveTasks owner flag, defaulting to false. A report never grants permission.

An optional opening accompanies one tab_open in a v3 action batch. The phone resolves the profile. A task-bound open defaults to standalone with both opener fields null. The ten connector cases preserve the B49 fields unchanged. The four native choices cannot be requested by a chat, as confirmed in Control answers 7739547798 and 7739636568.

| B49 case names | Connector handling |
| --- | --- |
| standalone from personal, standalone from private | Standalone, no opener |
| popup from personal, popup from private | Forward the named opener and version |
| link from personal, link from private, group link from personal, group link from private | Forward the named opener and version |
| stale personal opener, missing opener | Forward for the phone's stale_opener or missing_opener check |
| private override from personal, personal override from personal, private override from private, personal override from private | Refuse at MCP admission. The native UI owns these choices. |

The task_ref and generation pair binds snapshot, screenshot or act to a live owner-linked seat. The existing supervised queue checks the Life grant, attachment, Stop and step budget. The task guard separately checks the current phone report, participant, signed active tab and exact approved HTTPS origin at enqueue and release. The unlogged binding covers participant epoch, session, task generation, tab version, profile and origin. A changed tab or sibling origin prevents release. Single-version file grants constrain both the review list and decisions. The chat cannot submit an approval or a task scope.

For profile-aware phones, command arguments and page data are held in an unlogged handoff and cleared at release. A missing profile counts as Private. A Private image uses a service-only browser-private path. The read removes it through Storage before the final grant check. A once-per-minute job uses the existing authenticated capture worker for orphans at least three minutes old. The signed bytes are verified before upload. The SQL result retains the digest and signature, never image_base64. The transient handoff contains no JPEG. Only the point binding (image ID, bounds, tab) survives a successful image read. No Private thumbnail is available through the owner audit. Private step detail contains only the kind, outcome, time and a nullable domain, without a URL or values.

**Needs.** B50 revision `c056a3f8135bef2edb49711a73f06cdb3900c89a` supplies the tab identity in `agent/tabs/DriveTabs.kt` line 9 and image metadata in `agent/visual/DriveScreenshot.kt` lines 15–30. The page map in `guard-extension/pagemap/lemma-page-map/page-map.js` lines 1779 and 2254 supplies a sanitized URL. None attests an eTLD+1. Following Control answer 7739372893 the audit domain remains null until a verified registrable-domain source exists. The signed origin is used only for matching a live grant.

Local checks include regenerated contracts, production TypeScript, strict edge modules, the flag and contract suites, Node Life and Drive tests, and disposable PostgreSQL 17 regression tests. The integrated Main path starts with drive_chat_create and no invitation, exercises the signed device statement RPCs, uses an approved site grant, and verifies revocation, changed tab versions and stale generations. Synthetic keys and in-memory Storage exercise transport, deletion and the orphan sweep. Native-device execution and deployed cron timing remain external checks.

## Review fixes for 9a3348d

The service-only `drive_chat_perform` RPC locks the task and active participant. It compares the original generation, participant epoch, reference and role before calling the selected operation in the same transaction. Only named operations are allowed. The service derives identity from the verified caller and strips duplicate identity fields from nested arguments. An upload target must belong to this task, generation and offering participant. The same checks run after URL signing, around immutable file verification and at admission. The initial member lookup and task context remain separate so the server can validate the tool input and make role-specific projections.

The phone reports a terminal page for an action batch. That page cannot establish the source profile of each step, even for one tab switch. The relay and database therefore minimize every action receipt on profile-aware phones. This covers an applied prefix before Pause and both directions of a profile change. Signed Personal snapshots and screenshots retain their existing handling. Older phones without profiles keep the original audit.

The regressions advance generation or epoch after a successful context read, including during Storage operations, and verify that the old context cannot act or release data. The PostgreSQL tests also cover a replacement participant, cross-task upload paths, mismatched nested identity fields and a legacy recorder attempting to submit extra detail for a batch ending on Personal.

Run `node tests/mcp/sql/os-l63-drive.mjs` with Docker to replay the migrations and the pgTAP suites, then exercise concurrent task changes. The test opens two psql sessions in the disposable PostgreSQL 17 instance. A third connection checks `pg_blocking_pids` and `pg_stat_activity` to confirm each operation is waiting for the writer. Committing the generation or epoch change must deny the waiting call with SQLSTATE 42501, no returned data and no late event. The checks have finite deadlines.

Docker was unavailable in the local workspace. A temporary external process adapter ran that same entry point with a fresh local PostgreSQL 17 cluster and preinstalled pgTAP. The independent migration replay also ran directly against disposable PostgreSQL. Neither run used a deployed database.

The joined OS-L64 repair at `cbc75d67f9d700bbf133360726498cee006631f3` delivers a bounded `ask_owner` step through the signed task channel. Added checks verify that the locked post preserves the exact Companion payload, the authenticated participant and the Owner as the sole recipient.

### Additive migration history · chat-511426#jr5c

The five published migrations at 20261224000600 through 20261224000604 retain their exact bytes from `ec65cd961221294d9354a08d2b5f75cce12c9215`. Migration 20261224000605 adds the service-only assessment receipt lookup and binds a browser wait to the same grant and tab lifetime. It uses the OS-L64 helpers at 20261224000203. The existing browser access function keeps its signature and privileges. This branch also includes the OS-L62 release packer change for contract version 3.

## OS-L65 · Review orders R-OS-L65-38da7a6-1 and R-OS-L65-38da7a6-2, gate 49655732059

Agent: chat-615930#3vsv

This continuation starts at `38da7a6d727a42d7af2d90f62916fae936484f7c` and integrates OS-L64 `51a41c089087802899d3e22b9dcbcd2b117c4833` by merge. The earlier byte-preservation note describes the previous delivery. The Owner's wave-2 instruction allows correcting the task's own unmerged migrations in place. Only OS-L65's 600 and 602 change here. Neither is a deployed migration on the base.

### Part A · Participant events

The two reviews found the same gap between the registered Worker and the guarded post. The service now requests a tab context only for `drive_task` say, ask_owner and report. SQL resolves only the live ref and profile for an active thread participant, after checking generation, epoch, task, flag and session. The Security role remains excluded. Guarded operations check the participant again under lock. The event writer validates the task, scope and current profile and the question still requires a supported phone. An Owner response targets only the verified author.

The signed Worker regression uses a separate OAuth session and the actual admission, context, guarded operation and finish RPCs. It failed before the change because the live Private question returned no event. Both Private and Personal cases now deliver to the phone and route a signed reply only to that Worker. Wrong generation, expired, missing or closed tab, unrelated Worker and Main are covered. The Worker can send a Private message and report only to its manager. No Private question, message, report or reply reached the durable thread.

### Part B · File and browser authority

Reading a tab profile for a thread grants no site or file access. Propose use keeps its separate Main or Workspace check and exact binding, current tab, live grant, approved version, frame and field checks. The new Worker regression checks a direct proposal refusal. No browser, file, Security or participant grant was added. Session-start generation is returned on the signed phone channel. Chat calls still require the fresh generation. Verify the A38 handoff to each participating chat in integration.

### Part C · Capability authority

The six failing audit suites install a synthetic schema without `auth.sessions`. The definer now resolves the catalog at call time and returns no authority when it is absent. When present, the query retains all three shared row locks, Android key and device binding, owner, non-OAuth session, validity and account-deletion checks. Three additional pgTAP assertions exercise unknown, expired and OAuth session refusal. The plan and the Docker harness require all 14 checks.

### Verification

- All 58 audit cases in seven files passed. Both Today variants passed. There were 64 successful Drive and cleanup Node cases, 55 Life and tool cases, and 29 Vitest flag, contract and Inbox cases.
- Fresh PostgreSQL 17.12 applied all 353 migrations. Five AI and Today SQL files, all 620 pgTAP assertions, the two real multi-connection lock scenarios and an additional missing-catalog check passed. Regeneration, drift and lint passed.
- The opening fixture is unchanged at SHA-256 `5a1b15bf2e74c62274ddd95d89dbbad1bd02f03ee28ef028a4d227b2c0366f86`. There are no wire, discovery or default flag changes in this correction. The replacement declarations, precise local commands and browser results are in the delivery note. Control still needs the exact-head CI gate, two independent reviews, real A38 device reporting and the deployed cleanup window. OS-L62's inherited files remain unchanged.

## B5 / H3 admission regression · chat-926143#2hph

`tests/mcp/drive/browser-admission.test.mjs` exercises the actual browser relay and service-role SQL RPCs against all migrations in a disposable PGlite database. The synthetic enrolled phone signs the task link, current tab observation, per-use site grant and unlink. Its separate ordinary Life attachment includes a completed attach receipt bound to the same OAuth session, so the Live view and media controls have genuine ordinary authority as well.

The 62 observations cover legacy and v3 reads, screenshots, v3 actions, next, media information and view-only actions. They require missing task context, a stale generation, a non-member, revoked membership, a withdrawn flag and a revoked task grant to be refused on the linked seat. Twenty positive controls retain valid current task access and ordinary access after signed unlink, including a standalone opening and default-off compatibility. A test-only trigger aborts every queue attempt, including those positive controls; every observation verifies that no device command persisted. No phone, Storage or network service participates.

The unchanged pre-fix head `94e827d8aa3eb2c26b537caa884b5a14971c2cbd` failed this new regression with 24 forbidden queue attempts across all 62 observations; all 20 expected-positive controls reached the guarded queue. Command: `NODE_OPTIONS=--max-old-space-size=2048 node --import tsx --test tests/mcp/drive/browser-admission.test.mjs`. This checkpoint records the failing regression. The authoritative admission and pending-release correction and its green result belong to the following integrated continuation.

### Linked-seat correction and continuation of Part C

Agent: chat-926143#2hph

The full stack includes OS-L64 `d1f901e066014006905d1406bc75a157a40a8aea`, OS-F11 `e23de9c845300bcf81512e3dffdc21b804c1bd0b` and the OS-L62 squash on main `a7d32c6193a5ad1f8064b5af8614c94317fef850`. OS-L65 already carried the identical OS-L62 tree through the original commit. The integration retained its Drive extensions on that common content. It also picked up the merged catalogue regression and both base notes. No old migration changed.

Migration 20261224000606 checks the current task link even when a Life caller supplies no task fields. A linked Drive seat requires a matching task, generation, signed site approval, current tab, live membership and supporting device. The task flag must still be enabled. Ordinary unlinked sessions retain their previous behaviour, including Watch and supported standalone openings. A media read with no session checks the seat resolved from the attachment. Owner messages and the question registry check the same rule before moving a cursor or spending a step. The task's own signed thread remains available through its dedicated tools.

The server serializes ordinary admission and release against phone link changes using the same browser-session row. The release check includes links that ended after the command started. This prevents an old pending result from becoming valid again after unlink. The task path takes the task lock before the Life locks and rechecks expiry after the wait. The common queue transaction records the exact signed binding. Both release entry points compare that binding and site to current authority before disclosing a result and retire it when consuming the call. No additional wire field or persisted content is needed.

The full native lifetime plan in `supabase/tests/os_l65_private.sql` failed 11 of 72 assertions before the correction. The same 72 assertions passed with the migration. Tests cover pending screenshots, openings across link and unlink, media with inferred session, immediate owner messages and questions, grant revocation, either release path, and fresh calls after unlink. The complementary signed relay matrix and exact validation commands are in the delivery report.

### Phone capability at acceptance and delivery

Agent: chat-926143#2hph

Migration 20261224000607 treats the chat context as an early hint. The transaction accepting a worker request, question for the Owner, proposal, Security nomination or new clarification now locks the latest supporting report and its current device key until commit. An active task requires its linked handset. A planning task can use a capable handset, and signed status, events and invitation issuance still require the actual recipient's own current key and report. No device is needed to create a task or to say or report during planning. Recovering an existing clarification receipt does not send a new question.

A withdrawal committed between context and dispatch produces the same update hint and refused receipt as an initial missing report. Other authorization failures stay opaque. The signed service regression reproduced two erroneous successful receipts and one stored worker and question on the previous source. After the fix both were refused with no work recorded. The two independently signed phones proved that the unsupported sibling could neither receive the question or pending worker nor issue the invitation. The native planning and active tests reproduced 13 failures before the fix and passed all 125 assertions after it. The concurrent PostgreSQL regression observed the dispatcher wait for the withdrawal and reject the stale call.

### Private claim settlement after a relay timeout

Agent: chat-926143#2hph

A claimed profile-aware v3 action can outlive the HTTP relay inside its original owner window. Migration 20261224000609 captures a reduced verification record when the call is released. It retains the original identifiers, bounded deadline, step count and hashes of target references. Task actions also retain the original generation and authorization digest. The unlogged record contains no typed value, page, image, URL or raw target. The original transport handoff is erased on release and cannot be claimed again.

The device edge verifies the exact signed result against this record. Before accepting it, the database checks the current grant, enrollment, version, Life policy, session and attachment. A linked action also requires the same task authority and signed site. A canceled, expired or superseded claim cannot settle. A valid completion replaces unreported step outcomes with the authenticated outcomes. Only positions and outcomes enter the result payload. The task reader can collect that projection once under the original attachment and task authorization. An ordinary next cannot collect a task completion after unlink. The existing scheduled cleanup also removes expired verification records, with no change to screenshot deadlines or the Storage path.

The original 72 Private assertions still pass. The timeout regression reproduced eight failures before the fix. The expanded 102-assertion native plan covers ordinary and bound claims, withdrawal, Stop, cancellation, expiry, minimized receipts and one-shot collection. Signed service checks cover another key, a mismatched batch length, a valid late completion and replay. A separate signed stale-ref check binds the supplied reference to its original digest. The native reader preserves the authenticated stale status while omitting the target and any unreported step positions.

## Review correction · Task-bound reads · chat-926143#2hph

Control accepted the task-inventory contract in QUESTIONS at 10:20 UTC on 16 December. `browser_read` now accepts `next` and `tabs` with the current `task_ref` and `generation`. Both use the existing Drive and browser-v3 admission flags. Their protocol marker selects admission only; no new phone wire kind or Kit contract was added.

Migration 20261224000608 adds a service-only read transaction. It takes the task lock before the Life policy lock, requires the current participant and signed site authorization, checks the exact attached OAuth session and current device capability, then rechecks the binding. Next consumes only the minimized original claim through migration 609's private helper, or returns an empty acknowledgement when no eligible continuation exists. During a partial migration rollout it refuses if that helper is absent. Ordinary owner messages, site-answer receipts and phone-wide queues are not read. A valid pre-step stale-reference or refusal receipt keeps its top-level status without inventing an indexed action; an empty success is refused.

Tabs projects only the signed, non-expired observations for the same task and generation whose original per-tab site scopes are still granted to this participant on this session. The current tab comes first, then tab reference, with at most twenty entries. Each entry contains only the exact `tab_ref` and its origin in the existing `title` label field. No page title, field, recipient or policy details are copied. A selected reference or origin outside the existing BrowserTab bounds is refused; identifiers and origins are never truncated or renamed. Unbound next and global tabs remain refused on linked seats.

Focused evidence: all seven new service/discovery/relay regressions fail against unchanged c3a0facb and pass with this correction. The full focused set has 41 successful Node cases across six files, including the existing v3, secure-fill, opening and discovery-budget cases. PostgreSQL 17.12 applied all 354 base migrations and exact 607, 608 and 609, then passed all 40 task-read assertions. Those cover both read operations across stale generation, unrelated caller/task/seat, a second OAuth session, revoked grants and attachment, missing or withdrawn capability, Security-role refusal, default-off flags and Stop. Inventory checks cover background grants, both profiles, expiry, close, another task/generation, exact order, twenty-row limit and unrepresentable values.

Internal source check round 1 found the valid empty stale-reference receipt losing its code at the generic step projection; the task-only projection and regression fix it. Round 2 found no further blocking source mismatch. The first external test harness used the smaller admission parser for discovery and was corrected to the actual JSON Schema validator; the first native setup lacked a sparse fixture directory and was corrected by materializing the unchanged fixture. Both failures remain in the command logs. This is a component checkpoint. The true-merged final head still needs the complete local gate set, the integrated signed-device/TS-relay test, hosted CI and Control's independent reviews.

### Combined signed continuation

The integrated fixture uses the real task-bound browser relay and the signed result edge against all migrations. It checks the current authorized tab origin, then claims a Private action, releases it on timeout and reads a pending response. A signed completion yields one minimized step followed by an acknowledgement. A second action returns a bare stale reference once and exposes no target. All 13 service event checks passed on the combined source. The native runner also includes the 40 checks in the task-read plan.
