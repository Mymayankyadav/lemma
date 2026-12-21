import { ChevronRight, Ellipsis, Eye, EyeOff, FileUp, Inbox, Landmark, Link2, Search, Settings, Smartphone } from 'lucide-react';
import { Children, isValidElement, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { DetailHeader, openSearch } from '../../app/v7/PageHeaders';
import { authGeneration, onAccountChange } from '../../data/authBoundary';
import type { MoneySnapshot } from '../../data/money/contract';
import { useMoneySnapshot } from '../../data/money/queries';
import { isFlagOn } from '../../flags';
import { unlockMoney } from '../../platform/money';
import { isNative } from '../../platform/native';
import { Button, Field, IconButton, Sheet } from '../../ui/v7/components';
import { AppBar, SnackbarProvider, type AppBarAction, type MenuAction } from '../../ui/v8';
import { AccountDetail, AccountEditor, Accounts } from './Accounts';
import { Bills, Budgets, Rules } from './Commitments';
import { MoneyAsOf, MoneyEmpty, MoneyError, MoneyLink, MoneyLoading, MoneyPrivacyProvider, MoneyVisibility, MoneyRow, MoneySection, MoneyTabs, useMoneyPrivacy } from './components';
import { Connections, MoneyProposalDetail } from './Connections';
import { AskMoney, DecisionDetail, Decisions } from './Decisions';
import { DeviceIntakeCoverage } from './DeviceIntakeCoverage';
import { Payees, PaymentHandoff } from './Execution';
import { ExecutionDetail, ExecutionHistory } from './ExecutionHistory';
import { isMoneyTaskRoute } from './taskRoute';
import { Forecast } from './Forecast';
import { ImportDetail, Imports } from './Imports';
import { Goals, HoldingDetail, HoldingEditor, LookThrough, Portfolio, Rebalance, Tax } from './Invest';
import { InvestmentImport } from './InvestmentImport';
import { DraftKitePlan, InvestmentPlanDetail, InvestmentPlanList } from './InvestmentPlans';
import { KiteSync } from './KiteSync';
import { KiteBasket } from './KiteBasket';
import { Overview } from './Overview';
import { Receipt } from './Receipt';
import { confirmMoneyAccess, unlockMoneyWeb, useMoneyLocked } from './appLock';
import { MoneySettingsPage } from './Settings';
import { MoneyShareChoice } from './ShareChoice';
import { Entries, EntryDetail, LogSpend, MoneyReview } from './Spend';
import { ShoppingList, stockToUseFirst, Supplies, SupplyAdd, SupplyDetail } from './Supplies';
import { moneyViewDate } from './format';
import { evidenceOn } from '../../data/money/evidence';
import { ImageReview } from './evidence/Review';
import { Workspace } from './workspace/Workspace';
import { inventoryLabel } from './workspace/widgets';
import { AnswerOverview } from './AnswerOverview';
import { MoneyReviewQueue, useMoneyReviewQueue } from './ReviewQueue';
import { MoneySnackbarProvider } from './actions';
import { moneySheetReturnPath, v8MoneyRedirect } from './v8Routes';
import { V8Entries } from './V8Entries';
import './money.css';
import './v8Money.css';
import { v12On } from '../../ui/v12/flag';
import { V12Icon } from '../../ui/v12/icons';
import { PendingMoneyChanges } from './PendingMoneyChanges';
import { v12MoneyHeading } from './v12Headings';
import { SCENE_FOR, V12Art } from '../../ui/v12/Artwork';
export { moneyAreas } from './MoneyAreas';

const spendTabs = [
  { to: '/money/spend', label: 'Entries' }, { to: '/money/review', label: 'To check' },
  { to: '/money/budgets', label: 'Budgets' }, { to: '/money/bills', label: 'Bills' },
];
/** V12 (frames, Q9): the review view reads “To check”; its v8 route stays `/money/to-review`. */
const reviewLabel = () => v12On() ? 'To check' : 'To review';
const v8SpendTabs = () => spendTabs.map(tab => tab.to === '/money/review' ? { to: '/money/to-review', label: reviewLabel() } : tab);
const investTabs = [{ to: '/money/invest', label: 'Portfolio' }, { to: '/money/invest/look', label: 'What you own' },
  { to: '/money/invest/goals', label: 'Goals' }, { to: '/money/invest/rebalance', label: 'Rebalance' }, { to: '/money/invest/tax', label: 'Tax' }];
const supplyTabs = [{ to: '/money/supplies', label: 'By area' }, { to: '/money/supplies/list', label: 'Shopping list' }];
const useFirstStock = '/money/supplies/use-first';
const decisionPaths = ['/money/decisions', '/money/wishlist', '/money/experiments'];

function MoneyAnswer({ snapshot, invest, supplies, proposals }: { snapshot: MoneySnapshot; invest: boolean; supplies: boolean; proposals: boolean }) {
  const { items } = useMoneyReviewQueue(snapshot, true);
  return <AnswerOverview snapshot={snapshot} invest={invest} supplies={supplies} proposals={proposals} reviewCount={items.length}/>;
}

function MissingView({ back = '/money', message = 'This Money view is unavailable.' }: { back?: string; message?: string }) {
  return <MoneyEmpty title={message} action={<MoneyLink to={back}>Back to Money</MoneyLink>}/>;
}

/** V12 (frame money-unavailable): a way back into Money, and the Money tools beside it. */
function MoneyUnavailableV12() {
  const tools = [{ to: '/money/accounts', title: 'Accounts', sub: 'Balances and evidence', icon: <Landmark/> },
    { to: '/money/import', title: 'Imports', sub: 'Statements and receipts', icon: <FileUp/> },
    { to: '/proposals', title: 'Inbox', sub: 'Proposals and reviews', icon: <Inbox/> }];
  return <div className="v12-split v12-money-unavailable">
    <section className="v12-card v12-empty">
      <V12Art scene={SCENE_FOR.money} size="empty"/>
      <h2 className="v12-h2">Continue in Money</h2>
      <p className="v12-support">The address may have changed.</p>
      <div className="v12-actions-row v12-pair">
        <Link className="v12-btn v12-primary" to="/money">Open overview</Link>
        <Link className="v12-btn v12-secondary" to="/money/spend">Find an entry</Link>
      </div>
    </section>
    <section className="v12-section" aria-labelledby="money-tools-heading">
      <h2 id="money-tools-heading" className="v12-section-title">Money tools</h2>
      <ul className="v12-rows">{tools.map(tool => <li key={tool.to}><Link className="v12-row" to={tool.to}>
        <span className="v12-icon-tile v12-small v12-quiet" aria-hidden="true">{tool.icon}</span>
        <span className="v12-row-copy"><span className="v12-row-title">{tool.title}</span><span className="v12-row-sub">{tool.sub}</span></span>
        <span className="v12-row-end" aria-hidden="true"><ChevronRight/></span></Link></li>)}</ul>
    </section>
  </div>;
}

function MoneyFrame({ title, view, back = '/money', children, snapshot, onSearch }: { onSearch?: () => void; title: string; view: string; back?: string; children: ReactNode; snapshot?: MoneySnapshot }) {
  const [more, setMore] = useState(false);
  const chat = isFlagOn('moneyChat');
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { hidden, reveal, conceal } = useMoneyPrivacy();
  const v8 = isFlagOn('v8Look');
  const localEntriesSearch = v8 && Boolean(onSearch) && isFlagOn('universalSearch');
  const task = isMoneyTaskRoute(pathname);
  const showActions = Boolean(snapshot) && !task;
  const searchAction = { label: 'Search', icon: <Search/>, onClick: onSearch ?? openSearch,
    'data-money-search': localEntriesSearch ? undefined : '', 'data-v7-search-opener': onSearch ? undefined : '' };

  const moneyMenu = [
    { label: reviewLabel(), onClick: () => { void navigate('/money/to-review'); } },
    { label: 'Accounts', onClick: () => { void navigate('/money/accounts'); } },
    { label: 'Import', onClick: () => { void navigate('/money/import'); } },
    { label: 'Attach receipt', onClick: () => { void navigate('/money/receipt'); } },
    { label: 'Money settings', onClick: () => { void navigate('/money/settings'); } },
    ...(chat ? [{ label: 'Chat connections', onClick: () => { void navigate('/money/connections'); } }] : []),
    ...(isFlagOn('moneyExecute') && snapshot?.mode === 'live' ? [{ label: 'Handoff history', onClick: () => { void navigate('/money/executions'); } }] : []),
    ...(isFlagOn('moneyExecute') && isNative() && snapshot?.mode === 'live' ? [{ label: 'Saved payees', onClick: () => { void navigate('/money/payees'); } }] : []),
  ];

  useEffect(() => {
    if (!localEntriesSearch) return;
    // Entries has its own search button. Keep the shell shortcut scoped to Money.
    function openMoneyBar(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
      if (event.target instanceof HTMLElement && event.target.closest('input,textarea,select,[contenteditable],dialog')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      window.dispatchEvent(new CustomEvent('v7:search'));
    }
    window.addEventListener('keydown', openMoneyBar, true);
    return () => window.removeEventListener('keydown', openMoneyBar, true);
  }, [localEntriesSearch]);

  // V12: every Money frame carries Search and the Money menu ("Money options"), task pages included. The frames name the button
  // "Search Money"; it keeps the name "Search" that the Money specs select it by (OS-L53).
  if (v8 && v12On()) return <V12MoneyFrame title={title} back={back} view={view} snapshot={snapshot} search={searchAction}
    menu={view === 'budgets' ? [{ label: 'Money rules', onClick: () => { void navigate('/money/rules'); } }] : moneyMenu.filter(item => !['Accounts', reviewLabel()].includes(item.label)).map(item => item.label === 'Handoff history' ? { ...item, label: 'Handoffs' } : item.label === 'Money settings' && view === 'overview' ? { ...item, label: 'Settings' } : item)}>{children}</V12MoneyFrame>;
  return <main id="main-content" className={`v7-page money-page${v8 ? ' v8-money-page' : ''}`} data-view={view}>
    {v8 ? <AppBar title={title} onBack={() => { void navigate(back); }} actions={[
      ...(snapshot || view === 'share' ? [{ label: hidden ? 'Show amounts' : 'Hide amounts', icon: hidden ? <Eye/> : <EyeOff/>, onClick: hidden ? reveal : conceal }] : []),
      ...(showActions ? [searchAction] : []),
    ]} menu={showActions ? moneyMenu : undefined} menuLabel="Money options"/> : <DetailHeader title={title} back={back} action={<>
      {(snapshot || view === 'share') && <MoneyVisibility/>}
      {showActions && <>
        <button type="button" aria-label="Search" title={onSearch ? 'Search entries' : 'Search Money'} aria-haspopup="dialog"
          data-v7-search-opener="" data-money-search="" onClick={onSearch ?? openSearch}><Search aria-hidden="true"/></button>
        <IconButton label="Money options" aria-haspopup="dialog" onClick={() => setMore(true)}><Ellipsis aria-hidden="true"/></IconButton>
      </>}
    </>}/>}
    {!v8 && <h1 className="v7-sr-only" tabIndex={-1}>{title}</h1>}
    {v8 && snapshot && <PendingMoneyChanges snapshot={snapshot}/>}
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

/** OS-F10J: Money home belongs to Life; every area is a separate detail page. Legacy tab children are not rendered. */
function V12MoneyFrame({ title, back, view, snapshot, search, menu, children }: {
  title: string; back: string; view: string; snapshot?: MoneySnapshot; children: ReactNode;
  search?: AppBarAction; menu?: MenuAction[];
}) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { hidden, reveal, conceal } = useMoneyPrivacy();
  const home = view === 'overview';
  const canonical = home ? '/money' : view === 'decisions' ? '/money/decisions' : view === 'supplies' ? '/money/supplies' : pathname.replace(/\/$/, '');
  const original = v12MoneyHeading(canonical, view, snapshot);
  const heading = view === 'supplies' && original && isFlagOn('moneyWorkspace')
    ? { ...original, title: inventoryLabel } : original;
  const items = Children.toArray(children).filter(item => !(isValidElement(item) && item.type === MoneyTabs));
  const hide = !home && (snapshot || view === 'share') ? <button type="button" className="v12-hide-amounts" aria-pressed={hidden}
    aria-label={hidden ? 'Show amounts' : 'Hide amounts'} onClick={hidden ? reveal : conceal}>
    {!hidden && <V12Icon name="eye-off" size={16}/>}<span>{hidden ? 'Show' : 'Hide'}</span></button> : null;
  return <main id="main-content" className="v7-page money-page v8-money-page v12-money-page" data-view={view} data-v12-money={home ? 'home' : 'page'}>
    <AppBar tier="detail" title={title} eyebrow={home ? 'Life' : 'Money'}
      onBack={() => { void navigate(home ? '/life' : back); }} actions={search ? [search] : []} menu={menu} menuLabel="Money options"/>
    {(!heading || heading.hidden) && hide && <div className="v12-money-head">{hide}</div>}
    {heading && <header className="v12-money-heading">
      {heading.hidden ? <h2 className="v7-sr-only">{heading.title}</h2>
        : <div className="v12-money-title-row"><h2 className="v12-money-title">{heading.title}</h2>{hide}</div>}
      {heading.intro && <p>{heading.intro}</p>}
    </header>}
    {snapshot && <PendingMoneyChanges snapshot={snapshot}/>}
    {items}
  </main>;
}

const aliases: Record<string, string> = { '/money/spend/forecast': '/money/forecast', '/money/spend/bills': '/money/bills',
  '/money/spend/review': '/money/review', '/money/spend/envelopes': '/money/budgets', '/money/spend/rules': '/money/rules', '/money/imports': '/money/import' };

function MoneyRoute({ snapshot, path, entryState }: { snapshot: MoneySnapshot; path: string; entryState?: Parameters<typeof V8Entries>[0]['contextState'] }) {
  const { state } = useLocation();
  const navigate = useNavigate();
  const v8 = isFlagOn('v8Look');
  const backTo = typeof state?.backTo === 'string' && /^\/money(?:$|\/[a-z0-9/-]*$)/i.test(state.backTo) ? state.backTo : '/money';
  const [entrySearch, setEntrySearch] = useState(false);
  const invest = isFlagOn('moneyInvest'), supplies = isFlagOn('moneySupplies'), chat = isFlagOn('moneyChat');
  const execute = isFlagOn('moneyExecute') && isNative() && snapshot.mode === 'live';
  // The workspace is drawn in the V12 frame only; with that look off, the original overview and names stay.
  const workspace = isFlagOn('moneyWorkspace') && v12On();
  const stockLabel = workspace ? inventoryLabel : 'Stock';
  const tabs = [{ to: '/money', label: 'Overview' }, { to: '/money/spend', label: 'Spend' },
    ...(invest ? [{ to: '/money/invest', label: 'Invest' }] : []),
    { to: '/money/decisions', label: 'Decisions' },
    // V12: Stock is a Money section of its own (spec section 7, Money's three kinds of screen).
    ...(supplies && v12On() ? [{ to: '/money/supplies', label: stockLabel }] : [])];
  const hub = (current: string) => <MoneyTabs label="Money" links={tabs} current={current}/>;

  if ((v8 || workspace) && path === '/money/to-review') return <MoneyFrame title={reviewLabel()} view="review" back={v12On() ? "/money/spend" : "/money"} snapshot={snapshot}>{hub('/money/spend')}
    <MoneyTabs label="Spend" links={v8SpendTabs()} current={path}/>
    <MoneyReviewQueue snapshot={snapshot} initialId={typeof state?.reviewId === 'string' ? state.reviewId : undefined}/>
  </MoneyFrame>;

  if (path === '/money/ask') return <MoneyFrame title="Ask Lemma" view="ask" back={backTo} snapshot={snapshot}><AskMoney snapshot={snapshot}/></MoneyFrame>;
  if (workspace && path === '/money') return <Workspace snapshot={snapshot} reviewLabel={reviewLabel()} invest={invest} supplies={supplies}/>;
  // OS-L97 uses the existing locked Money frame and review destination.
  if (evidenceOn() && (path === '/money/evidence/payment' || path === '/money/evidence/balance')) {
    const purpose = path.endsWith('/payment') ? 'payment' : 'balance';
    return <MoneyFrame title={purpose === 'payment' ? 'Review payment' : 'Check balance'} view="evidence" back="/money/receipt" snapshot={snapshot}>
      <ImageReview key={purpose} snapshot={snapshot} purpose={purpose}/>
    </MoneyFrame>;
  }
  if (path === '/money') return <MoneyFrame title="Money" view="overview" back="/" snapshot={snapshot}>{hub('/money')}
    <MoneyAsOf value={snapshot.asOf} saved={snapshot.mode === 'live' && !navigator.onLine}/>
    <DeviceIntakeCoverage live={snapshot.mode === 'live'}/>
    {v8 ? <MoneyAnswer snapshot={snapshot} invest={invest} supplies={supplies} proposals={chat}/> : <Overview snapshot={snapshot} invest={invest} supplies={supplies} proposals={chat}/>}
  </MoneyFrame>;
  if (path === '/money/accounts') return <MoneyFrame title="Accounts" view="accounts" snapshot={snapshot}><Accounts snapshot={snapshot}/></MoneyFrame>;
  if (path === '/money/accounts/new') return <MoneyFrame title="Add account" view="accounts" back="/money/accounts" snapshot={snapshot}><AccountEditor snapshot={snapshot}/></MoneyFrame>;
  if (path.startsWith('/money/accounts/')) {
    const account = snapshot.accounts.find(row => row.id === path.slice('/money/accounts/'.length));
    return <MoneyFrame title="Account" view="account" back="/money/accounts" snapshot={snapshot}>
      {account ? <AccountDetail key={account.id} account={account} snapshot={snapshot}/> : <MissingView back="/money/accounts" message="Account unavailable"/>}
    </MoneyFrame>;
  }
  if (path === '/money/forecast') return <MoneyFrame title="Forecast" view="forecast" snapshot={snapshot}><Forecast snapshot={snapshot}/></MoneyFrame>;
  if (path === '/money/spend') return <MoneyFrame title={v8 && v12On() ? 'Spending' : v8 ? 'Entries' : 'Spend'} view="spend" snapshot={snapshot} onSearch={() => setEntrySearch(true)}>{hub('/money/spend')}
    <MoneyTabs label="Spend" links={v8 ? v8SpendTabs() : spendTabs} current={path}/>
    {v8 ? <V8Entries snapshot={snapshot} contextState={entryState} searchOpen={entrySearch} onCloseSearch={() => setEntrySearch(false)}/> :
      <Entries snapshot={snapshot} searchOpen={entrySearch} onCloseSearch={() => setEntrySearch(false)}/>}
  </MoneyFrame>;
  const spendViews = { '/money/review': MoneyReview, '/money/budgets': Budgets, '/money/bills': Bills };
  const SpendView = spendViews[path as keyof typeof spendViews];
  const spendTitle = v8 ? path === '/money/budgets' ? 'Budgets' : path === '/money/bills' ? 'Bills' : reviewLabel() : 'Spend';
  if (SpendView) return <MoneyFrame title={spendTitle} view={path.slice('/money/'.length)} snapshot={snapshot}>{hub('/money/spend')}
    <MoneyTabs label="Spend" links={v8 ? v8SpendTabs() : spendTabs} current={path}/><SpendView snapshot={snapshot}/>
  </MoneyFrame>;
  if (path === '/money/rules') return <MoneyFrame title="Money rules" view="rules" back="/money/budgets" snapshot={snapshot}><Rules snapshot={snapshot}/></MoneyFrame>;
  if (path === '/money/log') return <MoneyFrame title="Log money" view="log" back="/money/spend" snapshot={snapshot}><LogSpend snapshot={snapshot}/></MoneyFrame>;
  const entry = /^\/money\/spend\/e\/([^/]+)(\/replace)?$/.exec(path);
  if (entry) return <MoneyFrame title={entry[2] ? 'Replace entry' : 'Entry'} view="entry" back="/money/spend" snapshot={snapshot}><EntryDetail key={path} snapshot={snapshot} id={entry[1]} replace={Boolean(entry[2])}/></MoneyFrame>;
  if (path === '/money/settings') return <MoneyFrame title="Money settings" view="settings" snapshot={snapshot}><MoneySettingsPage snapshot={snapshot}/></MoneyFrame>;
  if (path === '/money/import') return <MoneyFrame title="Import" view="import" snapshot={snapshot}><Imports snapshot={snapshot}/></MoneyFrame>;
  if (path === '/money/receipt') return <MoneyFrame title="Receipt" view="receipt" back="/money/spend" snapshot={snapshot}><Receipt snapshot={snapshot} useSupplies={supplies}/></MoneyFrame>;
  if (path.startsWith('/money/import/')) return <MoneyFrame title="Statement proof" view="import" back="/money/import" snapshot={snapshot}><ImportDetail key={path} snapshot={snapshot} id={path.slice('/money/import/'.length)}/></MoneyFrame>;
  // V12: the Journal, Wishlist and Experiments chips sit in the chips row under the tab row (frame money-decisions).
  if (decisionPaths.includes(path)) return <MoneyFrame title="Decisions" view="decisions" snapshot={snapshot}>{hub('/money/decisions')}
    {v8 && v12On() && <MoneyTabs label="Decisions" links={[{ to: '/money/decisions', label: 'Journal' }, { to: '/money/wishlist', label: 'Wishlist' },
      { to: '/money/experiments', label: 'Experiments' }]} current={path}/>}
    <Decisions snapshot={snapshot} section={path === '/money/wishlist' ? 'wishlist' : path === '/money/experiments' ? 'trials' : 'journal'} chips={!(v8 && v12On())}/>
  </MoneyFrame>;
  const proof = /^\/money\/d\/([^/]+)(\/pay)?$/.exec(path);
  if (proof && (!proof[2] || execute)) return <MoneyFrame title={proof[2] ? 'UPI handoff' : 'Decision'} view="decision" back="/money/decisions" snapshot={snapshot}>
    {proof[2] ? <PaymentHandoff key={path} snapshot={snapshot} id={proof[1]}/> : <DecisionDetail key={path} snapshot={snapshot} id={proof[1]}/>}
  </MoneyFrame>;
  if (supplies && path === '/money/supplies/add') return <MoneyFrame title="Track a supply" view="supply" back="/money/supplies" snapshot={snapshot}><SupplyAdd snapshot={snapshot}/></MoneyFrame>;
  if (supplies && (path === useFirstStock || supplyTabs.some(tab => tab.to === path))) {
    const manyUrgent = stockToUseFirst(snapshot.supplies, moneyViewDate(snapshot)).length > 1;
    const links = manyUrgent || v12On() ? [...supplyTabs, { to: useFirstStock, label: 'Use first' }] : supplyTabs;
    return <MoneyFrame title={stockLabel} view="supplies" back={v12On() ? '/money' : '/money/decisions'} snapshot={snapshot}>{hub(v12On() ? '/money/supplies' : '/money/decisions')}
      <MoneyTabs label={stockLabel} links={links} current={path}/>{v8 && v12On() ? <div className="money-stack"><MoneySection title="Use first"><Supplies snapshot={snapshot} useFirst combined/></MoneySection><MoneySection title="Shopping list"><ShoppingList snapshot={snapshot}/></MoneySection><MoneySection title="By area"><Supplies snapshot={snapshot} combined/></MoneySection></div> : path === '/money/supplies/list' ? <ShoppingList snapshot={snapshot}/> : <Supplies key={path} snapshot={snapshot} useFirst={path === useFirstStock}/>}
    </MoneyFrame>;
  }
  if (supplies && path.startsWith('/money/supplies/')) return <MoneyFrame title="Supply" view="supply" back="/money/supplies" snapshot={snapshot}>
    <SupplyDetail key={path} snapshot={snapshot} id={path.slice('/money/supplies/'.length)}/>
  </MoneyFrame>;
  const investViews = { '/money/invest': Portfolio, '/money/invest/look': LookThrough, '/money/invest/goals': Goals, '/money/invest/rebalance': Rebalance, '/money/invest/tax': Tax };
  const InvestView = investViews[path as keyof typeof investViews];
  if (invest && InvestView) return <MoneyFrame title={v8 && v12On() ? path === '/money/invest' ? 'Investments' : investTabs.find(tab => tab.to === path)!.label : 'Invest'} view="invest" back={v8 && v12On() && path !== '/money/invest' ? '/money/invest' : '/money'} snapshot={snapshot}>{hub('/money/invest')}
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
  if (chat && proposal) return <MoneyFrame title={v12On() ? 'Proposal' : 'Money proposal'} view="proposal" back="/proposals" snapshot={snapshot}><MoneyProposalDetail key={path} snapshot={snapshot} id={proposal[1]}/></MoneyFrame>;
  const execution = /^\/money\/executions(?:\/([^/]+))?$/.exec(path);
  if (isFlagOn('moneyExecute') && snapshot.mode === 'live' && execution) return <MoneyFrame title={execution[1] ? 'Handoff' : 'Handoff history'} view="execution"
    back={execution[1] ? '/money/executions' : '/money'} snapshot={snapshot}>
    {execution[1] ? <ExecutionDetail key={path} snapshot={snapshot} id={execution[1]}/> : <ExecutionHistory snapshot={snapshot}/>}
  </MoneyFrame>;
  if (execute && path === '/money/payees') return <MoneyFrame title="Saved payees" view="payees" snapshot={snapshot}><Payees snapshot={snapshot}/></MoneyFrame>;
  if (v8 && v12On()) return <MoneyFrame title="Money" view="unavailable" snapshot={snapshot}>{hub('')}<MoneyUnavailableV12/></MoneyFrame>;
  return <MoneyFrame title="Money" view="unavailable" snapshot={snapshot}><MissingView/></MoneyFrame>;
}

export default function MoneyPage() {
  return isFlagOn('v8Look') ? <SnackbarProvider><MoneySnackbarProvider><MoneyPageContent/></MoneySnackbarProvider></SnackbarProvider> : <MoneyPageContent/>;
}

function MoneyPageContent() {
  const location = useLocation();
  const { pathname, hash, state } = location;
  const navigate = useNavigate();
  const enabled = isFlagOn('money');
  const lastMoneyLocation = useRef<typeof location | null>(null);
  const [ownerGeneration, setOwnerGeneration] = useState(authGeneration);
  const locked = useMoneyLocked();
  const [opening, setOpening] = useState(false), [unlockFailed, setUnlockFailed] = useState(false);
  useEffect(() => onAccountChange(() => {
    setOwnerGeneration(authGeneration());
    setOpening(false);
    setUnlockFailed(false);
  }), []);
  const query = useMoneySnapshot(enabled && !locked);
  const cleaned = pathname.replace(/\/$/, ''), path = aliases[cleaned] ?? cleaned;
  const redirect = isFlagOn('v8Look') ? v8MoneyRedirect(cleaned, v12On()) : null;
  if (path !== '/money/log' && !redirect) lastMoneyLocation.current = location;
  const logOpen = isFlagOn('v8Look') && path === '/money/log';
  const previous = state?.moneyBackgroundLocation ?? lastMoneyLocation.current;
  const background = moneySheetReturnPath(previous?.pathname, '/money');
  const displayedPath = logOpen ? background.startsWith('/money') && !v8MoneyRedirect(background, v12On()) ? background : '/money' : path;
  const privacyLocation = logOpen && previous ? previous : location;
  // Direct hash navigations can reuse the same history key for distinct Money routes.
  const viewKey = JSON.stringify([ownerGeneration, privacyLocation.state?.moneyLogResumeKey ?? privacyLocation.key,
    privacyLocation.pathname, privacyLocation.search, privacyLocation.hash]);
  async function openMoney(confirm: () => Promise<boolean>) {
    if (opening) return;
    const generation = authGeneration(), current = () => generation === authGeneration();
    setOpening(true); setUnlockFailed(false);
    try {
      const approved = await confirmMoneyAccess(confirm);
      if (current() && !approved) setUnlockFailed(true);
    } catch { if (current()) setUnlockFailed(true); }
    finally { if (current()) setOpening(false); }
  }
  if (!enabled) return null;
  if (isFlagOn('v8Look') && v12On() && cleaned === '/money' && hash === '#forecast-confidence') return <Navigate to="/money/forecast#forecast-confidence" replace state={state}/>;
  if (redirect) return <Navigate to={hash === '#forecast-confidence' && (redirect.to === '/money' || redirect.to === '/money/forecast') ? `${redirect.to}${hash}` : redirect.to}
    replace state={redirect.state ?? state}/>;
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
  return <MoneyPrivacyProvider key={viewKey} blur={query.data.settings.blurAmounts !== false}>
    <MoneyRoute snapshot={query.data} path={displayedPath} entryState={logOpen ? previous?.state : undefined}/>
    {logOpen && <LogSpend snapshot={query.data} sheet onClose={() => {
      const returnPath = moneySheetReturnPath(state?.moneyReturnTo, background);
      const origin = previous?.pathname === returnPath ? previous : null;
      void navigate({ pathname: returnPath, search: origin?.search, hash: origin?.hash }, { replace: true,
        state: origin ? { ...origin.state, moneyLogResumeKey: origin.state?.moneyLogResumeKey ?? origin.key } : undefined });
    }} onSaved={valueOn => { void navigate('/money/spend', { replace: true, state: { moneyEntryOn: valueOn } }); }}/>}
  </MoneyPrivacyProvider>;
}
