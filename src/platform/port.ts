import {BROWSER_SEARCH_LOCAL_LIMIT, BROWSER_SEARCH_QUERY_LIMIT, lemmaNative,
  type BrowserPeekEvents, type BrowserPeekMode, type LemmaLifePlugin, type LemmaNativePlugin,
  type NativeBrowserAcknowledgement, type NativeBrowserGroup, type NativeBrowserMatch, type NativeBrowserSession,
  type NativeRulesGetResult, type NativeRulesSetResult} from './bridge';
import {isNative} from './native';

// Keep this closed to the existing typed bridge surface. Capacitor also exports
// inherited housekeeping methods, which are not Core capabilities.
const coreMethods = {
  screenReaderStatus: true,
  setSession: true,
  clearSession: true,
  timerUpdate: true,
  timerClear: true,
  timerPendingActions: true,
  timerAckActions: true,
  notificationStatus: true,
  requestNotifications: true,
  openNotificationSettings: true,
  openExactAlarmSettings: true,
  remindersSet: true,
  remindersPending: true,
  remindersAck: true,
  studyModeStatus: true,
  studyModeSetEnabled: true,
  openStudyModeSettings: true,
  calendarStatus: true,
  calendarRequest: true,
  calendarList: true,
  calendarSync: true,
  calendarRemoveAll: true,
  calendarBusy: true,
  shareAck: true,
  shareTake: true,
  speakAvailable: true,
  speak: true,
  speakStop: true,
  voiceAvailable: true,
  voiceRecognise: true,
  shortcutsSet: true,
  placesSet: true,
  shareFile: true,
  shareFileChunk: true,
  moneyIntakeStatus: true,
  moneyIntakeSet: true,
  openMoneyNotificationSettings: true,
  moneyIntakePending: true,
  moneyIntakeAck: true,
  moneyIntakeBackfill: true,
  moneyIntakeReconcile: true,
  moneyIntakeForgetDeletedOwner: true,
  moneyUnlock: true,
  moneyOpenUpi: true,
  pushToken: true,
  keyTap: true,
  addListener: true,
} satisfies Record<keyof LemmaNativePlugin, true>;

export type PlatformMethod = keyof typeof coreMethods;
const methodNames = Object.keys(coreMethods) as PlatformMethod[];

export type PlatformCapabilities =
  | {readonly kind: 'unsupported'; readonly methods: readonly []}
  | {readonly kind: 'legacy-android'; readonly methods: readonly PlatformMethod[]};

export interface PlatformPort {
  readonly version: 1;
  discover(): PlatformCapabilities;
  native(): Promise<LemmaNativePlugin>;
  readonly life: LemmaLifePlugin & {supports: typeof supportsLife};
}

type MethodHeader = {name?: unknown; rtype?: unknown};
type PluginHeader = {name?: unknown; methods?: unknown};
type NativeCallback = (plugin: string, method: string, options: unknown, listener?: (value: unknown) => void) => string | null;
type NativeCapacitor = {
  PluginHeaders?: unknown;
  nativePromise?: (plugin: string, method: string, options: unknown) => Promise<unknown>;
  nativeCallback?: NativeCallback;
};
type NativeWindow = Window & {
  androidBridge?: {postMessage?: unknown};
  Capacitor?: NativeCapacitor;
};

const unsupported: PlatformCapabilities = Object.freeze({kind: 'unsupported', methods: Object.freeze([] as const)});

function nativeCapacitor(): NativeCapacitor | undefined {
  if (typeof window === 'undefined' || !isNative()) return;
  const {androidBridge, Capacitor} = window as NativeWindow;
  if (typeof androidBridge?.postMessage === 'function') return Capacitor;
}

function methodHeaders(headers: unknown, plugin: string): readonly (MethodHeader | null)[] {
  if (!Array.isArray(headers)) return [];
  const matches = (headers as (PluginHeader | null)[]).filter(header => header?.name === plugin);
  const methods = matches.length === 1 ? matches[0]?.methods : undefined;
  return Array.isArray(methods) ? methods : [];
}

function advertisedMethod(methods: readonly (MethodHeader | null)[], name: string): MethodHeader | null {
  const entries = methods.filter(method => method?.name === name);
  return entries.length === 1 ? entries[0] : null;
}

