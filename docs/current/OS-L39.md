## OS-L39 · Workspace links and Search "Go to…" open Lemma's browser

Agent: `chat-276552#63da`.

### Implementation

`src/platform/browser.ts` exposes `browserAvailable()` and `openBrowser(url)` through the platform port. The port detects the Android `LemmaLife` plugin's advertised `browserOpen` promise method and preserves the existing `LemmaNative` capability surface. It sends `{url}` only when supported and accepts the contract's `{ok: true}` acknowledgment. The result distinguishes an opened browser, an unsupported host, and a failed or refused request.

The `browserLinks` feature flag defaults off and is enabled in `betaDefaults`. One delegated function in `V7Shell.tsx` opens external HTTP(S) anchors through the adapter, including anchors in shell-owned React portals. Its capture path handles rich-text anchors nested inside router links before the outer link can navigate; ordinary anchors use the bubbling path so already-handled clicks remain handled. Same-origin navigation, modifier and non-primary clicks, downloads, other URL schemes, and absent adapters keep their existing behavior. An explicit native `unsupported` reply activates a fresh anchor outside the shell with the original URL, target, relation, and referrer policy, preserving ordinary external navigation on Community and older hosts without replaying control handlers. Other errors and refusals show a retry message and never take that fallback.

Search adds a first **Go to <host>** row for HTTP(S) URLs and bare dotted hostnames when the flag and adapter are available. Bare hosts use HTTPS. Click and Enter open the address through the adapter; arrow navigation, restored workspace selection, and result accessibility are preserved. Browser destinations are not stored in workspace recents or passed to the internal router. Search Money retains its scoped workspace results and gets the same explicit browser action for a URL. Failed opens show an alert inside the sheet and allow retry.

Web and iPad do not advertise the Android Life capability, so neither path changes there. A9's pre-A7 stub and Community hosts can advertise the method while replying `unsupported`; workspace links preserve ordinary navigation in that case, while the newly offered Search action reports that it could not open Lemma's browser. The Android activity implementation and the Android web pin remain the separately assigned Android/Control work.

### Verification

| Done line | Automated evidence |
| --- | --- |
| Platform adapter present, absent, and bridge error | `tests/unit/platform/browser.test.ts`: exact Life dispatch, no proxy false positives, missing or ambiguous method advertisement, revoked advertisement, web/iPad absence, rejection, explicit unsupported reply, validation/policy refusal, and malformed acknowledgment. Existing `tests/unit/platform/port.test.ts` and `tests/unit/android/bridge.test.ts` retain the legacy bridge checks. |
| External workspace links with normal-click exceptions | `tests/unit/v7/workspace-browser-links.test.tsx`: mounted shell with external HTTP/HTTPS/protocol-relative links, nested targets, a React portal, and rich-text links inside router cards; same-origin links, all modifier keys, non-primary buttons, downloads, flag off, adapter absent, handled events, unsupported schemes, malformed URLs, non-links, unsupported-host fallback with preserved attributes and no replay, and retry without fallback after failure. |
| Search URL/bare-host first row only with capability and flag | `tests/unit/v7/search-browser.test.tsx`: absolute HTTP/HTTPS URLs, bare-host normalization and first position, click, arrow keys and Enter, restored result identity, ordinary text, numeric text, unsafe scheme, adapter absent, flag off, scoped Money results, recents exclusion, and failed-open retry. Existing capture/search tests retain workspace search behavior. |
| Flag off by default and on in beta | `tests/unit/flags.test.ts`: production defaults, beta opt-in, and explicit flag disable. |

Local validation on 6 December 2026:

- The command below passed **259 tests in 34 files**, including every specified test and affected native startup, session, owner, Money, and v7 regression suites.
- `npm run typecheck` passed.
- `node scripts/ci/lint.mjs` passed: 2,771 files OK.
- `git diff origin/main --check` passed.

```sh
npm test -- tests/unit/platform tests/unit/android tests/unit/flags.test.ts tests/unit/v7/capture-search.test.ts tests/unit/v7/search-browser.test.tsx tests/unit/v7/workspace-browser-links.test.tsx tests/unit/v7/n154-feel.test.tsx tests/unit/v7/n156-icons.test.tsx tests/unit/v7/n130-decisions.test.tsx tests/unit/v7/n157-u4.test.tsx tests/unit/v7/n157-android.test.ts tests/unit/v7/brand-mark.test.ts tests/unit/audit/native-startup.test.tsx tests/unit/audit/native-session-race.test.ts tests/unit/audit/timer-replay.test.ts tests/unit/audit/native-push-owner.test.ts tests/unit/audit/native-signout.test.ts tests/unit/pad/pad-import.test.tsx tests/unit/money/search.test.ts tests/unit/money/engine/intake.test.ts tests/unit/money/share-owner.test.tsx tests/unit/money/intake-coverage.test.tsx --maxWorkers=4
```

Self-review: 2 rounds, by `/root/self_review` (fresh GPT-6.2 Sol Max subagent, no code authored). Round 1 found the Community unsupported-host navigation regression and nested rich-text router-link interception. Three mounted regression cases failed before the fixes; all passed afterward. The adapter distinguishes unsupported replies from errors and policy/validation refusals so only unsupported hosts get the fallback. Round 2 found no blocking issues.

Device verification: device tests not runnable here (no KVM). OS-L39's specified tests are unit tests and all pass; the separately assigned Android activity rollout and pin move remain with A7 and Control.

### Remaining

Nothing left.
