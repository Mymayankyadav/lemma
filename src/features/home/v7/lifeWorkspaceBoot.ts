import type {QueryClient} from '@tanstack/react-query';
import {authGeneration, authOwner, authSignedOut, onAccountChange} from '../../../data/authBoundary';
import {LemmaError} from '../../../data/api';
import type {DeviceCommand, DeviceCommandApi} from '../../../data/device-commands/contract';
import {getMode} from '../../../data/mode';
import {activeFocusKey} from '../../../data/study/activeFocusKey';
import {readOwnerChanges} from '../../../data/sync/feed';
import type {HomeSummary, Settings} from '../../../data/types';
import {currentEffectiveShell, isFlagOn} from '../../../flags';
import {deviceKey} from '../../../platform/deviceCommands';
import {isNative} from '../../../platform/native';
import {withTodayNeedsYou} from './todayNeedsYouRequest';

type DeviceInfo = Parameters<DeviceCommandApi['register']>[0];
type Boot = {home: HomeSummary; settings: Settings; device: {id: string}; commands: DeviceCommand[]; checkpoint: number};
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const atToday = () => typeof location !== 'undefined' && ['', '/'].includes(location.hash.slice(1).split('?', 1)[0]);
const launchedAtToday = atToday();

async function readBoot(info: DeviceInfo): Promise<Boot | null> {
  const owner = authOwner(), generation = authGeneration();
  const [{liveClient}, {settingsRow}, {adaptLifeWorkspaceHome}] = await Promise.all([
    import('../../../data/live/client'), import('../../../data/live/helpers'), import('./readLifeTodayDay'),
  ]);
  if (authSignedOut() || authOwner() !== owner || authGeneration() !== generation) {
    throw new LemmaError('auth', 'Reopen Today for this account.');
  }
  const includeMoney = isFlagOn('money');
  const {data, error} = await withTodayNeedsYou(liveClient().rpc('life_workspace_boot', {
    p_key: info.key, p_label: info.label, p_platform: info.platform,
    p_include_money: includeMoney, p_include_exam: isFlagOn('examMode'),
  }));
  // Independently deployed clients can still use the established APIs until
  // their database has this additive function.
  if (error && ['PGRST202', '42883'].includes(error.code)) return null;
  if (error || !data || !data.settings || !uuid.test(data.device?.id ?? '') ||
      !Array.isArray(data.commands) || !Number.isSafeInteger(data.checkpoint) || data.checkpoint < 0) {
    throw new Error('Today’s workspace could not be loaded.');
  }
  const row = data.settings;
  const settings: Settings = {...settingsRow(row), focusDefaults: row.focus_defaults ?? undefined,
    planning: row.planning ?? undefined, reviewBudget: row.review_budget ?? undefined,
    attention: row.attention ?? undefined, weekStart: row.week_start ?? 1, clock24h: row.clock_24h ?? true};
  const commands: DeviceCommand[] = data.commands.flatMap((item: Record<string, unknown>) => {
    if (!item || typeof item.id !== 'string' || !uuid.test(item.id) ||
        item.kind !== 'open' && item.kind !== 'timer' || !item.payload ||
        typeof item.payload !== 'object' || Array.isArray(item.payload) ||
        typeof item.expires_at !== 'string' || !Number.isFinite(Date.parse(item.expires_at))) return [];
    return [{id: item.id, kind: item.kind, payload: item.payload, expiresAt: item.expires_at} as DeviceCommand];
  });
  return {home: adaptLifeWorkspaceHome(data.home, includeMoney), settings,
    device: {id: data.device.id}, commands, checkpoint: data.checkpoint};
}

/** One launch only, shared by Today queries and the two existing shell services.
 * The feed waits for a mounted workspace to start the request: a first sign-in
 * must finish AuthGate's setup before its settings and Home snapshot are read. */
