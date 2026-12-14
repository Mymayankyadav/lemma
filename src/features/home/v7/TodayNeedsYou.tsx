import {useQueryClient, type QueryClient} from '@tanstack/react-query';
import {Activity, CheckCircle2, ChevronRight, Clock3, ShieldAlert, Square, X, Inbox, ListChecks, BookOpen} from 'lucide-react';
import {Suspense, useCallback, useEffect, useId, useRef, useState, useSyncExternalStore} from 'react';
import {useNavigate} from 'react-router';
import {retryLazy} from '../../../app/lazyModule';
import {authGeneration, authOwner, onAccountChange} from '../../../data/authBoundary';
import {getDemoProfile, getMode} from '../../../data/mode';
import {useRefreshMoney} from '../../../data/money/queries';
import type {HomeSummary} from '../../../data/types';
import {isFlagOn} from '../../../flags';
import {v12On} from '../../../ui/v12/flag';
import {useWideSurface} from '../../../ui/v7/ChoiceSurface';
import {MEANING_ICON} from '../../../ui/v7/meanings';
import {SheetHost} from '../../../ui/v7/Sheet';
import {ListRow, Sheet, useSnackbar, useUndo} from '../../../ui/v8';
import {useAmountsRevealed} from '../../money/amountReveal';
import {useMoneyLocked} from '../../money/appLock';
import {pendingReadingPosition} from '../../reader/shared/positionCache';
import {indexSections, type ReaderBook} from '../../reader/shared/readingModel';
import {canOpenTodayLocalBrowser, denyTodayApproval, markTodayBillPaid, openTodayLocalBrowser,
  stopTodayDrive, todayActionScope, wakeTodayApproval, wakeTodayDrive} from './todayNeedsYouActions';
import {buildTodayNeedsYou, todayMailCalendar, todayNeedsYouLimit, type NeedsYouRow, type TodayReading} from './todayNeedsYouModel';
import './todayNeedsYou.css';

const CalendarBlockSheet = retryLazy(() => import('../../calendar/block-sheet/BlockSheet'));

const status = {
  approval: {label: 'Waiting', icon: ShieldAlert},
  drive: {label: 'Running', icon: Activity},
  bill: {label: 'Bill', icon: Clock3},
  mail: {label: 'Mail deadline', icon: MEANING_ICON.deadline},
  review: {label: 'Review', icon: MEANING_ICON.review},
  research: {label: 'Report ready', icon: CheckCircle2},
  reading: {label: 'In progress', icon: MEANING_ICON.study},
};

interface Props {
  home: HomeSummary;
  day: string;
  zone: string;
  now: number;
  hideLife: boolean;
  onRefresh: () => void | Promise<unknown>;
  onStartReview: () => void | Promise<unknown>;
  reviewInNow?: boolean;
  extra?: readonly {key:string; title:string; detail:string; to?:string; open?:()=>void; dismiss?:()=>void}[];
}

/** Use the owner's already-open Reader data when the next position has yet to reach Home. */
function cachedReading(client: QueryClient, owner: string | null): TodayReading | null {
  if (!owner) return null;
  let newest: TodayReading | null = null, lastRead = 0;
  for (const [, book] of client.getQueriesData<ReaderBook & {ownerId: string}>({queryKey: ['reader-book', owner]})) {
    if (!book || book.ownerId !== owner) continue;
    const position = pendingReadingPosition(owner, book.id, book.position);
    if (!position || position.updatedAt <= lastRead || !book.sections.some(section => section.id === position.sectionId)) continue;
    const finished = new Set(book.progress.filter(row => row.layer === position.layer && ['done', 'skimmed'].includes(row.state))
      .map(row => row.sectionId));
    if (indexSections(book.sections).contents.every(({section}) => finished.has(section.id))) continue;
    newest = {id: book.id, title: book.title, sectionId: position.sectionId, layer: position.layer};
    lastRead = position.updatedAt;
  }
  return newest;
}

