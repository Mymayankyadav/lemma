import { Ellipsis, FileUp, Inbox, Landmark, Link2, Search, Settings, Smartphone } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { DetailHeader, openSearch } from '../../app/v7/PageHeaders';
import { authGeneration, onAccountChange } from '../../data/authBoundary';
import { getMode } from '../../data/mode';
import type { MoneySnapshot } from '../../data/money/contract';
import { useMoneySnapshot } from '../../data/money/queries';
import { isFlagOn } from '../../flags';
import { unlockMoney } from '../../platform/money';
import { isNative } from '../../platform/native';
import { Button, Field, IconButton, Sheet } from '../../ui/v7/components';
import { AccountDetail, AccountEditor, Accounts } from './Accounts';
import { Bills, Budgets, Rules } from './Commitments';
import { MoneyAsOf, MoneyEmpty, MoneyError, MoneyLink, MoneyLoading, MoneyPrivacyProvider, MoneyRow, MoneyTabs } from './components';
import { Connections, MoneyProposalDetail } from './Connections';
import { AskMoney, DecisionDetail, Decisions, Wishlist } from './Decisions';
import { Payees, PaymentHandoff } from './Execution';
import { ExecutionDetail, ExecutionHistory } from './ExecutionHistory';
import { Experiments } from './Experiments';
import { Forecast } from './Forecast';
import { ImportDetail, Imports } from './Imports';
import { Goals, HoldingDetail, HoldingEditor, LookThrough, Portfolio, Rebalance, Tax } from './Invest';
import { InvestmentImport } from './InvestmentImport';
import { DraftKitePlan, InvestmentPlanDetail, InvestmentPlanList } from './InvestmentPlans';
import { KiteSync } from './KiteSync';
import { KiteBasket } from './KiteBasket';
import { Overview } from './Overview';
import { Receipt } from './Receipt';
import { hasMoneyWebPin, unlockMoneyWeb } from './appLock';
import { moneyDeviceLock, MoneySettingsPage } from './Settings';
import { MoneyShareChoice } from './ShareChoice';
import { Entries, EntryDetail, LogSpend, MoneyReview } from './Spend';
import { ShoppingList, Supplies, SupplyAdd, SupplyDetail } from './Supplies';
import './money.css';

const spendTabs = [
  { to: '/money/spend', label: 'Entries' }, { to: '/money/review', label: 'Review' },
  { to: '/money/budgets', label: 'Budgets' }, { to: '/money/bills', label: 'Bills' }, { to: '/money/forecast', label: 'Forecast' },
];
const investTabs = [{ to: '/money/invest', label: 'Portfolio' }, { to: '/money/invest/look', label: 'Look-through' },
  { to: '/money/invest/goals', label: 'Goals' }, { to: '/money/invest/rebalance', label: 'Rebalance' }, { to: '/money/invest/tax', label: 'Tax' }];
const supplyTabs = [{ to: '/money/supplies', label: 'By area' }, { to: '/money/supplies/list', label: 'Shopping list' }, { to: '/money/supplies/use-first', label: 'Use first' }];
const decisionTabs = [{ to: '/money/decisions', label: 'Journal' }, { to: '/money/wishlist', label: 'Wishlist' }, { to: '/money/experiments', label: 'Experiments' }];

function MissingView({ back = '/money', message = 'This Money view is unavailable.' }: { back?: string; message?: string }) {
  return <MoneyEmpty title={message} action={<MoneyLink to={back}>Back to Money</MoneyLink>}/>;
}

