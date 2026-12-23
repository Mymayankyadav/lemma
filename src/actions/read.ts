import {questionOf} from './questions';
import {morningView} from './morning';
import {searchAddress} from '../features/search/intent';
import {actions, type Action, type Part, type Reading} from './index';
import type {Choice, Cue, Found, Mark, PathValue, ReadContext, ReadInput, SlotName, SlotValues} from './types';
import {readDay, readLength, readTime, wall, matchNames, type Word} from './words';

export const CONFIDENT = .64;
export const OFFER = .45;

type NameSlot = 'path' | 'place' | 'task' | 'block';
function cuePattern(cue: Cue) {
  const label = cue.words.replace(/^\^|\$$/g, '');
  const pattern = label.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&').replaceAll(' ', '\\s+');
  return {cue, label, pattern: new RegExp((cue.words.startsWith('^') ? '^' : '\\b') + pattern +
    (cue.words.endsWith('$') ? '$' : '\\b'), 'i')};
}
const cues = Object.fromEntries(Object.entries(actions).map(([id,spec]) =>
  [id, spec.reads.cues.map(cuePattern).sort((a,b) => b.label.length - a.label.length)])) as Record<Action,ReturnType<typeof cuePattern>[]>;
function whichCue(action: Action, line: string) {
  for (const {cue,label,pattern} of cues[action]) {
    const m = pattern.exec(line);
    if (m) return {cue, label, start:m.index, end:m.index+m[0].length};
  }
  return null;
}

/** Blank consumed words in place. UTF-16 offsets then stay valid even for repeated words and emoji. */
class Words {
  values: Partial<SlotValues> = {};
  marks: Mark[] = [];
  choices: Choice[] = [];
  beforeTime=false;
  text: string;
  constructor(readonly original: string) {this.text = original;}
  erase(start: number, end: number) {
    this.text = this.text.slice(0,start) + ' '.repeat(end-start) + this.text.slice(end);
  }
  take<K extends SlotName>(field: K, found: Word<SlotValues[K]> | null) {
    if (!found) return;
    const {start,end,value} = found;
    this.values[field] = value;
    this.marks.push({start,end,field});
    this.erase(start,end);
  }
  name(field: NameSlot, c: ReadContext, query = this.text.trim()) {
    const candidates = matchNames(query, field, c);
    if (!candidates.length) return false;
    const start = this.text.indexOf(query);
    this.take(field,{start,end:start+query.length,value:candidates[0].value});
    if (candidates.length > 1) this.choices.push(...candidates);
    return true;
  }
}

function relativeBlock(w: Words, c: ReadContext) {
  const rel = /(?:\bbefore (?:the )?(.+?)$|^(.+?) ke baad\b)/i.exec(w.text.trim());
  if (!rel) return false;
  const candidates = matchNames((rel[1] || rel[2]).trim(), 'block', c);
  if (!candidates.length) return false;
  const length = (w.values.minutes ?? 50)*60_000;
  const busy = rel[1] ? [...(c.known.blocks ?? [])].sort((a,b) => Date.parse(b.startsAt) - Date.parse(a.startsAt)) : [];
  const timing = (block: SlotValues['block']) => {
    let at = rel[1] ? Date.parse(block.startsAt) - 30*60_000 - length : Date.parse(block.endsAt);
    for (const item of busy) {
      if (Date.parse(item.startsAt) < at+length && Date.parse(item.endsAt) > at) at = Date.parse(item.startsAt)-length;
    }
    return wall(at,c.zone);
  };
  const start = w.text.indexOf(rel[0]);
  const resolved = timing(candidates[0].value as SlotValues['block']);
  w.take('time', {start, end:start+rel[0].length, value:resolved.time});
  w.values.date = resolved.date;
  if (candidates.length > 1) w.choices.push(...candidates.map(choice => ({
    ...choice,timing:timing(choice.value as SlotValues['block']),
  })));
  return true;
}