function discover(): PlatformCapabilities {
  const capacitor = nativeCapacitor();
  if (!capacitor) return unsupported;
  const advertised = methodHeaders(capacitor.PluginHeaders, 'LemmaNative');
  const canDispatch = (name: string, types: readonly (string | undefined)[]) => {
    const entry = advertisedMethod(advertised, name);
    if (!entry) return false;
    const type = entry.rtype;
    return types.some(allowed => allowed === type) &&
      (type === 'promise' ? typeof capacitor.nativePromise === 'function' : typeof capacitor.nativeCallback === 'function');
  };
  // Android's JSExport omits rtype for the inherited RETURN_NONE listener pair.
  const methods = methodNames.filter(name => name === 'addListener'
    ? canDispatch(name, [undefined, 'none', 'callback']) &&
      canDispatch('removeListener', [undefined, 'none', 'callback', 'promise'])
    : canDispatch(name, ['promise']));
  return methods.length ? {kind: 'legacy-android', methods} : unsupported;
}

const lifePlugin = 'LemmaLife';
type LifePromiseMethod = Exclude<keyof LemmaLifePlugin, 'addListener'>;
type LifeCapabilityMethod = keyof LemmaLifePlugin | 'browserNewTab';
type PeekMethod = 'browserPeek' | 'browserPeekSet' | 'browserPeekClose' | 'browserPeekContext';
const peekMethods = new Set<string>(['browserPeek', 'browserPeekSet', 'browserPeekClose', 'browserPeekContext']);

function lifeCapacitor(allowExternal = false) {
  if (!allowExternal) {
    if (typeof window === 'undefined' || window.top !== window || window.location.origin !== 'https://localhost') return;
    try {
      const path = decodeURIComponent(window.location.pathname);
      if (!path.startsWith('/lemma/') || path.split('/').includes('..')) return;
    } catch { return; }
  }
  return nativeCapacitor();
}

function lifeTransport(method: LifePromiseMethod | 'lifeCapabilities' | 'browserNewTab') {
  const capacitor = lifeCapacitor(method === 'browserOpen');
  const send = capacitor?.nativePromise;
  if (!capacitor || typeof send !== 'function') return;
  const advertised = methodHeaders(capacitor.PluginHeaders, lifePlugin);
  if (advertisedMethod(advertised, method)?.rtype === 'promise') return {capacitor, send};
}

const peekCapabilityObservers = new Set<() => void>();
type PeekCapability = {host: NativeCapacitor; send: NonNullable<NativeCapacitor['nativePromise']>;
  status: 'pending' | 'valid' | 'failed'; available: boolean; promise: Promise<boolean>};
let peekCapability: PeekCapability | undefined;

/** A24 resources are fixed by the installed native build; method headers alone are not availability. */
function probePeekCapability(retryFailure = false): Promise<boolean> {
  const transport = lifeTransport('lifeCapabilities');
  if (!transport || !lifeTransport('browserPeek')) return Promise.resolve(false);
  if (peekCapability?.host === transport.capacitor && peekCapability.send === transport.send &&
      (peekCapability.status !== 'failed' || !retryFailure)) return peekCapability.promise;
  const check: PeekCapability = {host: transport.capacitor, send: transport.send, status: 'pending', available: false, promise: Promise.resolve(false)};
  peekCapability = check;
  check.promise = Promise.resolve().then(() => transport.send.call(transport.capacitor, lifePlugin, 'lifeCapabilities', {}))
    .then(raw => {
      const response = lifeRecord(raw), capabilities = lifeRecord(response?.capabilities), mini = lifeRecord(capabilities?.miniBrowser);
      const valid = response?.ok === true && response.bridgeVersion === 4 && typeof response.enabled === 'boolean' &&
        typeof mini?.available === 'boolean' && ['granted', 'denied', 'not-asked', 'not-needed'].includes(String(mini.permission));
      check.status = valid ? 'valid' : 'failed';
      return valid && response?.enabled === true && mini?.available === true;
    }).catch(() => {check.status = 'failed'; return false;}).then(available => {
      if (peekCapability === check) {check.available = available; peekCapabilityObservers.forEach(notify => notify());}
      return peekCapability === check && available;
    });
  return check.promise;
}

function invalidatePeekCapability() {
  peekCapability = undefined;
  // A native session may become ready after the first discovery refusal.
  // Active views recheck once; render snapshots never retry failed discovery.
  if (peekCapabilityObservers.size) void probePeekCapability();
  peekCapabilityObservers.forEach(notify => notify());
}