export default function TodayNeedsYou(props: Props) {
  const generation = useSyncExternalStore(onAccountChange, authGeneration, authGeneration);
  return <NeedsYouList key={`${generation}:${getMode()}:${getDemoProfile()}`} {...props}/>;
}

function NeedsYouList({home, day, zone, now, hideLife, onRefresh, onStartReview, reviewInNow, extra = []}: Props) {
  const client = useQueryClient(), navigate = useNavigate(), heading = useId();
  const runUndo = useUndo(), {show} = useSnackbar();
  const amountsRevealed = useAmountsRevealed(), moneyLocked = useMoneyLocked(), refreshMoney = useRefreshMoney();
  const readerEnabled = isFlagOn('reader');
  const [showAll, setShowAll] = useState(false);
  const [selectedKey,setSelectedKey] = useState<string|null>(null);
  const settled = v12On();
  const wide = useWideSurface();
  const [allHost, setAllHost] = useState<HTMLDialogElement | null>(null);
  const bindAllHost = useCallback((node: HTMLDivElement | null) => setAllHost(node?.closest('dialog') ?? null), []);
  const [handoff, setHandoff] = useState<{key: string; kind: 'approval' | 'drive'; deny?: boolean} | null>(null);
  const [calendarDraft, setCalendarDraft] = useState<ReturnType<typeof todayMailCalendar>>(null);
  const [removed, setRemoved] = useState<ReadonlySet<string>>(() => new Set());
  const pending = useRef(new Set<string>());
  const handoffRequest = useRef(0);
  const all = buildTodayNeedsYou(home, {day, zone, now, hideLife, moneyEnabled: isFlagOn('money'), moneyLocked, amountsRevealed,
    settled, reviewInNow, readerEnabled, localReading: readerEnabled && !home.life?.needsYou?.reading ? cachedReading(client, authOwner()) : null});
  const rows = all.filter(row => !removed.has(row.key));
  const source = home.life?.needsYou;

  // Once the new snapshot catches up, let a later cross-device change take precedence.
  useEffect(() => {
    if (!source) return;
    const present = new Set([
      ...source.approvals.map(row => `approval:${row.id}`), ...source.bills.map(row => `bill:${row.id}`),
      ...source.drive.map(row => `drive:${row.id}`),
    ]);
    setRemoved(previous => {
      const kept = [...previous].filter(key => present.has(key));
      return kept.length === previous.size ? previous : new Set(kept);
    });
  }, [source]);

  function setRemovedRow(key: string, remove: boolean) {
    setRemoved(previous => {
      const next = new Set(previous);
      if (remove) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  function refresh(kind: NeedsYouRow['kind']) {
    void Promise.resolve().then(kind === 'bill' ? refreshMoney : onRefresh).catch(() => {});
  }

  function reversible(row: NeedsYouRow, message: string, error: string, apply: () => Promise<() => Promise<void>>) {
    if (pending.current.has(row.key)) return;
    const current = todayActionScope();
    let restore: (() => Promise<void>) | undefined;
    let reversing = false;
    const operation = {message, apply: async () => {
      setShowAll(false);
      pending.current.add(row.key);
      setRemovedRow(row.key, true);
      try {
        restore = await apply();
      } catch (cause) {
        if (current()) setRemovedRow(row.key, false);
        throw cause;
      } finally {
        pending.current.delete(row.key);
        if (current()) refresh(row.kind);
      }
    }, revert: async () => {
      if (!current() || !restore) return;
      reversing = true;
      try {
        await restore();
        if (current()) setRemovedRow(row.key, false);
      } finally {
        if (current()) refresh(row.kind);
      }
    }, onError: () => {
      if (!current()) return;
      if (!reversing && row.kind === 'approval') {
        show({message: 'Could not deny this approval. Open it on your phone to deny it there.',
          action: {label: 'Open', onClick: () => void showPhoneHandoff(row, true)}});
      } else show({message: reversing ? 'Could not undo the change.' : error});
    }};
    if (row.kind === 'approval') {
      // An open native prompt can win the claim race. Show a successful denial
      // and its Undo only after Core confirms that the phone never claimed it.
      void operation.apply().then(() => {
        if (current()) runUndo({...operation, apply: () => {}});
      }, operation.onError);
    } else runUndo(operation);
  }

  async function stop(row: Extract<NeedsYouRow, {kind: 'drive'}>) {
    if (pending.current.has(row.key)) return;
    const current = todayActionScope();
    pending.current.add(row.key);
    setShowAll(false);
    setRemovedRow(row.key, true);
    try {
      await stopTodayDrive(row.item);
      if (current()) show({message: 'Life stopped on your devices.'});
    } catch {
      if (current()) {
        setRemovedRow(row.key, false);
        show({message: 'Could not stop Drive. Try again.'});
      }
    } finally {
      pending.current.delete(row.key);
      if (current()) refresh(row.kind);
    }
  }

  async function showPhoneHandoff(row: Extract<NeedsYouRow, {kind: 'approval' | 'drive'}>, deny = false) {
    if (pending.current.has(row.key)) return;
    const request = ++handoffRequest.current;
    const current = todayActionScope();
    pending.current.add(row.key);
    try {
      if (row.kind === 'approval') await wakeTodayApproval(row.item);
      else await wakeTodayDrive(row.item);
      if (current() && request === handoffRequest.current) {
        setShowAll(false);
        setHandoff({key: row.key, kind: row.kind, deny});
      }
    } catch {
      if (current() && request === handoffRequest.current) {
        setShowAll(false);
        const item = row.kind === 'approval' ? 'approval' : 'Drive task';
        show({message: `Could not open that ${item}. Refresh Today and try again.`});
        refresh(row.kind);
      }
    } finally {
      pending.current.delete(row.key);
    }
  }

  async function openBrowserHere() {
    if (pending.current.has('local-browser')) return;
    const current = todayActionScope();
    pending.current.add('local-browser');
    try {
      if (!await openTodayLocalBrowser() && current()) show({message: 'Could not open Lemma Browser on this phone.'});
    } finally {
      pending.current.delete('local-browser');
    }
  }

  function openCalendar(item: Extract<NeedsYouRow, {kind: 'mail'}>['item']) {
    const draft = todayMailCalendar(item, zone);
    if (draft) {
      setShowAll(false);
      // This child remounts at every account/profile boundary. Keep mail fields
      // here: browser history survives both full navigation and account changes.
      setCalendarDraft(draft);
    }
    else show({message: 'This deadline could not be added. Open Mail to check its date.'});
  }

  function rowActions(row: NeedsYouRow) {
    switch (row.kind) {
      case 'approval':
        return {label: 'Open', primary: () => void showPhoneHandoff(row), menu: [{label: row.item.onPhone ? 'Deny on phone' : 'Deny', destructive: true, icon: <X/>,
          onClick: () => row.item.onPhone ? void showPhoneHandoff(row, true)
            : reversible(row, 'Approval denied.', 'Could not deny the approval. Try again.', () => denyTodayApproval(row.item))}]};
      case 'drive':
        return {label: 'Watch', primary: () => void showPhoneHandoff(row), menu: [{label: 'Stop', destructive: true, icon: <Square/>, onClick: () => void stop(row)}]};
      case 'bill':
        return {label: 'Mark paid', primary: () => reversible(row, 'Bill marked paid.', 'Could not mark the bill paid. Try again.', () => markTodayBillPaid(row.item)),
          menu: [{label: 'Open bills', onClick: () => void navigate('/money/bills')}]};
      case 'mail':
        return {label: 'Add to calendar', primary: () => openCalendar(row.item), menu: [{label: 'Open Mail', onClick: () => void navigate('/life/mail')}]};
      case 'review':
        return {label: 'Start', primary: () => void onStartReview(), menu: [{label: 'Open Review', onClick: () => void navigate('/review')}]};
      case 'research':
        return {label: 'Open report', primary: () => void navigate(`/read/${encodeURIComponent(row.item.reportId)}`),
          menu: [{label: 'Open Reader library', onClick: () => void navigate('/read')}]};
      case 'reading': {
        const owner = authOwner();
        const book = owner ? client.getQueryData<ReaderBook & {ownerId: string}>(['reader-book', owner, row.item.id]) : null;
        const position = owner ? pendingReadingPosition(owner, row.item.id, book?.ownerId === owner ? book.position : null) : null;
        const route = `/read/${encodeURIComponent(row.item.id)}`;
        // A cached or pending bookmark owns its anchor. Progress-only Home rows
        // have no bookmark for Reader to restore, so carry their section and layer.
        const destination = position ? route : `${route}/${encodeURIComponent(row.item.sectionId)}?layer=${row.item.layer}`;
        return {label: 'Continue reading', primary: () => void navigate(destination),
          menu: [{label: 'Open Reader library', onClick: () => void navigate('/read')}]};
      }
    }
  }

  function list(items: readonly NeedsYouRow[]) {
    // V12 (frame today-after, OS-F8 VP10): each row leads with its kind in a tile; the state word is read, not shown.
    const v12 = v12On();
    return <ul className="v8-today-needs-list">{items.map(row => {
      const {label, primary, menu} = rowActions(row), {label: state, icon: Icon} = status[row.kind];
      // OS-F9 (frame today-after-phone, Owner: the outlined Open/Watch buttons "looks ugly"): a v12 row is the frame's chevron
      // row. The whole row is the one action, named after it for assistive technology; the row menu keeps the rest.
      if (v12) return <li key={row.key} data-needs-kind={row.kind}>
        <ListRow leading={<Icon size={20}/>} onOpen={()=>{setShowAll(false);setSelectedKey(row.key);}} value={<ChevronRight size={18} aria-hidden="true"/>}
          title={<span className="v8-today-needs-title"><span>{row.kind==='approval'?`Allow ${row.item.request} on ${row.item.host}?`:row.kind==='drive'?`Claude is watching: ${row.item.task}`:row.title}</span><span className="v7-sr-only">, {state}, {label}</span></span>}
          subtitle={row.detail??state}/>
      </li>;
      return <li key={row.key} data-needs-kind={row.kind}>
        <ListRow leading={undefined}
          title={<span className="v8-today-needs-title"><span>{row.title}</span>
              <span className="v8-today-needs-status"><Icon size={14} aria-hidden="true"/>{state}</span></span>}
          subtitle={row.detail} value={<button className="v8-control v8-action-button v8-today-needs-action" type="button" onClick={primary}><span>{label}</span></button>}
          actions={menu} menuLabel={`Actions for ${row.title}`}/>
      </li>;
    })}</ul>;
  }

  const extraRows = settled ? extra : extra.filter(row=>row.key==='old-tasks'||row.key==='behind-plan');
  const total = rows.length + extraRows.length;
  // The three-row compact presentation belongs to v12; preserve legacy row density.
  const previewLimit=settled?todayNeedsYouLimit:5;
  const selected = rows.find(row=>row.key===selectedKey);
  const selectedActions = selected ? rowActions(selected) : null;
  function extraList(items: typeof extraRows) {if(!items.length)return null;return <ul className="v8-today-needs-list">{items.map(row=><li key={row.key} data-needs-kind="extra"><ListRow leading={row.key==='proposals'?<Inbox size={20}/>:row.key==='brief'?<BookOpen size={20}/>:<ListChecks size={20}/>} title={row.title} subtitle={row.detail} onOpen={()=>{setShowAll(false);if(row.open)row.open();else if(row.to)void navigate(row.to);}} value={<ChevronRight size={18} aria-hidden="true"/>}/></li>)}</ul>;}
  if (!total && !calendarDraft) return null;
  const phoneRow = handoff && rows.find(row => row.key === handoff.key);
  return <>
    {total > 0 && (settled ? <section className="v8-today-needs v12-today-card v12-today-needs" aria-labelledby={heading}>
      {/* V12: the frame's View all sits beside the heading; it opens every row here, since Inbox holds only proposals. */}
      <div className="v12-today-card-top"><h2 id={heading}>Needs you</h2><span className="v12-today-count" aria-label={`${total} items`}>{total}</span>
        <button className="v12-today-text-link" type="button" aria-haspopup="dialog" onClick={() => setShowAll(true)}
          aria-label={`See all ${total} that need you`}>See all</button></div>
      {list(rows.slice(0, previewLimit))}
      {extraList(extraRows.slice(0,Math.max(0,previewLimit-rows.length)))}
    </section> : <section className="v8-today-needs" aria-labelledby={heading}>
      <h2 id={heading}>Needs you</h2>
      {list(rows.slice(0, previewLimit))}
      {extraList(extraRows.slice(0,Math.max(0,previewLimit-rows.length)))}
      {(total > previewLimit || extraRows.some(row=>row.dismiss)) && <button className="v8-control v8-action-button" type="button" aria-haspopup="dialog"
        onClick={() => setShowAll(true)}>See all ({total})</button>}
    </section>)}
    <Sheet open={showAll} onClose={() => setShowAll(false)} title="Needs you" cancelLabel="Done">
      <div ref={bindAllHost}>
        {/* Desktop popovers must belong to the modal instead of its inert background. */}
        <SheetHost.Provider value={wide ? allHost : null}>{list(rows)}{extraList(extraRows)}{extraRows.filter(row=>row.dismiss).map(row=><button key={'dismiss:'+row.key} type="button" className="v8-control v8-action-button" onClick={()=>{row.dismiss?.();setShowAll(false);}}>Dismiss old task suggestion</button>)}</SheetHost.Provider>
      </div>
    </Sheet>
    <Sheet open={!!selected&&!!selectedActions} onClose={()=>setSelectedKey(null)} title={selected?.title??'Needs you'}>
      {selected&&selectedActions&&<><p>{selected.detail??status[selected.kind].label}</p>
        <button type="button" className="v8-control v8-action-button" onClick={()=>{setSelectedKey(null);selectedActions.primary();}}>{selectedActions.label}</button>
        {selectedActions.menu.map(action=><button key={action.label} type="button" className="v8-control v8-action-button" onClick={()=>{setSelectedKey(null);action.onClick();}}>{action.label}</button>)}
      </>}
    </Sheet>
    <Sheet open={Boolean(phoneRow)} onClose={() => setHandoff(null)} initialDetent="peek" title="Open on your phone" cancelLabel="Done">
      {phoneRow && handoff && <div className="v8-today-needs-handoff">
        <strong>{phoneRow.title}</strong>
        <p>{handoff.deny ? 'Deny the pending request in Lemma Browser on the phone running this session.' : handoff.kind === 'approval'
          ? 'Open Lemma Browser on the phone running this session to approve or deny the pending request.'
          : 'Open Lemma Browser on the phone running this Drive task to watch it.'}</p>
        {canOpenTodayLocalBrowser() && <button className="v8-control v8-action-button" type="button"
          onClick={() => void openBrowserHere()}>Open Browser on this phone</button>}
      </div>}
    </Sheet>
    {calendarDraft && <Suspense fallback={null}><CalendarBlockSheet v7 block={null}
      draft={calendarDraft.draft} date={calendarDraft.date} zone={zone}
      onClose={() => setCalendarDraft(null)} onRefresh={() => refresh('mail')}/></Suspense>}
  </>;
}
