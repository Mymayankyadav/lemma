import { expect, it } from 'vitest';
import { connectionAccessLabel, connectionSettings } from '../../../src/features/money/connectionAccess';

function fields() {
  const form = new FormData();
  form.set('days', '30');
  form.set('general', 'on');
  form.set('money.context.basic', 'on');
  return form;
}

it('creates a 30-day read-only connection with exactly the permissions and topics selected', () => {
  const form = fields();
  form.set('money.query.entries', 'on');
  form.set('money.context.supplies', 'off');
  form.set('money.admin', 'on');
  const { patch } = connectionSettings(form, 'Claude');
  expect(patch).toEqual({ label: 'Claude', days: 30, purposes: ['general'], scopes: ['money.context.basic', 'money.query.entries'] });
  expect(connectionAccessLabel(patch?.scopes ?? [])).toBe('Read-only');
  expect(connectionAccessLabel(['money.record', 'money.context.basic'])).toBe('Can record changes');
  expect(connectionAccessLabel(['money.propose'])).toBe('Can request approval');
  expect(connectionAccessLabel(['money.evaluate'])).toBe('Can save decisions');
  expect(connectionAccessLabel(['later.permission'])).toBe('Custom access');
});

it('asks for explicit choices when a selected permission has no matching topic or summary access', () => {
  const form = fields();
  form.set('money.context.balances', 'on');
  expect(connectionSettings(form, 'ChatGPT').error).toMatch(/matching topic/);
  form.set('investment', 'on');
  form.set('money.evaluate', 'on');
  expect(connectionSettings(form, 'ChatGPT').patch?.scopes).toContain('money.evaluate');
  form.delete('money.context.basic');
  expect(connectionSettings(form, 'ChatGPT').error).toMatch(/Money summary/);
  form.set('days', '31');
  expect(connectionSettings(form, 'ChatGPT').error).toMatch(/1 to 30 days/);
});