function MoneyFrame({ title, view, back = '/money', children, snapshot }: { title: string; view: string; back?: string; children: ReactNode; snapshot?: MoneySnapshot }) {
  const [more, setMore] = useState(false);
  const chat = isFlagOn('moneyChat');
  const pending = chat ? snapshot?.proposals.filter(proposal => proposal.status === 'pending').length ?? 0 : 0;
  return <main id="main-content" className="v7-page money-page" data-view={view}>
    <DetailHeader title={title} back={back} action={<>
      <button type="button" aria-label="Search" title="Search" aria-haspopup="dialog" data-v7-search-opener="" onClick={openSearch}><Search aria-hidden="true"/></button>
      <Link to="/proposals" aria-label={`Inbox${pending ? `, ${pending} Money proposals` : ''}`} title="Inbox"><Inbox aria-hidden="true"/>{pending > 0 && <span className="v7-count-badge" aria-hidden="true">{pending}</span>}</Link>
      <IconButton label="Money options" aria-haspopup="dialog" onClick={() => setMore(true)}><Ellipsis aria-hidden="true"/></IconButton>
    </>}/>
    <h1 className="v7-sr-only" tabIndex={-1}>{title}</h1>
    {children}
    {more && <Sheet open title="Money options" onClose={() => setMore(false)} className="money-sheet">
      <div className="v7-card money-list" onClick={event => { if ((event.target as HTMLElement).closest('a')) setMore(false); }}>
        <MoneyRow title="Accounts" leading={<Landmark/>} to="/money/accounts"/>
        <MoneyRow title="Import" leading={<FileUp/>} to="/money/import"/>
        <MoneyRow title="Attach receipt" leading={<FileUp/>} to="/money/receipt"/>
        <MoneyRow title="Money settings" leading={<Settings/>} to="/money/settings"/>
        {chat && <MoneyRow title="Chat connections" leading={<Link2/>} to="/money/connections"/>}
        {isFlagOn('moneyExecute') && snapshot?.mode === 'live' && <MoneyRow title="Handoff history" leading={<Smartphone/>} to="/money/executions"/>}
        {isFlagOn('moneyExecute') && isNative() && snapshot?.mode === 'live' && <MoneyRow title="Saved payees" leading={<Smartphone/>} to="/money/payees"/>}
      </div>
    </Sheet>}
  </main>;
}

const aliases: Record<string, string> = { '/money/spend/forecast': '/money/forecast', '/money/spend/bills': '/money/bills',
  '/money/spend/review': '/money/review', '/money/spend/envelopes': '/money/budgets', '/money/spend/rules': '/money/rules', '/money/imports': '/money/import' };

