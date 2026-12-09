import { describe, expect, it } from 'vitest';
import { parseSearchAnswer } from '../../../src/features/search/answers';
import { parseSearchIntent } from '../../../src/features/search/intent';

const dec8 = new Date(2026, 11, 8, 12);

describe('Lemma bar intent', () => {
  it('normalises HTTP(S) and bare host addresses using the OS-L39 rule', () => {
    expect(parseSearchIntent('Wikipedia.org')).toMatchObject({ kind: 'url', url: 'https://wikipedia.org/' });
    expect(parseSearchIntent('http://example.test:8080/page?a=b')).toMatchObject({ kind: 'url', url: 'http://example.test:8080/page?a=b' });
    expect(parseSearchIntent('3.5')).toMatchObject({ kind: 'text', privateMoney: false });
    expect(parseSearchIntent('javascript:alert(1)').kind).toBe('text');
    expect(parseSearchIntent('https:///bad').kind).toBe('text');
  });
  it('keeps complete financial hostnames and currency paths as address intents outside Money scope', () => {
    for (const query of ['money.com', 'budget.com', 'https://en.wikipedia.org/wiki/$', 'https://example.test/₹']) {
      expect(parseSearchIntent(query), query).toMatchObject({ kind: 'url', privateMoney: false });
      expect(parseSearchIntent(query, 'money').privateMoney, query).toBe(true);
    }
  });
  it('resolves scopes and commands while retaining the actual query', () => {
    expect(parseSearchIntent('@tabs physics')).toMatchObject({ query: 'physics', kind: 'text', scope: 'tabs', prefix: 'tabs' });
    expect(parseSearchIntent('@LEMMA    ')).toMatchObject({ query: '', kind: 'empty', scope: 'lemma' });
    expect(parseSearchIntent('@madeup math')).toMatchObject({ query: '@madeup math', scope: 'all' });
    expect(parseSearchIntent('/timer 25').kind).toBe('command');
    expect(parseSearchIntent('/log ₹250 lunch')).toMatchObject({ kind: 'command', privateMoney: true });
  });
  it('reserves financial wording or a Money scope for the device even when unrecognised', () => {
    for (const input of ['spent on food in November', 'How much can I afford', 'PAYMENT', 'what bills are due?', '₹30 pizza', '@web next bills',
      'Office reimbursement 125 /-', '125 /-']) {
      expect(parseSearchIntent(input).privateMoney, input).toBe(true);
    }
    expect(parseSearchIntent('an unknown request', 'money')).toMatchObject({ kind: 'money', privateMoney: true });
    expect(parseSearchIntent('14 * 2', 'money')).toMatchObject({ kind: 'math', privateMoney: true, answer: { title: '28' } });
    expect(parseSearchIntent('eigenvalues').kind).toBe('text');
  });
  it('uses the full financial answer grammar as a privacy boundary in every scope', () => {
    for (const query of ['last paid to Uber', 'current balance in Cash', 'received from Employer this month', 'spending allowance', 'available balance']) {
      for (const scope of ['all', 'web', 'ask', 'tabs', 'browser', 'lemma', 'money'] as const) {
        expect(parseSearchIntent(query, scope, dec8), `${scope}: ${query}`).toMatchObject({ kind: 'money', privateMoney: true });
      }
    }
  });
});

describe('deterministic Answers', () => {
  it('uses the safe expression grammar for arithmetic, thousands and percentages', () => {
    expect(parseSearchAnswer('2 + 3 × (4 − 1)')?.title).toBe('11');
    expect(parseSearchAnswer('12% of 4,850')?.title).toBe('582');
    expect(parseSearchAnswer('sqrt(16) + 2^3')?.title).toBe('12');
    expect(parseSearchAnswer('max(1, 2, 3)')?.title).toBe('3');
    expect(parseSearchAnswer('10,00 + 2')).toBeNull();
    expect(parseSearchAnswer('1 / 0')).toBeNull();
    expect(parseSearchAnswer('constructor(1)')).toBeNull();
    expect(parseSearchAnswer('window.alert(1)')).toBeNull();
    expect(parseSearchAnswer('('.repeat(200) + '1' + ')'.repeat(200))).toBeNull();
  });
  it('converts units, temperatures and compound durations', () => {
    expect(parseSearchAnswer('3.5 km in miles')?.title).toBe('2.17 mi');
    expect(parseSearchAnswer('2 ounces in grams')?.title).toBe('56.7 g');
    expect(parseSearchAnswer('32°F in Celsius')?.title).toBe('0 °C');
    expect(parseSearchAnswer('1h 20min in minutes')?.title).toBe('80 min');
    expect(parseSearchAnswer('3 kg in km')).toBeNull();
  });
  it('counts calendar days without time-zone offsets and supplies a deadline date', () => {
    expect(parseSearchAnswer('days until 14 march', dec8)).toEqual({ title: '96 days', subtitle: 'Sun, 14 Mar 2027', date: '2027-03-14' });
    expect(parseSearchAnswer('days between 2024-02-28 and 2024-03-01', dec8)?.title).toBe('2 days');
    expect(parseSearchAnswer('weeks since 2026-11-24', dec8)?.title).toBe('2 weeks');
    expect(parseSearchAnswer('3 days after 2026-12-31', dec8)).toMatchObject({ date: '2027-01-03' });
    expect(parseSearchAnswer('days until 31 February', dec8)).toBeNull();
  });
  it('preserves direction for explicit past deadlines and future since dates', () => {
    expect(parseSearchAnswer('days until 2026-12-01', dec8)).toEqual({title: '-7 days', subtitle: 'Tue, 1 Dec 2026', date: undefined});
    expect(parseSearchAnswer('weeks until 2026-12-01', dec8)).toMatchObject({title: '-1 week', date: undefined});
    expect(parseSearchAnswer('days since tomorrow', dec8)).toEqual({title: '-1 day', subtitle: 'Wed, 9 Dec 2026', date: undefined});
    expect(parseSearchAnswer('days until today', dec8)).toMatchObject({title: '0 days', date: '2026-12-08'});
  });
});
