import { v12On } from '../../ui/v12/flag';
import { InvestmentTools } from './MoneyAreas';
import { ArrowDown, ArrowUp, ChevronRight, IndianRupee, LockKeyhole, Mountain, Plus, Shield } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router';
import { isFlagOn } from '../../flags';
import { allocateCashflow, allocationDrift, monthlyContributionToBand } from '../../../supabase/functions/_shared/money/rebalance';
import { authOwner } from '../../data/authBoundary';
import { getMoneyApi } from '../../data/money';
import type { Holding, InvestmentGoal, MoneySnapshot } from '../../data/money/contract';
import { makeMoneyCommand } from '../../data/money/value';
import { Button, Sheet, Switch } from '../../ui/v7/components';
import { MoneyField as Field } from './MoneyField';
import { Amount, Grade, MoneyEmpty, MoneyError, MoneyFigure, MoneyLink, MoneyRow, MoneySection, PrivateText, ShowAmounts, useMoneyPrivacy } from './components';
import { accountName } from './Accounts';
import { useMoneyAction } from './actions';
import { MoneyDateChoices, formText, SelectField } from './forms';
import { moneyViewDate, moneyDate, parseRupees } from './format';
import { FeeComparison, GoalAnalysis, GoalsAllocation, HoldingAnalytics, PortfolioReturns } from './InvestmentAnalytics';
import { allocationInput, portfolioClasses as classes, portfolioClassNames as classNames, portfolioShares, validPortfolioBand, type PortfolioClass as Class } from './portfolioAllocation';
import './assets.css';
export { CapitalGains as Tax, InvestmentLookThrough as LookThrough } from './InvestmentAnalytics';

const holdingKinds: Record<Holding['kind'], string> = { mutual_fund: 'Mutual fund', stock: 'Stock', etf: 'ETF', epf: 'EPF', ppf: 'PPF', fd: 'Fixed deposit' };
const percentages = new Intl.NumberFormat('en-IN', { style: 'percent', maximumFractionDigits: 1 });
const percent = (value: number) => percentages.format(value);
const points = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });
const position = (share: number) => `${share * 100}%`;

