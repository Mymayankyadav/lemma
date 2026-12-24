import {recentSession} from '../../ui/v7/recentScope';
import {createLazyModule} from '../lazyModule';
import type {LineSource} from '../../actions/types';

export type BarText = {text:string; source:LineSource; open:boolean; pulled:boolean; scope?:'money'; touched:boolean};
export const blank:BarText = {text:'',source:'typed',open:false,pulled:false,touched:false};
export const barModule = createLazyModule(() => import('../../features/search/line/useBar'));

type Open = (query?:string,moneyOnly?:boolean) => void;
let current:Open|undefined;
/** Mounted by the writing field only. Pages without one retain the full Search surface. */
export function registerBar(open:Open) {
  current = open;
  return () => { if (current === open) current = undefined; };
}

export const localBarReady=()=>!!current;

export function openBar(query?:string,moneyOnly?:boolean) {
  if (!current) return false;
  current(query,moneyOnly);
  return true;
}

/** A visible morning page may supply its totals for an explicit bubble send.
 * No brief or prompt text is copied into the draft or persisted by this registry. */
let morning: {owner: string; read: () => string} | undefined;
export function registerMorningPrompt(read: () => string) {
  const registration = {owner: recentSession(), read};
  morning = registration;
  return () => { if (morning === registration) morning = undefined; };
}

export function morningPrompt(owner: string) {
  return morning?.owner === owner && owner === recentSession() ? morning.read() : '';
}
