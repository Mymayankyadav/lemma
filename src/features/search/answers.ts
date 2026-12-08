import { real } from '../../reader/figures/complex';
import { compileExpression, EXPRESSION_LIMITS } from '../../reader/figures/expression';
import { civilDay, civilInstant, DAY_MS, formatCivilDay, readCivilDay, shiftDay } from './dates';

export interface SearchAnswer {
  title: string;
  subtitle?: string;
  date?: string;
}

const unitGroups = [
  [['m', 1, 'metre meter metres meters'], ['km', 1000, 'kilometre kilometer kilometres kilometers'],
    ['cm', .01, 'centimetre centimeter centimetres centimeters'], ['mm', .001, 'millimetre millimeter millimetres millimeters'],
    ['mi', 1609.344, 'mile miles'], ['yd', .9144, 'yard yards'], ['ft', .3048, 'foot feet'], ['in', .0254, 'inch inches']],
  [['g', 1, 'gram grams'], ['mg', .001, 'milligram milligrams'], ['kg', 1000, 'kilogram kilograms'],
    ['lb', 453.59237, 'pound pounds lbs'], ['oz', 28.349523125, 'ounce ounces']],
  [['L', 1, 'litre liter litres liters'], ['mL', .001, 'millilitre milliliter millilitres milliliters'],
    ['gal', 3.785411784, 'gallon gallons'], ['fl oz', .0295735295625, ''],
    ['cup', .2365882365, 'cups']],
  [['s', 1, 'sec secs second seconds'], ['min', 60, 'mins minute minutes'], ['h', 3600, 'hr hrs hour hours'],
    ['d', 86400, 'day days'], ['wk', 604800, 'week weeks'], ['ms', .001, 'millisecond milliseconds']],
] as const;

const units = new Map(unitGroups.flatMap((group, dimension) => group.flatMap(([symbol, factor, aliases]) =>
  [symbol, ...aliases.split(' ').filter(Boolean)].map(alias => [alias.toLowerCase(), { symbol, factor, dimension }] as const))));
units.set('fluid ounce', units.get('fl oz')!);
units.set('fluid ounces', units.get('fl oz')!);
const temperatures = new Map([['c', 'C'], ['celsius', 'C'], ['f', 'F'], ['fahrenheit', 'F'], ['k', 'K'], ['kelvin', 'K']]);
const numberPattern = '[+−-]?(?:\\d+(?:[.,]\\d+)*|\\.\\d+)';
const conversion = new RegExp(`^(${numberPattern})\\s*([a-z°]+(?:\\s+[a-z]+)*?)\\s+(?:to|in|as|into)\\s+([a-z°]+(?:\\s+[a-z]+)*)$`, 'i');
const durationTerm = new RegExp(`(${numberPattern})\\s*([a-z]+)`, 'igy');
const displayNumber = new Intl.NumberFormat('en', { maximumFractionDigits: 10 });
const conversionNumber = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });
const scientific = new Intl.NumberFormat('en', { notation: 'scientific', maximumSignificantDigits: 12 });

function resultNumber(value: number, format: Intl.NumberFormat = displayNumber) {
  return value !== 0 && (Math.abs(value) >= 1e15 || Math.abs(value) < 1e-8)
    ? scientific.format(value) : format.format(value);
}

function readNumber(text: string): number {
  // Reject misplaced separators and accept regular and Indian groups of thousands.
  if (text.includes(',') && !/^[+−-]?(?:\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d+)?$/.test(text)) return NaN;
  return Number(text.replaceAll(',', '').replace('−', '-'));
}

function temperatureAnswer(value: number, from: string, to: string): SearchAnswer | null {
  const source = temperatures.get(from.replace(/^°\s*/, ''));
  const target = temperatures.get(to.replace(/^°\s*/, ''));
  if (!source || !target) return null;
  const celsius = source === 'F' ? (value - 32) * 5 / 9 : source === 'K' ? value - 273.15 : value;
  if (celsius < -273.15) return null;
  const result = target === 'F' ? celsius * 9 / 5 + 32 : target === 'K' ? celsius + 273.15 : celsius;
  return { title: `${resultNumber(result, conversionNumber)} ${target === 'K' ? 'K' : '°' + target}` };
}

