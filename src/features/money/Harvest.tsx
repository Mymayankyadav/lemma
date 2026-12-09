import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { isFlagOn } from '../../flags';
import { disposeFifo, estimateCapitalTax, harvestEquityGain, nextTradingDay, rankTaxLossCandidates, type FifoLot } from '../../../supabase/functions/_shared/money/rebalance';
import type { Holding, MoneySnapshot } from '../../data/money/contract';
import type { InvestmentInstrument, InvestmentPlanBasis, InvestmentReport } from '../../data/money/investment-report';
import { civilDate, makeMoneyCommand } from '../../data/money/value';
import { Button, Segmented } from '../../ui/v7/components';
import { MoneyField as Field } from './MoneyField';
import { Amount, Grade, MoneyError, MoneyRow, MoneySection, PrivateText, ShowAmounts, useMoneyPrivacy } from './components';
import { useMoneyAction } from './actions';
import { formText, SelectField } from './forms';
import { moneyDate, parseRupees } from './format';

type Estimate = {
  kind: 'harvest_gain' | 'harvest_loss'; instrument: InvestmentInstrument; quantity: number; priceMinor: number;
  gainMinor: number; offsetMinor: number | null; proceedsMinor: number; rebuyOn: string; basis: InvestmentPlanBasis;
};

export function fifoForInstrument(report: InvestmentReport, holding: Holding, instrument: InvestmentInstrument): FifoLot[] | null {
  if (!report.complete || !instrument.taxClass || holding.costKnown === false || holding.grade === 'missing') return null;
  const rows = report.lots.filter(row => row.holdingId === holding.id && Number(row.unitsRemaining) > 0);
  const lots = rows.map(row => ({ id: row.id, account: holding.accountId, instrument: holding.instrumentId, acquiredOn: row.acquiredOn,
    units: Number(row.unitsRemaining), costMinor: row.costMinor, taxClass: instrument.taxClass!, lockedUntil: holding.lockedUntil ?? undefined }));
  const reconciled = lots.reduce((sum, row) => sum + row.units, 0);
  return lots.length && Math.abs(reconciled - Number(holding.units)) < 1e-8 && lots.every(row => Number.isFinite(row.units) && row.units > 0) ? lots : null;
}

function exchangePrice(report: InvestmentReport, holding: Holding, on: string) {
  const quote = report.prices.filter(row => row.instrumentId === holding.instrumentId && row.source === 'exchange' && row.on <= on)
    .sort((a, b) => b.on.localeCompare(a.on))[0];
  // Indian exchange order previews use cash prices in rupees, without symbol inference.
  if (!quote || Date.parse(on) - Date.parse(quote.on) > 4 * 86_400_000) return null;
  return parseRupees(quote.price.replace(/(\.\d{2})0+$/, '$1'));
}

