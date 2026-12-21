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
