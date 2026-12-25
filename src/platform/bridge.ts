import type {RuleAction, RuleDecision} from '../features/security/rules/model';

export type NativeBrowserSession = {
  readonly id: string;
  readonly kind: 'watch' | 'drive';
  readonly state: 'waiting_for_chat' | 'active' | 'paused' | 'handed_over' | 'ended';
  readonly task: string;
  readonly client?: string;
  readonly endsAt: string;
};
export type NativeBrowserGroup = {
  readonly alias: string;
  readonly name: string;
  readonly colour: string;
  readonly count: number;
  readonly private: false;
  readonly pages: readonly {readonly name: string; readonly private: false}[];
};
export type NativeBrowserGroupsResult =
  | {readonly ok: true; readonly groups: readonly NativeBrowserGroup[]}
  | {readonly ok: false; readonly error: string};

export type NativeBrowserSessionsResult =
  | {readonly ok: true; readonly sessions: readonly NativeBrowserSession[]}
  | {readonly ok: false; readonly error: string};

export type BrowserPeekMode = 'float' | 'dock' | 'bubble' | 'full';
export type BrowserPeekFrom = 'tutor' | 'reader' | 'money' | 'search' | 'today' | 'other';
export type BrowserPeekSize = 'small' | 'medium' | 'large';
export type BrowserPeekOptions = {readonly url: string; readonly mode: BrowserPeekMode; readonly from: BrowserPeekFrom};
export type BrowserPeekSetOptions = {readonly mode: BrowserPeekMode; readonly size?: BrowserPeekSize};
export type BrowserPeekState = {
  readonly mode: BrowserPeekMode;
  readonly tabId: string;
  readonly title: string;
  readonly url: string;
  readonly loading: boolean;
  readonly claude: 'none' | 'watch';
};
export type BrowserPeekContext = {readonly title: string; readonly url: string; readonly selection?: string};
export type BrowserPeekContextReady = {readonly destination: 'tutor' | 'notes'};
export type BrowserPeekEvents = {
  browserPeekState: BrowserPeekState | null;
  browserPeekContextReady: BrowserPeekContextReady;
};

export const BROWSER_SEARCH_LOCAL_LIMIT = 50;
export const BROWSER_SEARCH_QUERY_LIMIT = 512;

export type NativeBrowserMatch = {
  readonly kind: 'tab' | 'bookmark' | 'history';
  readonly url: string;
  readonly title: string;
};

type NativeBrowserFailure = {readonly ok: false; readonly error: string};
export type NativeBrowserAcknowledgement = {readonly ok: true} | NativeBrowserFailure;
export type NativeBrowserSearchResult =
  | {readonly ok: true; readonly results: readonly NativeBrowserMatch[]}
  | NativeBrowserFailure;
export type NativeBrowserSuggestResult =
  | {readonly ok: true; readonly suggestions: readonly string[]}
  | NativeBrowserFailure;

export type NativeRuleChange = {target: string; actionClass: RuleAction; decision: RuleDecision; scope: 'all' | 'session'};
export type NativeRulesGetResult = {
  ok: true;
  rules: (Omit<NativeRuleChange, 'scope'> & {
    source: 'fixed' | 'default' | 'group' | 'site' | 'session';
    signedHere: boolean;
  })[];
} | {ok: false; error: string};
export type NativeRulesSetResult = {
  ok: true;
  applied: number;
  sessionId?: string;
  phoneId?: string;
  policyRevision?: string;
  changes: (NativeRuleChange & {policyEdit?: {statement: string; signatureBase64: string}})[];
} | {ok: false; error: string};

/**
 * N123 · the TypeScript face of the app's own Kotlin-free native plugin (`LemmaNativePlugin.java`).
 * Core callers use `platformPort` for runtime capability checks.
 */
export interface NativeSession {device?:string;ownerId?:string;url: string; key: string; accessToken: string; expiresAt: number}