/** Metadata observation may precede discovery; opening and context still require a valid reply. */
export const canObserveBrowserPeekState = () => Boolean(lifeTransport('lifeCapabilities') && lifeTransport('browserPeek'));

export function browserPeekCapabilitySnapshot(): boolean {
  const transport = lifeTransport('lifeCapabilities');
  if (!transport || !lifeTransport('browserPeek')) return false;
  void probePeekCapability();
  return peekCapability?.host === transport.capacitor && peekCapability.send === transport.send && peekCapability.available;
}

export function subscribeBrowserPeekCapability(notify: () => void): () => void {
  peekCapabilityObservers.add(notify);
  void probePeekCapability();
  return () => {peekCapabilityObservers.delete(notify);};
}

type PhoneDataCheck = {host: NativeCapacitor; send: NonNullable<NativeCapacitor['nativePromise']>; promise: Promise<boolean>};
let phoneDataCheck: PhoneDataCheck | undefined;

/** OS-L61: the host can open a phone data screen. Only a host with a phone data provider (the Canary, A29) reports
 *  one of its sources; the community app reports none. A refusal is not kept, so a later visit asks again. */
export function phoneDataAvailable(): Promise<boolean> {
  const transport = lifeTransport('lifeCapabilities');
  if (!transport || !lifeTransport('phoneDataOpen')) return Promise.resolve(false);
  if (phoneDataCheck?.host === transport.capacitor && phoneDataCheck.send === transport.send) return phoneDataCheck.promise;
  const check: PhoneDataCheck = {host: transport.capacitor, send: transport.send, promise: Promise.resolve(false)};
  phoneDataCheck = check;
  check.promise = Promise.resolve().then(() => transport.send.call(transport.capacitor, lifePlugin, 'lifeCapabilities', {}))
    .then(raw => {
      const response = lifeRecord(raw), capabilities = lifeRecord(response?.capabilities);
      return response?.ok === true && ['health', 'usage', 'imap'].some(name => lifeRecord(capabilities?.[name])?.available === true);
    }).catch(() => false).then(available => {
      if (!available && phoneDataCheck === check) phoneDataCheck = undefined;
      return available;
    });
  return check.promise;
}

function supportsLife(method: PeekMethod): Promise<boolean>;
function supportsLife(method: Exclude<LifeCapabilityMethod, PeekMethod>): boolean;
function supportsLife(method: LifeCapabilityMethod): boolean | Promise<boolean>;
function supportsLife(method: LifeCapabilityMethod): boolean | Promise<boolean> {
  if (peekMethods.has(method)) return probePeekCapability(true).then(available => available && lifeTransport(method as PeekMethod) !== undefined);
  return method === 'addListener' ? browserPeekCapabilitySnapshot() : lifeTransport(method) !== undefined;
}

const unsupportedLife = {ok: false, error: 'unsupported'} as const;
const unavailableLife = {ok: false, error: 'unavailable'} as const;

function lifeRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

async function dispatchLife(method: LifePromiseMethod, options: unknown): Promise<unknown> {
  if (peekMethods.has(method) && !await supportsLife(method as PeekMethod)) return unsupportedLife;
  const transport = lifeTransport(method);
  if (!transport) return unsupportedLife;
  return transport.send.call(transport.capacitor, lifePlugin, method, options);
}

async function callLife(method: LifePromiseMethod, options: unknown): Promise<Record<string, unknown> | null> {
  return lifeRecord(await dispatchLife(method, options));
}

function browserFailure(result: Record<string, unknown> | null) {
  if (result?.ok === false && typeof result.error === 'string') return {ok: false, error: result.error} as const;
  return unavailableLife;
}

const browserPeek: LemmaLifePlugin['browserPeek'] = async options => {
  const result = await callLife('browserPeek', options);
  if (result?.ok === false) return browserFailure(result);
  if (result?.shown === true && typeof result.tabId === 'string' && result.tabId.length > 0) return {shown: true, tabId: result.tabId};
  if (result?.shown === false && result.tabId === null) return {shown: false, tabId: null};
  return unavailableLife;
};

async function browserCommand(method: 'browserPeekSet' | 'browserPeekClose' | 'browserSettingsOpen' | 'phoneDataOpen', options: unknown): Promise<NativeBrowserAcknowledgement> {
  const raw = await dispatchLife(method, options);
  const result = lifeRecord(raw);
  // Capacitor's resolve() omits the result. Some hosts acknowledge the command explicitly.
  if (raw === undefined || result?.ok === true || result && Object.keys(result).length === 0) return {ok: true};
  return browserFailure(result);
}

