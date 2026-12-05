import {lemmaNative, type LemmaNativePlugin} from './bridge';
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
  setSecureWindow: true,
  confirmAppLock: true,
  rulesSet: true,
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
}

type MethodHeader = {name?: unknown; rtype?: unknown};
type PluginHeader = {name?: unknown; methods?: unknown};
type NativePromise = (plugin: string, method: string, args: unknown) => Promise<unknown>;
type NativeWindow = Window & {
  androidBridge?: {postMessage?: unknown};
  Capacitor?: {PluginHeaders?: unknown; nativePromise?: NativePromise; nativeCallback?: unknown};
};

const unsupported: PlatformCapabilities = Object.freeze({kind: 'unsupported', methods: Object.freeze([] as const)});
const lifePluginName = 'LemmaLife';
const isLifeMethod = (method: PlatformMethod) => method === 'rulesSet' || method === 'setSecureWindow' || method === 'confirmAppLock';

function lifeDispatch(host: NativeWindow, method: PlatformMethod) {
  const cap = host.Capacitor;
  if (host.top !== host || host.location.origin !== 'https://localhost' || !host.location.pathname.startsWith('/lemma/') ||
      !Array.isArray(cap?.PluginHeaders) || typeof cap.nativePromise !== 'function') return null;
  const headers = (cap.PluginHeaders as (PluginHeader | null)[]).filter(header => header?.name === lifePluginName);
  const methods = headers.length === 1 ? headers[0]?.methods : null;
  if (!Array.isArray(methods)) return null;
  const entries = (methods as (MethodHeader | null)[]).filter(entry => entry?.name === method);
  if (entries.length !== 1 || entries[0]?.rtype !== 'promise') return null;
  const send = cap.nativePromise;
  return (options: unknown) => send.call(cap,lifePluginName,method,options ?? {});
}

function discover(): PlatformCapabilities {
  if (typeof window === 'undefined' || !isNative()) return unsupported;
  const {androidBridge, Capacitor} = window as NativeWindow;
  if (typeof androidBridge?.postMessage !== 'function' || !Array.isArray(Capacitor?.PluginHeaders)) return unsupported;
  const headers = (Capacitor.PluginHeaders as (PluginHeader | null)[]).filter(header => header?.name === 'LemmaNative');
  const methodsField = headers.length === 1 ? headers[0]?.methods : undefined;
  const advertised = Array.isArray(methodsField) ? methodsField as (MethodHeader | null)[] : [];
  const canDispatch = (name: string, types: readonly (string | undefined)[]) => {
    const entries = advertised.filter(method => method?.name === name);
    if (entries.length !== 1) return false;
    const type = entries[0]?.rtype;
    return types.some(allowed => allowed === type) &&
      (type === 'promise' ? typeof Capacitor.nativePromise === 'function' : typeof Capacitor.nativeCallback === 'function');
  };
  // Android's JSExport omits rtype for the inherited RETURN_NONE listener pair.
  const methods = methodNames.filter(name => {
    if (isLifeMethod(name)) return lifeDispatch(window as NativeWindow,name) !== null;
    if (name === 'addListener') return canDispatch(name, [undefined, 'none', 'callback']) &&
      canDispatch('removeListener', [undefined, 'none', 'callback', 'promise']);
    return canDispatch(name, ['promise']);
  });
  return methods.length ? {kind: 'legacy-android', methods} : unsupported;
}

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
    if (isLifeMethod(method)) {
      const dispatch = lifeDispatch(window as NativeWindow,method);
      if (!dispatch) throw new Error('Update the app');
      return dispatch(args[0]);
    }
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
};