export function createLifeWorkspaceBoot(client: QueryClient, owner: string, generation: number,
  info: DeviceInfo, read: (info: DeviceInfo) => Promise<Boot | null> = readBoot) {
  let request: Promise<Boot | null> | null = null, result: Boot | null = null;
  let homeTaken = false, settingsTaken = false, pendingTaken = false, feedTaken = false;
  let checkpointApplied = false, snapshotAt = 0, projectionAllowed = true;
  let settle!: (value: Boot | null) => void;
  const ready = new Promise<Boot | null>(resolve => {settle = resolve;});
  const current = () => !authSignedOut() && authOwner() === owner && authGeneration() === generation;
  const assertCurrent = () => {if (!current()) throw new LemmaError('auth', 'Reopen Today for this account.');};
  const projection = (key: readonly unknown[]) => key[0] === 'auth' || key[0] === 'bootstrap' ||
    key[0] === 'settings' && key.length === 1 || key[0] === 'home' && (key.length === 1 || key[1] === 'workspace' && key[2] === owner && key[3] === generation) ||
    key[0] === 'active-focus' && key[2] === owner && key[3] === generation ||
    key[0] === 'plan-release' && key[1] === 'live' && key[2] === generation;
  const invalidateOlder = () => {
    if (!checkpointApplied || !current()) return;
    // Offline hydration may finish after the network snapshot. Preserve its
    // saved copy, but require a fresh read when another screen opens it.
    void client.invalidateQueries({refetchType: 'none', predicate: query =>
      !projection(query.queryKey) && query.state.dataUpdatedAt <= snapshotAt});
  };
  const leave = () => {
    if (atToday()) return;
    // A later Today visit may already have a newer snapshot when this shared
    // boot finishes. Keep device recovery, but never overwrite that new visit.
    projectionAllowed = false;
    if (!request) settle(null);
  };
  window.addEventListener('hashchange', leave);
  const unfence = onAccountChange(() => {if (!current()) settle(null);});
  void ready.then(() => {window.removeEventListener('hashchange', leave); unfence();});
  const start = () => {
    if (!request) request = (async () => {
      // Let the current React commit start any already-declared account setup.
      await Promise.resolve();
      const setup = client.getQueryCache().find({queryKey: ['bootstrap', owner], exact: true});
      if (setup?.state.fetchStatus === 'fetching') {
        await new Promise<void>(resolve => {
          const stop = client.getQueryCache().subscribe(() => {
            if (setup.state.fetchStatus !== 'fetching') {stop(); resolve();}
          });
        });
      }
      assertCurrent();
      const data = await read(info);
      assertCurrent();
      result = data;
      if (data && atToday() && projectionAllowed) {
        snapshotAt = Date.now();
        checkpointApplied = true;
        invalidateOlder();
        const {todayWorkspace, ...studyHome} = data.home;
        client.setQueryData(['settings'], data.settings);
        client.setQueryData(['home'], studyHome);
        client.setQueryData(['home', 'workspace', owner, generation], data.home);
        if (todayWorkspace) {
          client.setQueryData(activeFocusKey(false, owner, generation), todayWorkspace.active);
          client.setQueryData(['plan-release', 'live', generation], todayWorkspace.planReleased);
        }
      }
      settle(data);
      return data;
    })().catch(error => {settle(null); throw error;});
    return request;
  };
  return {
    owner, generation, client, info, invalidateOlder, leaveToday: leave,
    takeHome(): Promise<HomeSummary | null> | null {
      if (homeTaken || result) return null;
      homeTaken = true;
      return start().then(data => data?.home ?? null);
    },
    takeSettings(): Promise<Settings | null> | null {
      if (settingsTaken || result) return null;
      settingsTaken = true;
      return start().then(data => data?.settings ?? null);
    },
    async changes(cursor: number): Promise<unknown> {
      if (cursor !== 0 || feedTaken) return readOwnerChanges(cursor);
      feedTaken = true;
      const data = await ready;
      assertCurrent();
      // If navigation won the race, normal invalidation must refresh the newly
      // active screen too; only a projected cold Today may skip old history.
      if (!data || !checkpointApplied || !atToday()) return readOwnerChanges(cursor);
      return {changes: [], nextCursor: data.checkpoint, reset: false};
    },
    devices(api: DeviceCommandApi): DeviceCommandApi {
      return {
        ...api,
        async register(input) {
          assertCurrent();
          let data: Boot | null;
          try {data = await start();} catch {assertCurrent(); return api.register(input);}
          assertCurrent();
          return data && input.key === info.key ? data.device : api.register(input);
        },
        async pending(id) {
          assertCurrent();
          let data: Boot | null;
          try {data = await start();} catch {assertCurrent(); return api.pending(id);}
          assertCurrent();
          if (data && !pendingTaken && id === data.device.id) {pendingTaken = true; return data.commands;}
          return api.pending(id);
        },
      };
    },
  };
}

type WorkspaceBoot = ReturnType<typeof createLifeWorkspaceBoot>;
let launch: WorkspaceBoot | null = null;
export function isLifeWorkspaceLaunch(): boolean {
  return launchedAtToday && getMode() === 'live' && currentEffectiveShell() === 'v7' && isFlagOn('life');
}
export function lifeWorkspaceBoot(client: QueryClient): WorkspaceBoot | null {
  const owner = authOwner(), generation = authGeneration();
  if (!isLifeWorkspaceLaunch() || !owner || authSignedOut()) return null;
  if (launch && launch.owner === owner && launch.generation === generation && launch.client === client) return launch;
  if (!atToday()) return null;
  const native = isNative();
  launch = createLifeWorkspaceBoot(client, owner, generation,
    {key: deviceKey(), label: native ? 'Android app' : 'Web browser', platform: native ? 'android' : 'web'});
  return launch;
}

export function invalidatePreBootSnapshot(client: QueryClient, owner: string): void {
  if (launch?.client === client && launch.owner === owner) launch.invalidateOlder();
}
