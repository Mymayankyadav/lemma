import { describe, expect, it } from 'vitest';
import { inferMoneySharePurpose } from '../../../src/features/money/sharePurpose';
import { routeShare } from '../../../src/platform/share';

describe('Money share purpose hints', () => {
  it('distinguishes CAS, bank statements and study text without relying on a filename claim', () => {
    expect(inferMoneySharePurpose('file.pdf', 'application/pdf', 'CAMS Consolidated Account Statement Folio Number 123')).toBe('investment');
    expect(inferMoneySharePurpose('file.pdf', 'application/pdf', 'Account Statement opening balance and transaction date')).toBe('bank');
    expect(inferMoneySharePurpose('file.pdf', 'application/pdf', 'Chapter 3 Theorem and exercises')).toBe('study');
    expect(inferMoneySharePurpose('CAMS-maybe.pdf', 'application/pdf', '')).toBe('unknown');
    expect(inferMoneySharePurpose('receipt.png', 'image/png')).toBe('receipt');
  });

  it('opens a shared retail item in Ask with its title while retaining ordinary capture when disabled', () => {
    const item = { kind: 'text' as const, subject: 'Gel pens', text: 'https://www.amazon.in/dp/0123456789' };
    expect(routeShare(item, { money: true })).toEqual({ kind: 'money-ask', text: 'Gel pens' });
    expect(routeShare(item, { money: false }).kind).toBe('capture');
    expect(routeShare({ ...item, text: 'https://amazon.in.attacker.example/item' }, { money: true }).kind).toBe('capture');
    expect(routeShare({ kind: 'text', text: 'https://example.edu/lesson' }, { money: true }).kind).toBe('capture');
  });
});
