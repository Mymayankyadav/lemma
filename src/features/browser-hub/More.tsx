import {Activity, BookOpen, CalendarDays, ChartColumn, ChevronRight, Clock, Dumbbell, Globe, Inbox, Layers, ListTodo, Network, NotebookPen, Search, Settings, ShieldCheck, Smartphone, Workflow, type LucideIcon} from 'lucide-react';
import {Fragment, useEffect, useLayoutEffect, useRef, useState, type MouseEvent} from 'react';
import {Link, useLocation, useNavigate} from 'react-router';
import {openSearch} from '../../app/v7/PageHeaders';
import {AppBar, Banner, ListRow} from '../../ui/v8';
import {attentionText, useNavigationAttention} from './navigationAttention';
import {browserLastTabAvailable, openBrowser} from '../../platform/browser';
import {openPhoneData, phoneDataEntryAvailable} from '../../platform/phoneData';
import {isFlagOn} from '../../flags';
import {recentSession} from '../../ui/v7/recentScope';
import {toast} from '../../ui/Toast';
import './more.css';
import {v12On} from '../../ui/v12/flag';
import {useDetailBack} from '../../app/v7/useDetailBack';

const destinations: readonly {
  to: string;
  label: string;
  subtitle: string;
  Icon: LucideIcon;
  attention?: 'life' | 'security';
}[] = [
  {to: '/life', label: 'Life', subtitle: 'Activity, mail and connected sources', Icon: Activity, attention: 'life'},
  {to: '/insights', label: 'Progress', subtitle: 'Review your learning activity', Icon: ChartColumn},
  {to: '/calendar', label: 'Calendar', subtitle: 'See your day and upcoming blocks', Icon: CalendarDays},
  {to: '/read', label: 'Reader', subtitle: 'Continue reading your books and papers', Icon: BookOpen},
  {to: '/tasks', label: 'Tasks', subtitle: 'Pick up your next action', Icon: ListTodo},
  {to: '/more/notebook', label: 'Notebook', subtitle: 'Capture or revisit a quick note', Icon: NotebookPen},
  {to: '/settings?section=security', label: 'Security', subtitle: 'AI access, site rules and activity', Icon: ShieldCheck, attention: 'security'},
  {to: '/settings', label: 'Settings', subtitle: 'Manage your Lemma workspace', Icon: Settings},
];

function MoreDestinations() {
  const counts = useNavigationAttention();
  const v12 = v12On(), goBack = useDetailBack('/');
  const navigate = useNavigate(), scope = recentSession(), opening = useRef(false);
  const location = useLocation(), visit = useRef<object | null>(null);
  const [phoneData, setPhoneData] = useState(false), openingPhoneData = useRef(false);
  useLayoutEffect(() => {
    visit.current = {};
    return () => {visit.current = null;};
  }, [location.key]);
  // OS-L61: Phone data appears only in an Android app that can open its phone data screen (A29).
  useEffect(() => {
    let live = true;
    void phoneDataEntryAvailable().then(available => {if (live) setPhoneData(available);});
    return () => {live = false;};
  }, []);
  function openPhoneDataScreen() {
    const openedFrom = visit.current;
    if (openingPhoneData.current || !openedFrom) return;
    openingPhoneData.current = true;
    void openPhoneData().then(result => {
      if (result === 'failed' && visit.current === openedFrom) toast('Could not open Phone data. Try again.', {tone: 'danger'});
    }).finally(() => {openingPhoneData.current = false;});
  }
  function openNativeBrowser(event: MouseEvent<HTMLAnchorElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
      || !isFlagOn('browserLinks') || !browserLastTabAvailable()) return;
    event.preventDefault();
    const openedFrom = visit.current;
    if (opening.current || !openedFrom || scope !== recentSession()) return;
    opening.current = true;
    void openBrowser().then(result => {
      if (scope !== recentSession() || visit.current !== openedFrom) return;
      if (result === 'unsupported') void navigate('/browser');
      else if (result === 'failed') toast('Could not open Lemma’s browser. Try again.', {tone: 'danger'});
    }).finally(() => {opening.current = false;});
  }
  return <main id="main-content" className="v7-page workspace-more">
    {/* V12 (frame more): a detail screen with Back. */}
    <AppBar title="More" onBack={v12 ? goBack : undefined} actions={[{label: 'Search', icon: <Search/>, onClick: openSearch}]}/>
    <p className="workspace-more-intro">Your spaces and workspace settings</p>
    <section className="workspace-more-browser" aria-labelledby="more-browser-title">
      <div className="workspace-more-browser-heading"><Globe aria-hidden="true"/>
        <div><h2 id="more-browser-title">Browser and Claude</h2><p>Pick up your tabs, saved pages and Drive tasks.</p></div>
      </div>
      <div className="workspace-more-browser-actions">
        <Link to="/browser" className="v8-control v8-action-button workspace-more-open" onClick={openNativeBrowser}><Globe aria-hidden="true"/>Open Browser</Link>
        <Link to="/browser?section=drive" className="v8-control v8-action-button"><Workflow aria-hidden="true"/>Drive tasks</Link>
      </div>
    </section>
    {counts.failed && <Banner kind="error" title="Could not refresh attention counts" onRetry={counts.retry}/>}
    <h2 className="workspace-more-heading">Spaces</h2>
    <nav className="workspace-more-list" aria-label="More destinations">
      {destinations.map(({to, label, subtitle, Icon, attention}) => {
        const count = attention ? counts[attention] : 0;
        const readerOff = label === 'Reader' && !isFlagOn('reader');
        return <Fragment key={to}>
          <Link to={readerOff ? '/more/availability/reader' : to} className="workspace-more-link" aria-label={label}
            aria-description={count > 0 ? attentionText(count) : undefined}>
            <ListRow title={label} subtitle={readerOff ? 'Reader is turned off on this device' : subtitle} leading={<Icon size={18}/>} value={
              <span className="workspace-more-value" aria-hidden="true">
                {count > 0 && <span className="workspace-more-count"><span className="workspace-more-dot"/>{count}</span>}
                <ChevronRight size={16}/>
              </span>
            }/>
          </Link>
          {to === '/life' && phoneData && <button type="button" className="workspace-more-link" data-more-phone-data=""
            aria-label="Phone data" onClick={openPhoneDataScreen}>
            <ListRow title="Phone data" subtitle="Health Connect, screen time and mail on this phone" leading={<Smartphone size={18}/>}
              value={<span className="workspace-more-value" aria-hidden="true"><ChevronRight size={16}/></span>}/>
          </button>}
        </Fragment>;
      })}
    </nav>
  </main>;
}