function Allocation({ snapshot, input, includeLocked, setIncludeLocked, canPreview = false }: {
  snapshot: MoneySnapshot; input: ReturnType<typeof allocationInput>; includeLocked: boolean;
  setIncludeLocked: (include: boolean) => void; canPreview?: boolean;
}) {
  const { hidden } = useMoneyPrivacy();
  const { data, targets, complete, totalMinor } = input;
  if (!Number.isSafeInteger(totalMinor)) return null;
  const rows = allocationDrift(data, includeLocked);
  const total = rows.reduce((sum, row) => sum + row.valueMinor, 0);
  const shares = portfolioShares(rows.map(row => row.valueMinor));
  const hasLocked = data.some(row => row.lockedMinor > 0);
  const visible = rows.flatMap((row, index) => {
    const lockedMinor = row.lockedMinor ?? 0;
    if (!row.valueMinor && !row.target && !lockedMinor) return [];
    const asset = row.asset as Class;
    const custom = snapshot.investTargets?.bands?.[asset];
    const [lower, upper] = validPortfolioBand(custom) ? custom : [row.lower, row.upper];
    const distance = Math.max(lower - row.weight, row.weight - upper, 0);
    const tone = distance <= 1e-9 ? 'neutral' : 'warning';
    const gapMinor = Math.round(row.target * total - row.valueMinor);
    return [{ ...row, asset, lower, upper, tone, gapMinor, lockedMinor, share: shares[index] }];
  });
  const lockedOverweight = complete && targets && includeLocked && visible.some(row => row.lockedMinor > row.target * total && row.weight > row.upper);
  const recipient = lockedOverweight ? visible.filter(row => row.weight < row.lower).sort((a, b) => b.gapMinor - a.gapMinor)[0] : null;
  const newMoney = recipient ? monthlyContributionToBand({ classMinor: recipient.valueMinor, totalMinor: total, lowerBand: recipient.lower, otherMonthlyMinor: 0, months: 1 }) : null;
  return <section className="v7-card money-stack money-portfolio-allocation">
    <h2 className="v7-card-title">{targets ? 'Allocation vs your targets' : 'Allocation'}</h2>
    {!complete && <p className="money-meta">Allocation uses the priced holdings shown here.</p>}
    {!hidden && total > 0 && <div className="money-allocation-breakdown">
      <div className="money-split-bar money-allocation-bar" aria-hidden="true">{visible.filter(row => row.valueMinor > 0).map(row =>
        <span key={row.asset} data-asset={row.asset} style={{ flexGrow: row.valueMinor }}/>)}</div>
      <ul className="money-split-legend" aria-label={includeLocked ? 'Whole portfolio allocation' : 'Movable holdings allocation'}>
        {visible.filter(row => row.valueMinor > 0).map(row => <li key={row.asset}><span className="money-split-swatch" data-asset={row.asset} aria-hidden="true"/>
          {classNames[row.asset]} <span className="money-number">{row.share.toFixed(1)}%</span></li>)}
      </ul>
    </div>}
    {hasLocked && <Switch label="Only what I can move" checked={!includeLocked} onChange={checked => setIncludeLocked(!checked)}/>}
    {!total ? <p className="money-meta">{includeLocked ? 'There are no priced holdings to allocate yet.' : 'There are no priced holdings you can move.'}</p> :
      <ul className="money-asset-rows">{visible.map(row => {
        const drift = row.weight - row.target;
        const driftPoints = points.format(Math.abs(drift * 100));
        const Direction = drift > 0 ? ArrowUp : ArrowDown;
        return <li key={row.asset} className="money-asset-row">
          <div className="money-between"><h3>{classNames[row.asset]}</h3>
            {hidden ? <Amount minor={row.valueMinor}/> : <strong className="money-number"><span className="v7-sr-only">Current share </span>{row.share.toFixed(1)}%</strong>}</div>
          {!hidden && <>
            <div className="money-allocation-scale" aria-hidden="true">
              {targets && <><span className="money-allocation-range" style={{ left: position(row.lower), width: position(row.upper - row.lower) }}/>
                <span className="money-allocation-target" style={{ left: position(row.target) }}/></>}
              <span className="money-allocation-marker" style={{ left: position(row.weight) }}/>
            </div>
            {targets && <>
              <p className="money-meta">Target {percent(row.target)} · Range {percent(row.lower)}–{percent(row.upper)}</p>
              <div className="money-between money-allocation-drift">
                <span className="money-chip" data-tone={row.tone}>{driftPoints === '0' ? 'On target' : <><Direction aria-hidden="true"/>{driftPoints} pts {drift > 0 ? 'over' : 'under'} target</>}</span>
                {row.gapMinor !== 0 && <span className="money-meta">≈ <Amount minor={row.gapMinor} compact signed/> to target</span>}
              </div>
            </>}
          </>}
          {row.lockedMinor > 0 && <p className="money-meta money-allocation-locked"><LockKeyhole aria-hidden="true"/><Amount minor={row.lockedMinor} compact/> {includeLocked ? 'locked' : 'locked and excluded'}</p>}
        </li>;
      })}</ul>}
    {!hidden && recipient && newMoney != null && newMoney > 0 && <div className="money-allocation-advice">
      <p>Some holdings are locked. Adding about <Amount minor={newMoney} compact/> to {classNames[recipient.asset].toLowerCase()} would bring it into its target range at current values.</p>
      {canPreview && <Link className="money-action" to="/money/invest/rebalance">{isFlagOn('v8Look') ? 'Plan new contributions' : 'Preview new contributions'}</Link>}
    </div>}
    {targets && <details className="money-allocation-help money-meta"><summary>Why these ranges?</summary>
      <p>The default range is the smaller of ±5 percentage points and ±25% of the target. Any saved ranges take precedence.</p>
    </details>}
  </section>;
}

