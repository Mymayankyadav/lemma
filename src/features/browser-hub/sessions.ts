import {platformPort} from '../../platform/port';
import {recentSession} from '../../ui/v7/recentScope';

export async function activeBrowserUntil(scope: string): Promise<number> {
  if (scope !== recentSession()) return 0;
  try {
    if (!platformPort.life.supports('browserSessions')) return 0;
    const result = await platformPort.life.browserSessions();
    // Account-wide synced rows cannot attest which phone owns the running pane.
    // Only the native browser can confirm an active session on this device.
    if (!result.ok || scope !== recentSession()) return 0;
    const until = result.sessions.reduce((latest, session) => session.state === 'active'
      ? Math.max(latest, Date.parse(session.endsAt)) : latest, 0);
    return until > Date.now() ? until : 0;
  } catch {
    return 0;
  }
}
