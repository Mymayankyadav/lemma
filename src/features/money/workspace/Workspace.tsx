import { Eye, EyeOff, Info, Plus, Search } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { openSearch } from '../../../app/v7/PageHeaders';
import { authOwner, authSignedOut } from '../../../data/authBoundary';
import { readDeviceSession, subscribeDeviceSession } from '../../../data/deviceSession';
import { getDemoProfile, getMode } from '../../../data/mode';
import type { MoneySnapshot } from '../../../data/money/contract';
import { defaultLayout, enabledWidgets, moveWidget, readLayout, saveLayout, toggleWidget, undoLayout,
  type Layout, type LayoutState, type WidgetId } from '../../../data/money/workspace';
import { isFlagOn } from '../../../flags';
import { isNative } from '../../../platform/native';
import { Banner, ListRow, Segmented, SnackbarProvider, useUndo } from '../../../ui/v8';
import { V12Bar } from '../../../ui/v12/AppBar';
import { MoneyEmpty, useMoneyPrivacy } from '../components';
import { DeviceIntakeCoverage } from '../DeviceIntakeCoverage';
import { PendingMoneyChanges } from '../PendingMoneyChanges';
import { useMoneyReviewQueue } from '../ReviewQueue';
import { inventoryLabel, names, routes, widgetCard } from './widgets';
import { weeklyCash } from '../../../data/money/workspace-projections';
import { useBillCommitments } from '../billCommitments';
import { usePendingBill } from '../BillsOverview';
import { moneyViewDate } from '../format';
import { CashBar, ExplanationPage, type Explanation } from './Explanations';
import { InventorySummary } from './stock/StockWidget';
import { MoneyWidgetChoices } from './MoneyWidgetChoices';
import { AddedViews } from './AddedViews';
import './workspace.css';

interface Props { snapshot: MoneySnapshot; reviewLabel: string; invest: boolean; supplies: boolean }
function currentOwner() {
  if (getMode() === 'demo') return 'demo:' + getDemoProfile();
  return authSignedOut() ? null : authOwner() ?? readDeviceSession()?.ownerId ?? null;
}
export function Workspace(props: Props) {
  const owner = useSyncExternalStore(subscribeDeviceSession, currentOwner, currentOwner);
  return <SnackbarProvider key={owner}><MoneyHome {...props} owner={owner}/></SnackbarProvider>;
}

function MoneyTools({ snapshot, invest, supplies, reviewLabel }: Props) {
  const navigate = useNavigate();
  const destinations = [
    ['Spending', '/money/spend'], [reviewLabel, '/money/to-review'], ['Log money', '/money/log'],
    ['Accounts', '/money/accounts'], ['Bills', '/money/bills'], ['Budgets', '/money/budgets'],
    ['Money rules', '/money/rules'], ['Forecast', '/money/forecast'], ['Decisions', '/money/decisions'],
    ['Wishlist', '/money/wishlist'], ['Experiments', '/money/experiments'], ['Ask Lemma', '/money/ask'],
    ...(supplies ? [[inventoryLabel, '/money/supplies'], ['Shopping list', '/money/supplies/list'], ['Use first', '/money/supplies/use-first']] : []),
    ...(invest ? [['Investments', '/money/invest'], ['What you own', '/money/invest/look'], ['Investment goals', '/money/invest/goals'],
      ['Rebalance', '/money/invest/rebalance'], ['Tax records', '/money/invest/tax'], ['Investment plans', '/money/invest/plans'],
      ['Import investments', '/money/invest/import'], ['Sync Kite', '/money/invest/kite']] : []),
    ['Import', '/money/import'], ['Attach receipt', '/money/receipt'], ['Money settings', '/money/settings'],
    ...(isFlagOn('moneyChat') ? [['Chat connections', '/money/connections']] : []),
    ...(isFlagOn('moneyExecute') && snapshot.mode === 'live' ? [['Handoff history', '/money/executions'],
      ...(isNative() ? [['Saved payees', '/money/payees']] : [])] : []),
  ];
  return <section aria-label="All Money tools">{destinations.map(([title, to]) =>
    <ListRow key={to} title={title} onOpen={() => void navigate(to)}/>)}</section>;
}

