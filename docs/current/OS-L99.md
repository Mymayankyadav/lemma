## OS-L99 · Cash, investments and deposits

### Follow an amount to its records

1. Available this week starts at the owner's civil date and ends on Sunday. Spendable accounts use the latest instant, included balances after holds. A live snapshot's available figure already holds every movement the server counts, so it is used as sent. In other snapshots, when a balance excludes later postings, the calculation replays those movements, including both sides of a transfer. Active reservations, uncovered bills and the buffer reduce the total. The existing forecast can supply the result only when its dates, watermark, assumptions and amounts match. The spending card uses posted expenses by value date and keeps split purchases together. A snapshot lists at most 50 entries, so the server also sends `spending`: complete totals for today, seven days and the month, with the owner's day. Without that total, a full list shows `Check inputs` instead of a partial sum. The Bills count uses the complete commitments list. Holds, holdings, deposit holdings and repaid principal come from `totals` for the same reason: every active hold, the value and cost of all holdings except deposits, every deposit holding, and what each deposit has paid back to spendable accounts in any month. A server without `totals` gives `Check inputs` when the list it replaces is full, and for repayments always.
2. Open the account, bill, buffer or remaining row to inspect its source. The legend and accessible name describe the bar's amounts. Investments show their own quote dates and the cost basis separately. A shared account or instrument identifier links an FD across feeds. Equal amounts alone never link records. Live fixed and recurring deposits keep their own account kind. A maturity date cannot release principal. Available now requires recorded repayment to an eligible account. With terms enabled, Interest due opens Check terms for the account.
3. A shortfall marks the first row that exceeds the available funds. Missing inputs suppress the bar and prompt a check. Missing cost suppresses the change. Old quotes keep their figure, date and Update link. If a maturity instruction is unknown, the owner sees a prompt to verify it. An unconfirmed estimate stays out of the cash total.

### Trusted totals for OS-L102

Use `trustedWorkspaceTotals(snapshot, today, access, commitments?)` from
`src/data/money/workspace-projections.ts` inside the trusted host. Supply the
owner's civil date, current `granted`, `locked`, `hidden` and `invest`
booleans and the `needs`, `other` and `incomplete` fields of
`useBillCommitments`. Live cash remains missing while this input is absent
or incomplete. The caller must check placement, owner and measure grants
on each read and pass only the approved measure to the renderer.

- A denied read returns only `state` set to `Access removed`. A locked or masked read returns only `Amount hidden`.
- An available read returns `state` set to `available`, plus `cash` through Sunday, `spend` for the last seven days, `portfolio` excluding deposits, and `deposits` for principal. With investment access off, `portfolio` is null and holding rows are excluded from deposits.
- Each measure includes `minor` (null for missing input), `unit` (`INR_minor`), `from`, `through`, `version` (the snapshot watermark), `asOf`, `freshness` (current, stale or missing) and `exclusions`. No labels, row identifiers or account details cross this boundary.

### Verification and limits

- The cash tests reproduce ₹18,800 less ₹9,500 and ₹5,000, leaving ₹4,300. A ₹186 payment leaves ₹4,114 both before and after it appears in the balance. The tests also exercise holds, a partial payment, duplicate delivery, manual inclusion, transfers, split purchases, posted reversals and a shortfall.
- The investment tests reproduce ₹84,600 in market value with ₹80,000 cost and ₹4,600 change. A regression test checks that a ₹25,000 deposit reported twice has one row and ₹0 available until its repayment posts. Other cases cover stale and missing inputs, masked output, withheld grants and incomplete live commitments.
- TypeScript passed with `npm run typecheck`. The final focused Vitest run passed 129 tests in 12 files, including the original Money routes, overview, accounts, lock, backup, engine and integration suites. The three Playwright sources transpiled. Browser execution is pending CI. The new cases cover 390 × 844 and 1180 × 820, both themes, 200% text, keyboard, hidden output and opening Check terms. TalkBack and physical devices remain for Mayank's beta testing.
- `tests/mcp/sql/os-l105-money-figures.mjs` passed 21 checks on real snapshots: deposit kinds, 60 payments in one month, period bounds, and a statement balance that already includes a payment. The unit tests read a recorded live snapshot in `tests/unit/money-files/fixtures/live-snapshot.json`, whose shape that suite checks. `lemma_money.accounts` and `lemma_money.overview` were replaced with the same signatures in `20261224014100_os_l105_money_figures.sql`.
- `20261224015000_os_l106_money_totals.sql` adds `lemma_money.workspace_totals` and replaces `lemma_money.overview` with the same signature. The same suite covers 51 released holds before an active one, 60 holdings, and repayments from an earlier month.
- This change adds no switch. Disable `moneyWorkspace` to return to the original overview and routes. `moneyInvest` gates investment data independently. The owner check after landing is to open the cash calculation and confirm a maturing deposit stays separate until repayment.
