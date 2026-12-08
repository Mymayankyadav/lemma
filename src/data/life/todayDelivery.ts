import {liveClient} from '../live/client';
import {getDemoProfile} from '../mode';
import {lifeAccountGuard} from './lifeCommands';
import {demoRowVisible, type LifeRowRef} from './rowActions';

const demoKey = () => 'lemma.demo.life-today-deliveries.' + getDemoProfile();
const pinKey = (row: LifeRowRef) => `${row.kind}:${row.id}`;

function demoPins(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(demoKey()) ?? '[]');
    return Array.isArray(saved) ? saved.filter((entry): entry is string => typeof entry === 'string') : [];
  } catch {
    return [];
  }
}

export function demoDeliveryFollowed(id: string, now: Date) {
  const pins = demoPins();
  return (['activity', 'mail'] as const).some(kind => {
    const row = {kind, id};
    return pins.includes(pinKey(row)) && demoRowVisible(row, now);
  });
}

export async function readTodayDeliveryPin(demo: boolean, row: LifeRowRef): Promise<boolean | null> {
  if (demo) return demoPins().includes(pinKey(row));
  const verify = lifeAccountGuard();
  verify();
  const {data, error} = await liveClient().rpc('life_today_delivery_pin', {p_kind: row.kind, p_id: row.id});
  verify();
  if (error || (data !== null && typeof data !== 'boolean')) throw new Error('Today selection could not be loaded.');
  return data;
}

export async function setTodayDeliveryPin(demo: boolean, row: LifeRowRef, enabled: boolean): Promise<boolean> {
  if (demo) {
    const key = pinKey(row);
    const pins = demoPins().filter(value => value !== key);
    localStorage.setItem(demoKey(), JSON.stringify(enabled ? [key, ...pins] : pins));
    return enabled;
  }
  const verify = lifeAccountGuard();
  verify();
  const {data, error} = await liveClient().rpc('life_set_today_delivery_pin', {p_kind: row.kind, p_id: row.id, p_enabled: enabled});
  verify();
  if (error || data !== enabled) throw new Error('Today selection could not be saved.');
  return data;
}