export function Portfolio({ snapshot }: { snapshot: MoneySnapshot }) {
  const [sort, setSort] = useState('value');
  const [scope, setScope] = useState<boolean | null>(null);
  const allocation = allocationInput(snapshot);
  const pricedCost = snapshot.holdings.filter(row => row.costKnown !== false && Number.isSafeInteger(row.costMinor));
  const costMinor = pricedCost.reduce((sum, row) => sum + row.costMinor, 0);
  const rows = [...snapshot.holdings].sort((a, b) => sort === 'name' ? a.label.localeCompare(b.label) : sort === 'gain'
    ? Number(a.costKnown === false) - Number(b.costKnown === false) || b.valueMinor - b.costMinor - (a.valueMinor - a.costMinor) : b.valueMinor - a.valueMinor);
  const costKnown = Number.isSafeInteger(costMinor) && pricedCost.length > 0;
  const completeCost = costKnown && allocation.complete && pricedCost.length === rows.length;
  const gain = completeCost && snapshot.investmentValue.value != null ? snapshot.investmentValue.value - costMinor : null;
  if (!rows.length) return <><MoneyEmpty title="No holdings yet" action={<div className="money-actions"><MoneyLink primary to="/money/invest/add">Add holding</MoneyLink><MoneyLink to="/money/invest/import">Import investments</MoneyLink><MoneyLink to="/money/invest/kite">Sync Kite</MoneyLink></div>}>Bring your holdings into one view to see their allocation and value.</MoneyEmpty>{v12On() && <InvestmentTools/>}</>;
  return <div className="money-stack">
    <div className="money-portfolio-hero"><MoneyFigure hero label="Portfolio value" fact={snapshot.investmentValue} subtitle={<span className="money-portfolio-meta">
      <IndianRupee className="money-summary-mark" aria-hidden="true"/>
      <span>{costKnown ? <>{gain == null ? <>Recorded cost <Amount minor={costMinor}/></> : <>
        <strong className={gain >= 0 ? 'money-portfolio-gain' : 'money-portfolio-decline'}><Amount minor={gain} signed/></strong> on <Amount minor={costMinor}/> invested</>}</> : 'Cost history unavailable'}</span>
      <span>Prices as of {moneyDate(snapshot.investmentValue.asOf)}</span>
    </span>}/></div>
    <div className={v12On() ? "money-stack" : "money-two-columns"}>
      {!v12On() && <Allocation snapshot={snapshot} input={allocation} includeLocked={scope ?? allocation.includeLocked} setIncludeLocked={setScope} canPreview/>}
      <section className="money-section money-holdings">
        <div className="money-between money-holdings-header"><h2 className="v7-subhead v7-editorial-subhead money-section-title">Holdings</h2>
          <SelectField label="Sort" value={sort} onChange={event => setSort(event.target.value)}><option value="value">Value</option><option value="name">Name</option><option value="gain">Gain since cost</option></SelectField></div>
        <div className="v7-card money-list">{rows.slice(0, 40).map(row => <MoneyRow key={row.id} title={<PrivateText>{row.label}</PrivateText>}
          meta={`${holdingKinds[row.kind]} · ${classNames[row.assetClass]}`} to={`/money/invest/h/${row.id}`}
          trailing={<><Amount minor={row.valueMinor}/><Grade grade={row.grade} asOf={row.asOf}/></>}/>)}</div>
      </section>
    </div>
    {v12On() && <><InvestmentTools/><Allocation snapshot={snapshot} input={allocation} includeLocked={scope ?? allocation.includeLocked} setIncludeLocked={setScope} canPreview/></>}
    <PortfolioReturns snapshot={snapshot}/>
    <div className="money-actions"><MoneyLink to="/money/invest/add"><Plus aria-hidden="true"/> Add holding</MoneyLink><MoneyLink to="/money/invest/import">Import investments</MoneyLink><MoneyLink to="/money/invest/kite">Sync Kite</MoneyLink></div>
  </div>;
}

