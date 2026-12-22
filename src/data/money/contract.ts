import type { MoneyReviewItem } from './review';
import type { ExecutionLookup, ExecutionRecord } from './execution-record';
import type { MoneyAccrualInputs, MoneyEssentialsSummary } from './accrual-inputs';
import type { InvestmentImportPreview, InvestmentImportRequest, InvestmentPlan, InvestmentReport } from './investment-report';
import type { ReceiptInput, ReceiptPreview } from './receipt';
import type { SavedDecisionOption, SavedDecisionOptionDraft } from './saved-options';
import type { RouteArrivalCalibration } from '../../../supabase/functions/_shared/money/transport-learning';
import type { CashBreakdown, CashForecastExplanation, CashSeries } from '../../../supabase/functions/_shared/money/forecast';
export type { SavedDecisionOption, SavedDecisionOptionDraft } from './saved-options';

/** Money values cross a boundary as safe integer paise; units and rates remain decimal strings. */
export type MoneyMinor = number;
export type CivilDate = string;
export type EvidenceGrade = 'confirmed' | 'derived' | 'alert' | 'reported' | 'estimated' | 'stale' | 'missing';
export interface Fact<T = number> {
  value: T | null;
  unit: string;
  grade: EvidenceGrade;
  asOf: string;
  basis: string[];
  note?: string;
  range?: { p05: number; p50: number; p95: number };
  cashBreakdown?: CashBreakdown;
}
export type AccountKind = 'bank' | 'cash' | 'upi_lite' | 'credit_card' | 'wallet' | 'investment' | 'loan' |
  'fd' | 'rd' | 'ppf' | 'epf' | 'nps' | 'sgb' | 'gold_physical' | 'receivable' | 'payable' | 'property' | 'other_asset' | 'bnpl';
