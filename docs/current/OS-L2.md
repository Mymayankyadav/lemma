## OS-L2 · Prepare the web bundle, contracts and tokens for release

`scripts/release/pack-artifacts.mjs` builds and verifies the release inputs from a full Git commit SHA. It exports tracked files and checks every blob and executable bit against Git. The export excludes local edits and ignored files. The packager uses a clean process environment, the public production settings committed at that revision, and the existing application flag defaults.

### Build and verify

Use Git with SHA-1 objects, GNU tar, and the same Node/npm toolchain for reproducible builds. Warm the npm cache in a checkout of the selected revision. Run the packager from the checkout that contains it. Choose a new destination with an existing parent outside the source checkout.

```sh
source_repo=/absolute/path/to/lemma
source_revision=$(git -C "$source_repo" rev-parse HEAD)
artifact_cache=/absolute/path/to/npm-cache
artifact_output=/absolute/path/outside/lemma/new-artifacts

npm --prefix "$source_repo" ci --ignore-scripts --include=dev --include=optional --no-audit --no-fund --cache "$artifact_cache"
node scripts/release/pack-artifacts.mjs pack --repo "$source_repo" --revision "$source_revision" --cache "$artifact_cache" --out "$artifact_output"
node scripts/release/pack-artifacts.mjs verify --repo "$source_repo" --revision "$source_revision" --dir "$artifact_output"
(cd "$artifact_output" && sha256sum --check --strict SHA256SUMS)
```

The packager installs from the warmed cache offline with lifecycle scripts disabled. It generates icons, contract types and tokens, then runs `vite build --mode android --outDir dist-android/lemma --emptyOutDir`. It validates the result in temporary staging and moves the five verified files into place together.

| File | Contents |
| --- | --- |
| `lemma-web.tar.gz` | Vite's Android-mode `dist-android/lemma` output under `lemma/`, with generated icons and `/lemma/` startup paths. |
| `contracts.tar.gz` | Manifest, indexed v1/v2 schemas and fixtures, TypeScript declarations, and `contracts/kotlin/LemmaLifeContracts.kt`. |
| `LemmaTokens.kt` | Kotlin design tokens rendered by the existing OS-L3 generator. |
| `provenance.json` | Unsigned record of the source revision, build profile, producer digest, toolchain, payload hashes, and archive-member inventories. |
| `SHA256SUMS` | Standard SHA-256 records for the three payloads and `provenance.json`. |

The tar archives use sorted regular files, mode `0644`, numeric owner and group `0`, and the source commit's timestamp. The verifier checks the exact inventory, file hashes, canonical archive members, expected source and profile, and pinned contract bytes without extracting anything. It also requires nonempty startup scripts, linked startup assets, icons, and generated Kotlin. Use the same producer script and Node/zlib version, platform and architecture to verify. The npm version in the provenance is producer-reported.

### Verification

Two builds of `c2f8523c1e0f2a3d686f2a2c2837984d4f05e421` using Linux x64, Node 24.22.3, npm 11.19.1, and Vite 8.3.5 produced byte-identical results for all five files. The second build ran from outside the checkout with ambient backend, flag, Git, and timezone overrides. Both outputs passed independent `verify` and `sha256sum --check --strict SHA256SUMS`. The checksum file's own SHA-256 was `98a437386235c7ec8c8c88f0879bf99d00bfd1da7cb9883a5e154ea32efa4617`.

- The web archive contained 868 files. Headless Chromium loaded the extracted bundle at `/lemma/` and reached the sign-in screen with external requests blocked.
- The contract archive contained 35 files. Kotlin 2.2.21 compiled the extracted `LemmaLifeContracts.kt` and `LemmaTokens.kt` together on JDK 21.
- `npm test -- tests/unit/release tests/unit/contracts tests/unit/look-0.test.ts` passed all 79 tests with Kotlin 2.2.21. The 43 release cases also passed on Node 22.23.5. They cover revision-pinned build inputs, reproducibility, archive and checksum interoperability, and cleanup after failure.
- `npm run typecheck`, `node scripts/ci/lint.mjs`, `node contracts/generate.mjs --check`, `node --test scripts/tokens/kotlin.check.mjs`, and `node scripts/v7/check-kit.mjs` passed.
- The repository's six smoke specs passed 62 of 63 cases on the installed Chromium 156. The compact-width Graph Paper Paths case timed out waiting for the `Stages` region and passed twice in isolation on the PR base.
- The base branch’s scope evaluator matched PR #1966 to OS-L2 and passed with zero warnings. The diff contains this note, the packager, and its release tests. GitHub blocked the hosted scope run before startup because the crew account could not trigger Actions. [Hosted scope run](https://github.com/Mymayankyadav/lemma/actions/runs/47372509646)

Nothing left in the packager. Control’s nightly and manual workflow owns hosted build attestation, `web-YYYY.MM.DD` publication, and the dispatch and `gh attestation verify` acceptance checks. Record those results here once the release is authorized. [OS-L2w](https://github.com/Mymayankyadav/lemma-control/blob/main/specs/OS-L2w.md)
