import {useEffect, useState} from 'react';
import {authGeneration, authOwner} from '../../data/authBoundary';
import {liveClient} from '../../data/live/client';
import {useInfiniteQuery} from '@tanstack/react-query';
import {isFlagOn} from '../../flags';
import {canonicalZone} from '../../lib/format';
import {Button, Skeleton} from '../../ui/v7/components';
import {Banner, Skeleton as V8Skeleton} from '../../ui/v8/Feedback';
import {securityRpc, type AuditFilters, type AuditLine, type BrowserAuditEvent, type Connection} from './data';
import {exactOrigin} from './origin';

const calls: Record<string, string> = {
  life_context: 'Read Life context', life_search: 'Searched Life items', life_get: 'Read a Life item',
  propose: 'Left an Inbox proposal', access: 'Checked Life access', browser_read: 'Read the browser',
  browser_act: 'Ran a browser step', lookup: 'Looked up a connected source',
  'life.context.read': 'Read Life context', 'life.items.read': 'Read Life items', 'life.propose': 'Left an Inbox proposal',
  'life.browser': 'Used browser access', 'life.watch': 'Watched the browser', 'life.lookup': 'Used lookup access',
};
const kinds = {
  life_context: calls.life_context,
  life_items: 'Life item activity',
  life_search: calls.life_search,
  life_get: calls.life_get,
  propose: calls.propose,
  access: calls.access,
  browser: 'Browser activity',
  browser_read: calls.browser_read,
  browser_act: calls.browser_act,
  lookup: 'Lookup activity',
};
const access: Record<string, string> = {
  status: 'Checked Life access', stop: 'Stopped Life access', drive: 'Requested Drive',
  watch: 'Requested Watch', lookup: 'Requested a lookup window',
};
const reads: Record<string, string> = {
  attach: 'Joined a browser session', next: 'Checked browser events', snapshot: 'Read a page',
  tabs: 'Listed browser tabs', history: 'Read browser history', screenshot: 'Looked at the page',
};
const steps: Record<string, string> = {
  navigate: 'Opened a page', click: 'Clicked a target', fill_text: 'Entered text', select: 'Selected an option', scroll: 'Scrolled the page',
  secure_fill: 'Requested a secure fill',
};
const lookups: Record<string, string> = {
  request: 'Requested a lookup window', task_get: 'Checked lookup task status',
  task_update: 'Requested a lookup task update', task_cancel: 'Requested a lookup task cancellation',
};
const outcomes: Record<string, string> = {
  served: 'Allowed', done: 'Allowed', allowed: 'Allowed', applied: 'Allowed', denied: 'Blocked', refused: 'Blocked',
  blocked: 'Blocked', waiting_for_owner: 'Waiting for you', handed_over: 'Your turn', paused: 'Paused',
  stale_ref: 'Page changed', needs_phone: 'Phone unavailable', needs_you: 'Needs your help',
  expired: 'Expired', budget_exceeded: 'Limit reached', pending: 'Waiting for the phone',
  complete: 'Allowed', cancelled: 'Cancelled', unreported: 'Awaited a result',
  passkey_required: 'Waiting for your passkey', code_waiting: 'Waiting for a code',
  your_turn_payment: 'Your turn in your UPI app', filled: 'Filled', declined: 'Declined',
};
const browserEvents: Record<BrowserAuditEvent, string> = {
  code_filled: 'Code filled', password_filled: 'Password filled',
  approved_with_passkey: 'Approved with passkey', paid_in_upi_app: 'Paid in your UPI app (you)',
};

const label = (labels: Record<string, string>, key: string) => Object.hasOwn(labels, key) ? labels[key] : undefined;

