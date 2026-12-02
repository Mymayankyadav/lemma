# Lemma Money implementation checklist

Owner task **N296**, PR **#1907**, consolidates the attached nine-phase plan into one branch. The plan's N261–N295 labels below are traceability references; they do not claim the unrelated UI tasks with those numbers.

## Audit 2 completion · 2 December 2026

All 21 findings and seven implementation groups are mapped in `docs/current/N296.md`. This takeover corrected remaining chart sizing/overflow, card typography, account metadata, secondary-tab clipping and route-bound amount privacy, then checked the rendered screens against the supplied targets. It also strengthened same-owner session replacement, Android coverage recovery after sign-out or consent changes, and reconciliation of late or contradictory evidence without authorizing another handoff. Current confirmations are invalidated when trusted evidence no longer supports them, and later qualifying UPI corrections can recover mismatches without repeatedly processing unchanged evidence. Local checks are enabled for this takeover; the previous author's request to skip them applies only to the historical run below. The PR body records final CI results for the committed revision.

The follow-up account-deletion review is addressed by integrating immutable Money facts with the existing owner-specific trusted cleanup window. Deletion guards cover all Money-family owner tables and nested writes, and shared workers exclude owners awaiting deletion. The full migration regression verifies pre-Auth purge, another owner's unchanged records, ordinary immutability, role/owner/process/transaction boundaries, retry and Auth cascade. The internal UPI checkpoint's capability registry is included and its unchanged registry tests pass.

## Current takeover · 1 December 2026

PR #1907 continues on its original branch. Android's hosted unit-test task now runs the bank-message fixtures, and the hosted SQL gate includes the ledger and cross-feature Money suites. The PR body records results for the latest commit.

- The Money lock protects cached results outside the hub. Capture records received amounts as credits. Search reaches the intended financial record and withholds monthly merchant totals for incomplete or blurred ledgers.
- Calibration preserves the ordering of the three safe-to-spend levels. Confirmed recurring-series suggestions carry timing, skip and amount evidence into forecast jobs. Linked obligations suppress duplicate forecasts. FIFO loss previews net the realized gains and losses from the proposed sale.
- Consumed decisions and accepted Kite plans cannot prepare another provider launch. Bank evidence uses the civil date recorded at handoff. Undated chat spending uses the owner's day, including on replay.
- The compiled forecast source is `347c45216a7c1b562d4097fb618b9251c83f822bf6cd5957ce6cf6dc22cf684b`. Historical qualification reports retain their original fingerprints.

## Earlier takeover · 1 December 2026

Agent `chat-932816#r4w2` completed the implementation and integrated source review with three GPT-6.2 Sol lanes (backend, engine and UI), while also implementing and reviewing code. The branch includes main's current Beta testing surfaces. Checkpoints were committed and published within the Owner's fifteen-minute cadence.

**Local checks are skipped at the Owner's explicit request.** No takeover test, lint, typecheck, build, database harness, Android check or simulation run is claimed. New regression cases are source changes for hosted CI and subsequent review. Earlier authors' validation reports below are historical and do not establish that the current tree passes.

## Implemented

