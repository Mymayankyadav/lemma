import {QUICK_CAPTURE_TEXT_LIMIT} from '../../data/quick-captures/model';
import {CARD_FRONT_LIMIT, CARD_BACK_LIMIT} from '../reader/ask/model';

const TITLE_LIMIT = 160;
const SOURCE_LIMIT = 2048;

// Slice at a Unicode boundary, even when the quick-note adapter counts UTF-16 units.
function bounded(text: string, limit: number, utf16 = false) {
  let end = 0, length = 0;
  for (const char of text) {
    length += utf16 ? char.length : 1;
    if (length > limit) break;
    end += char.length;
  }
  return text.slice(0, end);
}

function citation(params: URLSearchParams, notices: string[]) {
  const title = params.get('title')?.trim() ?? '';
  const name = bounded(title, TITLE_LIMIT);
  if (title !== name) notices.push('The page title was shortened.');
  const raw = params.get('source') ?? '';
  let source = '';
  if (raw) {
    try {
      if (raw.length <= SOURCE_LIMIT && /^https?:\/\//i.test(raw) && !/[\s\\]/u.test(raw)) {
        const parsed = new URL(raw);
        if (parsed.hostname && (parsed.protocol === 'http:' || parsed.protocol === 'https:')) source = raw;
      }
    } catch { /* An invalid source never enters the draft. */ }
    if (!source) notices.push('The source was omitted. Use an absolute HTTP or HTTPS URL of up to 2,048 characters.');
  }
  return [name && 'Page: ' + name, source && 'Source: ' + source].filter(Boolean).join('\n');
}

function withCitation(text: string, attribution: string, limit: number, utf16: boolean, notices: string[]) {
  const suffix = attribution ? '\n\n' + attribution : '';
  const space = limit - (utf16 ? suffix.length : Array.from(suffix).length);
  const body = bounded(text, space, utf16);
  if (body !== text) notices.push('The captured text was shortened to fit.');
  return body ? body + suffix : attribution;
}

export function cardCaptureDraft(params: URLSearchParams) {
  if (params.get('new') !== '1') return undefined;
  const notices: string[] = [];
  const text = params.get('front') ?? '';
  const front = bounded(text, CARD_FRONT_LIMIT);
  if (front !== text) notices.push('The card front was shortened to fit.');
  const back = withCitation(params.get('back') ?? '', citation(params, notices), CARD_BACK_LIMIT, false, notices);
  return {front, back, notice: notices.join(' ')};
}

export function quoteCaptureDraft(params: URLSearchParams) {
  const notices: string[] = [];
  const body = withCitation(params.get('text') ?? '', citation(params, notices), QUICK_CAPTURE_TEXT_LIMIT, true, notices);
  return {body, notice: notices.join(' ')};
}