export function TaxHarvest({ snapshot, report, roomMinor }: { snapshot: MoneySnapshot; report: InvestmentReport; roomMinor?: number | null }) {
  const navigate = useNavigate(), action = useMoneyAction();
  const { hidden } = useMoneyPrivacy();
  const [mode, setMode] = useState('Gains');
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const saleOn = snapshot.asOf.slice(0, 10);
  const verified = (report.instruments ?? []).flatMap(instrument => {
    const holding = snapshot.holdings.find(row => row.id === instrument.holdingId);
    if (!holding || (holding.kind !== 'stock' && holding.kind !== 'etf') || instrument.taxClass !== 'equity_stt' || instrument.grade !== 'confirmed') return [];
    try {
      const lots = fifoForInstrument(report, holding, instrument), priceMinor = exchangePrice(report, holding, saleOn);
      return lots && priceMinor ? [{ holding, instrument, lots, priceMinor }] : [];
    } catch { return []; }
  });

  function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setEstimate(null); action.setError(null);
    const fields = new FormData(event.currentTarget);
    const item = verified.find(value => value.holding.id === formText(fields, 'holdingId'));
    const feesMinor = parseRupees(formText(fields, 'sell')), rebuyFeesMinor = parseRupees(formText(fields, 'rebuy'));
    const selectedRoom = mode === 'Gains' ? parseRupees(formText(fields, 'room')) : null;
    if (!item || feesMinor == null || feesMinor < 0 || rebuyFeesMinor == null || rebuyFeesMinor < 0 || fields.get('calendarChecked') !== 'on' ||
      (mode === 'Gains' && (selectedRoom == null || selectedRoom <= 0 || (roomMinor != null && selectedRoom > roomMinor)))) {
      action.setError('Enter documented charges, eligible gains or losses, and confirm the exchange calendar.'); return;
    }
    try {
      const holidays = new Set(formText(fields, 'holidays').split(',').map(day => day.trim()).filter(Boolean).map(civilDate));
      const rebuyOn = nextTradingDay(saleOn, holidays);
      const common = { account: item.holding.accountId, instrument: item.holding.instrumentId, saleOn, priceMinorPerUnit: item.priceMinor };
      const harvest = mode === 'Gains' ? harvestEquityGain(item.lots, { ...common, roomMinor: selectedRoom!, exchangeTraded: true, holidays }) : null;
      const quantity = mode === 'Gains' ? harvest?.quantity : Number(formText(fields, 'quantity'));
      if (!Number.isSafeInteger(quantity) || !quantity || quantity <= 0) { action.setError('No eligible whole shares fit this review. Check cost lots or exemption room.'); return; }
      const sale = disposeFifo(item.lots, { ...common, units: quantity, nonDeductibleFeeMinor: feesMinor });
      if (!sale || sale.estimatedGainMinor == null || (mode === 'Gains' ? sale.estimatedGainMinor <= 0 : sale.estimatedGainMinor >= 0)) {
        action.setError('Complete FIFO costs and eligible lots are needed for this draft.'); return;
      }
      const offset = mode === 'Losses' ? rankTaxLossCandidates([sale], {
        shortMinor: Math.max(0, parseRupees(formText(fields, 'shortGains')) ?? 0), longMinor: Math.max(0, parseRupees(formText(fields, 'longGains')) ?? 0),
      })[0]?.offsetsMinor ?? 0 : null;
      const leg = { estimatedGainMinor: sale.estimatedGainMinor, estimatedTaxMinor: mode === 'Gains' ? estimateCapitalTax([sale], {
        priorQualifiedLongGainMinor: Math.max(0, (sale.sold[0]?.rule?.exemptionMinor ?? 0) - selectedRoom!),
      })?.totalMinor ?? null : null, chargesMinor: feesMinor, exitLoadMinor: 0,
      source: sale.sold[0]?.rule?.source ?? 'Reconciled FIFO lots' };
      setEstimate({ kind: mode === 'Gains' ? 'harvest_gain' : 'harvest_loss', instrument: item.instrument, quantity, priceMinor: item.priceMinor,
        gainMinor: sale.estimatedGainMinor, offsetMinor: offset, proceedsMinor: sale.proceedsMinor, rebuyOn,
        basis: { calculatedOn: saleOn, legs: [leg], estimatedRebuyChargeMinor: rebuyFeesMinor, calendarSource: 'Exchange calendar you reviewed' } });
    } catch { action.setError('Check the sale evidence and enter any exchange closures as YYYY-MM-DD.'); }
  }

  async function propose() {
    if (!estimate || hidden) return;
    const { kind, instrument, priceMinor, quantity, rebuyOn, basis } = estimate;
    const command = makeMoneyCommand('invest_plans', 'create', { kind, scheduledRebuyOn: rebuyOn, basis,
      legs: [{ symbol: instrument.symbol, exchange: instrument.exchange, side: 'SELL', quantity, priceMinor }] });
    if (await action.doCommand(command, { label: 'Harvesting plan ready for review' })) navigate(`/money/invest/plans/${command.target.id}`);
  }

  return <MoneySection title="Draft a harvesting plan">
    {!verified.length ? <div className="v7-card money-list"><MoneyRow title="Harvesting needs eligible exchange holdings"
      meta="A recent exchange price, eligible tax classification and reconciled FIFO lots are needed."/></div> :
      <form className="v7-card money-form" onSubmit={preview} onChange={() => { if (estimate) setEstimate(null); }}>
        <Segmented label="Harvesting type" value={mode} options={['Gains', 'Losses']} onChange={value => { setMode(value); setEstimate(null); }}/>
        <SelectField label="Holding" name="holdingId" required><option value="">Choose holding</option>
          {verified.map((item, index) => <option key={item.holding.id} value={item.holding.id}>{hidden ? `Holding ${index + 1}` : `${item.instrument.symbol} · ${item.instrument.exchange}`}</option>)}</SelectField>
        {mode === 'Gains' ? <Field name="room" key={String(hidden)} label="Verified remaining exemption (₹)" inputMode="decimal" required defaultValue={!hidden && roomMinor ? String(roomMinor / 100) : ''}/>
          : <><Field name="quantity" label="Shares to sell" type="number" min={1} max={1_000_000} required/>
            <div className="money-form-columns"><Field name="shortGains" label="Short-term gains available to offset (₹)" inputMode="decimal" required/>
              <Field name="longGains" label="Long-term gains available to offset (₹)" inputMode="decimal" required/></div></>}
        <div className="money-form-columns"><Field name="sell" label="Quoted sale charges (₹)" inputMode="decimal" required/>
          <Field name="rebuy" label="Estimated rebuy charges (₹)" inputMode="decimal" required/></div>
        <Field name="holidays" label="Upcoming exchange closures" placeholder="YYYY-MM-DD, YYYY-MM-DD" maxLength={120} optional/>
        <label className="money-check"><input name="calendarChecked" type="checkbox" required/> I checked the exchange calendar and included other holdings in the tax assumptions</label>
        <Button type="submit">{isFlagOn('v8Look') ? 'Review harvesting' : 'Preview harvesting'}</Button>
      </form>}
    {estimate && <div className="v7-card money-form"><div className="money-list">
      <MoneyRow title={hidden ? 'Sell holding' : `Sell ${estimate.instrument.symbol}`}
        meta={hidden ? 'FIFO estimate' : `${estimate.quantity} shares · FIFO estimate`} trailing={<Amount minor={estimate.proceedsMinor}/>}/>
      <MoneyRow title="Estimated realised gain or loss" trailing={<Amount minor={estimate.gainMinor} signed/>}/>
      {estimate.offsetMinor != null && <MoneyRow title="Estimated gains eligible to offset" trailing={<Amount minor={estimate.offsetMinor}/>}/>}
      <MoneyRow title="Estimated sale and rebuy charges" trailing={<Amount minor={estimate.basis.legs[0].chargesMinor + (estimate.basis.estimatedRebuyChargeMinor ?? 0)}/>}/>
      <MoneyRow title="Earliest separate rebuy review" meta={`${moneyDate(estimate.rebuyOn)} · Exchange dates you checked`} trailing={<Grade grade="estimated"/>}/>
    </div><p className="money-meta">Your holdings stay out of the market between settled trades, and the rebuy price can move. The draft contains the sale only.</p>
      {hidden && <ShowAmounts/>}<Button variant="primary" disabled={hidden} loading={action.busy} onClick={() => void propose()}>Propose harvesting plan</Button>
    </div>}
    {action.error && <MoneyError>{action.error}</MoneyError>}
  </MoneySection>;
}