| Plan area | Implemented behavior | Qualification boundary |
| --- | --- | --- |
| Foundations, N261–N264 | Six default-off flags, typed contracts, exact synthetic persona, private ledger, versioned idempotent commands, balanced immutable postings and compensating reversals | Real data never falls back to synthetic balances |
| Ledger, N265–N267 | Four primary Money destinations, accounts, entries/categories, owner-scoped live/demo adapters, Capture and Today integration | Missing balances remain missing; financial text is masked by default |
| Evidence, N268–N271 | CSV/selectable PDF review, arithmetic proofs, bounded pagination, matching/categorisation review, reconciliation and compensating rollback | User uploads and device alerts retain their original evidence grades |
| Forecast, N273–N276 | Bills/series, cash flow, safe-to-spend, calibration, shadow promotion and Simple fallback | Advanced requires current-source validation/release receipts and owner evidence; failed gates remain closed |
| Decisions, N277–N280 | Supplies, purchase proofs, Inbox proposals, anomalies, owner-reviewed matching and typed coarse stock observations | A coarse report cannot manufacture a measured count or bypass a duplicate-purchase rule |
| Phone/integration, N281–N282 | Opt-in structured Android alerts, encrypted owner-bound intake/outbox, sharing, reminders, Calendar and Search | Physical-device qualification remains outstanding; raw SMS is not uploaded |
| Investments, N283–N288 | Reference data, holdings/CAS, optional broker sync, dated accrual inputs, performance, risk, factors and expected shortfall | Unknown cost basis or incomplete cash-flow history withholds complete-return claims |
| Goals/rebalancing, N289–N290 | Goal projections, allocation bands, FIFO plans, effective-dated tax estimates and harvesting review | Plans are estimates; they do not execute trades |
| Scoped MCP, N291–N292 | Separate seven-tool Money profile, bounded bodies, expiring hashed grants, stated purposes and revocation | Study clients cannot obtain financial bodies; chat cannot execute payments |
| Meals/transport/handoffs, N293–N294 | Meal alternatives, explicit travel buffers, preferences, policy comparisons, reviewed UPI/Kite carts, device lock, handoff history and evidence reconciliation | Launch is not payment success; provider evidence is required |

## Takeover fixes and integrated decisions

- [x] Merge main without replacing the Beta testing switch or any of its four palettes: Warm Paper, Warm Graphite, Catppuccin Latte and Catppuccin Latte Dark.
- [x] Keep Money out of the immersive screen list so all five main destinations remain visible.
- [x] Apply shared semantic tokens and control roles to Money actions, rows, tabs and empty states; keep the cash chart responsive and privacy-gated.
- [x] Transfer Capture text using an owner-bound, destination-specific draft; consume it only after the form commits, with explicit accessible field labels.
- [x] Learn matching from real owner-reviewed outcomes, with chronological train/calibration/evaluation separation and a held-out improvement requirement. Exact-reference automatic linking retains independent qualification.
- [x] Carry `enough`, `low` and `out` as typed stock observations. Persist bounded estimates against owner, item version, observation identity and owner day; refresh through the daily worker.
- [x] Add unaffected-category comparison inputs to observational policy experiments; exclude categories affected by overlapping policies or experiments.
- [x] Bind live component receipts, calibration origins and resumed forecast slices to the compiled source fingerprint. Historical reports are not relabelled as fresh evidence.
- [x] Reconcile late-arriving confirmed bank evidence using the original handoff value-date window and unique reference. Expiry never authorizes a second payment.
- [x] Preserve CAS folios using account-scoped hashed identities. Repeated statements deduplicate within a folio; separate folios retain separate transactions. Partial-date valuations and unknown opening basis remain explicit.
- [x] Require the reviewed payee name, amount, INR currency and reconciliation reference at Android's UPI boundary; reject ambiguous authorities, repeated decoded fields and unreviewable control characters.
- [x] Apply the long-term surcharge cap separately from slab-taxed short-term gains. The code cites the enacted Finance Act 2026 and includes unexecuted regression cases for both terms.
- [x] Complete the plan's saved meal/route editor, recipe stock resolution, travel arrival display, generic Calendar Leave block with a private decision link, and full proof details.
- [x] Add one-tap stock states with Undo, touch actions, recent observation/receipt history and privacy-aware forecast interpolation that respects reduced motion.
- [x] Route shared price text to Ask, offer a local screenshot reference, and explain CSV/PDF export for Excel shares without adding dependencies.
- [x] Save an explicit initial meal/travel priority order independently of learning consent. Changing that order invalidates stale learned weights and proof freshness.
- [x] Edit saved multi-leg routes and record actual departure/arrival with optional directly measured legs and delays. Outcomes bind the chosen route revision and decision time zone; ten measured trips are required to adapt a leg, and total duration never fabricates its components.
- [x] Finish cross-lane source review and close its findings, including trip timestamp precision, duplicate-trip evidence, demo route learning and comparisons without a deadline.
- [x] Generate compiled-source metadata and publish the implementation checkpoints. Source fingerprint for that checkpoint: `a5f1974d5f82245b0a4803cc6d4a6b191a01b142cba7a8a3ca3af998048b2213`.
- [x] Record hosted CI evidence by exact head in this checklist and the PR body. A pending or failed check is not treated as a pass; the PR body carries the latest final-head status.