/** What the lock screen, notification and tile show. Built by `nativeTimerState` from the server study entry. */
export interface NativeTimerState {
  entryId: string;
  entryStartedAt?:number;
  ownerId?:string;
  version: number;
  status: 'running' | 'paused' | 'break';
  intention: string;
  /** Path title or subject, the notification's sub-text. */
  context: string;
  mode: 'pomodoro' | 'flowtime' | 'open';
  /** Focused milliseconds up to `asOf`. */
  device?:string;
  leaseVersion?:number;
  focusedMs: number;
  asOf: number;
  /** End of the current timed phase (epoch ms), or 0 for an open session. */
  phaseEndsAt: number;
  /** Length of the current timed phase in ms (for the progress bar), or 0. */
  phaseMs: number;
  cycle: number;
  cycles: number;
  breakMinutes: number;
  focusMinutes: number;
  clock24h: boolean;
}

export interface PendingTimerAction {
  id: string;
  action: 'pause' | 'resume' | 'break' | 'finish' | 'save' | 'thought';
  entryId: string;
  version: number;
  at: number;
  text?: string;
  device?:string;
  ownerId?:string;
}

/** Pending Done from a task reminder. The native queue is bound to its owner. */
export interface PendingReminderAction {id: string; taskId: string; version: number; at: number}

export interface NativeReminder {
  kind?: 'chosen' | 'morning';
  taskId?: string;
  version?: number;
  /** Stable id: re-sending the same id replaces the scheduled reminder. */
  id: string;
  channel: 'review' | 'calendar' | 'plan' | 'resume' | 'digest' | 'tutor';
  at: number;
  endsAt?: number;
  title: string;
  body: string;
  /** Route opened by a tap, e.g. `/review`. */
  route: string;
  actions: {id: 'open' | 'later' | 'not_today' | 'snooze10' | 'start_block' | 'task_done'; label: string; route?: string}[];
  /** Lock-screen text when the content is private. */
  publicTitle: string;
}

export interface NativeReminderPlan {
  candidates: NativeReminder[];
  maxPerDay: number;
  zone: string;
}

export interface DeviceCalendarEvent {key: string; title: string; start: number; end: number; description: string; timeZone: string}
export interface DeviceCalendar {id: string; name: string; account: string; colour: number}
/** OS-L94 / A49. This descriptor carries metadata, never the backing URI. */
export interface SharedReference {
  transientRef: string;
  displayName: string;
  declaredType: string;
  size: number;
  source: 'share' | 'picker';
  accessState: 'ready' | 'expired' | 'denied';
  reason?: 'too_large' | 'unsupported_type' | 'unreadable';
}
export interface SharedItem {id?: string; kind: 'text' | 'file'; references?: SharedReference[]; droppedCount?: number; text?: string; subject?: string; files?: {path: string; name: string; mime: string; size: number}[]}
export interface ShareTakeOptions {
  session: string;
  fileIntake?: true;
  picker?: true;
}

export type PermissionWord = 'granted' | 'denied' | 'prompt';
export interface NativeMoneyObservation {
  id: string; source: 'sms' | 'notification'; sender: string; accountMask: string | null;
  amountMinor: number; currency: 'INR'; occurredAt: string; reference: string | null;
  merchantText: string; bodyHash: string; templateVersion: 'in-bank-v1';
}
export interface NativeMoneyIntakeStatus {
  smsPermission: PermissionWord; notificationAccess: boolean; smsEnabled: boolean;
  notificationsEnabled: boolean; pending: number | null;
  overflow: boolean; storageError: boolean; expired: boolean; signOutLoss: boolean; consentLoss: boolean; reconciliationId: string | null;
}
export type NativeMoneyIntakeSource = 'sms' | 'notification';

/** The one place table is copied to a capable phone, never rebuilt there by the web app. */
export interface NativePlace {
  readonly path:string; readonly name:string; readonly to:string; readonly sign:string;
  readonly tone?:string; readonly also?:readonly string[]; readonly seen?:number;
}
export type NativeBrowserWayPage='pages'|'stars'|'reading'|'history'|'downloads';
export type NativeBrowserWayInput={action:'list'}|{action:'open';page:NativeBrowserWayPage};
export interface NativeBrowserSite {readonly name:string;readonly address:string}
export type NativeBrowserWayResult={readonly sites:readonly NativeBrowserSite[]}|NativeBrowserAcknowledgement;

