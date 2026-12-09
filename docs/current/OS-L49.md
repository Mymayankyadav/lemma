## OS-L49 · Website and iPad Open beside and Pop out

Desktop HTTP and HTTPS links activated in the workspace open a separate browser window. When the browser grants Window Management access, Lemma places it beside the current window or on a second display. Without access, the same window opens with the browser's placement. The Reader and its floating window use the same Open beside handler. On iPad, links continue through Safari and the drag-to-side hint can be dismissed once per device.

The Tutor chat, the current Reader passage note, the active Focus timer and Reader Ask move into Document Picture-in-Picture or a small popup using the original React view and account. Pop in or window close returns the view. Live Tutor and Reader updates and the Focus timer's session refresh continue in the floating window while the original tab is hidden. The window mirrors the current theme and reduced motion and renders only the selected study surface. The app's Money views never enter that window.

| Done item | Verification |
| --- | --- |
| Default-off flag and Beta opt-in | `tests/unit/flags.test.ts` and the flag-on/off V7 shell tests. |
| Desktop placement and ordinary navigation | Popup tests cover available, missing and denied Window Management, click activation before the permission request, popup blocking, same-origin links and modifier clicks. The 1180 × 820 Reader test opens a real external window. |
| iPad link hint | The unit fixture keeps Safari navigation and tests dismissal across mounts using device storage. |
| PiP, ordinary popup and return | The unit fixture exercises both window APIs and an unavailable popup. The 1180 × 820 browser tests cover all four entry points, return on close and Pop in, timer controls, Note save, Tutor equation editing and the active modal on return. |
| Account, live updates and appearance | The popup browser tests verify signed-in note saving, replies and timer updates with the opener hidden. The appearance and privacy fixtures check current theme, reduced motion and that adjacent Money content stays out of the popup. |
| Permission timing | Window Management runs from the activating link click. Opening the shell or the view requests neither window API. |

The note entry uses Reader's passage-note editor. The OS-L51 Browser destination adapter was absent from the verified base, so the spec's conditional integration did not apply.

### Local verification

- Typecheck, production build, PWA artifact check, repository lint and diff checks passed. The final popup, flag, shell and Reader unit run passed 80 tests. The larger affected unit run passed 554 tests.
- All eight OS-L49 Chromium cases passed at 1180 × 820. Independent Chromium verification exercised native Document Picture-in-Picture, confirmed the Tutor draft and theme followed the view, and returned the draft on close. It also verified that a link from floating Tutor opens a separate window with popup blocking enabled after the main window's click activation expires.
- Reviewer verification passed all nine Chromium cases at 1180 × 820 after adding the Timer refresh regression test. Native Document Picture-in-Picture also picked up a remote pause while the main tab was hidden and returned the paused timer on close.
- The full unit run passed 6,746 tests with one skip. The asset lint test exceeded its five-second timeout during that run. A separate unchanged run of its file passed all 15 tests.
- The broader Chromium run passed 115 of 122 cases. The Reader Open beside regression was fixed and passed on the final branch. Appearance settings, the phone transcription citation, and the checkpoint chooser passed focused reruns. The final 29-case Reader and pop-out run passed 28 on the first pass. The wide Day reader capture timed out there and passed its isolated rerun. Three other failures reproduced at base `a9958887` with the same missing controls. They were the Settings connector status, the Tutor checkpoint continuation, and the Tutor Back, Search and Appearance case.

### Fast-gate continuation

- Focus and Tutor keep their main landmarks at the workspace shell boundary, preserving route snapshots and reduced-motion fades. The live view moves into a matching landmark in the popup. The regression test checks the same DOM and React state after return, live layout attributes, and exactly one shell event per capture and bubble phase.
- The iPad Reader hint uses the shared Dock. The hint and popup toolbar use the existing stacking tokens. Both static style checks pass.
- The affected unit run passed 1,454 tests across 122 files. Chromium passed 31 checks, including all nine OS-L49 popup tests at 1180 × 820, the Focus motion and desk clock checks, Tutor inline math, and both design checks. Native Document Picture-in-Picture also preserved the Tutor draft, theme and reduced motion and returned focus on close.
- All four Reading formats checks in `v8-foundation.spec.ts` reproduced the failures tracked on main. [S0 #2069](https://github.com/Mymayankyadav/lemma/issues/2069)

### Reader theme in the floating window

Reader sets its palette on its own frame. The floating Note and Reader Ask mirror that frame's theme and contrast, including palette changes while the window is open. The Chromium popup tests check the matching theme attributes and change the palette and contrast while the note is floating. A Chromium smoke check verified the computed surface colors and return on close in both the ordinary popup and native Document Picture-in-Picture.

### Merge with main

Merged `850ffcc0` into reviewed head `aaed9e8d`. The shell keeps Money search in the capture handler and passes the Open beside flag to both workspace link handlers. The flag fixture verifies that Beta enables both `universalSearch` and `popOut` and that the explicit overrides still work.

The floating Reader Ask test holds the start RPC until the blank window opens, then waits for the Claude page to load before closing it and attaching the test connector. Under the same delayed start, the old ordering left the Reader waiting for Claude. The repaired test passed. The merge also includes the shared Reader fixture and Reading formats fixes. [Incident PR #2070](https://github.com/Mymayankyadav/lemma/pull/2070)

- All 2,180 selected unit tests passed across 210 files. Chromium passed 92 checks, including all nine popup cases, Focus and navigation motion, both Money search paths, the Reader captures, all four Reading formats cases, and both design checks.
- Native Document Picture-in-Picture preserved the Tutor draft, theme, and reduced motion and restored focus on close. Typecheck, build, PWA and asset checks, repository lint, and the scope and diff checks passed. The second independent self-review reported no blocking finding.

### Merge with Research runs

Merged main at `444ab5fe` into reviewed head `ef98fd85`. The conflict resolution in the flag registry and its tests keeps both `researchRuns` and `popOut` off by default, on for Beta devices, and independently overridable in tests. Research setup remained gated in both Life layouts and in the Lemma bar.

- All 2,211 selected unit tests passed across 213 files. The 47 Chromium cases passed across the popup, Reader, Focus motion, Research, Money search, and design checks. The native Path signature reported layout shift in the initial run and in one of two immediate repeats. It then passed all five serial reruns on the merged branch and all four serial runs on main.
- Native Document Picture-in-Picture with Beta opt-in kept the Tutor draft, palette, and reduced motion, and restored focus on close. Typecheck, build, PWA and asset checks, repository lint, scope, and diff checks passed. An independent self-review found no blockers.

### Remaining

Nothing left.