function tradeAccount(account: MoneySnapshot['accounts'][number]) { return !account.archived && (account.kind === 'bank' || account.kind === 'cash' || account.kind === 'wallet' || account.kind === 'upi_lite'); }

export function HoldingDetail({ snapshot, id }: { snapshot: MoneySnapshot; id: string }) {
  const [edit, setEdit] = useState(false);
  const { hidden } = useMoneyPrivacy();
  const action = useMoneyAction();
  const holding = snapshot.holdings.find(row => row.id === id || row.instrumentId === id);
  const cash = snapshot.accounts.filter(tradeAccount);
  if (!holding) return <MoneyEmpty title="Holding unavailable" action={<MoneyLink to="/money/invest">See portfolio</MoneyLink>}/>;
  const { label, valueMinor, costMinor, asOf, grade, units, lockedUntil } = holding;
  async function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const fields = new FormData(event.currentTarget);
    const feeMinor = parseRupees(formText(fields, 'fees') || '0');
    if (feeMinor == null || feeMinor < 0) { action.setError('Enter fees as a non-negative amount.'); return; }
    const result = await action.doCommand(makeMoneyCommand('invest_trades', 'record_trade', {
      holdingId: holding!.id, cashAccountId: formText(fields, 'cashAccountId'), tradeOn: formText(fields, 'tradeOn'), units: formText(fields, 'units'),
      price: formText(fields, 'price'), side: formText(fields, 'side'), feeMinor,
    }), { label: 'Trade recorded' });
    if (result) setEdit(false);
  }
  return <div className="money-stack"><MoneyFigure hero label={label} fact={{ value: valueMinor, unit: 'INR_minor', grade, asOf, basis: ['Latest holding valuation'] }} detail
    subtitle={<>{!hidden && `${units} units · `}{classNames[holding.assetClass]}{lockedUntil ? ` · locked until ${moneyDate(lockedUntil)}` : ''}</>}/>
    <MoneySection title="Valuation"><div className="v7-card money-list"><MoneyRow title="Cost" trailing={<Amount minor={holding.costKnown === false ? null : costMinor} detail/>}
      meta={holding.costKnown === false ? 'Opening lots or acquisition cost are missing.' : undefined}/>
      <MoneyRow title="Change since cost" trailing={<Amount minor={holding.costKnown === false ? null : valueMinor - costMinor} detail signed/>} meta={<Grade grade={holding.costKnown === false ? 'missing' : grade}/>}/></div></MoneySection>
    <HoldingAnalytics snapshot={snapshot} holding={holding}/>
    {holding.kind === 'mutual_fund' && <FeeComparison holding={holding}/>}
    {cash.length > 0 && <Button onClick={() => { action.setError(null); setEdit(true); }}>Record a trade</Button>}
    {edit && <Sheet open title="Record a trade" onClose={() => { if (!action.busy) setEdit(false); }} className="money-sheet">
      <form className="money-form" onSubmit={record}>
        <div className="money-form-columns"><SelectField label="Trade" name="side"><option value="buy">Bought</option><option value="sell">Sold</option></SelectField>
          <MoneyDateChoices today={moneyViewDate(snapshot)} label="Trade date" name="tradeOn" defaultValue={snapshot.asOf.slice(0, 10)} required/></div>
        <SelectField label="Cash account" name="cashAccountId" required>{cash.map(row => <option key={row.id} value={row.id}><PrivateText>{accountName(row)}</PrivateText></option>)}</SelectField>
        <div className="money-form-columns"><Field label="Units" name="units" type="number" step="any" min="0.0000000001" required/><Field label="Price per unit (₹)" name="price" type="number" step="any" min="0.0000000001" required/></div>
        <Field label="Fees (₹)" name="fees" inputMode="decimal" optional/>
        {action.error && <MoneyError>{action.error}</MoneyError>}<Button variant="primary" type="submit" loading={action.busy}>Save recorded trade</Button>
      </form>
    </Sheet>}
  </div>;
}