export interface LemmaNativePlugin {
  /** No automatic navigation while spoken feedback is active or unknown. */
  screenReaderStatus?(): Promise<{enabled:boolean}>;
  setSession(session: NativeSession): Promise<void>;
  clearSession(): Promise<void>;

  timerUpdate(options: {state: NativeTimerState}): Promise<void>;
  timerClear(): Promise<void>;
  timerPendingActions(): Promise<{actions: PendingTimerAction[]}>;
  timerAckActions(options: {ids: string[]}): Promise<void>;

  notificationStatus(): Promise<{permission: PermissionWord; exactAlarms: boolean; channelsBlocked: string[]}>;
  requestNotifications(): Promise<{permission: PermissionWord}>;
  openNotificationSettings(options: {channel?: string}): Promise<void>;
  openExactAlarmSettings(): Promise<void>;
  /** Supported button IDs are explicit. A queue alone does not promise Done. */
  remindersPending?(): Promise<{actions: PendingReminderAction[]; supportedActions?: string[]; supportedKinds?: string[]}>;
  remindersAck?(options: {ids: string[]}): Promise<void>;
  remindersSet(options: {
    items: NativeReminder[];
    schedule?: NativeReminderPlan;
  }): Promise<{scheduled: number}>;

  studyModeStatus(): Promise<{access: boolean; enabled: boolean; active: boolean}>;
  studyModeSetEnabled(options: {enabled: boolean}): Promise<void>;
  openStudyModeSettings(): Promise<void>;

  calendarStatus(): Promise<{permission: PermissionWord}>;
  calendarRequest(): Promise<{permission: PermissionWord}>;
  calendarList(): Promise<{calendars: DeviceCalendar[]}>;
  calendarSync(options: {events: DeviceCalendarEvent[]; from: number; to: number}): Promise<{inserted: number; updated: number; deleted: number}>;
  calendarRemoveAll(): Promise<{deleted: number}>;
  calendarBusy(options: {from: number; to: number; calendarIds: string[]}): Promise<{busy: {start: number; end: number}[]}>;

  shareAck(options: {paths: string[]} | {id: string; session: string; paths?: string[];
    references?: {transientRef: string; disposition: 'consumed' | 'discarded'}[]}): Promise<void>;
  shareTake(options?: ShareTakeOptions): Promise<{items: SharedItem[]}>;
  /** Available only when the phone has an installed English voice that works offline. */
  speakAvailable?(): Promise<{available: boolean}>;
  speak?(options:{text:string}): Promise<void>;
  speakStop?(): Promise<void>;
  voiceAvailable(): Promise<{available: boolean}>;
  voiceRecognise(options: {prompt: string}): Promise<{text: string | null}>;
  shortcutsSet(options: {items: {id: string; label: string; route: string}[]}): Promise<void>;
  placesSet?(options:{items:readonly NativePlace[]}):Promise<void>;
  /** AW2: write `text` to the app's cache as `name` and open Android's share sheet with it. */
  shareFile(options: {name: string; mime: string; text: string; title?: string}): Promise<{shared: boolean}>;
  shareFileChunk(options:
    | {operation: 'start'; id: string; name: string; mime: string; bytes: number}
    | {operation: 'append'; id: string; text: string}
    | {operation: 'finish'; id: string; title: string}
    | {operation: 'cancel'; id: string}
  ): Promise<{shared: boolean} | undefined>;

  moneyIntakeStatus(options: {ownerId: string}): Promise<NativeMoneyIntakeStatus>;
  moneyIntakeSet(options: {ownerId: string; source: NativeMoneyIntakeSource; enabled: boolean}): Promise<void>;
  openMoneyNotificationSettings(): Promise<void>;
  moneyIntakePending(options: {ownerId: string}): Promise<{ownerId: string; items: NativeMoneyObservation[]}>;
  moneyIntakeAck(options: {ownerId: string; ids: string[]}): Promise<void>;
  moneyIntakeBackfill(options: {ownerId: string; days: number}): Promise<{pending: number | null}>;
  moneyIntakeReconcile(options: {ownerId: string; reconciliationId: string}): Promise<void>;
  moneyIntakeForgetDeletedOwner(options: {ownerId: string}): Promise<void>;
  moneyUnlock(options: {ownerId: string}): Promise<{authenticated: boolean}>;
  moneyOpenUpi(options: {url: string; ownerId: string; expiresAt?: number}): Promise<{opened: boolean}>;

