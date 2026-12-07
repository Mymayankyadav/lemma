## incident #2023 · Reader styles use the dock for fixed positioning

Base: `main` at `454ec9808f60fa706f3daa5060b562d575c9a042`. Builder: `chat-926484#bwvk`.

### Cause and fix

The existing v7 feature-style gate reproduced the main failure: its result contained exactly `reader/tools/readerMarks.css` and `reader/tools/readerReferencePeek.css`.

- The reference popover loses only its redundant `position: fixed` declaration. Its existing `showModal()` call supplies native modal positioning; its insets, dimensions, scrolling, backdrop and other styles remain intact.
- Selected-text actions now render through the shared v7 `Dock`, including its `v7-pinned-dock` class and measured bottom-clearance lifecycle. Reader uses the legacy shell with v7 tokens scoped to `.reader-frame`, while the Dock stylesheet targets `html[data-v7]`; the existing shared Tailwind `fixed` utility pins this Dock in that scope. No feature CSS or inline style declares fixed positioning.
- The selection bar keeps its phone, wide and modal offsets, its `group` role and `Mark selected text` label, its button order and mouse-down selection preservation, and its portal into the active Original dialog. The existing phone inset keeps it above the bottom reader controls.
- The design lint, shared Dock, shell, dependencies and flags are unchanged.

### Verification

- **Regression coverage:** `tests/e2e/reader/tools.spec.ts` adds a 390 × 844 test for the real locally scoped reader: Dock identity, computed fixed positioning, viewport fit, clearance above the Ask Claude footer, published and cleaned-up bottom clearance, and Tab/Enter saving the selected quotation. The existing phone reference-peek case additionally checks complete viewport fit and close-button focus; its Escape, return-focus and navigation assertions are retained.
- **Typecheck and static checks:** `npm run typecheck`, `node scripts/ci/lint.mjs`, `node scripts/v7/check-kit.mjs` and `git diff --check` passed.
- **Production build:** `VITE_ALLOW_FLAG_OVERRIDES=1 VITE_FLAGS=-v6Shell,-v7Shell npm run build` passed, including the PWA and asset checks.
- **Reader units:** `npm test -- --maxWorkers=2 --reporter=dot` with `tests/unit/reader/{marks,marks-memory,pdf-marks,pdf-mark-evidence,pdf-marks-query,pdf-marks-cache,mark-proposal,reference-preview,reference-link,reading-text-citations,tool-session}.test.{ts,tsx}` (each existing filename supplied explicitly) passed **68 tests in 11 suites**.
- **Browser checks:** `TMPDIR=/workspace/scratch/88190577572c/reader-kbd-tmp npx playwright test tests/e2e/v7-design-lint.spec.ts tests/e2e/reader/tools.spec.ts --config ../playwright.incident-2023.config.mts --workers=3 --reporter=line` passed **519 tests**: all **468 design-lint tests**, including the unchanged incident gate and **26 design-role overlap checks at 390 × 844**, plus all **51 reader-tools tests**. The local wrapper preserves repository test settings and substitutes scratch-only Chromium 153.0.8010.0 because the system launcher has no binary and the standard Playwright download returned HTTP 403; no repository package or configuration changed.
- **Independent self-review:** one fresh GPT-6.2 Sol Max subagent reviewed the full diff against `lemma-control/REVIEW.md`; one round, zero blocking findings.

Nothing left.
