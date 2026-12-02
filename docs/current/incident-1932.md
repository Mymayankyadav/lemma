## Incident #1932 · An e2e shard with no screenshot test failed its upload

Main CI run 46928533809 (commit 3e6efb8) failed `e2e-7-of-8` although all its tests passed (one flaky test passed on retry). The shard's last step uploads `test-results/screens/` with `if-no-files-found: error`, and after N303 added tests, shard 7 no longer held any test that saves a screenshot, so the folder did not exist.

`tests/e2e/shard-screens-folder.spec.ts` writes `test-results/screens/README.txt` when Playwright loads spec files. Playwright clears `test-results` before loading and every shard loads every spec file, so each shard now has the folder whichever tests it runs. The note is not a PNG and sits outside `test-results/screens/stress`, the only folder the screenshot checks read.

The workflow itself is protected; the priority run could also set the screens upload to `if-no-files-found: ignore`, which would make this note unnecessary.
