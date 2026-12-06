// Items (spec §10): anything posed to the learner that yields evidence, with or without an exercise bank.
// Pure. Difficulty b is in logits. Item selection is Atlas v3's (measure.ts); the Beta-based selection was removed at the cutover.
import {promptFor,type Level} from './recheck.ts';

export type ItemOrigin='source_exercise'|'source_example'|'source_theorem'|'plan_probe'|'template'|'tutor_generated'|'past_exam'|'card'|'user_supplied';
export type Tag={concept_id:string;level:Level;role:'primary'|'secondary'|'used'};
export type Item={id:string;origin:ItemOrigin;text:string;tags:Tag[];b:number;b_n:number;teaches:boolean;holdout:boolean;
  status:'active'|'needs_transcription'|'retired';has_reference_solution?:boolean};

const PAIR_OPEN = new Set(['(', '[', '\\lparen', '\\lbrack']);
const PAIR_CLOSE = new Set([')', ']', '\\rparen', '\\rbrack']);
const DELIMITER_TOKENS = /\\(?:[lr](?:angle|brace|brack|ceil|floor|group|paren|vert)(?![a-z])|[()[\],;])|[()[\]{},;]/g;

// Keep these context rules in sync with lemma_item_delimiter_shape in the BUG1812 migration.
const CONTEXT_LAYOUT = /\\(?:(?:text|textrm|textnormal|mbox)\s*\{|(?:left|right|bigg?[lr]?|quad|qquad)(?![a-z])|[,;!()[\]])|[$\s{}"'`]/g;
const NUMERIC_FACTOR = String.raw`(?:[0-9.+*/^ π−-]|\\(?:[dt]?frac|sqrt|pi|cdot|times)(?![a-z]))*`;
const INTERVAL_LABEL = new RegExp(String.raw`(?:^|[^a-z0-9_])interval(s?)(?![a-z0-9_]) *(?:[:=]|[a-z] *=)? *(${NUMERIC_FACTOR})$`);
const MEMBERSHIP = new RegExp(
  String.raw`(?:(∈|∉|\\(?:in|notin)(?![a-z]))|(?:^|[^a-z0-9_])(?:in(?:side)?|belongs? to|(?:an? )?element of)(?![a-z0-9_])) *(?:: *)?(${NUMERIC_FACTOR}|[a-z]) *$`,
);
const NUMBER_DOMAIN = String.raw`(?:(?:positive|negative|non[- ]?negative|non[- ]?positive|even|odd|prime|real|natural|whole|rational) +){0,2}(?:numbers?|integers?|rationals?)`;
const QUANTIFIER = String.raw`(?:all(?: +the)?|any|each|every|which|what)`;
const MEMBER_TERM = String.raw`(?:[+−-]?(?:[0-9]+(?:[.,][0-9]+)?|π)|zero|one|two|three|four|five|six|seven|eight|nine|ten|(?:[a-z](?:_?[0-9]+)?|\\[a-z]+)(?: *\([^!?;]*\))?|${NUMBER_DOMAIN})`;
const MEMBER_SUBJECT = new RegExp(
  String.raw`(?:^|[^a-z0-9_])(?:(?:is|are|do(?:es)?|find|choose|select|list|give|identify|count|enumerate|determine) +(?:(?:${QUANTIFIER}|the|an?) +)?(?:(?:real +)?(?:number|point|value) +)?${MEMBER_TERM}(?: +(?:contained|included))?|${MEMBER_TERM} +(?:is|are|lies?|falls?|(?:is|are) +(?:contained|included))|${QUANTIFIER} +${NUMBER_DOMAIN}) *$`,
);
const FRONTED_MEMBERSHIP = /(?:^|[.!?;:]) *(?:in|inside) *$/;
const INCLUSION_QUESTION = new RegExp(
  String.raw`^ *[,;:]? *(?:is|are) +(?:(?:the|an?) +)?(?:(?:real +)?(?:number|point|value) +)?${MEMBER_TERM} +(?:included|contained)(?= *(?:$|[.!?]))`,
);
const STANDALONE = /(?:^|[.,:;!?=]|(?:^|[^a-z0-9_])(?:that|whether|if|assuming|consider|is|are|be|show|prove|verify|determine|check|compare|for|take|from|to|find|give|does|do|can|will|write|express|rewrite|convert|represent|compute|calculate|evaluate|simplify)) *$/;
const INTERVAL_DESCRIPTION = String.raw`(?:(?:an?|the) +)?(?:(?:half[- ]open|open|closed|bounded|unbounded|real|compact|connected) +)*intervals?`;
const TOPOLOGY_TERM = String.raw`(?:compact|(?:path[- ])?connected|open|closed)`;
const TOPOLOGY_PROPERTY = String.raw`${TOPOLOGY_TERM}(?: +(?:and|but) +(?:not +)?${TOPOLOGY_TERM})*(?= *(?:$|[.!?]|[,;:] *(?:$|(?:and|but|because|since|when)(?![a-z0-9_]))|(?:in|under|with respect to) +(?:(?:(?:the|a|its) +)?(?:(?:usual|standard|subspace|relative|euclidean|order|product) +)*topology|ℝ|\\mathbb +r|r|(?:the +)?real +line)(?![a-z0-9_])))`;
const INTERVAL_PROPERTY = new RegExp(
  String.raw`^ *(?:(?:is|be|are|denotes?|represents?) +(?:${INTERVAL_DESCRIPTION}|${TOPOLOGY_PROPERTY})|(?:in|as|to|into) +(?:interval|inequality) +notation|(?:as|to|into) +(?:(?:an?|the) +)?(?:(?:strict|compound) +)?inequalit(?:y|ies)|(?:contains?|includes?|excludes?) +(?:[+−-]?[0-9]+(?:[.,][0-9]+)?|zero|one|two))(?=$|[^a-z0-9_])`,
);
const COPULAR_SUBJECT = /(?:^|[^a-z0-9_])(?:is|are) *$/;
const COPULAR_PROPERTY = new RegExp(String.raw`^ *(?:${INTERVAL_DESCRIPTION}|${TOPOLOGY_PROPERTY})(?=$|[^a-z0-9_])`);
const COVER = /(?:^|[^a-z0-9_])cover *$/;
const COVERING_INTERVALS = /^ *with (?:the )?intervals?(?=$|[^a-z0-9_])/;
const SCALED_EXPRESSION = /(?:^|[^a-z0-9_])(?:evaluate|compute|calculate|simplify) +([a-z]) *$/;
const SCALAR_ASSIGNMENT = new RegExp(
  String.raw`(?:^|[^a-z0-9_])(?:for|where|with|given|let) +([a-z]) *(?:=|be(?![a-z0-9_])) *(${NUMERIC_FACTOR})(?=$|[?!;,:]|\.(?: |$))`,
);
const LIST_CONTINUATION = /^ *(?:[,;] *(?:and +)?|and +|or +)? *(?:[a-z] *= *)?$/;
const SET_OPERATOR = String.raw`(?:∪|∩|∖|\\(?:cup|cap|setminus|smallsetminus)(?![a-z]))`;
const SET_START = new RegExp(String.raw`^ *${SET_OPERATOR}`);
const SET_CONTINUATION = new RegExp(String.raw`^ *${SET_OPERATOR} *(?:[a-z] *= *)?$`);
const SET_SUFFIX = new RegExp(String.raw`^ *${SET_OPERATOR} *(?:[a-z] *= *)?(?=\[|\(|\\l(?:brack|paren)(?![a-z]))`);
const INTERVAL_RELATION = new RegExp(
  String.raw`^ *(?:(?:intersects?|overlaps?)(?: +with)?|(?:is +)?disjoint from|(?:is +)?(?:an? +)?(?:subset|superset) of) +${INTERVAL_DESCRIPTION}(?=$|[^a-z0-9_])`,
);
const ROUND_WRAPPER_CLOSE = /^ *(?:\)|\\rparen(?![a-z]))/;
const ROUND_WRAPPER_PREFIX = /^(?: *(?:\)|\\rparen(?![a-z])))+/;
const SET_TYPE = String.raw`(?:(?:coordinate|ordered|finite) +)*(?:lists?|vectors?|points?|tuples?|pairs?|matrices|matrix|arrays?|sequences?)`;
const SET_REQUEST = String.raw`(?:find|compute|calculate|evaluate|simplify|determine|compare|give|write|express|represent|is|are|does|do)`;
const TYPED_SET_PREFIX = new RegExp(
  String.raw`(?:^|[.!?] *)(?:(?:given|using|consider|take|with) +(?:(?:the|these|those|both|two|three|four|several|[0-9]+) +)*${SET_TYPE}(?: +of +(?:(?:real|integer|ordered|finite|numeric) +){0,2}(?:numbers?|coordinates?|points?|values?|integers?)| +[a-z](?: *(?:,|and) +[a-z])*)?(?: *[.,;:] *| +)|(?:treat|interpret|regard|take|read|view|use) +(?:(?:both|these|the|two|given|following) +)*(?:pairs?|operands?|expressions?|objects?) +as +(?:(?:the|an?|two|both) +)?${SET_TYPE}(?: *[.!?;:] *| +))(?:(?:then|now) +)?${SET_REQUEST} *$`,
);
const TYPED_SET_SUFFIX = new RegExp(
  String.raw`^ *(?:(?:as|are|is)|, *treating +(?:(?:both|these|the) +)*(?:pairs?|operands?) +as) +(?:(?:the|an?|both|these|two) +)?${SET_TYPE}(?=$|[^a-z0-9_])`,
);
const EDITORIAL_PAIR = /(?:^ *(?:chapter|exercise|problem|question|section|part) +(?:[0-9]+|[a-z])(?=$|[^a-z0-9_])|^ *please(?=$|[^a-z0-9_])|[,;] *please[.!? ]*$|^ *(?:show|explain|check|justify|give|include|state|provide) +(?:(?:your|the|a) +)?(?:work|reasoning|reasons?|justifications?|proofs?|answers?|solutions?)(?=$|[^a-z0-9_]))/;
const NON_SCALAR_TYPE = String.raw`(?:matrix|array|table|sequence|list|tuple|vector|function|map(?:ping)?)`;
const NAMED_INTERVAL = new RegExp(
  String.raw`(?:^|[^a-z0-9_])${NON_SCALAR_TYPE} +(?:(?:named|called) +)?(?:\\(?:operatorname|mathrm) *)?intervals? *$`,
);
const NON_SCALAR_DECLARATION = new RegExp(
  String.raw`(?:^|[^a-z0-9_])(?:${NON_SCALAR_TYPE} +(?:(?:named|called) +)?([a-z])|([a-z]) +(?:is|be|as|denotes?|represents?) +(?:(?:an?|the) +)?${NON_SCALAR_TYPE})(?=$|[^a-z0-9_])`,
  'g',
);
const NON_INTERVAL_LABEL = /^ *(?:(?:is|are|as) +(?:(?:an?|the) +)?)?(?:coordinates?|points?|vectors?|tuples?|matrices|matrix|lists?|entries|entry)(?=$|[^a-z0-9_])/;
const INDEXED_COMPONENT = /^ *(?:contains?|includes?|excludes?) +(?:[^.!?;]|\.(?! ))* +(?:as|in|for) +(?:(?:its|the|an?) +)?(?:[a-z0-9_-]+ +){0,2}(?:coordinates?|components?|entries|entry)(?=$|[^a-z0-9_])/;

