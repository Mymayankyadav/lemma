import {AiSettingsPanel,aiSettingsSearchRows} from './AiSettings';
import {Suspense, useCallback, useEffect, useRef, useState} from 'react';
import {Bell, CalendarClock, ChevronRight, Clock, Database, FileText, FlaskConical, Globe, Link2, MessageCircle, MessageSquareText, Palette, Search, Shapes, ShieldCheck, Sun} from 'lucide-react';
import {Link, Navigate, useLocation, useNavigate, useNavigationType, useSearchParams} from 'react-router';
import {setSurfaceBeta} from '../../../app/surfaceBeta';
import {openSearch} from '../../../app/v7/PageHeaders';
import {setOsNavigation, useOsNavigation} from '../../../app/v7/osNavPreference';
import {useDetailBack} from '../../../app/v7/useDetailBack';
import {useMinWidth} from '../../../app/v7/useMinWidth';
import {retryNamed} from '../../../app/lazyModule';
import {useSettings, useSubjects} from '../../../data/hooks';
import {getMode} from '../../../data/mode';
import {isFlagOn} from '../../../flags';
import {isNative} from '../../../platform/native';
import {browserSettingsOpen} from '../../../platform/browser';
import {useToast} from '../../../ui/Toast';
import {MEANING_ICON} from '../../../ui/v7/meanings';
import {AppBar, Banner, Segmented, Skeleton, useSnackbar, useUndo} from '../../../ui/v8';
import {v12On} from '../../../ui/v12/flag';
import {setHideLifeOnToday, useHideLifeOnToday} from '../../life/todayPreference';
import {setBrowserLinkPreference} from '../../mini/browserPreferences';
import {SafetyCheck} from '../../security/SafetyCheck';
import {SecurityCentre} from '../../security/SecurityCentre';
import StudyDefaults from '../v6/StudyDefaults';
import Activities from '../v6/Activities';
import {CaptureTokens} from '../v7/CaptureTokens';
import {DataAccount} from '../v7/DataAccount';
import {SearchPrivacy} from '../v7/SearchPrivacy';
import {PlanningLists, ReminderLists, StudyLists} from '../v7/SettingsLists';
import {browserLinkOptions, browserLinksTitle, nativeBrowserSettingsTitle, useBrowserSettings, type BrowserSettingsState} from '../browserSettings';
import {Appearance} from './Appearance';
import {captureTokenSettingPrefix} from './captureTokenMetadata';
import {PlanningGoalsV8} from './PlanningGoals';
import {SettingLink, SettingSelect, SettingSwitch, SettingsGroup} from './SettingControls';
import {useSettingsAutoSave} from './useSettingsAutoSave';
import {SettingsSearch, useSettingsIndex, useSettingsTarget} from './SettingsSearch';
import {SettingsDiagnostics} from './SettingsDiagnostics';
import {Subjects} from './Subjects';
import {useSettingsSignOut} from './useSettingsSignOut';
import {tutorConnectorHref, tutorConnectorStatus} from './TutorConnector';
import {MathInput, WritingAid} from './TutorInput';
import {providerNames, securityTitles, settingSections, settingsGroups, settingsSectionAvailable, settingsSectionValue, type SettingSection} from './settingsIndex';

const WorkflowHosts = retryNamed(() => import('../WorkflowHosts'), module => module.default);
const LifeIntegrations = retryNamed(() => import('../v7/LifeIntegrations'), module => module.default);
const PhoneAbout = retryNamed(() => import('../v7/PhoneSettings'), module => module.PhoneAbout);
const integrationsIndex = '/settings?section=integrations';

const aliases: Readonly<Record<string, {section: SettingSection; view?: string; setting?: string}>> = {
  beta: {section: 'advanced'}, connector: {section: 'security', view: 'connections', setting: 'tutor-connector'},
  focus: {section: 'study', setting: 'focus-mode'}, activities: {section: 'study', setting: 'activities'},
  notifications: {section: 'reminders', setting: 'allow-reminders'}, account: {section: 'data', setting: 'account'},
  export: {section: 'data', setting: 'backup'}, connections: {section: 'security', view: 'connections', setting: 'connections'},
};

const icons = {appearance: Palette, tutor: MessageCircle, study: MEANING_ICON.study, planning: CalendarClock, reminders: Bell,
  subjects: Shapes, data: Database, advanced: FlaskConical, security: ShieldCheck, privacy: ShieldCheck, integrations: Link2, browser: Globe};