/** V12 (frame more, VP01): More as the frame draws it: the intro with Search, the Browser and Claude panel, then Spaces,
 *  Workspace and Study tools as plain rows (title, support line, chevron) and tiles. Same destinations and behaviour
 *  as the v8 list; Goals & habits and Mindful practice open their "Coming soon" screens. */
const v12Spaces: readonly {to: string; label: string; subtitle: string; attention?: 'life' | 'security'}[] = [
  {to: '/read', label: 'Reader', subtitle: 'Continue a book or crash plan'},
  {to: '/calendar', label: 'Calendar', subtitle: 'See your day and upcoming blocks'},
  {to: '/tasks', label: 'Tasks', subtitle: 'Pick up your next action'},
  {to: '/life', label: 'Life', subtitle: 'Daily notes and phone highlights', attention: 'life'},
  {to: '/insights', label: 'Analytics', subtitle: 'Review activity, goals and habits'},
  {to: '/projects', label: 'Path files', subtitle: 'Browse files in your study paths'},
  {to: '/more/notebook', label: 'Notebook', subtitle: 'Capture or revisit a note'},
];
const v12Workspace: readonly {to: string; label: string; subtitle: string; attention?: 'life' | 'security'}[] = [
  {to: '/life/memory', label: 'Memory', subtitle: 'Review saved memories'},
  {to: '/connections', label: 'Connections', subtitle: 'Manage linked services'},
  {to: '/settings?section=security', label: 'Security', subtitle: 'Devices and access', attention: 'security'},
  {to: '/settings', label: 'Settings', subtitle: 'Appearance and preferences'},
];
const v12Tools: readonly {to: string; label: string; Icon: LucideIcon}[] = [
  {to: '/cards', label: 'Cards', Icon: Layers},
  {to: '/atlas', label: 'Atlas', Icon: Network},
  {to: '/practice', label: 'Practice', Icon: Dumbbell},
  {to: '/proposals', label: 'Inbox', Icon: Inbox},
  {to: '/log', label: 'Time log', Icon: Clock},
];

