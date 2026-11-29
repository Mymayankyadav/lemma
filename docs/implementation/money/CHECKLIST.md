# Lemma Money implementation checklist

Owner task N296 consolidates the supplied nine-phase plan into one PR. Source-plan IDs below are traceability labels, not separate PRs. The internal item was corrected after CI identified N261 as an existing unrelated UI-audit claim.

## Done

- [x] Read the attached plan and existing repository rules; identify baseline `a0d1fdd`.
- [x] Assign three GPT-6.2 Sol lanes: backend/MCP, deterministic engine, and UI.
- [x] Keep one branch and PR; use checkpoint pushes at most 15 minutes apart.
- [x] Use recommended initial choices: Library placement, CSV/PDF first, no new dependencies, 95% certainty, editable reserve, L2 ceiling, and research-only heavy models.

## Checkpoint 1

- [x] Six default-off flags and typed app contracts.
- [x] Exact synthetic persona balances and holdings.
- [x] Private ledger tables, deferred balance rules, immutable postings and compensating reversals.
- [x] Idempotent versioned ledger commands and private receipts.
- [x] Focused PostgreSQL owner/OAuth/provenance/reversal checks passed.
- [x] Live/demo adapter foundations and shared local capture parser.
- [ ] Remaining app screens, domain services and integration are actively being built.

## Remaining implementation

Checkpoint 2 adds domain schemas/read models, shared deterministic forecasting, statement proof and matching routines, supplies estimation, accruals/performance/risk/goals, and guarded app adapters. Whole-phase checks remain open until the UI, server boundary and self-review agree.

- [x] App TypeScript check passed after initial Money screens and integration.
- [x] Domain SQL applied in focused PostgreSQL harness; deferred unbalanced writes and cross-account/currency constraints exercised.
- [x] Shared forecast/evidence/supplies and investment calculation modules pass strict TypeScript checks.

- [ ] Foundations: flags, contracts, persona, owner-scoped ledger, command receipts/undo and seeded harness (plan N261–N264).
- [ ] Ledger: Money hub, accounts, entries/categories, Capture and Today integration (N265–N267).
- [ ] Evidence: CSV/PDF, proof checks, matching, categorisation and reconciliation (N268–N271).
- [ ] Forecast: bills/series, cash flow, safe-to-spend, calibration and shadow promotion gates (N273–N276).
- [ ] Decisions: supplies, purchase proofs, Inbox proposals and anomalies (N277–N280).
- [ ] Phone/integration: opt-in structured intake, reminders, Calendar and Search (N281–N282).
- [ ] Investments: reference data, holdings/CAS, optional broker sync, accruals, performance and risk (N283–N288).
- [ ] Goals, rebalancing and effective-dated tax plans (N289–N290).
- [ ] Scoped MCP context/query/evaluate/records/proposals and Connections (N291–N292).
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
