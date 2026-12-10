import {useInfiniteQuery, useQuery} from '@tanstack/react-query';
import {ChevronRight, Search, X} from 'lucide-react';
import {useEffect, useId, useLayoutEffect, useRef, useSyncExternalStore, type RefObject} from 'react';
import {Link} from 'react-router';
import {useOsNavigation} from '../../../app/v7/osNavPreference';
import {authGeneration, authOwner, onAccountChange} from '../../../data/authBoundary';
import {useAtlasModel} from '../../../data/adaptive/atlas-api';
import {useStyles} from '../../../data/hooks';
import {getMode} from '../../../data/mode';
import {readWeekdayMinutes, weekdayOwner} from '../../../data/study-weekdays';
import type {Settings, Subject} from '../../../data/types';
import {usePlanRelease} from '../../../data/usePlanRelease';
import {isFlagOn} from '../../../flags';
import {isNative} from '../../../platform/native';
import {platformPort} from '../../../platform/port';
import {serverDelivers} from '../../../platform/push';
import {useDevicePrefValue} from '../../../platform/useDevicePref';
import {useSystemNight} from '../../../styles/appearance';
import {IconButton} from '../../../ui/v8';
import {useHideLifeOnToday} from '../../life/todayPreference';
import {useMoneyLocked} from '../../money/appLock';
import {useActiveMoneyGrants} from '../../security/activeMoneyGrants';
import {usePasskeyStatus} from '../../security/Passkeys';
import {useSecurityOverview} from '../../security/queries';
import {useScreenProtection} from '../../security/screenProtection';
import {browserRulesQuery} from '../../security/rules/policy';
import {useSiteAccess} from '../../security/rules/SiteAccess';
import {scopedTutorGrantsQuery} from '../../security/tutorGrants';
import {useTutorInputPreferences} from '../../tutor/input/inputPreferences';
import {useWritingAidPersonalization} from '../../tutor/writingAid/personalization';
import {useWritingAidPreferences} from '../../tutor/writingAid/preferences';
import {activityPresetsQuery} from '../v6/Activities';
import {busyCalendarsQuery, useNativeNotificationLabels} from '../v7/PhoneSettings';
import type {BrowserSettingsState} from '../browserSettings';
import {appearanceEffects} from './Appearance';
import {useAppearancePreferences} from './appearancePreferences';
import {captureTokenRows, ownerCaptureTokenQuery} from './captureTokenMetadata';
import {useOwnerIntegrations} from './ownerIntegrations';
import {planningGoalsQuery} from './PlanningGoals';
import {browserNotificationLabel} from './SettingsPreferences';
import {buildSettingsIndex, searchSettings, type SearchSetting, type SettingsIndexContext} from './settingsIndex';
import {useSettingsUi} from './settingsUi';
import {captureSettingsOwner} from './settingsOwnerWrite';

function useCaptureDeviceSearch(enabled: boolean) {
  const tokens = useInfiniteQuery(ownerCaptureTokenQuery(captureSettingsOwner(), enabled));
  const pages = tokens.data?.pages.length;
  const {fetchNextPage, hasNextPage, isFetching, isFetchNextPageError} = tokens;
  useEffect(() => {
    if (enabled && hasNextPage && !isFetching && !isFetchNextPageError) void fetchNextPage({cancelRefetch: false});
  }, [enabled, fetchNextPage, hasNextPage, isFetching, isFetchNextPageError, pages]);
  return enabled ? captureTokenRows(tokens.data) : undefined;
}

