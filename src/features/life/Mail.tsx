import {useEffect, useRef, useState} from 'react';
import {useInfiniteQuery, useQuery, useQueryClient} from '@tanstack/react-query';
import {CalendarClock, CalendarPlus, Info, ListPlus, Mail as MailIcon, SlidersHorizontal, X} from 'lucide-react';
import {Link, useLocation, useNavigate, useSearchParams} from 'react-router';
import {useSurfaceBeta} from '../../app/surfaceBeta';
import {useSettings} from '../../data/hooks';
import {LIFE_PAGE_SIZE, isCalendarItem, listMail, mailRuleKinds, type MailFilter, type MailRuleKind} from '../../data/life/feed';
import {integrationQueryKey, readIntegrations} from '../../data/life/integrations';
import {getMode} from '../../data/mode';
import {isFlagOn} from '../../flags';
import {ownerZone} from '../../lib/format';
import {v12On} from '../../ui/v12/flag';
import './mail-v12.css';
import {Button, Segmented} from '../../ui/v7/components';
import {Banner, Segmented as V8Segmented, Sheet, Skeleton, UniversalBarSlot, useSnackbar, type MenuAction} from '../../ui/v8';
import {AddLifeCalendarItem} from './CalendarItem';
import {LifeGate, LifePanel} from './Layout';
import {LifeActionSheets} from './LifeActionSheets';
import {useLifeActions, type LifeActions} from './LifeActions';
import {useAiMail} from '../proposals/useAiInbox';
import {emptyMailAiFilter,MailAiDetail,MailAiFilters,MailAiPreview,mailMatchesAi,mailUnprocessed} from './MailAi';
import {LifeItemDetail, LifeItemRow} from './LifeItem';
import {markLifeMailOpened, useLifeMailFeed, useLifeMailMessage, visibleLifeRows} from './LifeQueries';
import {LifeReconnect, LifeSourceStatus} from './LifeSources';
import {LifeEmpty, LifeStatus, useLifeOffline} from './LifeStates';

const filters: MailFilter[] = ['Important', 'All', 'IMSc', 'Gmail'];

function IndexedMail() {
  const demo = getMode() === 'demo';
  const [filter, setFilter] = useState<MailFilter>('Important');
  const messages = useInfiniteQuery({queryKey: ['life-mail', demo, filter], initialPageParam: 0,
    queryFn: ({pageParam}) => listMail(demo, filter, pageParam),
    getNextPageParam: (last, _pages, offset) => last.length > LIFE_PAGE_SIZE ? offset + LIFE_PAGE_SIZE : undefined});
  const rows = messages.data?.pages.flatMap(page => page.slice(0, LIFE_PAGE_SIZE));
  return <LifePanel page="mail" label="Mail index">
    <div className="life-controls"><Segmented label="Mail filter" options={filters} value={filter} onChange={value => setFilter(value as MailFilter)}/></div>
    {messages.isPending && <p role="status">Loading mail index…</p>}
    {messages.isError && <p role="alert">Mail could not be loaded. <Button onClick={() => void (messages.isFetchNextPageError
      ? messages.fetchNextPage() : messages.refetch())}>Retry</Button></p>}
    {rows?.length === 0 && <p>No {filter === 'All' ? 'indexed' : filter === 'Important' ? 'important' : filter} mail yet.</p>}
    <ul className="life-data-list">{rows?.map(row => {
      const calendar = row.activity && isCalendarItem(row.activity) ? row.activity : null;
      const Icon = calendar ? CalendarClock : MailIcon;
      return <li key={row.id} className="life-feed-row">
        <span className="life-feed-icon"><Icon size={18} aria-hidden="true"/></span>
        <div><h2>{row.subject}</h2><p>{[row.source?.label, row.sender !== row.source?.label ? row.sender : null, row.snippet].filter(Boolean).join(' · ')}</p></div>
        {calendar && <AddLifeCalendarItem item={calendar}/>}
      </li>;
    })}</ul>
    {messages.hasNextPage && <Button variant="secondary" loading={messages.isFetchingNextPage}
      onClick={() => void messages.fetchNextPage()}>Load more mail</Button>}
    <p>Lemma keeps a mail index with the sender, subject and a short snippet. Full emails stay in Gmail or on your phone.</p>
  </LifePanel>;
}

