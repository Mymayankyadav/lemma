import {deviceToken} from '../data/study/live';
import {authGeneration,authOwner,authSignedOut,publishAuth} from '../data/authBoundary';
import {readDeviceSession,subscribeDeviceSession} from '../data/deviceSession';
/**
 * N123 · the Android app's start-up: loaded with a dynamic import from main.tsx only when `isNative()`, so none of
 * this (or any `@capacitor/*` module) is in the web bundle's first load.
 *
 * It connects Android's system surfaces to the existing app without changing any screen's behaviour:
 * App Links and notification taps → routes; the back button → close the top layer, go back, or leave from Today;
 * the native focus timer ← the server study entry (and lock-screen actions → the study API); reminders the phone can
 * compute; the opt-in device calendar; share-to-Lemma; drift on return; launcher shortcuts; system-bar colours.
 */
import {getApi} from '../data';
import {getDemoProfile,getMode} from '../data/mode';
import {getStudyApi} from '../data/study';
import {getThoughtApi} from '../data/parked-thoughts';
import {FOCUS_CHANGED, announceFocusChange} from '../app/v7/focus';
import {toast} from '../ui/Toast';
import type {LemmaNativePlugin, SharedItem} from './bridge';
import {platformPort} from './port';
import {DEVICE_PREFS_CHANGED, checkForUpdate, readDevicePref} from './device';
import {backStep, closeTopLayer, hasOpenLayer, routeFromUrl, wantsBackHandler} from './links';
import {topLayerOwnsHistory} from '../ui/v7/layers';
import {nativeTimerState, replayTimerActions} from './timer';
import {createPushRegistrar, resetPushRegistration, serverDelivers, syncPushToken} from './push';
import {whenRootPainted} from './splash';
import {canFinishReminder, planReminderSchedule, replayReminderActions, zonedParts, type ReminderInput} from './reminders';
import {lineOn} from '../ui/line/flag';
import {calendarEvents, SYNC_AHEAD_MS, SYNC_BACK_MS} from './calendar';
import {MONEY_SHARE_RECEIVED, bindShareSession, holdCaptureText, holdMoneyShare, holdSharedSources, peekCaptureText, routeShare, sharedItems} from './share';
import {isFlagOn} from '../flags';
import {offerNotificationsOnce} from './permissions';
import {askDrift} from './drift';
import {createNativeSessionSync} from './session';
import {drainMoneyIntake, MONEY_INTAKE_CHANGED} from './money';
import {SURFACE_BETA_CHANGED} from '../app/surfaceBetaPreference';
import {announcePlacesReady,bindPlaces,clearPlaces,flushPlaces} from './places';

const DRIFT_MS = 2 * 60_000;
let native: LemmaNativePlugin;
let backgroundedAt: number | null = null;
let backgroundEntry: string | null = null;
let sessions: ReturnType<typeof createNativeSessionSync> | null = null;
const nativeReady = (generation: number) => generation === authGeneration()
  && (getMode() !== 'live' || !!sessions?.ready());