export function useSettingsIndex(source: Settings | undefined, subjects: readonly Subject[] | undefined, beta: boolean, searchActive: boolean, securitySearchActive: boolean, browser: BrowserSettingsState) {
  const generation = useSyncExternalStore(onAccountChange, authGeneration, authGeneration), demo = getMode() === 'demo';
  const life = isFlagOn('life'), native = isNative();
  const nativeNotifications = useNativeNotificationLabels(native && searchActive);
  const protection = useScreenProtection(securitySearchActive, true);
  const allowSecurityRecordNames = !protection.port.android || protection.state === 'ready';
  const canReadSearchScopes = securitySearchActive && allowSecurityRecordNames;
  const moneyChat = isFlagOn('money') && isFlagOn('moneyChat');
  const moneyLocked = useMoneyLocked();
  const showMoneyGrants = canReadSearchScopes && moneyChat && !demo && !moneyLocked;
  const {query: moneyGrants} = useActiveMoneyGrants(generation, showMoneyGrants);
  const captureTokens = isFlagOn('lifeCapture');
  const captureDevices = useCaptureDeviceSearch(captureTokens && canReadSearchScopes);
  const tutorChat = usePlanRelease('tutorThreads'), agenda = usePlanRelease('atlasAgendaV1');
  const styles = useStyles();
  const atlas = useAtlasModel();
  const goals = useQuery({...planningGoalsQuery(generation), enabled: searchActive});
  const activities = useQuery({...activityPresetsQuery(generation), enabled: searchActive});
  const integrations = useOwnerIntegrations(life);
  const owner = weekdayOwner();
  const capacity = useQuery({queryKey: ['study-weekdays', owner], queryFn: readWeekdayMinutes, enabled: searchActive && !!owner});
  const security = useSecurityOverview(generation, demo, life);
  const sites = useSiteAccess(generation, demo, life && (demo || !!authOwner()));
  const passkeys = usePasskeyStatus(generation, demo);
  const browserRules = useQuery({...browserRulesQuery(generation, demo), enabled: canReadSearchScopes && life && (demo || !!authOwner())});
  const tutorGrants = useQuery(scopedTutorGrantsQuery(generation, demo, canReadSearchScopes));
  const calendarSync = useDevicePrefValue<boolean>('calendarSync', false) === true;
  const busyCalendars = useDevicePrefValue<string[]>('busyCalendars', []);
  const calendars = useQuery({...busyCalendarsQuery(generation), enabled: native && calendarSync && searchActive});
  const studyModeSaved = useDevicePrefValue<boolean>('studyMode', false);
  const studyMode = useQuery({queryKey: ['settings-native-study-mode', studyModeSaved], enabled: native && searchActive,
    queryFn: async () => (await platformPort.native()).studyModeStatus()});
  const {ui} = useSettingsUi();
  const settings = source && !demo ? {...source, ui} : source;
  const {preferences, stored, muted} = useAppearancePreferences(demo ? undefined : settings?.ui);
  const math = useTutorInputPreferences(), writing = useWritingAidPreferences(), personalization = useWritingAidPersonalization();
  const osNavigation = useOsNavigation(), hideLife = useHideLifeOnToday(), systemNight = useSystemNight();
  const connections = security.data?.connections.filter(item => item.state === 'active' && item.scopes.length).length;
  const devices = security.data?.phones.filter(item => !item.revokedAt).length;
  const granted = sites.data?.sites.filter(item => item.status === 'active').length;
  const siteStatus = !life ? 'Life access is off' : sites.isError ? 'Status unavailable' :
    sites.data?.mirrorUnavailable ? 'Other devices unavailable' :
      granted === undefined ? 'Checking…' : `${granted} ${granted === 1 ? 'site' : 'sites'} with access`;
  const showCount = (query: {isError: boolean}, count: number | undefined, type: string) => !life ? 'Life access is off' :
    query.isError ? 'Status unavailable' : count === undefined ? 'Checking…' : `${count} ${type}${count === 1 ? '' : 's'}`;
  const context: SettingsIndexContext = {
    settings, subjects, goals: goals.data, activities: activities.data, integrations: integrations.data, weeklyCapacity: capacity.data,
    life, universalSearch: isFlagOn('universalSearch'), browser, captureTokens, captureDevices, beta, osNavigation, tutorChat, agenda,
    exam: isFlagOn('examMode'), atlas: isFlagOn('atlasV3'), atlasValues: atlas.data?.settings,
    demo, pad: isFlagOn('padLocal'), native, allowSecurityRecordNames, serverReminders: native && !demo && serverDelivers(), appearance: preferences,
    notificationPermission: native ? nativeNotifications.permission : browserNotificationLabel(),
    exactAlarmAccess: native ? nativeNotifications.alarms : undefined,
    moneyChat, nativePlanning: {calendarSync, busyCalendars: Array.isArray(busyCalendars) ? busyCalendars : [],
      calendars: calendars.data,
      studyMode: studyMode.data && studyMode.data.enabled && studyMode.data.access},
    effects: appearanceEffects(settings?.ui, stored), muted, systemNight, hideLife, math, writing,
    writingFull: isFlagOn('writingAidSettings'), writingExpanded: writing.fasterTyping || isFlagOn('typeaheadV2'),
    writingPersonalization: personalization.enabled,
    style: styles.data?.find(style => style.key === settings?.defaultStyle)?.name,
    security: {
      connections: showCount(security, connections, 'active connection'), devices: showCount(security, devices, 'registered phone'),
      sites: siteStatus,
      passkeys: passkeys.isError ? 'Status unavailable' : !passkeys.data ? 'Checking…' : passkeys.data.saved ? 'Set up' :
        passkeys.data.available ? 'Available on this device' : 'Unavailable on this device',
      moneyGrants: showMoneyGrants && !moneyGrants.isError ? moneyGrants.data?.grants : undefined,
      snapshot: allowSecurityRecordNames ? security.data : undefined, siteRows: allowSecurityRecordNames ? sites.data?.sites : undefined,
      browserRules: allowSecurityRecordNames ? browserRules.data : undefined, tutorGrants: allowSecurityRecordNames ? tutorGrants.data : undefined,
    },
  };
  return {rows: buildSettingsIndex(context), context};
}