export function HoldingEditor({ snapshot }: { snapshot: MoneySnapshot }) {
  const action = useMoneyAction(), navigate = useNavigate();
  const accounts = snapshot.accounts.filter(row => !row.archived && ['investment', 'ppf', 'epf', 'fd', 'rd', 'nps', 'sgb'].includes(row.kind));
  if (!accounts.length) return <MoneyEmpty title="Add an investment account" action={<MoneyLink to="/money/accounts/new" state={{ kind: 'investment' }} primary>Add account</MoneyLink>}>Choose the account that holds the investment.</MoneyEmpty>;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const fields = new FormData(event.currentTarget);
    const label = formText(fields, 'label'), price = formText(fields, 'price'), units = formText(fields, 'units');
    const costMinor = parseRupees(formText(fields, 'costMinor')), valueMinor = parseRupees(formText(fields, 'valueMinor'));
    if (!label || costMinor == null || costMinor < 0 || valueMinor == null || valueMinor < 0) { action.setError('Enter the holding name, cost and current value.'); return; }
    const command = makeMoneyCommand('invest_holdings', 'create', { label, accountId: formText(fields, 'accountId'), kind: formText(fields, 'kind'),
      assetClass: formText(fields, 'assetClass'), units, price, costMinor, valueMinor, asOf: new Date().toISOString() });
    const result = await action.doCommand(command, { label: 'Holding added' });
    if (result) navigate(`/money/invest/h/${command.target.id}`, { replace: true });
  }
  return <form className="v7-card money-form" onSubmit={save}>
    <Field name="label" label="Holding name" required maxLength={120} autoFocus/>
    <SelectField name="accountId" label="Investment account">{accounts.map(row => <option key={row.id} value={row.id}><PrivateText>{accountName(row)}</PrivateText></option>)}</SelectField>
    <div className="money-form-columns"><SelectField name="kind" label="Type">{Object.entries(holdingKinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</SelectField>
      <SelectField name="assetClass" label="Asset class">{classes.map(kind => <option key={kind} value={kind}>{classNames[kind]}</option>)}</SelectField></div>
    <div className="money-form-columns"><Field label="Units" name="units" type="number" step="any" min={0} required/><Field label="Price per unit (₹)" name="price" type="number" step="any" min={0} required/></div>
    <div className="money-form-columns"><Field label="Cost (₹)" name="costMinor" inputMode="decimal" required/><Field label="Current value (₹)" name="valueMinor" inputMode="decimal" required/></div>
    {action.error && <MoneyError>{action.error}</MoneyError>}<Button variant="primary" type="submit" loading={action.busy}>Add holding</Button>
  </form>;
}

function GoalValue({ goal }: { goal: InvestmentGoal }) {
  const { hidden } = useMoneyPrivacy();
  const progress = Math.min(1, goal.targetMinor > 0 ? goal.allocatedMinor / goal.targetMinor : 0);
  return <div className="money-stack"><p><Amount minor={goal.allocatedMinor}/> of <Amount minor={goal.targetMinor}/></p>
    {!hidden && <div className="money-goal-progress" role="img" aria-label={`${percent(progress)} of the amount funded`}><span style={{ width: percent(progress) }}/></div>}
    <p className="money-meta">{goal.probability != null ? `${hidden ? '•••' : percent(goal.probability)} estimated probability of reaching this goal` : 'Probability unavailable until there is enough history.'}</p>
  </div>;
}

function EmergencyTarget({ snapshot, goal, useTarget }: { snapshot: MoneySnapshot; goal?: InvestmentGoal; useTarget: (targetMinor: number) => void }) {
  const [months, setMonths] = useState(4);
  const { hidden } = useMoneyPrivacy();
  const read = useQuery({ queryKey: ['money', snapshot.mode === 'live' ? authOwner() : 'demo', 'essentials-summary'],
    queryFn: () => getMoneyApi().essentialsSummary(), retry: false });
  const median = read.data?.medianMinor;
  const target = median && Number.isSafeInteger(median * months) ? median * months : null;
  const fundedMonths = goal && median ? goal.allocatedMinor / median : null;
  return <MoneySection title="Emergency fund target"><div className="v7-card money-stack">
    {read.isError ? <MoneyError retry={() => void read.refetch()}>Essential spending could not be loaded.</MoneyError> : <div className="money-list">
      <MoneyRow title="Median monthly essentials" meta={read.data?.months.length ? `${read.data.months.length} completed months of recorded essentials · as of ${moneyDate(read.data.asOfOn)}` : 'Categorise essential expenses to calculate this.'}
        trailing={<><Amount minor={median}/><Grade grade={read.data?.grade ?? 'missing'}/></>}/>
      {fundedMonths !== null && <MoneyRow title="Months funded" meta="Based on money already allocated to this goal" trailing={hidden ? '•••' : fundedMonths.toFixed(1)}/>}
    </div>}
    {!!target && <div className="money-form"><SelectField label="Months of essentials" value={months} onChange={event => setMonths(Number(event.target.value))}>
      {[1, 2, 3, 4, 5, 6, 9, 12].map(month => <option key={month} value={month}>{month} {month === 1 ? 'month' : 'months'}</option>)}</SelectField>
      <p className="money-meta">Target <Amount minor={target}/></p>
      <Button disabled={hidden} onClick={() => useTarget(target)}>Use this target</Button>
    </div>}
  </div></MoneySection>;
}

export function Goals({ snapshot, id }: { snapshot: MoneySnapshot; id?: string }) {
  const [editing, setEditing] = useState<InvestmentGoal | 'new' | null>(null);
  const [emergencyTarget, setEmergencyTarget] = useState<number | null>(null);
  const { hidden } = useMoneyPrivacy();
  const action = useMoneyAction(), navigate = useNavigate();
  const current = id ? snapshot.goals.find(goal => goal.id === id) : undefined;
  const proposed = editing === 'new' ? null : editing;
  const emergency = snapshot.goals.find(goal => /\bemergency\b/i.test(goal.label));
  if (id && !current) return <MoneyEmpty title="Goal unavailable" action={<MoneyLink to="/money/invest/goals">See goals</MoneyLink>}/>;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const fields = new FormData(event.currentTarget);
    const label = formText(fields, 'label'), targetOn = formText(fields, 'targetOn'), targetMinor = parseRupees(formText(fields, 'targetMinor'));
    const allocated = formText(fields, 'allocatedMinor'), monthly = formText(fields, 'monthlyMinor');
    const allocatedMinor = allocated ? parseRupees(allocated) : proposed?.allocatedMinor ?? 0;
    const monthlyMinor = monthly ? parseRupees(monthly) : proposed?.monthlyMinor ?? 0;
    if (!label || !targetOn || targetMinor == null || targetMinor <= 0 || allocatedMinor == null || allocatedMinor < 0 || monthlyMinor == null || monthlyMinor < 0) {
      action.setError('Enter a name, target date and valid amounts.'); return;
    }
    const command = makeMoneyCommand('invest_goals', proposed ? 'update' : 'create', { label, targetOn, targetMinor, allocatedMinor, monthlyMinor, priority: proposed?.priority ?? 1 }, proposed?.id, proposed?.version);
    const result = await action.doCommand(command, { label: 'Goal saved' });
    if (result) { setEditing(null); setEmergencyTarget(null); if (!proposed) navigate(`/money/invest/goals/${command.target.id}`); }
  }
  return <div className="money-stack"><div className="money-actions"><Button onClick={() => { action.setError(null); setEmergencyTarget(null); setEditing(current ?? 'new'); }}>{current ? 'Edit goal' : 'New goal'}</Button></div>
    <div className="money-two-columns">{(current ? [current] : [...snapshot.goals].sort((a, b) => a.priority - b.priority)).map(goal => <article key={goal.id} className="v7-card money-stack">
      <div className="money-between"><h2 className="money-wrap">{goal.label.toLowerCase().includes('emergency') ? <Shield size={19} aria-hidden="true"/> : <Mountain size={19} aria-hidden="true"/>}<PrivateText>{goal.label}</PrivateText></h2>
        {!current && <Link className="money-action" aria-label={hidden ? 'Open goal' : `Open ${goal.label}`} to={`/money/invest/goals/${goal.id}`}><ChevronRight aria-hidden="true" size={19}/></Link>}</div>
      <p className="money-meta">By {moneyDate(goal.targetOn)} · <Amount minor={goal.monthlyMinor}/> each month</p><GoalValue goal={goal}/>
    </article>)}</div>
    {!snapshot.goals.length && <MoneyEmpty title="No investment goals yet">Set an amount and date to track your progress.</MoneyEmpty>}
    {current && <GoalAnalysis goal={current} snapshot={snapshot}/>}
    {(!current || current.id === emergency?.id) && <EmergencyTarget snapshot={snapshot} goal={emergency} useTarget={target => {
      action.setError(null); setEmergencyTarget(target); setEditing(emergency ?? 'new');
    }}/>}
    {!current && <GoalsAllocation snapshot={snapshot}/>}
    {editing && <Sheet open title={proposed ? 'Edit goal' : 'New goal'} onClose={() => { if (!action.busy) { setEditing(null); setEmergencyTarget(null); } }} className="money-sheet">
      <form className="money-form" onSubmit={save}><Field label="Goal name" name="label" defaultValue={proposed?.label ?? (emergencyTarget ? 'Emergency fund' : '')} required maxLength={120} autoFocus/>
        <div className="money-form-columns"><MoneyDateChoices today={moneyViewDate(snapshot)} label="Target date" name="targetOn" defaultValue={proposed?.targetOn} required/>
          <Field key={`target-${hidden}`} label="Target amount (₹)" name="targetMinor" inputMode="decimal" defaultValue={!hidden && (emergencyTarget != null || proposed) ? String((emergencyTarget ?? proposed!.targetMinor) / 100) : ''} required/></div>
        <div className="money-form-columns"><Field key={`allocated-${hidden}`} label="Already allocated (₹)" name="allocatedMinor" inputMode="decimal" defaultValue={proposed && !hidden ? String(proposed.allocatedMinor / 100) : ''}/>
          <Field key={`monthly-${hidden}`} label="Monthly contribution (₹)" name="monthlyMinor" inputMode="decimal" defaultValue={proposed && !hidden ? String(proposed.monthlyMinor / 100) : ''}/></div>
        {proposed && hidden && <ShowAmounts>Show existing amounts</ShowAmounts>}
        {action.error && <MoneyError>{action.error}</MoneyError>}<Button variant="primary" type="submit" loading={action.busy}>Save goal</Button>
      </form>
    </Sheet>}
  </div>;
}