function MoreV12() {
  const counts = useNavigationAttention();
  const goBack = useDetailBack('/');
  const navigate = useNavigate(), scope = recentSession(), opening = useRef(false);
  const location = useLocation(), visit = useRef<object | null>(null);
  const [phoneData, setPhoneData] = useState(false), openingPhoneData = useRef(false);
  useLayoutEffect(() => {
    visit.current = {};
    return () => {visit.current = null;};
  }, [location.key]);
  useEffect(() => {
    let live = true;
    void phoneDataEntryAvailable().then(available => {if (live) setPhoneData(available);});
    return () => {live = false;};
  }, []);
  function openPhoneDataScreen() {
    const openedFrom = visit.current;
    if (openingPhoneData.current || !openedFrom) return;
    openingPhoneData.current = true;
    void openPhoneData().then(result => {
      if (result === 'failed' && visit.current === openedFrom) toast('Could not open Phone data. Try again.', {tone: 'danger'});
    }).finally(() => {openingPhoneData.current = false;});
  }
  function openNativeBrowser(event: MouseEvent<HTMLAnchorElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
      || !isFlagOn('browserLinks') || !browserLastTabAvailable()) return;
    event.preventDefault();
    const openedFrom = visit.current;
    if (opening.current || !openedFrom || scope !== recentSession()) return;
    opening.current = true;
    void openBrowser().then(result => {
      if (scope !== recentSession() || visit.current !== openedFrom) return;
      if (result === 'unsupported') void navigate('/browser');
      else if (result === 'failed') toast('Could not open Lemma’s browser. Try again.', {tone: 'danger'});
    }).finally(() => {opening.current = false;});
  }
  const row = ({to, label, subtitle, attention}: {to: string; label: string; subtitle: string; attention?: 'life' | 'security'}) => {
    const count = attention ? counts[attention] : 0;
    const readerOff = label === 'Reader' && !isFlagOn('reader');
    return <li key={to}>
      <Link to={readerOff ? '/more/availability/reader' : to} className="v12-row" aria-label={label}
        aria-description={count > 0 ? attentionText(count) : undefined}>
        <span className="v12-row-copy"><span className="v12-row-title">{label}</span>
          <span className="v12-row-sub">{readerOff ? 'Reader is turned off on this device' : subtitle}</span></span>
        <span className="v12-row-end" aria-hidden="true">{count > 0 && <span className="workspace-more-count"><span className="workspace-more-dot"/>{count}</span>}<ChevronRight/></span>
      </Link>
    </li>;
  };
  return <main id="main-content" className="v7-page workspace-more workspace-more-v12">
    <AppBar title="More" onBack={goBack}/>
    <div className="v12-body">
      <div className="v12-intro">
        <p className="v12-support">Your spaces and workspace settings</p>
        <button type="button" className="v12-btn v12-quiet v12-icon-only" aria-label="Search workspace" aria-haspopup="dialog"
          data-v7-search-opener="" onClick={openSearch}><Search aria-hidden="true"/></button>
      </div>
      <section className="v12-card v12-edge workspace-more-v12-browser" aria-labelledby="more-browser-title">
        <h2 id="more-browser-title" className="v12-section-title">Browser and Claude</h2>
        <p className="v12-support">Pick up your tabs, saved pages and Drive tasks.</p>
        <div className="v12-actions-row">
          <Link to="/browser" className="v12-btn v12-primary" onClick={openNativeBrowser}><Globe aria-hidden="true"/>Open Browser</Link>
          <Link to="/browser?section=drive" className="v12-btn v12-quiet"><Workflow aria-hidden="true"/>Drive tasks</Link>
        </div>
      </section>
      {counts.failed && <Banner kind="error" title="Could not refresh attention counts" onRetry={counts.retry}/>}
      <section className="v12-section" aria-labelledby="more-spaces-title">
        <h2 id="more-spaces-title" className="v12-section-title">Spaces</h2>
        <ul className="v12-rows" aria-label="Spaces">
          {v12Spaces.map(row)}
          {phoneData && <li><button type="button" className="v12-row" data-more-phone-data="" aria-label="Phone data" onClick={openPhoneDataScreen}>
            <span className="v12-row-copy"><span className="v12-row-title">Phone data</span>
              <span className="v12-row-sub">Health Connect, screen time and mail on this phone</span></span>
            <span className="v12-row-end" aria-hidden="true"><ChevronRight/></span>
          </button></li>}
        </ul>
        <div className="v12-entry-links">
          <Link to="/goals">Goals &amp; habits</Link>
          <Link to="/mindful">Mindful practice</Link>
        </div>
      </section>
      <section className="v12-section" aria-labelledby="more-workspace-title">
        <h2 id="more-workspace-title" className="v12-section-title">Workspace</h2>
        <ul className="v12-rows" aria-label="Workspace">{v12Workspace.map(row)}</ul>
      </section>
      <section className="v12-section" aria-labelledby="more-tools-title">
        <h2 id="more-tools-title" className="v12-section-title">Study tools</h2>
        <ul className="v12-tiles">{v12Tools.map(({to, label, Icon}) =>
          <li key={to}><Link to={to} className="v12-tile" aria-label={label}><Icon aria-hidden="true"/><span>{label}</span></Link></li>)}</ul>
      </section>
    </div>
  </main>;
}

export default function More() {
  return v12On() ? <MoreV12/> : <MoreDestinations/>;
}
