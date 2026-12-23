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

export function openBar(query?:string,moneyOnly?:boolean) {
  if (!current) return false;
  current(query,moneyOnly);
  return true;
}
