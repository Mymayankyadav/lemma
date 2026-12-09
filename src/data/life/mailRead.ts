import {liveClient} from '../live/client';
import {getDemoProfile} from '../mode';
import {lifeAccountGuard} from './lifeCommands';

const demoReadKey = () => 'lemma.demo.life-mail-read.' + getDemoProfile();

function readDemoMail(key: string): string[] {
  try {
    const ids: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]');
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function demoMailWasRead(id: string): boolean {
  return readDemoMail(demoReadKey()).includes(id);
}

export async function markLifeMailRead(demo: boolean, id: string) {
  if (demo) {
    const key = demoReadKey(), ids = readDemoMail(key);
    if (!ids.includes(id)) sessionStorage.setItem(key, JSON.stringify([...ids, id]));
    return;
  }
  const verify = lifeAccountGuard();
  verify();
  const {error} = await liveClient().rpc('life_mark_mail_read', {p_message_id: id});
  verify();
  if (error) throw new Error('Could not mark this message as read.');
}
