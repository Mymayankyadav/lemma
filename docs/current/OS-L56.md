## OS-L56 — Settings, consent and Security

Task: OS-L56 · Agent: codex-C-OS-L56-1

Built on OS-L50 (PR #2058), which merged into `main` at `6af24b095c8ff04e70d6c8c76bb26e0453a3cc08`. The OS-L56 branch incorporates that commit through merge `9c45a89c`. The new surfaces use OS-L50's default-off, Beta-on `v8Look` flag and its shared AppBar, Sheet, Snackbar, controls, roles and dock clearance. The legacy settings, consent and Security branches remain available with that flag off.

### What changed

- Settings now has a label and synonym index, breadcrumbs, current values and stable row links. Search follows the destination and focuses/highlights its row after asynchronous content arrives. It includes conditional controls and dynamic subjects, study goals, activities, provider configurations, named capture devices and Security records. Individual goal Archive and Restore actions, focus presets, the Diagnostic key and named Android calendar switches are searchable and focus their actual controls. Capture devices use the same paginated, owner-scoped metadata cache as their management screen, with status and expiry. On Android, exact Security and capture-device records enter the index only after secure-window acknowledgement. Search and its protected destinations share a window-protection lease and serialize release/acquisition through the native bridge.
- Safety check reads the same connection, site, device and passkey queries as Security. Loading, unavailable and empty states are distinguished; each status leads to its canonical control.
- `ConsentDetails` supplies the same five sections to OAuth, Life connection grants, website site access, Study tutor connections, data integrations and capture tokens: **Can read · Can propose · Cannot · Expires · Revoke**. OAuth still submits the existing six scope IDs; approval labels describe the actual selection. The default browser scope discloses its permitted-page reading under **Can read** and its approved Drive capability under **Can propose**, with one unchanged checkbox. It says **Allow selected access**. A purely read-only selection says **Allow read-only**. Deny remains a separate action.
- Security owns active Life, scoped checkpoint/exam Tutor and Money chat grants with their actual expiry and revocation, Revoke all, site access, devices, passkeys, site rules, browser safety, and What Claude saw. The bulk action reports each grant family's outcome and works when the Life and Money management surfaces are hidden. Money grant details require the existing Money unlock and the manager remains available for connection setup and activity. `/connections` follows the live Beta preference and lands in Security when `v8Look` is enabled. Integration setup links there for connected grants. Gmail disconnect stays confirmed because reconnecting needs new Google consent. Public-source follows can be restored without creating private account grants.
- Beta and Advanced share one source. Study and Advanced study share one source. Tutor settings link to the single connector disclosure and private-address controls in Security.
- Toggles, selectors, text fields, subject edits, planning capacity, study goals and activity presets save through their existing adapters. Saved/Undo uses a serialized queue, rolls back failed writes, preserves unrelated fields and fences account changes. Appearance and Subjects read the live owner’s complete UI document and use version-conditioned, three-way field merges so an adapter that omits the UI column cannot erase saved preferences. Immutable mutation variables keep the initiating account through an offline TanStack pause. Live settings, subject, connector, capture, integration, Atlas and Study-resource writes use a verified, pinned session token and pre/post transport checks. Typed deletion uses that verified bearer too. V8 Diagnostics preserves the decision, schedule, knowledge and model-health readouts with one Atlas auto-save editor; the duplicate legacy Save form is absent. Versioned resources retain their existing optimistic concurrency checks. Creating a new goal or activity remains an explicit resource creation action.
- Reminders has a master switch, disabled dependent controls, quiet hours and a system notification settings action. The first enable persists the displayed range. The web and server-backed Android settings show the server's 22:00–07:00 defaults for missing or invalid endpoints. On Android, the default applies to server reminders and the displayed note explains how to apply quiet hours to time blocks scheduled on the phone. Local-only Android with no saved range shows empty fields. Search shows the same values and finds the Starts and Ends controls by their visible labels. The browser action explains where its site/device permission lives. The native action uses the existing settings bridge. Switches use OS-L50's accessible 48 px controls and control-border tokens.
- Appearance provides System, Day and Night; independent selection among all existing day and night palettes; 85–200% text; reduced motion/effects; high contrast; Muted background; sound and haptics; and an immediate palette preview. Device visual preferences are applied on subsequent routes, including standalone consent, without changing the flag-off account theme.
- Data and account presents actual backup actions, the existing account-deletion flow with exact typed confirmation and acknowledgement, and counts from the current account. Native pickers, 48 px steppers and sliders replace number spinners in the v8 settings forms. Settings pages use Back, title and a breadcrumb eyebrow.

### Revocation and permission boundaries

Individual Life, scoped Tutor, Money and website site-access rows in v8 show **Revoking…** for a five-second Undo window. Undo cancels the queued request before dispatch. Hiding the page or leaving the current Settings view starts dispatch immediately. Before sending the existing command, Security re-reads the owner’s grant and drops the action if its authorization details or initiating account have changed. On supported web clients, a worker can finish the fresh read and send the existing command after a full document navigation. Access stays effective during the Undo window and ends through the existing command. A connection that was already suspended has a separate Resume action with explicit permission review.

The private workspace connector is explicitly distinguished from scoped Tutor grants: its holder can call the existing direct-write and proposal-approval tools. Its disclosure does not promise an approval-only capability boundary. Scoped Tutor grants are read through the existing authenticated owner export, and revoke uses the existing versioned Tutor command. Delete counts use authorized owner queries; the bounded Money snapshot is labeled “At least 50” when it reaches its limit.

Website site access uses its exact-target revoke RPC, phone acknowledgement handling and owner checks. Revoke all confirms through Security's app lock or the configured web PIN and sends immediately. It uses Life Stop, versioned Tutor revoke commands and the existing owner-wide Money revoke command. Private connector addresses and individual Money permissions have their dedicated controls. Passkeys protect Money amounts on the device.

The merged comparison contains only the OS-L56 feature, tests and this record. The existing gate and full E2E workflow run the checks from the repository's shared CI configuration.

### Done-line evidence

| Done line | Implementation and verification |
| --- | --- |
| Search every settings row, current values, breadcrumb and highlighted destination | `v8/settingsIndex.ts`, `SettingsSearch.tsx`, `SettingsV8.tsx`; rendered target tests include the Safety card, specific goal archive and restore buttons, the Diagnostic key, Browser Safety, Money, named Android calendar switches, protected scoped Tutor grants and named capture devices. `os-l56-settings.spec.ts` exercises synonym and named-device search-to-row. |
| Safety check from real Security data | `security/SafetyCheck.tsx`, shared query hooks; `v8-grants.test.tsx` independent connection/site/device/passkey status and error case. |
| One consent component; unchanged meaning; website revoke-only | `oauth-consent/ConsentDetails.tsx`; `v8-consent.test.tsx` read-only, default Browser page-read disclosure, denied, unavailable, failed and flag-off states; `v8-grants.test.tsx` exact five sections and absence of website grant controls; existing OAuth PKCE/recovery E2E assertions retained. |
| Security grants, expiry, Undo, Revoke all, audit, passkeys and canonical links | `SecurityV8.tsx`, `ConnectionGrants.tsx`, `TutorGrants.tsx`, `useDeferredRevocations.ts`, `Passkeys.tsx`. Unit and browser coverage exercises the five-second window, pre-dispatch Undo, early dispatch on hide or navigation, changed grants and accounts, explicit Resume of an already suspended connection, read-only archived Exam grants, the confirmed bulk action and the Connections alias. |
| Auto-save, Undo, irreversible confirmations and deletion counts | `useSettingsAutoSave.ts`, `useAutoSaveSettings.ts`, v8 controls and adapters; `os-l56-autosave.test.tsx`, `os-l56-goals.test.tsx`, `os-l56-delete-account.test.tsx`, `os-l56-live-ui.test.tsx`, `os-l56-owner-writes.test.tsx`, `os-l56-integration-owner.test.tsx`; browser typed-confirmation case. Goal tests use the actual demo goal API and cover paging beyond 50 rows and stale versions. |
| Reminders master, quiet hours and OS settings | `SettingsPreferences.tsx`, `PhoneSettings.tsx`; `os-l56-reminders.test.tsx`, browser master/Undo/system-settings case; shared control contrast tests from OS-L50. |
| Appearance modes, all palettes, 200% text, motion, contrast, muted ground and preview | `Appearance.tsx`, `appearancePreferences.ts`, `appearance.css`; appearance unit cases and browser persistence/preview/Undo case; existing foundation muted-ground checks retained. |
| 48 px controls, native pickers, consistent headers | `SettingControls.tsx`, the v8 settings/security styles and shared AppBar/Sheet components; rendered control cases, no-overflow checks and the capture matrix. |

### Browser capture matrix

`tests/e2e/os-l56-captures.spec.ts` captures every changed canonical screen at **390×844** and **1180×820**, each in **day** and **night**, with `v8Look` enabled. Every case records the corresponding `assets-v9/plan/v9/v8-reference/screens/<family>-phone-<mode>.png` reference and attaches its PNG. The matrix covers the hub and search, Appearance, reminders and OS settings, planning and goals, activities, subjects, private Tutor connector and address replacement, scoped Tutor grants and queued revocation, Advanced and diagnostics, data and account actions, every integration provider, Security and Connections, queued Life revocation, suspended connections and Resume review, Revoke all confirmation, site access and queued revocation, devices, passkeys, audit, site rules, browser safety, blocked controls, and unavailable and ready OAuth. Aliases are tested against their shared source. Connected-state captures assert populated provider values. Security-granted and Revoke-all captures assert a scoped Tutor grant. The issued capture-device state asserts its named, active, highlighted row. The Gmail case maps to `oauth-consent-ready`. The Life PKCE capture records its OAuth reference and context.

### Verification before the OS-L50 merge

- Dependencies installed successfully with `npm ci --no-audit --no-fund`. No dependency or approved golden was added or changed.
- The final integrated source, including all three rounds' fixes and the latest foundation merge, passed `TZ=UTC NODE_OPTIONS=--max-old-space-size=3072 npm run build`: icons, TypeScript, Vite, PWA and 55 brand-asset checks.
- Broad validation on the round-one review tree: `TZ=UTC LEMMA_PERF=off npm test -- --maxWorkers=4 --reporter=dot` passed 6,579 tests in 791 files, with one pre-existing skipped test. One additional worker timed out before starting `tests/unit/review-runs/live.test.ts`; an isolated one-worker rerun passed its ten tests. Combined, 6,589 tests in 792 files executed successfully. The broad command itself exited nonzero because of that worker startup error; no assertion failed.
- The final canonical affected run after the latest foundation merge passed **331 tests in 43 files**, including actual LiveAdapter/TanStack/offline owner and pinned SDK transport tests, typed deletion, native reminder scheduling, search/destination/native-protection cases, Tutor contracts and partial bulk revocation, Undo after navigation, suspension/Resume/recovery, the default Browser disclosure, token contrast and existing flag-off Settings/consent regressions.
- `node scripts/ci/lint.mjs` passed on the final integrated source (**3322 files**); `node scripts/v7/generate-tokens.mjs --check` and `git diff --check` passed. The OS-L56 delta against the inherited foundation is **88 files, all within Scope**.
- Playwright discovery finds **234 cases without errors**: 220 captures, eleven workflow/alias cases and three OAuth cases, including complete real PKCE variants with v8 both on and off. The workflow cases also cover a named capture-device search, global Undo after leaving Security, and aggregate Life/Tutor revocation.
- The initial workspace lacked working Chromium and the disposable OAuth fixture runtime. The continuation uses Chromium 156 and the local Docker fixture.

The final affected test command was:

```sh
TZ=UTC LEMMA_PERF=off npm test -- \
  tests/unit/settings tests/unit/settings-v6 tests/unit/settings-v8 \
  tests/unit/security tests/unit/oauth-consent tests/unit/v8 \
  tests/unit/app/routes-lazy.test.ts tests/unit/data/study-weekdays.test.ts \
  tests/unit/data/live-subjects.test.ts tests/unit/money/n302-amount-reveal.test.ts \
  tests/unit/ui/v8-snackbar.test.tsx tests/unit/ui/v8-sheet.test.tsx \
  tests/unit/ui/v8-list-row.test.tsx tests/unit/adaptive/atlas-release-diagnostics.test.ts \
  tests/unit/adaptive/diagnostics.test.ts tests/unit/v7/v8-token-contrast.test.ts \
  --maxWorkers=1 --silent
```

### Initial self-review

Round one reviewed the entire published diff against main and reported eleven blockers. All eleven were fixed with regression coverage, including the foundation’s malformed-hash bootstrap regression, incorporated from its reviewed head.

Round two was a new reviewer who authored none of the code and independently reviewed the whole diff. It reported five grouped blockers: cross-account delayed writes/deletion, the missing Resume path for existing suspensions, incomplete or unmounted search destinations, quiet-hour defaults differing from the native scheduler, and capture fixtures that did not represent their named connected states. All five are fixed with regression coverage. The same pass extends the shared owner boundary to connector, capture, integration and audited Study-resource writes, and makes exact scoped Tutor grant rows searchable under native screen protection.

A fresh third reviewer independently reviewed the complete published diff at `8201efa69c932c342aebaaaef3adbaabbfa91fdc` against main. It reported five blockers: unbound Atlas tuning writes, Revoke all omitting scoped Tutor grants, named capture devices missing from search, the default Browser OAuth scope omitting its read disclosure, and the global connection Undo failing after navigation. All five are fixed with regression coverage. Static source, test and backend-contract review completed the three initial implementation rounds. Browser and live database verification followed after the merge from `main`.

Self-review: **3 rounds; findings fixed per round: 11, 5, 5; last round: 5 blocking findings, all fixed with regression coverage; stopped at the three-round cap.**

### Continuation self-review

For the concurrent `codex-C-OS-L56-3` pass, three fresh reviewers checked the diff against merged `main`. Round one identified missing search destinations for individual goal actions, the Diagnostic key, and named Android calendars. Round two found the offline calendar regression and missing passkey and screen-lock action names. Round three identified missing notification statuses and the hidden Android Suggestion model destination. Each finding was fixed with regression coverage. Search now reads the same permission labels as Reminders and focuses Try faster typing until the package controls are visible.

For `codex-C-OS-L56-1`, the first fresh reviewer found two blockers. The search index used the stored Writing Aid preference for Strict and unavailable aids, and the Study focus presets and review tuning lacked highlighted search targets. Tests cover the shared effective preferences and navigation to the rendered controls. The second reviewer found no blocker in those fixes. The third reviewer checked the combined branch and found that `/connections` depended on Beta state at startup. The alias now follows the live preference and preserves the legacy fallback. A Chromium test activates and deactivates it in the same document and selects the exact grants heading. All three findings are fixed.

### Verification after the OS-L50 merge

- `TZ=UTC NODE_OPTIONS=--max-old-space-size=3072 npm run build` passed on `cf1a2117`, including TypeScript, Vite, PWA artifacts and 55 brand asset checks. The build with the standard Playwright flag overrides passed as well.
- The affected Vitest command above passed **346 tests in 43 files** with one worker. The rendered tests cover offline calendar search, current notification status, the suggestion-model fallback, and exact grant and passkey actions alongside the Settings, Security and OAuth regressions.
- `node tests/mcp/sql/life-oauth-consent.mjs` passed against a disposable PostgreSQL 17 fixture, covering fixed scopes, owner authority, bounded grants, retry and replacement behavior, consent review and Stop.
- `node scripts/ci/lint.mjs`, `node scripts/v7/generate-tokens.mjs --check` and `git diff --check` passed. All 90 changed paths are in the OS-L56 scope. The `.github/` tree matches `main`.
- Chromium 156 passed all **108 flag-off v7 golden and screen capture cases**. The test wrote its candidate images to a separate working directory. The first v8 run captured all 220 screenshots and exposed one ambiguous selector in the separate Connections alias test. Both alias tests now select the exact heading.
- The refreshed v8 matrix passed **221 cases** on `cf1a2117`, producing 220 screenshots and covering the canonical aliases. The capture fixture now treats offline installation as unavailable so Settings captures are free of the service worker warning introduced by blocked registration.
- Chromium passed all **45 workflow cases** across `os-l56-settings.spec.ts`, `oauth-consent.spec.ts`, `settings.spec.ts`, `look-9b-settings.spec.ts`, `life-security.spec.ts` and `life-capture-settings.spec.ts`. The concurrent run passed 37. Seven passed on isolated retry, including the real PKCE flow with `v8Look` on and off and the PostgreSQL-backed browser safety and audit tests. The remaining v7 hub-scroll test passed once it explicitly selected the v7 Settings surface while Beta testing was on. Its scroll assertions and time limits are unchanged.
- The final test-only follow-up at `730c48f4` passed **30 Chromium cases**. It covered 28 captures at both viewports and in both colour modes with the updated offline fixture, the canonical alias test and the legacy hub-scroll test. Android bridge behavior was exercised with unit fixtures. Device tests are unavailable here because the environment has no KVM.

### Final combined verification

- The final source at `48eb860086745a583efb1ca63ef56b0544023f8e` passed the affected Vitest run, **346 tests in 43 files**, and the TypeScript, Vite, PWA and 55 brand-asset checks with `TZ=UTC NODE_OPTIONS=--max-old-space-size=3072 VITE_ALLOW_FLAG_OVERRIDES=1 VITE_FLAGS=-v6Shell,-v7Shell npm run build`. A supplementary repository-wide Vitest run was stopped to free resources for browser tests. The affected run completed.
- `npm run e2e -- tests/e2e/os-l56-captures.spec.ts tests/e2e/os-l56-settings.spec.ts` passed **232 Chromium 156 cases** with two workers and a local 60-second per-test timeout. It produced **220 PNGs**, 55 in each viewport/theme combination, with an index to their v8 references. Representative Settings, Security and Appearance captures were checked against the references. Layout, fixture state and absence of offline setup warnings were asserted in the run.
- `npm run e2e -- tests/e2e/oauth-consent.spec.ts` passed all **3** cases against disposable PostgreSQL 17, Supabase Auth and PostgREST. The tests cover real PKCE, approval, denial and recovery with `v8Look` on and off. The consent source and fixture are unchanged in the final combined tree.
- `V7_GOLDEN=1 npm run e2e -- tests/e2e/settings.spec.ts tests/e2e/look-9b-settings.spec.ts tests/e2e/life-security.spec.ts tests/e2e/life-site-access.spec.ts tests/e2e/life-capture-settings.spec.ts tests/e2e/v7-golden.spec.ts` verified **49** legacy cases across the main run and the targeted hub-scroll rerun. This includes **16** v7 golden captures. The hub-scroll test explicitly selects `-v8Look` and preserves its original assertions.
- `node tests/mcp/sql/settings-typed.mjs` passed against pinned PGlite. `node contracts/generate.mjs --check` passed. The published scope and merge-conflict checks passed with all 90 paths within scope.

### UI design gate follow-up

The fast gate on `719abe5f` flagged a raw stacking value in the Settings search and an unguarded hover rule on Security links. Settings now uses `--v7-z-sticky`. Security applies the hover background on hover-capable devices and keeps its keyboard focus style. The existing design limits were retained. `npm run audit:ui:gates -- tests/e2e/ui-design-lint.spec.ts --project=chromium --grep 'static style rules$' --workers=1` passed, as did the ratchet comparison against `origin/main` and the build with Playwright flag overrides.

The Chromium follow-up passed **33 cases** on the CSS changes, including all 11 v8 workflows, the canonical alias and legacy hub-scroll tests, and 20 refreshed Settings, search, Security and Connections captures at both viewport sizes in both colour modes. The 220-image capture archive includes those refreshed images.

### Rework order C-OS-L56-4

The Reminders controls and index show the effective server range and preserve valid saved endpoints. The server fallback is persisted only on enable or an edit. Local-only Android with an existing enabled preference and no range still displays empty fields. The browser regression searches for “quiet hours starts” and follows the result to the highlighted Starts control. The focused tests reproduced both settings findings before the fixes. [Rework verdict on `51b0eb64`](https://github.com/Mymayankyadav/lemma/pull/2063#issuecomment-7529136822)

The first independent self-review surfaced three in-scope findings. The note and index distinguish the server fallback from Android's on-device schedule. Each missing or invalid legacy endpoint falls back independently. Search reports no active permissions for an expired connection and shows when a registered phone is in session. Regression cases cover each change. The second independent review found no additional in-scope blocker and confirmed that all 90 paths are within Scope.

- The affected Vitest command above passed **353 tests in 43 files** on the self-reviewed source. `npm run typecheck`, repository lint, generated tokens and contracts, and `git diff --check origin/main` passed. All 90 paths are within Scope and `.github/` matches `main`.
- The initial rework build passed all **232 Chromium cases** across `os-l56-captures.spec.ts` and `os-l56-settings.spec.ts`, including the Starts search regression and flag-off Settings. It produced 220 screenshots across the two viewports and two colour modes. The existing static design check passed again after the self-review fixes.
- `node tests/mcp/sql/life-oauth-consent.mjs` passed in disposable PostgreSQL 17, and `node tests/mcp/sql/settings-typed.mjs` passed with the CI-pinned PGlite. These checks cover the existing consent and settings contracts.

### Rework order C-OS-L56-5

Revoke all includes active Money grants using the existing owner-wide `money_grants.revoke_all` command and checks the matching receipt. Life and Money management flags control their links and screens. The bulk action still covers either family's existing grants with those flags off. Android uses Security's existing app-lock confirmation. The Tutor bulk action walks all unrevoked grants and verifies the remainder using owner records, so a fast device clock cannot omit a grant. For checkpoint grants on archived paths, Security resolves the exact project and checkpoint through the existing owner export and invokes the same scoped revoke command. Unit, browser and Money SQL regressions cover reply, lock, owner, clock and archive behavior.

Each Connections capture waits for the canonical URL and the populated Claude grant with its active Revoke control. The v7 day and night palette cases explicitly choose the v7 Settings surfaces and retain their text and border contrast thresholds. [Connections and grants verdict](https://github.com/Mymayankyadav/lemma/pull/2063#issuecomment-7529305640) · [Palette gate](https://github.com/Mymayankyadav/lemma/pull/2063#issuecomment-7528788387)

Three independent self-review rounds found three in-scope issues in the first round and one in the second. Tests cover existing grants with the management flags off, the generic Android app lock, a device clock ahead of the server, and archived checkpoint grants. The third round found no additional in-scope issue and checked all 93 changed paths.

- The affected Vitest command above plus `tests/unit/money/connection-access.test.ts` passed **359 tests in 44 files**. TypeScript, repository lint, generated tokens and contracts, the static design check, and `git diff --check origin/main` passed.
- Chromium passed **77 workflow and capture cases** across `palette-grid.spec.ts`, `os-l56-settings.spec.ts` and the Security/Connections subset of `os-l56-captures.spec.ts` on the rework build. This includes both palette timeouts from the gate and 56 refreshed captures across both viewports and colour modes.
- `node tests/mcp/sql/money.mjs`, `node tests/mcp/sql/n193-tutor.mjs`, and `node tests/mcp/sql/n242-n246-exam-tutor.mjs` passed on the CI-pinned PGlite. The Money suite verifies owner-only bulk revocation, receipt replay, and isolation of the other owner's grant.

### Continuation C-OS-L56-6

Security now lists unexpired Exam Tutor grants on archived paths with their expiry and an explanation beside the disabled Revoke action. Search shows that revocation is unavailable and opens the exact grant row. The catalog resolves archived project details through a one-row owner export. Revoke all still reports the remaining Exam grant and revokes eligible checkpoint grants on archived paths. The regression tests reproduced the missing row and missing search status before the fix.

The first independent self-review found the archived-grant visibility issue. The second found a TypeScript narrowing error in the fix, which is covered by the production build. The third found no additional in-scope blocker.

- The affected Vitest command plus `tests/unit/money/connection-access.test.ts` passed **360 tests in 44 files**. The Playwright preview build, static design audit, lint, generated tokens and contracts, and diff checks passed.
- The Money, checkpoint Tutor, and Exam Tutor SQL suites passed on CI-pinned PGlite. The server contracts for individual Undo and archived Exam revocation still need dedicated verification once they are available.

OS-L57 landed at `548a6961` while this order was active. Its new Undo operation covers activity and mail triage rows. The grant contracts below still need a Control decision.

### Continuation C-OS-L56-7

Merged `main` through OS-L55 and OS-L57. Four fast-gate failures reproduced against the merged Reader. A local check opened the import sheet and exercised its rendered borders at 3:1 and the three format labels at 320 px and 200% text. CI escalated the shared failures to main incident #2069, which owns the repair. [PR gate run](https://github.com/Mymayankyadav/lemma/actions/runs/48182771352) · [Reader incident](https://github.com/Mymayankyadav/lemma/issues/2069)

Goals and activities now cancel earlier list reads before applying a versioned save or Undo receipt, keep any newer version already in the list, and restart interrupted reads. Updates carry only the edited fields. The goal test waits for the rendered archive and restore and verifies version 3 survives a delayed archived response. The activity tests reproduce a stale list response and a queued timing edit that could overwrite a name saved elsewhere. Flag-off activity management is covered in the same test suite.

### Continuation C-OS-L56-8

The hosted unit job on `52a57c5e` recorded 6,902 passing tests and one unhandled error. A native startup timeout called `getComputedStyle` during JSDOM teardown. The platform fixture now runs that deferred callback while the document is available and verifies that it reads the body style. Existing startup and listener assertions still run. All four browser failures match the Reader incident on `main`. [PR gate run](https://github.com/Mymayankyadav/lemma/actions/runs/48196596458) · [Reader incident](https://github.com/Mymayankyadav/lemma/issues/2069)

### Continuation C-OS-L56-9

The hosted unit job on `1ca3ee75` completed with all 6,902 tests passing across 819 files. Its Reader shard ran against `main` before the incident repair. This branch now incorporates `f9edb081` from `main`, including the Reader import-sheet contrast and enlarged-text checks and the Reader handoff coverage from PR #2070. [Hosted unit job](https://github.com/Mymayankyadav/lemma/actions/runs/48207658154/job/147982390863) · [Reader repair](https://github.com/Mymayankyadav/lemma/pull/2070)

### Control decision and follow-up

The 9 Dec Control decision sets the scoped behavior to cancellation before dispatch with existing commands. Hiding the page or leaving the Settings view starts the fresh read immediately. Archived Exam Tutor grants are read-only in Security with their expiry and directions to reopen the study path and manage the grant in Exam Tutor. Exact revocation from an archived path needs a server operation. The transactional Life suspension and authorization revision check belongs to the server follow-up. [Control decision](https://github.com/Mymayankyadav/lemma-control/blob/main/specs/OS-L56.md) · [Life server follow-up #2078](https://github.com/Mymayankyadav/lemma/issues/2078)

### Continuation C-OS-L56-10

Merged `main` through `850ffcc0`, including the shared search integration. Two fresh reviewers checked the full PR diff. Round one found that Site Access could lose its error when another action replaced the snackbar and that a queued Tutor row kept its original Revoke name for screen readers. Regression tests cover the persistent row error and the Revoking name. Round two found no blocker. Browser verification also caught a Life test looking for the Tutor status. Both workflow tests now assert their own accessible pending action names.

`deferred-revocations.test.tsx`, `v8-grants.test.tsx`, `tutor-grants.test.tsx` and `site-access.test.tsx` cover the Undo deadline, page lifecycle, account and grant changes, and error feedback. `os-l56-settings.spec.ts` verifies the same behavior in Chromium and the existing immediate Revoke all flow. `os-l56-captures.spec.ts` waits for the populated Connections row and captures queued revocations and the explicit Resume review. Each capture records its corresponding v8 reference. The invocation and results for this head are in the PR body. [PR #2063](https://github.com/Mymayankyadav/lemma/pull/2063)

### Rework order C-OS-L56-11

Life, scoped Tutor, Money and website Site Access revokes run their fresh read and existing owner-bound command in a separately scoped service worker on supported web clients. Each worker operation compares its current grant, then verifies the pinned Auth session and device binding before dispatch. Its stored account marker contains IDs. The bearer is passed in memory for the single operation. Settings keeps the selected pane mounted when it crosses the wide layout breakpoint, preserving its Undo window. Android Site Access keeps the signed phone acknowledgement in the app.

Security shows unlocked Money chat grants with expiry and individually revokes through the existing grant ID and version command. The five-second Undo cancels the queued action. The fresh snapshot must match the original grant and device session. `money-grants.test.tsx` exercises Undo, an updated grant, session changes and the existing Money lock. `os-l56-settings.spec.ts` covers genuine document navigation for each grant family with the worker read held until the new page is visible, a changed Life grant, local and server session changes during the Life read, resizing a pending Life revoke, and exact Money grant revocation. `os-l56-captures.spec.ts` verifies that its pending rows and Undo are present through the screenshot and adds Money captures at both specified viewports in day and night.

### Known gaps (Harden)

- A browser with service workers blocked falls back to the live document for dispatch. In that configuration, start a revoke and replace the entire document while the fresh read is pending. The browser can end the read with the document. A browser or OS that stops all execution can also interrupt dispatch. The normal web navigation cases are covered with service workers enabled.
- Open an archived study path’s active Exam Tutor grant in Security. The row shows its expiry and directions to reopen the path. Its current exact owner command requires an active path.
- The Life database command cannot condition the write on the reviewed suspension and authorization revision. The server follow-up records the contract and reproduction. [Issue #2078](https://github.com/Mymayankyadav/lemma/issues/2078)
- In the Money bulk-revoke fixture, add 50 newer revoked grants ahead of an older active grant. Security filters the newest 50 snapshot records and omits the active grant. Revoke all still reaches it. [Reviewer reproduction](https://github.com/Mymayankyadav/lemma/pull/2063#issuecomment-7543598028)
- In the active Money grant fixture, unlock Money and rename the grant to “Household reconciliation”. The name renders in Security. Searching that name in Settings returns no result. Selecting the “Money chat” search result highlights the group heading. [Reviewer reproduction](https://github.com/Mymayankyadav/lemma/pull/2063#issuecomment-7543598028)

### Review order R-OS-L56-51426f5-1

Settings v8 now retains the existing Privacy destination and its device-local Clear search history action when `universalSearch` is enabled. The Lemma bar's `/settings privacy` command and Settings search both reach the control. The browser regression checks that clearing history removes the current demo profile's search records and preserves the other profile's records. The capture matrix includes Privacy at both viewports and in both modes.

### Continuation C-OS-L56-12

The merged Money journal test enables `v8Look` and opens Data and account to delete the signed-in owner. The local failure trace showed that its default array responses for the Life security overview and site-access RPCs crashed Settings before it could render. The test now returns empty permission lists in the objects those RPCs return and opens the v8 **Delete account** button. It selects the backup acknowledgement by keyboard and types the exact confirmation phrase. It then checks that deletion clears the owner's Money journal and keys, keeps the other owner's key and encrypted record, and sends no further Money writes. [Fast-gate failure](https://github.com/Mymayankyadav/lemma/actions/runs/48244663890/job/148105019920)