function unitAnswer(text: string): SearchAnswer | null {
  const simple = conversion.exec(text);
  if (simple) {
    const value = readNumber(simple[1]);
    if (!Number.isFinite(value)) return null;
    const from = simple[2].toLowerCase();
    const to = simple[3].toLowerCase();
    const source = units.get(from), target = units.get(to);
    if (source && target && source.dimension === target.dimension) {
      const result = value * source.factor / target.factor;
      return Number.isFinite(result) ? { title: `${resultNumber(result, conversionNumber)} ${target.symbol}` } : null;
    }
    const temperature = temperatureAnswer(value, from, to);
    if (temperature) return temperature;
  }
  // A compound duration can be written as “1h 20min in minutes”.
  const compound = /^(.*\d.*)\s+(?:to|in|as|into)\s+([a-z]+)$/i.exec(text);
  const target = compound && units.get(compound[2].toLowerCase());
  if (!compound || !target || target.dimension !== 3) return null;
  let input = compound[1].trim();
  let seconds = 0;
  let count = 0;
  while (input) {
    durationTerm.lastIndex = 0;
    const term = durationTerm.exec(input);
    const unit = term && units.get(term[2].toLowerCase());
    if (!term || !unit || unit.dimension !== 3) return null;
    seconds += readNumber(term[1]) * unit.factor;
    input = input.slice(term[0].length).replace(/^(?:\s*,?\s+and\s+|\s*,\s*|\s+)/i, '');
    count++;
  }
  return count > 1 && Number.isFinite(seconds) ? { title: `${resultNumber(seconds / target.factor, conversionNumber)} ${target.symbol}` } : null;
}

function dateAnswer(text: string, today: string): SearchAnswer | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const date = readCivilDay(text, today);
    return date ? { title: formatCivilDay(date), date } : null;
  }
  const difference = /^(?:how many )?(?:days|weeks)\s+(until|till|to|since)\s+(.+)$/i.exec(text);
  const between = /^(?:how many )?(days|weeks)\s+(?:between|from)\s+(.+?)\s+(?:and|to)\s+(.+)$/i.exec(text);
  if (difference || between) {
    const past = difference?.[1].toLowerCase() === 'since';
    const from = between ? readCivilDay(between[2], today) : past ? readCivilDay(difference![2], today, 'past') : today;
    const to = between ? (from && readCivilDay(between[3], from)) : past ? today : readCivilDay(difference![2], today);
    if (!from || !to) return null;
    const distance = (civilInstant(to) - civilInstant(from)) / DAY_MS;
    const days = between ? Math.abs(distance) : distance;
    const weeks = /^(?:how many )?weeks/i.test(text);
    const value = weeks ? days / 7 : days;
    const unit = weeks ? 'week' : 'day';
    const date = between || past || days < 0 ? undefined : to;
    return { title: `${resultNumber(value, conversionNumber)} ${unit}${Math.abs(value) === 1 ? '' : 's'}`,
      subtitle: between ? `${formatCivilDay(from)} to ${formatCivilDay(to)}` : formatCivilDay(past ? from : to), date };
  }
  const offset = /^(\d{1,5})\s+(days?|weeks?)\s+(after|from|before)\s+(.+)$/i.exec(text);
  const namedDay = /^(?:what (?:day|date) is|day of the week for)\s+(.+)$/i.exec(text);
  if (!offset && !namedDay) return null;
  const start = readCivilDay(offset?.[4] ?? namedDay![1], today, offset?.[3].toLowerCase() === 'before' ? 'past' : 'future');
  if (!start) return null;
  const date = offset ? shiftDay(start, Number(offset[1]) * (offset[2][0].toLowerCase() === 'w' ? 7 : 1)
    * (offset[3].toLowerCase() === 'before' ? -1 : 1)) : start;
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? { title: formatCivilDay(date), date } : null;
}

function arithmeticAnswer(text: string): SearchAnswer | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  // Bare numbers and identifiers are search terms. Leave function syntax to the shared grammar.
  const expression = text.replace(/^=\s*/, '').replace(/\s*=\s*$/, '');
  if (!/[+−*/×÷^()%]|\s-\s|\d-\d/.test(expression) && text === expression) return null;
  const percentage = /^(.+?)\s*%\s+of\s+(.+)$/i.exec(expression);
  let source = percentage ? `(${percentage[1]}) / 100 * (${percentage[2]})` : expression.replace(/(\d+(?:\.\d+)?)\s*%/g, '($1 / 100)');
  // Separate function-argument commas from common grouped numerals in standalone calculations.
  if (!/[a-z]\s*\(/i.test(source)) {
    source = source.replace(/\b\d+(?:,\d+)+(?=\D|$)/g, grouped => Number.isFinite(readNumber(grouped)) ? grouped.replaceAll(',', '') : grouped);
  }
  try {
    const value = real(compileExpression(source.toLowerCase()).evaluate(new Map()));
    return Number.isFinite(value) ? { title: resultNumber(value) } : null;
  } catch {
    return null;
  }
}

export function parseSearchAnswer(query: string, now = new Date()): SearchAnswer | null {
  const text = query.trim().replace(/\?$/, '').trim();
  if (!text || text.length > EXPRESSION_LIMITS.length) return null;
  return dateAnswer(text, civilDay(now)) ?? unitAnswer(text) ?? arithmeticAnswer(text);
}
