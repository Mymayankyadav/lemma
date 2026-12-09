## Incident #2069 — Reader end-to-end failures

### Root causes

- **OS-L50 Library checks.** OS-L55 moved the v8 import options from the inline `Reading formats` buttons to the `Import format` radio group in the `Add reading material` sheet. The contrast test waited for a missing button and the enlarged-text test counted zero formats. Shard 8 passed on `548a696` and failed on the OS-L55 merge `a9958887` and on `bcf2898`, this PR's base. [OS-L55 run](https://github.com/Mymayankyadav/lemma/actions/runs/48187423513/job/147906073257) · [Base run](https://github.com/Mymayankyadav/lemma/actions/runs/48194204699/job/147932017958)
- **OS-L55 Reader captures.** Both capture tests treated the popup event as the end of the handoff. Reader opens `about:blank` synchronously, then navigates the tab after the start RPC. In Chromium 153, `page.close()` could race with that navigation and remain pending until the two-minute test timeout. With a delayed start RPC, the tests could also close the blank tab and call the fake connector's `attach()` before a share existed, leaving the sheet stuck at `Waiting for Claude`. [Cancelled shard 4](https://github.com/Mymayankyadav/lemma/actions/runs/48187423513/job/147906073331)

### Fix and verification

- Both OS-L50 tests open the sheet using `Add material` and select the `Import format` radio group by its accessible name. They check at least 3:1 contrast for the selected segment and the group border, more than one format, and label containment at 320 px with 200% text. The four targeted day and night cases passed with the existing styles.
- Both OS-L55 tests wait for the new tab to reach the Claude handoff URL and show the local fixture title. They then close it, attach the fake connector, verify the Reader's connected state and continue to the existing assertions and captures. On `bcf2898`, Chromium `153.0.8010.0` traces showed both phone-night cases calling `page.close()` before the new document committed and waiting there while the fixture continued to answer RPCs. An injected 1.5-second start-RPC delay also failed both phone-night cases before the fix and passed both afterwards.
- The affected Reader and v8 unit suites passed 965 tests across 77 files. `node scripts/ci/lint.mjs` passed.
