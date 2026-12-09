import { Check, Plus, SlidersHorizontal, TriangleAlert } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { authOwner } from '../../data/authBoundary';
import { getMoneyApi } from '../../data/money';
import { applicableTaxRule, disposeFifo, estimateCapitalTax } from '../../../supabase/functions/_shared/money/rebalance';
import type { MoneySnapshot } from '../../data/money/contract';
import type { InvestmentLeg, InvestmentPlan, InvestmentPlanBasis } from '../../data/money/investment-report';
import { makeMoneyCommand } from '../../data/money/value';
import { isFlagOn } from '../../flags';
import { isNative } from '../../platform/native';
import { Button, Sheet } from '../../ui/v7/components';
import { MoneyField as Field } from './MoneyField';
import { Amount, MoneyEmpty, MoneyError, MoneyLink, MoneyRow, MoneySection, ShowAmounts, useMoneyPrivacy } from './components';
import { fifoForInstrument } from './Harvest';
import { useMoneyAction } from './actions';
import { formText, SelectField } from './forms';
import { moneyDate, parseRupees } from './format';

const names: Record<InvestmentPlan['kind'], string> = { rebalance: 'Rebalance plan', harvest_gain: 'Gain harvesting plan', harvest_loss: 'Loss harvesting plan', deploy: 'New-money allocation' };
const assetNames = { equity: 'Equity', debt: 'Debt', gold: 'Gold', cash: 'Cash' };
const validSymbol = /^[A-Z0-9][A-Z0-9&.-]{0,29}$/;
const isOrder = (leg: InvestmentLeg): leg is Extract<InvestmentLeg, { symbol: string }> => 'symbol' in leg;
const allowedLimit = 20_000_000;

export function InvestmentPlanList({ snapshot }: { snapshot: MoneySnapshot }) {
  const plans = snapshot.investPlans ?? [];
  return <div className="money-stack">{plans.length ? <MoneySection title="Investment plans"><div className="v7-card money-list">
    {plans.slice(0, 35).map(plan => <MoneyRow key={plan.id} title={names[plan.kind] ?? 'Investment plan'} leading={<SlidersHorizontal/>} meta={`${plan.status} · ${moneyDate(plan.createdAt)}`} to={`/money/invest/plans/${plan.id}`}/>)}
  </div></MoneySection> : <MoneyEmpty title="No investment plans" action={<MoneyLink to="/money/invest/rebalance">See allocation</MoneyLink>}>Draft an allocation in Rebalance and review it here.</MoneyEmpty>}
  </div>;
}

