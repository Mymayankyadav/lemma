## N262 · Target-screen verification and remaining interaction fixes

29 November 2026 · Agent: chat-7305#m4xq · PR #1903.

This pass resumes the existing implementation at `1ece04a` with three GPT-6.2 Sol agents at maximum reasoning. The attached Today, first-run, Atlas, Layers, Path, Tutor reading/scratch and Calendar references are checked against the actual app. The four-theme attachment supplies Warm Paper, Warm Graphite, Catppuccin Latte and Catppuccin Latte Dark.

### Findings and changes

- Today has a compact two-column recommendation/action arrangement on short landscape screens, keeping the primary action within the top 60% without reducing its touch target. Its phone spacing, subject markers and first-run copy follow the reference more closely.
- Calendar uses a tighter date and week header and clearer inline suggestions. Busy commitments retain their real overlap relationships and a neutral hatch.
- Atlas search now returns from Themes to the selected concept on the map. The compact peek's grabber responds to dragging as well as the explicit keyboard-accessible expand button. The current concept, context and action sheet are framed more closely to the target.
- Tutor preserves an unfinished drawing while adding a photo and sends the completed drawing and photo through the existing attachment pipeline, including when Scratch has been collapsed.
- Auto mode updates the checked colour-theme card and the Settings summary when the system changes between Day and Night. A browser regression first reproduced the stale selected card before this fix.
- The remaining duplicate Beta selectors and an unreachable chart selector from the old two-flag migration are removed. The complete preview continues to use the existing **Settings → Advanced → Beta testing** switch. The three retired UI flags are absent from the flag catalogue.

### Regression evidence

The two failing Appearance texture tests reproduced an ambiguous `Theme` locator after the new `Colour theme` group was added. The locator now requires the exact original group name; all texture-paint, persistence and reduced-effects assertions remain in place and pass.

The Atlas action-sheet test now verifies the intended title-first focus and the complete Back/Close/checked-option focus loop. The Atlas design scene uses the actual Search control and asserts that a search result opens the compact peek. These changes preserve the original operations and strengthen keyboard and selection checks.

Production build, integrated browser checks, updated review captures and final CI results are recorded as the pass completes. The previously supplied review captures are not treated as approved visual baselines. Physical-device acceptance and owner visual approval remain separate from automated browser evidence.