function Browser({preference, showNativeSettings}: BrowserSettingsState) {
  const snackbar = useSnackbar();
  const {value, save} = useSettingsAutoSave({value: preference ?? 'mini', persist: next => {
    if (!setBrowserLinkPreference(next)) throw new Error('Could not save the browser preference.');
  }});
  async function openSettings() {
    if (await browserSettingsOpen() !== 'opened') snackbar.show({message: 'Could not open browser settings. Try again.'});
  }
  return <div className="v7-settings-body"><SettingsGroup title="On this device">
    {preference && <SettingSelect id="browser-link-destination" label={browserLinksTitle} options={browserLinkOptions}
      value={value} onChange={next => {void save(next);}} />}
    {showNativeSettings && <SettingLink id="open-browser-settings" label={nativeBrowserSettingsTitle} onOpen={() => {void openSettings();}} />}
  </SettingsGroup></div>;
}

function TodaySetting() {
  const hidden = useHideLifeOnToday(), undo = useUndo();
  return <SettingsGroup title="Today">
    <SettingSwitch id="hide-life-on-today" label="Hide Life on Today" checked={hidden}
      onChange={next => undo({message: 'Saved', apply: () => setHideLifeOnToday(next), revert: () => setHideLifeOnToday(hidden)})} />
  </SettingsGroup>;
}

const navigationOptions = [{value: 'A', label: 'Life and Progress'}, {value: 'B', label: 'Browser and More'}] as const;

function Advanced({beta, diagnostics, betaPage = false}: {beta: boolean; diagnostics: boolean; betaPage?: boolean}) {
  const navigation = useOsNavigation(), undo = useUndo(), snackbar = useSnackbar(), toast = useToast(), go = useNavigate();
  function changeBeta(next: boolean) {
    setSurfaceBeta(next);
    const action = {label: 'Undo', onClick: () => setSurfaceBeta(beta)};
    // Beta can turn off the v8 shell that hosts its snackbar. Keep Undo available in the replacement shell.
    if (isFlagOn('v8Look')) snackbar.show({message: 'Saved', action});
    else toast('Saved', {tone: 'success', action, duration: 5000});
  }
  if (diagnostics) return <SettingsDiagnostics />;
  return <div className="v7-settings-body">
    <SettingsGroup title="Beta testing">
      <SettingSwitch id="beta-testing" label="Beta testing" checked={beta} onChange={changeBeta} />
    </SettingsGroup>
    {beta && navigation && <SettingsGroup title="Main navigation" id="main-navigation">
      <Segmented label="Main navigation layout" options={navigationOptions} value={navigation}
        onChange={next => undo({message: 'Saved', apply: () => setOsNavigation(next), revert: () => setOsNavigation(navigation)})} />
    </SettingsGroup>}
    <SettingsGroup title={betaPage ? 'Diagnostics' : 'Tools'}>
      <SettingLink id="diagnostics" label="Stats for nerds" value={betaPage ? 'Inspect a planning example in Advanced' : 'Scheduling and model details'}
        onOpen={() => go('/settings?section=advanced&view=diagnostics')} />
    </SettingsGroup>
  </div>;
}

/** V12 (Q10, frame settings): four groups of separate pages, each row with the frame's line under its name. */
type V12IndexRow = {section: SettingSection; label?: string; line: string; href?: string; icon?: typeof Sun; tone?: 'accent'};
const v12IndexGroups: ReadonlyArray<{title: string; rows: readonly V12IndexRow[]}> = [
  {title: 'Personalize', rows: [
    {section: 'appearance', line: 'Palette, Quiet grounds and Today privacy', icon: Sun, tone: 'accent'},
    {section: 'reminders', line: 'Schedule, quiet hours and digests', icon: Clock},
    {section: 'subjects', line: 'Names, symbols and study areas'},
  ]},
  {title: 'Study', rows: [
    {section: 'tutor', line: 'Checkpoint chat, manual handoff and teaching style', icon: MessageSquareText, tone: 'accent'},
    {section: 'study', line: 'Recall, new cards and focus timing'},
    {section: 'planning', line: 'Working hours, weekly capacity and study goals'},
  ]},
  {title: 'Account and access', rows: [
    {section: 'data', line: 'Account, local notes and backup', icon: FileText},
    {section: 'integrations', label: 'Connections', line: 'Chat connectors and data sources', icon: Link2},
    {section: 'security', line: 'Review chat connection access', icon: ShieldCheck},
    {section: 'privacy', line: 'What search may read'},
    {section: 'browser', line: 'Links and the browser on this device'},
  ]},
  {title: 'Workspace options', rows: [
    {section: 'advanced', label: 'Beta', line: 'Navigation A and B', href: '/settings?section=advanced&view=beta'},
    {section: 'advanced', line: 'Stats for nerds and study diagnostics'},
  ]},
];
/** V12 (Q10): the bar titles of the pages that differ from their index names. */
const v12SectionTitles: Partial<Record<SettingSection, string>> = {
  tutor: 'Tutor settings', study: 'Study settings', integrations: 'Connections',
};