export function DraftKitePlan({ snapshot }: { snapshot: MoneySnapshot }) {
  const [rows, setRows] = useState([1]);
  const [preview, setPreview] = useState<{ legs: Extract<InvestmentLeg, { symbol: string }>[]; basis: InvestmentPlanBasis } | null>(null);
  const next = useRef(2);
  const action = useMoneyAction(), navigate = useNavigate();
  const { hidden } = useMoneyPrivacy();
  const report = useQuery({ queryKey: ['money', snapshot.mode === 'live' ? authOwner() : 'demo', 'invest-report', undefined, undefined, undefined],
    queryFn: () => getMoneyApi().investReport(), retry: false });
  const calculatedOn = snapshot.asOf.slice(0, 10);
  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const values = new FormData(event.currentTarget);
    action.setError(null);
    const drafts = rows.map(id => ({
      symbol: formText(values, `symbol-${id}`).toUpperCase(),
      exchange: formText(values, `exchange-${id}`), side: formText(values, `side-${id}`),
      quantity: Number(formText(values, `quantity-${id}`)), priceMinor: parseRupees(formText(values, `price-${id}`)),
      chargesMinor: parseRupees(formText(values, `charges-${id}`)), exitLoadMinor: parseRupees(formText(values, `load-${id}`)),
    }));
    if (drafts.some(leg => !validSymbol.test(leg.symbol) || !['NSE', 'BSE'].includes(leg.exchange) || !['BUY', 'SELL'].includes(leg.side) ||
      !Number.isSafeInteger(leg.quantity) || leg.quantity < 1 || leg.quantity > 1_000_000 || leg.priceMinor == null || leg.priceMinor < 1 ||
      leg.chargesMinor == null || leg.chargesMinor < 0 || (leg.side === 'SELL' && (leg.exitLoadMinor == null || leg.exitLoadMinor < 0)))) {
      action.setError('Enter a symbol, exchange, quantity, limit price and quoted charges for each order. Record any exit load on sell orders.'); return;
    }
    if (new Set(drafts.map(leg => `${leg.exchange}:${leg.symbol}`)).size !== drafts.length) {
      action.setError('Combine duplicate orders for the same symbol and exchange.'); return;
    }
    const total = drafts.reduce((sum, leg) => sum + leg.quantity * leg.priceMinor! + leg.chargesMinor! + (leg.exitLoadMinor ?? 0), 0);
    if (!Number.isSafeInteger(total) || total > allowedLimit) { action.setError('The basket exceeds the ₹2,00,000 handoff cap.'); return; }
    const legs = drafts.map(row => ({ symbol: row.symbol, exchange: row.exchange as 'NSE' | 'BSE', side: row.side as 'BUY' | 'SELL',
      quantity: row.quantity, priceMinor: row.priceMinor! }));
    const evidence = report.data, standaloneProjections = drafts.map((row, index) => {
      const chargesMinor = row.chargesMinor!, exitLoadMinor = row.side === 'SELL' ? row.exitLoadMinor! : 0;
      const missing = { estimatedGainMinor: null, estimatedTaxMinor: null, chargesMinor, exitLoadMinor, source: 'Charges you entered' };
      if (!evidence || row.side !== 'SELL') return missing;
      const matches = evidence.instruments?.filter(item => item.symbol === row.symbol && item.exchange === row.exchange && item.grade === 'confirmed');
      if (matches?.length !== 1) return missing;
      const instrument = matches[0], holding = snapshot.holdings.find(item => item.id === instrument.holdingId);
      if (!holding) return missing;
      try {
        const lots = fifoForInstrument(evidence, holding, instrument);
        if (!lots) return missing;
        const sale = disposeFifo(lots, { account: holding.accountId, instrument: holding.instrumentId, units: row.quantity,
          saleOn: calculatedOn, priceMinorPerUnit: legs[index].priceMinor, deductibleFeeMinor: exitLoadMinor, nonDeductibleFeeMinor: chargesMinor });
        if (!sale) return missing;
        // Use no unverified exemption or losses in the tax figure.
        const estimate = estimateCapitalTax([sale], { priorQualifiedLongGainMinor: applicableTaxRule('equity_stt', calculatedOn)?.exemptionMinor });
        return { ...missing, estimatedGainMinor: sale.estimatedGainMinor, estimatedTaxMinor: estimate?.totalMinor ?? null,
          source: sale.sold[0]?.rule?.source ?? 'Reconciled FIFO lots' };
      } catch { return missing; }
    });
    setPreview({ legs, basis: { calculatedOn, legs: standaloneProjections } });
  }
  async function save() {
    if (!preview || hidden || preview.basis.calculatedOn !== snapshot.asOf.slice(0, 10)) return;
    const command = makeMoneyCommand('invest_plans', 'create', { kind: 'rebalance', ...preview });
    const result = await action.doCommand(command, { label: 'Investment plan ready for review' });
    if (result) navigate(`/money/invest/plans/${command.target.id}`, { replace: true });
  }
  return <form className="v7-card money-form" onSubmit={review} onChange={() => { if (preview) setPreview(null); }}>
    <p>Enter the limit orders you want to review. Saving this plan sends it to Inbox.</p>
    {rows.map((id, index) => <fieldset className="money-form" key={id}><legend>Order {index + 1}</legend>
      <div className="money-form-columns"><Field label="Exchange symbol" name={`symbol-${id}`} maxLength={30} autoCapitalize="characters" spellCheck={false} required/>
        <SelectField label="Exchange" name={`exchange-${id}`} defaultValue="NSE"><option value="NSE">NSE</option><option value="BSE">BSE</option></SelectField>
        <SelectField label="Direction" name={`side-${id}`} defaultValue="BUY"><option value="BUY">Buy</option><option value="SELL">Sell</option></SelectField></div>
      <div className="money-form-columns"><Field label="Quantity" name={`quantity-${id}`} type="number" min={1} max={1_000_000} required/>
        <Field label="Limit price (₹)" name={`price-${id}`} inputMode="decimal" required/></div>
      <div className="money-form-columns"><Field label="Quoted charges (₹)" name={`charges-${id}`} inputMode="decimal" required/>
        <Field label="Exit load on sales (₹)" name={`load-${id}`} inputMode="decimal" optional/></div>
      {rows.length > 1 && <Button variant="ghost" onClick={() => { setPreview(null); setRows(previous => previous.filter(row => row !== id)); }}>Remove order {index + 1}</Button>}
    </fieldset>)}
    <Button disabled={rows.length >= 20} onClick={() => { setPreview(null); const id = next.current++; setRows(previous => [...previous, id]); }}><Plus size={16} aria-hidden="true"/> Add order</Button>
    {action.error && <MoneyError>{action.error}</MoneyError>}
    <Button type="submit">Review per-order estimates</Button>
    {preview && <div className="money-stack"><PlanBasis legs={preview.legs} basis={preview.basis}/>
      {hidden && <ShowAmounts/>}<Button variant="primary" disabled={hidden} loading={action.busy} onClick={() => void save()}>Propose orders</Button></div>}
    {snapshot.mode === 'demo' && <p className="money-meta">A live brokerage connection is required for a Kite handoff.</p>}
  </form>;
}