function MoneyRoute({ snapshot, path }: { snapshot: MoneySnapshot; path: string }) {
  const navigate = useNavigate();
  const invest = isFlagOn('moneyInvest'), supplies = isFlagOn('moneySupplies'), chat = isFlagOn('moneyChat');
  const execute = isFlagOn('moneyExecute') && isNative() && snapshot.mode === 'live';
  const tabs = [{ to: '/money', label: 'Overview' }, { to: '/money/spend', label: 'Spend' },
    ...(invest ? [{ to: '/money/invest', label: 'Invest' }] : []), ...(supplies ? [{ to: '/money/supplies', label: 'Supplies' }] : []),
    { to: '/money/decisions', label: 'Decisions' }];
  const hub = (current: string) => <MoneyTabs label="Money" links={tabs} current={current}/>;

  if (path === '/money' || path === '/money/ask') return <MoneyFrame title="Money" view="overview" back="/" snapshot={snapshot}>{hub('/money')}
    <MoneyAsOf value={snapshot.asOf} saved={snapshot.mode === 'live' && !navigator.onLine}/>
    <Overview snapshot={snapshot} invest={invest} supplies={supplies} proposals={chat}/>
    {path === '/money/ask' && <AskMoney snapshot={snapshot} onClose={() => navigate('/money', { replace: true })}/>}
  </MoneyFrame>;
  if (path === '/money/accounts') return <MoneyFrame title="Accounts" view="accounts" snapshot={snapshot}><Accounts snapshot={snapshot}/></MoneyFrame>;
  if (path === '/money/accounts/new') return <MoneyFrame title="Add account" view="accounts" back="/money/accounts" snapshot={snapshot}><AccountEditor snapshot={snapshot}/></MoneyFrame>;
  if (path.startsWith('/money/accounts/')) {
    const account = snapshot.accounts.find(row => row.id === path.slice('/money/accounts/'.length));
    return <MoneyFrame title="Account" view="account" back="/money/accounts" snapshot={snapshot}>
      {account ? <AccountDetail key={account.id} account={account} snapshot={snapshot}/> : <MissingView back="/money/accounts" message="Account unavailable"/>}
    </MoneyFrame>;
  }
  const spendViews = { '/money/spend': Entries, '/money/review': MoneyReview, '/money/budgets': Budgets, '/money/bills': Bills, '/money/forecast': Forecast };
  const SpendView = spendViews[path as keyof typeof spendViews];
  if (SpendView) return <MoneyFrame title="Spend" view={path.slice('/money/'.length)} snapshot={snapshot}>{hub('/money/spend')}
    <MoneyTabs label="Spend" links={spendTabs} current={path}/><SpendView snapshot={snapshot}/>
  </MoneyFrame>;
  if (path === '/money/rules') return <MoneyFrame title="Money rules" view="rules" back="/money/budgets" snapshot={snapshot}><Rules snapshot={snapshot}/></MoneyFrame>;
  if (path === '/money/log') return <MoneyFrame title="Log spend" view="log" back="/money/spend" snapshot={snapshot}><LogSpend snapshot={snapshot}/></MoneyFrame>;
  const entry = /^\/money\/spend\/e\/([^/]+)(\/replace)?$/.exec(path);
  if (entry) return <MoneyFrame title={entry[2] ? 'Replace entry' : 'Entry'} view="entry" back="/money/spend" snapshot={snapshot}><EntryDetail key={path} snapshot={snapshot} id={entry[1]} replace={Boolean(entry[2])}/></MoneyFrame>;
  if (path === '/money/settings') return <MoneyFrame title="Money settings" view="settings" snapshot={snapshot}><MoneySettingsPage snapshot={snapshot}/></MoneyFrame>;
  if (path === '/money/import') return <MoneyFrame title="Import" view="import" snapshot={snapshot}><Imports snapshot={snapshot}/></MoneyFrame>;
  if (path === '/money/receipt') return <MoneyFrame title="Receipt" view="receipt" back="/money/spend" snapshot={snapshot}><Receipt snapshot={snapshot} useSupplies={supplies}/></MoneyFrame>;
  if (path.startsWith('/money/import/')) return <MoneyFrame title="Statement proof" view="import" back="/money/import" snapshot={snapshot}><ImportDetail key={path} snapshot={snapshot} id={path.slice('/money/import/'.length)}/></MoneyFrame>;
  if (decisionTabs.some(tab => tab.to === path)) return <MoneyFrame title="Decisions" view="decisions" snapshot={snapshot}>{hub('/money/decisions')}
    <MoneyTabs label="Decisions" links={decisionTabs} current={path}/>{path === '/money/wishlist' ? <Wishlist snapshot={snapshot}/> : path === '/money/experiments' ? <Experiments snapshot={snapshot}/> : <Decisions snapshot={snapshot}/>}
  </MoneyFrame>;
  const proof = /^\/money\/d\/([^/]+)(\/pay)?$/.exec(path);
  if (proof && (!proof[2] || execute)) return <MoneyFrame title={proof[2] ? 'UPI handoff' : 'Decision'} view="decision" back="/money/decisions" snapshot={snapshot}>
    {proof[2] ? <PaymentHandoff key={path} snapshot={snapshot} id={proof[1]}/> : <DecisionDetail key={path} snapshot={snapshot} id={proof[1]}/>}
  </MoneyFrame>;
  if (supplies && path === '/money/supplies/add') return <MoneyFrame title="Track a supply" view="supply" back="/money/supplies" snapshot={snapshot}><SupplyAdd snapshot={snapshot}/></MoneyFrame>;
  if (supplies && supplyTabs.some(tab => tab.to === path)) return <MoneyFrame title="Supplies" view="supplies" snapshot={snapshot}>{hub('/money/supplies')}
    <MoneyTabs label="Supplies" links={supplyTabs} current={path}/>{path === '/money/supplies/list' ? <ShoppingList snapshot={snapshot}/> : <Supplies key={path} snapshot={snapshot} useFirst={path === '/money/supplies/use-first'}/>}
  </MoneyFrame>;
  if (supplies && path.startsWith('/money/supplies/')) return <MoneyFrame title="Supply" view="supply" back="/money/supplies" snapshot={snapshot}>
    <SupplyDetail key={path} snapshot={snapshot} id={path.slice('/money/supplies/'.length)}/>
  </MoneyFrame>;
  const investViews = { '/money/invest': Portfolio, '/money/invest/look': LookThrough, '/money/invest/goals': Goals, '/money/invest/rebalance': Rebalance, '/money/invest/tax': Tax };
  const InvestView = investViews[path as keyof typeof investViews];
  if (invest && InvestView) return <MoneyFrame title="Invest" view="invest" snapshot={snapshot}>{hub('/money/invest')}
    <MoneyTabs label="Invest" links={investTabs} current={path}/><InvestView snapshot={snapshot}/>
  </MoneyFrame>;
  if (invest && path === '/money/invest/add') return <MoneyFrame title="Add holding" view="holding" back="/money/invest" snapshot={snapshot}><HoldingEditor snapshot={snapshot}/></MoneyFrame>;
  if (invest && path === '/money/invest/import') return <MoneyFrame title="Import investments" view="invest-import" back="/money/invest" snapshot={snapshot}><InvestmentImport snapshot={snapshot}/></MoneyFrame>;
  if (invest && path === '/money/invest/kite') return <MoneyFrame title="Sync Kite" view="invest-kite" back="/money/invest" snapshot={snapshot}><KiteSync snapshot={snapshot}/></MoneyFrame>;
  if (invest && path === '/money/invest/plans') return <MoneyFrame title="Investment plans" view="invest-plans" back="/money/invest/rebalance" snapshot={snapshot}><InvestmentPlanList snapshot={snapshot}/></MoneyFrame>;
  if (invest && path === '/money/invest/plans/new') return <MoneyFrame title="Draft Kite orders" view="invest-plan" back="/money/invest/rebalance" snapshot={snapshot}><DraftKitePlan snapshot={snapshot}/></MoneyFrame>;
  const investPlan = /^\/money\/invest\/plans\/([^/]+)(\/basket)?$/.exec(path);
  if (invest && investPlan && (!investPlan[2] || execute)) return <MoneyFrame title={investPlan[2] ? 'Kite basket' : 'Investment plan'} view="invest-plan" back="/money/invest/plans" snapshot={snapshot}>
    {investPlan[2] ? <KiteBasket key={path} snapshot={snapshot} id={investPlan[1]}/> : <InvestmentPlanDetail key={path} snapshot={snapshot} id={investPlan[1]}/>}
  </MoneyFrame>;
  if (invest && path.startsWith('/money/invest/h/')) return <MoneyFrame title="Holding" view="holding" back="/money/invest" snapshot={snapshot}>
    <HoldingDetail key={path} snapshot={snapshot} id={path.slice('/money/invest/h/'.length)}/>
  </MoneyFrame>;
  if (invest && path.startsWith('/money/invest/goals/')) return <MoneyFrame title="Goal" view="goal" back="/money/invest/goals" snapshot={snapshot}>
    <Goals key={path} snapshot={snapshot} id={path.slice('/money/invest/goals/'.length)}/>
  </MoneyFrame>;
  if (chat && path === '/money/connections') return <MoneyFrame title="Chat connections" view="connections" snapshot={snapshot}><Connections snapshot={snapshot}/></MoneyFrame>;
  const proposal = /^\/money\/(?:proposals|inbox)\/([^/]+)$/.exec(path);
  if (chat && proposal) return <MoneyFrame title="Money proposal" view="proposal" back="/proposals" snapshot={snapshot}><MoneyProposalDetail key={path} snapshot={snapshot} id={proposal[1]}/></MoneyFrame>;
  const execution = /^\/money\/executions(?:\/([^/]+))?$/.exec(path);
  if (isFlagOn('moneyExecute') && snapshot.mode === 'live' && execution) return <MoneyFrame title={execution[1] ? 'Handoff' : 'Handoff history'} view="execution"
    back={execution[1] ? '/money/executions' : '/money'} snapshot={snapshot}>
    {execution[1] ? <ExecutionDetail key={path} snapshot={snapshot} id={execution[1]}/> : <ExecutionHistory snapshot={snapshot}/>}
  </MoneyFrame>;
  if (execute && path === '/money/payees') return <MoneyFrame title="Saved payees" view="payees" snapshot={snapshot}><Payees snapshot={snapshot}/></MoneyFrame>;
  return <MoneyFrame title="Money" view="unavailable" snapshot={snapshot}><MissingView/></MoneyFrame>;
}

