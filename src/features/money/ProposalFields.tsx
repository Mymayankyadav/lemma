import { useQuery } from '@tanstack/react-query';
import type { MoneySnapshot } from '../../data/money/contract';
import { getMoneyOwnerSession } from '../../data/money/session';
import { authOwner } from '../../data/authBoundary';
import { parseRupees } from './format';
import { proposalFieldLabel } from './proposalEditor';
import { portfolioClasses, portfolioClassNames, validPortfolioBand } from './portfolioAllocation';

type Values = Record<string, unknown>;
const object = (value: unknown): Values => value && typeof value === 'object' && !Array.isArray(value) ? value as Values : {};
const percentage = (path: string[]) => path[0] === 'targets' || path[0] === 'bands';
const label = (key: string) => portfolioClassNames[key as keyof typeof portfolioClassNames] ??
  ({intoId: 'Keep payee', fromIds: 'Merge payees', items: 'Reasons', legs: 'Plan entries', targets: 'Allocation targets (%)', bands: 'Allocation ranges (%)'}[key] ?? proposalFieldLabel(key));

/** Read only the fields already present in the reviewed proposal, preserving
 * complete nested arrays and objects instead of silently dropping their data. */
export function readProposalValues(values: Values, template: Values): Values {
  function read(value: unknown, original: unknown, path: string[]): unknown {
    if (Array.isArray(value)) {
      const originals = Array.isArray(original) ? original : [];
      return value.map((item, index) => read(item, originals[index] ?? originals[0] ?? item, [...path, String(index)]));
    }
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) =>
      [key, read(item, key in object(original) ? object(original)[key] : item, [...path, key])]));
    if (original === null && (value === null || value === '')) return null;
    const key = path.at(-1)!;
    if (key.endsWith('Minor')) {
      const parsed = typeof value === 'number' ? value : parseRupees(String(value));
      if (parsed == null || !Number.isSafeInteger(parsed)) throw new Error('Enter a valid amount.');
      return parsed;
    }
    if (typeof original === 'number') {
      if (String(value).trim() === '') throw new Error('Enter a number.');
      const parsed = typeof value === 'number' ? value : Number(value) / (percentage(path) ? 100 : 1);
      if (!Number.isFinite(parsed)) throw new Error('Enter a valid number.');
      return parsed;
    }
    return original === null && value === '' ? null : value;
  }
  const result = read(values, template, []) as Values;
  if (result.targets) {
    const targets = object(result.targets);
    const weights = portfolioClasses.map(asset => targets[asset] ?? 0);
    if (weights.some(weight => typeof weight !== 'number' || weight < 0 || weight > 1) ||
      Math.abs((weights as number[]).reduce((sum, weight) => sum + weight, 0) - 1) > 1e-8)
      throw new Error('Allocation percentages must add up to 100.');
    for (const [asset, band] of Object.entries(object(result.bands))) if (!validPortfolioBand(band) ||
      Number(targets[asset] ?? 0) < band[0] || Number(targets[asset] ?? 0) > band[1])
      throw new Error('Each allocation range must include its target.');
  }
  if (Array.isArray(result.fromIds) && (!result.fromIds.length || result.fromIds.length > 20 ||
    result.fromIds.includes(result.intoId) || new Set(result.fromIds).size !== result.fromIds.length))
    throw new Error('Choose up to 20 distinct payees, excluding the payee you keep.');
  if (new TextEncoder().encode(JSON.stringify(result)).length > 11000) throw new Error('Shorten this change before saving.');
  return result;
}

