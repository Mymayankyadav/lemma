## Release signing key moves to lemma-android's protected environment (rules, 8 Dec 2026)

`lemma-private` is on GitHub Free, which offers no branch protection or protected environments for private repositories, and Mayank has no PC for local signing (P7). Decision D10 is revised: the production signing key lives in `lemma-android`'s `release` environment. `lemma-android` is public, so environment protection is free. That environment allows only Owner-created `release-v*` tags and needs the Owner's approval for each run.

`.github/workflows/copy-release-key.yml` is a one-off. The Owner dispatches it from main after creating that environment and adding a short-lived `KEY_COPY_TOKEN`: a fine-grained token for `lemma-android` only, with Environments and Secrets write access. The workflow copies `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD` into that environment. `gh secret set` encrypts the values, so they never appear in the log. The workflow prints only the certificate's public SHA-256 fingerprint.

This repository keeps its own copy of the key until the P6 cutover, so `android.yml` releases continue. Control then deletes the workflow and `KEY_COPY_TOKEN` in a later `rules:` PR.

**8 Dec 2026:** the workflow ran once (run 48040127950) and set the 4 secrets. The certificate SHA-256 `fcd9af06…5196` matches core's published `android-build-999`. Mayank deleted `KEY_COPY_TOKEN` and the token, and the OS-L25 rules PR deleted the workflow.