## Conditional work and release gates

- [ ] **XLS/XLSX, N272:** conditional on the plan's dependency approval. Initial scope remains CSV/PDF with existing dependencies.
- [ ] **Default-on release, N295:** requires independent Harden, migration/Android qualification and the Owner's release decision. All six Money flags stay off.
- [ ] **Independent Supabase review:** review new tables, service-only functions, owner joins and compatible replacements before merge. Migrations already on main and protected CI rules are unchanged. Repeated definitions were consolidated only within this PR's new migrations.
- [ ] **Provider configuration:** trusted bank evidence ingestion, broker credentials/provider identity and OAuth configuration need real deployment setup. A CSV upload or notification does not substitute for a trusted feed.
- [ ] **Money UI release:** on the release candidate, verify Today/Money paper and sky parity across the audit matrix, the dock and keyboard on list and task routes, and a visible warning for each chart scenario that breaches the reserve. Obtain a person's sign-off on Overview, Forecast, Spend and Invest in both Warm Paper and Warm Graphite against the Audit 2 references. The hosted Money browser suite records the eight screens.
- [ ] **Device and theme qualification:** actual Android permissions, lock/share/handoff behavior and visual review across the four palettes need their normal release qualification.
- [ ] **Model qualification:** run the frozen source against validation and held-out release cohorts, then obtain sufficient independent owner history. Synthetic fixtures cannot prove live calibration or causality.

## Evidence and privacy invariants

A reversal preserves the original economic fact and adds equal opposite postings. Browser mutation is restricted to authorized commands; financial request/results do not enter shared study audit rows. Asynchronous requests bind the checked owner and bearer, and privacy resets when the view changes. Missing balances and acquisition basis stay missing.

UPI/Kite history distinguishes preparation, provider handoff, observation, reconciliation, mismatch and expiry. Owner reports describe an outcome without becoming payment evidence. Cash-flow completeness, source identity and holding date remain part of every investment estimate's provenance.

## Verification record

### Takeover

- Source review covers UI/API contracts, owner changes, proof-to-handoff freshness, bank evidence direction/provenance, stock cache freshness, model source gates, CAS identity, native URI validation, explicit preferences and measured trip outcomes.
- Regression sources were added or extended for Capture, five-destination privacy, stock, matching, experiment controls, CAS overlap, late evidence, source qualification, tax surcharge, shared prices, saved routes, measured-trip deduplication, preferences and Android UPI inputs. They have not been run locally in this takeover.
- Hosted scope, merge-conflict, typecheck/lint, SQL, smoke and the static style gate passed on `f09032d`. Earlier Capture, Money navigation and source-fingerprint failures are no longer reported. The unit artifact at that head exposed a shared `120/-` price trimming defect, corrected in the next checkpoint without weakening its assertion.
- The Android job output identified `PermissionImpliesUnsupportedChromeOsHardware`: optional SMS permissions needed an explicit optional telephony feature. The manifest now declares `android.hardware.telephony` with `required="false"`. Java compilation and APK assembly had succeeded; a fresh hosted lint result remains required.
- At `b1198bc`, scope and merge-conflict checks pass after consolidating repeated definitions within new migrations. The prior shared-price unit failure is fixed in source. Hosted execution for this implementation head is still pending at documentation time; the PR body is updated when results arrive.
- At `b496363`, Android, scope, merge, typecheck/lint, unit, SQL, smoke, all four UI audits and three browser shards passed. The remaining shard reported one ambiguous Capture test locator: both the saved entry and a seeded row matched its text. The assertion now selects the exact saved title, requires one row, and verifies its Cash account and ₹120 debit. The PR body records the follow-up run.

### Historical reports from the previous author

PR comments record focused PostgreSQL, TypeScript, unit, native parser, MCP and build checks on earlier checkpoints, including 105 synthetic native-parser cases. These reports remain part of PR history and are not repeated as current verification. Existing research report failures, including series-date and reserve-breach gates, are retained; Advanced stays closed until fresh evidence qualifies it.