const v8Filters = ['All', 'Deadlines', 'Deliveries', 'Seminars', 'Unread'] as const;
type V8MailFilter = typeof v8Filters[number];
const filterOptions = v8Filters.map(value => ({value, label: value}));
const tagLabels: Record<MailRuleKind, string> = {deadline: 'Deadlines', delivery: 'Deliveries', seminar: 'Seminars', order: 'Orders'};

type ViewProps = {
  demo: boolean;
  zone: string;
  offline: boolean;
  actions: LifeActions;
  information: MenuAction;
};

function MailListV8({demo, zone, offline, actions, information, onOpen, filter, setFilter, search, setSearch, tags, setTags, onBack}: ViewProps & {
  onOpen: (id: string) => void;
  filter: V8MailFilter;
  setFilter: (filter: V8MailFilter) => void;
  search: string;
  setSearch: (search: string) => void;
  tags: readonly MailRuleKind[];
  setTags: (tags: readonly MailRuleKind[]) => void;
  onBack: () => void;
}) {
  const compact = v12On();
  const [showFilters, setShowFilters] = useState(false);
  const aiEnabled=isFlagOn('aiInbox')&&!demo;
  const [aiFilter,setAiFilter]=useState(emptyMailAiFilter);
  const aiActive=aiEnabled&&(!!aiFilter.tag||aiFilter.state!=='all'||aiFilter.source!=='all');
  const active = filter !== 'All' || (compact && tags.length > 0)||aiActive;
  const messages = useLifeMailFeed(demo, filter, search, compact ? tags : []);
  const reset = () => {setFilter('All'); setTags([]);setAiFilter(emptyMailAiFilter);};
  const sources = useQuery({queryKey: integrationQueryKey(demo), queryFn: () => readIntegrations(demo)});
  const loadedRows = visibleLifeRows(messages.data);
  // AI filters must not report an empty result until the underlying mail
  // selection is exhausted. Preserve the legacy manual paging when AI is off.
  const {fetchNextPage,hasNextPage,isFetching,isFetchNextPageError,isError:mailError}=messages;
  const pageCount=messages.data?.pages.length;
  useEffect(()=>{
    if(aiEnabled&&!offline&&hasNextPage&&!isFetching&&!isFetchNextPageError&&!mailError)
      void fetchNextPage({cancelRefetch:false});
  },[aiEnabled,offline,hasNextPage,isFetching,isFetchNextPageError,mailError,fetchNextPage,pageCount]);
  const complete=messages.isSuccess&&!hasNextPage&&!isFetching;
  const ai=useAiMail(aiEnabled&&complete,loadedRows.map(row=>'mail:'+row.id));
  const aiData=aiEnabled&&complete&&ai.isSuccess?ai.data:undefined;
  const aiLoading=aiEnabled&&!offline&&!mailError&&(!complete||ai.isPending);
  const aiFailed=aiEnabled&&!offline&&(mailError||(complete&&ai.isError));
  const rows=aiLoading||aiFailed?[]:aiActive?(aiData?loadedRows.filter(row=>mailMatchesAi(row,aiData,aiFilter)):[]):loadedRows;
  const notProcessed=aiData?loadedRows.filter(row=>mailUnprocessed(row,aiData)).length:0;
  const lastRun=aiData?.settings.runs.find(run=>run.finished_at);
  const gmail = sources.data?.find(source => source.provider === 'gmail');
  const reconnect = gmail && (gmail.status === 'needs_auth' || gmail.status === 'error');
  const imsc = rows.some(row => /^imsc\b/i.test(row.source?.label ?? ''));
  const retry = () => {
    if (messages.isFetchNextPageError) void messages.fetchNextPage();
    else if (messages.isError) void messages.refetch();
    if (sources.isError) void sources.refetch();
  };

  return <LifePanel page="mail" label="Mail index" menu={[information]}
    onBack={compact ? onBack : undefined} actions={compact ? [] : undefined}>
    {compact ? <>
      <div className="life-mail-search">
        <input type="search" aria-label="Search mail" placeholder="Search mail" maxLength={240}
          value={search} onChange={event => setSearch(event.target.value)}/>
        <button type="button" className="v8-control life-mail-filter" aria-label="Filter mail"
          aria-haspopup="dialog" aria-expanded={showFilters} data-active={active}
          onClick={() => setShowFilters(true)}><SlidersHorizontal size={20} aria-hidden="true"/>
          {active && <span className="life-mail-filter-dot" aria-label="Filters active" role="img"/>}
        </button>
      </div>
      <Sheet open={showFilters} title="Filter mail" onClose={() => setShowFilters(false)}>
        <div className="life-mail-filter-options">
          <fieldset><legend>Tags</legend>
            {mailRuleKinds.map(tag => <label key={tag}><input type="checkbox" checked={tags.includes(tag)}
              onChange={event => setTags(mailRuleKinds.filter(kind => kind === tag ? event.target.checked : tags.includes(kind)))}/>
              {tagLabels[tag]}</label>)}
          </fieldset>
          <fieldset><legend>State</legend>
            <label><input type="checkbox" checked={filter === 'Unread'}
              onChange={event => setFilter(event.target.checked ? 'Unread' : 'All')}/>Unread</label>
          </fieldset>
          {aiData&&<MailAiFilters data={aiData} filter={aiFilter} onChange={setAiFilter}/>}
          <button type="button" className="v8-control v8-action-button" onClick={reset}>Reset filters</button>
        </div>
      </Sheet>
    </> : <>
      <UniversalBarSlot placeholder="Search or ask Lemma…"/>
      <label className="life-v8-form">Search mail
        <input type="search" value={search} maxLength={240} placeholder="Search subjects and sources"
          onChange={event => setSearch(event.target.value)}/>
      </label>
    </>}
    {offline && <Banner kind="offline" detail={rows.length
      ? 'Showing mail already loaded on this device.' : 'Reconnect to load your mail.'}/>}
    {!offline && (messages.isError || sources.isError) &&
      <Banner kind="error" title={messages.isError ? 'Mail could not be loaded' : 'Mail sources could not be loaded'} onRetry={retry}/>}
    {gmail && (compact || reconnect) && <div className={compact ? 'life-mail-banner' : 'life-v8-inline-row life-v8-source-banner'}>
      <span className="life-v8-inline-icon"><MailIcon size={18} aria-hidden="true"/></span>
      <div className="life-v8-inline-copy">
        <strong>Gmail</strong>
        <LifeSourceStatus status={gmail.status}/>
      </div>
      {reconnect && <LifeReconnect source={gmail} demo={demo} offline={offline}/>}
      {compact && gmail.status === 'disconnected' && <Link className="v8-control v8-action-button life-v8-outline-action"
        to="/settings?section=integrations">Connect</Link>}
    </div>}
    {!compact && <V8Segmented label="Mail filter" options={filterOptions} value={filter} onChange={setFilter}/>}
    {!compact&&aiData&&<details><summary>AI mail filters</summary><MailAiFilters data={aiData} filter={aiFilter} onChange={setAiFilter}/></details>}
    {aiData&&<p className="life-v8-muted">{lastRun?'AI last ran at '+new Date(lastRun.finished_at!).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',timeZone:zone}):'AI has not completed a run'} · {notProcessed} not processed yet{(active||search.trim())?' (matching messages)':''}</p>}
    {aiEnabled&&complete&&ai.isError&&<p role="alert">AI mail details could not load. <button type="button" onClick={()=>void ai.refetch()}>Try again</button></p>}
    {filter === 'Unread' && <p className="life-v8-muted">Messages you haven’t opened in Life.</p>}
    <section className={compact ? 'life-v8-feed-group life-mail-messages' : 'life-v8-feed-group'} aria-labelledby="life-mail-messages">
      <h3 id="life-mail-messages" className={compact ? 'v7-sr-only' : undefined}>Messages</h3>
      {(aiEnabled?aiLoading:messages.isPending) && !offline && <Skeleton label="Loading mail" rows={3}/>}
      {!offline && messages.isSuccess && (!aiEnabled||(!aiLoading&&!aiFailed&&!!aiData)) && !rows.length &&
        <LifeEmpty title={search.trim() ? 'No matching mail' : !active ? 'No indexed mail' : compact && tags.length ? 'No matching mail' :
          filter === 'Unread' ? 'No unread mail' : `No ${filter.toLowerCase()}`}
          detail={!search.trim() && !active ? 'Messages will appear here when connected sources have synced.' : undefined}
          action={search.trim() ? {label: 'Clear search', onClick: () => setSearch('')} : !active ? {label: 'Manage integrations', to: '/settings?section=integrations'} :
            {label: 'Show all mail', onClick: reset}}/>}
      {rows.length > 0 && <ul className="life-v8-feed-list" role="list">
        {rows.map(row => <LifeItemRow key={row.id} item={{kind: 'mail', row}} zone={zone} offline={offline}
          actions={actions} compact={compact} aiPreview={aiData?<MailAiPreview row={row} data={aiData}/>:undefined} onOpen={() => onOpen(row.id)}/>)}
      </ul>}
      {!aiEnabled&&messages.isFetchingNextPage && <Skeleton label="Loading more mail" rows={2}/>}
      {!aiEnabled&&messages.hasNextPage && <button type="button" className="v8-control v8-action-button"
        disabled={offline || messages.isFetchingNextPage} onClick={() => void messages.fetchNextPage()}>Load more mail</button>}
    </section>
    {((!compact && !reconnect && gmail) || imsc) && <section className="life-v8-feed-group" aria-labelledby="life-mail-sources">
      <h3 id="life-mail-sources">Mail sources</h3>
      <ul className="life-v8-feed-list" role="list">
        {!compact && gmail && !reconnect && <li className="life-v8-inline-row">
          <span className="life-v8-inline-icon"><MailIcon size={18} aria-hidden="true"/></span>
          <div className="life-v8-inline-copy"><strong>Gmail</strong><LifeSourceStatus status={gmail.status}/></div>
          {gmail.status === 'disconnected' && <Link className="v8-control v8-action-button life-v8-outline-action"
            to="/settings?section=integrations">Connect</Link>}
        </li>}
        {imsc && <li className="life-v8-inline-row">
          <span className="life-v8-inline-icon"><MailIcon size={18} aria-hidden="true"/></span>
          <div className="life-v8-inline-copy"><strong>IMSc mail</strong><LifeStatus icon={MailIcon}>Indexed</LifeStatus></div>
        </li>}
      </ul>
    </section>}
    <p className="life-v8-muted">Full messages stay with their provider.</p>
    <Link className="v8-control v8-action-button" to="/life?calendar=1">View saved calendar details</Link>
    <LifeActionSheets actions={actions} zone={zone} offline={offline}/>
  </LifePanel>;
}

function MailDetailV8({id, demo, zone, offline, actions, information, onBack}: ViewProps & {id: string; onBack: () => void}) {
  const message = useLifeMailMessage(demo, id);
  const loaded = message.data?.id === id ? message.data : null;
  const aiEnabled = isFlagOn('aiInbox') && !demo && loaded !== null;
  const ai = useAiMail(aiEnabled, ['mail:' + id]);
  const failed = message.isError || (aiEnabled && ai.isError);
  const loading = message.isPending || (aiEnabled && ai.isPending);
  // The message and its metadata settle together. Offline may reuse both cached
  // parts, but a ready message never mounts a separately loading child panel.
  const settled = loaded && (!aiEnabled || ai.isSuccess || (offline && ai.data)) && (offline || !failed);
  const item = settled ? {kind: 'mail' as const, row: loaded} : null;
  const client = useQueryClient();
  const {show} = useSnackbar();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {heading.current?.focus({preventScroll: true});}, [item?.row.id]);
  const unread = item?.row.unread;
  useEffect(() => {
    if (offline || !unread) return;
    let viewing = true;
    void markLifeMailOpened(client, demo, id).catch(() => {
      if (viewing) show({message: 'Could not mark this message as read.'});
    });
    return () => {viewing = false;};
  }, [client, demo, id, offline, show, unread]);
  const retry = () => {
    if (message.isError) void message.refetch();
    if (aiEnabled && ai.isError) void ai.refetch();
  };
  return <LifePanel page="mail" label="Indexed message" onBack={onBack} title={v12On() ? 'Message' : undefined}
    parent={v12On() ? 'Mail' : undefined} actions={v12On() ? [] : undefined} menuLabel="Mail actions" menu={item ? [
      {label: 'Add as task', icon: <ListPlus/>, disabled: offline, onClick: () => actions.choose(item, 'task')},
      {label: 'Add to calendar', icon: <CalendarPlus/>, disabled: offline, onClick: () => actions.choose(item, 'calendar')},
      {label: 'Dismiss', icon: <X/>, disabled: offline, onClick: () => actions.perform(item, {type: 'dismiss'})},
      information,
    ] : [information]}>
    {offline && <Banner kind="offline" detail={item
      ? 'Showing the message already loaded on this device.' : 'Reconnect to load this message.'}/>}
    {!offline && !failed && loading && <Skeleton label="Loading message" rows={2}/>}
    {!offline && failed && <Banner kind="error" title="Message could not be loaded" onRetry={retry}/>}
    {!offline && message.isSuccess && !loaded && <LifeEmpty title="Message unavailable"
      action={{label: 'Back to mail', onClick: onBack}}/>}
    {item && <>
      <h2 className="life-v8-title" tabIndex={-1} ref={heading}>{item.row.subject}</h2>
      <LifeItemDetail item={item} zone={zone} offline={offline} actions={actions}/>
      {aiEnabled && ai.data && <MailAiDetail key={item.row.id} row={item.row} data={ai.data} offline={offline}/>}
      <Link className="v8-control v8-action-button" to="/life?calendar=1">View saved calendar details</Link>
    </>}
    <LifeActionSheets actions={actions} zone={zone} offline={offline}/>
  </LifePanel>;
}

function MailV8() {
  const demo = getMode() === 'demo';
  const offline = useLifeOffline();
  const settings = useSettings(), zone = ownerZone(settings.data);
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const selected = params.get('message');
  const [filter, setFilter] = useState<V8MailFilter>('All');
  const [tags, setTags] = useState<readonly MailRuleKind[]>([]);
  const [search, setSearch] = useState('');
  const [showInformation, setShowInformation] = useState(false);
  function closeMessage() {
    if (location.state?.lifeMailList === true) {
      void navigate(-1);
      return;
    }
    const next = new URLSearchParams(params);
    next.delete('message');
    setParams(next, {replace: true});
  }
  const actions = useLifeActions(demo, zone, item => {
    if (item.kind === 'mail' && item.row.id === selected) closeMessage();
  });
  function openMessage(id: string) {
    const next = new URLSearchParams(params);
    next.set('message', id);
    setParams(next, {state: {lifeMailList: true}});
  }
  const information = {label: 'Mail index information', icon: <Info/>, onClick: () => setShowInformation(true)};
  return <>
    {selected ? <MailDetailV8 id={selected} demo={demo} zone={zone} offline={offline} actions={actions}
      information={information} onBack={closeMessage}/> :
      <MailListV8 demo={demo} zone={zone} offline={offline} actions={actions}
        information={information} onOpen={openMessage} filter={filter} setFilter={setFilter} search={search} setSearch={setSearch}
        tags={tags} setTags={setTags} onBack={() => void navigate('/life')}/>}
    <Sheet open={showInformation} title="Mail index" onClose={() => setShowInformation(false)} cancelLabel={v12On() ? undefined : 'Close'} initialDetent="peek">
      <p>Lemma indexes the sender, subject and a short snippet. Full messages stay with their provider.</p>
      <p>Unread shows messages you haven’t opened in Life. Your mail provider manages its own read status.</p>
    </Sheet>
  </>;
}

export default function Mail() {
  useSurfaceBeta();
  return <LifeGate>{isFlagOn('v8Look') ? <MailV8/> : <IndexedMail/>}</LifeGate>;
}
