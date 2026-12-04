# 09 · Roadmap and NEXT.md items

The work is split into nine phases. Each phase ends with something the owner can use, behind its flag. The items below are written in the exact `NEXT.md` format so the Owner can paste them as an Owner task.

---

## 1. How to use these items

- **IDs are placeholders.** `NEXT.md` ended at **N260** when this plan was written (commit `a0d1fdd`). When the Owner adds these items, each takes the next unused ID **in this order**, and every `Needs` line is renumbered the same way. Agents add Owner tasks with the next unused ID and `Owner task: "<exact words>"` in the PR body (AGENTS.md, "Owner tasks given directly").
- **Stages are set by the priority run.** Every item below is proposed as `Stage: Build`, flag default off, as AGENTS.md requires for new features.
- **Review.** Any item that touches `supabase/**` needs a review before CI merges it, because it deploys to production. These items say so in `Tests:`.
- **Notes.** Every item records what it changed in `docs/current/N<id>.md`.
- **Size.** Each item is sized to stay under about 800 changed lines, so no split should be needed. If one grows, the AGENTS.md split rule applies.
- **No new dependencies** unless an item names one. Only N272 (spreadsheet parser) and, if chosen, an app-lock plugin do, and both wait for an Owner decision in `11-decisions-adr.md`.

---

## 2. Phases

| Phase | Goal | Items | Flag(s) in dev | The owner can… | Gate to leave the phase |
|---|---|---|---|---|---|
| 0 · Foundations | types, flags, ledger tables, the command function, the simulation harness | N261–N264 | `money` (nothing visible yet) | — | SQL tests prove RLS isolation, L1 balance and immutability. Persona golden numbers reproduce |
| 1 · Ledger | accounts, manual entries, Capture, the Today card | N265–N267 | `money` | keep a cash and UPI Lite ledger by hand and see *available now* on Today | Today still makes ≤ 3 requests. DOM ≤ 1,500 nodes on Money screens |
| 2 · Evidence | statement imports with proofs, matching, categorisation | N268–N272 | `money` | import bank and card statements that end *Balanced ∎* | matching gates on the harness (`05-engine/13-evaluation-simulation.md` §4) |
| 3 · Forecast | bills, recurring series, the forecast, safe-to-spend, calibration | N273–N276 | `money` (+ `moneyAdvanced` in dev) | see safe-to-spend with a fan chart, Simple engine served | safe-to-spend breach-rate gate on the harness. Shadow logging live |
| 4 · Decisions | supplies, *Should I buy?* proof cards, proposals in the Inbox, anomalies | N277–N280 | + `moneySupplies` | ask "should I buy pens?" and get a proof card | 0 hard violations in shadow. Proof cards replay exactly |
| 5 · Phone | SMS and notification intake, notifications, Calendar and Search | N281–N282 | `money` | have most spends appear on their own | intake parsers pass the sender fixtures. Coverage shown per account |
| 6 · Investments I | NAV, holdings, CAS, Kite sync, accruals, portfolio and performance | N283–N287 | + `moneyInvest` | see the ₹9,99,380 portfolio with XIRR and benchmarks | CAS import proofs. Valuation reconciles to CAS within ₹1 per folio |
| 7 · Investments II | risk and look-through, goals, rebalancing and tax | N288–N290 | `moneyInvest` | see goal probabilities and a rebalance plan with tax per leg | golden numbers for rebalancing and harvesting |
| 8 · Chat and handoffs | the `/mcp/money` profile, chat-created proposals, meals and transport, UPI and Kite handoffs, then the release | N291–N295 | + `moneyChat`, `moneyExecute` | ask a chat client about a purchase and approve its proposal in Lemma | injection corpus passes. Harden complete before any flag defaults on |

```mermaid
flowchart LR
  P0[0 Foundations] --> P1[1 Ledger] --> P2[2 Evidence] --> P3[3 Forecast] --> P4[4 Decisions]
  P2 --> P5[5 Phone]
  P0 --> P6[6 Investments I] --> P7[7 Investments II]
  P4 --> P8[8 Chat and handoffs]
  P7 --> P8
  P5 --> P8
```

Phases 5 and 6 can run in parallel with 3 and 4, because they depend only on the evidence layer and the command function.

---

## 3. Owner decisions to make first

