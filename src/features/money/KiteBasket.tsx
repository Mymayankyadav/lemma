import { ExternalLink, Shield } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { buildKiteBasket, type AcceptedBrokerLeg } from '../../../supabase/functions/_shared/money/execution';
import { authGeneration, onAccountChange } from '../../data/authBoundary';
import { getMoneyApi } from '../../data/money';
import type { MoneyReceipt, MoneySnapshot, ProofCard } from '../../data/money/contract';
import type { InvestmentLeg } from '../../data/money/investment-report';
import { makeMoneyCommand } from '../../data/money/value';
import { unlockMoney } from '../../platform/money';
import { Button } from '../../ui/v7/components';
import { useOnline } from '../../ui/v7/savedCopy';
import { Amount, MoneyEmpty, MoneyError, MoneyLink, MoneyLoading, MoneyRow, ShowAmounts, useMoneyPrivacy } from './components';
import { useMoneyAction } from './actions';
import { DecisionProof } from './Decisions';
import { handoffId, handoffUnlockMs, RecordedHandoff, UnknownHandoff, useHandoffStatus } from './handoffStatus';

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

export function KiteBasket({ snapshot, id }: { snapshot: MoneySnapshot; id: string }) {
  const action = useMoneyAction(), online = useOnline();
  const { hidden } = useMoneyPrivacy();
  const [checkedProof, setProof] = useState<ProofCard | null>(null), [busy, setBusy] = useState(false);
  const [approved, setApproved] = useState(false);
  const [basket, setBasket] = useState<(ReturnType<typeof buildKiteBasket> & { generation: number; expiresAt: number; id: string }) | null>(null);
  const [checking, setChecking] = useState(false), [error, setError] = useState('');
  const [submittedId, setSubmittedId] = useState<string | null>(null);
  const pending = useRef(false);
  const submitted = useRef(false), mounted = useRef(false);
  const plan = snapshot.investPlans?.find(row => row.id === id);
  const read = useHandoffStatus(snapshot.mode === 'live' && handoffId.test(id) ? { planId: id } : null, online);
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
    const unsubscribe = onAccountChange(() => {
      setBasket(null); setProof(null); setApproved(false); setSubmittedId(null); setChecking(false); setError('');
      submitted.current = false;
    });
    return () => { mounted.current = false; unsubscribe(); };
  }, []);
  useEffect(() => {
    if (!basket) return;
    const timeout = window.setTimeout(() => setBasket(null), Math.max(0, basket.expiresAt - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [basket]);

  function currentRequest() {
    const generation = authGeneration();
    return () => mounted.current && generation === authGeneration();
  }
  async function checkStatus(current = currentRequest(), preparedRequest = false) {
    setChecking(true);
    const next = await read.refetch();
    if (current() && next.isSuccess) {
      setChecking(false);
      if (next.data?.handedOffAt || preparedRequest && next.data?.status === 'prepared') action.setError(null);
    }
  }
  async function run(work: (stillCurrent: () => boolean) => Promise<void>) {
    if (pending.current || !eligible || hidden || !online || !plan || !ready) return;
    pending.current = true; setBusy(true); setError(''); action.setError(null);
    const current = currentRequest();
    try { await work(current); }
    catch { if (current()) setError('Could not prepare the Kite handoff. Check the accepted plan, device confirmation and broker connection.'); }
    finally { pending.current = false; setBusy(false); }
  }
  async function checkPlan() {
    if (status) return;
    await run(async current => {
      const result = await getMoneyApi().kitePlanDecision(id);
      if (current()) setProof(result);
    });
  }
  async function prepare() {
    if (!proof || !eligibleProof || status) return;
    await run(async current => {
      if (!approved && proof.status !== 'chosen') {
        const chosen = await action.doCommand(makeMoneyCommand('money_decisions', 'choose', { chosenKey: 'buy' }, proof.id, proof.version));
        if (!chosen || !current()) return;
        setApproved(true);
      }
      const command = makeMoneyCommand('money_executions', 'prepare', { decisionId: proof.id, channel: 'kite_basket', planId: id });
      const saved = await action.doCommand(command);
      if (!saved && current()) await checkStatus(current, true);
    });
  }
  async function handoff() {
    if (!prepared?.expiresAt || !eligibleProof || !proof || submitted.current) return;
    const expiresAt = Math.min(Date.parse(proof.expiresAt), Date.parse(prepared.expiresAt));
    if (!(Date.now() < expiresAt)) { void checkStatus(); return; }
    await run(async current => {
      const publicKey = await getMoneyApi().kitePublicKey();
      if (!current()) return;
      await unlockMoney();
      if (!current()) return;
      if (!(Date.now() < expiresAt)) { await checkStatus(current); return; }
      const launchExpiresAt = Math.min(expiresAt, Date.now() + handoffUnlockMs);
      const handed = await action.doCommand(makeMoneyCommand('money_executions', 'handoff', {}, prepared.id, prepared.version));
      if (!current()) return;
      const approvedOrders = handed?.status === 'applied' ? safeOrders(handed.result, legs) : null;
      const reference = handed?.result?.reference;
      if (!approvedOrders || typeof reference !== 'string' || !/^LM[A-F0-9]{14}$/.test(reference) || !(Date.now() < launchExpiresAt)) {
        await checkStatus(current);
        return;
      }
      try {
        const model = buildKiteBasket({ orders: approvedOrders, publicKey, reference });
        setBasket({ ...model, generation: authGeneration(), expiresAt: launchExpiresAt, id: prepared.id });
      } catch { await checkStatus(current); }
    });
  }
  if (status && !basket && !submittedId && !busy && (status.handedOffAt || !eligible || !eligibleProof)) return <RecordedHandoff execution={status} provider="Kite"/>;
  if (handoffId.test(id) && !basket && !submittedId && !busy && (read.isError || checking || (!online && !status)))
    return <UnknownHandoff online={online} retry={() => void checkStatus()}/>;
  if (!eligible) return <MoneyEmpty title="A current accepted order plan is required" action={<MoneyLink to="/money/invest/plans">See investment plans</MoneyLink>}>Review the symbols, quantities and limit prices in a new plan before opening Kite.</MoneyEmpty>;
  if (read.isPending) return <MoneyLoading/>;
  return <div className="money-stack"><ShowAmounts/>
    <div className="v7-card money-list"><MoneyRow leading={<Shield/>} title={`${legs.length} ${legs.length === 1 ? 'limit order' : 'limit orders'}`}
      meta="Provider review uses exactly the accepted order details" trailing={<Amount minor={legs.reduce((sum, leg) => sum + leg.priceMinor * leg.quantity, 0)}/>}/></div>
    {proof && <div className="v7-card"><DecisionProof proof={proof} snapshot={snapshot}/></div>}
    {basket || submittedId ? <div className="v7-card money-stack">
      <p>Review and confirm each order on Kite’s own screen.</p>
      {!hidden && basket && basket.generation === authGeneration() && <form method="post" action={basket.target} target="_blank" rel="noopener noreferrer" onSubmit={event => {
        if (submitted.current || authGeneration() !== basket.generation || !online) { event.preventDefault(); return; }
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
      : <Button variant="primary" loading={busy || action.busy} disabled={hidden || !online || !ready || Boolean(status)} onClick={() => void checkPlan()}>{proof ? 'Check again' : 'Check affordability and orders'}</Button>}
    {(error || action.error) && <MoneyError>{error || action.error}</MoneyError>}
    <MoneyLink to={`/money/invest/plans/${id}`}>Back to investment plan</MoneyLink>
  </div>;
}
