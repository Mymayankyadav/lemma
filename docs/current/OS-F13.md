## OS-F13 · Money home, account terms and explanations

### Evidence across the three changes

- **Edit and undo.** The mounted workspace test changes the layout, cancels an edit, saves an edit and checks the restored order after Undo. Storage tests preserve the owner's settings, protect a newer revision and report a failed save. Inventory keeps the supplies route.
- **Liquid and locked funds.** The weekly calculation leaves ₹4,300 before a new ₹186 debit and ₹4,114 after it. Replaying an updated bank balance leaves the same ₹4,114. The deposit regression keeps a ₹25,000 FD reported in two feeds separate from spendable funds until repayment reaches a liquid account.
- **Stale sources.** The tests keep the market quote date separate from the bank update, show Update for a stale value and withhold a change when cost is missing. Live cash stays unknown until current bills are available.
- **Dated terms.** A dated rate change produces ₹3.40 over three days and a matching posted credit settles that estimate once. Version history remains available. The SQL checks verify owner isolation, expired access, immutable records, export and account deletion without changing the ledger. Accounts offers a separate encrypted export of all approved term versions.
- **Rollback.** Both `moneyWorkspace` and `moneyTerms` default off. With them off, Money uses the original overview, Stock, Accounts, Invest, Interest and existing deep links. Flag, route, overview and backup tests passed. The projections make no ledger writes. The additional terms table remains available when a switch is disabled.

### Verification

TypeScript passed with `npm run typecheck`. The final focused Vitest run passed 129 tests in 12 files. The terms SQL
runner passed against disposable PGlite. The Playwright files transpiled.
They await browser CI for the phone and desktop sizes, day and night,
200% text, keyboard interaction and flag rollback. TalkBack and physical
device checks remain with Mayank's beta testing.

See [OS-L98](OS-L98.md) for layout, [OS-L101](OS-L101.md) for the dated
estimate and export, and [OS-L99](OS-L99.md) for the calculation, trusted
totals and checks after landing.

### Public action bar merge

On 21 December the existing F13 head `0ef44d4c` merged the published
F12 head `7107c301`. Only the flag registry and its unit test conflicted.
Both Money switches remain default off, enabled for beta, and individually
overridable. The inherited habit goals, action bar, and file intake
switches retain their own defaults and assertions.

The merged sources passed `npm run typecheck` and 77 focused Vitest
checks across six suites. These exercise flags, action registration,
file intake, the workspace, bank terms and Money explanations. The terms
SQL runner passed again on disposable PGlite with the inherited measures
migration. The earlier 129-test result describes the original feature
tree. Browser CI and physical checks remain outstanding.

### Inherited workflow history

The 21 December update merges published F12 `c6e009e7` into published
F13 `a1cc05d4`. F12 brings the workflow history changes from integration
`3b148d15`. The merge had no conflicts. All 15 incoming paths match F12.
Only this evidence note changes among the 27 F13 paths.

Checks for this revision cover TypeScript, the three Money unit suites,
the terms SQL runner and the inherited workflow history, routines and
host tests. The packet records results against the merge commit. Browser
and device verification remain pending.