const siteOperations = {request: 'Requested site access', grant: 'Granted site access', refusal: 'Refused site access', revoke: 'Revoked site access'};
const siteLevels = {'read-only': 'Read only', everyday: 'Everyday', transaction: 'Transactions'};
const siteDurations = {session: 'This session', 'until-revoked': 'Until revoked', installed: 'While installed'};
const siteSources = {phone: 'Phone', ipad: 'iPad', web: 'Web', mcp: 'MCP', app: 'App'};


type StepDetail = {id:string;kind:string;detail:Record<string,unknown>;screenshot_path?:string | null};
type DetailedAuditLine = AuditLine & {stepDetail?:StepDetail};

const detailLabels: Record<string,string> = {
  check:'Changed a checkbox', back:'Went back', forward:'Went forward', reload:'Reloaded the page',
  tab_switch:'Switched tabs', tab_close:'Closed a tab', type_focused:'Entered text in the focused field',
  wait:'Waited', drag:'Dragged on the page', scroll_at:'Scrolled part of the page', screenshot:'Looked at the page',
};
const point = (x:unknown,y:unknown) => typeof x === 'number' && typeof y === 'number' &&
  Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x <= 4096 && y <= 4096 ? `${x}, ${y}` : null;
const driveKeys = new Set(['Enter','Escape','Tab','Shift+Tab','Backspace','Delete','ArrowUp','ArrowDown',
  'ArrowLeft','ArrowRight','Home','End','PageUp','PageDown','Space']);

export function browserDetailTitle(row:StepDetail): string | undefined {
  const {kind,detail} = row;
  if (kind === 'tap') {
    const where = point(detail.x,detail.y);
    const tap = detail.count === 2 ? 'Tapped twice on the page' : 'Tapped on the page';
    return where ? tap+' at '+where : tap;
  }
  if (kind === 'drag') {
    const start = point(detail.from_x,detail.from_y);
    const end = point(detail.to_x,detail.to_y);
    return start && end ? `Dragged on the page from ${start} to ${end}` : 'Dragged on the page';
  }
  if (kind === 'scroll_at') {
    const where = point(detail.x,detail.y);
    return where ? 'Scrolled part of the page at '+where : 'Scrolled part of the page';
  }
  if (kind === 'key') {
    if (typeof detail.key !== 'string' || !driveKeys.has(detail.key)) return 'Pressed a key';
    const repeat = detail.repeat;
    return 'Pressed '+detail.key+(typeof repeat === 'number' && Number.isInteger(repeat) && repeat >= 2 &&
      repeat <= 10 ? ` ${repeat} times` : '');
  }
  if (kind === 'wait' && typeof detail.ms === 'number' && Number.isInteger(detail.ms) &&
      detail.ms >= 100 && detail.ms <= 5000) return `Waited ${detail.ms} ms`;
  if (typeof detail.tab === 'string' && /^t[1-5]$/.test(detail.tab)) {
    if (kind === 'tab_switch') return 'Switched to tab '+detail.tab;
    if (kind === 'tab_close') return 'Closed tab '+detail.tab;
  }
  if (kind === 'go' || kind === 'tab_open') {
    const fallback = kind === 'go' ? 'Opened a page' : 'Opened a tab';
    // Navigation can visit HTTP too. Display only a canonical origin, without
    // relaxing the HTTPS-only site permission and approval checks.
    if (typeof detail.url !== 'string') return fallback;
    try {
      const url = new URL(detail.url);
      if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.origin !== detail.url) return fallback;
      return 'Opened '+url.host+(kind === 'tab_open' ? ' in a new tab' : '');
    } catch { return fallback; }
  }
  if (kind === 'check' && typeof detail.checked === 'boolean') return detail.checked ? 'Checked a checkbox' : 'Unchecked a checkbox';
  return label(detailLabels,kind) ?? label(steps,kind);
}

