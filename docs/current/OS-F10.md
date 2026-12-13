## Part B

Agent: chat-733572#re66. Branch: task/OS-F10-b-today-chrome (from main 77c7ce25a65db81dad6cf0760972c9c08f46f7bc).

### Changes
- Removed the Today Study details disclosure. Settings > Advanced > Stats for nerds retains the decision, schedule, queue, combined path fits, allowance, labelled daily review forecast, practice link and Atlas tuning. Human-readable dates and durations, passed deadline, and capacity explanation.
- Review hero distinguishes the live round from total due; visible Quick focus and Wrap up today copy. More retains existing Today actions plus workspace destinations. The v8 Sheet omits its default Cancel under v12; custom footer actions are kept.
- Scoped v12 CSS: fixed hub bar with reserved space and safe top inset; kit samples remain static. Nav/rail moved above page-owned layers and the old dock fade disabled. Needs you title/reason use one-line ellipsis.

### Regression coverage / self-review
- tests/unit/v12/os-f8-today.test.tsx: count, removed disclosure on/off, evening copy on/off.
- tests/unit/adaptive-ui/views.test.tsx: joined schedule/fit, formatted dates/durations, passed deadline, explained capacity, forecast axes.
- tests/unit/settings-v8/settings-search-rendered.test.tsx: renamed diagnostic breadcrumb.
- tests/e2e/os-f9-phone-fixes.spec.ts: More includes new workspace destinations, no Cancel, long Needs you title/reason, live fixture 20 of 23, badge and visible Quick focus.
- tests/e2e/v12-audit.spec.ts: nav hit targets on existing route matrix in day/night and fixed hub bar at a 40 px inset after scroll.
- Owner-changed assertions: OS-F9 More item list, live Review heading, settings-search diagnostics breadcrumb. No tests deleted, skipped, loosened or retried.
- Static review only: checked the touched source and regression assertions against the spec and existing routes, including Settings connections fallback and kit bar exception. The stacking change addresses the legacy dock fade and page-level z-index collisions; the actual device overlay has not been reproduced, so causal identification is not confirmed.

### Verification / blockers
No executable checkout in this chat container: git ls-remote failed because github.com could not resolve. GitHub connector used to create commits on the assigned branch only. No npx tsc -b, affected unit tests, affected Playwright specs (--trace off), or fast gate run; no Android emulator available. All new assertions remain unexecuted. Control must run the compiler, affected tests and fast gate, and check the nav/rail on device before treating Part B as Ready. Other custom v7 sheets and browser route availability need runtime verification. No golden-candidates or dependencies changed. Only outside-part file is this requested hand-off note.
