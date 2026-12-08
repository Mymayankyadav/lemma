## OS-L25 · Core's android/ is frozen (rules, 8 Dec 2026)

The Android app lives in `lemma-android` (A1). The `scope` check in `scripts/ci/scope.mjs` now enforces two rules on core's `android/`, for files changed and for files renamed out of it:

- **ANDROID-FROZEN:** a PR that changes `android/**` fails unless it is a `bug #<n>` or `incident #<n>` fix. `rules:` PRs and CI's own PRs are exempt.
- **ANDROID-FORWARD-PORT:** a bug or incident fix that changes `android/**` must carry the PR body line `Forward-port: https://github.com/Mymayankyadav/lemma-android/pull/<n>`, naming the same fix in lemma-android.

`android.yml` keeps building and publishing core's app from `android/` until the P6 cutover.

This rules PR also deletes `.github/workflows/copy-release-key.yml`. It ran once, on 8 Dec 2026, and copied the signing key into lemma-android's `release` environment. Mayank has deleted `KEY_COPY_TOKEN`. See `docs/current/release-key-copy.md`.
