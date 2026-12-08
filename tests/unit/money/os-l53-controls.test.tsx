import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { MoneyField } from '../../../src/features/money/MoneyField';

const original = window.location.href;
afterEach(() => window.history.replaceState(null, '', original));

describe('OS-L53 numeric keyboards', () => {
  it('requests a numeric keypad while retaining required native limits', () => {
    window.history.replaceState(null, '', '/?flags=v8Look');
    const html = renderToStaticMarkup(<MoneyField label="Forecast days" name="days" type="number" min={1} max={400} required/>);
    const host = document.createElement('div'); host.innerHTML = html;
    const input = host.querySelector('input')!;
    expect(input.inputMode).toBe('numeric');
    expect(input.min).toBe('1');
    expect(input.max).toBe('400');
    expect(input.required).toBe(true);
    expect(input.classList.contains('v8-money-number')).toBe(true);
  });

  it('requests decimals for quantities without changing explicit keyboard choices', () => {
    window.history.replaceState(null, '', '/?flags=v8Look');
    const html = renderToStaticMarkup(<><MoneyField label="Quantity" type="number" step="any"/><MoneyField label="PIN" type="password" inputMode="numeric"/></>);
    const host = document.createElement('div'); host.innerHTML = html;
    expect([...host.querySelectorAll('input')].map(input => input.inputMode)).toEqual(['decimal', 'numeric']);
  });

  it('preserves the original fields with v8Look off', () => {
    window.history.replaceState(null, '', '/?flags=-v8Look');
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(<MoneyField label="Forecast days" type="number" min={1} max={400}/>);
    expect(host.querySelector('input')?.getAttribute('inputmode')).toBeNull();
    expect(host.querySelector('input')?.type).toBe('number');
    expect(host.querySelector('input')?.classList.contains('v8-money-number')).toBe(false);
  });
});
