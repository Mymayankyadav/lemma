// Items (spec §10): anything posed to the learner that yields evidence, with or without an exercise bank.
// Pure. Difficulty b is in logits. Item selection is Atlas v3's (measure.ts); the Beta-based selection was removed at the cutover.
import {promptFor,type Level} from './recheck.ts';

export type ItemOrigin='source_exercise'|'source_example'|'source_theorem'|'plan_probe'|'template'|'tutor_generated'|'past_exam'|'card'|'user_supplied';
export type Tag={concept_id:string;level:Level;role:'primary'|'secondary'|'used'};
export type Item={id:string;origin:ItemOrigin;text:string;tags:Tag[];b:number;b_n:number;teaches:boolean;holdout:boolean;
  status:'active'|'needs_transcription'|'retired';has_reference_solution?:boolean};

const INTERVAL_CONTEXT = new Set([
  'in', 'within', 'interval', 'intervals', '\\in', '\\notin', '\\ni', '\\subset', '\\subseteq', '\\supset', '\\supseteq',
  '\\cup', '\\cap', '\\setminus', '\\times', '\\to', '\\rightarrow',
  '∈', '∉', '∋', '⊂', '⊆', '⊃', '⊇', '∪', '∩', '∖', '×', '→',
]);
const TRAILING_TERM = /(\\?[\p{L}\p{N}_]+|\})$/u;
const DELIMITER_ALIASES = new Map([['\\lparen', '('], ['\\rparen', ')'], ['\\lbrack', '['], ['\\rbrack', ']']]);

function texArgumentStart(text: string, end: number): number {
  let index = end;
  while (index > 0 && /\s/.test(text[index - 1])) index--;
  if (text[index - 1] !== '}') {
    return /(?:\\[a-z]+|[\p{L}\p{N}])$/u.exec(text.slice(0, index))?.index ?? -1;
  }

  let depth = 1;
  index--;
  while (index > 0) {
    const token = text[--index];
    if (text[index - 1] === '\\') continue;
    if (token === '}') depth++;
    if (token === '{') {
      depth--;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function withoutTexSuperscript(text: string): string {
  const exponent = texArgumentStart(text, text.length);
  if (exponent < 0) return text;
  const base = text.slice(0, exponent).trimEnd();
  return base.endsWith('^') ? base.slice(0, -1).trimEnd() : text;
}

function endsWithTexScalar(text: string): boolean {
  const last = texArgumentStart(text, text.length);
  if (last < 0) return false;
  if (/\\sqrt(?:\s*\[[^\]]*\])?\s*$/.test(text.slice(0, last))) return true;
  const first = texArgumentStart(text, last);
  return first >= 0 && /\\[dt]?frac\s*$/.test(text.slice(0, first));
}

function isIntervalPair(prefix: string, square: boolean): boolean {
  const layoutFree = prefix
    .replace(/\\text\s*\{([^{}]*)\}/g, ' $1 ')
    .replace(/\\(?:m?left|bigg?l?|q?quad)(?![a-z])|\\[()[\] ,:;!>]|\$/g, ' ')
    .trimEnd();
  const context = withoutTexSuperscript(layoutFree);
  // A numeric factor or membership expression can introduce an open interval.
  const preceding = TRAILING_TERM.exec(context);
  if (!preceding || /^\p{N}+$/u.test(preceding[0]) || INTERVAL_CONTEXT.has(preceding[0]) || endsWithTexScalar(context)) return true;
  // A name before two parentheses can denote a call. A symbol before square brackets can denote indexing.
  if (!square) return false;

  const beforeName = context.slice(0, preceding.index).trimEnd();
  const operator = TRAILING_TERM.exec(beforeName)?.[0] ?? beforeName.at(-1);
  if (operator && INTERVAL_CONTEXT.has(operator)) return true;
  return /^\p{L}{2,}$/u.test(preceding[0]) && !/\b(?:array|cell|column|element|entry|index|matrix|row|table)$/.test(beforeName);
}

// Count commas at the current nesting level so an endpoint can contain its own grouping.
function intervalDelimiters(text: string): Set<number> {
  const delimiters = new Set<number>();
  const groups: {start: number; open: string; commas: number; semicolons: number}[] = [];
  // TeX grouping commands nest delimiters. Skip math-mode wrappers and escaped spacing.
  const tokens = /\\(?:[lr](?:angle|brace|brack|ceil|floor|group|paren|vert)(?![a-z])|[()[\],;])|[()[\]{},;]/g;
  for (const {0: spelling, index} of text.matchAll(tokens)) {
    const token = DELIMITER_ALIASES.get(spelling) ?? spelling;
    if (token === '(' || token === '[' || token === '{' || token.startsWith('\\l')) {
      groups.push({start: index, open: token, commas: 0, semicolons: 0});
    } else if (token === ',' || token === ';') {
      const group = groups.at(-1);
      if (!group) continue;
      if (token === ',') group.commas++;
      else group.semicolons++;
    } else if (token === ')' || token === ']' || token === '}' || token.startsWith('\\r')) {
      const group = groups.pop();
      if (!group || (token !== ')' && token !== ']')) continue;
      // A semicolon can separate endpoints that themselves contain decimal commas.
      const hasTwoEndpoints = group.semicolons === 1 || (group.semicolons === 0 && group.commas === 1);
      if (!hasTwoEndpoints) continue;
      const {open} = group;
      if (open !== '(' && open !== '[') continue;
      const square = open === '[';
      if (square !== (token === ']') || isIntervalPair(text.slice(0, group.start), square)) {
        delimiters.add(group.start);
        delimiters.add(index);
      }
    }
  }
  return delimiters;
}

/** Stable text fingerprint that keeps interval brackets while normalizing presentation. */
export function fingerprint(text:string):string{
  const lower = text.toLowerCase();
  const delimiters = intervalDelimiters(lower);
  const t = lower
    .replace(/\\(?:left|right|,|;|!|quad)|[$\s{}()[\].,;:!?'"`]/g,
      (token, index) => delimiters.has(index) ? ' ' + token + ' ' : ' ')
    .replace(/\s+/g, ' ').trim();
  let h=0x811c9dc5;for(let i=0;i<t.length;i++){h^=t.charCodeAt(i);h=Math.imul(h,0x01000193)>>>0}
  return t.length.toString(36)+'-'+h.toString(36);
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
