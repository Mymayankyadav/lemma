import { ExternalLink, Shield, TrendingDown, TrendingUp } from 'lucide-react';
import { Fragment, useEffect, useRef, useState } from 'react';
import { buildKiteBasket, type AcceptedBrokerLeg } from '../../../supabase/functions/_shared/money/execution';
import { getMoneyApi } from '../../data/money';
import type { MoneyReceipt, MoneySnapshot, ProofCard } from '../../data/money/contract';
import type { InvestmentLeg } from '../../data/money/investment-report';
import { moneySessionKey } from '../../data/money/session';
import { makeMoneyCommand } from '../../data/money/value';
import { isFlagOn } from '../../flags';
import { unlockMoney } from '../../platform/money';
import { Button } from '../../ui/v7/components';
import { useOnline } from '../../ui/v7/savedCopy';
import { ListRow } from '../../ui/v8';
import { Amount, MoneyEmpty, MoneyError, MoneyLink, MoneyLoading, MoneyRow, PrivateText, ShowAmounts, useMoneyPrivacy } from './components';
import { useMoneyAction } from './actions';
import { DecisionProof } from './Decisions';
import { DecisionVerdictBanner } from './DecisionVerdictBanner';
import { basketVerdict } from './decisionVerdict';
import { MoneyTaskAction } from './forms';
import { handoffId, handoffUnlockMs, RecordedHandoff, UnknownHandoff, useHandoffSession, useHandoffStatus } from './handoffStatus';
import { CheckPrice, usePriceCheckAvailable } from './PriceCheck';

function safeOrders(output: MoneyReceipt['result'], approved: Extract<InvestmentLeg, { symbol: string }>[]): AcceptedBrokerLeg[] | null {
  if (output?.channel !== 'kite_basket' || !Array.isArray(output.orders) || output.orders.length !== approved.length) return null;
  const orders: AcceptedBrokerLeg[] = [];
  for (const [index, raw] of output.orders.entries()) {
    const row = raw as { tradingsymbol?: unknown; exchange?: unknown; transaction_type?: unknown; quantity?: unknown; price?: unknown; order_type?: unknown; product?: unknown };
    const leg = approved[index];
    if (!row || row.tradingsymbol !== leg.symbol || row.exchange !== leg.exchange || row.transaction_type !== leg.side || row.quantity !== leg.quantity ||
      typeof row.price !== 'number' || !Number.isFinite(row.price) || Math.round(row.price * 100) !== leg.priceMinor || row.order_type !== 'LIMIT' || row.product !== 'CNC') return null;
    orders.push({ symbol: leg.symbol, exchange: leg.exchange, side: leg.side, units: leg.quantity, priceMinor: leg.priceMinor });
  }
  return orders;
}

export function KiteBasket(props: { snapshot: MoneySnapshot; id: string }) {
  const sessionKey = useHandoffSession();
  return <BoundKiteBasket key={sessionKey} sessionKey={sessionKey} {...props}/>;
}