export default function SettingsV8({beta}: {beta: boolean}) {
  const [params] = useSearchParams(), location = useLocation(), navigation = useNavigationType(), go = useNavigate();
  const settings = useSettings(), subjects = useSubjects(), signOut = useSettingsSignOut(), snackbar = useSnackbar();
  const page = useRef<HTMLElement>(null), heading = useRef<HTMLHeadingElement>(null), searchInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const v12 = v12On();
  // V12 (Q10): on phones Settings pages are separate pages; from 900 px the sections list stays beside the page (Search and
  // the sections nav are real features the specs and owners use, whatever the frame draws).
  const split = useMinWidth(900);
  const requested = params.get('section');
  const view = params.get('view');
  const life = isFlagOn('life');
  const browser = useBrowserSettings();
  const availability = {life, universalSearch: isFlagOn('universalSearch'), browser};
  const aiSection = requested === 'ai' && isFlagOn('aiInbox');
  const section = requested && Object.hasOwn(settingSections, requested) && settingsSectionAvailable(requested as SettingSection, availability)
    ? requested as SettingSection : null;
  const shown = section ?? (split ? 'appearance' : null);
  const selectedSubject = section === 'subjects' ? subjects.data?.find(subject => subject.id === params.get('subject')) : undefined;
  const securityView = section === 'security' && view && Object.hasOwn(securityTitles, view) ? securityTitles[view as keyof typeof securityTitles] : null;
  const provider = params.get('provider');
  const providerTitle = section === 'integrations' && provider && Object.hasOwn(providerNames, provider) ? providerNames[provider as keyof typeof providerNames] : null;
  const diagnostics = section === 'advanced' && view === 'diagnostics';
  const betaPage = v12 && section === 'advanced' && view === 'beta';
  const sectionTitle = (item: SettingSection) => (v12 ? v12SectionTitles[item] : undefined) ?? settingSections[item];
  const selectedTitle = selectedSubject?.name ?? securityView ?? providerTitle ?? (diagnostics ? 'Stats for nerds' : betaPage ? 'Beta settings' : section ? sectionTitle(section) : 'Settings');
  const selectedGroup = settingsGroups.find(group => group.sections.some(item => item === section));
  // V12: the parent line names the page Back returns to (frames settings-*: "Settings", "Subjects", "Connections").
  const eyebrow = v12 ? selectedSubject ? 'Subjects' : securityView ? (securityView === securityTitles.connections ? 'Settings' : 'Security') : providerTitle ? 'Connections' : diagnostics ? 'Advanced settings' : section ? 'Settings' : undefined
    : selectedSubject ? 'Settings › Subjects' : securityView ? 'Settings › Security' : providerTitle ? 'Settings › Integrations' : diagnostics ? 'Settings › Advanced' :
    section && selectedGroup?.title !== selectedTitle ? `Settings › ${selectedGroup?.title}` : section ? 'Settings' : undefined;
  const backFallback = selectedSubject ? '/settings?section=subjects' : securityView ? '/settings?section=security' :
    diagnostics ? '/settings?section=advanced' : section ? '/settings' : '/';
  const detailBack = useDetailBack(backFallback);
  function back() {
    if (!providerTitle) {detailBack(); return;}
    // Only the provider picker knows that the previous entry is the list. Search and direct links return to the list explicitly.
    if (location.state?.fromIntegrationsIndex === true) go(-1);
    else go(integrationsIndex, {replace: true});
  }
  const targetId = params.get('setting') ?? (section === 'study' && params.get('advanced') === '1' ? 'review-tuning' : null);
  const captureSearchTarget = section === 'data' && isFlagOn('lifeCapture') && targetId?.startsWith(captureTokenSettingPrefix) === true;
  const securitySearchActive = Boolean(((split || !shown) && query.trim()) || (section === 'security' && targetId) || captureSearchTarget);
  const {rows: baseRows, context} = useSettingsIndex(settings.data, subjects.data, beta, Boolean(query.trim() || targetId), securitySearchActive, browser);
  const rows = [...baseRows, ...aiSettingsSearchRows(isFlagOn('aiInbox'))];
  const target = rows.find(row => row.id === targetId);
  useSettingsTarget(page, target, location.key);
  useEffect(() => {
    if (targetId === 'safety-check') setQuery('');
  }, [location.key, targetId]);
  const setHeading = useCallback((node: HTMLHeadingElement | null) => {
    heading.current = node;
    node?.setAttribute('data-setting-id', 'settings-section-heading');
  }, []);
  useEffect(() => {
    if (targetId || !location.state?.v7SearchDestination || navigation === 'POP') return;
    const frame = requestAnimationFrame(() => heading.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [location.key, location.state?.v7SearchDestination, navigation, targetId]);

  function openSettingsSearch() {
    if (searchInput.current) searchInput.current.focus();
    else go('/settings', {state: {focusSettingsSearch: true}});
  }

  if (requested && Object.hasOwn(aliases, requested)) {
    const alias = aliases[requested], next = new URLSearchParams(params);
    next.set('section', alias.section);
    if (alias.view) next.set('view', alias.view);
    if (alias.setting) next.set('setting', alias.setting);
    return <Navigate to={`/settings?${next}`} replace state={location.state} />;
  }

  if (aiSection) return <main id="main-content" className="v7-page v7-settings settings-v8" aria-label="AI">
    <AppBar title="AI" eyebrow="Settings" onBack={()=>go('/settings')}/><AiSettingsPanel/>
  </main>;

  function contents(current: SettingSection) {
    const data = settings.data;
    if (current === 'advanced') return <Advanced beta={beta} diagnostics={diagnostics} betaPage={betaPage} />;
    if (current === 'security') return <SecurityCentre />;
    if (current === 'privacy') return <SearchPrivacy v8 />;
    if (current === 'browser') return <Browser {...browser} />;
    if (current === 'integrations') return <Suspense fallback={<Skeleton label="Loading integrations" />}><LifeIntegrations />{!providerTitle && <WorkflowHosts />}</Suspense>;
    if (!data) return settings.isError ? <Banner kind="error" title="Could not load settings" onRetry={() => {void settings.refetch();}} /> : <Skeleton />;
    switch (current) {
      case 'appearance': return <div className="v7-settings-body"><Appearance settings={data} />{life && <TodaySetting />}</div>;
      case 'tutor': return <div className="v7-settings-body">
        <SettingsGroup title="Checkpoint tutor">
          {context.tutorChat && <>
            <div className="settings-tutor-info" data-setting-id="checkpoint-chat"><strong>Checkpoint chat</strong><p>Ask your connected tutor to reply inside the checkpoint.</p></div>
            <div className="settings-tutor-info" data-setting-id="manual-handoff"><strong>Manual handoff</strong><p>Copy a question to your chat or import a reply.</p></div>
            <div className="settings-tutor-info" data-setting-id="chatgpt-plan"><strong>ChatGPT plan on this phone</strong><p>Unavailable pending provider approval.</p></div>
          </>}
          <SettingLink label="Study tutor connector" id="tutor-connector-link" value={tutorConnectorStatus(data)} onOpen={() => go(tutorConnectorHref)} />
        </SettingsGroup>
        <StudyDefaults v7 settings={data} part="tutor" />
        <MathInput /><WritingAid />
      </div>;
      case 'subjects': return subjects.isPending ? <Skeleton label="Loading subjects" /> : subjects.isError ?
        <Banner kind="error" title="Could not load subjects" onRetry={() => {void subjects.refetch();}} /> :
        <Subjects settings={data} rows={subjects.data ?? []} selected={selectedSubject} />;
      case 'study': return <div className="v7-settings-body">
        <StudyLists settings={data} onAdvanced={() => go('/settings?section=study&setting=review-tuning')} />
        <StudyDefaults v7 settings={data} part="study" /><Activities v7 />
      </div>;
      case 'planning': return <div className="v7-settings-body">
        <PlanningLists settings={data} capacityRequested={params.get('capacity') === '1'} /><PlanningGoalsV8 />
      </div>;
      case 'reminders': return <ReminderLists settings={data} />;
      case 'data': return <div className="v7-settings-body">
        <DataAccount demo={getMode() === 'demo'} signingOut={signOut.isPending} onSignOut={() => {
          void signOut.signOut().then(done => {if (done) go('/sign-in');}, () => snackbar.show({message: 'Could not sign out.'}));
        }} />
        {!life && <Suspense fallback={null}><WorkflowHosts /></Suspense>}
        {isFlagOn('lifeCapture') && <CaptureTokens searchTarget={captureSearchTarget} />}
        {isNative() && <Suspense fallback={null}><PhoneAbout /></Suspense>}
      </div>;
    }
  }

  function v12Index() {
    // The frames draw no search box on the index; it stays, because Settings search is found by it (mini-browser spec).
    return <div className="settings-index settings-v12-index">
      <SettingsSearch rows={rows} query={query} onChange={setQuery} inputRef={searchInput} focusRequested={location.state?.focusSettingsSearch === true && !targetId} />
      {!query.trim() && <>
        <p className="settings-v12-intro">Manage your study workspace, preferences and connections.</p>
        <nav aria-label="Settings sections" className="settings-v12-groups">
          {isFlagOn('aiInbox')&&<Link className="v12-row" to="/settings?section=ai"><span className="v12-row-copy"><span className="v12-row-title">AI</span><span className="v12-row-sub">Tags, watches and approval rules</span></span><ChevronRight/></Link>}
          {v12IndexGroups.map(group => {
            // Connections opens the integrations page where Life is on, else the chat connections page (frame connections).
            const rowsShown = group.rows.flatMap(row => settingsSectionAvailable(row.section, availability) ? [row]
              : row.section === 'integrations' ? [{...row, href: '/connections'}] : []);
            return rowsShown.length > 0 && <section key={group.title} className="settings-v12-group" aria-labelledby={`settings-group-${group.title.replace(/\W+/g, '-')}`}>
              <h2 id={`settings-group-${group.title.replace(/\W+/g, '-')}`} className="settings-v12-group-title">{group.title}</h2>
              <ul className="v12-rows">{rowsShown.map(row => {
                const Icon = row.icon;
                return <li key={row.href ?? row.section}><Link className="v12-row" to={row.href ?? `/settings?section=${row.section}`} aria-current={!row.href && split && row.section === shown ? 'page' : undefined}>
                  {Icon && <span className={`v12-icon-tile v12-small${row.tone === 'accent' ? '' : ' v12-quiet'}`} aria-hidden="true"><Icon/></span>}
                  <span className="v12-row-copy"><span className="v12-row-title">{row.label ?? settingSections[row.section]}</span>
                    <span className="v12-row-sub">{row.line}</span></span>
                  <span className="v12-row-end" aria-hidden="true"><ChevronRight/></span>
                </Link></li>;
              })}</ul>
            </section>;
          })}
        </nav>
      </>}
    </div>;
  }

  function navigationIndex() {
    if (v12) return v12Index();
    return <div className="settings-index">
      <SettingsSearch rows={rows} query={query} onChange={setQuery} inputRef={searchInput} focusRequested={location.state?.focusSettingsSearch === true && !targetId} />
      {!query.trim() && <>
        <SafetyCheck />
        <nav aria-label="Settings sections" className="settings-index-groups">
          {isFlagOn('aiInbox')&&<Link className="settings-index-link" to="/settings?section=ai">AI · Tags, watches and approval rules</Link>}
          {settingsGroups.map(group => <section key={group.title} className="settings-index-group">
            <h2 className="settings-title">{group.title}</h2>
            <ul className="settings-index-card">{group.sections.filter(item => settingsSectionAvailable(item, availability)).map(item => {
              const Icon = icons[item], value = settingsSectionValue(item, context);
              return <li key={item}><Link to={`/settings?section=${item}`} aria-current={item === shown ? 'page' : undefined} className="settings-index-link">
                <span className="settings-index-icon" aria-hidden="true"><Icon size={20} /></span>
                <span><strong>{settingSections[item]}</strong>{value && <small>{value}</small>}</span>
                <ChevronRight size={18} aria-hidden="true" />
              </Link></li>;
            })}</ul>
          </section>)}
        </nav>
      </>}
    </div>;
  }

  return <main ref={page} id="main-content" className="v7-page v7-settings settings-v8" aria-label={selectedTitle} data-split={split || undefined}>
    <AppBar title={selectedTitle} eyebrow={eyebrow} onBack={back} headingRef={setHeading}
      actions={v12 ? [{label: 'Search settings', icon: <Search />, onClick: openSettingsSearch}]
        : [section ? {label: 'Search settings', icon: <Search />, onClick: openSettingsSearch} :
        {label: 'Search workspace', icon: <Search />, onClick: openSearch}]} />
    <div className={split ? 'settings-layout' : 'settings-layout-single'}>
      {(split || !shown) && navigationIndex()}
      {shown && <section className={split ? 'settings-detail-pane' : 'settings-layout-single'}
        aria-label={split ? settingSections[shown] : undefined}>
        {!section && <h2 className="settings-title">{settingSections[shown]}</h2>}
        {contents(shown)}
      </section>}
    </div>
  </main>;
}
