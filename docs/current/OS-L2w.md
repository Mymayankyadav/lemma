## OS-L2w · publish-artifacts workflow

`.github/workflows/publish-artifacts.yml` (rules: PR #1986, merged 5 Dec 2026) runs nightly at 01:47 IST and on dispatch. It builds the Android web bundle, contracts and Kotlin tokens with the OS-L2 packager from one exact commit on `main`, attests their build provenance and publishes them as release `web-YYYY.MM.DD` (IST date; `.2`, `.3`… when that tag exists). A revision already published is skipped. The release is never marked latest.

### First release (verified by Control, 5 Dec 2026)

- Release `web-2026.12.05` from `d80bbf0683ebb94ec04914bb6ab65f2e019064b7`, run 47479334468 (dispatch).
- Assets: `lemma-web.tar.gz`, `contracts.tar.gz`, `LemmaTokens.kt`, `provenance.json`, `SHA256SUMS`.
- `sha256sum --check SHA256SUMS`: all four files OK.
- `gh attestation verify <file> --repo Mymayankyadav/lemma`: passes for `lemma-web.tar.gz`, `contracts.tar.gz` and `LemmaTokens.kt`; each is signed by `.github/workflows/publish-artifacts.yml@refs/heads/main`.

`lemma-android`'s `artifacts.lock` (A3) pins one of these releases by tag and SHA-256 and checks the attestation.
