## OS-L27 · Sign-in returns to the app that started it

Agent: chat-199951#4nzy

### What changed

Android sign-in now resolves its callback as `<app id>://auth/callback` using `App.getInfo().id`. The lookup is lazy and its promise is cached, so overlapping sign-in and incoming-link calls share one read. Failed app-info lookup, including a missing app ID, resolves to the existing production callback and stays cached.

Both starting OAuth and finishing its callback use that same resolved address. The link parser requires the running app's address and matches its complete callback path before an optional query or fragment. Production and canary therefore refuse each other's callbacks before closing the sign-in tab or exchanging a code. Existing code/error parsing, return-route restoration, and the warning when sign-in never returns remain intact.

This fixes the existing Android sign-in flow. Website sign-in still redirects to the current origin and pathname and does not call the native bridge. There is no new dependency, feature flag, manifest change, or Supabase change.

### Done verification

| Requirement | Evidence |
| --- | --- |
| Android callback uses `App.getInfo().id` for the production and canary IDs | `tests/unit/android/auth-callback.test.ts`: `sends the production callback and exchanges only a code sent to that app` and its canary case assert the exact `signInWithOAuth` redirect and successful code exchange. |
| App ID is read once and cached | `reads the Android app ID once when callback lookups overlap and on later calls` asserts one bridge call across concurrent and later lookups. Each complete sign-in flow also asserts a single read across initiation and callback handling. |
| Failed lookup falls back to the real app ID and stays cached | `caches the production callback when Android app info fails` verifies repeated lookups use `io.github.mymayankyadav.lemma://auth/callback` after one rejected bridge call. |
| Each app accepts its own callback and refuses the other app's callback | The two complete flow tests verify accepted code exchange and no browser/database side effects for the other app's URL. `tests/unit/android/auth-links.test.ts` also covers both app IDs with query and fragment codes/errors, empty payloads, cross-app callbacks, and lookalike paths. |
| The real app retains its sign-in behavior | The production flow still uses the existing callback, exchanges its code, restores the requested route, and removes its browser listener without a false warning. `keeps the waiting state when the callback carries no code or error` preserves the timeout warning. The existing platform, native-startup, and N157 tests remain covered. |
| The website is unchanged | `keeps the website redirect on the current page without calling the native bridge` exercises the real `LiveAdapter.signIn`, checks the current-page redirect and saved return route, and verifies no app-info lookup or custom tab. |
| Owner's canary redirect URL is documented | The exact URL and settings location are below. |

### Validation

- The repository's `scripts/ci/affected.mjs` import-graph selector chose 168 unit files and no affected E2E or SQL tests. `TZ=UTC npm test -- --maxWorkers=4` with those selected paths — passed, 168 files / 955 tests, no skips. The first local run passed 954/955: the existing `editor-data.test.tsx` explicitly requires UTC while this host uses Asia/Calcutta. Rerunning the unchanged suite with its required UTC environment passed all 955.
- `npm test -- tests/unit/android/auth-callback.test.ts tests/unit/android/auth-links.test.ts tests/unit/android/platform.test.ts tests/unit/audit/native-startup.test.tsx tests/unit/v7/n157-an3.test.tsx` — passed, 5 files / 54 tests.
- `npm run build` — passed TypeScript, the production build, PWA artifact checks, and asset lint.
- `npm exec -- vite build --mode android --outDir ../os-l27-android/lemma --emptyOutDir` — passed the Android web bundle build.
- `node scripts/ci/lint.mjs` — passed.
- `git diff --check` — passed.

Self-review: 1 round by `/root/self_review` (GPT-6.2 Sol Max, wrote none of the code), no blocking findings under B1–B9. The reviewer independently reran the five focused files: 54 tests passed.

Device tests not runnable here (no KVM).

### Owner configuration

In Supabase → Authentication → URL Configuration → Redirect URLs, add:

`io.github.mymayankyadav.lemma.canary://auth/callback`

The production redirect remains `io.github.mymayankyadav.lemma://auth/callback`. The Owner makes this server-side setting change; Android manifests belong to A17.

### Completion

Nothing left in the OS-L27 implementation. Owner configuration and device validation remain the explicitly separate responsibilities above.
