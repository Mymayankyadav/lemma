## OS-L98 · Money workspace

`moneyWorkspace` is off by default and on in beta. Money itself must be enabled. The root uses the existing Money snapshot, route privacy provider and lock. The switch leaves the original overview and Stock names in place when off. The workspace is drawn only in the V12 frame, so without the V12 look the original overview and names stay even while the switch is on. The workspace calls stock Inventory and keeps the supplies URL.

### What changed and what checks it

1. The first populated layout takes up to three questions. The selectors skip disabled and empty sources. A missing input links to its repair. The card tests cover missing, recorded zero, shortfall, stale stock, the investment switch and the separate deposit account source.
2. Ask opens Money search. Both attach controls use the receipt route. The review link uses the existing label and queue. Log money opens the existing entry flow. All Money tools includes Inventory even after the widget is removed. Hidden cards produce no amounts or private labels in the rendered tree.
3. Each device stores only the schema version, revision, widget IDs and display choices under an owner-specific key. Edit a draft, reset it, cancel or save it. Undo checks the stored revision before restoring the previous one. The layout tests cover an empty home, a long list, disabled controls, removal and restoration with settings, a change of owner, device storage failure and newer formats. A mounted React test checks the rendered order, privacy, Cancel, Save layout and Undo.
4. The route tests cover the existing redirects. The Playwright cases cover a trip to Inventory and Back, the original overview and Stock with the flag off, and the offline empty home.

### Verification

- TypeScript passed with `npm run typecheck`. The focused Vitest run passed 76 tests in six files, including flags, the new workspace, the existing overview, both routes suites and app lock.
- One new assertion initially caught Deposits ahead of Bills when only an investment holding existed. The default now requires an account for the account tile. The original assertion and the case for an actual deposit account both pass.
- Playwright cases are written for 390 × 844 and 1180 × 820, day and night, 200% text, keyboard order, hidden accessible output, removed widget restoration and flag rollback. Browser execution belongs to CI. TalkBack and physical phone checks are deferred to Mayank's beta testing. No physical device result is claimed.
- The built-in preview uses fictional values under Preview. Display choices are Compact and Detailed. The seven built-in types use the existing screen names or the registered Inventory label. The cash, holding and deposit verification vectors are covered separately by OS-L99.
- The source and browser-test diff contains none of the prohibited illustration labels. The Playwright source transpiled with TypeScript.