const route = () => (window.location.hash.replace(/^#/, '') || '/');
function go(path: string): void {
  if (route() !== path) window.location.hash = '#' + path;
}
/** Open the Capture sheet once Today's shell is there to listen (it may still be loading after a cold start). */
function openCapture(sharedSession?: () => boolean): void {
  const epoch = authGeneration();
  let tries = 0;
  const attempt = () => {
    const requested = sharedSession ? sharedSession() && !!peekCaptureText() : epoch === authGeneration();
    if (!requested || document.querySelector('dialog[open]')) return;
    window.dispatchEvent(new Event('v7:capture'));
    if (++tries < 8) window.setTimeout(attempt, 250 * tries);
  };
  window.setTimeout(attempt, 50);
}

/** Context strings change rarely; cache them so a timer sync is one study read. */
let cached: {at: number; projects: Map<string, string>; clock24h: boolean; zone: string} | null = null;
async function context() {
  const epoch=authGeneration();
  if (cached && Date.now() - cached.at < 5 * 60_000) return cached;
  const [home, settings] = await Promise.all([getApi().getHome().catch(() => null), getApi().getSettings().catch(() => null)]);
  const result = {
    at: Date.now(),
    projects: new Map((home?.projects ?? []).map(project => [project.id, project.title])),
    clock24h: settings?.clock24h ?? true,
    zone: settings?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC',
  };
  if(epoch===authGeneration())cached=result;
  return result;
}

async function syncTimer(): Promise<void> {
  const epoch=authGeneration();
  try {
    const local = lineOn() ? await (await import('./timer')).readLineTimer() : null;
    const entry = local ?? await getStudyApi().activeStudyEntry();
    const ctx = local&&!navigator.onLine ? cached??{projects:new Map<string,string>(),clock24h:true} : await context();
    const state = nativeTimerState(entry, Date.now(), entry?.projectId ? ctx.projects.get(entry.projectId) ?? '' : '', ctx.clock24h);
    if(!nativeReady(epoch))return;
    // The lock-screen timer is the payoff of notifications: a first running session is the moment to ask (once).
    if (state) {state.device=deviceToken();state.leaseVersion=entry?.leaseVersion;state.ownerId=sessions?.ready()?.ownerId??undefined;await native.timerUpdate({state}); void offerNotificationsOnce();}
    else await native.timerClear();
  } catch {/* offline: the notification keeps its last state, rebuilt on the next sync */}
}

let replaying = false;
/** N163: register this phone's FCM token with the server (live mode, signed in). Quiet: a failure is retried on the next token or sign-in. */
async function syncPush(): Promise<void> {
  const binding = sessions?.ready();
  if (getMode() !== 'live' || !binding?.ownerId) return;
  const owner = binding.ownerId, current = () => getMode() === 'live' && sessions?.ready() === binding;
  try {
    const [{liveClient}, {deviceKey}, {App}] = await Promise.all([import('../data/live/client'), import('./deviceCommands'), import('@capacitor/app')]);
    const version = (await App.getInfo().catch(() => ({version: ''}))).version || '0';
    if (!current()) return;
    const outcome = await syncPushToken(native, createPushRegistrar(async () => liveClient()), deviceKey(), version,owner,current);
    // N164: the server now delivers `due` to this phone; drop the one the phone had scheduled itself.
    if (outcome === 'registered' && current()) void scheduleReminders();
  } catch {/* offline, signed out or FCM off: tried again on the next token, sign-in or return to the app */}
}

// A reconnect can arrive before the phone session is bound. In that case
// startNative (or the next session bind) owns the first drain.
let replayAfterSave:number|undefined;
export async function replaySavedTimers():Promise<void> {
  const epoch=authGeneration();
  if(!native||!lineOn()||!nativeReady(epoch))return;
  if(replaying){replayAfterSave=epoch;return;}
  await replayActions();
}

async function replayActions(): Promise<void> {
  if (replaying || !nativeReady(authGeneration())) return;
  replaying = true;
  try {
    if(lineOn()){
      const epoch=authGeneration();
      const {saveLocalTimers}=await import('../features/search/line/timerReview');
      if(!nativeReady(epoch))return;
      const result=await saveLocalTimers(go,native);
      if(!nativeReady(epoch))return;
      if(result.saved||result.finish)announceFocusChange();
      if(result.finish)go('/focus?finish=1');
    }
    const outcomes = await replayTimerActions(native, getStudyApi(), (text, entryId) => getThoughtApi().createThought({text, studyEntryId: entryId}));
    if (outcomes.length) announceFocusChange();
    if (outcomes.includes('finish')) go('/focus?finish=1');
  } catch {/* kept natively; retried on the next resume */} finally {
    replaying = false;
    const again=replayAfterSave;
    replayAfterSave=undefined;
    await syncTimer();
    if(again!==undefined&&lineOn()&&nativeReady(again))await replayActions();
  }
}

let reminderRequest = 0;
let replayingReminders: {epoch: number; work: ReturnType<typeof replayReminderActions>} | undefined;

async function pendingReminders(epoch: number, current: () => boolean) {
  if (replayingReminders?.epoch === epoch) return replayingReminders.work;
  const work = import('../data/tasks').then(({getTaskApi}) => {
    if (current()) return replayReminderActions(native, getTaskApi(), current);
  }).catch(() => undefined); // Unacknowledged entries stay on the phone.
  replayingReminders = {epoch, work};
  try { return await work; } finally {
    if (replayingReminders?.work === work) replayingReminders = undefined;
  }
}

/** A task, its reminder, or the rest state changed while the phone was open. */
export async function refreshChosenReminders(): Promise<void> {
  if (native && lineOn()) await scheduleReminders();
}

async function holdUntil(ownerId:string|null|undefined,current:()=>boolean) {
  if (getMode()==='demo') return Date.parse(sessionStorage.getItem('lemma.quiet.'+getDemoProfile()) ?? '');
  if (!ownerId || !current()) return;
  const {liveClient} = await import('../data/live/client');
  if (!current()) return;
  const {data,error} = await liveClient().from('notify_holds').select('until')
    .eq('user_id',ownerId).eq('scope','all').maybeSingle();
  if (error) throw Error('Could not read quiet hours.');
  return data && current() ? Date.parse(data.until) : undefined;
}

async function scheduleReminders(): Promise<void> {
  const epoch=authGeneration();
  if (!nativeReady(epoch)) return;
  const line = lineOn(), request = ++reminderRequest;
  const mode = getMode(), profile = mode === 'demo' ? getDemoProfile() : undefined;
  const binding = sessions?.ready();
  const current = () => nativeReady(epoch) && getMode() === mode && lineOn() === line &&
    (mode === 'demo' ? getDemoProfile() === profile : sessions?.ready() === binding && authOwner() === binding?.ownerId);
  try {
    const methods = line && mode === 'live' && binding?.ownerId ? platformPort.discover().methods : [];
    const support = canFinishReminder(methods) ? await pendingReminders(epoch, current) : undefined;
    if (line && (!current() || request !== reminderRequest)) return;
    const [settings, home] = await Promise.all([getApi().getSettings(), getApi().getHome()]);
    const zone = settings.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC', from = Date.now();
    const blocks = settings.notify?.kinds?.plan ? await getStudyApi().listCalendarBlocks({start: new Date(from).toISOString(), end: new Date(from + 49 * 3600_000).toISOString()}) : [];
    if(!nativeReady(epoch))return;
    let extra: Partial<ReminderInput> = {};
    if (line && settings.notify?.enabled && settings.notify.mode !== 'off') {
      const [{readTasks}, {getDayPlanApi}] = await Promise.all([import('../features/planner/readTasks'), import('../data/day-plans')]);
      if (!current() || request !== reminderRequest) return;
      const [chosen, plans, hold] = await Promise.all([readTasks(), getDayPlanApi().listPlans({
        from: zonedParts(from, zone).date, through: zonedParts(from + 7 * 86400000, zone).date, limit: 10,
      }),holdUntil(binding?.ownerId,current)]);
      extra = {chosen, holdUntil:hold, phone: {methods, ...support},
        morning: readDevicePref('morningLines', {on: true, at: '07:30', short: false, ring: false}),
        restDays: plans.items.filter(plan => plan.ritual.restDay === true).map(plan => plan.planDate),
      };
    }
    if (line && (!current() || request !== reminderRequest)) return;
    const input = {...extra, prefs: settings.notify, due: home.due, blocks, now: Date.now(), zone, clock24h: settings.clock24h ?? true, serverDue: serverDelivers()};
    await native.remindersSet(planReminderSchedule(input));
    const shortcuts: {id: string; label: string; route: string}[] = [];
    // N157 (P7): Review is always here (it replaced the static Review), with its count when cards are due.
    shortcuts.push({id: 'review-due', label: (home.due > 0 ? 'Review ' + home.due : 'Review').slice(0, 25), route: '/review'});
    if (home.resume) shortcuts.push({id: 'resume', label: ('Resume ' + home.resume.projectTitle).slice(0, 25), route: '/p/' + encodeURIComponent(home.resume.projectSlug)});
    if(nativeReady(epoch))await native.shortcutsSet({items: shortcuts});
  } catch {/* keep the previous schedule */}
}

export async function syncCalendar(): Promise<void> {
  const epoch=authGeneration();
  if (!readDevicePref('calendarSync', false)) return;
  try {
    if ((await native.calendarStatus()).permission !== 'granted') return;
    const now = Date.now(), from = now - SYNC_BACK_MS, to = now + SYNC_AHEAD_MS;
    const blocks = await getStudyApi().listCalendarBlocks({start: new Date(from).toISOString(), end: new Date(to).toISOString()});
    if(!nativeReady(epoch)||!readDevicePref('calendarSync',false))return;
    await native.calendarSync({events: calendarEvents(blocks), from, to});
  } catch {/* retried on the next resume */}
}

const SHARED_FILE_LIMIT = 20 * 1024 * 1024;
const SHARE_RETRY_KEY = 'lemma.android.pending-shared-files';
const cachedSharePath = /\/cache\/shared\/[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}-[^/\\\u0000-\u001f]+$/i;
type ShareFileSession = ReturnType<typeof readDeviceSession>;
let shareReads = Promise.resolve();
let pendingFileShares: {item: SharedItem; isCurrent: () => boolean}[] = [];
let waitingForShareSession = false;
const awaitingShareAck = new Map<string, {session: string; paths?: string[]}>();

function shareFileSession(): ShareFileSession {
  if (getMode() !== 'live' || authSignedOut()) return null;
  const saved = readDeviceSession(), owner = authOwner();
  return saved && (!owner || saved.ownerId === owner) ? saved : null;
}

function sameShareFileSession(a: ShareFileSession, b: ShareFileSession): boolean {
  return a === b || (!!a && !!b && a.ownerId === b.ownerId && a.sessionId === b.sessionId);
}

function isCachedFileShare(item: SharedItem): boolean {
  return item?.kind === 'file' && !item.id && Array.isArray(item.files) && item.files.length > 0 && item.files.length <= 10
    && item.files.every(file => file && typeof file.path === 'string' && file.path.startsWith('/')
      && !file.path.split('/').includes('..') && cachedSharePath.test(file.path)
      && typeof file.name === 'string' && typeof file.mime === 'string'
      && Number.isSafeInteger(file.size) && file.size > 0);
}

function readShareRetries(binding: ShareFileSession): SharedItem[] {
  try {
    const entry = JSON.parse(localStorage.getItem(SHARE_RETRY_KEY) ?? 'null');
    if (!entry) return [];
    const owner = authOwner();
    if (authSignedOut() || (owner && owner !== entry.session?.ownerId) || (binding && !sameShareFileSession(binding, entry.session))) {
      localStorage.removeItem(SHARE_RETRY_KEY);
      return [];
    }
    return binding && Array.isArray(entry.items) ? entry.items.filter(isCachedFileShare) : [];
  } catch {
    return [];
  }
}

function saveShareRetries(binding: ShareFileSession): void {
  if (!binding) return;
  try {
    const items = pendingFileShares.filter(share => share.isCurrent()).map(share => share.item).filter(isCachedFileShare);
    if (items.length) localStorage.setItem(SHARE_RETRY_KEY, JSON.stringify({session: binding, items}));
    else localStorage.removeItem(SHARE_RETRY_KEY);
  } catch {/* Pending descriptors can still be retried in this WebView. */}
}

if (typeof window !== 'undefined') subscribeDeviceSession(() => {
  pendingFileShares = pendingFileShares.filter(share => share.isCurrent());
  const binding = shareFileSession();
  readShareRetries(binding);
  const current = shareSession(binding);
  for (const [id, receipt] of awaitingShareAck) {
    if (receipt.session !== current) awaitingShareAck.delete(id);
  }
  if (waitingForShareSession && current) void takeShares();
});

function shareSession(binding: ShareFileSession): string | undefined {
  if (binding) return JSON.stringify([binding.ownerId, binding.sessionId]);
  if (getMode() === 'demo') return 'demo:' + getDemoProfile();
  // Live Capture and import routes are behind sign-in and require a saved session.
  return undefined;
}

function takeShares(): Promise<void> {
  const bound = bindShareSession(), binding = shareFileSession(), session = shareSession(binding);
  const isCurrent = () => bound() && session === shareSession(shareFileSession());
  waitingForShareSession = session === undefined;
  if (!session) return Promise.resolve();
  // An incoming share and an app resume can arrive together. Only one may hand off a retained file.
  shareReads = shareReads.then(() => handoffShares(binding, session, isCurrent)).catch(() => undefined);
  return shareReads;
}

async function handoffShares(binding: ShareFileSession, session: string, isCurrent: () => boolean): Promise<void> {
  // N126: this runs on every return to the app; with nothing shared (or the list unreadable) it stays silent.
  // Only a share that was actually received and could not be opened is reported.
  if (!isCurrent()) return;
  const fileIntake = isFlagOn('fileIntake') && !!binding && binding.ownerId===authOwner();
  const received = await sharedItems(native, isCurrent, fileIntake ? {session,fileIntake:true} : {session});
  if (!isCurrent()) return;
  // Older bridges drain descriptors. Keep their metadata before fetching the bytes.
  const retries = pendingFileShares.filter(share => share.isCurrent()).map(share => share.item);
  const paths = new Set<string>();
  const restored = readShareRetries(binding);
  const items = [...retries, ...restored, ...received].filter(item => {
    if (item?.id || item?.kind !== 'file' || !Array.isArray(item.files) || !item.files.length) return true;
    const key = JSON.stringify(item.files.map(file => file?.path));
    if (paths.has(key)) return false;
    paths.add(key);
    return true;
  });
  pendingFileShares = items.filter(item => item?.kind === 'file' && !item.id && item.files?.length).map(item => ({item, isCurrent}));
  saveShareRetries(binding);
  const finishLegacyFileShare = (item: SharedItem, stagedPaths: string[]) => {
    pendingFileShares = pendingFileShares.flatMap(share => {
      if (share.item !== item) return [share];
      const waiting = share.item.files?.filter(file => !stagedPaths.includes(file.path));
      return waiting?.length ? [{...share, item: {...share.item, files: waiting}}] : [];
    });
    saveShareRetries(binding);
  };
  const acknowledge = async (id: string, paths?: string[]) => {
    if (!isCurrent()) return;
    const receipt = paths ? {session, paths} : {session};
    awaitingShareAck.set(id, receipt);
    // If the acknowledgement fails, retry it without staging the same item twice in this WebView.
    try {
      await native.shareAck({id, ...receipt});
      awaitingShareAck.delete(id);
    } catch {/* Native still has the share if it did not commit the acknowledgement. */}
  };
  for (const item of items) {
    if (!isCurrent()) return;
    if (item?.id) {
      const previous = awaitingShareAck.get(item.id);
      if (previous && previous.session === session) {
        if (!previous.paths || item.files?.some(file => previous.paths?.includes(file.path))) {
          await acknowledge(item.id, previous.paths);
          continue;
        }
        awaitingShareAck.delete(item.id);
      }
    }
    let stagedPaths: string[] | undefined;
    try {
      const target = routeShare(item, {money: isFlagOn('money'), fileIntake});
      if (target.kind === 'intake') {
        const [{stageNative}, {incomingIntake,shareWaiting,intakeMounted}] = await Promise.all([
          import('../data/attachments/android'), import('../data/attachments/intake'),
        ]);
        if (!isCurrent()) return;
        const intake = incomingIntake();
        if (stageNative(intake, item, native, session, isCurrent)) {
          let tries = 0;
          const open = () => {
            if (!isCurrent() || !isFlagOn('fileIntake') || !shareWaiting() || intakeMounted(intake)) return;
            window.dispatchEvent(new Event('v7:search'));
            if (++tries < 8) window.setTimeout(open, 250 * tries);
          };
          open();
        }
        continue;
      }
      if (target.kind === 'capture') {
        holdCaptureText(target.text);
        go('/');
        openCapture(isCurrent);
      } else if (target.kind === 'money-ask') {
        const {queueMoneyCaptureText} = await import('../data/money/capture');
        if (!isCurrent()) return;
        queueMoneyCaptureText(target.text, isCurrent);
        go('/money/ask');
      } else if (target.kind === 'new-path' || target.kind === 'money-import' || target.kind === 'money-share') {
        if (target.files.length > 10 || target.files.some(file => !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > SHARED_FILE_LIMIT)) {
          throw new Error('Invalid shared file size or file limit exceeded');
        }
        const {Capacitor} = await import('@capacitor/core');
        if (!isCurrent()) return;
        const files = await Promise.all(target.files.map(async file => {
          const response = await fetch(Capacitor.convertFileSrc(file.path), {cache: 'no-store'});
          if (!response.ok || response.status === 206) throw new Error('Could not read the complete shared file.');
          const blob = await response.blob();
          if (blob.size !== file.size) throw new Error('Shared file size did not match.');
          return new File([blob], file.name, {type: file.mime || blob.type});
        }));
        if (!isCurrent()) return;
        let destination = '/projects/new';
        if (target.kind === 'money-import') {
          const {setMoneyImportFile} = await import('../features/money/importFile');
          if (!isCurrent()) return;
          setMoneyImportFile(files[0]);
          destination = '/money/import';
        } else if (target.kind === 'money-share') {
          holdMoneyShare(files);
          destination = '/money/share';
        } else {
          holdSharedSources(files);
        }
        stagedPaths = target.files.map(file => file.path);
        if (!isCurrent()) return;
        if (!item.id) {
          finishLegacyFileShare(item, stagedPaths);
          await native.shareAck({paths: stagedPaths}).catch(()=>undefined);
          if (!isCurrent()) return;
        }
        go(destination);
        if (target.kind === 'money-share') window.dispatchEvent(new Event(MONEY_SHARE_RECEIVED));
      } else if (target.kind === 'unsupported') {
        toast(target.reason, {tone: 'danger'});
      }
      if (item?.id && (stagedPaths || item.kind === 'text' || !item.files?.length)) {
        await acknowledge(item.id, stagedPaths);
      }
    } catch {
      if (!isCurrent()) return;
      toast('Lemma could not open what was shared. Try again.', {tone: 'danger'});
    }
  }
}

async function startBlockNow(blockId: string): Promise<void> {
  try {
    const study = getStudyApi();
    if (await study.activeStudyEntry()) {go('/focus'); toast('A focus session is already running.'); return;}
    const now = Date.now();
    const blocks = await study.listCalendarBlocks({start: new Date(now - 24 * 3600_000).toISOString(), end: new Date(now + 24 * 3600_000).toISOString()});
    const block = blocks.find(item => item.id === blockId);
    if (!block || block.status !== 'planned') {go('/'); toast('This block changed. Check Today.'); return;}
    await study.startStudyEntry({source: 'timer', intent: block.title, calendarBlockId: block.id, subjectId: block.subjectId ?? null,
      projectId: block.projectId ?? null, checkpointId: block.checkpointId ?? null, sessionId: block.sessionId ?? null});
    announceFocusChange();
    go('/focus');
  } catch (reason) {
    go('/');
    toast(reason instanceof Error ? reason.message : 'That block could not start. Try again from Today.', {tone: 'danger'});
  }
}

/** A cold start can report the same launch link twice (launch URL and appUrlOpen): act on it once. */
let lastLink = {url: '', at: 0};
function openLink(url: string): void {
  const now = Date.now();
  if (url === lastLink.url && now - lastLink.at < 3000) return;
  lastLink = {url, at: now};
  const target = routeFromUrl(url);
  if (target) openRoute(target);
}

function openRoute(path: string): void {
  const [base, query = ''] = path.split('?');
  const params = new URLSearchParams(query);
  const block = params.get('startBlock');
  if (base === '/' && block) {void startBlockNow(block); return;}
  // The Capture shortcut and Quick Settings tile open Today with the Capture sheet.
  if (base === '/' && params.get('capture') === '1') {go('/'); openCapture(); return;}
  go(path);
}

async function checkDrift(): Promise<void> {
  const since = backgroundedAt, entryId = backgroundEntry;
  backgroundedAt = null; backgroundEntry = null;
  if (!since || !entryId || Date.now() - since < DRIFT_MS) return;
  try {
    const settings = await getApi().getSettings();
    if (!settings.attention?.drift_prompt) return;
    const entry = await getStudyApi().activeStudyEntry();
    if (!entry || entry.id !== entryId || entry.status !== 'running') return;
    const minutes = Math.max(1, Math.round((Date.now() - since) / 60_000));
    // AW13: a card on Focus with Yes and No that stays until answered (it was a 10-second toast with no "No").
    askDrift({entryId, minutes, at: Date.now()});
  } catch {/* only a prompt */}
}

/** The system bars follow the page: light icons on a dark page and dark icons on a light one. */
async function followTheme(): Promise<void> {
  const {SystemBars, SystemBarsStyle} = await import('@capacitor/core');
  let last = '';
  const apply = () => {
    const colour = getComputedStyle(document.body).backgroundColor.match(/\d+(\.\d+)?/g)?.map(Number) ?? [255, 255, 255];
    const luminance = (0.2126 * colour[0] + 0.7152 * colour[1] + 0.0722 * colour[2]) / 255;
    const style = luminance < 0.5 ? SystemBarsStyle.Dark : SystemBarsStyle.Light;
    if (style === last) return;
    last = style;
    void SystemBars.setStyle({style}).catch(() => undefined);
  };
  apply();
  new MutationObserver(() => apply()).observe(document.documentElement, {attributes: true, subtree: false});
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', apply);
  window.setTimeout(apply, 500);
}

async function connectSession(): Promise<void> {
  if (getMode() !== 'live') return;
  try {
    const [{liveClient}, env] = await Promise.all([import('../data/live/client'), import('../data/env')]);
    const db = liveClient();
    let dismissFailure: (() => void) | undefined;
    sessions = createNativeSessionSync(native, {
      clearPlaces,
      isCurrent: target => getMode() === 'live' && target.generation === authGeneration() && target.ownerId === authOwner(),
      onReady: target => {
        dismissFailure?.(); dismissFailure = undefined;
        if (!target.session) return;
        announcePlacesReady();
        // A startup read can precede the native copy of the authenticated session.
        void takeShares();
        window.dispatchEvent(new Event(MONEY_INTAKE_CHANGED));
        void syncPush(); void replayActions(); void scheduleReminders(); void syncCalendar(); void drainMoneyIntake();
      },
      onFailure: (target, retry) => {
        dismissFailure?.();
        dismissFailure = toast(target.session
          ? 'Android account setup is paused because temporary account files could not be cleared. Try again.'
          : 'Android could not finish clearing this account’s temporary files. Try again.',
        {tone: 'danger', duration: 15_000, action: {label: 'Retry', onClick: retry}});
      },
    });
    db.auth.onAuthStateChange((event, session) => {
      if (event === 'INITIAL_SESSION' && !session && readDeviceSession()) return;
      publishAuth(session?.user?{id:session.user.id,email:session.user.email}:null);
      cached = null; resetPushRegistration(); dismissFailure?.(); dismissFailure = undefined;
      const ownerId = session?.user.id ?? null;
      sessions!.update({ownerId, generation: authGeneration(),
        session: session?.access_token && env.supabaseUrl && env.supabasePublishableKey
          ? {url: env.supabaseUrl, key: env.supabasePublishableKey, accessToken: session.access_token,
            expiresAt: (session.expires_at ?? 0) * 1000, ownerId: session.user.id, device: deviceToken()} : null});
    });
  } catch {/* demo or misconfigured: lock-screen actions fall back to opening the app */}
}

/** The one-time "Welcome to the new app" sheet, in its own small React root (nothing in the web app's tree). */
async function welcome(): Promise<void> {
  if (readDevicePref('welcomeSeen', false)) return;
  const [{createElement}, {createRoot}, {default: NativeWelcome}] = await Promise.all([import('react'), import('react-dom/client'), import('./NativeWelcome')]);
  const host = document.createElement('div');
  host.id = 'lemma-native-welcome';
  document.body.appendChild(host);
  createRoot(host).render(createElement(NativeWelcome));
}

export async function startNative(): Promise<void> {
  native = await platformPort.native();
  bindPlaces(native,()=>getMode()==='live'&&!!sessions?.ready());
  void welcome().catch(() => undefined);
  const {App} = await import('@capacitor/app');

  // AW7: the splash lifts on the first paint, not when the native layer starts; launchShowDuration (800 ms) is the cap.
  const splash = import('@capacitor/splash-screen').catch(() => null);
  whenRootPainted(document.getElementById('root'), () => void splash.then(plugin => plugin?.SplashScreen.hide()).catch(() => undefined));
  void followTheme().catch(() => undefined);
  void connectSession();
  // AW3 (E15): one quiet check a day for a newer APK; Settings shows a dot when there is one.
  void App.getInfo().then(info => checkForUpdate(info.version)).catch(() => undefined);

  await App.addListener('appUrlOpen', ({url}) => {
    void (async () => {
      const {finishNativeSignIn} = await import('./auth');
      const {liveClient} = await import('../data/live/client');
      if (await finishNativeSignIn(url, async () => liveClient(), message => toast(message, {tone: 'danger'}))) return;
      openLink(url);
    })();
  });
  const launch = await App.getLaunchUrl().catch(() => undefined);
  if (launch?.url) openLink(launch.url);

  await App.addListener('backButton', ({canGoBack}) => {
    const layerOpen = hasOpenLayer() && !(canGoBack && topLayerOwnsHistory());
    const step = backStep({layerOpen, route: route(), canGoBack});
    if (step === 'close-layer') closeTopLayer();
    else if (step === 'history-back') window.history.back();
    else if (step === 'home') go('/');
    else void App.minimizeApp();
  });

  // AW8: release the back handler on Today with nothing open, so Android shows its back-to-home preview.
  let handling: boolean | null = null;
  const syncBack = () => {
    const wanted = wantsBackHandler({layerOpen: hasOpenLayer(), route: route()});
    if (wanted === handling) return;
    handling = wanted;
    void App.toggleBackButtonHandler({enabled: wanted}).catch(() => {handling = null;});
  };
  let queued = 0;
  const queueBack = () => {if (!queued) queued = window.requestAnimationFrame(() => {queued = 0; syncBack();});};
  window.addEventListener('hashchange', queueBack);
  new MutationObserver(queueBack).observe(document.body, {subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'aria-modal', 'role']});
  syncBack();

  await App.addListener('appStateChange', ({isActive}) => {
    if (!isActive) {
      void flushPlaces(true);
      void getStudyApi().activeStudyEntry().then(entry => {
        if (entry?.status === 'running' && !entry.intervals.some(i => i.kind === 'break' && i.end === null)) {
          backgroundedAt = Date.now(); backgroundEntry = entry.id;
        }
      }).catch(() => undefined);
      void scheduleReminders();
      return;
    }
    sessions?.retry();
    void refreshChosenReminders();
    void replayActions();
    void syncPush();
    void takeShares();
    void drainMoneyIntake();
    void syncCalendar();
    void checkDrift();
  });

  await native.addListener('timerAction', () => {void replayActions();});
  await native.addListener('shareReceived', () => {void takeShares();});
  // N163: Firebase issued (or changed) this phone's token; a push changed the timer notification while the app was closed.
  await native.addListener('pushToken', () => {void syncPush();});
  await native.addListener('timerChanged', () => {announceFocusChange();});
  await native.addListener('moneyObservation', () => {
    window.dispatchEvent(new Event(MONEY_INTAKE_CHANGED));
    void drainMoneyIntake();
  });
  await native.addListener('moneyIntakeCoverage', () => {window.dispatchEvent(new Event(MONEY_INTAKE_CHANGED));});
  window.addEventListener('online', () => {void drainMoneyIntake(); void refreshChosenReminders();});
  window.addEventListener(SURFACE_BETA_CHANGED, () => {void drainMoneyIntake();});
  void syncPush();
  window.addEventListener(FOCUS_CHANGED, () => {void syncTimer();});
  window.addEventListener(DEVICE_PREFS_CHANGED, () => {void syncCalendar();});
  window.setInterval(() => {if (document.visibilityState === 'visible') void syncTimer();}, 60_000);

  await takeShares();
  await replayActions();
  void scheduleReminders();
  void syncCalendar();
}