| Decision | Needed before | Recommended |
|---|---|---|
| D-UI-1 placement of Money | N265 | a Library detail screen, five tabs unchanged |
| D-MCP-1 chat auth (OAuth vs grant tokens) | N291 | OAuth 2.1 through Supabase |
| D-DEP-2 spreadsheet parser | N272 | approve a parser for XLS/XLSX, or stay CSV-only |
| D-DEP-3 app lock | N294 (handoff caps ask for it) | the device screen lock through WebAuthn, no new dependency |
| D-ENG-1 defaults: certainty 95%, reserve one-third of monthly essentials | N275 | as recommended |
| D-EXE-1 execution level | N294 | L2 maximum |

All are written up in `11-decisions-adr.md`.

---

## 4. Items

### Phase 0 · Foundations

## N261 Money flags, contract types and the demo persona

Stage: Build · Status: open · Needs: — · Assigned: —
Done = `src/flags.ts` has `money`, `moneySupplies`, `moneyInvest`, `moneyChat`, `moneyAdvanced` and `moneyExecute`, all default off. `src/data/money/contract.ts` holds the TypeScript types for accounts, entries, postings, evidence, decisions, proof cards and the command envelope from `02-data-contracts/`. The demo persona from `02-data-contracts/08-api-surface.md` loads in demo mode with the exact figures (available now ₹17,200, investments ₹9,99,380).
Tests: tests/unit/money/persona.test.ts (all persona totals, account balances, holdings sum), tests/unit/money/flags.test.ts (defaults off, `?flags=money` override in test builds).
Scope: src/flags.ts, src/data/money/**, src/data/demo/ (money fixtures only), the tests above, docs/current/N261.md.
Not: Migrations, screens, engine code, any flag on by default.

## N262 Money reference and ledger tables with balance and immutability rules

Stage: Build · Status: open · Needs: — · Assigned: —
Done = Migrations M01–M03 from `02-data-contracts/09-sql-schema-outline.md` create the reference and ledger tables with RLS (owner-only, OAuth-client tokens refused), explicit revokes from `anon` and `authenticated`, the deferred L1 balance trigger, the L4 immutability trigger, `money_balance_at` and `money_available_now`.
Tests: supabase/tests/money_ledger.sql (two owners cannot see each other's rows; a token with `client_id` reads nothing; an unbalanced entry fails at commit; a posted posting cannot be edited; available now for the persona is ₹17,200). Review required (supabase/**).
Scope: supabase/migrations/<timestamp>_money_01_reference.sql, _money_02_ledger.sql, _money_03_ledger_rules.sql, supabase/tests/money_ledger.sql, docs/current/N262.md.
Not: The command function, evidence tables, any UI, changes to existing tables or policies.

## N263 Money command function with receipts, provenance and undo

Stage: Build · Status: open · Needs: N262 · Assigned: —
Done = Migration M04 adds `money_command(p jsonb)` implementing the envelope in `02-data-contracts/00-conventions.md`: `operationId` receipts with an advisory lock, `expectedVersion` checks, provenance trusted only for `service_role`, the separate `money_command_resources` registry, undo for drafts and reversal entries for posted facts. `src/data/money/api.ts` calls it for accounts and manual entries.
Tests: supabase/tests/money_command.sql (replayed operationId returns the stored receipt; version conflict returns a conflict receipt; a browser cannot set `lemma.source`; reversal keeps L1), tests/unit/money/command-envelope.test.ts. Review required (supabase/**).
Scope: supabase/migrations/<timestamp>_money_04_command.sql, src/data/money/api.ts, the tests above, docs/current/N263.md.
Not: Registering money resources in `lemma_command_resources`, evidence, engine, MCP.

## N264 Seeded money simulation harness with golden numbers

Stage: Build · Status: open · Needs: — · Assigned: —
Done = `research/money-sim/` generates seeded synthetic households (salary timing, essentials, bills, SMS gaps, duplicates, statement lags, card tips) as in `05-engine/13-evaluation-simulation.md` §3, with seed sets 1000–1007 (development), 2000–2011 (validation) and 3000–3009 (release). It reproduces the worked numbers in §6 of that document within their tolerances and writes `results-money-gates.json`.
Tests: research/money-sim/golden.py run in CI's research job (persona safe-to-spend quantiles ±₹60, pens NB probabilities exact, PPF ₹142 difference, SIP 27.405 units).
Scope: research/money-sim/**, docs/current/N264.md.
Not: Shipping any simulation code to the app or edge functions, real data.

### Phase 1 · Ledger

## N265 Money hub, Overview skeleton and Accounts

Stage: Build · Status: open · Needs: N261, N263 · Assigned: —
Done = Behind `money`, Money opens as a Library detail screen at `/money` (D-UI-1) with the Overview, Spend, Invest, Supplies and Decisions segments (later segments show "coming soon"). Overview shows available now, accounts and the next 7 days from obligations entered by hand. Accounts list, detail and *Add account* work, including cash and UPI Lite. Money › Settings › Privacy offers *Blur amounts on open* and *Hide Money on Today*. The five main tabs are unchanged.
Tests: tests/e2e/money-hub.spec.ts (demo persona: available now ₹17,200, five tabs unchanged, ≤ 1,500 DOM nodes on Overview, all targets ≥ 44 px), tests/unit/money/overview-model.test.ts.
Scope: src/app/routes.tsx (money routes), src/app/v7/V7Shell.tsx (Library rail entry), src/features/money/{hub,overview,accounts}/**, the tests above, docs/current/N265.md.
Not: Imports, forecast, safe-to-spend, changes to TabBar.

## N266 Manual entries, categories and Capture › Spend

Stage: Build · Status: open · Needs: N265 · Assigned: —
Done = Capture's new *Spend* mode parses phrases such as "₹120 chai cash" into amount, account, category and date chips, shows the effect on available now, and saves through `money_command`. Spend › Entries lists entries with search and filters; an entry can be edited, split or reversed with Undo. Categories have a default Indian set and can be edited.
Tests: tests/unit/money/capture-parse.test.ts (40 phrases including Hindi-English mixes and "k"/"lakh" amounts), tests/e2e/money-capture.spec.ts.
Scope: src/features/money/{entries,capture}/**, the existing Capture sheet's mode switch, the tests above, docs/current/N266.md.
Not: Imports, categorisation model, receipts.

## N267 Today's Money card within the request budget

Stage: Build · Status: open · Needs: N265 · Assigned: —
Done = When `money` is on, Today shows the compact Money card after Targets (`04-ui/08-today-calendar-capture-share.md` §1) using a `money` key added to `home_summary` through a compatible function replacement. Today still makes at most 3 API requests, and study stays the first card.
Tests: tests/e2e/today-money-card.spec.ts (request count ≤ 3 with and without the flag, card text for the persona), supabase/tests/money_home_summary.sql (the old keys are unchanged). Review required (supabase/**); PR body line "Replaces function: home_summary (reviewer verified signature and behaviour)".
Scope: a new migration replacing `home_summary` compatibly, src/data/live/adapter.ts (read the new key), src/features/home/** (the card), the tests above, docs/current/N267.md.
Not: Safe-to-spend numbers (the card shows available now until N275), other Today cards.

### Phase 2 · Evidence

## N268 Evidence tables and CSV statement import with proofs

Stage: Build · Status: open · Needs: N263 · Assigned: —
Done = Migration M05 adds the evidence tables. Money › Accounts › Import and Share (CSV) run the import wizard from `04-ui/07-screens-accounts-imports-settings.md`: detect the template, run proofs P1–P4, show the proof log, commit observations in one batch, and roll back a batch. The template registry has versions and golden fixtures.
Tests: tests/unit/money/import-csv.test.ts (synthetic HDFC, ICICI and SBI layouts; a broken running balance fails P1 at the right row; re-import is idempotent on the file hash), supabase/tests/money_evidence.sql. Review required (supabase/**).
Scope: supabase/migrations/<timestamp>_money_05_evidence.sql, supabase/functions/_shared/money/import/**, src/features/money/import/**, the Android share filter for CSV, fixtures under tests/fixtures/money/, docs/current/N268.md.
Not: PDF and XLS parsing, matching, SMS.

## N269 PDF bank and card statements

Stage: Build · Status: open · Needs: N268 · Assigned: —
Done = PDF statements, including password-protected ones, import through the existing `pdfjs-dist` dependency. The password is used in memory once and never stored or logged. Card statements pass proof P5 and create the statement and due-date records. The Share chooser offers *Study source* or *Money import* for PDFs and pre-selects from the first page's text.
Tests: tests/unit/money/import-pdf.test.ts (synthetic encrypted PDF, wrong password, multi-page tables, P5 arithmetic), tests/e2e/money-import-pdf.spec.ts. Review required (supabase/**).
Scope: supabase/functions/_shared/money/import/pdf/**, src/features/money/import/**, the share chooser, fixtures, docs/current/N269.md.
Not: OCR of scanned statements, XLS, CAS.

## N270 Matching, deduplication and reconciliation

Stage: Build · Status: open · Needs: N268, N264 · Assigned: —
Done = Observations link to entries with Fellegi–Sunter weights learned by EM and a one-to-one assignment (`05-engine/01-matching-categorisation.md`). Auto-links happen only above the precision threshold; others go to the review deck with at most 5 a day. A committed statement period produces a reconciliation that ends *Balanced ∎* or lists the differences.
Tests: tests/unit/money/match.test.ts (fixtures for card tips, split payments, duplicate SMS, refunds), research/money-sim gate (auto-link precision ≥ 99.8%, recall ≥ 99%). Review required (supabase/**).
Scope: supabase/functions/_shared/money/match/**, the reconciliation screen, the review deck, docs/current/N270.md.
Not: Categorisation model, SMS intake.

## N271 Categorisation with rules and a calibrated model

Stage: Build · Status: open · Needs: N270 · Assigned: —
Done = Your rules apply first; otherwise a calibrated naive Bayes model on narration tokens, counterparty and amount band suggests a category with its probability. Uncertain entries enter the review deck by expected value of a label. Corrections update the model immediately.
Tests: tests/unit/money/categorise.test.ts (rule precedence, calibration ECE ≤ 0.05 on the harness, cold start), research/money-sim gate. Review required (supabase/**).
Scope: supabase/functions/_shared/money/categorise/**, src/features/money/review/**, docs/current/N271.md.
Not: Merchant enrichment from the web, LLM categorisation.

## N272 XLS and XLSX statement import

Stage: Build · Status: blocked · Needs: N268 · Assigned: —
Done = After the Owner approves D-DEP-2, the named spreadsheet parser reads XLS and XLSX statements into the same template pipeline as CSV, with the same proofs.
Tests: tests/unit/money/import-xlsx.test.ts (synthetic workbooks, merged header cells, date serials). Review required (supabase/**).
Scope: the approved dependency, supabase/functions/_shared/money/import/xlsx/**, the Android share filter for spreadsheets, docs/current/N272.md.
Not: Any other new dependency, CSV changes.

### Phase 3 · Forecast and safe-to-spend

## N273 Commitments, recurring series and Bills

Stage: Build · Status: open · Needs: N270 · Assigned: —
Done = Migration M06 adds series, obligations, reservations, envelopes, policies and the wishlist. Recurring series are detected with circular statistics and a renewal timing distribution (`05-engine/02-recurring-income.md`) and proposed for confirmation. Spend › Bills lists the next 30 days with variable-amount ranges and autopay marks.
Tests: tests/unit/money/series-detect.test.ts (monthly, weekly, salary with delays, annual), supabase/tests/money_commitments.sql, harness series gate. Review required (supabase/**).
Scope: supabase/migrations/<timestamp>_money_06_commitments.sql, supabase/functions/_shared/money/series/**, src/features/money/bills/**, docs/current/N273.md.
Not: Forecast, safe-to-spend, decisions.

## N274 Engine jobs and the cash-flow forecast

Stage: Build · Status: open · Needs: N273, N264 · Assigned: —
Done = Migration M08 and the `money-engine` edge function run resumable jobs, each slice ≤ 1 s CPU. The forecast combines known obligations, the gap nowcast and the hierarchical compound Poisson–log-normal essentials model, simulated with common random numbers (`05-engine/03-cashflow-forecast.md`). Results are stored per snapshot.
Tests: tests/unit/money/forecast.test.ts (persona daily quantiles match the golden table within tolerance; same seed gives identical paths), a CPU budget test per slice (`10-testing-quality.md` §6). Review required (supabase/**).
Scope: supabase/migrations/<timestamp>_money_08_engine.sql, supabase/functions/money-engine/**, supabase/functions/_shared/money/forecast/**, docs/current/N274.md.
Not: Safe-to-spend, challengers (Chronos-2 and TimesFM stay in research), UI.

## N275 Safe to spend, the Overview hero and the Forecast tab

Stage: Build · Status: open · Needs: N274 · Assigned: —
Done = Safe-to-spend is computed as in `05-engine/04-safe-to-spend.md` (chance-constrained minimum, timing check, conformal correction, decisive assumption). The Simple baseline is served by default; both run in shadow with an independent validator. The Overview hero, fan chart and Spend › Forecast match the mockups, and the Today card shows "₹560 safe today" for the persona.
Tests: tests/unit/money/s2s.test.ts (persona ₹3,750 / ₹3,340 / ₹0; validator serves the baseline on a hard violation), tests/e2e/money-overview.spec.ts (hero, chart text alternative, Show as table), visual comparison with `04-ui/mockups/01-money-overview.png`. Review required (supabase/**).
Scope: supabase/functions/_shared/money/s2s/**, src/features/money/{overview,forecast}/**, docs/current/N275.md.
Not: Calibration gates, decisions, chat.

## N276 Calibration, prequential logging and release gates

Stage: Build · Status: open · Needs: N275 · Assigned: —
Done = Every forecast origin is logged and scored when it closes (CRPS, pinball, coverage). Settings › Money › Engine shows coverage, shadow agreement and hard violations. The served engine follows `requestedAlgorithm(stored, released)` and falls back to Simple when a live gate fails.
Tests: tests/unit/money/gates.test.ts (gate thresholds from `05-engine/13-evaluation-simulation.md` §4; fallback on failure), harness release gate on seeds 3000–3009. Review required (supabase/**).
Scope: supabase/functions/_shared/money/eval/**, src/features/money/settings/engine/**, docs/current/N276.md.
Not: Changing thresholds (only the priority run changes budgets), new models.

### Phase 4 · Decisions and supplies

## N277 Supplies: stock estimates and the shopping list

Stage: Build · Status: open · Needs: N266 · Assigned: —
Done = Migration M10 and `supply_command` add supply items, observations and lists behind `moneySupplies`. Count items use the Gamma–Poisson posterior and level items the censored particle filter (`05-engine/06-supplies-consumption.md`). Money › Supplies matches its mockup; the pens row shows "≈ About 4" with "90% ≥ 3" for the persona.
Tests: tests/unit/money/supplies.test.ts (pens P(X ≤ 3) = 0.8964 exact; tomato pack sizing golden numbers), supabase/tests/money_supplies.sql, tests/e2e/money-supplies.spec.ts. Review required (supabase/**).
Scope: supabase/migrations/<timestamp>_money_10_supplies.sql, supabase/functions/_shared/money/supplies/**, src/features/money/supplies/**, docs/current/N277.md.
Not: Receipt OCR, meal planning, decisions.

## N278 Decisions and proof cards

Stage: Build · Status: open · Needs: N275, N277 · Assigned: —
Done = Migration M07 adds snapshots and decisions. *Should I buy?* (from Capture, the Decisions tab or a wishlist item) produces the canonical proof card (`02-data-contracts/06-decisions-proofs.md`) with Given, Your rules, Therefore and Would change if; the one-tap answer re-evaluates; *Wishlist and remind me* creates the review date. Proof cards replay exactly from their stored snapshot.
Tests: tests/unit/money/decide.test.ts (the pens example verdict and text; replay equality; a stale snapshot re-evaluates), tests/e2e/money-decision.spec.ts, visual comparison with `04-ui/mockups/02-should-i-buy-proof-card.png`. Review required (supabase/**).
Scope: supabase/migrations/<timestamp>_money_07_decisions.sql, supabase/functions/_shared/money/decide/**, src/features/money/decisions/**, docs/current/N278.md.
Not: Chat tools, execution, meals and transport.

## N279 Money proposals in the Inbox

Stage: Build · Status: open · Needs: N278 · Assigned: —
Done = Migration M13 adds `money_proposals` and the additive `inbox_items_v` union view. The Inbox lists money proposals next to study ones; approving re-checks the snapshot watermark and applies through `money_command`; declining records the reason.
Tests: supabase/tests/money_proposals.sql (owner isolation; approve applies once; stale watermark refuses), tests/e2e/money-inbox.spec.ts (existing Inbox behaviour unchanged). Review required (supabase/**).
Scope: supabase/migrations/<timestamp>_money_13_proposals.sql, src/features/proposals/** (money kinds only), docs/current/N279.md.
Not: Chat-created proposals (N292), changes to existing proposal tables.

## N280 Anomalies and "did my rule work?"

Stage: Build · Status: open · Needs: N276 · Assigned: —
Done = Bayesian online change-point detection flags shifts in category spend; the duplicate-charge model flags likely double debits; a policy older than 8 weeks gets a causal check against unaffected categories (`05-engine/08-anomalies-causal.md`), reported with its uncertainty.
Tests: tests/unit/money/anomalies.test.ts (synthetic change-points found within 2 weeks; false alarm rate on stable series; causal check recovers a planted 15% effect). Review required (supabase/**).
Scope: supabase/functions/_shared/money/anomaly/**, Spend › Review cards, docs/current/N280.md.
Not: New notifications beyond the existing opt-in list.

### Phase 5 · Phone

## N281 Android SMS and UPI notification intake

Stage: Build · Status: open · Needs: N270 · Assigned: —
Done = `MoneyIntake.java` receives SMS from whitelisted senders and notifications from allowed UPI apps, parses them on the device, and uploads structured fields with a hash through a file-backed queue (`06-integrations-india.md` §3). The setup sheet guides restricted settings on Android 13–16. Raw text never leaves the phone by default.
Tests: android/app/src/test/java/.../MoneyIntakeParserTest.java (60 synthetic messages across 6 banks and 4 UPI apps, including Hindi), tests/e2e/money-intake-setup.spec.ts (sheet states).
Scope: android/app/src/main/java/io/github/mymayankyadav/lemma/MoneyIntake.java and its parser classes, AndroidManifest permissions (opt-in), src/features/money/intake/**, docs/current/N281.md.
Not: Any new Android library, background polling, uploading raw text.

## N282 Money in Calendar, Search and notifications

Stage: Build · Status: open · Needs: N275 · Assigned: —
Done = Bills and income appear as all-day Calendar chips; global search finds accounts, merchants and entries; opt-in notifications (bill due, low safe-to-spend, import ready) follow `04-ui/08-today-calendar-capture-share.md` §5 and show no amounts unless you turn that on.
Tests: tests/e2e/money-calendar-search.spec.ts, tests/unit/money/notify-text.test.ts (no amounts by default; quiet hours). Review required (supabase/**).
Scope: src/features/calendar/** (money chips only), the search index, supabase/functions/notify/** (money texts), docs/current/N282.md.
Not: New notification kinds beyond the list.

### Phase 6 · Investments I

## N283 Investment reference data and NAV ingest

Stage: Build · Status: open · Needs: N263 · Assigned: —
Done = Migration M11 adds instruments, prices, corporate actions and exposures (select for `authenticated`, writes by `service_role`). `money-sync` loads AMFI's NAV file daily with format-drift checks and backfills history in 90-day windows (`06-integrations-india.md` §5).
Tests: tests/unit/money/amfi-parse.test.ts (header drift stops the load; ISIN checks; row-count guard), supabase/tests/money_invest_reference.sql. Review required (supabase/**).
Scope: supabase/migrations/<timestamp>_money_11_invest_reference.sql, supabase/functions/money-sync/** (NAV job), docs/current/N283.md.
Not: Owner holdings, Kite, look-through portfolios.

## N284 Holdings ledger, CAS and EPF passbook import

Stage: Build · Status: open · Needs: N283, N268 · Assigned: —
Done = Migration M12 adds trades, FIFO lots, disposals, valuations, targets, goals and plans. Detailed MF CAS (P8–P9), depository CAS and EPF passbooks (P11) import through the evidence pipeline; SIP allotments post with stamp duty; valuations reconcile to the CAS within ₹1 per folio.
Tests: tests/unit/money/cas.test.ts (synthetic CAS with switches, dividends and stamp duty; the E9 SIP gives 27.405 units), supabase/tests/money_invest_owner.sql (V1–V8 invariants). Review required (supabase/**).
Scope: supabase/migrations/<timestamp>_money_12_invest_owner.sql, supabase/functions/_shared/money/invest/**, import templates for CAS and EPF, docs/current/N284.md.
Not: Kite sync, analytics screens.

## N285 Kite read-only sync

Stage: Build · Status: open · Needs: N284 · Assigned: —
Done = *Sync Kite* runs the login handoff in `06-integrations-india.md` §4: a one-time state, Kite login in the in-app browser, token exchange in `money-sync`, holdings, positions, MF holdings and the day's trades written as one batch, and the token dropped. No order endpoint is called.
Tests: tests/unit/money/kite-sync.test.ts (state expiry and reuse refused; checksum; recorded responses mapped to observations; no order endpoint in the client). Review required (supabase/**).
Scope: supabase/functions/money-sync/kite/**, src/features/money/invest/sync/**, docs/current/N285.md.
Not: Baskets or any order placement, storing access tokens, market-data endpoints.

## N286 Interest and accruals

Stage: Build · Status: open · Needs: N284 · Assigned: —
Done = Accruals follow the rate tables: PPF by the lowest balance between the 5th and month end, EPF monthly with the annual credit, FDs by their compounding, savings daily (`05-engine/09-interest-accruals.md`). Estimates show ≈ until a statement or passbook confirms them.
Tests: tests/unit/money/accruals.test.ts (PPF ₹16,898 vs ₹16,756; EPF annual credit against a passbook fixture; FD quarterly compounding). Review required (supabase/**).
Scope: supabase/functions/_shared/money/accrual/**, the rate table seed rows, docs/current/N286.md.
Not: Tax on interest beyond the rule table, new rate sources.

## N287 Portfolio screen and performance

Stage: Build · Status: open · Needs: N285, N286 · Assigned: —
Done = Invest › Portfolio matches its mockup: total with grade, allocation against targets and bands, holdings with XIRR, TWR and the index-equivalent comparison (PME), and *(early)* marks for short histories (`05-engine/10-investment-analytics.md`). Benchmarks use the index series or the labelled fund proxy.
Tests: tests/unit/money/perf.test.ts (XIRR and TWR against hand-computed cases; PME on a synthetic fund; direct vs regular ≈ ₹1,18,972), tests/e2e/money-portfolio.spec.ts, visual comparison with `04-ui/mockups/04-portfolio.png`. Review required (supabase/**).
Scope: supabase/functions/_shared/money/analytics/perf/**, src/features/money/invest/portfolio/**, docs/current/N287.md.
Not: Risk models, goals, rebalancing.

### Phase 7 · Investments II

## N288 Risk and look-through

Stage: Build · Status: open · Needs: N287 · Assigned: —
Done = Invest › Look-through shows combined exposure by stock, sector and size from monthly portfolio disclosures, overlap and effective number of holdings, EWMA volatility, expected shortfall with a shrinkage covariance, returns-based style against the IIMA factors, and alpha shrunk towards zero with a deflated-Sharpe note.
Tests: tests/unit/money/risk.test.ts (synthetic returns with known covariance; shrinkage beats the sample estimate; style weights recover a planted mix). Review required (supabase/**).
Scope: supabase/functions/_shared/money/analytics/risk/**, src/features/money/invest/lookthrough/**, docs/current/N288.md.
Not: Trading signals, any buy or sell suggestion.

## N289 Goals and goal probabilities

Stage: Build · Status: open · Needs: N287 · Assigned: —
Done = Invest › Goals shows each goal's probability from a stationary-bootstrap simulation and the goals-based dynamic programme (single and multiple goals), the emergency-fund target from median essentials, and what would raise each probability (`05-engine/11-goals-allocation.md`).
Tests: tests/unit/money/goals.test.ts (DP on a small grid matches brute force; bootstrap block length; persona emergency fund from ₹30,000 median essentials). Review required (supabase/**).
Scope: supabase/functions/_shared/money/goals/**, src/features/money/invest/goals/**, docs/current/N289.md.
Not: Rebalancing, tax.

## N290 Rebalancing and tax plans

Stage: Build · Status: open · Needs: N289 · Assigned: —
Done = Invest › Rebalance and Invest › Tax produce draft plans: cash-flow-first rebalancing within 5/25 bands, FIFO tax per leg, exit loads and costs, and the LTCG exemption harvesting option with the next-trading-day re-buy rule (`05-engine/12-rebalancing-tax.md`). *Propose plan* sends a plan to the Inbox.
Tests: tests/unit/money/rebalance.test.ts (≈ ₹9,882 a month for 40% equity in 24 months; FIFO across two demat accounts; harvesting ≈ 770 units and ≈ ₹81,600 gain), tests/unit/money/tax-rules.test.ts (rule rows with effective dates). Review required (supabase/**).
Scope: supabase/functions/_shared/money/rebalance/**, supabase/functions/_shared/money/tax/**, src/features/money/invest/{rebalance,tax}/**, docs/current/N290.md.
Not: Executing any leg, baskets (N294).

### Phase 8 · Chat and handoffs

## N291 The `/mcp/money` profile: context, query and evaluate

Stage: Build · Status: open · Needs: N279 · Assigned: —
Done = Migration M14 adds grants and the purpose-bound RPCs. `supabase/functions/mcp/money-profile.ts` serves a separate MCP server at `/mcp/money` with the auth chosen in D-MCP-1, scopes and purposes, and the read and evaluate tools `money_context`, `money_query`, `money_evaluate` and `money_status` (`03-mcp/01-tools.md`). `tools/list` stays under 6,000 characters.
Tests: tests/mcp/money-profile.mjs (scope refusals, snapshot TTL, the pens decision from chat equals the in-app proof card, injection corpus from `10-testing-quality.md` §5, tools/list size). Review required (supabase/**).
Scope: supabase/migrations/<timestamp>_money_14_grants.sql, supabase/functions/mcp/index.ts (route `money` like `tutor`), supabase/functions/mcp/money-profile.ts, docs/current/N291.md.
Not: Write tools (`money_decide`, `money_record`, `money_propose` come in N292), execution, changes to the study connector's tools.

## N292 Chat-created records and proposals, and the Connections screen

Stage: Build · Status: open · Needs: N291 · Assigned: —
Done = `money_decide` (records the chosen option, refuses to override block rules), `money_record` (cash or UPI Lite, ≤ ₹5,000) and `money_propose` (everything else becomes an Inbox proposal) work from chat. Money › Connections lists chats, scopes, days left and *What it saw* in plain words, with *Disconnect all chats*.
Tests: tests/mcp/money-write.mjs (caps enforced server-side; a merchant-name injection cannot create income; proposals need approval), tests/e2e/money-connections.spec.ts. Review required (supabase/**).
Scope: supabase/functions/mcp/money-profile.ts (three tools), src/features/money/connections/**, docs/current/N292.md.
Not: Any execute tool, grants without expiry.

## N293 Meals, transport and learned preferences

Stage: Build · Status: open · Needs: N278 · Assigned: —
Done = Decisions support meals (cook, order, eat out) and transport options with arrival-time distributions, lateness loss and stochastic dominance, and learn your preferences from choices with a Bayesian Bradley–Terry model (`05-engine/07-meals-transport-preferences.md`). Options can come from chat as untrusted inputs.
Tests: tests/unit/money/transport.test.ts (train 9:05 P(late) ≈ 0.069, train 8:50 ≈ 0.008, cab ≈ 0.013), tests/unit/money/preferences.test.ts (posterior recovers planted preferences). Review required (supabase/**).
Scope: supabase/functions/_shared/money/{meals,transport,prefs}/**, src/features/money/decisions/** (option editors), docs/current/N293.md.
Not: Calling Swiggy, Zomato or Maps from Lemma's servers.

## N294 UPI and Kite handoffs with reconciliation

Stage: Build · Status: open · Needs: N290, N281 · Assigned: —
Done = Behind `moneyExecute`, Migration M15 adds mandates and executions. Proof cards and accepted plans offer *Open UPI app* and *Prepare Kite basket* with the guards in `08-execution-agentic-payments.md` §2; executions reconcile from evidence through the states in §7. Nothing is reachable from chat.
Tests: tests/unit/money/handoff.test.ts (link builder, payee allowlist, stale watermark, caps, basket schema), supabase/tests/money_execution.sql, tests/mcp/money-no-execute.mjs. Review required (supabase/**).
Scope: supabase/migrations/<timestamp>_money_15_execution.sql, supabase/functions/_shared/money/execute/**, android/.../Links.java (`upi` scheme), src/features/money/execute/**, docs/current/N294.md.
Not: Placing orders through the Kite API, payment APIs, UPI collect requests, L4 or L5 behaviour.

## N295 Money release after Harden

Stage: Build · Status: blocked · Needs: N267, N271, N276, N282 · Assigned: —
Done = After the Harden review of the Money feature and the Owner's decision, `money` defaults on, with the Simple engine served until each owner's live gates pass. Other Money flags stay off until their own Harden.
Tests: tests/unit/money/flags.test.ts (new default), the full e2e Money suite with the flag on and off. Review required (flag default on).
Scope: src/flags.ts (one default), docs/current/N295.md.
Not: Turning on `moneyChat` or `moneyExecute`, skipping migration or Android validation.

---

## 5. Risks and mitigations

| Risk | Phase | Mitigation |
|---|---|---|
| Bank statement layouts change | 2 | template versions with fallbacks, proofs before commit, *Data health* alert |
| Supabase CPU budget is tighter than planned (2 s per isolate) | 3 | slices ≤ 1 s CPU, resumable jobs, fewer paths when the gate allows |
| Restricted settings put people off phone intake | 5 | statements remain the source of truth; the setup sheet explains each step |
| Kite changes the Personal plan or login flow | 6 | sync is optional; CAS and tradebook imports cover the same holdings |
| Look-through data arrives late | 7 | label the disclosure month; never interpolate holdings |
| Chat clients lag on MCP 2026-07-28 features | 8 | tools work without MCP Apps; URL elicitation is optional (`03-mcp/00-overview.md` §4) |
| Regulatory drift (tax rules, UPI limits, algo rules) | all | rule tables with sources and dates; reference rows marked *verify* |