type IntervalKind = 'single' | 'list';

function intervalContext(text: string): string {
  return text.replace(CONTEXT_LAYOUT, ' ').replace(/ +/g, ' ');
}

function hasScalarFactor(factor: string): boolean {
  return /[0-9π]|\\pi(?![a-z])/.test(factor);
}

function declaredNonScalar(context: string, symbol: string): boolean {
  return [...context.matchAll(NON_SCALAR_DECLARATION)].some(([, label, subject]) => (label ?? subject) === symbol);
}

function opensGroup(token: string): boolean {
  return token === '(' || token === '[' || token === '{' || token.startsWith('\\l');
}

function closesGroup(token: string): boolean {
  return token === ')' || token === ']' || token === '}' || token.startsWith('\\r');
}

function hasTypedSetSuffix(after: string): boolean {
  let operator = SET_SUFFIX.exec(after);
  while (operator) {
    const operand = after.slice(operator[0].length);
    let depth = 0;
    let end = 0;
    for (const {0: token, index} of operand.matchAll(DELIMITER_TOKENS)) {
      if (opensGroup(token)) depth++;
      else if (closesGroup(token)) {
        depth--;
        if (depth === 0) {
          end = index + token.length;
          break;
        }
      }
    }
    if (!end) return false;
    // Read only the rest of this expression. Prose after it belongs to another context.
    after = operand.slice(end).replace(ROUND_WRAPPER_PREFIX, '');
    if (TYPED_SET_SUFFIX.test(after)) return true;
    operator = SET_SUFFIX.exec(after);
  }
  return false;
}

