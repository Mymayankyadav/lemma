import { parseSearchAnswer, type SearchAnswer } from './answers';
import { civilDay } from './dates';
import { parseMoneyIntent } from './moneyIntent';
import { maskMoney } from '../money/format';
import type { SearchProviderContext, SearchScope } from './types';

export interface SearchIntent extends SearchProviderContext {
  answer?: SearchAnswer;
  prefix?: string;
}

const scopes = new Map<string, SearchScope>([
  ['all', 'all'], ['study','study'], ['life','life'], ['web', 'web'], ['lemma', 'lemma'], ['money', 'money'], ['browser', 'browser'], ['tabs', 'tabs'], ['ask', 'ask'],
]);
// OS-L39: a bare host needs a dotted name with a letter in its suffix.
const bareHostname = /^(?:[\p{L}\p{N}](?:[\p{L}\p{M}\p{N}-]*[\p{L}\p{M}\p{N}])?\.)+\p{L}(?:[\p{L}\p{M}\p{N}-]*[\p{L}\p{M}\p{N}])?\.?$/u;

export function searchAddress(query: string): string | undefined {
  const text = query.trim();
  const absolute = /^https?:\/\/[^/\\\s]/i.test(text);
  if (!absolute && !bareHostname.test(text)) return undefined;
  try {
    return new URL(absolute ? text : `https://${text}`).href;
  } catch {
    return undefined;
  }
}

// This privacy check is independent of the Money flag, app lock, snapshot, and choice of scope.
// A Money question can be incomplete or unsupported without becoming a network search.
export function looksLikeMoneyQuery(query: string): boolean {
  return maskMoney(query) !== query
    || /[₹$€£]|\b(?:inr|rs\.?)\s*\d|\b\d[\d,.]*\s*(?:rupees?|inr|lakh|crore)\b/i.test(query)
    || /^\/log(?:\s|$)/i.test(query)
    || /^(?:(?:how much(?: money)?|what(?:'s| is| are| were)|show(?: me)?|when (?:is|was|did)|where did)\s+)?(?:(?:did|do|can|should|have)\s+i\s+)?(?:(?:i|my|the|our|total)\s+)*(?:money|finances?|spend(?:ing)?|spent|earn(?:ed|ings)?|income|expense[s]?|budget[s]?|payee[s]?|bill[s]?|balances?|transactions?|safe[- ]to[- ]spend|available funds|next (?:bills?|dues?|payments?)|upcoming (?:bills?|dues?|payments?)|last (?:payments?|transactions?)|paid|payment[s]?)\b/i.test(query)
    || /\b(?:afford|safe[- ]to[- ]spend|account balance|credit card dues?|bills? (?:are |is )?due|how much .{0,40}\b(?:spend|spent|paid|earn|earned|received))\b/i.test(query);
}

export function parseSearchIntent(raw: string, scope: SearchScope = 'all', now = new Date()): SearchIntent {
  let query = raw.trim();
  const prefix = /^@([a-z]+)(?:\s+|$)/i.exec(query);
  const requestedScope = prefix && scopes.get(prefix[1].toLowerCase());
  if (requestedScope) {
    scope = requestedScope;
    query = query.slice(prefix[0].length).trim();
  }
  const url = searchAddress(query);
  // A complete OS-L39 address is a navigation intent, including financial host
  // names and currency symbols in paths. Explicit Money scope remains private.
  // The answer grammar is also a privacy boundary. Every supported financial
  // phrase stays local even when the Money flag is off or the snapshot is locked.
  const context = { query, scope, privateMoney: scope === 'money' || (!url && (looksLikeMoneyQuery(query) || parseMoneyIntent(query, civilDay(now)) !== null)),
    ...(requestedScope && prefix ? { prefix: prefix[1].toLowerCase() } : {}) };
  if (!query) return { ...context, kind: 'empty' };
  if (/^\/[a-z]*(?:\s|$)/i.test(query) || /^\/[a-z]+[\w-]*\b/i.test(query)) return { ...context, kind: 'command' };
  if (url && !context.privateMoney) return { ...context, kind: 'url', url };
  const answer = parseSearchAnswer(query, now);
  if (answer && (scope === 'money' ? !looksLikeMoneyQuery(query) : !context.privateMoney)) return { ...context, kind: 'math', answer };
  return { ...context, kind: context.privateMoney ? 'money' : 'text' };
}