function ScreenshotThumbnail({path,generation,v12}: {path:string;generation:number;v12:boolean}) {
  const [signed,setSigned] = useState<string|null>(null);
  const [expanded,setExpanded] = useState(false);
  useEffect(() => {
    let active = true;
    const owner = authOwner();
    setSigned(null);
    // The private Storage policy also checks the first-party owner and the
    // committed screenshot receipt. Never use an arbitrary URL from a row.
    if (owner && authGeneration() === generation && path.startsWith('browser-screens/'+owner.toLowerCase()+'/') &&
        /^browser-screens\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.jpg$/u.test(path)) {
      void (async () => {
        try {
          const {data,error} = await liveClient().storage.from('owner-captures').createSignedUrl(path,60);
          if (active && authGeneration() === generation && authOwner() === owner && !error && data?.signedUrl) setSigned(data.signedUrl);
        } catch { /* An unavailable image must not hide its audit receipt. */ }
      })();
    }
    return () => {active = false;};
  },[path,generation,expanded]);
  return <div>
    <button type="button" className={v12 ? 'v8-control' : undefined}
      aria-expanded={expanded} aria-label={expanded ? 'Close screenshot' : 'Open screenshot'}
      onClick={() => setExpanded(value => !value)}>
      {signed && <img src={signed} alt="Drive screenshot" referrerPolicy="no-referrer"
        style={{display:'block',width:expanded ? '100%' : 112,maxWidth:'100%',height:'auto',borderRadius:8}}/>}
      {expanded ? 'Close screenshot' : 'Open screenshot'}
    </button>
    {!signed && <small>Screenshot unavailable</small>}
  </div>;
}

export function auditText(row: DetailedAuditLine) {
  const site = row.site_access;
  const operation = row.operation ?? '';
  if ((row.tool === 'browser_request_site' || row.tool === 'site_access_revoke') && site && exactOrigin(site.origin)) {
    const title = label(siteOperations, operation);
    if (title) return {title, site: [site.origin, label(siteLevels, site.level ?? ''), label(siteDurations, site.duration ?? ''),
      label(siteSources, site.source)].filter(Boolean).join(' · '), outcome: label(outcomes, row.outcome) ?? 'Recorded'};
  }
  if (row.tool === 'browser_act' && row.event && exactOrigin(row.origin)) {
    const title = label(browserEvents, row.event);
    if (title) return {title, site: new URL(row.origin).host};
  }
  const exact = row.stepDetail && (row.tool === 'browser_act' || row.tool === 'browser_read') ? browserDetailTitle(row.stepDetail) : undefined;
  const title = exact ?? (row.tool === 'lookup' ? label(lookups, operation) :
    row.tool === 'access' ? label(access, operation) : row.tool === 'browser_read' ? label(reads, operation) :
    row.tool === 'browser_act' ? label(steps, operation) : undefined);
  return {title: title ?? label(calls, row.tool) ?? 'Checked an AI permission', outcome: label(outcomes, row.outcome) ?? 'Recorded'};
}

const timeLabel = new Intl.DateTimeFormat(undefined, {dateStyle: 'medium', timeStyle: 'short'});
const timeZone = canonicalZone(timeLabel.resolvedOptions().timeZone);

