## OS-L56 — Settings, consent and Security

Task: OS-L56 · Agent: chat-273191#ffki

Built on `task/OS-L50-v8-foundation` (PR #2058), beginning at `7cf9fe4b378663a96c7f4ac94654bb5d370b8f0b` and merging the foundation's integrated `2629835d1f494179573fddc55ac881e2a210a831` head without rebasing. The new surfaces use OS-L50's default-off, Beta-on `v8Look` flag and its shared AppBar, Sheet, Snackbar, controls, roles and dock clearance. The legacy settings, consent and Security branches remain available with that flag off.

### What changed

- Settings now has a label and synonym index, breadcrumbs, current values and stable row links. Search follows the destination and focuses/highlights its row after asynchronous content arrives. It includes conditional controls and dynamic subjects, study goals, activities, provider configurations and Security records.
- Safety check reads the same connection, site, device and passkey queries as Security. Loading, unavailable and empty states are distinguished; each status leads to its canonical control.
- `ConsentDetails` supplies the same five sections to OAuth, Life connection grants, website site access, Study tutor connections, data integrations and capture tokens: **Can read · Can propose · Cannot · Expires · Revoke**. OAuth still submits the existing six scope IDs; approval labels describe the actual selection. The default browser scope can permit approved Drive operations, so it says **Allow selected access**. A purely read-only selection says **Allow read-only**. Deny remains a separate action.
- Security owns active Life grants and their actual expiry, Revoke, Revoke all, site access, devices, passkeys, site rules, browser safety, and What Claude saw. `/connections` lands there. Integration setup links there for connected grants; Gmail disconnect remains confirmed because reconnecting needs new Google consent. Public-source follows can be restored without creating private account grants.
- Beta and Advanced share one source. Study and Advanced study share one source. Tutor settings link to the single connector disclosure and private-address controls in Security.
- Toggles, selectors, text fields, subject edits, planning capacity, study goals and activity presets save through their existing adapters. Saved/Undo uses a serialized queue, rolls back failed writes, preserves unrelated fields and fences account changes. Versioned resources retain their existing optimistic concurrency checks. Creating a new goal or activity remains an explicit resource creation action.
- Reminders has a master switch, disabled dependent controls, quiet hours and a system notification settings action. The browser action explains where its site/device permission lives; the native action uses the existing settings bridge. Switches use OS-L50's accessible 48 px controls and control-border tokens.
- Appearance provides System, Day and Night; independent selection among all existing day and night palettes; 85–200% text; reduced motion/effects; high contrast; Muted background; sound and haptics; and an immediate palette preview. Device visual preferences are applied on subsequent routes, including standalone consent, without changing the flag-off account theme.
- Data and account presents actual backup actions, the existing account-deletion flow with exact typed confirmation and acknowledgement, and counts from the current account. Native pickers, 48 px steppers and sliders replace number spinners in the v8 settings forms. Settings pages use Back, title and a breadcrumb eyebrow.

### Revocation and permission boundaries

The existing backend's terminal `revoke` invalidates OAuth bindings and cannot be reversed without fresh consent. The v8 one-tap operation therefore **suspends access immediately on the server**, presents Undo for five seconds, and then calls that terminal revoke. Undo resumes only the originating suspension while its account generation, policy generation and original grant IDs still match; it does not issue a new grant or extend an expiry. A durable, account-scoped intent recovers interrupted finalization, and origin-wide Web Locks serialize the check/mutation in browsers that support them. Failed finalization leaves access suspended and offers a real retry. Recovery honors the acknowledged deadline if another tab first saw a request before suspension completed.

Website site access remains strictly **view and revoke**. It has no grant, enable, broaden, expiry extension or restoring Undo action. Its existing exact-target revoke RPC, phone acknowledgement handling and owner fencing are retained. Revoke all uses the existing Life Stop operation and app-lock confirmation. Passkeys are the existing device protection for Money amounts; the UI does not imply that they are a new account sign-in credential.

No OAuth scope, backend permission semantics, migration, dependency, backup implementation or protected CI file is changed by OS-L56. Changes from OS-L50 appear in the diff while its stacked base is open.

### Done-line evidence

| Done line | Implementation and verification |
| --- | --- |
| Search every settings row, current values, breadcrumb and highlighted destination | `v8/settingsIndex.ts`, `SettingsSearch.tsx`, `SettingsV8.tsx`; exhaustive index and rendered target tests; `os-l56-settings.spec.ts` search-to-row case. |
| Safety check from real Security data | `security/SafetyCheck.tsx`, shared query hooks; `v8-grants.test.tsx` independent connection/site/device/passkey status and error case. |
| One consent component; unchanged meaning; website revoke-only | `oauth-consent/ConsentDetails.tsx`; `v8-consent.test.tsx` read-only, denied, unavailable, failed and flag-off states; `v8-grants.test.tsx` exact five sections and absence of website grant controls; existing OAuth PKCE/recovery E2E assertions retained. |
| Security grants, expiry, Undo, Revoke all, audit, passkeys; canonical links | `SecurityV8.tsx`, `ConnectionGrants.tsx`, `connectionRevocation.ts`, `Passkeys.tsx`; live expiry, suspension/Undo, concurrent finalization, failure retry, lost acknowledgement, same-owner recovery, changed grants and delayed acknowledgement regressions; canonical route inventory and browser alias case. |
| Auto-save, Undo, irreversible confirmations and deletion counts | `useSettingsAutoSave.ts`, `useAutoSaveSettings.ts`, v8 controls and adapters; `os-l56-autosave.test.tsx`, `os-l56-goals.test.tsx`, `os-l56-delete-account.test.tsx`; browser typed-confirmation case. Goal tests use the actual demo goal API and cover paging beyond 50 rows and stale versions. |
| Reminders master, quiet hours and OS settings | `SettingsPreferences.tsx`, `PhoneSettings.tsx`; `os-l56-reminders.test.tsx`, browser master/Undo/system-settings case; shared control contrast tests from OS-L50. |
| Appearance modes, all palettes, 200% text, motion, contrast, muted ground and preview | `Appearance.tsx`, `appearancePreferences.ts`, `appearance.css`; appearance unit cases and browser persistence/preview/Undo case; existing foundation muted-ground checks retained. |
| 48 px controls, native pickers, consistent headers | `SettingControls.tsx`, the v8 settings/security styles and shared AppBar/Sheet components; rendered control cases, no-overflow checks and the capture matrix. |

### Browser capture matrix

`tests/e2e/os-l56-captures.spec.ts` captures every changed canonical screen at **390×844** and **1180×820**, each in **day** and **night**, with `v8Look` enabled. Every case records the corresponding existing `assets-v9/plan/v9/v8-reference/screens/<family>-phone-<mode>.png` reference and attaches its PNG. The matrix covers the hub/search, Appearance, reminders/OS settings, planning/capacity/goals, activities and their editor/creation form, subjects and their editor, Tutor/Study consent and address replacement, Advanced/diagnostics, data/backup/capture/deletion, every integration provider and Gmail disconnect, empty/granted Security, Connections/Revoke all, site access and its confirmation, devices/passkeys/audit/site rules/browser safety/blocked controls, and unavailable/ready OAuth. Aliases are tested against their shared source instead of duplicating implementations. Existing approved goldens are unchanged.

Local Chromium execution is unavailable: Playwright's download returned HTTP 403, and `/usr/bin/chromium` points to an absent `/usr/lib/chromium/chromium`. Capture definitions can be discovered locally; **no local screenshots or visual-comparison pass are claimed**. CI/review must execute the matrix and the existing flag-off captures.

### Verification status

- Dependencies installed successfully with `npm ci --no-audit --no-fund`.
- `NODE_OPTIONS=--max-old-space-size=3072 npm run typecheck` passed on the integrated source. Earlier overlapping attempts were terminated with exit 137; after the authors finished, the complete checker ran and its four new typing issues were fixed.
- The combined Security/consent, legacy settings, goals, adapter, route-inventory and shared-component command passed **194 tests in 24 files**. The Settings/Settings-v8 command passed **84 tests in 15 files**, including the new search, appearance, auto-save, availability, reminders, integration and deletion cases. These runs overlap; they cover 216 distinct tests in 31 files.
- `VITE_ALLOW_FLAG_OVERRIDES=1 VITE_FLAGS=-v6Shell,-v7Shell npx vite build` passed. The standard `npm run build`, including generated icons and postbuild PWA/brand checks, is being recorded on the same integrated source.
- `node scripts/ci/lint.mjs` passed (3304 files); `git diff --check` passed. The OS-L56 delta against its foundation head contains 69 files and no path outside its task scope.
- `npx playwright test tests/e2e/os-l56-settings.spec.ts tests/e2e/os-l56-captures.spec.ts --list --reporter=json` discovered **184 cases without errors**: 176 screen captures and eight workflow/alias cases. Execution and reference-image comparisons require Chromium; the environment limitation is recorded above.
- Fresh-subagent self-review is in progress on the complete published diff; its result will be recorded before the final push.

### Completion

Implementation is in the PR; the integrated tests and fresh review are in progress. The final verification record will replace this progress statement.

Waiting for base: #2058
