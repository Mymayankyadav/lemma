import { parseMoneyCapture } from '../../data/money/capture';
import type { Category, EvaluateRequest } from '../../data/money/contract';
import { civilDate } from '../../data/money/value';
import { shiftMoneyDay } from './forms';

type DecisionKind = EvaluateRequest['kind'];
const purchaseOpening = /^(?:(?:should|could|can|do)\s+i\s+(?:buy|get|afford|order|need)\s+(?:to\s+)?|is\s+it\s+worth\s+(?:buying|ordering)\s+|(?:buy|order)\s+)/i;
const travelWords = /\b(?:cab|taxi|train|metro|bus|rickshaw|route|commute|travel|trip)\b/i;
const mealWords = /\b(?:meal|breakfast|lunch|dinner|cook|takeout|delivery|eat|restaurant)\b/i;
const weekday = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export function detectDecisionKind(question: string): DecisionKind {
  if (purchaseOpening.test(question) && !/\bor\b/i.test(question)) return 'purchase';
  if (travelWords.test(question)) return 'transport';
  return mealWords.test(question) ? 'meal' : 'purchase';
}

function questionDate(question: string, today: string) {
  const iso = /\b\d{4}-\d{2}-\d{2}\b/.exec(question)?.[0];
  if (iso) { try { return civilDate(iso); } catch { return ''; } }
  if (/\btomorrow\b/i.test(question)) return shiftMoneyDay(today, 1);
  if (/\byesterday\b/i.test(question)) return shiftMoneyDay(today, -1);
  if (/\btoday\b/i.test(question)) return today;
  const name = /\b(?:on|by)\s+(sun(?:day)?|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?)\b/i.exec(question)?.[1];
  if (!name) return '';
  const day = new Date(`${today}T12:00:00Z`).getUTCDay();
  return shiftMoneyDay(today, (weekday.indexOf(name.slice(0, 3).toLowerCase()) - day + 7) % 7);
}

function questionTime(question: string, marker: RegExp) {
  const time = marker.exec(question);
  if (!time) return '';
  let hour = Number(time[1]);
  const period = time[3]?.toLowerCase();
  if (period === 'am' || period === 'pm') {
    if (hour < 1 || hour > 12) return '';
    hour = hour % 12 + (period === 'pm' ? 12 : 0);
  }
  return hour < 24 && Number(time[2]) < 60 ? `${String(hour).padStart(2, '0')}:${time[2]}` : '';
}

export function readDecisionQuestion(question: string, kind: DecisionKind, categories: Category[], today: string) {
  const parsed = parseMoneyCapture(question, [], categories, today);
  const neededOn = questionDate(question, today);
  const title = parsed.noteText.replace(purchaseOpening, '').replace(/^(?:a|an)\s+/i, '')
    .replace(/\s+(?:(?:on|by)\s+)?(?:today|tomorrow|yesterday|sun(?:day)?|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|\d{4}-\d{2}-\d{2})(?=\s*(?:[?!.,]|$))/i, '')
    .replace(/\s+(?:for|at|from|on)\s*$/i, '').replace(/^[\s,]+|[\s,.?!]+$/g, '');
  const merchant = /^(.*?)\s*(?:,\s*|\s+(?:at|on|from)\s+)([^,]+)$/i.exec(title);
  const item = kind === 'purchase' ? (merchant?.[1]?.trim() || title) : question.replace(/[?!]+$/, '').trim();
  const category = kind === 'purchase' ? parseMoneyCapture(item, [], categories, today).categoryId : null;
  return {
    kind, title: item, store: kind === 'purchase' ? merchant?.[2].trim() ?? '' : '', categoryId: category ?? '',
    amount: parsed.amountMinor === null ? '' : String(Math.abs(parsed.amountMinor) / 100),
    ambiguousPrice: parsed.warnings.some(warning => warning.startsWith('More than one amount')),
    neededOn: kind === 'transport' ? (neededOn && neededOn >= today ? neededOn : today) : neededOn,
    departure: questionTime(question, /\b(?:leave|depart(?:ure)?)\s+(?:at\s+)?(\d{1,2}):(\d{2})\s*(am|pm)?/i),
    arrival: questionTime(question, /\b(?:arrive\s+(?:at\s+|by\s+)?|by\s+)(\d{1,2}):(\d{2})\s*(am|pm)?/i),
    minutesAvailable: /\b(?:have|within)\s+(\d{1,4})\s*(?:minutes?|mins?)\b/i.exec(question)?.[1] ?? '',
  };
}
