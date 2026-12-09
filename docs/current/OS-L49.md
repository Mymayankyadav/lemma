## OS-L49 · Website and iPad Open beside and Pop out

Desktop HTTP and HTTPS links activated in the workspace open a separate browser window. When the browser grants Window Management access, Lemma places it beside the current window or on a second display. Without access, the same window opens with the browser's placement. On iPad, normal Safari navigation remains available and the drag-to-side hint can be dismissed once per device.

The Tutor chat, the current Reader passage note, the active Focus timer and Reader Ask move into Document Picture-in-Picture or a small popup using the original React view and account. Pop in or window close returns the view. Live Tutor and Reader updates continue in the floating window while the original tab is hidden. The window mirrors the current theme and reduced motion and renders only the selected study surface. The app's Money views never enter that window.

| Done item | Verification |
| --- | --- |
| Default-off flag and Beta opt-in | `tests/unit/flags.test.ts` and the flag-on/off V7 shell tests. |
| Desktop placement and ordinary navigation | Popup tests cover available, missing and denied Window Management, click activation before the permission request, popup blocking, same-origin links and modifier clicks. The 1180 × 820 Reader test opens a real external window. |
| iPad link hint | The unit fixture keeps Safari navigation and tests dismissal across mounts using device storage. |
| PiP, ordinary popup and return | The unit fixture exercises both window APIs and an unavailable popup. The 1180 × 820 browser tests cover all four entry points, return on close and Pop in, timer controls, Note save, Tutor equation editing and the active modal on return. |
| Account, live updates and appearance | The popup browser tests verify signed-in note saving and replies with the opener hidden. The appearance and privacy fixtures check current theme, reduced motion and that adjacent Money content stays out of the popup. |
| Permission timing | Window Management runs from the activating link click. Opening the shell or the view requests neither window API. |

The note entry uses Reader's passage-note editor. The Browser destination adapter is wired by OS-L51 when it lands, per the OS-L49 spec.
