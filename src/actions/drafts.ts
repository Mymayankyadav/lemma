import {draftStore,type WrittenLine} from '../data/line/lines';
import type {LineSource} from './types';

export interface Draft {
  id:string;
  text:string;
  source:LineSource;
  page:string;
  at:number;
  files?:readonly string[];
  /** A local vault lookup only. Never a URL, a File, or a native picker token. */
  intakeId?:string;
  assistant?:'Claude'|'ChatGPT';
  money?:boolean;
  kept?:boolean;
}

export function deviceDrafts(store = draftStore) {
  function visible(rows:WrittenLine[],moneyLocked:boolean) {
    return (rows as (WrittenLine & Draft)[]).filter(row => !row.money || !moneyLocked);
  }
  return {
    async list(moneyLocked=true) { return visible(await store.read(),moneyLocked); },
    async save(draft:Draft,privatePage=false) {
      if (privatePage) return;
      await store.update(rows => {
        const kept = rows.filter(row => row.id !== draft.id);
        if (!draft.text.trim() && !draft.files?.length) return kept;
        return [{...draft,parts:[]},...kept].slice(0,20);
      });
    },
    async forget(id:string) { await store.update(rows => rows.filter(row => row.id !== id)); },
    async forgetAll() { await store.update(() => []); },
  };
}
export const drafts = deviceDrafts();