export function SettingsSearch({rows, query, onChange, focusRequested, inputRef}: {
  rows: readonly SearchSetting[]; query: string; onChange: (value: string) => void; focusRequested: boolean; inputRef: RefObject<HTMLInputElement | null>;
}) {
  const id = useId(), results = searchSettings(rows, query), active = !!query.trim();
  useEffect(() => {if (focusRequested) inputRef.current?.focus();}, [focusRequested, inputRef]);

  return <section role="search" aria-label="Search settings" className="settings-search">
    <form role="presentation" onSubmit={event => {event.preventDefault(); event.currentTarget.nextElementSibling?.querySelector<HTMLElement>('a')?.focus();}}>
      <label htmlFor={id} className="v8-visually-hidden">Search settings</label>
      <div className="settings-search-field">
        <Search aria-hidden="true" size={20} />
        <input ref={inputRef} type="search" id={id} placeholder="Search settings" autoComplete="off" value={query}
          onChange={event => onChange(event.currentTarget.value)} />
        {active && <IconButton label="Clear settings search" onClick={() => {onChange(''); inputRef.current?.focus();}}><X /></IconButton>}
      </div>
    </form>
    {active && <div className="settings-search-results">
      <p role="status" className={results.length ? 'v8-visually-hidden' : 'settings-search-empty'}>
        {results.length ? `${results.length} ${results.length === 1 ? 'setting' : 'settings'} found` : 'No settings found.'}
      </p>
      {!!results.length && <ul className="settings-index-card" aria-label="Settings search results">
        {results.map(row => <li key={row.id}>
          <Link to={row.href} className="settings-index-link">
            <span><strong>{row.label}</strong><small>{row.breadcrumb.join(' › ')}</small>{row.value && <small>{row.value}</small>}</span>
            <ChevronRight aria-hidden="true" size={20} />
          </Link>
        </li>)}
      </ul>}
    </div>}
  </section>;
}