export function WhatItSaw({connections, generation, demo}: {connections: Connection[]; generation: number; demo: boolean}) {
  const v8 = isFlagOn('v8Look');
  const v12 = v8 && isFlagOn('v12Look');
  const [filters, setFilters] = useState<AuditFilters>({day: '', client: '', kind: ''});
  const history = useInfiniteQuery({
    queryKey: ['life-security-audit', generation, timeZone, filters],
    initialPageParam: null as Pick<AuditLine, 'at' | 'id'> | null,
    queryFn: async ({signal, pageParam}): Promise<DetailedAuditLine[]> => {
      if (demo) return [];
      const lines = await securityRpc<AuditLine[]>('life_security_audit', {
      p_day: filters.day || null, p_client: filters.client || null, p_kind: filters.kind || null,
      p_before_at: pageParam?.at ?? null, p_before_id: pageParam?.id ?? null,
      p_time_zone: timeZone,
      }, signal);
      const ids = lines.filter(line => (line.tool === 'browser_act' && !line.event) ||
        (line.tool === 'browser_read' && line.operation === 'screenshot' && line.outcome === 'done')).map(line => line.id);
      if (!ids.length) return lines;
      // Older deployments lack this additive RPC. Keep existing audit rows visible.
      const details = await securityRpc<StepDetail[]>('life_security_browser_details',{p_ids:ids},signal).catch(() => []);
      signal.throwIfAborted();
      const byId = new Map(details.filter(row => row && typeof row.kind === 'string' && row.detail &&
        typeof row.detail === 'object' && !Array.isArray(row.detail)).map(row => [row.id,row]));
      return lines.map(line => ({...line,stepDetail:byId.get(line.id)}));
    },
    getNextPageParam: (page) => page.length === 100 ? {at: page[99].at, id: page[99].id} : undefined,
  });
  const update = (name: keyof AuditFilters, value: string) => setFilters(current => ({...current, [name]: value}));
  const labels = new Map(connections.map(client => [client.id, client.label]));
  const groups = new Map<string, DetailedAuditLine[]>();
  for (const line of history.data?.pages.flat() ?? []) {
    const session = line.session ?? '';
    const group = groups.get(session);
    if (group) group.push(line);
    else groups.set(session, [line]);
  }
  return <section className="life-security-panel" aria-labelledby="life-audit-heading" data-setting-id={v8 ? 'audit' : undefined}>
    <h2 id="life-audit-heading" data-setting-id={v8 ? 'what-claude-saw' : undefined}>{v8 ? 'What Claude saw' : 'What it saw'}</h2>
    <div className="life-security-filters">
      <label>Day<input type="date" value={filters.day} onChange={event => update('day', event.target.value)}/></label>
      <label>Connection<select value={filters.client} onChange={event => update('client', event.target.value)}>
        <option value="">All connections</option>
        {connections.map(client => <option key={client.id} value={client.id}>{client.label}</option>)}
      </select></label>
      <label>Kind<select value={filters.kind} onChange={event => update('kind', event.target.value)}>
        <option value="">All activity</option>
        {Object.entries(kinds).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
      </select></label>
    </div>
    {history.isPending && (v8 ? <V8Skeleton label="Loading AI activity…"/> : <Skeleton/>)}
    {history.isError && (v8 ? <Banner kind="error" title="Could not load AI activity" onRetry={() => void history.refetch()}/> :
      <div role="alert"><p>Could not load AI activity.</p><Button onClick={() => void history.refetch()}>Retry</Button></div>)}
    {history.data && !groups.size && <p>No AI activity for these filters.</p>}
    {[...groups].map(([session, lines]) => <div key={session} className="life-security-audit-group">
      {session && <h3>Browser session <time dateTime={lines[0].at}>{timeLabel.format(Date.parse(lines[0].at))}</time></h3>}
      <ol className="life-security-audit">{lines.map(line => {
        const {title, outcome, site} = auditText(line);
        return <li key={line.id}>
          <div><strong>{title}</strong><small><time dateTime={line.at}>{timeLabel.format(Date.parse(line.at))}</time>
            {site ? ' · ' + site : ''}
            {line.client && labels.get(line.client) ? ' · ' + labels.get(line.client) : ''}</small></div>
          {outcome && <span className="life-security-state">{outcome}</span>}
          {line.stepDetail?.screenshot_path && <ScreenshotThumbnail key={line.stepDetail.screenshot_path}
            path={line.stepDetail.screenshot_path} generation={generation} v12={v12}/>}
        </li>;
      })}</ol>
    </div>)}
    {history.hasNextPage && <Button disabled={history.isFetchingNextPage} onClick={() => void history.fetchNextPage()}>
      {history.isFetchingNextPage ? 'Loading earlier activity…' : 'Show earlier activity'}
    </Button>}
  </section>;
}
