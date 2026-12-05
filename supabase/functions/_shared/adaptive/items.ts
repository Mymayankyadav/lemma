// Items (spec §10): anything posed to the learner that yields evidence, with or without an exercise bank.
// Pure. Difficulty b is in logits. Item selection is Atlas v3's (measure.ts); the Beta-based selection was removed at the cutover.
import {promptFor,type Level} from './recheck.ts';

export type ItemOrigin='source_exercise'|'source_example'|'source_theorem'|'plan_probe'|'template'|'tutor_generated'|'past_exam'|'card'|'user_supplied';
export type Tag={concept_id:string;level:Level;role:'primary'|'secondary'|'used'};
export type Item={id:string;origin:ItemOrigin;text:string;tags:Tag[];b:number;b_n:number;teaches:boolean;holdout:boolean;
  status:'active'|'needs_transcription'|'retired';has_reference_solution?:boolean};

const PAIR_OPEN = new Set(['(', '[', '\\lparen', '\\lbrack']);
const PAIR_CLOSE = new Set([')', ']', '\\rparen', '\\rbrack']);

function isProsePair(body: string): boolean {
  const plain = body.replace(/\\(?:left|right|,|;|!|quad)|\$/g, ' ');
  return /^[\p{L}\p{N}\s\[\](),;."'?!:]+$/u.test(plain) &&
    /(?:\p{L}{2,}\s+[\p{L}\p{N}]+|[\p{L}\p{N}]+\s+\p{L}{2,})/u.test(plain);
}

// A square bracket denotes an included endpoint. Nested groups own their separators.
function pairedDelimiterOffsets(text: string): Set<number> {
  const kept = new Set<number>();
  const groups: {open: string; offset: number; start: number; commas: number; semicolons: number}[] = [];
  const tokens = /\\(?:[lr](?:angle|brace|brack|ceil|floor|group|paren|vert)(?![a-z])|[()[\],;])|[()[\]{},;]/g;
  for (const {0: token, index} of text.matchAll(tokens)) {
    if (token === '(' || token === '[' || token === '{' || token.startsWith('\\l')) {
      groups.push({open: token, offset: index, start: index + token.length, commas: 0, semicolons: 0});
    } else if (token === ',' || token === ';') {
      const group = groups.at(-1);
      if (!group) continue;
      if (token === ',') group.commas++;
      else group.semicolons++;
    } else if (token === ')' || token === ']' || token === '}' || token.startsWith('\\r')) {
      const group = groups.pop();
      if (!group || !PAIR_OPEN.has(group.open) || !PAIR_CLOSE.has(token)) continue;
      const twoOperands = group.semicolons === 1 || (group.semicolons === 0 && group.commas === 1);
      if (!twoOperands || isProsePair(text.slice(group.start, index))) continue;
      if (group.open === '[') kept.add(group.offset);
      if (token === ']') kept.add(index);
    }
  }
  return kept;
}

function normalizedItemText(text: string, preservePairs: boolean): string {
  const lower = text.toLowerCase();
  const kept = preservePairs ? pairedDelimiterOffsets(lower) : new Set<number>();
  return lower
    .replace(/\\(?:left|right|,|;|!|quad)|[$\s{}()[\].,;:!?'"`]/g,
      (token, offset) => kept.has(offset) ? ' ' + token + ' ' : ' ')
    .replace(/\s+/g, ' ').trim();
}

function hashItemText(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return text.length.toString(36) + '-' + hash.toString(36);
}

export function legacyFingerprint(text: string): string {
  return hashItemText(normalizedItemText(text, false));
}

/** Carry the legacy lookup key and the fingerprint with paired delimiters retained. */
export function fingerprint(text: string): string {
  return 'v2-' + legacyFingerprint(text) + '-' + hashItemText(normalizedItemText(text, true));
}
const EST=[-2,-1,0,1,2];
/** Prior difficulty: an owner/tutor estimate of 1–5 maps to −2…+2; otherwise a default by origin and level (§10.3). */
export function priorB(origin:ItemOrigin,level:Level,estimate?:number|null):number{
  if(estimate&&estimate>=1&&estimate<=5)return EST[Math.round(estimate)-1];
  if(origin==='template')return level==='recall'?-1:level==='understand'?0.5:0;
  return origin==='past_exam'?0.5:0;
}
/** Elo-style update after an attempt: K = 0.4/√(1+b_n). A pass lowers b, a fail raises it, partial counts .5. */
export function updateB(b:number,bN:number,pBefore:number,outcome:'pass'|'partial'|'fail'):{b:number;b_n:number}{
  const score=outcome==='pass'?1:outcome==='partial'?0.5:0;
  const k=0.4/Math.sqrt(1+bN);
  return {b:Math.max(-4,Math.min(4,b-k*(score-pBefore))),b_n:bN+1};
}
export const uncalibrated=(i:Pick<Item,'b_n'>)=>i.b_n<3;
/** Templates guarantee there is always something to ask (§10.2). */
export function templateItem(conceptId:string,name:string,level:Level,setting?:string):Item{
  const text=level==='transfer'&&setting?'Use "'+name.slice(0,80)+'" in '+setting+'; say what changes and what stays.':promptFor(name,level);
  return {id:'tpl:'+conceptId+':'+level,origin:'template',text,tags:[{concept_id:conceptId,level,role:'primary'}],b:priorB('template',level),b_n:0,teaches:false,holdout:false,status:'active'};
}
// ---- learning profile (§10.1): weights over the seven modes sum to 1; they decide which levels count as core for fast-track
export const MODES=['prove','solve','compute','recall','explain','read','construct'] as const;
export type LearningProfile=Record<typeof MODES[number],number>;
export function normalizeProfile(raw:Partial<Record<string,number>>):LearningProfile{
  const v=MODES.map(m=>Math.max(0,Number(raw[m])||0));const tot=v.reduce((a,b)=>a+b,0)||1;
  return Object.fromEntries(MODES.map((m,i)=>[m,Math.round(v[i]/tot*1000)/1000])) as LearningProfile;
}
/** Proof subjects: understand. Computational: use + transfer. Reading-led: recall + understand through explanation. */
export function coreLevels(p:LearningProfile):Level[]{
  const proof=p.prove+p.construct,comp=p.solve+p.compute,read=p.read+p.explain+p.recall;
  if(proof>=comp&&proof>=read)return ['understand'];
  if(comp>=read)return ['use','transfer'];
  return ['recall','understand'];
}
/** A first draft from source statistics (exercise density, theorem density, worked examples), for the learner to approve. */
export function draftProfile(s:{exercises:number;theorems:number;examples:number;definitions:number;pages:number}):LearningProfile{
  const per=(n:number)=>n/Math.max(1,s.pages);
  return normalizeProfile({prove:per(s.theorems)*3,construct:per(s.examples)*0.5,solve:per(s.exercises)*2,compute:per(s.examples),recall:per(s.definitions),explain:per(s.definitions)*0.5,read:0.02});
}
