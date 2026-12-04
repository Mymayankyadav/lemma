// Items (spec §10): anything posed to the learner that yields evidence, with or without an exercise bank.
// Pure. Difficulty b is in logits. Item selection is Atlas v3's (measure.ts); the Beta-based selection was removed at the cutover.
import {promptFor,type Level} from './recheck.ts';

export type ItemOrigin='source_exercise'|'source_example'|'source_theorem'|'plan_probe'|'template'|'tutor_generated'|'past_exam'|'card'|'user_supplied';
export type Tag={concept_id:string;level:Level;role:'primary'|'secondary'|'used'};
export type Item={id:string;origin:ItemOrigin;text:string;tags:Tag[];b:number;b_n:number;teaches:boolean;holdout:boolean;
  status:'active'|'needs_transcription'|'retired';has_reference_solution?:boolean};

const INTERVAL_PRECEDERS = new Set([
  'in', 'within', '\\in', '\\notin', '\\ni', '\\subset', '\\subseteq', '\\supset', '\\supseteq',
  '\\cup', '\\cap', '\\setminus', '\\times', '\\to', '\\rightarrow',
]);
const NAMED_FUNCTIONS = new Set([
  'atan2', 'binom', 'cos', 'exp', 'gcd', 'lcm', 'ln', 'log', 'max', 'min', 'pow', 'sin', 'tan',
]);

function startsInterval(text: string, start: number): boolean {
  const before = text.slice(0, start).replace(/(?:\\(?:m?left|bigg?l?|q?quad|[ ,:;!>])\s*)+$/, '');
  if (/\\text\s*\{[^{}]*\b(?:in|within)\s*\}\s*$/.test(before)) return true;

  const preceding = /(\\?[\p{L}\p{N}_]+|\})(\s*)$/u.exec(before);
  if (!preceding) return true;

  const [, name, spacing] = preceding;
  if (INTERVAL_PRECEDERS.has(name)) return true;
  if (!spacing || NAMED_FUNCTIONS.has(name) || !/^\p{L}{2,}$/u.test(name)) return false;

  // A spaced word in prose can introduce an interval. Inside math it can also name a function.
  const mathSpans = text.matchAll(/\\\([^\n]*?\\\)|\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$|(?<!\\)\$[^\n$]+\$/g);
  return !Array.from(mathSpans).some(({0: span, index}) => index < start && start < index + span.length);
}

// An interval has two comma-separated endpoints. Count commas at the current nesting level
// so an endpoint can contain its own grouping, and ordinary parentheses keep their old fingerprint.
function intervalDelimiters(text: string): Set<number> {
  const delimiters = new Set<number>();
  const groups: {start: number; commas: number}[] = [];
  // Skip escaped math-mode brackets and spacing commas. Escaped set braces still group endpoints.
  for (const {0: token, index} of text.matchAll(/\\[()[\],]|[()[\]{},]/g)) {
    if (token === '(' || token === '[' || token === '{') {
      groups.push({start: index, commas: 0});
    } else if (token === ',') {
      const group = groups.at(-1);
      if (group) group.commas++;
    } else if (token === ')' || token === ']' || token === '}') {
      const group = groups.pop();
      if (group?.commas === 1 && text[group.start] !== '{' && token !== '}' && startsInterval(text, group.start)) {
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
