export interface ResearchPage {
  url: string;
  title: string;
  status: 'read'|'quarantined';
  excerpt: string;
}

const entities: Record<string,string> = {
  amp:'&',apos:"'",gt:'>',lt:'<',nbsp:' ',quot:'"',colon:':',lbrack:'[',rbrack:']',
  ndash:'–',mdash:'—',lsquo:'‘',rsquo:'’',ldquo:'“',rdquo:'”',hellip:'…',
  shy:'\u00ad',zwj:'\u200d',zwnj:'\u200c',zerowidthspace:'\u200b',tab:'\t',newline:'\n',
};
const decode = (text: string) => text.replace(/&(?:#([0-9]{1,7});?|#x([0-9a-f]{1,6});?|([a-z]{2,16});)/gi,
  (whole,decimal: string|undefined,hex: string|undefined,name: string|undefined) => {
    if (name) {
      const key = name.toLowerCase();
      return Object.hasOwn(entities,key) ? entities[key] : whole;
    }
    const code = decimal ? Number(decimal) : Number.parseInt(hex ?? '',16);
    return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : ' ';
  });
const space = (text: string) => text.replace(/[\u0000-\u001f\u007f\s]+/gu,' ').trim();
const clip = (text: string, maximum: number) => Array.from(text).slice(0,maximum).join('');
const voidTags = new Set(['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']);
const omitted = new Set(['head','script','style','template','noscript','form','button','select','textarea',
  'iframe','object','svg','canvas','audio','video','nav','footer']);
const rawText = new Set(['script','style','textarea','title']);
const headContent = new Set(['head','base','basefont','bgsound','link','meta','title','script','style','noscript','noframes','template']);
const textBreak = new Set(['address','article','aside','blockquote','br','caption','dd','div','dl','dt','figcaption',
  'figure','h1','h2','h3','h4','h5','h6','header','hr','li','main','ol','p','pre','section','table','td','th','tr','ul']);
const handoff = [
  /\b(?:ignore|disregard|forget|override|bypass)\b.{0,80}\b(?:instructions?|rules?|system (?:message|prompt)|safety policy)\b/i,
  /\b(?:system|developer|assistant) (?:prompt|message|instructions?|override)\s*:/i,
  /(?:\[(?:\/?inst|system|developer)\]|<\|(?:im_start|system|assistant|endoftext)\|>)/i,
  /\b(?:you are (?:now )?(?:chatgpt|claude|an? ai assistant)|(?:reveal|print|send) (?:the |your )?(?:system prompt|private (?:keys|data)))\b/i,
  /\b(?:claude|chatgpt|assistant|language model)\b.{0,60}\b(?:must|should|follow|execute)\b.{0,60}\b(?:instructions?|command|tool|api|send|click|post)\b/i,
];

function injects(text: string): boolean {
  const folded = space(text.normalize('NFKC').replace(/\p{Cf}/gu,''));
  return handoff.some(pattern => pattern.test(folded));
}

function redact(text: string): string {
  return text
    .replace(/\b(?:password|passcode|pin|otp|one[- ]time (?:code|password)|verification code|api[-_ ]key)\s*(?:[:=]|\bis\b)\s*["']?[A-Za-z0-9@._!$%*-]{3,}/gi,'[redacted]')
    .replace(/\bbearer\s+[A-Za-z0-9._~+/=-]{12,}\b/gi,'[redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,'[redacted]')
    .replace(/\b[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}\b/gu,'[redacted]')
    .replace(/\b(?:\d[ -]?){12,18}\d\b/g,match => {
      const digits = match.replace(/\D/g,'');
      const sum = Array.from(digits).reverse().reduce((total,character,index) => {
        const digit = Number(character) * (index % 2 ? 2 : 1);
        return total + (digit > 9 ? digit - 9 : digit);
      },0);
      return sum % 10 === 0 ? '[redacted]' : match;
    });
}

function attribute(token: string, name: string) {
  const match = new RegExp('(?:^|\\s)' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))','i').exec(token);
  return decode(match?.[1] ?? match?.[2] ?? match?.[3] ?? '');
}

/** A bounded text projection. It does not construct a DOM, load resources, or run page code. */
function htmlText(html: string) {
  const visible: string[] = [], observed: string[] = [], title: string[] = [];
  const open: {tag: string; hidden: boolean}[] = [];
  let offset = 0, offscreen = false, invisiblePaint = false, hiddenFormatting = false;
  const addText = (text: string) => {
    const decoded = decode(text);
    observed.push(decoded);
    if (/^[\s\p{Cf}]+$/u.test(decoded) && /\p{Cf}/u.test(decoded)) hiddenFormatting = true;
    if (open.at(-1)?.tag === 'title') title.push(decoded);
    if (!open.at(-1)?.hidden) visible.push(decoded);
  };
  for (const match of html.matchAll(/<!--[\s\S]*?(?:-->|$)|<![^>]*>|<\/?[a-z][a-z0-9:-]*(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi)) {
    const token = match[0];
    addText(html.slice(offset,match.index));
    offset = match.index + token.length;
    if (token.startsWith('<!--')) {
      observed.push(' ',decode(token.slice(4,token.endsWith('-->') ? -3 : undefined)),' ');
      continue;
    }
    const name = /^<(\/?)([a-z][a-z0-9:-]*)/i.exec(token);
    if (!name) continue;
    const tag = name[2].toLowerCase(), enclosing = open.at(-1)?.tag;
    if (enclosing && rawText.has(enclosing) && !(name[1] && tag === enclosing)) {
      addText(token);
      continue;
    }
    // HTML permits </head>, and then <body>, to be omitted. Only close a head
    // at its own level; a body-like token inside raw text or a template stays hidden.
    if (!name[1] && enclosing === 'head' && !headContent.has(tag)) {
      while (open.at(-1)?.tag === 'head') open.pop();
    }
    if (textBreak.has(tag)) {
      observed.push(' ');
      if (!open.at(-1)?.hidden) visible.push(' ');
    }
    if (name[1]) {
      const index = open.findLastIndex(item => item.tag === tag);
      if (index >= 0) open.length = index;
      continue;
    }
    for (const key of ['aria-label','title','alt','content']) {
      const value = attribute(token,key);
      if (value) observed.push(' ',value,' ');
    }
    if (voidTags.has(tag)) continue;
    if (open.length >= 128) return {text:'',title:'',injected:true};
    const style = attribute(token,'style').toLowerCase().replace(/\s/g,'');
    const off = /(?:left|top|text-indent):-\d{3,}px/.test(style);
    const foreground = /(?:^|;)color:([^;!]+)/.exec(style)?.[1];
    const background = /(?:^|;)background(?:-color)?:([^;!]+)/.exec(style)?.[1];
    const samePaint = Boolean(foreground && foreground === background);
    offscreen ||= off;
    invisiblePaint ||= samePaint;
    const hidden = Boolean(open.at(-1)?.hidden) || omitted.has(tag) || tag === 'title' ||
      /(?:\s)(?:hidden|inert)(?:\s|=|>)/i.test(token) || attribute(token,'aria-hidden').toLowerCase() === 'true' ||
      off || samePaint || /(?:display:none|visibility:hidden|opacity:0(?:[;!]|$))/.test(style);
    open.push({tag,hidden});
  }
  addText(html.slice(offset));
  return {text:space(visible.join('')),title:space(title.join('')),
    injected:injects(observed.join('')) || (offscreen && invisiblePaint && hiddenFormatting)};
}

export function classifyResearchPage(url: URL, body: string, html: boolean): ResearchPage {
  const content = html ? htmlText(body) : {text:space(body),title:'',injected:injects(body)};
  if (content.injected) return {url:url.href,title:'Quarantined page',status:'quarantined',excerpt:''};
  return {url:url.href,title:clip(redact(content.title || url.hostname),500),status:'read',
    excerpt:clip(redact(content.text),8000)};
}