  /** N163: this phone's Firebase Cloud Messaging token. `configured` is false when the app has no Firebase values; `token` is null until Firebase issues one (a `pushToken` event follows). */
  pushToken(): Promise<{configured: boolean; token: string | null}>;

  /** N220: the system keyboard-tap haptic (HapticFeedbackConstants.KEYBOARD_TAP) on the web view. */
  keyTap(): Promise<void>;

  addListener(event: 'timerAction' | 'shareReceived' | 'pushToken' | 'timerChanged' | 'moneyObservation' | 'moneyIntakeCoverage', handler: () => void): Promise<{remove: () => Promise<void>}>;
}

/** Android's separate LemmaLife plugin. */
export interface LemmaLifePlugin {
  browserWay(options:NativeBrowserWayInput):Promise<NativeBrowserWayResult>;
  browserOpen(options: {readonly url?: string; readonly site?: string}): Promise<NativeBrowserAcknowledgement>;
  browserOpenTab(options: {readonly url: string; readonly background?: boolean}): Promise<NativeBrowserAcknowledgement>;
  browserSearchLocal(options: {readonly q: string; readonly limit: number}): Promise<NativeBrowserSearchResult>;
  browserSuggest(options: {readonly q: string}): Promise<NativeBrowserSuggestResult>;
  browserSettingsOpen(): Promise<NativeBrowserAcknowledgement>;
  /** OS-L61 / A29: opens the Canary's phone data screen (Health Connect, Screen time, IMSc mail). */
  phoneDataOpen(): Promise<NativeBrowserAcknowledgement>;
  browserPeek(options: BrowserPeekOptions): Promise<{readonly shown: true; readonly tabId: string} | {readonly shown: false; readonly tabId: null} | NativeBrowserFailure>;
  browserPeekSet(options: BrowserPeekSetOptions): Promise<NativeBrowserAcknowledgement>;
  browserPeekClose(): Promise<NativeBrowserAcknowledgement>;
  browserPeekContext(): Promise<BrowserPeekContext | NativeBrowserFailure>;
  addListener<Event extends keyof BrowserPeekEvents>(event: Event, handler: (state: BrowserPeekEvents[Event]) => void): {remove: () => void};
  browserGroups(): Promise<NativeBrowserGroupsResult>;
  browserSessions(): Promise<NativeBrowserSessionsResult>;
  setSecureWindow(options: {enabled: boolean}): Promise<{ok: boolean}>;
  confirmAppLock(): Promise<{authenticated: boolean}>;
  rulesGet(): Promise<NativeRulesGetResult>;
  rulesSet(options: {changes: NativeRuleChange[]}): Promise<NativeRulesSetResult>;
}

/**
 * Capacitor's plugin proxy answers every property with a native method, `then` included, so a promise that resolves
 * to it treats it as a thenable and calls a native `then()` that does not exist: every call silently failed on the
 * phone (Owner report, 12 Nov 2026). Hand out a view that has no `then`.
 */
export function notThenable<T extends object>(proxy: T): T {
  return new Proxy(proxy, {get: (target, property) => property === 'then' ? undefined : Reflect.get(target, property)});
}

let plugin: Promise<LemmaNativePlugin> | null = null;
let testPlugin: Promise<LemmaNativePlugin> | null = null;

function loadPlugin(): Promise<LemmaNativePlugin> {
  return plugin ??= import('@capacitor/core').then(({registerPlugin}) => notThenable(registerPlugin<LemmaNativePlugin>('LemmaNative')));
}

/** Transport seam for the PlatformPort adapter and the low-level bridge test. */
export function lemmaNative(adapt?: (load: typeof loadPlugin) => Promise<LemmaNativePlugin>): Promise<LemmaNativePlugin> {
  return testPlugin ?? (adapt ? adapt(loadPlugin) : loadPlugin());
}

export function setLemmaNativeForTests(fake: LemmaNativePlugin | null): void {
  testPlugin = fake ? Promise.resolve(fake) : null;
  plugin = null;
}