function timeSlots(w: Words, c: ReadContext, action: Action) {
  const move = action === 'blockMove' || action === 'taskMove';
  const day = readDay(w.text,c);
  const dateLess = day ? w.text.slice(0,day.start) + ' '.repeat(day.end-day.start) + w.text.slice(day.end) : w.text;
  let time = readTime(dateLess,c.clock);
  if (!time && (move || (day && action === 'blockAdd'))) {
    const last = /(?:^|\s)(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*$/i.exec(dateLess);
    if (last) {
      const start = dateLess.lastIndexOf(last[1]);
      const bare = readTime(last[1],c.clock,undefined,true);
      if (bare && (day && day.end <= start || /\b(?:to|at|ko|moved|shifted|pushed)\s+$/i.test(w.original.slice(0,start)))) {
        time = {...bare,start,end:start+last[1].length};
      }
    }
  }
  w.beforeTime=!!time && /^before\s/i.test(dateLess.slice(time.start,time.end));
  w.take('time',time);
  const timeLess = w.text;
  if (day) w.take('date',readDay(w.text,c,time?.value));
  if (move || action === 'blockRemove' || action === 'taskRemove' || action === 'taskDone') {
    const field = action.startsWith('block') ? 'block' : 'task';
    const query = w.text.trim().replace(/^(?:the|task|it is)\s+/i,'').replace(/\s+(to|at|on|ko|is)$/i,'').trim();
    if (!w.name(field,c,query)) return false;
    const blockTime = (block: SlotValues['block']) => {
      const near = wall(block.startsAt,c.zone);
      const hour = time ? readTime(dateLess.slice(time.start,time.end),c.clock,near.time,true)?.value ?? time.value : near.time;
      return {date:day ? readDay(timeLess,c,hour)?.value ?? day.value : near.date,time:hour};
    };
    if (time && w.values.block) {
      const timing = blockTime(w.values.block);
      w.values.time = timing.time;
      if (day) w.values.date = timing.date;
    }
    if (move) for (const choice of w.choices) {
      if (choice.field==='block') choice.timing = blockTime(choice.value as SlotValues['block']);
      if (choice.field==='task') choice.timing = {
        date:w.values.date ?? (choice.value as SlotValues['task']).due ?? c.today,time:w.values.time ?? null,
      };
    }
  }
  return true;
}

function readSlots(w: Words, action: Action, c: ReadContext) {
  const slots = actions[action].reads.slots;
  if (action === 'open') return w.name('path',c) || w.name('place',c);
  if (slots.minutes) w.take('minutes',readLength(w.text));
  if (slots.priority) {
    const priority = /\b(low|high)(?: priority)?$/i.exec(w.text.trimEnd());
    if (priority) w.take('priority',{value:priority[1].toLowerCase() as 'low'|'high', start:priority.index,end:priority.index+priority[0].length});
  }
  if (slots.task || slots.block || slots.date || slots.time) {
    if (/\bke baad\b/i.test(w.text) && (action === 'taskAdd' || action === 'blockAdd')) return relativeBlock(w,c);
    if (!((action === 'blockAdd' || action === 'taskAdd') && relativeBlock(w,c)) && !timeSlots(w,c,action)) return false;
    w.text = w.text.replace(/\b(?:on|to|by|at|for|is)\s*$/i,'');
  }
  if (slots.path) {
    const q = /(?:^|\s)(?:for|on|in)\s+(.+)$/i.exec(w.text.trimEnd())?.[1] ?? w.text.trim();
    if (q && w.name('path',c,q)) w.text = w.text.replace(/\b(?:on|for|in)\s*$/i,'');
    else if (action === 'deadlineAdd') {
      const subject = /^(.+?)\s+(?:exam|midterm|endsem|test)\b/i.exec(w.text.trim())?.[1];
      if (subject && matchNames(subject,'path',c).length === 1) w.values.path = matchNames(subject,'path',c)[0].value as PathValue;
    }
  }
  return true;
}

function candidate(action: Action, text: string, c: ReadContext): Part | null {
  const spec = actions[action], rule = spec.reads;
  if (spec.parse) {
    const match = spec.parse(text,c);
    if (!match || (match.sure ?? 1) < OFFER) return null;
    const asks = match.asks ?? spec.needs.filter(n => Reflect.get(match.values,n.field) == null).map(n => n.field);
    return {action,values:match.values,marks:match.marks ?? [],choices:match.choices ?? [],sure:match.sure ?? 1,
      asks,assumed:match.assumed ?? [],start:0,end:text.length} as Part;
  }
  const relation = action === 'taskAdd' && /^.+? ke baad\s+(call|read|buy|write|finish|print|return)\b/i.exec(text);
  const cue = relation ? {cue:{words:relation[1],weight:.72,keep:true},label:relation[1],start:0,end:0} : whichCue(action,text);
  if (!cue && rule.bare == null) return null;
  if (action === 'blockAdd' && /^(?:move|push|cancel|delete|reschedule|shift|remove|postpone|delay)\b/i.test(text)) return null;
  if (action === 'blockAdd' && cue?.cue.keep && !/\d|noon|midnight|tomorrow|today|kal|parso|day\b|before\b|ke baad/i.test(text)) return null;
  const w = new Words(text);
  if (cue && !cue.cue.keep) w.erase(cue.start,cue.end);
  if (!readSlots(w,action,c)) return null;
  const said = new Set(Object.keys(w.values) as SlotName[]);
  if (!cue && !rule.bareNeeds?.every(k => said.has(k))) return null;
  const free = w.text.trim().replace(/^[:,-]\s*/,'').replace(/[\s,]+$/,'');
  const title = spec.area === 'notes' || spec.area === 'search' ? free :
    free.replace(/^(?:to|for|on)\s+/i,'').replace(/\s+/g,' ');
  if (!cue && action === 'blockAdd' && !title && !w.values.path) return null;
  const found: Found = {values:w.values, beforeTime:w.beforeTime, text:title, cue:cue?.label ?? '', said};
  const made = rule.make(found,c);
  if (!made) return null;
  const values = made.values;
  const asks = spec.needs.filter(n => {
    const v = Reflect.get(values,n.field);
    return v == null || v === '';
  }).map(n => n.field);
  const sure = Math.min(1,(cue?.cue.weight ?? rule.bare ?? 0) + (made.surer ?? 0));
  if (sure < OFFER) return null;
  if (title && rule.text !== 'none') {
    const start = w.text.indexOf(title);
    if (start >= 0) w.marks.push({start,end:start+title.length,field:'query' in values ? 'query' : 'text' in values ? 'text' : 'title'});
  }
  return {action, values, marks:w.marks.sort((a,b) => a.start-b.start), asks, sure, choices:w.choices,
    assumed:made.assumed ?? [], start:0,end:text.length} as Part;
}

const areaOrder: readonly Action[] = ['searchWeb','searchLemma','note','thought','textSize','dayNight','undoLast','takeTodayOff','todayLimit','quietMinute','quietUntil','timerPause','timerResume',
  'timerStop','quiz','teach','review','taskEvery','tasksLate','owes','balance','billPaid','buy','spend','income','timeStudied','timerStart','taskRemove','blockRemove','taskDone',
  'taskMove','blockMove','deadlineAdd','taskAdd','blockAdd','open'];
function one(raw: string, c: ReadContext, from: number): Part | null {
  const text = raw.trim();
  if (!text) return null;
  const start = from+raw.indexOf(text);
  if (/^good morning[.!]?$/i.test(text)) return {
    action:'open',values:{title:'Good morning',to:'/?view=morning',path:null},start,end:start+text.length,
    marks:[{field:'place',start,end:start+text.length}],asks:[],choices:[],assumed:[],sure:1,
  };
  const url = !/\s/.test(text) && searchAddress(text);
  if (url) {
    const parsed = new URL(url);
    if (parsed.username || parsed.password) return null;
    return {action:'openAddress',values:{url,host:parsed.host},marks:[{field:'url',start,end:start+text.length}],
      sure:1,asks:[],choices:[],assumed:[],start,end:start+text.length};
  }
  if (/^(?:pay|order|purchase|transfer|send|grant|give access|delete (?:my |the )?(?:account|file|path)|(?:show|type|fill|read) (?:my )?(?:password|pin|otp|card))\b/i.test(text)) return null;
  const slash = /^\/(task|note)\b/i.exec(text);
  const command = /^\/(settings|research|read)(?:\s|$)/i.exec(text);
  if (command) {
    const key = command[1].toLowerCase();
    return {action:'open',values:{command:text,title:key,path:null},start,end:start+text.length,
      marks:[{field:'command',start,end:start+text.length}],asks:[],choices:[],assumed:[],sure:1};
  }
  if (text.startsWith('/') && !slash && !/^\/(timer|log|review)(?:\s|$)/i.test(text)) return null;
  let offered: Part | null = null;
  for (const action of areaOrder) {
    const part = candidate(action,slash ? text.slice(1) : text,c);
    if (!part) continue;
    part.start = start;
    part.end = start + text.length;
    const offset = start + (slash ? 1 : 0);
    part.marks = part.marks.map(m => ({...m,start:m.start+offset,end:m.end+offset}));
    if (part.sure >= CONFIDENT) return part;
    if (!offered || part.sure > offered.sure) offered = part;
  }
  return offered;
}

/** Only split where both neighbours are independently actionable. Keep thousands separators and prose intact. */
function partsOf(line: string, c: ReadContext): Part[] {
  const separator = /,(?!\d{3}(?:\D|$))\s*(?:(?:and|then|aur|phir)\s+)?|\r?\n+|\s+(?:and(?: then)?|then|aur|phir)\s+/gi;
  const parts: Part[] = [];
  let start = 0;
  for (const split of line.matchAll(separator)) {
    const left = one(line.slice(start,split.index),c,start);
    if (!left || left.sure < CONFIDENT || left.asks.length) continue;
    const next = split.index! + split[0].length;
    const tail = line.slice(next);
    const cut = tail.search(separator);
    const right = (cut > 0 && one(tail.slice(0,cut),c,next)) || one(tail,c,next);
    if (!right || right.sure < CONFIDENT) continue;
    parts.push(left);
    start = next;
  }
  const last = one(line.slice(start),c,start);
  if (last) parts.push(last);
  return parts;
}

export function read(line: string, input: ReadInput): Reading {
  const now = new Date(input.clock);
  const {date:today,time:clock} = wall(now,input.zone);
  const context: ReadContext = {now,today,clock,zone:input.zone,known:input.known,page:input.page};
  const view = morningView(input.page);
  const pagePart = view && candidate(view === 'aim' ? 'todayAim' : 'morningLength',line,context);
  const normal = readLine(line,context,input.source);
  if (!pagePart || normal.kind === 'unread') return normal;
  // A clear command keeps its own reading. The alternative always contains the
  // complete original line and selecting it still leaves a yes to give.
  if (view === 'aim' && normal.parts.length) return {...normal,offers:[pagePart,...normal.offers]};
  return {line,source:input.source,kind:'steps',parts:[pagePart],offers:[],rest:''};
}

function readLine(line:string,context:ReadContext,source:ReadInput['source']):Reading {
  const result: Reading = {kind:'find',line,rest:line,source,parts:[],offers:[]};
  const text = line.trim();
  if (!text) return {...result,kind:'unread'};
  if (!text.startsWith('/')) {
    const question=questionOf(line,context);
    const local=question && candidate(question.kind,line,context);
    if (local) return {...result,kind:'answer',parts:[local],rest:''};
    const sum = candidate('sum',line,context);
    if (sum?.action==='sum' && sum.values.answer) {
      return {...result,kind:'answer',answer:sum.values.answer,parts:[sum],rest:''};
    }
    if (/^(?:how|when|what|which|who|where|why)\b|\?$/i.test(text) && !searchAddress(text)) return result;
  }
  const found = partsOf(line,context);
  result.parts = found.filter(p => p.sure >= CONFIDENT);
  result.offers = found.filter(p => p.sure < CONFIDENT);
  if (result.parts.length) {
    result.rest = '';
    result.kind = result.parts[0].action === 'openAddress' && result.parts.length === 1 ? 'address' :
      result.parts.length === 1 && actions[result.parts[0].action].area === 'search' ? 'find' : 'steps';
  } else if (text.startsWith('/')) result.kind = 'unread';
  return result;
}
