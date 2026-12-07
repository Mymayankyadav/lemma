import {lemmaNative, type LemmaLifePlugin, type LemmaNativePlugin, type NativeBrowserSession,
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
type NativeCapacitor = {
  PluginHeaders?: unknown;
  nativePromise?: (plugin: string, method: string, options: unknown) => Promise<unknown>;
  nativeCallback?: unknown;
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

function lifeTransport(method: keyof LemmaLifePlugin) {
  const capacitor = nativeCapacitor();
  const send = capacitor?.nativePromise;
  if (!capacitor || typeof send !== 'function') return;
  if (method !== 'browserOpen' && (window.top !== window || window.location.origin !== 'https://localhost' ||
      !window.location.pathname.startsWith('/lemma/'))) return;
  const advertised = methodHeaders(capacitor.PluginHeaders, lifePlugin);
  if (advertisedMethod(advertised, method)?.rtype === 'promise') return {capacitor, send};
}

async function callLife(method: keyof LemmaLifePlugin, options: unknown): Promise<Record<string, unknown> | null> {
  const transport = lifeTransport(method);
  if (!transport) return {ok: false, error: 'unsupported'};
  const result = await transport.send.call(transport.capacitor, lifePlugin, method, options);
  return typeof result === 'object' && result !== null && !Array.isArray(result) ? result as Record<string, unknown> : null;
}

const browserOpen: LemmaLifePlugin['browserOpen'] = async options => {
  const result = await callLife('browserOpen', options);
  if (result?.ok === true) return {ok: true};
  if (result?.ok === false && typeof result.error === 'string') return {ok: false, error: result.error};
  return {ok: false, error: 'unavailable'};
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
  life: {supports: method => lifeTransport(method) !== undefined, browserOpen, browserSessions,
    setSecureWindow, confirmAppLock, rulesGet, rulesSet},
};