function intervalKind(before: string, after: string, inheritedKind?: IntervalKind): IntervalKind | undefined {
  if (NON_INTERVAL_LABEL.test(after) || INDEXED_COMPONENT.test(after) || NAMED_INTERVAL.test(before)) return;
  const label = INTERVAL_LABEL.exec(before);
  if (label && (!label[2].trim() || hasScalarFactor(label[2]))) return label[1] ? 'list' : 'single';
  if (inheritedKind) return inheritedKind;

  const member = MEMBERSHIP.exec(before);
  if (member) {
    const [, symbolic, factor] = member;
    const scalarVariable = symbolic && /^[a-z]$/.test(factor) &&
      !declaredNonScalar(before, factor) && !declaredNonScalar(after, factor);
    const operandIsInterval = !factor.trim() || hasScalarFactor(factor) || scalarVariable;
    if (operandIsInterval && (symbolic || MEMBER_SUBJECT.test(before.slice(0, member.index)))) return 'single';
  }

  if (FRONTED_MEMBERSHIP.test(before) && INCLUSION_QUESTION.test(after)) return 'single';
  if (STANDALONE.test(before)) {
    if (INTERVAL_PROPERTY.test(after) || INTERVAL_RELATION.test(after)) return 'single';
    if (SET_SUFFIX.test(after) && !TYPED_SET_PREFIX.test(before) && !hasTypedSetSuffix(after)) return 'single';
  }
  if (COPULAR_SUBJECT.test(before) && COPULAR_PROPERTY.test(after)) return 'single';
  if (COVER.test(before) && COVERING_INTERVALS.test(after)) return 'single';

  const scaled = SCALED_EXPRESSION.exec(before);
  if (scaled) {
    const assigned = SCALAR_ASSIGNMENT.exec(after) ?? SCALAR_ASSIGNMENT.exec(before);
    if (assigned && assigned[1] === scaled[1] && hasScalarFactor(assigned[2])) return 'single';
  }
}