function PlanBasis({ legs, basis, rebuyOn }: { legs: InvestmentLeg[]; basis: InvestmentPlanBasis; rebuyOn?: string | null }) {
  const { hidden } = useMoneyPrivacy();
  return <div className="money-list">{basis.legs.map((row, index) => {
    const leg = legs[index];
    if (!leg || !isOrder(leg)) return null;
    return <MoneyRow key={index} title={`${leg.side === 'SELL' ? 'Sell' : 'Buy'} ${hidden ? 'holding' : leg.symbol}`}
      meta={<>Charges <Amount minor={row.chargesMinor} detail/>{leg.side === 'SELL' && <> · Exit load <Amount minor={row.exitLoadMinor} detail/>
        {row.estimatedGainMinor == null ? ' · FIFO tax basis missing' : <> · FIFO gain <Amount minor={row.estimatedGainMinor} detail signed/></>}</>}</>}
      trailing={leg.side === 'SELL' && <span>Estimated tax <Amount minor={row.estimatedTaxMinor}/></span>}/>;
  })}
    {rebuyOn && <MoneyRow title="Separate rebuy review" meta={`${moneyDate(rebuyOn)} · ${basis.calendarSource ?? 'Calendar assumption'}`}
      trailing={<Amount minor={basis.estimatedRebuyChargeMinor}/>}/>}
    {!hidden && <p className="money-meta">Estimated on {moneyDate(basis.calculatedOn)}. Brokerage, exit loads and tax can change before a trade settles.</p>}
  </div>;
}

export function InvestmentPlanDetail({ snapshot, id }: { snapshot: MoneySnapshot; id: string }) {
  const action = useMoneyAction();
  const { hidden } = useMoneyPrivacy();
  const [confirming, setConfirming] = useState(false);
  const plan = snapshot.investPlans?.find(row => row.id === id);
  if (!plan) return <MoneyEmpty title="Investment plan unavailable" action={<MoneyLink to="/money/invest/plans">See plans</MoneyLink>}/>;
  const valid = plan.watermark === snapshot.watermark;
  const orders = plan.legs.length > 0 && plan.legs.every(isOrder);
  const basketReady = isFlagOn('moneyExecute') && isNative() && snapshot.mode === 'live' && orders && valid && plan.status === 'accepted';
  async function accept() {
    if (!plan || !valid || hidden) return;
    const result = await action.doCommand(makeMoneyCommand('invest_plans', 'accept', {}, plan.id, plan.version), { label: 'Investment plan accepted' });
    if (result) setConfirming(false);
  }
  return <div className="money-stack"><div className="v7-card money-between"><p className="money-meta">{plan.status} · {moneyDate(plan.createdAt)}</p><ShowAmounts/></div>
    <MoneySection title={names[plan.kind] ?? 'Investment plan'}><div className="v7-card money-list">
      {plan.legs.map((leg, index) => isOrder(leg) ? <MoneyRow key={index} title={`${leg.side === 'BUY' ? 'Buy' : 'Sell'} ${hidden ? 'holding' : leg.symbol}`} meta={<>{leg.exchange}{!hidden && ` · ${leg.quantity} shares`} · Limit <Amount minor={leg.priceMinor} detail/></>}
        trailing={<Amount minor={leg.quantity * leg.priceMinor}/>}/> : <MoneyRow key={index} title={assetNames[leg.assetClass]} trailing={<Amount minor={leg.amountMinor}/>}/>)}
    </div></MoneySection>
    {plan.basis && <MoneySection title="Order estimates"><div className="v7-card"><PlanBasis legs={plan.legs} basis={plan.basis} rebuyOn={plan.scheduledRebuyOn}/></div></MoneySection>}
    {!valid && <MoneyError>Money or investment figures changed. Build a new plan using the latest values.</MoneyError>}
    {plan.status === 'proposed' && <Button variant="primary" disabled={!valid || hidden} onClick={() => { action.setError(null); setConfirming(true); }}>Accept investment plan</Button>}
    {plan.status === 'accepted' && <p className="v7-card money-meta money-wrap"><Check size={16} aria-hidden="true"/> Accepted for your records</p>}
    {basketReady && <MoneyLink to={`/money/invest/plans/${plan.id}/basket`}>Prepare Kite basket</MoneyLink>}
    <MoneyLink to="/money/invest/plans">See all plans</MoneyLink>
    {confirming && <Sheet open title="Accept this plan?" onClose={() => { if (!action.busy) setConfirming(false); }} className="money-sheet" surfaceRole="S5">
      <div className="money-stack"><p>Lemma records the plan you reviewed. Any order goes through a separate review in Kite.</p>
        {action.error && <MoneyError>{action.error}</MoneyError>}
        <div className="money-actions"><Button onClick={() => setConfirming(false)}>Back</Button><Button variant="primary" loading={action.busy} onClick={() => void accept()}>Accept plan</Button></div>
      </div>
    </Sheet>}
  </div>;
}
