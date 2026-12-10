// Items (spec §10): anything posed to the learner that yields evidence, with or without an exercise bank.
// Pure. Difficulty b is in logits. Item selection is Atlas v3's (measure.ts); the Beta-based selection was removed at the cutover.
import {promptFor,type Level} from './recheck.ts';

export type ItemOrigin='source_exercise'|'source_example'|'source_theorem'|'plan_probe'|'template'|'tutor_generated'|'past_exam'|'card'|'user_supplied';
export type Tag={concept_id:string;level:Level;role:'primary'|'secondary'|'used'};
export type Item={id:string;origin:ItemOrigin;text:string;tags:Tag[];b:number;b_n:number;teaches:boolean;holdout:boolean;
  status:'active'|'needs_transcription'|'retired';has_reference_solution?:boolean};
const LEGACY_PAIR_WORDS = new Set(['vector', 'point', 'coordinate', 'coordinates', 'list', 'tuple', 'pair', 'sequence', 'matrix']);

// Match lemma_item_delimiter_shape in the BUG1812 migration.
function pairDelimiterOffsets(text: string): Set<number> {
  const kept = new Set<number>();
  const words = text.replace(/[A-Z]/g, letter => letter.toLowerCase()).split(WORD_BREAK);
  if (words.some(word => LEGACY_PAIR_WORDS.has(word)) && !words.includes('interval')) return kept;

  let openAt = -1;
  let commas = 0;
  let braceDepth = 0;
  // Consume TeX line breaks and thin spaces before looking for a literal comma.
  for (const {0: token, index} of text.matchAll(/\\[\\,]|[()[\]{},]/g)) {
    if (token.startsWith('\\')) continue;
    if (token === '[' || token === '(') {
      // A nested square or round group disqualifies any enclosing candidate.
      openAt = index;
      commas = 0;
      braceDepth = 0;
      continue;
    }
    if (openAt < 0) continue;
    if (token === '{') {
      braceDepth++;
    } else if (token === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
    } else if (braceDepth === 0) {
      if (token === ',') {
        commas++;
      } else {
        if (commas === 1) {
          kept.add(openAt);
          kept.add(index);
        }
        openAt = -1;
      }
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

/** Carry the legacy lookup key alongside the key that retains written pair brackets. */
export function pairFingerprint(text: string): string {
  const lower = text.toLowerCase();
  const legacy = hashItemText(normalizedItemText(lower));
  const kept = pairDelimiterOffsets(text);
  if (kept.size === 0) return legacy;
  // Legacy case folding can expand Unicode and shift the bracket offsets.
  const offsets = lower.length === text.length ? kept : new Set([...kept].map(offset => text.slice(0, offset).toLowerCase().length));
  return 'v2-' + legacy + '-' + hashItemText(normalizedItemText(lower, offsets));
}
// The v1/v2 wire keys above stay frozen. The canonical identity uses local pair
// context and a stack so a function endpoint cannot consume the outer interval.
// Keep this scanner in sync with n239_item_identity in the BUG2109 migration.
function identityDelimiterOffsets(source: string): Set<number> {
  const kept = new Set<number>();
  const words = (text: string) => text.replace(/[A-Z]/g, letter => letter.toLowerCase()).split(WORD_BREAK).filter(Boolean);
  const allWords = words(source);
  const legacyPair = allWords.some(word => LEGACY_PAIR_WORDS.has(word)) && !allWords.includes('interval');
  const stack: {at: number; commas: number; semicolons: number; braces: number; childPair: boolean; call: boolean}[] = [];
  for (const {0: token, index} of source.matchAll(/\\[\\,;]|[()[\]{},;]/g)) {
    if (token.startsWith('\\')) continue;
    if (token === '[' || token === '(') {
      const before = source.slice(0, index);
      stack.push({at:index, commas:0, semicolons:0, braces:0, childPair:false,
        call: /[A-Za-z0-9_}]$|(?:^|[^A-Za-z])(?:[A-Za-z]|min|max|sin|cos|tan|log|exp)\s*$/.test(before)});
      continue;
    }
    const current = stack.at(-1);
    if (!current) continue;
    if (token === '{') current.braces++;
    else if (token === '}') current.braces = Math.max(0, current.braces - 1);
    else if (current.braces === 0) {
      if (token === ',') current.commas++;
      else if (token === ';') current.semicolons++;
      else {
        stack.pop();
        const decimalPair = current.semicolons === 1
          && /^\s*[+−-]?\d+,\d+\s*;\s*[+−-]?\d+,\d+\s*$/.test(source.slice(current.at + 1, index));
        const pair = decimalPair || current.commas === 1;
        const parent = stack.at(-1);
        if (parent && !current.call && (pair || current.childPair)) parent.childPair = true;
        if (!pair || current.childPair) continue;
        const before = source.slice(0, current.at).split(/[()[\].?!;]/).at(-1)!;
        const context = words(before);
        const typeAt = context.map(word => LEGACY_PAIR_WORDS.has(word)).lastIndexOf(true);
        const inAt = context.lastIndexOf('in');
        const membership = (inAt > 0 && inAt > typeAt) || /[∈∉]|\\(?:in|notin)(?![A-Za-z])/.test(before);
        const after = source.slice(index + 1);
        const afterType = after.replace(/^\s*(?:(?:is|as|of)\s+(?:(?:a|the)\s+)?)?/i, '');
        const typedAfter = /^(?:vector|point|coordinate|coordinates|list|tuple|pair|sequence|matrix)(?:[^A-Za-z0-9_]|$)/i.test(afterType)
          && LEGACY_PAIR_WORDS.has(words(afterType)[0])
          && (!membership || words(afterType)[0] !== 'point' || /^\s*is\b/i.test(after));
        const afterClause = after.split(/[()[\].?!;]/)[0];
        const typedQualifier = [...afterClause.matchAll(/(?:^|\s)(?:as|of)\s+(?:(?:a|the|its)\s+)?(?:(?:first|second|third)\s+)?([^\s]+)/gi)]
          .some(match => LEGACY_PAIR_WORDS.has(words(match[1])[0]) && (!membership || words(match[1])[0] !== 'point'));
        const typedMeaning = typedAfter || typedQualifier
          || /\bcoordinate\s+lists?\b/i.test(before)
          || (current.call && (context.includes('matrix') || words(afterClause).includes('matrix')));
        const sentence = source.slice(0, current.at).split(/[.!?](?:\s|$)/).at(-1)!
          + source.slice(current.at).split(/[.!?](?:\s|$)/)[0];
        const graphContext = /\b(?:in|on|of)\s+(?:(?:the|a)\s+)?grid\s+graph\b/i.test(sentence);
        const followingRelation = after.replace(/[[(][^()[\]]*[)\]]/g, ' @ ');
        const graphOperand = graphContext && (
          /^\s*(?:(?:and|,)\s*@\s*)*(?:(?:is|are)\s+)?connected\b/i.test(followingRelation)
          || /\bconnected(?:\s+directly)?(?:\s+by\s+an?\s+edge)?\s+to\s*$/i.test(before));
        if (context.includes('interval') || (!typedMeaning && (membership || !(typeAt >= 0 || graphOperand || legacyPair)))) {
          kept.add(current.at);
          kept.add(index);
        }
      }
    }
  }
  return kept;
}

/** Mathematical case and punctuation remain significant. BUG2109 corrects the
 * six pair-classification notes without changing the compatibility wire keys. */
export function itemIdentityText(text: string): string {
  const delimiters: Record<string,string> = {'\\lbrack':'[','\\rbrack':']','\\lparen':'(','\\rparen':')'};
  const source = text.normalize('NFC')
    .replace(/\\\\|\\(?:(?:left|right|quad|lbrack|rbrack|lparen|rparen)(?![A-Za-z])|[,;!])|[$]/g,
      token => token === '\\\\' ? token : delimiters[token] ?? ' ')
    .replace(/^\s*[[(]\s*(Exercise\s+\d+\s*,\s*part\s+[A-Za-z0-9]+)\s*[)\]]\s*:?\s*/i, '$1: ')
    .replace(/(^|[.!?]\s+)[[(]\s*(Show\s+your\s+work\s*,\s*please\.?)\s*[)\]](?=\s*[.!?]?\s*$)/gi, '$1$2');
  const kept = identityDelimiterOffsets(source);
  return source.replace(/[()[\]]/g, (token, offset) => {
    if (kept.has(offset)) return token;
    return token === '(' || token === '[' ? '(' : ')';
  }).replace(/\\(?:(?:left|right|quad)(?![A-Za-z])|[,;!])|[$]/g, ' ')
    .replace(/\s*([()[\]{},])\s*/g, '$1').replace(/\s+/g, ' ').trim();
}

/** Collision-resistant identity, paired with the unchanged legacy lookup wire key. */
export async function fingerprint(text: string): Promise<string> {
  return digestItemIdentity(itemIdentityText(text));
}

/** Frozen N239 payload digest: progress receipts hash these bytes. SQL derives
 * the current identity independently, so deployment cannot turn a retry into a write. */
export async function progressFingerprint(text: string): Promise<string> {
  const source = text.normalize('NFC');
  const kept = pairDelimiterOffsets(source);
  const canonical = source
    .replace(/\\(?:(?:left|right|quad)(?![A-Za-z])|[,;!])|[$()[\]]/g, (token, offset) => {
      if (token === '(' || token === '[') return kept.has(offset) ? token : '(';
      if (token === ')' || token === ']') return kept.has(offset) ? token : ')';
      return ' ';
    })
    .replace(/\s*([()[\]{},])\s*/g, '$1').replace(/\s+/g, ' ').trim();
  return digestItemIdentity(canonical);
}

async function digestItemIdentity(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  // 144 digest bits plus the version prefix fit the item's 40-character write limit.
  return 'v3-' + Array.from(digest.subarray(0, 18), byte => byte.toString(16).padStart(2, '0')).join('');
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

// Unicode 17.0 Alphabetic, Number, Mark, and underscore. The migration uses the same
// explicit ranges so the two classifiers agree across runtime Unicode versions.
const WORD_BREAK = new RegExp('[^'+[
  String.raw`\u0030-\u0039\u0041-\u005a\u005f\u0061-\u007a\u00aa\u00b2-\u00b3\u00b5\u00b9-\u00ba\u00bc-\u00be`,
  String.raw`\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u02c1\u02c6-\u02d1\u02e0-\u02e4\u02ec\u02ee\u0300-\u0374`,
  String.raw`\u0376-\u0377\u037a-\u037d\u037f\u0386\u0388-\u038a\u038c\u038e-\u03a1\u03a3-\u03f5\u03f7-\u0481`,
  String.raw`\u0483-\u052f\u0531-\u0556\u0559\u0560-\u0588\u0591-\u05bd\u05bf\u05c1-\u05c2\u05c4-\u05c5\u05c7`,
  String.raw`\u05d0-\u05ea\u05ef-\u05f2\u0610-\u061a\u0620-\u0669\u066e-\u06d3\u06d5-\u06dc\u06df-\u06e8`,
  String.raw`\u06ea-\u06fc\u06ff\u0710-\u074a\u074d-\u07b1\u07c0-\u07f5\u07fa\u07fd\u0800-\u082d\u0840-\u085b`,
  String.raw`\u0860-\u086a\u0870-\u0887\u0889-\u088f\u0897-\u08e1\u08e3-\u0963\u0966-\u096f\u0971-\u0983`,
  String.raw`\u0985-\u098c\u098f-\u0990\u0993-\u09a8\u09aa-\u09b0\u09b2\u09b6-\u09b9\u09bc-\u09c4`,
  String.raw`\u09c7-\u09c8\u09cb-\u09ce\u09d7\u09dc-\u09dd\u09df-\u09e3\u09e6-\u09f1\u09f4-\u09f9\u09fc\u09fe`,
  String.raw`\u0a01-\u0a03\u0a05-\u0a0a\u0a0f-\u0a10\u0a13-\u0a28\u0a2a-\u0a30\u0a32-\u0a33\u0a35-\u0a36`,
  String.raw`\u0a38-\u0a39\u0a3c\u0a3e-\u0a42\u0a47-\u0a48\u0a4b-\u0a4d\u0a51\u0a59-\u0a5c\u0a5e\u0a66-\u0a75`,
  String.raw`\u0a81-\u0a83\u0a85-\u0a8d\u0a8f-\u0a91\u0a93-\u0aa8\u0aaa-\u0ab0\u0ab2-\u0ab3\u0ab5-\u0ab9`,
  String.raw`\u0abc-\u0ac5\u0ac7-\u0ac9\u0acb-\u0acd\u0ad0\u0ae0-\u0ae3\u0ae6-\u0aef\u0af9-\u0aff`,
  String.raw`\u0b01-\u0b03\u0b05-\u0b0c\u0b0f-\u0b10\u0b13-\u0b28\u0b2a-\u0b30\u0b32-\u0b33\u0b35-\u0b39`,
  String.raw`\u0b3c-\u0b44\u0b47-\u0b48\u0b4b-\u0b4d\u0b55-\u0b57\u0b5c-\u0b5d\u0b5f-\u0b63\u0b66-\u0b6f`,
  String.raw`\u0b71-\u0b77\u0b82-\u0b83\u0b85-\u0b8a\u0b8e-\u0b90\u0b92-\u0b95\u0b99-\u0b9a\u0b9c`,
  String.raw`\u0b9e-\u0b9f\u0ba3-\u0ba4\u0ba8-\u0baa\u0bae-\u0bb9\u0bbe-\u0bc2\u0bc6-\u0bc8\u0bca-\u0bcd`,
  String.raw`\u0bd0\u0bd7\u0be6-\u0bf2\u0c00-\u0c0c\u0c0e-\u0c10\u0c12-\u0c28\u0c2a-\u0c39\u0c3c-\u0c44`,
  String.raw`\u0c46-\u0c48\u0c4a-\u0c4d\u0c55-\u0c56\u0c58-\u0c5a\u0c5c-\u0c5d\u0c60-\u0c63\u0c66-\u0c6f`,
  String.raw`\u0c78-\u0c7e\u0c80-\u0c83\u0c85-\u0c8c\u0c8e-\u0c90\u0c92-\u0ca8\u0caa-\u0cb3\u0cb5-\u0cb9`,
  String.raw`\u0cbc-\u0cc4\u0cc6-\u0cc8\u0cca-\u0ccd\u0cd5-\u0cd6\u0cdc-\u0cde\u0ce0-\u0ce3\u0ce6-\u0cef`,
  String.raw`\u0cf1-\u0cf3\u0d00-\u0d0c\u0d0e-\u0d10\u0d12-\u0d44\u0d46-\u0d48\u0d4a-\u0d4e\u0d54-\u0d63`,
  String.raw`\u0d66-\u0d78\u0d7a-\u0d7f\u0d81-\u0d83\u0d85-\u0d96\u0d9a-\u0db1\u0db3-\u0dbb\u0dbd`,
  String.raw`\u0dc0-\u0dc6\u0dca\u0dcf-\u0dd4\u0dd6\u0dd8-\u0ddf\u0de6-\u0def\u0df2-\u0df3\u0e01-\u0e3a`,
  String.raw`\u0e40-\u0e4e\u0e50-\u0e59\u0e81-\u0e82\u0e84\u0e86-\u0e8a\u0e8c-\u0ea3\u0ea5\u0ea7-\u0ebd`,
  String.raw`\u0ec0-\u0ec4\u0ec6\u0ec8-\u0ece\u0ed0-\u0ed9\u0edc-\u0edf\u0f00\u0f18-\u0f19\u0f20-\u0f33\u0f35`,
  String.raw`\u0f37\u0f39\u0f3e-\u0f47\u0f49-\u0f6c\u0f71-\u0f84\u0f86-\u0f97\u0f99-\u0fbc\u0fc6\u1000-\u1049`,
  String.raw`\u1050-\u109d\u10a0-\u10c5\u10c7\u10cd\u10d0-\u10fa\u10fc-\u1248\u124a-\u124d\u1250-\u1256\u1258`,
  String.raw`\u125a-\u125d\u1260-\u1288\u128a-\u128d\u1290-\u12b0\u12b2-\u12b5\u12b8-\u12be\u12c0`,
  String.raw`\u12c2-\u12c5\u12c8-\u12d6\u12d8-\u1310\u1312-\u1315\u1318-\u135a\u135d-\u135f\u1369-\u137c`,
  String.raw`\u1380-\u138f\u13a0-\u13f5\u13f8-\u13fd\u1401-\u166c\u166f-\u167f\u1681-\u169a\u16a0-\u16ea`,
  String.raw`\u16ee-\u16f8\u1700-\u1715\u171f-\u1734\u1740-\u1753\u1760-\u176c\u176e-\u1770\u1772-\u1773`,
  String.raw`\u1780-\u17d3\u17d7\u17dc-\u17dd\u17e0-\u17e9\u17f0-\u17f9\u180b-\u180d\u180f-\u1819`,
  String.raw`\u1820-\u1878\u1880-\u18aa\u18b0-\u18f5\u1900-\u191e\u1920-\u192b\u1930-\u193b\u1946-\u196d`,
  String.raw`\u1970-\u1974\u1980-\u19ab\u19b0-\u19c9\u19d0-\u19da\u1a00-\u1a1b\u1a20-\u1a5e\u1a60-\u1a7c`,
  String.raw`\u1a7f-\u1a89\u1a90-\u1a99\u1aa7\u1ab0-\u1add\u1ae0-\u1aeb\u1b00-\u1b4c\u1b50-\u1b59`,
  String.raw`\u1b6b-\u1b73\u1b80-\u1bf3\u1c00-\u1c37\u1c40-\u1c49\u1c4d-\u1c7d\u1c80-\u1c8a\u1c90-\u1cba`,
  String.raw`\u1cbd-\u1cbf\u1cd0-\u1cd2\u1cd4-\u1cfa\u1d00-\u1f15\u1f18-\u1f1d\u1f20-\u1f45\u1f48-\u1f4d`,
  String.raw`\u1f50-\u1f57\u1f59\u1f5b\u1f5d\u1f5f-\u1f7d\u1f80-\u1fb4\u1fb6-\u1fbc\u1fbe\u1fc2-\u1fc4`,
  String.raw`\u1fc6-\u1fcc\u1fd0-\u1fd3\u1fd6-\u1fdb\u1fe0-\u1fec\u1ff2-\u1ff4\u1ff6-\u1ffc\u2070-\u2071`,
  String.raw`\u2074-\u2079\u207f-\u2089\u2090-\u209c\u20d0-\u20f0\u2102\u2107\u210a-\u2113\u2115\u2119-\u211d`,
  String.raw`\u2124\u2126\u2128\u212a-\u212d\u212f-\u2139\u213c-\u213f\u2145-\u2149\u214e\u2150-\u2189`,
  String.raw`\u2460-\u249b\u24b6-\u24ff\u2776-\u2793\u2c00-\u2ce4\u2ceb-\u2cf3\u2cfd\u2d00-\u2d25\u2d27\u2d2d`,
  String.raw`\u2d30-\u2d67\u2d6f\u2d7f-\u2d96\u2da0-\u2da6\u2da8-\u2dae\u2db0-\u2db6\u2db8-\u2dbe`,
  String.raw`\u2dc0-\u2dc6\u2dc8-\u2dce\u2dd0-\u2dd6\u2dd8-\u2dde\u2de0-\u2dff\u2e2f\u3005-\u3007`,
  String.raw`\u3021-\u302f\u3031-\u3035\u3038-\u303c\u3041-\u3096\u3099-\u309a\u309d-\u309f\u30a1-\u30fa`,
  String.raw`\u30fc-\u30ff\u3105-\u312f\u3131-\u318e\u3192-\u3195\u31a0-\u31bf\u31f0-\u31ff\u3220-\u3229`,
  String.raw`\u3248-\u324f\u3251-\u325f\u3280-\u3289\u32b1-\u32bf\u3400-\u4dbf\u4e00-\ua48c\ua4d0-\ua4fd`,
  String.raw`\ua500-\ua60c\ua610-\ua62b\ua640-\ua672\ua674-\ua67d\ua67f-\ua6f1\ua717-\ua71f\ua722-\ua788`,
  String.raw`\ua78b-\ua7dc\ua7f1-\ua827\ua82c\ua830-\ua835\ua840-\ua873\ua880-\ua8c5\ua8d0-\ua8d9`,
  String.raw`\ua8e0-\ua8f7\ua8fb\ua8fd-\ua92d\ua930-\ua953\ua960-\ua97c\ua980-\ua9c0\ua9cf-\ua9d9`,
  String.raw`\ua9e0-\ua9fe\uaa00-\uaa36\uaa40-\uaa4d\uaa50-\uaa59\uaa60-\uaa76\uaa7a-\uaac2\uaadb-\uaadd`,
  String.raw`\uaae0-\uaaef\uaaf2-\uaaf6\uab01-\uab06\uab09-\uab0e\uab11-\uab16\uab20-\uab26\uab28-\uab2e`,
  String.raw`\uab30-\uab5a\uab5c-\uab69\uab70-\uabea\uabec-\uabed\uabf0-\uabf9\uac00-\ud7a3\ud7b0-\ud7c6`,
  String.raw`\ud7cb-\ud7fb\uf900-\ufa6d\ufa70-\ufad9\ufb00-\ufb06\ufb13-\ufb17\ufb1d-\ufb28\ufb2a-\ufb36`,
  String.raw`\ufb38-\ufb3c\ufb3e\ufb40-\ufb41\ufb43-\ufb44\ufb46-\ufbb1\ufbd3-\ufd3d\ufd50-\ufd8f`,
  String.raw`\ufd92-\ufdc7\ufdf0-\ufdfb\ufe00-\ufe0f\ufe20-\ufe2f\ufe70-\ufe74\ufe76-\ufefc\uff10-\uff19`,
  String.raw`\uff21-\uff3a\uff41-\uff5a\uff66-\uffbe\uffc2-\uffc7\uffca-\uffcf\uffd2-\uffd7\uffda-\uffdc`,
  String.raw`\u{10000}-\u{1000b}\u{1000d}-\u{10026}\u{10028}-\u{1003a}\u{1003c}-\u{1003d}\u{1003f}-\u{1004d}`,
  String.raw`\u{10050}-\u{1005d}\u{10080}-\u{100fa}\u{10107}-\u{10133}\u{10140}-\u{10178}\u{1018a}-\u{1018b}`,
  String.raw`\u{101fd}\u{10280}-\u{1029c}\u{102a0}-\u{102d0}\u{102e0}-\u{102fb}\u{10300}-\u{10323}`,
  String.raw`\u{1032d}-\u{1034a}\u{10350}-\u{1037a}\u{10380}-\u{1039d}\u{103a0}-\u{103c3}\u{103c8}-\u{103cf}`,
  String.raw`\u{103d1}-\u{103d5}\u{10400}-\u{1049d}\u{104a0}-\u{104a9}\u{104b0}-\u{104d3}\u{104d8}-\u{104fb}`,
  String.raw`\u{10500}-\u{10527}\u{10530}-\u{10563}\u{10570}-\u{1057a}\u{1057c}-\u{1058a}\u{1058c}-\u{10592}`,
  String.raw`\u{10594}-\u{10595}\u{10597}-\u{105a1}\u{105a3}-\u{105b1}\u{105b3}-\u{105b9}\u{105bb}-\u{105bc}`,
  String.raw`\u{105c0}-\u{105f3}\u{10600}-\u{10736}\u{10740}-\u{10755}\u{10760}-\u{10767}\u{10780}-\u{10785}`,
  String.raw`\u{10787}-\u{107b0}\u{107b2}-\u{107ba}\u{10800}-\u{10805}\u{10808}\u{1080a}-\u{10835}`,
  String.raw`\u{10837}-\u{10838}\u{1083c}\u{1083f}-\u{10855}\u{10858}-\u{10876}\u{10879}-\u{1089e}`,
  String.raw`\u{108a7}-\u{108af}\u{108e0}-\u{108f2}\u{108f4}-\u{108f5}\u{108fb}-\u{1091b}\u{10920}-\u{10939}`,
  String.raw`\u{10940}-\u{10959}\u{10980}-\u{109b7}\u{109bc}-\u{109cf}\u{109d2}-\u{10a03}\u{10a05}-\u{10a06}`,
  String.raw`\u{10a0c}-\u{10a13}\u{10a15}-\u{10a17}\u{10a19}-\u{10a35}\u{10a38}-\u{10a3a}\u{10a3f}-\u{10a48}`,
  String.raw`\u{10a60}-\u{10a7e}\u{10a80}-\u{10a9f}\u{10ac0}-\u{10ac7}\u{10ac9}-\u{10ae6}\u{10aeb}-\u{10aef}`,
  String.raw`\u{10b00}-\u{10b35}\u{10b40}-\u{10b55}\u{10b58}-\u{10b72}\u{10b78}-\u{10b91}\u{10ba9}-\u{10baf}`,
  String.raw`\u{10c00}-\u{10c48}\u{10c80}-\u{10cb2}\u{10cc0}-\u{10cf2}\u{10cfa}-\u{10d27}\u{10d30}-\u{10d39}`,
  String.raw`\u{10d40}-\u{10d65}\u{10d69}-\u{10d6d}\u{10d6f}-\u{10d85}\u{10e60}-\u{10e7e}\u{10e80}-\u{10ea9}`,
  String.raw`\u{10eab}-\u{10eac}\u{10eb0}-\u{10eb1}\u{10ec2}-\u{10ec7}\u{10efa}-\u{10f27}\u{10f30}-\u{10f54}`,
  String.raw`\u{10f70}-\u{10f85}\u{10fb0}-\u{10fcb}\u{10fe0}-\u{10ff6}\u{11000}-\u{11046}\u{11052}-\u{11075}`,
  String.raw`\u{1107f}-\u{110ba}\u{110c2}\u{110d0}-\u{110e8}\u{110f0}-\u{110f9}\u{11100}-\u{11134}`,
  String.raw`\u{11136}-\u{1113f}\u{11144}-\u{11147}\u{11150}-\u{11173}\u{11176}\u{11180}-\u{111c4}`,
  String.raw`\u{111c9}-\u{111cc}\u{111ce}-\u{111da}\u{111dc}\u{111e1}-\u{111f4}\u{11200}-\u{11211}`,
  String.raw`\u{11213}-\u{11237}\u{1123e}-\u{11241}\u{11280}-\u{11286}\u{11288}\u{1128a}-\u{1128d}`,
  String.raw`\u{1128f}-\u{1129d}\u{1129f}-\u{112a8}\u{112b0}-\u{112ea}\u{112f0}-\u{112f9}\u{11300}-\u{11303}`,
  String.raw`\u{11305}-\u{1130c}\u{1130f}-\u{11310}\u{11313}-\u{11328}\u{1132a}-\u{11330}\u{11332}-\u{11333}`,
  String.raw`\u{11335}-\u{11339}\u{1133b}-\u{11344}\u{11347}-\u{11348}\u{1134b}-\u{1134d}\u{11350}\u{11357}`,
  String.raw`\u{1135d}-\u{11363}\u{11366}-\u{1136c}\u{11370}-\u{11374}\u{11380}-\u{11389}\u{1138b}\u{1138e}`,
  String.raw`\u{11390}-\u{113b5}\u{113b7}-\u{113c0}\u{113c2}\u{113c5}\u{113c7}-\u{113ca}\u{113cc}-\u{113d3}`,
  String.raw`\u{113e1}-\u{113e2}\u{11400}-\u{1144a}\u{11450}-\u{11459}\u{1145e}-\u{11461}\u{11480}-\u{114c5}`,
  String.raw`\u{114c7}\u{114d0}-\u{114d9}\u{11580}-\u{115b5}\u{115b8}-\u{115c0}\u{115d8}-\u{115dd}`,
  String.raw`\u{11600}-\u{11640}\u{11644}\u{11650}-\u{11659}\u{11680}-\u{116b8}\u{116c0}-\u{116c9}`,
  String.raw`\u{116d0}-\u{116e3}\u{11700}-\u{1171a}\u{1171d}-\u{1172b}\u{11730}-\u{1173b}\u{11740}-\u{11746}`,
  String.raw`\u{11800}-\u{1183a}\u{118a0}-\u{118f2}\u{118ff}-\u{11906}\u{11909}\u{1190c}-\u{11913}`,
  String.raw`\u{11915}-\u{11916}\u{11918}-\u{11935}\u{11937}-\u{11938}\u{1193b}-\u{11943}\u{11950}-\u{11959}`,
  String.raw`\u{119a0}-\u{119a7}\u{119aa}-\u{119d7}\u{119da}-\u{119e1}\u{119e3}-\u{119e4}\u{11a00}-\u{11a3e}`,
  String.raw`\u{11a47}\u{11a50}-\u{11a99}\u{11a9d}\u{11ab0}-\u{11af8}\u{11b60}-\u{11b67}\u{11bc0}-\u{11be0}`,
  String.raw`\u{11bf0}-\u{11bf9}\u{11c00}-\u{11c08}\u{11c0a}-\u{11c36}\u{11c38}-\u{11c40}\u{11c50}-\u{11c6c}`,
  String.raw`\u{11c72}-\u{11c8f}\u{11c92}-\u{11ca7}\u{11ca9}-\u{11cb6}\u{11d00}-\u{11d06}\u{11d08}-\u{11d09}`,
  String.raw`\u{11d0b}-\u{11d36}\u{11d3a}\u{11d3c}-\u{11d3d}\u{11d3f}-\u{11d47}\u{11d50}-\u{11d59}`,
  String.raw`\u{11d60}-\u{11d65}\u{11d67}-\u{11d68}\u{11d6a}-\u{11d8e}\u{11d90}-\u{11d91}\u{11d93}-\u{11d98}`,
  String.raw`\u{11da0}-\u{11da9}\u{11db0}-\u{11ddb}\u{11de0}-\u{11de9}\u{11ee0}-\u{11ef6}\u{11f00}-\u{11f10}`,
  String.raw`\u{11f12}-\u{11f3a}\u{11f3e}-\u{11f42}\u{11f50}-\u{11f5a}\u{11fb0}\u{11fc0}-\u{11fd4}`,
  String.raw`\u{12000}-\u{12399}\u{12400}-\u{1246e}\u{12480}-\u{12543}\u{12f90}-\u{12ff0}\u{13000}-\u{1342f}`,
  String.raw`\u{13440}-\u{13455}\u{13460}-\u{143fa}\u{14400}-\u{14646}\u{16100}-\u{16139}\u{16800}-\u{16a38}`,
  String.raw`\u{16a40}-\u{16a5e}\u{16a60}-\u{16a69}\u{16a70}-\u{16abe}\u{16ac0}-\u{16ac9}\u{16ad0}-\u{16aed}`,
  String.raw`\u{16af0}-\u{16af4}\u{16b00}-\u{16b36}\u{16b40}-\u{16b43}\u{16b50}-\u{16b59}\u{16b5b}-\u{16b61}`,
  String.raw`\u{16b63}-\u{16b77}\u{16b7d}-\u{16b8f}\u{16d40}-\u{16d6c}\u{16d70}-\u{16d79}\u{16e40}-\u{16e96}`,
  String.raw`\u{16ea0}-\u{16eb8}\u{16ebb}-\u{16ed3}\u{16f00}-\u{16f4a}\u{16f4f}-\u{16f87}\u{16f8f}-\u{16f9f}`,
  String.raw`\u{16fe0}-\u{16fe1}\u{16fe3}-\u{16fe4}\u{16ff0}-\u{16ff6}\u{17000}-\u{18cd5}\u{18cff}-\u{18d1e}`,
  String.raw`\u{18d80}-\u{18df2}\u{1aff0}-\u{1aff3}\u{1aff5}-\u{1affb}\u{1affd}-\u{1affe}\u{1b000}-\u{1b122}`,
  String.raw`\u{1b132}\u{1b150}-\u{1b152}\u{1b155}\u{1b164}-\u{1b167}\u{1b170}-\u{1b2fb}\u{1bc00}-\u{1bc6a}`,
  String.raw`\u{1bc70}-\u{1bc7c}\u{1bc80}-\u{1bc88}\u{1bc90}-\u{1bc99}\u{1bc9d}-\u{1bc9e}\u{1ccf0}-\u{1ccf9}`,
  String.raw`\u{1cf00}-\u{1cf2d}\u{1cf30}-\u{1cf46}\u{1d165}-\u{1d169}\u{1d16d}-\u{1d172}\u{1d17b}-\u{1d182}`,
  String.raw`\u{1d185}-\u{1d18b}\u{1d1aa}-\u{1d1ad}\u{1d242}-\u{1d244}\u{1d2c0}-\u{1d2d3}\u{1d2e0}-\u{1d2f3}`,
  String.raw`\u{1d360}-\u{1d378}\u{1d400}-\u{1d454}\u{1d456}-\u{1d49c}\u{1d49e}-\u{1d49f}\u{1d4a2}`,
  String.raw`\u{1d4a5}-\u{1d4a6}\u{1d4a9}-\u{1d4ac}\u{1d4ae}-\u{1d4b9}\u{1d4bb}\u{1d4bd}-\u{1d4c3}`,
  String.raw`\u{1d4c5}-\u{1d505}\u{1d507}-\u{1d50a}\u{1d50d}-\u{1d514}\u{1d516}-\u{1d51c}\u{1d51e}-\u{1d539}`,
  String.raw`\u{1d53b}-\u{1d53e}\u{1d540}-\u{1d544}\u{1d546}\u{1d54a}-\u{1d550}\u{1d552}-\u{1d6a5}`,
  String.raw`\u{1d6a8}-\u{1d6c0}\u{1d6c2}-\u{1d6da}\u{1d6dc}-\u{1d6fa}\u{1d6fc}-\u{1d714}\u{1d716}-\u{1d734}`,
  String.raw`\u{1d736}-\u{1d74e}\u{1d750}-\u{1d76e}\u{1d770}-\u{1d788}\u{1d78a}-\u{1d7a8}\u{1d7aa}-\u{1d7c2}`,
  String.raw`\u{1d7c4}-\u{1d7cb}\u{1d7ce}-\u{1d7ff}\u{1da00}-\u{1da36}\u{1da3b}-\u{1da6c}\u{1da75}\u{1da84}`,
  String.raw`\u{1da9b}-\u{1da9f}\u{1daa1}-\u{1daaf}\u{1df00}-\u{1df1e}\u{1df25}-\u{1df2a}\u{1e000}-\u{1e006}`,
  String.raw`\u{1e008}-\u{1e018}\u{1e01b}-\u{1e021}\u{1e023}-\u{1e024}\u{1e026}-\u{1e02a}\u{1e030}-\u{1e06d}`,
  String.raw`\u{1e08f}\u{1e100}-\u{1e12c}\u{1e130}-\u{1e13d}\u{1e140}-\u{1e149}\u{1e14e}\u{1e290}-\u{1e2ae}`,
  String.raw`\u{1e2c0}-\u{1e2f9}\u{1e4d0}-\u{1e4f9}\u{1e5d0}-\u{1e5fa}\u{1e6c0}-\u{1e6de}\u{1e6e0}-\u{1e6f5}`,
  String.raw`\u{1e6fe}-\u{1e6ff}\u{1e7e0}-\u{1e7e6}\u{1e7e8}-\u{1e7eb}\u{1e7ed}-\u{1e7ee}\u{1e7f0}-\u{1e7fe}`,
  String.raw`\u{1e800}-\u{1e8c4}\u{1e8c7}-\u{1e8d6}\u{1e900}-\u{1e94b}\u{1e950}-\u{1e959}\u{1ec71}-\u{1ecab}`,
  String.raw`\u{1ecad}-\u{1ecaf}\u{1ecb1}-\u{1ecb4}\u{1ed01}-\u{1ed2d}\u{1ed2f}-\u{1ed3d}\u{1ee00}-\u{1ee03}`,
  String.raw`\u{1ee05}-\u{1ee1f}\u{1ee21}-\u{1ee22}\u{1ee24}\u{1ee27}\u{1ee29}-\u{1ee32}\u{1ee34}-\u{1ee37}`,
  String.raw`\u{1ee39}\u{1ee3b}\u{1ee42}\u{1ee47}\u{1ee49}\u{1ee4b}\u{1ee4d}-\u{1ee4f}\u{1ee51}-\u{1ee52}`,
  String.raw`\u{1ee54}\u{1ee57}\u{1ee59}\u{1ee5b}\u{1ee5d}\u{1ee5f}\u{1ee61}-\u{1ee62}\u{1ee64}`,
  String.raw`\u{1ee67}-\u{1ee6a}\u{1ee6c}-\u{1ee72}\u{1ee74}-\u{1ee77}\u{1ee79}-\u{1ee7c}\u{1ee7e}`,
  String.raw`\u{1ee80}-\u{1ee89}\u{1ee8b}-\u{1ee9b}\u{1eea1}-\u{1eea3}\u{1eea5}-\u{1eea9}\u{1eeab}-\u{1eebb}`,
  String.raw`\u{1f100}-\u{1f10c}\u{1f130}-\u{1f149}\u{1f150}-\u{1f169}\u{1f170}-\u{1f189}\u{1fbf0}-\u{1fbf9}`,
  String.raw`\u{20000}-\u{2a6df}\u{2a700}-\u{2b81d}\u{2b820}-\u{2cead}\u{2ceb0}-\u{2ebe0}\u{2ebf0}-\u{2ee5d}`,
  String.raw`\u{2f800}-\u{2fa1d}\u{30000}-\u{3134a}\u{31350}-\u{33479}\u{e0100}-\u{e01ef}`,
].join('')+']+', 'u');
