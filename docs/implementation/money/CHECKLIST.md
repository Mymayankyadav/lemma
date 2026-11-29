# Lemma Money implementation checklist

Owner task N296 consolidates the supplied nine-phase plan into one PR. Source-plan IDs below are traceability labels, not separate PRs. The internal item was corrected after CI identified N261 as an existing unrelated UI-audit claim.

## Done

- [x] Read the attached plan and existing repository rules; identify baseline `a0d1fdd`.
- [x] Assign three GPT-6.2 Sol lanes: backend/MCP, deterministic engine, and UI.
- [x] Keep one branch and PR; use checkpoint pushes at most 15 minutes apart.
- [x] Use recommended initial choices: Library placement, CSV/PDF first, no new dependencies, 95% certainty, editable reserve, L2 ceiling, and research-only heavy models.

## Implemented and reviewed

- [x] Six default-off flags and typed app contracts.
- [x] Exact synthetic persona balances and holdings.
- [x] Private ledger tables, deferred balance rules, immutable postings and compensating reversals.
- [x] Idempotent versioned ledger commands and private receipts.
- [x] Focused PostgreSQL owner/OAuth/provenance/reversal checks passed.
- [x] Live/demo adapter foundations and shared local capture parser.
- [x] Money screens and owner-scoped live/demo adapters, including Today, Capture, Calendar, Search and Inbox.
- [x] CSV/PDF statement review, bounded pagination, arithmetic proofs, linking and compensating import rollback.
- [x] Shared deterministic/probabilistic forecasting and investment calculations, with seeded worked examples.
- [x] Separate seven-tool Money MCP profile, bounded schemas/bodies, expiring hashed grants, purposes and revocation.
- [x] Android opt-in structured alerts, owner-bound encrypted queue and token-bound uploads; no raw SMS upload.
- [x] Device lock and guarded UPI handoff, with provider observation required for reconciliation.
- [x] Authenticated encrypted backup with password confirmation and account-change protection.
- [x] Investment report and document-import contracts, live queries and synthetic demo FIFO trades.
- [x] Advanced runtime attestation, closed-origin calibration and automatic conservative fallback.

## Remaining implementation

Whole-phase checks remain open until their screen, server boundary and self-review agree. Current work is concentrated in the last live statistical integrations, handoff evidence and the final review.

- [x] App TypeScript check passed after initial Money screens and integration.
- [x] Domain SQL applied in focused PostgreSQL harness; deferred unbalanced writes and cross-account/currency constraints exercised.
- [x] Shared forecast/evidence/supplies and investment calculation modules pass strict TypeScript checks.

- [x] Foundations: flags, contracts, persona, owner-scoped ledger, command receipts/undo and seeded harness (plan N261–N264).
- [x] Ledger: Money hub, accounts, entries/categories, Capture and Today integration (N265–N267).
- [x] Evidence: CSV/PDF, proof checks, bounded matching/categorisation review and reconciliation (N268–N271).
- [x] Forecast: bills/series, cash flow, safe-to-spend, calibration and shadow promotion gates (N273–N276); failed quality gates remain closed.
- [ ] Decisions: supplies, purchase proofs, Inbox proposals and anomalies (N277–N280).
- [x] Phone/integration: opt-in structured intake, owner-bound sharing, reminders, Calendar and Search (N281–N282); physical-device qualification remains pending.
- [x] Investments: reference data, holdings/CAS, optional broker sync, accrual inputs/projections, performance and risk (N283–N288).
- [x] Goals, rebalancing and effective-dated tax calculations/plans (N289–N290).
- [x] Scoped MCP context/query/evaluate/records/proposals and Connections (N291–N292).
- [ ] Meals/transport preferences and guarded UPI/Kite handoffs (N293–N294).
- [ ] Integrated self-review, targeted validation, final push and PR checklist.

## Conditional release gates

- [ ] XLS/XLSX parser (N272): remains outside initial CSV/PDF choice until the named new dependency is approved.
- [ ] Default-on release (N295): requires independent Harden, migration/Android validation and Owner release decision; Build keeps flags off.
- [ ] Real account/provider credentials, OAuth provider configuration, physical-device permissions and live quality evidence are deployment qualifications; synthetic fixtures do not prove them.

## Review decisions

- A reversal preserves original posted economic facts and adds equal opposite postings. It must not erase the original from balance history.
- Browser writes are restricted to an explicitly authorized command boundary; protected tables have no direct browser mutation grants.
- Financial request/result bodies stay out of shared study receipt/audit rows readable by study OAuth clients.
- Every asynchronous Money request binds the checked bearer; an account switch cannot substitute a second owner's token.
- A missing balance or acquisition basis stays missing. A zero default must never manufacture available cash or investment profit.
- Actual pinned MCP SDK checks pass. The local browser runtime is unavailable, so visual/device release qualification remains explicit.
- Validation harness failures are retained: the series-date and reserve-breach gates currently keep Advanced closed.

## Latest verification checkpoint

- Production build passed, including PWA artifacts and asset lint.
- Route regression, exact decimal/FIFO accounting, receipt deduplication, owner-bound sessions, scoped MCP and private SQL interactions have focused regression coverage.
- Worker paths exercised app ledger → insight review → forecast checkpoint and official-domain reference ingestion.
- Signed-out/share races, demo reserve/envelope parity, preferences/experiments controls, owner-bound offline manual entries and generic reminders have connected implementations and focused checks.
- GitHub's migration scope check passes on `b9f6dcc` after splitting new migrations into readable thematic files. CI rules were not changed.

### Owner/session and intake review

- Explicit signed-out sessions refuse cached bearers; native share responses retain the identity captured before their first await.
- Offline manual entries use a separate encrypted, bounded outbox with exact operation IDs. Transfers, grants and handoffs are excluded.
- Budget calculations include global/weekly split expenses, refunds, active reservations and card liabilities exactly once.
- The native parser passes 105 synthetic checks across bank sender formats, four UPI apps, Hindi digits/directions, ambiguous payments and credential exclusions.
- Later migrations were split into thematic files for inspection. Remaining implementation review is concentrating on evidence-driven handoff reconciliation, CAS cash flows, factor analysis and the complete release harness.

### Handoff and investment review

- The live handoff history distinguishes preparation, provider handoff, observed evidence, reconciliation, mismatches and expiry. Owner outcome reports do not become payment evidence.
- Kite baskets carry the server handoff reference through the provider's supported order tag; order-to-fill correlation prevents an unrelated same-symbol trade being claimed by a handoff.
- CAS dividends, reinvestment and unambiguous paired switches have separate holding and portfolio cash flows. Unknown opening units or ambiguous flows withhold complete-return claims.
- Demo harvesting plans preserve reported tax/fee assumptions and the separate rebuy review date, without executing trades.
- Safe-to-spend stays missing during cold start until at least three completed months of observed essentials are available.
- Remaining final wiring: calibrated owner-data matching, censored level-stock estimates, unaffected-category policy comparisons, expected-shortfall display and final source-matched validation/release reports.