export interface Account {
  id: string; version: number; label: string; kind: AccountKind; currency: 'INR';
  mask: string | null; balanceMinor: MoneyMinor; availableMinor: MoneyMinor | null;
  includeInAvailable: boolean; liquidity: 'instant' | 'delayed' | 'locked';
  grade: EvidenceGrade; asOf: string; coverage: string; archived: boolean;
  statementDay?: number | null; dueDay?: number | null;
  balanceSource?: 'statement' | 'alert' | 'provider' | 'manual' | 'ledger';
  balanceIncludesEntries?: boolean; balanceIncludesManual?: boolean;
  statementThrough?: CivilDate | null;
}
export interface Posting {
  id: string; entryId: string; accountId: string | null; bucket: string | null;
  amountMinor: MoneyMinor; currency: 'INR';
}
export interface Entry {
  id: string; version: number; accountId: string; valueOn: CivilDate;
  amountMinor: MoneyMinor; currency: 'INR'; kind: 'expense' | 'income' | 'transfer' | 'opening' | 'reversal';
  status: 'draft' | 'posted' | 'reversed'; categoryId: string | null; merchantText: string;
  noteText: string; grade: EvidenceGrade; createdAt: string; reversesEntryId: string | null;
  importBatchId?: string | null; postings: Posting[]; splits: { categoryId: string; amountMinor: MoneyMinor }[];
  classificationId?: string | null; classificationVersion?: number;
}
export interface Category { id: string; label: string; essential: boolean; kind?: 'income' | 'expense'; }
export interface MoneyCategoryRule {
  id: string; version: number; category: string; merchant?: string | null; method?: string | null;
  priority: number; enabled: boolean;
}
export interface Evidence {
  id: string; kind: 'statement' | 'sms' | 'notification' | 'manual' | 'cas' | 'provider' | 'receipt';
  grade: EvidenceGrade; asOf: string; label: string; accountId: string | null; hash: string | null;
}
export interface Obligation {
  id: string; version: number; label: string; dueOn: CivilDate; amountMinor: MoneyMinor;
  accountId: string | null; kind: 'bill' | 'income' | 'sip' | 'card_due';
  status: 'scheduled' | 'paid' | 'skipped'; autopay: boolean; seriesId: string | null;
  entryId?: string | null; grade: EvidenceGrade;
  statementOn?: CivilDate | null; minimumDueMinor?: MoneyMinor | null;
  unbilledMinor?: MoneyMinor | null; unbilledOn?: CivilDate | null;
}
export interface RecurringSeries {
  id: string; version: number; label: string; kind: 'income' | 'expense';
  amountMinor: MoneyMinor; cadence: 'weekly' | 'monthly' | 'yearly'; nextOn: CivilDate;
  status: 'proposed' | 'active' | 'paused' | 'ended'; accountId: string | null;
}
export interface Envelope {
  id: string; version: number; label: string; period: string; categoryId: string | null;
  budgetMinor: MoneyMinor; spentMinor: MoneyMinor; hard: boolean;
}
export interface MoneyPolicy {
  id: string; version: number; label: string; enabled: boolean; effect: 'block' | 'warn';
  kind: 'reserve' | 'category_cap' | 'purchase_cap' | 'cooldown'; limitMinor: MoneyMinor | null;
  categoryId: string | null; days: number | null;
}
export interface MoneyExperiment {
  id: string; version: number; policyId: string;
  design: 'before_after' | 'abab'; metric: 'category_spend' | 'purchase_count';
  startedOn: CivilDate; stoppedOn: CivilDate | null; status: 'running' | 'stopped' | 'concluded';
  result?: { estimateMinor: MoneyMinor; lowMinor: MoneyMinor; highMinor: MoneyMinor; basis: string[] } | null;
}
export interface Reservation {
  id: string; version: number; label: string; amountMinor: MoneyMinor; dueOn: CivilDate;
  status: 'active' | 'released'; decisionId: string | null;
}
export interface WishlistItem {
  id: string; version: number; title: string; amountMinor: MoneyMinor;
  status: 'waiting' | 'ready' | 'bought' | 'dropped'; addedOn: CivilDate; checkOn: CivilDate;
}
export interface SupplyItem {
  id: string; version: number; label: string; area: string; unit: string;
  quantity: string; observedOn: CivilDate; estimatedQuantity: string;
  dailyRate: number; reorderAt: number; expiresOn: CivilDate | null;
  status: 'enough' | 'check' | 'low' | 'out'; grade: EvidenceGrade; archived: boolean;
  levelState?: 'enough' | 'low' | 'out';
  levelEstimate?: { low: number; high: number; runout: { low: number | null; median: number | null; high: number | null } };
}
export interface SupplyObservation {
  id: string; on: CivilDate; kind: 'count' | 'level' | 'purchase' | 'use' | 'waste';
  quantity: string; levelState?: SupplyItem['levelState']; source: 'reported' | 'receipt' | 'sync';
  unitPriceMinor?: MoneyMinor; entryId?: string;
}
export interface Holding {
  id: string; version: number; accountId: string; instrumentId: string; label: string;
  kind: 'mutual_fund' | 'stock' | 'etf' | 'epf' | 'ppf' | 'fd';
  assetClass: 'equity' | 'debt' | 'gold' | 'cash'; units: string; price: string;
  costMinor: MoneyMinor; valueMinor: MoneyMinor; grade: EvidenceGrade; asOf: string;
  costKnown?: boolean;
  isin?: string | null; lockedUntil?: CivilDate | null;
}
export interface InvestmentGoal {
  id: string; version: number; label: string; targetMinor: MoneyMinor; targetOn: CivilDate;
  allocatedMinor: MoneyMinor; monthlyMinor: MoneyMinor; probability: number | null; priority: number;
}
export interface ForecastPoint {
  date: CivilDate; p05: MoneyMinor; p50: MoneyMinor; p95: MoneyMinor; reserveMinor: MoneyMinor;
  p25?: MoneyMinor; p75?: MoneyMinor;
  expected?: CashSeries; delayed?: CashSeries; explanation?: CashForecastExplanation;
}
export interface ForecastView {
  asOf: string; watermark: string; engine: 'simple' | 'advanced'; seed: number;
  horizonOn: CivilDate; points: ForecastPoint[];
  safeToSpend: { certainty: 90 | 95 | 99; amountMinor: MoneyMinor }[];
  calibration: { periods: number; breaches: number; status: 'learning' | 'calibrated' | 'degraded'; note: string };
  assumptions: string[]; grade: EvidenceGrade;
  lowest?: { date: CivilDate; amountMinor: MoneyMinor };
  scenarios?: { key: string; label: string; amountMinor: MoneyMinor }[];
}
export interface TravelProof {
  departureMinute: number; arrival05: number; arrival50: number; arrival95: number;
  deadlineMinute: number | null; probabilityLate: number | null; basis: 'modelled' | 'quote' | 'buffer'; earlierStartMinute?: number;
  presetVersion?: number; legKinds?: ('walk' | 'ride' | 'wait' | 'pickup' | 'drive')[];
  arrivalCalibration?: RouteArrivalCalibration;
}
export type TravelLegKind = 'walk' | 'wait' | 'ride' | 'pickup' | 'drive';
export interface TravelMeasurement { index: number; minutes: number; delayed?: boolean; delayMinutes?: number; }
export interface TravelOutcomeDraft { departedAt: string; arrivedAt: string; legs?: TravelMeasurement[]; }
export interface TravelOutcome extends TravelOutcomeDraft { id: string; version: number; grade: 'reported'; asOf: string; }
export interface TravelOutcomeContext {
  routeId: string | null; routeVersion: number | null; timeZone: string; legTypes: TravelLegKind[]; outcome: TravelOutcome | null;
}
export interface ProofOption {
  key: string; label: string; amountMinor: MoneyMinor; feasible: boolean;
  reasons: string[]; utility: number | null; travel?: TravelProof;
}
export interface DecisionOutcome {
  kind: 'went_ahead' | 'skipped' | 'changed_plan'; on: CivilDate; noteText?: string;
}
export interface ProofCard {
  id: string; version: number; code: string; kind: 'purchase' | 'meal' | 'transport' | 'rebalance';
  title: string; status: 'draft' | 'evaluated' | 'chosen' | 'expired';
  verdict: 'buy' | 'wait' | 'skip' | 'blocked' | 'needs_input';
  summary: string; amountMinor: MoneyMinor; currency: 'INR';
  asOf: string; watermark: string; expiresAt: string; grade: EvidenceGrade;
  engine?: 'simple' | 'advanced'; policyVersion?: string; neededOn?: CivilDate;
  facts: { label: string; fact: Fact }[]; options: ProofOption[];
  rules: { label: string; passed: boolean; hard: boolean }[];
  assumptions: string[]; questions: string[]; chosenKey: string | null; evidenceIds: string[]; outcome?: DecisionOutcome | null;
}
export interface MoneyProposal {
  id: string; version: number; title: string; kind: string; status: 'pending' | 'accepted' | 'rejected' | 'expired';
  reason: string; createdAt: string; expiresAt: string; snapshotHash: string;
  patch: Record<string, unknown>; effects: string[];
}
export interface MoneyConnection {
  id: string; version: number; label: string; scopes: string[]; purposes: string[];
  expiresAt: string; revokedAt: string | null; lastUsedAt: string | null;
}
export interface MoneySettings {
  version: number; currency: 'INR'; timeZone: string; reserveMinor: MoneyMinor;
  certainty: 90 | 95 | 99; horizonDays: number; countExpectedIncome: boolean;
  blurAmounts: boolean; hideOnToday: boolean; retentionYears: number;
  engine: 'simple' | 'advanced'; intakeEnabled: boolean; remindersEnabled?: boolean; reviewDay?: number | null;
  upiHandoffCapMinor?: MoneyMinor; upiDailyCapMinor?: MoneyMinor;
}
export interface ImportProof { key: string; label: string; passed: boolean; detail: string; row?: number; }
export interface ImportRow {
  id: string; valueOn: CivilDate; amountMinor: MoneyMinor; balanceMinor: MoneyMinor | null;
  narrationText: string; reference: string | null; disposition: 'create' | 'link' | 'ignore' | 'review';
  linkedEntryId: string | null;
}
export interface ImportBatch {
  id: string; version: number; accountId: string; fileName: string; fileHash: string;
  template: string; status: 'parsed' | 'needs_review' | 'committed' | 'rolled_back' | 'failed';
  summary?: { rowCount: number; creditMinor: MoneyMinor; debitMinor: MoneyMinor; linkedCount: number; newCount: number; ignoredCount: number; reviewCount: number };
  nextCursor?: string | null;
  openingMinor: MoneyMinor; closingMinor: MoneyMinor; fromOn: CivilDate; toOn: CivilDate;
  proofs: ImportProof[]; rows: ImportRow[]; createdAt: string;
}
export interface MoneyTodayCard {
  availableNow: Fact; safeToSpend: Fact | null;
  urgent: { label: string; dueOn: CivilDate; amountMinor: MoneyMinor; href: string } | null;
  hidden: boolean; blurAmounts: boolean; asOf: string;
  todayAllowance?: Fact; horizonOn?: CivilDate;
}
export interface MoneySnapshot {
  asOf: string; watermark: string; mode: 'demo' | 'live'; settings: MoneySettings;
  availableNow: Fact; investmentValue: Fact; safeToSpend: Fact | null;
  committed?: Fact; netWorth?: Fact; lockedValue?: Fact; todayAllowance?: Fact;
  accounts: Account[]; entries: Entry[]; categories: Category[]; evidence: Evidence[];
  obligations: Obligation[]; series: RecurringSeries[]; envelopes: Envelope[];
  policies: MoneyPolicy[]; categoryRules?: MoneyCategoryRule[]; experiments?: MoneyExperiment[]; reservations: Reservation[]; wishlist: WishlistItem[];
  supplies: SupplyItem[]; shoppingList?: ShoppingItem[]; holdings: Holding[]; goals: InvestmentGoal[];
  investTargets?: InvestmentsTargets;
  investPlans?: InvestmentPlan[];
  executions?: ExecutionRecord[];
  decisions: ProofCard[]; proposals: MoneyProposal[]; connections: MoneyConnection[]; payees?: MoneyPayee[];
  imports: ImportBatch[]; forecast: ForecastView | null;
  notices: { id: string; label: string; detail: string; href: string; severity: 'info' | 'warning' }[];
  spending?: SpendingTotals;
  totals?: WorkspaceTotals;
}
/** Complete posted spending through "on". Null when the period has none. */
export interface SpendingTotals {
  on: CivilDate; todayMinor: MoneyMinor | null; sevenDayMinor: MoneyMinor | null; monthMinor: MoneyMinor | null;
}
/** Complete figures for Money home, where the lists above stop at 50 rows. */
export interface WorkspaceTotals {
  holds: Reservation[];
  /** Every holding that is not a deposit. */
  portfolio: { holdings: number; valueMinor: MoneyMinor | null; costMinor: MoneyMinor | null; asOf: string | null; stale: boolean };
  deposits: Holding[];
  repaid: { accountId: string; amountMinor: MoneyMinor | null }[];
}
export type MoneyResource = 'money_accounts' | 'money_entries' | 'money_review_items' | 'money_categories' | 'money_category_rules' | 'money_settings' |
  'money_obligations' | 'money_series' | 'money_envelopes' | 'money_policies' | 'money_experiments' | 'money_interest_rules' | 'money_reservations' |
  'money_wishlist' | 'money_import_batches' | 'money_decisions' | 'money_decision_options' | 'money_travel_outcomes' | 'money_proposals' | 'money_grants' | 'money_payees' | 'money_receipts' |
  'supply_items' | 'supply_observations' | 'supply_list_items' | 'invest_holdings' | 'invest_goals' | 'invest_trades' | 'invest_targets' | 'invest_plans' | 'invest_import_batches' | 'money_executions';