export default function MoneyPage() {
  const { pathname, key } = useLocation();
  const enabled = isFlagOn('money');
  const [ownerGeneration, setOwnerGeneration] = useState(authGeneration);
  const [locked, setLocked] = useState(() => getMode() === 'live' && (moneyDeviceLock() || !isNative() && hasMoneyWebPin()));
  const [opening, setOpening] = useState(false), [unlockFailed, setUnlockFailed] = useState(false);
  const backgroundedAt = useRef<number | null>(null);
  useEffect(() => onAccountChange(() => {
    setOwnerGeneration(authGeneration());
    setLocked(getMode() === 'live' && (moneyDeviceLock() || !isNative() && hasMoneyWebPin()));
    setOpening(false);
    setUnlockFailed(false);
    backgroundedAt.current = null;
  }), []);
  useEffect(() => {
    function visibility() {
      if (getMode() !== 'live' || !(isNative() ? moneyDeviceLock() : hasMoneyWebPin())) return;
      if (document.visibilityState === 'hidden') backgroundedAt.current = Date.now();
      else if (backgroundedAt.current !== null) {
        const elapsed = Date.now() - backgroundedAt.current;
        backgroundedAt.current = null;
        if (elapsed >= 120_000) { setLocked(true); setUnlockFailed(false); }
      }
    }
    document.addEventListener('visibilitychange', visibility);
    return () => document.removeEventListener('visibilitychange', visibility);
  }, []);
  const query = useMoneySnapshot(enabled && !locked);
  const cleaned = pathname.replace(/\/$/, ''), path = aliases[cleaned] ?? cleaned;
  const viewKey = `${ownerGeneration}/${key}`;
  async function openMoney(confirm: () => Promise<boolean>) {
    if (opening) return;
    const generation = authGeneration(), current = () => generation === authGeneration();
    setOpening(true); setUnlockFailed(false);
    try {
      const approved = await confirm();
      if (!current()) return;
      if (approved) setLocked(false); else setUnlockFailed(true);
    } catch { if (current()) setUnlockFailed(true); }
    finally { if (current()) setOpening(false); }
  }
  if (!enabled) return null;
  if (locked) return <MoneyFrame title="Money" view="locked" back="/">
    {isNative() ? <MoneyEmpty title="Money is locked" action={<Button variant="primary" loading={opening}
      onClick={() => { void openMoney(async () => { await unlockMoney(); return true; }); }}>Unlock Money</Button>}>Use your Android screen lock to continue.</MoneyEmpty> :
      <form className="v7-card money-form" onSubmit={event => {
        event.preventDefault();
        if (opening) return;
        const pin = String(new FormData(event.currentTarget).get('pin') ?? '');
        event.currentTarget.reset();
        void openMoney(() => unlockMoneyWeb(pin));
      }}>
        <h2>Money is locked</h2><Field name="pin" label="Money PIN" type="password" inputMode="numeric" autoComplete="current-password" required minLength={6} maxLength={12}/>
        <Button type="submit" variant="primary" loading={opening}>Unlock Money</Button>
      </form>}
    {unlockFailed && <MoneyError>{isNative() ? 'Device confirmation was cancelled or unavailable.' : 'Check your PIN. If there were several attempts, wait before trying again.'}</MoneyError>}
  </MoneyFrame>;
  if (path === '/money/share') return <MoneyPrivacyProvider key={viewKey} blur={query.data?.settings.blurAmounts !== false}>
    <MoneyFrame title="Shared file" view="share" back="/money"><MoneyShareChoice/></MoneyFrame>
  </MoneyPrivacyProvider>;
  if (!query.data) return <MoneyFrame title="Money" view="loading" back="/">
    {query.isPending ? <MoneyLoading/> : <MoneyError retry={() => void query.refetch()}>Could not open Money. Check your connection and try again.</MoneyError>}
  </MoneyFrame>;
  return <MoneyPrivacyProvider key={viewKey} blur={query.data.settings.blurAmounts !== false}><MoneyRoute snapshot={query.data} path={path}/></MoneyPrivacyProvider>;
}
