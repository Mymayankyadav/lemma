import {platformPort} from '../../platform/port';
import {recentSession} from '../../ui/v7/recentScope';
import {authOwner} from '../../data/authBoundary';
import {liveClient} from '../../data/live/client';
import {getMode} from '../../data/mode';
import {isFlagOn} from '../../flags';

export async function activeBrowserUntil(scope: string, signal?: AbortSignal): Promise<number> {
  if (scope !== recentSession()) return 0;
  try {
    if (platformPort.life.supports('browserSessions')) {
      const result = await platformPort.life.browserSessions();
      if (scope !== recentSession()) return 0;
      if (result.ok) return result.sessions.reduce((latest, session) => session.state === 'active'
        ? Math.max(latest, Date.parse(session.endsAt)) : latest, 0);
      if (result.error !== 'unsupported') return 0;
    }
    // Installed Android versions can advertise discovery while returning unsupported.
    // The existing first-party, owner-scoped session read supplies only an attention hint;
    // opening the Browser still passes the native host's policy checks.
    const owner = authOwner();
    if (!owner || getMode() !== 'live' || !isFlagOn('life') || scope !== recentSession()) return 0;
    let request = liveClient().from('life_browser_sessions').select('expires_at')
      .eq('user_id', owner).eq('state', 'active').in('mode', ['watch', 'drive']).is('ended_at', null)
      .gt('expires_at', new Date().toISOString()).order('expires_at', {ascending: false}).limit(1);
    if (signal) request = request.abortSignal(signal);
    const {data, error} = await request;
    if (error || scope !== recentSession()) return 0;
    const until = Date.parse(data?.[0]?.expires_at ?? '');
    return Number.isFinite(until) && until > Date.now() ? until : 0;
  } catch {
    return 0;
  }
}
