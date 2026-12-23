import {initial,length,number} from '../../../ui/line/words';
import type {LineIconName} from '../../../ui/line/Icon';
import {groupSearchRows,settledSearchRows} from '../ranking';
import type {SearchRow,SearchScope} from '../types';

export const areas = {all:'Everything',study:'Study',life:'Life',money:'Money',web:'Web'} as const;
export type Area = keyof typeof areas;
export function areaOf(line:string,area:Area='all') {
  const match = /^(everything|study|life|money|web)\s+(.+)$/i.exec(line.trim());
  if (!match) return {scope:area,query:line};
  const scope = match[1].toLowerCase();
  return {scope:scope === 'everything' ? 'all' as const : scope as Area,query:match[2]};
}

export interface Row {
  id:string;
  icon:LineIconName|'assistant';
  title:string;
  detail?:string;
  end?:string;
  button?:string;
  warm?:boolean;
  step?:{at:number;total:number};
  search?:SearchRow;
}
export interface IdleFacts {
  pins?:readonly string[];
  timer?:Row;
  step?:Row;
  due:number;
  minutes?:number;
  unfinished:number;
  book?:Row;
}

export function carryOn(facts:IdleFacts,pulled=false):Row[] {
  const rows:Row[] = [];
  const next = facts.timer ?? facts.step;
  if (next) rows.push(next);
  if (facts.due>0) rows.push({id:'review',icon:'cards',title:'Review '+number(facts.due)+(facts.due===1?' card':' cards'),
    detail:facts.minutes ? length(facts.minutes) : undefined});
  if (pulled && facts.book) rows.push(facts.book);
  if (facts.unfinished>0) rows.push({id:'left',icon:'pencil',warm:true,title:facts.unfinished===1?
    'A line you left unfinished':initial(number(facts.unfinished,{in:'sentence',through:20}))+' lines you left unfinished'});
  if (pulled) facts.pins?.forEach((title,i)=>rows.push({id:'answer:'+i,title,icon:'clock'}));
  return rows;
}

function cardCount(row:SearchRow) {
  const count = /\b(\d+) due\b/i.exec(row.trailing ?? '') ?? /\b(\d+) due\b/i.exec(row.subtitle ?? '');
  return count ? Number(count[1]) : 0;
}
const icons:Record<string,LineIconName> = {project:'layers',task:'check',note:'pencil',deadline:'cal',calendar_block:'cal',
  book:'book',book_section:'book',card:'cards',session:'clock',source:'book',concept:'layers'};
/** Collapse cards before grouping, preserving each result's identity even as another source finishes. */
export function results(items:readonly SearchRow[],scope:SearchScope):Row[] {
  const rows = items.filter(item => !['Web','Commands','Answers','Ask'].includes(item.group) &&
    (scope === 'all' || scope === 'money' && item.group === 'Money' || scope === 'web' && item.group==='Browser' ||
    scope === 'life' && item.group !== 'Browser' || scope === 'study' && item.group !== 'Money' && item.group !== 'Browser'));
  const cards = rows.filter(row => /^lemma:card:/.test(row.id));
  const grouped = groupSearchRows(settledSearchRows(rows),new Set(),Infinity).flatMap(group => group.rows);
  return grouped.flatMap<Row>(row => {
    const kind = row.id.split(':')[1];
    if (kind==='card') {
      if (row !== cards[0]) return [];
      const due = cards.reduce((sum,card) => sum+cardCount(card),0);
      return [{id:'cards',title:'Cards that mention it',icon:'cards',end:due ? number(due)+' due' : undefined,search:row}];
    }
    const page = /\b(?:page |p\.\s*)(\d+)/i.exec(row.subtitle ?? '');
    const end = page ? 'p. '+page[1] : row.trailing && !['Open','Start'].includes(row.trailing) ? row.trailing : undefined;
    return [{id:row.id,title:row.title,icon:icons[kind] ?? (row.group==='Browser'?'globe':'search'),
      detail:row.subtitle,end,button:row.trailing==='Start'?'Start':'Open',search:row}];
  });
}
export function mergeRows(prior:readonly Row[],batch:readonly Row[]) {
  const lookup = new Map(batch.map(row => [row.id,row]));
  const old = prior.map(row => lookup.get(row.id) ?? row);
  const ids = new Set(prior.map(row => row.id));
  return [...old,...batch.filter(row => !ids.has(row.id))];
}

export interface FoundModel {
  query:string;
  hits:readonly Row[];
  scope:Area;
  web:boolean;
  assistant?:string;
  privateMoney?:boolean;
  loading?:boolean;
  failed?:boolean;
}
export function choices(model:FoundModel,pulled:boolean) {
  const {query,hits,assistant,privateMoney} = model;
  const rows:Row[] = [];
  const empty = !hits.length && !model.loading && !model.failed;
  const first = hits[0];
  const note:Row = {id:'note',title:'Keep it as a note',icon:'pencil',button:'Keep note'};
  if (empty && !privateMoney) rows.push(note);
  if (assistant && !privateMoney) rows.push({id:'ask',icon:'assistant',warm:true,title:'Ask '+assistant+' about “'+query+'”',button:'Ask'});
  if (model.web && !privateMoney) rows.push({id:'web',icon:'search',title:empty?'Search the web for “'+query+'”':'Search the web',button:'Search'});
  if (model.loading || model.failed) rows.push({id:'provider',icon:model.failed?'reload':'book',
    title:model.failed?'Your books didn’t answer':'Still looking in your books',button:model.failed?'Try again':undefined});
  if (first) {
    rows.push(...hits.slice(1,pulled ? undefined : 2));
    if (pulled && !privateMoney) rows.push(note);
  }
  return {rows,best:first ?? rows.find(row => row.id==='web'),empty};
}
