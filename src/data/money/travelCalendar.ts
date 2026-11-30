import { useQuery } from '@tanstack/react-query';
import { getDemoProfile, getMode } from '../mode';
import { authGeneration, authSignedOut } from '../authBoundary';
import { getStudyApi, type CalendarBlockRecord } from '../study';
import { useCalendarIdentity } from '../study/calendarRange';
import { isFlagOn } from '../../flags';
import { localClockInstant, localWallParts } from '../../features/time-log/local-time';
import type { ProofCard } from './contract';

export type TravelCalendarLink = { decisionId: string; blockId: string; startsAt: string; date: string; version: number };
type Reference = { decisionId: string; blockId?: never } | { blockId: string; decisionId?: never };

export function travelCalendarSlot(proof: ProofCard, zone: string) {
  const option = proof.options.find(option => option.key === proof.chosenKey && option.feasible);
  const travel = option?.travel;
  if (proof.kind !== 'transport' || proof.status !== 'chosen' || !proof.neededOn || !travel) return null;
  const departure = travel.departureMinute, minutes = Math.ceil(travel.arrival50 - departure);
  if (!Number.isInteger(departure) || departure < 0 || departure >= 1440 || !Number.isInteger(minutes) || minutes < 1 || minutes > 600) return null;
  const clock = `${String(Math.floor(departure / 60)).padStart(2, '0')}:${String(departure % 60).padStart(2, '0')}`;
  const startsAt = localClockInstant(proof.neededOn, clock, zone);
  if (!startsAt) return null;
  return { startsAt, endsAt: new Date(Date.parse(startsAt) + minutes * 60_000).toISOString() };
}

async function liveLink(functionName: string, args: Record<string, unknown>): Promise<TravelCalendarLink | null> {
  const generation = authGeneration();
  const { getMoneyOwnerSession } = await import('./session');
  if (generation !== authGeneration()) throw new Error('The signed-in account changed.');
  const session = await getMoneyOwnerSession();
  if (session.generation !== generation) throw new Error('The signed-in account changed.');
  const { data, error } = await session.client.rpc(functionName, args);
  session.assertCurrent();
  if (error) throw new Error('Calendar could not save the current travel decision.');
  return data as TravelCalendarLink | null;
}

const demoLinks = new Map<string, TravelCalendarLink[]>();
const demoKey = (profile: string) => `lemma.demo.money-travel.${profile}`;
function demoRows(profile: string): TravelCalendarLink[] {
  try {
    const rows: unknown = JSON.parse(sessionStorage.getItem(demoKey(profile)) ?? 'null');
    if (Array.isArray(rows)) return rows.filter(row => row && typeof row.decisionId === 'string' && typeof row.blockId === 'string' &&
      typeof row.startsAt === 'string' && Number.isFinite(Date.parse(row.startsAt)) && typeof row.date === 'string' && Number.isInteger(row.version)).slice(0, 60);
  } catch { /* A demo tab can run without storage. */ }
  return demoLinks.get(profile) ?? [];
}
function demoLink(reference: Reference) {
  return demoRows(getDemoProfile()).find(link => reference.decisionId ? link.decisionId === reference.decisionId : link.blockId === reference.blockId);
}
function linkFromBlock(decisionId: string, block: CalendarBlockRecord): TravelCalendarLink {
  return { decisionId, blockId: block.id, startsAt: block.startsAt, date: localWallParts(block.startsAt, block.timeZone).day, version: block.version };
}
async function readLink(reference: Reference): Promise<TravelCalendarLink | null> {
  if (getMode() === 'live') return liveLink('money_travel_calendar_link', { p_decision: reference.decisionId ?? null, p_block: reference.blockId ?? null });
  const link = demoLink(reference);
  if (!link) return null;
  const start = Date.parse(link.startsAt);
  const radius = 7 * 86_400_000;
  const blocks = await getStudyApi().listCalendarBlocks({ start: new Date(start - radius).toISOString(), end: new Date(start + radius).toISOString() });
  const block = blocks.find(block => block.id === link.blockId);
  return block ? linkFromBlock(link.decisionId, block) : null;
}

export function useTravelCalendarLink(reference?: Reference) {
  const identity = useCalendarIdentity();
  return useQuery({ queryKey: ['money', 'travel-calendar', identity, reference], retry: false,
    enabled: !!reference && isFlagOn('money') && (getMode() === 'demo' || !authSignedOut()),
    queryFn: () => reference ? readLink(reference) : Promise.resolve(null) });
}

export async function addTravelCalendarBlock(proof: ProofCard, zone: string): Promise<TravelCalendarLink> {
  if (!isFlagOn('money')) throw new Error('Money is unavailable.');
  if (getMode() === 'live') {
    const link = await liveLink('money_add_travel_calendar_block', { p_decision: proof.id, p_version: proof.version, p_zone: zone });
    if (!link) throw new Error('Calendar returned no travel block.');
    return link;
  }
  const profile = getDemoProfile(), generation = authGeneration();
  const current = () => getMode() === 'demo' && getDemoProfile() === profile && authGeneration() === generation;
  const { getMoneyApi } = await import('./index');
  if (!current()) throw new Error('The current account changed.');
  const snapshot = await getMoneyApi().snapshot();
  if (!current()) throw new Error('The current account changed.');
  const chosen = snapshot.decisions.find(decision => decision.id === proof.id && decision.version === proof.version && decision.kind === 'transport' && decision.status === 'chosen');
  if (!chosen) throw new Error('Choose a current travel option first.');
  const existing = await readLink({ decisionId: proof.id });
  if (!current()) throw new Error('The current account changed.');
  if (existing) return existing;
  const slot = travelCalendarSlot(chosen, zone);
  if (!slot || zone !== snapshot.settings.timeZone || chosen.watermark !== snapshot.watermark ||
    Date.parse(slot.startsAt) <= Date.now() || Date.parse(chosen.expiresAt) <= Date.now()) throw new Error('Choose a current future departure.');
  const api = getStudyApi();
  const overlaps = await api.listCalendarBlocks({ start: slot.startsAt, end: slot.endsAt });
  if (!current()) throw new Error('The current account changed.');
  if (overlaps.some(block => block.status === 'planned')) throw new Error('Calendar already has a block in that time.');
  const { record } = await api.createCalendarBlock({ ...slot, title: 'Leave', timeZone: zone, kind: 'busy' });
  if (!current()) throw new Error('The current account changed.');
  const link = linkFromBlock(proof.id, record);
  const rows = [link, ...demoRows(profile).filter(row => row.decisionId !== proof.id)].slice(0, 60);
  demoLinks.set(profile, rows);
  try { sessionStorage.setItem(demoKey(profile), JSON.stringify(rows)); } catch { /* Memory-only demo fallback. */ }
  return link;
}