export interface InvestmentsTargets {
  id: string; version: number; targets: Partial<Record<Holding['assetClass'], number>>;
  bands?: Partial<Record<Holding['assetClass'], [number, number]>>; includeLocked: boolean;
}
export interface MoneyPayee { id: string; version: number; label: string; source: 'saved' | 'scanned_qr'; }
export interface ShoppingItem {
  id: string; version: number; supplyId: string | null; title: string;
  status: 'needed' | 'bought' | 'dismissed'; quantity: string; neededOn: CivilDate | null;
}
export interface MoneyCommand {
  operationId: string; schemaVersion: 1; resource: MoneyResource; operation: string;
  target: { id: string }; expectedVersion: number; patch: Record<string, unknown>;
}
export interface MoneyReceipt {
  operationId: string; status: 'applied' | 'replayed' | 'conflict' | 'rejected' | 'needs_review';
  changed: { resource: string; id: string; version: number }[]; actionNo: number | null;
  conflict: { message: string; currentVersion?: number } | null;
  effects?: Record<string, unknown>; result?: Record<string, unknown>; message?: string;
}
export interface EntryQuery {
  fromOn?: CivilDate; toOn?: CivilDate; accountId?: string; categoryId?: string;
  text?: string; merchantName?: string; kind?: Entry['kind']; grade?: EvidenceGrade; cursor?: string; limit?: number;
}
export interface EntryPage {
  items: Entry[]; total: number; nextCursor: string | null;
  totals: { debitMinor: MoneyMinor; creditMinor: MoneyMinor };
}
export interface EvaluateRequest {
  kind: 'purchase' | 'meal' | 'transport'; title: string; amountMinor: MoneyMinor;
  accountId?: string; categoryId?: string; supplyId?: string; neededOn?: CivilDate;
  replacement?: boolean; usableCount?: number; decisionId?: string;
  options?: { key: string; label: string; amountMinor: MoneyMinor; [key: string]: unknown }[];
  savedOptionIds?: string[];
  departureMinute?: number;
}
export interface ImportRequest {
  accountId: string; fileName: string; fileHash: string; template: string;
  openingMinor: MoneyMinor; closingMinor: MoneyMinor; fromOn: CivilDate; toOn: CivilDate;
  rows: ImportRow[]; proofs: ImportProof[];
}
export interface MoneyPreferences {
  enabled: boolean;
  meal: { observations: number; revealedMinorPerMinute: MoneyMinor | null };
  transport: { observations: number; revealedMinorPerMinute: MoneyMinor | null };
  statedOrder?: { meal: number[]; transport: number[] };
}
export interface MoneyApi {
  readonly mode: 'demo' | 'live';
  snapshot(): Promise<MoneySnapshot>;
  command(command: MoneyCommand): Promise<MoneyReceipt>;
  stockActivity?(itemId: string, goals: boolean): Promise<import('./stockActivity').StockActivity | null>;
  recordStock?(itemId: string, expected: number, operationId: string, command: import('./stockActivity').StockCommand): Promise<boolean>;
  supplyHistory?(itemId: string): Promise<SupplyObservation[]>;
  listEntries(query?: EntryQuery): Promise<EntryPage>;
  getEntry(id: string): Promise<Entry | null>;
  evaluate(request: EvaluateRequest): Promise<ProofCard>;
  savedDecisionOptions(kind?: 'meal' | 'transport'): Promise<SavedDecisionOption[]>;
  saveDecisionOption(input: SavedDecisionOptionDraft, expectedVersion?: number): Promise<SavedDecisionOption>;
  archiveDecisionOption(id: string, expectedVersion: number): Promise<void>;
  travelOutcome(decisionId: string): Promise<TravelOutcomeContext | null>;
  saveTravelOutcome(decisionId: string, draft: TravelOutcomeDraft, expectedVersion?: number): Promise<TravelOutcome>;
  previewImport(request: ImportRequest): Promise<ImportBatch>;
  getImport(id: string, after?: string): Promise<ImportBatch | null>;
  investReport(holdingId?: string, fromOn?: CivilDate, toOn?: CivilDate): Promise<InvestmentReport>;
  startKiteSync(accountId: string): Promise<{ url: string; jobId: string; expiresInSeconds: number }>;
  kiteSyncStatus(jobId: string): Promise<{ status: 'queued' | 'running' | 'done' | 'failed' | 'expired'; startedAt?: string; endedAt?: string } | null>;
  kitePlanDecision(planId: string): Promise<ProofCard>;
  kitePublicKey(): Promise<string>;
  previewInvestmentImport(request: InvestmentImportRequest): Promise<InvestmentImportPreview>;
  previewReceipt(input: ReceiptInput): Promise<ReceiptPreview>;
  categoryRules?(): Promise<MoneyCategoryRule[]>;
  reviewQueue?(): Promise<MoneyReviewItem[]>;
  evaluateExperiment?(id: string): Promise<{ status: 'concluded' | 'needs_data' | 'unavailable'; experiment?: MoneyExperiment }>;
  executionHistory?(): Promise<ExecutionRecord[]>;
  executionStatus?(lookup: ExecutionLookup): Promise<ExecutionRecord | null>;
  accrualInputs(): Promise<MoneyAccrualInputs>;
  essentialsSummary(): Promise<MoneyEssentialsSummary>;
  preferences(enabled?: boolean): Promise<MoneyPreferences>;
  setPreferenceOrder(kind: 'meal' | 'transport', order: number[]): Promise<MoneyPreferences>;
  exportAll(): Promise<string>;
  grantAudit(id: string): Promise<{ at: string; tool: string; purpose: string; summary: string }[]>;
}