// Each nested group counts its own separators. Context determines which groups are intervals.
function intervalDelimiterOffsets(text: string): Set<number> {
  const kept = new Set<number>();
  const groups: {open: string; offset: number; commas: number; semicolons: number; intervalGroup?: boolean}[] = [];
  let precedingInterval: {end: number; kind: IntervalKind} | undefined;
  for (const {0: token, index} of text.matchAll(DELIMITER_TOKENS)) {
    if (opensGroup(token)) {
      groups.push({open: token, offset: index, commas: 0, semicolons: 0});
    } else if (token === ',' || token === ';') {
      const group = groups.at(-1);
      if (!group) continue;
      if (token === ',') group.commas++;
      else group.semicolons++;
    } else if (closesGroup(token)) {
      const group = groups.pop();
      if (!group) continue;
      const end = index + token.length;
      if (group.intervalGroup) {
        if (ROUND_WRAPPER_CLOSE.test(token) && precedingInterval && precedingInterval.end > group.offset &&
          !intervalContext(text.slice(precedingInterval.end, index)).trim()) {
          precedingInterval.end = end;
        }
        continue;
      }
      if (!PAIR_OPEN.has(group.open) || !PAIR_CLOSE.has(token)) continue;
      const twoOperands = group.semicolons === 1 || (group.semicolons === 0 && group.commas === 1);
      if (!twoOperands) continue;
      const after = intervalContext(text.slice(end));
      let contextStart = group.offset;
      let wrapperStart = groups.length;
      // Layout parentheses around a set expression must not hide the context of its first operand.
      if (SET_START.test(after) || ROUND_WRAPPER_CLOSE.test(after)) {
        while (wrapperStart > 0) {
          const wrapper = groups[wrapperStart - 1];
          if ((wrapper.open !== '(' && wrapper.open !== '\\lparen') ||
            intervalContext(text.slice(wrapper.offset + wrapper.open.length, contextStart)).trim()) break;
          contextStart = wrapper.offset;
          wrapperStart--;
        }
      }
      let inheritedKind: IntervalKind | undefined;
      if (precedingInterval && precedingInterval.end <= contextStart) {
        const connector = intervalContext(text.slice(precedingInterval.end, contextStart));
        const belongsWithPrevious = SET_CONTINUATION.test(connector) ||
          (precedingInterval.kind === 'list' && LIST_CONTINUATION.test(connector));
        if (belongsWithPrevious && !EDITORIAL_PAIR.test(intervalContext(text.slice(group.offset + group.open.length, index)))) {
          inheritedKind = precedingInterval.kind;
        }
      }
      const kind = intervalKind(intervalContext(text.slice(0, contextStart)), after, inheritedKind);
      if (!kind) continue;
      for (let i = wrapperStart; i < groups.length; i++) groups[i].intervalGroup = true;
      precedingInterval = {end, kind};
      if (group.open === '[') kept.add(group.offset);
      if (token === ']') kept.add(index);
    }
  }
  return kept;
}

function normalizedItemText(text: string, kept?: ReadonlySet<number>): string {
  return text
    .replace(/\\(?:left|right|,|;|!|quad)|[$\s{}()[\].,;:!?'"`]/g,
      (token, offset) => kept?.has(offset) ? ' ' + token + ' ' : ' ')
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
  return hashItemText(normalizedItemText(text.toLowerCase()));
}

/** Carry the legacy lookup key with an interval-specific key when literal brackets distinguish endpoints. */
export function fingerprint(text: string): string {
  const lower = text.toLowerCase();
  const legacy = hashItemText(normalizedItemText(lower));
  const kept = intervalDelimiterOffsets(text.replace(/[A-Z]/g, letter => letter.toLowerCase()));
  if (kept.size === 0) return legacy;
  // ASCII context folding keeps offsets aligned with the original prompt. Legacy case folding can expand Unicode.
  const offsets = lower.length === text.length ? kept : new Set([...kept].map(offset => text.slice(0, offset).toLowerCase().length));
  return 'v2-' + legacy + '-' + hashItemText(normalizedItemText(lower, offsets));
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
