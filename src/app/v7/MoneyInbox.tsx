import { useState } from 'react';
import { Link } from 'react-router';
import { getMoneyApi } from '../../data/money/api';
import type { MoneyProposal, MoneySnapshot } from '../../data/money/contract';
import { useMoneySnapshot, useRefreshMoney } from '../../data/money/queries';
import { makeMoneyCommand } from '../../data/money/value';
import { Button } from '../../ui/v7/components';
import { isFlagOn } from '../../flags';
import { useMoneyLocked } from '../../features/money/appLock';
import { MoneyLink } from '../../features/money/components';
import { useMoneyReviewQueue } from '../../features/money/ReviewQueue';

/** Separate Money rows share the Inbox surface, without granting the study approval path access. */
export default function MoneyInbox() {
  return isFlagOn('v8Look') ? <MoneyReviewLink/> : <LegacyMoneyInbox/>;
}

function MoneyReviewLink() {
  const locked = useMoneyLocked();
  const query = useMoneySnapshot(!locked);
  if (locked || !query.data) return <section className="v7-card" aria-label="Money review"><MoneyLink to="/money/to-review">Money to review</MoneyLink></section>;
  return <MoneyReviewCount snapshot={query.data}/>;
}

function MoneyReviewCount({ snapshot }: { snapshot: MoneySnapshot }) {
  const { items, pending, error } = useMoneyReviewQueue(snapshot);
  return <section className="v7-card" aria-label="Money review">
    <MoneyLink to="/money/to-review">Money to review{!pending && !error && ` · ${items.length}`}</MoneyLink>
  </section>;
}

function LegacyMoneyInbox() {
  const locked = useMoneyLocked();
  const query = useMoneySnapshot(!locked), refresh = useRefreshMoney();
  const [busy, setBusy] = useState<string | null>(null), [error, setError] = useState('');
  if (locked) return <section className="v7-card" aria-label="Money proposals"><MoneyLink to="/money">Unlock Money to see proposals</MoneyLink></section>;
  const proposals = (query.data?.proposals ?? []).filter(row => row.status === 'pending');
  const plans = isFlagOn('moneyInvest') ? (query.data?.investPlans ?? []).filter(row => row.status === 'proposed') : [];
  async function decide(proposal: MoneyProposal, accept: boolean) {
    if (busy) return;
    setBusy(proposal.id); setError('');
    try {
      const receipt = await getMoneyApi().command(makeMoneyCommand('money_proposals', accept ? 'approve' : 'reject', {}, proposal.id, proposal.version));
      if (!['applied', 'replayed'].includes(receipt.status)) throw new Error(receipt.message ?? receipt.conflict?.message ?? 'The proposal changed. Refresh and review it again.');
      await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not record that decision.'); }
    finally { setBusy(null); }
  }
  return <section className="v7-card" aria-label="Money proposals">
    <h2>Money proposals</h2>
    {query.isPending && <p role="status">Checking money proposals…</p>}
    {query.isError && <p role="alert">Money proposals could not load. <Button variant="ghost" onClick={() => { void query.refetch(); }}>Try again</Button></p>}
    {query.data && !proposals.length && !plans.length && <p>No money proposals waiting.</p>}
    {error && <p role="alert">{error}</p>}
    <ul>{proposals.slice(0, 20).map(proposal => <li key={proposal.id}>
      <h3><Link to={`/money/proposals/${proposal.id}`}>{query.data?.settings.blurAmounts ? 'Review money proposal' : proposal.title}</Link></h3>
      {!query.data?.settings.blurAmounts && <><p>{proposal.reason}</p><ul>{proposal.effects.map((effect, i) => <li key={i}>{effect}</li>)}</ul></>}
      <p>Approval records the proposed changes. Payment handoffs need a separate confirmation.</p>
      <Button disabled={busy !== null} onClick={() => { void decide(proposal, false); }}>Reject</Button>
      <Link className="v7-button v7-secondary" to={`/money/proposals/${proposal.id}`}>Review changes</Link>
    </li>)}</ul>
    {!!plans.length && <ul>{plans.slice(0, 20).map(plan => <li key={plan.id}>
      <h3><Link to={`/money/invest/plans/${plan.id}`}>Review investment plan</Link></h3>
      <p>Review the allocation, evidence and costs before accepting this plan.</p>
      <Link className="v7-button v7-secondary" to={`/money/invest/plans/${plan.id}`}>Review plan</Link>
    </li>)}</ul>}
  </section>;
}