export function ProposalFields({ values, template, snapshot, onChange }: { values: Values; template: Values; snapshot: MoneySnapshot; onChange: (values: Values) => void }) {
  const merge = 'intoId' in template;
  const payees = useQuery({ queryKey: ['money', authOwner(), 'review-payees'], enabled: merge && snapshot.mode === 'live', retry: false,
    queryFn: async () => {
      const session = await getMoneyOwnerSession();
      const result = await session.client.from('money_counterparties').select('id,name_text').eq('user_id', session.owner).order('name_text').limit(200);
      session.assertCurrent();
      if (result.error) throw result.error;
      return (result.data ?? []).map(row => ({id: row.id as string, label: row.name_text as string}));
    } });
  const selectedPayees = [values.intoId, ...Array.isArray(values.fromIds) ? values.fromIds : []].filter((id): id is string => typeof id === 'string');
  const options = [...payees.data ?? [], ...selectedPayees.filter(id => !payees.data?.some(row => row.id === id)).map((id, index) => ({id, label: `Selected payee ${index + 1}`}))];
  function update(path: string[], value: unknown) {
    const next = structuredClone(values);
    let target: Values | unknown[] = next;
    for (const key of path.slice(0, -1)) target = (target as Values)[key] as Values | unknown[];
    (target as Values)[path.at(-1)!] = value;
    onChange(next);
  }
  function field(value: unknown, original: unknown, path: string[]) {
    const key = path.at(-1)!, name = path.join('.');
    if (key === 'fromIds' && Array.isArray(value)) return <fieldset key={name} className="money-review-editor"><legend>{label(key)}</legend>
      {options.map(payee => <label key={payee.id}><input type="checkbox" checked={value.includes(payee.id)} disabled={payee.id === values.intoId}
        onChange={event => update(path, event.target.checked ? [...value, payee.id] : value.filter(id => id !== payee.id))}/>{payee.label}</label>)}
    </fieldset>;
    if (Array.isArray(value)) {
      const originals = Array.isArray(original) ? original : [];
      const boundedPair = path[0] === 'bands';
      return <fieldset key={name} className="money-review-editor"><legend>{label(key)}</legend>
        {value.map((item, index) => <div className="money-review-editor" key={index}>
          {field(item, originals[index] ?? originals[0] ?? item, [...path, String(index)])}
          {!boundedPair && value.length > 1 && <button type="button" className="v8-control v8-action-button" onClick={() => update(path, value.filter((_, at) => at !== index))}>Remove {index + 1}</button>}
        </div>)}
        {!boundedPair && value.length < 20 && <button type="button" className="v8-control v8-action-button" onClick={() => update(path, [...value,
          structuredClone(originals[0] ?? (key === 'items' ? {label: '', amountMinor: 0} : key === 'legs' ? {assetClass: 'cash', amountMinor: 0} : ''))])}>Add {key === 'items' ? 'reason' : 'item'}</button>}
      </fieldset>;
    }
    if (value && typeof value === 'object') return <fieldset key={name} className="money-review-editor"><legend>{/^\d+$/.test(key) ? `Item ${Number(key) + 1}` : label(key)}</legend>
      {Object.entries(value).map(([child, item]) => field(item, object(original)[child], [...path, child]))}
    </fieldset>;
    if (typeof original === 'boolean') return <label key={name}><input name={name} type="checkbox" checked={!!value} onChange={event => update(path, event.target.checked)}/>{label(key)}</label>;
    const choices = key === 'categoryId' ? snapshot.categories : key === 'accountId' ? snapshot.accounts : key === 'intoId' ? options : null;
    if (choices) return <label key={name}>{label(key)}<select name={name} value={String(value ?? '')} required={key === 'intoId'} onChange={event => update(path, event.target.value)}>
      <option value="">Choose</option>{choices.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}
    </select></label>;
    const display = typeof value === 'number' ? key.endsWith('Minor') ? value / 100 : percentage(path) ? value * 100 : value : value ?? '';
    return <label key={name}>{/^\d+$/.test(key) ? `Value ${Number(key) + 1}` : label(key)}<input name={name} type={key.endsWith('On') ? 'date' : 'text'}
      inputMode={key.endsWith('Minor') || typeof original === 'number' ? 'decimal' : undefined} value={String(display)}
      onChange={event => update(path, event.target.value)} required={['label', 'name', 'title'].includes(key)} maxLength={key === 'noteText' ? 2000 : 120}/></label>;
  }
  return <>{merge && payees.isFetching && <p role="status">Loading payees…</p>}{merge && payees.isError && <p role="alert">Could not load payee names. Reopen this edit to try again.</p>}
    {Object.entries(values).map(([key, value]) => field(value, template[key], [key]))}</>;
}