const focusable = 'button:not(:disabled), a[href], input:not(:disabled):not([type="hidden"]), textarea:not(:disabled), select:not(:disabled), summary';
const fallbackLabels = '[aria-label], .v7-set-label, .v8-list-title, button, a, label, legend, h2, h3, summary';
const visible = (element: HTMLElement) => !element.closest('[hidden], [inert], [aria-hidden="true"], dialog:not([open])');
const normalized = (value: string | null | undefined) => value?.trim().replace(/\s+/g, ' ').toLocaleLowerCase();

export function findSettingsTarget(root: HTMLElement, entry: SearchSetting) {
  const anchors = [...root.querySelectorAll<HTMLElement>('[data-setting-id]')];
  const anchor = anchors.find(item => item.dataset.settingId === entry.anchor && visible(item));
  if (anchor) {
    const fallback = anchor.dataset.settingFallback;
    if (fallback && !anchor.childElementCount) return anchors.find(item => item.dataset.settingId === fallback && visible(item));
    return anchor;
  }
  const match = (element: HTMLElement) => visible(element) && (normalized(element.getAttribute('aria-label')) === normalized(entry.focusLabel) ||
    normalized(element.textContent) === normalized(entry.focusLabel) ||
    (element instanceof HTMLLabelElement && normalized(element.firstChild?.textContent) === normalized(entry.focusLabel)));
  if (!entry.focusLabel) return undefined;
  const candidates = [...root.querySelectorAll<HTMLElement>(fallbackLabels)].filter(match);
  const exact = candidates.find(element => normalized(element.closest('section, fieldset')?.getAttribute('aria-label')) === normalized(entry.focusGroup))
    ?? candidates[0];
  return exact?.closest<HTMLElement>('label, button, a, .v7-set-row, .v8-list-row, .v7-disclosure-trigger') ?? exact;
}

export function useSettingsTarget(root: RefObject<HTMLElement | null>, target: SearchSetting | undefined, routeKey: string) {
  const latest = useRef(target);
  latest.current = target;
  useLayoutEffect(() => {
    const page = root.current;
    if (!page || !target) return;
    let highlighted: HTMLElement | undefined, removeTabIndex: (() => void) | undefined;
    let frame = 0;
    const highlight = () => {
      if (!latest.current) return;
      const row = findSettingsTarget(page, latest.current);
      if (!row || row === highlighted) return;
      const disclosure = row.closest<HTMLDetailsElement>('details:not([open])');
      if (disclosure && row !== disclosure && !row.closest('summary')) disclosure.open = true;
      highlighted?.removeAttribute('data-setting-highlighted');
      removeTabIndex?.();
      highlighted = row;
      row.setAttribute('data-setting-highlighted', '');
      const focus = row.matches(focusable) ? row :
        [...row.querySelectorAll<HTMLElement>(`input[type="radio"]:checked, ${focusable}`)].find(element => visible(element)) ?? row;
      if (focus === row && !row.matches(focusable) && !row.hasAttribute('tabindex')) {
        row.tabIndex = -1;
        removeTabIndex = () => row.removeAttribute('tabindex');
      } else removeTabIndex = undefined;
      focus.focus({preventScroll: true});
      row.scrollIntoView?.({block: 'nearest', inline: 'nearest'});
    };
    const schedule = () => {cancelAnimationFrame(frame); frame = requestAnimationFrame(highlight);};
    const observer = new MutationObserver(schedule);
    observer.observe(page, {subtree: true, childList: true, attributes: true, attributeFilter: ['data-setting-id', 'hidden', 'inert', 'open']});
    schedule();
    return () => {observer.disconnect(); cancelAnimationFrame(frame); highlighted?.removeAttribute('data-setting-highlighted'); removeTabIndex?.();};
  }, [root, routeKey, target?.id, target?.anchor]);
}