const browserPeekContext: LemmaLifePlugin['browserPeekContext'] = async () => {
  const result = await callLife('browserPeekContext', {});
  if (result?.ok === false) return browserFailure(result);
  if (typeof result?.title !== 'string' || typeof result.url !== 'string' ||
      result.selection !== undefined && typeof result.selection !== 'string') return unavailableLife;
  return {title: result.title, url: result.url, ...(result.selection === undefined ? {} : {selection: result.selection})};
};

function isBrowserPeekMode(value: unknown): value is BrowserPeekMode {
  return value === 'float' || value === 'dock' || value === 'bubble' || value === 'full';
}

const addLifeListener: LemmaLifePlugin['addListener'] = (event, handler) => {
  if (!(event === 'browserPeekState' ? canObserveBrowserPeekState() : browserPeekCapabilitySnapshot())) {
    throw new Error('LemmaLife listener unavailable');
  }
  let active = true;
  const receive = (message: Event) => {
    const state = message instanceof CustomEvent ? lifeRecord(message.detail) : null;
    if (!active || !state) return;
    if (event === 'browserPeekContextReady') {
      if (state.destination === 'tutor' || state.destination === 'notes') {
        handler({destination: state.destination} as BrowserPeekEvents[typeof event]);
      }
      return;
    }
    const {mode, tabId, title, url, loading, claude} = state;
    if (mode === null && tabId === null && title === null && url === null && loading === false && claude === 'none') {
      handler(null as BrowserPeekEvents[typeof event]);
    }
    if (isBrowserPeekMode(mode) && typeof tabId === 'string' && tabId && typeof title === 'string' &&
        typeof url === 'string' && typeof loading === 'boolean' && (claude === 'none' || claude === 'watch')) {
      handler({mode, tabId, title, url, loading, claude} as BrowserPeekEvents[typeof event]);
    }
  };
  window.addEventListener(event, receive);
  return {remove: () => {
    if (!active) return;
    active = false;
    window.removeEventListener(event, receive);
  }};
};

const invalidBrowserRequest = {ok: false, error: 'invalid_request'} as const;

async function browserAction(method: 'browserOpen' | 'browserOpenTab', options: unknown): Promise<NativeBrowserAcknowledgement> {
  const result = await callLife(method, options);
  return result?.ok === true ? {ok: true as const} : browserFailure(result);
}

function hasFields(value: unknown, fields: readonly string[]): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
}