function BoundKiteBasket({ snapshot, id, sessionKey }: { snapshot: MoneySnapshot; id: string; sessionKey: string | null }) {
  const canCheckPrice = usePriceCheckAvailable();
  const action = useMoneyAction(), online = useOnline();
  const { hidden } = useMoneyPrivacy();
  const v8 = isFlagOn('v8Look');
  const [checkedProof, setProof] = useState<ProofCard | null>(null), [busy, setBusy] = useState(false);
  const [approved, setApproved] = useState(false);
  const [basket, setBasket] = useState<(ReturnType<typeof buildKiteBasket> & { expiresAt: number; id: string }) | null>(null);
  const [checking, setChecking] = useState(false), [error, setError] = useState('');
  const [submittedId, setSubmittedId] = useState<string | null>(null);
  const pending = useRef(false);
  const submitted = useRef(false), mounted = useRef(false);
  const plan = snapshot.investPlans?.find(row => row.id === id);
  const lookup = snapshot.mode === 'live' && handoffId.test(id) ? { planId: id } : null;
  const read = useHandoffStatus(sessionKey, lookup, online);
  const status = read.data, prepared = status?.status === 'prepared' ? status : null;
  const proof = status ? (checkedProof?.id === status.decisionId ? checkedProof :
    snapshot.decisions.find(row => row.id === status.decisionId)) : checkedProof;
  const ready = read.isSuccess && !read.isFetching && !checking;
  const legs = plan?.legs.filter((leg): leg is Extract<InvestmentLeg, { symbol: string }> => 'symbol' in leg) ?? [];
  const eligible = plan?.status === 'accepted' && plan.watermark === snapshot.watermark && legs.length > 0 && legs.length <= 20 && legs.length === plan.legs.length;
  const eligibleProof = proof && proof.kind === 'rebalance' && proof.verdict === 'buy' && proof.watermark === snapshot.watermark &&
    Date.parse(proof.expiresAt) > Date.now() && proof.options.some(option => option.key === 'buy' && option.feasible) && proof.rules.every(rule => !rule.hard || rule.passed);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!basket) return;
    const timeout = window.setTimeout(() => setBasket(null), Math.max(0, basket.expiresAt - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [basket]);

  const current = () => mounted.current && sessionKey !== null && sessionKey === moneySessionKey();
  async function checkStatus(preparedRequest = false) {
    if (!current()) return;
    setChecking(true);
    const next = await read.refetch();
    if (current() && next.isSuccess) {
      setChecking(false);
      if (next.data?.handedOffAt || preparedRequest && next.data?.status === 'prepared') action.setError(null);
    }
  }
  async function run(work: () => Promise<void>) {
    if (pending.current || !eligible || hidden || !online || !plan || !ready || !current()) return;
    pending.current = true; setBusy(true); setError(''); action.setError(null);
    try { await work(); }
    catch { if (current()) setError('Could not prepare the Kite handoff. Check the accepted plan, device confirmation and broker connection.'); }
    finally { pending.current = false; setBusy(false); }
  }
  async function checkPlan() {
    if (status) return;
    await run(async () => {
      const result = await getMoneyApi().kitePlanDecision(id);
      if (current()) setProof(result);
    });
  }
  async function prepare() {
    if (!proof || !eligibleProof || status) return;
    await run(async () => {
      if (!approved && proof.status !== 'chosen') {
        const chosen = await action.doCommand(makeMoneyCommand('money_decisions', 'choose', { chosenKey: 'buy' }, proof.id, proof.version));
        if (!chosen || !current()) return;
        setApproved(true);
      }
      const command = makeMoneyCommand('money_executions', 'prepare', { decisionId: proof.id, channel: 'kite_basket', planId: id });
      const saved = await action.doCommand(command);
      if (!saved) await checkStatus(true);
    });
  }
  async function handoff() {
    if (!prepared?.expiresAt || !eligibleProof || !proof || submitted.current) return;
    const expiresAt = Math.min(Date.parse(proof.expiresAt), Date.parse(prepared.expiresAt));
    if (!(Date.now() < expiresAt)) { void checkStatus(); return; }
    await run(async () => {
      const publicKey = await getMoneyApi().kitePublicKey();
      if (!current()) return;
      await unlockMoney();
      if (!current()) return;
      if (!(Date.now() < expiresAt)) { await checkStatus(); return; }
      const launchExpiresAt = Math.min(expiresAt, Date.now() + handoffUnlockMs);
      const handed = await action.doCommand(makeMoneyCommand('money_executions', 'handoff', {}, prepared.id, prepared.version));
      if (!current()) return;
      const approvedOrders = handed?.status === 'applied' ? safeOrders(handed.result, legs) : null;
      const reference = handed?.result?.reference;
      if (!approvedOrders || typeof reference !== 'string' || !/^LM[A-F0-9]{14}$/.test(reference) || !(Date.now() < launchExpiresAt)) {
        await checkStatus();
        return;
      }
      try {
        const model = buildKiteBasket({ orders: approvedOrders, publicKey, reference });
        setBasket({ ...model, expiresAt: launchExpiresAt, id: prepared.id });
      } catch { await checkStatus(); }
    });
  }
  if (status && !basket && !submittedId && !busy && (status.handedOffAt || !eligible || !eligibleProof)) return <RecordedHandoff execution={status} provider="Kite"/>;
  if (lookup && !basket && !submittedId && !busy && (read.isError || checking || (!online && !status)))
    return <UnknownHandoff online={online} retry={() => void checkStatus()}/>;
  if (lookup && read.isPending) return <MoneyLoading/>;
  if (!eligible) return v8 ? <div className="money-stack">
    <DecisionVerdictBanner value={basketVerdict(false)} priceSlot="kite-basket"/>
    <MoneyLink to="/money/invest/plans">See investment plans</MoneyLink>
  </div> : <MoneyEmpty title="A current accepted order plan is required" action={<MoneyLink to="/money/invest/plans">See investment plans</MoneyLink>}>Review the symbols, quantities and limit prices in a new plan before opening Kite.</MoneyEmpty>;
  const currentProof = proof && proof.watermark === snapshot.watermark && Date.parse(proof.expiresAt) > Date.now() ? proof : null;
  const grossMinor = legs.reduce((sum, leg) => sum + leg.priceMinor * leg.quantity, 0);
  const cashRequired = currentProof?.options.find(option => option.key === 'buy')?.amountMinor;
  const nextStep = basket || submittedId ? <div className="v7-card money-stack">
      <p>Review and confirm each order on Kite’s own screen.</p>
      {!hidden && basket && sessionKey === moneySessionKey() && <form method="post" action={basket.target} target="_blank" rel="noopener noreferrer" onSubmit={event => {
        if (submitted.current || !current() || !online) { event.preventDefault(); return; }
        if (!eligibleProof || !(Date.now() < basket.expiresAt)) {
          event.preventDefault();
          setBasket(null);
          void checkStatus();
          return;
        }
        submitted.current = true;
        setSubmittedId(basket.id);
      }}>
        <input type="hidden" name="api_key" value={basket.fields.api_key}/><input type="hidden" name="data" value={basket.fields.data}/>
        <Button variant="primary" type="submit" disabled={!online || Boolean(submittedId)}>Open Kite review <ExternalLink size={16} aria-hidden="true"/></Button>
      </form>}
      {submittedId && <><p className="money-meta">Follow the review in Kite. Lemma waits for independently matched broker evidence.</p>
        <MoneyLink to={`/money/executions/${submittedId}`}>See handoff status</MoneyLink></>}
    </div> : prepared ? <Button variant="primary" loading={busy || action.busy} disabled={hidden || !online || !eligibleProof || !ready} onClick={() => void handoff()}>Confirm on this device</Button>
      : proof && eligibleProof ? <Button variant="primary" loading={busy || action.busy} disabled={hidden || !online || !ready || Boolean(status)} onClick={() => void prepare()}>Prepare the approved basket</Button>
      : <Button variant="primary" loading={busy || action.busy} disabled={hidden || !online || !ready || Boolean(status)} onClick={() => void checkPlan()}>{proof ? 'Check again' : 'Check affordability and orders'}</Button>;
  return <div className="money-stack"><ShowAmounts/>
    {v8 ? <>
      <DecisionVerdictBanner value={basketVerdict(eligible, currentProof)} priceSlot="kite-basket"/>
      <section className="v7-card money-list" aria-label="Basket items">
        {legs.map((leg, index) => <Fragment key={`${leg.exchange}:${leg.symbol}:${index}`}>
          <ListRow leading={leg.side === 'BUY' ? <TrendingUp/> : <TrendingDown/>}
            title={<PrivateText>{hidden ? 'Holding' : leg.symbol}</PrivateText>}
            subtitle={<>{leg.side === 'BUY' ? 'Buy' : 'Sell'} · {leg.exchange}{!hidden && ` · ${leg.quantity} ${leg.quantity === 1 ? 'unit' : 'units'}`} · Limit <Amount minor={leg.priceMinor}/></>}
            value={<Amount minor={leg.quantity * leg.priceMinor}/>}/>
          {canCheckPrice && !hidden && <div className="money-basket-price-action">
            <CheckPrice holdingSymbol={leg.symbol} mode={snapshot.mode}/>
          </div>}
        </Fragment>)}
        <p className="money-verdict-basket-total"><span>{cashRequired == null ? 'Gross order value' : 'Cash required'} · {legs.length} {legs.length === 1 ? 'order' : 'orders'}</span>
          <Amount minor={cashRequired ?? grossMinor}/></p>
      </section>
    </> : <div className="v7-card money-list"><MoneyRow leading={<Shield/>} title={`${legs.length} ${legs.length === 1 ? 'limit order' : 'limit orders'}`}
      meta="Provider review uses exactly the accepted order details" trailing={<Amount minor={grossMinor}/>}/>
      {canCheckPrice && !hidden && legs.map((leg, index) => <MoneyRow key={`${leg.symbol}-${index}`} title={leg.symbol}
        trailing={<CheckPrice holdingSymbol={leg.symbol} mode={snapshot.mode}/>}/>)}
    </div>}
    {proof && <div className="v7-card"><DecisionProof proof={proof} snapshot={snapshot} showVerdict={!v8}/></div>}
    {!v8 && nextStep}
    {(error || action.error) && <MoneyError>{error || action.error}</MoneyError>}
    {v8 && <MoneyTaskAction>{nextStep}</MoneyTaskAction>}
    <MoneyLink to={`/money/invest/plans/${id}`}>Back to investment plan</MoneyLink>
  </div>;
}
