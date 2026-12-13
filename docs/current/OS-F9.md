## OS-F9 — Phone fixes before release-v2 (work in progress)

Task: OS-F9 · Agent: owner-setup-control. Everything is behind `v12Look`; with it off nothing changes.

### Safe area (Owner: Progress header drawn under the status bar)

The Android app is edge to edge. Capacitor's SystemBars (`insetsHandling: "css"`) provides `--safe-area-inset-top`;
older WebViews report `env(safe-area-inset-top)` as 0. `--v7-safe-top` is the larger of the two. Today kept its inset
on `.v8-today-top`; the v12 app bar, the page-sheet head (`.v12-pg-head`), the v8 sheets and the Lemma bar read none.
The v12 bar now owns the inset (colour runs under the status bar, controls start below it) on every route; Today's
own padding and the tutor page's own padding are removed under v12 so it is not added twice.

### Tutor keyboard

`html[data-v8-screen] :is(button, …)` (v8 screens' 48 px minimum) reached the keys with v12Look on, so ten letters
needed 480 px. Keys again take their flex share (`min-inline-size: 0`).
