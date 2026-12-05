## OS-L2w · publish-artifacts workflow

`.github/workflows/publish-artifacts.yml` publishes the OS-L2 release inputs (`lemma-web.tar.gz`, `contracts.tar.gz`, `LemmaTokens.kt`, `provenance.json`, `SHA256SUMS`) as a GitHub release of this repository.

- **When:** nightly at 01:47 IST, and on dispatch with an optional full commit SHA (default: the head of `main`). Only commits on `main` are published, and only from `main`.
- **How:** it checks out the exact commit, warms the npm cache with lifecycle scripts disabled, runs `scripts/release/pack-artifacts.mjs pack` and `verify`, then `sha256sum --check --strict SHA256SUMS`, attests build provenance for the four payload files (`actions/attest-build-provenance`), and creates release `web-YYYY.MM.DD` (IST date; `web-YYYY.MM.DD.2` and so on when that tag exists) at that commit.
- **Not twice:** a commit already named in a `web-*` release body is skipped.
- **Not latest:** the release is created with `--latest=false`, so the APK release stays the repository's latest release.
- **Verify an asset:** `gh attestation verify lemma-web.tar.gz --repo Mymayankyadav/lemma`, then `sha256sum --check --strict SHA256SUMS` beside the downloaded files.
- **Who uses it:** `lemma-android` pins one release by tag and hashes in `artifacts.lock` (A3) and builds the beta (canary) app from it.

The first dispatch run and its `gh attestation verify` result are recorded here after this PR merges.
