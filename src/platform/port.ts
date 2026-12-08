import {lemmaNative, type BrowserPeekMode, type LemmaLifePlugin, type LemmaNativePlugin,
  type NativeBrowserActionResult, type NativeBrowserSession,
  type NativeRulesGetResult, type NativeRulesSetResult} from './bridge';
import {isNative} from './native';

// Keep this closed to the existing typed bridge surface. Capacitor also exports
// inherited housekeeping methods, which are not Core capabilities.
const coreMethods = {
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
  voiceAvailable: true,
  voiceRecognise: true,
  shortcutsSet: true,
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
  readonly life: LemmaLifePlugin & {supports(method: keyof LemmaLifePlugin): boolean};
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

function lifeCapacitor(allowExternal = false) {
  if (!allowExternal && (typeof window === 'undefined' || window.top !== window || window.location.origin !== 'https://localhost' ||
      !window.location.pathname.startsWith('/lemma/'))) return;
  return nativeCapacitor();
}

function lifeTransport(method: LifePromiseMethod) {
  const capacitor = lifeCapacitor(method === 'browserOpen');
  const send = capacitor?.nativePromise;
  if (!capacitor || typeof send !== 'function') return;
  const advertised = methodHeaders(capacitor.PluginHeaders, lifePlugin);
  if (advertisedMethod(advertised, method)?.rtype === 'promise') return {capacitor, send};
}

function lifeListenerTransport() {
  const capacitor = lifeCapacitor();
  const callback = capacitor?.nativeCallback;
  if (!capacitor || typeof callback !== 'function') return;
  const advertised = methodHeaders(capacitor.PluginHeaders, lifePlugin);
  const add = advertisedMethod(advertised, 'addListener'), remove = advertisedMethod(advertised, 'removeListener');
  const callbackTypes: unknown[] = [undefined, 'none', 'callback'];
  if (!add || !remove || !callbackTypes.includes(add.rtype)) return;
  if (callbackTypes.includes(remove.rtype)) {
    return {capacitor, callback, remove: (options: unknown) => callback.call(capacitor, lifePlugin, 'removeListener', options)};
  }
  const send = capacitor.nativePromise;
  if (remove.rtype === 'promise' && typeof send === 'function') {
    return {capacitor, callback, remove: (options: unknown) => send.call(capacitor, lifePlugin, 'removeListener', options)};
  }
}

const unsupportedLife = {ok: false, error: 'unsupported'} as const;
const unavailableLife = {ok: false, error: 'unavailable'} as const;

function lifeRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

async function dispatchLife(method: LifePromiseMethod, options: unknown): Promise<unknown> {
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

const browserOpen: LemmaLifePlugin['browserOpen'] = async options => {
  const result = await callLife('browserOpen', options);
  if (result?.ok === true) return {ok: true};
  return browserFailure(result);
};

const browserPeek: LemmaLifePlugin['browserPeek'] = async options => {
  const result = await callLife('browserPeek', options);
  if (result?.ok === false) return browserFailure(result);
  if (typeof result?.shown === 'boolean' && typeof result.tabId === 'string' && result.tabId.length > 0) {
    return {shown: result.shown, tabId: result.tabId};
  }
  return unavailableLife;
};

async function browserCommand(method: 'browserPeekSet' | 'browserPeekClose' | 'browserSettingsOpen', options: unknown): Promise<NativeBrowserActionResult> {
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
  const transport = lifeListenerTransport();
  if (!transport) throw new Error('LemmaLife listener unavailable');
  let active = true;
  const receive = (value: unknown) => {
    const state = lifeRecord(value);
    if (!active || !state) return;
    const {mode, tabId, title, url, loading, claude} = state;
    if (mode === 'none' && (tabId === undefined || tabId === null || tabId === '')) handler(null);
    if (isBrowserPeekMode(mode) && typeof tabId === 'string' && tabId && typeof title === 'string' &&
        typeof url === 'string' && typeof loading === 'boolean' && (claude === 'none' || claude === 'watch')) {
      handler({mode, tabId, title, url, loading, claude});
    }
  };
  const callbackId = transport.callback.call(transport.capacitor, lifePlugin, 'addListener', {eventName: event}, receive);
  if (typeof callbackId !== 'string' || !callbackId) throw new Error('LemmaLife listener unavailable');
  return {remove: () => {
    if (!active) return;
    active = false;
    // Ignore a late event even if the host has already disconnected.
    void Promise.resolve(transport.remove({eventName: event, callbackId})).catch(() => undefined);
  }};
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
    return Reflect.apply(bound[method], bound, args);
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
    supports: method => (method === 'addListener' ? lifeListenerTransport() : lifeTransport(method)) !== undefined,
    browserOpen, browserPeek,
    browserPeekSet: options => browserCommand('browserPeekSet', options),
    browserPeekClose: () => browserCommand('browserPeekClose', {}),
    browserPeekContext, browserSettingsOpen: () => browserCommand('browserSettingsOpen', {}),
    addListener: addLifeListener, browserSessions, setSecureWindow, confirmAppLock, rulesGet, rulesSet,
  },
};