export function Rebalance({ snapshot }: { snapshot: MoneySnapshot }) {
  const [input, setInput] = useState('');
  const { hidden } = useMoneyPrivacy();
  const [preview, setPreview] = useState<number | null>(null);
  const [editTargets, setEditTargets] = useState(false);
  const [scope, setScope] = useState<boolean | null>(null);
  const action = useMoneyAction(), navigate = useNavigate();
  const allocation = allocationInput(snapshot);
  const { data, targets } = allocation;
  const includeLocked = scope ?? allocation.includeLocked;
  const valid = targets && Math.abs(data.reduce((sum, row) => sum + row.target, 0) - 1) < 1e-8;
  const pending = preview !== null && valid && allocation.complete && Number.isSafeInteger(allocation.totalMinor + preview)
    ? allocateCashflow(data, preview, includeLocked).filter(row => row.addMinor > 0).sort((a, b) => b.addMinor - a.addMinor) : [];
  const amount = parseRupees(input);
  async function propose() {
    if (!pending.length) return;
    const command = makeMoneyCommand('invest_plans', 'create', { kind: 'deploy', legs: pending.map(row => ({ assetClass: row.asset, amountMinor: row.addMinor })) });
    const result = await action.doCommand(command, { label: 'Investment plan ready for review' });
    if (result) navigate(`/money/invest/plans/${command.target.id}`);
  }
  async function saveTargets(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const fields = new FormData(event.currentTarget);
    const entries = classes.map(kind => [kind, Number(formText(fields, kind))] as const);
    if (entries.some(([, number]) => !Number.isInteger(number) || number < 0 || number > 100) || entries.reduce((sum, [, number]) => sum + number, 0) !== 100) {
      action.setError('Enter whole percentages that add up to 100.'); return;
    }
    const next = Object.fromEntries(entries.map(([kind, number]) => [kind, number / 100]));
    const bands = Object.fromEntries(Object.entries(snapshot.investTargets?.bands ?? {}).filter(([asset, range]) => {
      const target = next[asset];
      return validPortfolioBand(range) && target >= range[0] && target <= range[1];
    }));
    const result = await action.doCommand(makeMoneyCommand('invest_targets', 'set', { targets: next, bands, includeLocked: fields.get('includeLocked') === 'on' }, snapshot.investTargets?.id, snapshot.investTargets?.version), { label: 'Allocation targets saved' });
    if (result) { setEditTargets(false); setPreview(null); setScope(null); }
  }
  return <div className="money-stack"><div className="money-actions"><Button onClick={() => { action.setError(null); setEditTargets(true); }}>Edit targets</Button></div>
    <Allocation snapshot={snapshot} input={allocation} includeLocked={includeLocked} setIncludeLocked={include => { setScope(include); setPreview(null); }}/>
    {valid ? <MoneySection title="Rebalance with new money"><form className="v7-card money-form" onSubmit={event => { event.preventDefault(); if (amount != null && amount > 0 && Number.isSafeInteger(allocation.totalMinor + amount)) setPreview(amount); }}>
      {!allocation.complete && <p className="money-meta">{isFlagOn('v8Look') ? 'Update holding values before planning new contributions.' : 'Update holding values before previewing new contributions.'}</p>}
      <Field label="New money (₹)" inputMode="decimal" value={input} onChange={event => { setInput(event.target.value); setPreview(null); }} required/>
      <Button type="submit" disabled={!allocation.complete || amount == null || amount <= 0}>{isFlagOn('v8Look') ? 'Review allocation' : 'Preview allocation'}</Button>
      {preview !== null && !!pending.length && <><div className="money-list">{pending.map(row => <MoneyRow key={row.asset} title={classNames[row.asset as Class]} meta={hidden ? 'Estimated allocation' : `Estimated allocation ${percent(row.weightAfter)}`} trailing={<Amount minor={row.addMinor}/>}/>)}</div>
        <Button variant="primary" loading={action.busy} onClick={() => void propose()}>Propose allocation plan</Button></>}
    </form></MoneySection> : <MoneyEmpty title="No allocation targets">{isFlagOn('v8Look') ? 'Set portfolio target weights to plan where new money could go.' : 'Set portfolio target weights to preview where new money could go.'}</MoneyEmpty>}
    {editTargets && <Sheet open title="Edit allocation targets" onClose={() => { if (!action.busy) setEditTargets(false); }} className="money-sheet">
      <form className="money-form" onSubmit={saveTargets}><div className="money-form-columns">{classes.map(kind => <Field key={kind} label={`${classNames[kind]} (%)`} name={kind} type="number" min={0} max={100} defaultValue={Math.round((targets?.[kind] ?? 0) * 100)} required/>)}</div>
        <label className="money-check"><input type="checkbox" name="includeLocked" defaultChecked={allocation.includeLocked}/> Include locked holdings by default</label>
        {action.error && <MoneyError>{action.error}</MoneyError>}<Button variant="primary" type="submit" loading={action.busy}>Save targets</Button>
      </form>
    </Sheet>}
    {action.error && !editTargets && <MoneyError>{action.error}</MoneyError>}
    <div className="money-actions"><MoneyLink to="/money/invest/plans">Investment plans</MoneyLink>
      <MoneyLink to="/money/invest/plans/new">Draft rebalance orders</MoneyLink></div>
  </div>;
}