const previewValues: Record<WidgetId, string> = {
  available: '₹2,400', spending: '₹850', inventory: '3 items', investments: '₹16,500',
  deposits: '1 deposit', bills: '2 scheduled', accounts: '2 accounts',
};
type Mode = 'home' | 'edit' | 'add' | 'tools';
const headings: Record<Mode, string> = { home: 'Money', edit: 'Edit workspace', add: 'Add widget', tools: 'All Money tools' };
function MoneyHome(props: Props & { owner: string | null }) {
  const { snapshot, owner, reviewLabel, invest, supplies } = props;
  const { items } = useMoneyReviewQueue(snapshot, true);
  const location = useLocation();
  const view = new URLSearchParams(location.search).get('view');
  const detail: Explanation | null = view === 'available' || view === 'deposits' || (view === 'investments' && invest) ? view : null;
  const pendingBill = usePendingBill(snapshot.mode);
  const obligations = useBillCommitments(snapshot, pendingBill);
  const cash = weeklyCash(snapshot, moneyViewDate(snapshot), [...obligations.needs, ...obligations.other], obligations.incomplete);
  const commitments = obligations.incomplete ? undefined : [...obligations.needs, ...obligations.other];
  const { hidden, reveal, conceal } = useMoneyPrivacy();
  const navigate = useNavigate(), runUndo = useUndo();
  const enabled = enabledWidgets(invest, supplies);
  const defaults = defaultLayout(snapshot, enabled);
  const [stored, setStored] = useState(() => readLayout(owner, defaults));
  // Defaults stay responsive to incoming records until the first explicit edit.
  const layout = stored.raw === null ? defaults : stored.layout;
  const [draft, setDraft] = useState<Layout>(layout);
  const [mode, setMode] = useState<Mode>('home');
  const [selected, setSelected] = useState<WidgetId>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const header = useRef<HTMLHeadingElement>(null);
  const focusHead = useRef(false);
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);
  useEffect(() => {
    if (focusHead.current) { header.current?.focus(); focusHead.current = false; }
  }, [mode, selected]);
  const open = (target: Mode) => {
    focusHead.current = true;
    setDraft(layout); setSelected(undefined); setMode(target); setNotice(''); setError('');
  };
  function save(next: Layout) {
    if (saving.current || !stored.writable || currentOwner() !== owner) return;
    saving.current = true;
    setBusy(true);
    const previous = stored;
    let saved: LayoutState;
    runUndo({
      message: 'Layout saved on this device',
      apply() {
        saved = saveLayout(owner, previous, next);
        setStored(saved); open('home');
        if (detail) void navigate('/money', { replace: true });
      },
      revert() {
        if (owner !== currentOwner()) return;
        undoLayout(owner, saved, previous);
        setStored(previous); setDraft(previous.layout); setMode('home'); setSelected(undefined);
        setNotice('Previous layout restored');
      },
      onError() { setError('Not saved — try again'); },
    });
    setBusy(false); saving.current = false;
  }
  const visible = (value: Layout) => value.order.filter(id => enabled.includes(id));
  const editing = visible(draft);
  const back = () => {
    if (selected) { setSelected(undefined); focusHead.current = true; }
    else if (mode !== 'home') open('home');
    else if (detail) void navigate('/money', { replace: true });
    else void navigate('/life');
  };
  const move = (id: WidgetId, delta: -1 | 1) => {
    const next = moveWidget(draft, id, delta, enabled);
    setDraft(next); setNotice(names[id] + ' moved to position ' + (visible(next).indexOf(id) + 1));
  };
  const preview = (id: WidgetId) => {
    focusHead.current = true;
    setSelected(id);
  };
  const tools = () => open('tools');
  const home = mode === 'home' && !detail;
  const explaining = mode === 'home' && detail;
  return <main id="main-content" className="v7-page money-page v8-money-page v12-money-page mw-home" data-view="workspace">
    <V12Bar tier={home ? 'hub' : 'detail'} title={selected ? 'Edit widget' : explaining ? names[explaining] : headings[mode]} headingRef={header}
      sub={home ? undefined : 'Money'} onBack={back}
      actions={[{ label: hidden ? 'Show amounts' : 'Hide amounts', icon: hidden ? <Eye/> : <EyeOff/>, onClick: hidden ? reveal : conceal },
        ...(home ? [{ label: 'Edit', icon: null, onClick: () => open('edit'), disabled: !stored.writable }] : [])]}
      menu={home ? [{ label: 'All Money tools', onClick: tools }, { label: 'Money settings', onClick: () => void navigate('/money/settings') }] : undefined}/>
    {!online && <Banner kind="offline" title="Offline" detail="Using records on this device."/>}
    {!stored.writable && <Banner kind="error" title="Using the default layout" detail="Your saved layout is unchanged."/>}
    {error && <Banner kind="error" title={error}/>}
    <div role="status" aria-live="polite" className="v7-sr-only">{notice}</div>
    {explaining && <>
      <ExplanationPage id={explaining} snapshot={snapshot} cash={cash} invest={invest}/>
      <footer className="mw-actions mw-dock">
        <button type="button" className="v12-btn" disabled={!stored.writable}
          onClick={() => { open(layout.order.includes(explaining) ? 'edit' : 'add'); preview(explaining); }}>Edit widget</button>
        {!layout.order.includes(explaining) && <button type="button" className="v12-btn v12-primary"
          disabled={busy || !stored.writable} onClick={() => save(toggleWidget(layout, explaining))}>Add to Money</button>}
      </footer>
    </>}
    {home && <>
      <div className="mw-ask v7-card">
        <Link to="/money/receipt" aria-label="Attach receipt"><Plus aria-hidden="true"/></Link>
        <button type="button" data-v7-search-opener="" data-money-search="" onClick={openSearch}>
          <Search aria-hidden="true"/>Search or ask Lemma…</button>
      </div>
      <Link className="mw-link" to="/money/to-review">{reviewLabel}{!hidden && ' · ' + items.length}</Link>
      {isFlagOn('v8Look') && <PendingMoneyChanges snapshot={snapshot}/>}
      <DeviceIntakeCoverage live={snapshot.mode === 'live'}/>
      <section className="mw-grid" aria-label="Money widgets">
        {visible(layout).map(id => {
          const card = widgetCard(snapshot, id, hidden, cash, invest, commitments);
          return <Link key={id} className="mw-widget v7-card" to={id === 'deposits' ? '/money?view=deposits' : card.to} data-widget={id}>
            <h2>{names[id]}</h2>
            <strong>{card.value}</strong>
            {id === 'available' && !hidden && <CashBar cash={cash}/>}
            <span>{card.source}{card.stamp && ' · ' + card.stamp}</span>
            {id === 'inventory' && <InventorySummary snapshot={snapshot}/>}
            {card.stale && <span className="mw-link">Update</span>}
            {layout.display[id] !== 'compact' && !card.missing && <span className="mw-link">Open {names[id]}</span>}
          </Link>;
        })}
      </section>
      <AddedViews owner={owner} snapshot={snapshot} masked={hidden} commitments={obligations}/>
      {!visible(layout).length && <MoneyEmpty title="Choose what to see in Money" action={snapshot.accounts.some(a => !a.archived)
        ? <button className="v12-btn" onClick={() => open('add')} disabled={!stored.writable}>Choose a view</button>
        : <Link to="/money/accounts/new">Add an account</Link>}>Choose a question or attach a receipt.</MoneyEmpty>}
      <div className="mw-actions">
        <button type="button" className="v12-btn" onClick={() => open('add')} disabled={!stored.writable}>Add widget</button>
        <button type="button" className="v12-btn" onClick={tools}>All Money tools</button>
      </div>
      <footer className="mw-actions mw-dock">
        <Link className="v12-btn" to="/money/receipt">Attach</Link>
        <Link className="v12-btn v12-primary" to="/money/log">Log money</Link>
      </footer>
    </>}
    {mode === 'tools' && <MoneyTools {...props}/>}
    {mode === 'edit' && !selected && <>
      <p><Info aria-hidden="true"/> Removing a widget hides it here. Its records stay in All Money tools.</p>
      <ol className="mw-edits">{editing.map((id, index) => <li key={id} className="v7-card">
        <h2>{names[id]}</h2>
        <div className="mw-actions">
          <button type="button" aria-label={'Move up ' + names[id]} disabled={index === 0} onClick={() => move(id, -1)}>Move up</button>
          <button type="button" aria-label={'Move down ' + names[id]} disabled={index === editing.length - 1} onClick={() => move(id, 1)}>Move down</button>
          <button type="button" aria-label={'Edit ' + names[id]} onClick={() => preview(id)}>Edit</button>
          <button type="button" aria-label={'Remove ' + names[id]} onClick={() => {
            setDraft(toggleWidget(draft, id)); setNotice(names[id] + ' removed from this layout');
          }}>Remove</button>
        </div>
      </li>)}</ol>
      <button type="button" className="v12-btn" onClick={() => { setDraft(defaults); setNotice('Default layout selected'); }}>Reset layout</button>
      <footer className="mw-actions mw-dock">
        <button type="button" className="v12-btn" disabled={busy} onClick={back}>Cancel</button>
        <button type="button" className="v12-btn v12-primary" disabled={busy} onClick={() => save(draft)}>{busy ? 'Saving…' : 'Save layout'}</button>
      </footer>
    </>}
    {mode === 'add' && !selected && <>
      <MoneyWidgetChoices entry="money" snapshot={snapshot} masked={hidden} done={() => open('home')}/>
      {enabled.filter(id => !draft.order.includes(id)).map(id =>
        <ListRow key={id} title={names[id]} subtitle="Preview" onOpen={() => preview(id)}/>)}
      {enabled.every(id => draft.order.includes(id)) && <MoneyEmpty title="All built-in widgets are on Money home" action={<button onClick={back}>Back to Money</button>}/>}
    </>}
    {selected && <section className="mw-preview">
      <h2>{names[selected]}</h2>
      <div className="mw-widget v7-card">
        <span>Preview</span>
        <strong>{hidden ? 'Amount hidden' : previewValues[selected]}</strong>
        {draft.display[selected] !== 'compact' && <span>Open {names[selected]}</span>}
      </div>
      <Segmented label="Widget size" value={draft.display[selected] ?? 'detailed'}
        options={[{ value: 'compact', label: 'Compact' }, { value: 'detailed', label: 'Detailed' }]}
        onChange={size => setDraft({ ...draft, display: { ...draft.display, [selected]: size } })}/>
      <Link className="mw-link" to={['available', 'investments', 'deposits'].includes(selected) ? '/money?view=' + selected : routes[selected]}>Open {names[selected]}</Link>
      <footer className="mw-actions mw-dock">
        <button type="button" className="v12-btn" disabled={busy} onClick={back}>Back</button>
        <button type="button" className="v12-btn v12-primary" disabled={busy}
          onClick={() => mode === 'add' ? save(toggleWidget(draft, selected)) : back()}>
          {mode === 'add' ? 'Add to Money' : 'Apply settings'}</button>
      </footer>
    </section>}
  </main>;
}
