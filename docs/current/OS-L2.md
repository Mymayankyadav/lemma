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
| `provenance.json` | Unsigned source revision, build profile, producer digest, toolchain, payload hashes, and archive-member inventories. |
| `SHA256SUMS` | Standard SHA-256 records for the three payloads and `provenance.json`. |

The tar archives use sorted regular files, mode `0644`, numeric owner and group `0`, and the source commit's timestamp. The verifier checks the exact inventory, file hashes, canonical archive members, expected source and profile, and pinned contract bytes without extracting anything. It also requires nonempty startup scripts, linked startup assets, icons, and generated Kotlin. Use the same producer script and Node/zlib version, platform and architecture to verify. The npm version in the provenance is producer-reported.

### Verification

- `npm test -- tests/unit/release` covers the Android-mode invocation, revision-pinned public production settings and ambient override isolation, reproducibility, generated contract and token contents, GNU tar interoperability, `SHA256SUMS`, and failure without partial output.
- `npm test -- tests/unit/contracts tests/unit/look-0.test.ts`, `node --test scripts/tokens/kotlin.check.mjs`, and `node contracts/generate.mjs --check` cover contract and token compatibility.
- The full diff contains only this note, the packager, and its release test suite. The repository's PR gate and full end-to-end workflow cover their existing checks.

Control's [OS-L2w](https://github.com/Mymayankyadav/lemma-control/blob/main/specs/OS-L2w.md) owns the nightly and manual workflow, build attestation, and `web-YYYY.MM.DD` publication. It also owns the dispatch run and `gh attestation verify` on a published asset. Record those results here once the release is authorized.
