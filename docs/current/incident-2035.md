## Incident #2035: phone reader selection clearance

### Cause

Main `32464459fb72d13ca19b1fb577f73ef7c11faf19` fails the phone test
`docks selected-text actions above the phone reader footer and supports keyboard marking`
in `tests/e2e/reader/tools.spec.ts`. The incident's main CI run reports the
failure across all three retries.

Static inspection supports a stale test reference. OS-L36 added the fixed
`Selected passage actions` Dock above the `Mark selected text` Dock.
`ReadingView` measures the mark bar into `--reader-mark-actions-height`, and
`reader.css` adds that height and a gap to the passage dock's bottom inset.
`bottomChrome.ts` intentionally publishes the clearance of the topmost
visible fixed bar. The old assertion instead compares it with the lower mark
bar's clearance.

The empty passage notice has `sr-only`, without `fixed`. In this reader test
`html[data-v7]` is absent, so the global v7 fixed-position rule does not apply
to it. `bottomBarBox` rejects non-fixed elements. This conclusion still needs
browser confirmation.

### Fix prepared

Only the existing phone regression is changed; production CSS and measurement
are unchanged pending runtime confirmation.

- Keep exact equality for `--v7-bottom-chrome`, deriving the expected
  clearance from the topmost visible fixed `.v7-pinned-dock`.
- Preserve every existing check, including the mark bar above the footer,
  the Ask Claude button, keyboard focus, Enter-to-highlight, persisted anchor
  and selection cleanup.
- Require the passage-actions dock and the complete footer to fit in the
  viewport, and require the passage bar to be above both the mark bar and the
  footer, without overlap.
- Check that the empty notice is non-fixed and publishes no initial clearance,
  and that both selection bars disappear before clearance returns to its
  original value.

### Tests and hand-off

Local execution is blocked, so this PR is not Ready.

The exact requested reproduction command was attempted:

```sh
npx playwright test tests/e2e/reader/tools.spec.ts -g "docks selected-text" --project=chromium --trace off
```

It could not start: the shell sandbox failed with
`bwrap: Can't create file /workspace/scratch/0d73b3e0741b/.git: No space left on device`.
The clone fetched the main commit, but its checkout exhausted the remaining
disk space. The environment's approval policy rejected an escalated cleanup
command. No browser assertion ran, and there is no claimed local red/green
result. A fresh self-review subagent could not start for the same sandbox
startup error; the earlier read-only investigation is not a substitute.

Remaining verification on an environment with disk space and dependencies:

1. Run the targeted test against unmodified main at the base SHA above and
   record the failing assertion and dock geometry.
2. Run it on this branch and verify that the product stack and exact topmost
   clearance pass. If runtime evidence reveals a product defect, fix it
   within this incident before proceeding.
3. Run all phone and wide cases in the required files:

   ```sh
   npx playwright test tests/e2e/reader/tools.spec.ts tests/e2e/reader-ask.spec.ts tests/e2e/reader-read.spec.ts --project=chromium --trace off
   npm run check
   node scripts/ci/lint.mjs
   ```

4. Update this note and the PR body with actual results, complete the
   required fresh-subagent self-review, and only then add `ready` and the
   exact Ready comment naming the final pushed head.

Remaining: local reproduction, regression red/green confirmation, required
phone/wide suites, check/lint, and Ready hand-off. No protected paths,
dependencies, product code, or other tests are changed.
