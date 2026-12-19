## Phone data in More (OS-L61)

Owner, 12 Dec 2026: "Yes add Phone data in More". lemma-android AB47 removes the Canary phone data launcher icon, and A29 lets the app open that screen from the workspace.

- Flag `phoneDataEntry`, off by default and on with Beta testing.
- With it on, More lists **Phone data** ("Health Connect, screen time and mail on this phone", a phone icon and a chevron) directly under Life. It is a button: it calls the `LemmaLife` method `phoneDataOpen` once (a second tap while one is pending does nothing), stays on More when the screen opens, and shows "Could not open Phone data. Try again." when it does not.
- The row appears only in an Android app that advertises `phoneDataOpen` and whose `lifeCapabilities` reply reports a phone data source (`health`, `usage` or `imap`) as available. Only the Canary's phone data provider reports one, so the web, iOS, the community app and a Canary without A29 show no row. `phoneDataAvailable()` in `src/platform/port.ts` keeps a positive answer for the page and asks again after a refusal.
- The row uses the existing More list styles; `button.workspace-more-link` resets the button so it matches the links around it.

Tests: `tests/unit/v8/more-phone-data.test.tsx` (absent without the capability; under Life when present; one call per tap; failure toast), `tests/unit/platform/phone-data.test.ts` (Canary, community, older host and web; refusals not kept; the flag and its Beta default; replies mapped) and the Beta defaults in `tests/unit/flags.test.ts`.