function isBrowserAddress(value: unknown): value is string {
  if (typeof value !== 'string' || !/^https?:\/\/[^/\\\s]/i.test(value) || /[\u0000-\u001f\u007f\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    return Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

function isPersonalBrowserMatch(value: unknown): value is NativeBrowserMatch {
  // A23's Personal rows carry only these fields. Drop mistyped rows and any
  // row with a profile or privacy marker outside that contract.
  return hasFields(value, ['kind', 'url', 'title']) &&
    (value.kind === 'tab' || value.kind === 'bookmark' || value.kind === 'history') &&
    typeof value.title === 'string' && isBrowserAddress(value.url);
}

function isBrowserQuery(value: unknown): value is string {
  return typeof value === 'string' && value.length <= BROWSER_SEARCH_QUERY_LIMIT;
}

const browserOpen: LemmaLifePlugin['browserOpen'] = options => browserAction('browserOpen', options);

const browserOpenTab: LemmaLifePlugin['browserOpenTab'] = async options => {
  if (!hasFields(options, ['url']) && !hasFields(options, ['url', 'background'])) return invalidBrowserRequest;
  const {url, background} = options;
  if (!isBrowserAddress(url) || (background !== undefined && typeof background !== 'boolean')) return invalidBrowserRequest;
  return browserAction('browserOpenTab', background === undefined ? {url} : {url, background});
};

const browserSearchLocal: LemmaLifePlugin['browserSearchLocal'] = async options => {
  if (!hasFields(options, ['q', 'limit']) || !isBrowserQuery(options.q) ||
      !Number.isInteger(options.limit) || options.limit < 1 || options.limit > BROWSER_SEARCH_LOCAL_LIMIT) {
    return invalidBrowserRequest;
  }
  const result = await callLife('browserSearchLocal', {q: options.q, limit: options.limit});
  if (result?.ok === true && hasFields(result, ['ok', 'results']) && Array.isArray(result.results)) {
    return {ok: true, results: result.results.filter(isPersonalBrowserMatch).slice(0, options.limit)};
  }
  return browserFailure(result);
};

const browserSuggest: LemmaLifePlugin['browserSuggest'] = async options => {
  if (!hasFields(options, ['q']) || !isBrowserQuery(options.q)) return invalidBrowserRequest;
  const result = await callLife('browserSuggest', {q: options.q});
  if (result?.ok === true && Array.isArray(result.suggestions) && result.suggestions.every(text => typeof text === 'string')) {
    return {ok: true, suggestions: result.suggestions};
  }
  return browserFailure(result);
};

const browserWayPages=new Set(['pages','stars','reading','history','downloads']);
const browserWay:LemmaLifePlugin['browserWay']=async options=>{
  if(options?.action==='open'){
    if(!hasFields(options,['action','page'])||!browserWayPages.has(options.page))return invalidBrowserRequest;
    const reply=await callLife('browserWay',{action:'open',page:options.page});
    return reply?.ok===true?{ok:true}:browserFailure(reply);
  }
  if(!hasFields(options,['action'])||options.action!=='list')return invalidBrowserRequest;
  const result=await callLife('browserWay',{action:'list'});
  if(!result||!hasFields(result,['sites'])||!Array.isArray(result.sites))return browserFailure(result);
  const sites:Array<{name:string;address:string}>=[];
  for(const value of result.sites){
    if(sites.length>=24)break;
    const row=lifeRecord(value);
    // The native contract returns only Personal first-page sites. An extra
    // Private marker or a different record shape is not projected as a site.
    if(!row||!hasFields(row,['name','address'])||typeof row.name!=='string'||!row.name.trim()||
      Array.from(row.name).length>120||!isBrowserAddress(row.address)||!row.address.startsWith('https://'))continue;
    if(!sites.some(site=>site.address===row.address))sites.push({name:row.name,address:row.address});
  }
  return {sites};
};

const browserSessionStates = new Set<unknown>(['waiting_for_chat', 'active', 'paused', 'handed_over', 'ended']);
function isBrowserSession(value: unknown): value is NativeBrowserSession {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return typeof row.id === 'string' && row.id.length > 0 && (row.kind === 'watch' || row.kind === 'drive') &&
    browserSessionStates.has(row.state) && typeof row.task === 'string' &&
    (row.client === undefined || typeof row.client === 'string') &&
    typeof row.endsAt === 'string' && Number.isFinite(Date.parse(row.endsAt));
}

// Only names and opaque aliases leave the phone's group picker. Never
// project a partial group if a page is private or lacks a privacy marker.
function groupLabel(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && Array.from(value).length <= 120 &&
    !/(?:[a-z]+:\/\/|\bwww\.)/i.test(value);
}
function publicGroup(data: unknown): NativeBrowserGroup | null {
  const row = lifeRecord(data);
  if (!row || row.private !== false || typeof row.alias !== 'string' ||
      !/^[A-Za-z][a-zA-Z0-9_.-]{0,63}$/.test(row.alias) || !groupLabel(row.name) ||
      typeof row.colour !== 'string' || !/^[a-z]{1,20}$/.test(row.colour) ||
      !Array.isArray(row.pages) || row.count !== row.pages.length || row.count < 1 || row.count > 20) return null;
  const pages = [];
  for (const item of row.pages) {
    const page = lifeRecord(item);
    if (page?.private !== false || !groupLabel(page.name)) return null;
    pages.push({name: page.name, private: false as const});
  }
  return {alias: row.alias, name: row.name, count: row.count, colour: row.colour, private: false, pages};
}

const browserGroups: LemmaLifePlugin['browserGroups'] = async () => {
  const picker = typeof document !== 'undefined' && document.querySelector('dialog.ln-group-sheet[open]');
  if (!picker) return unavailableLife;
  const result = await callLife('browserGroups', {}).catch(() => null);
  if (!picker.isConnected || !picker.hasAttribute('open') || result?.ok !== true ||
      !Array.isArray(result.groups) || result.groups.length > 20) return unavailableLife;
  const aliases = new Set<string>();
  const groups = [];
  for (const entry of result.groups) {
    const alias = lifeRecord(entry)?.alias;
    if (typeof alias !== 'string' || aliases.has(alias)) return unavailableLife;
    aliases.add(alias);
    const group = publicGroup(entry);
    if (group) groups.push(group);
  }
  return {ok: true, groups};
};

const browserSessions: LemmaLifePlugin['browserSessions'] = async () => {
  const result = await callLife('browserSessions', {}).catch(() => null);
  if (result?.ok === true && Array.isArray(result.sessions) && result.sessions.every(isBrowserSession)) {
    return {ok: true, sessions: result.sessions};
  }
  if (result?.ok === false && typeof result.error === 'string') return {ok: false, error: result.error};
  return {ok: false, error: 'unavailable'};
};

const setSecureWindow: LemmaLifePlugin['setSecureWindow'] = async options => {
  const result = await callLife('setSecureWindow', options).catch(() => null);
  return {ok: result?.ok === true};
};

const confirmAppLock: LemmaLifePlugin['confirmAppLock'] = async () => {
  const result = await callLife('confirmAppLock', {}).catch(() => null);
  return {authenticated: result?.authenticated === true};
};

const rulesGet: LemmaLifePlugin['rulesGet'] = async () => {
  const result = await callLife('rulesGet', {}).catch(() => null);
  if (result?.ok === true && Array.isArray(result.rules)) return result as NativeRulesGetResult;
  if (result?.ok === false && typeof result.error === 'string') return {ok: false, error: result.error};
  return {ok: false, error: 'unavailable'};
};

const rulesSet: LemmaLifePlugin['rulesSet'] = async options => {
  const result = await callLife('rulesSet', options).catch(() => null);
  if (result?.ok === true && typeof result.applied === 'number' && Array.isArray(result.changes)) return result as NativeRulesSetResult;
  if (result?.ok === false && typeof result.error === 'string') return {ok: false, error: result.error};
  return {ok: false, error: 'unavailable'};
};

function requireMethod(native: LemmaNativePlugin | null, method: PlatformMethod): LemmaNativePlugin {
  const capability = discover();
  if (native && capability.kind === 'legacy-android' && capability.methods.includes(method)) return native;
  const label = capability.kind === 'legacy-android' ? '"LemmaNative.' + method + '()"' : '"LemmaNative" plugin';
  throw Object.assign(new Error(label + ' is not implemented on ' + (isNative() ? 'android' : 'web')), {
    code: 'UNIMPLEMENTED',
  });
}

function guardNative(native: LemmaNativePlugin | null): LemmaNativePlugin {
  // Every key is in the exhaustive Core table; forwarding preserves its arguments and result.
  return Object.freeze(Object.fromEntries(methodNames.map(method => [method, async (...args: unknown[]) => {
    const bound = requireMethod(native, method);
    if (typeof bound[method] !== 'function') throw Object.assign(new Error('Native method is unavailable'), {code: 'UNIMPLEMENTED'});
    const result = await Reflect.apply(bound[method], bound, args);
    if (method === 'setSession' || method === 'clearSession') invalidatePeekCapability();
    return result;
  }]))) as unknown as LemmaNativePlugin;
}

const adapters = new WeakMap<LemmaNativePlugin, LemmaNativePlugin>();
let unbound: LemmaNativePlugin | undefined;
async function bindNative(load: () => Promise<LemmaNativePlugin>): Promise<LemmaNativePlugin> {
  if (discover().kind === 'unsupported') return unbound ??= guardNative(null);
  // Finish loading before callers check that their owner or operation is still current.
  const native = await load();
  const existing = adapters.get(native);
  if (existing) return existing;
  const adapter = guardNative(native);
  adapters.set(native, adapter);
  return adapter;
}

/** Version describes the Core adapter. Legacy Android supplies method headers, not a versioned host descriptor. */
export const platformPort: PlatformPort = {
  version: 1,
  discover,
  native: () => lemmaNative(bindNative),
  life: {
    browserWay,
    supports: supportsLife,
    browserOpen, browserOpenTab, browserSearchLocal, browserSuggest, browserGroups, browserPeek,
    browserPeekSet: options => browserCommand('browserPeekSet', options),
    browserPeekClose: () => browserCommand('browserPeekClose', {}),
    browserPeekContext, browserSettingsOpen: () => browserCommand('browserSettingsOpen', {}),
    phoneDataOpen: () => browserCommand('phoneDataOpen', {}),
    addListener: addLifeListener, browserSessions, setSecureWindow, confirmAppLock, rulesGet, rulesSet,
  },
};
