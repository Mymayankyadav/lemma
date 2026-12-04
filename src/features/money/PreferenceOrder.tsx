import { useState, type FormEvent } from 'react';
import { Button } from '../../ui/v7/components';
import { MoneyError } from './components';
import { SelectField } from './forms';

type Kind = 'meal' | 'transport';
const priorities: Record<Kind, readonly string[]> = {
  meal: ['Cash needed now', 'Time needed', 'Use ingredients before they expire', 'Personal fit when provided'],
  transport: ['Fare', 'Travel time', 'Chance of being late', 'Minutes late'],
};
const ranks = ['First', 'Second', 'Third', 'Fourth'];

/** An explicit initial order; no default order is recorded on the owner's behalf. */
export function PreferenceOrder({ kind, saved, disabled, busy, onSave }: {
  kind: Kind; saved: readonly number[]; disabled: boolean; busy: boolean;
  onSave: (kind: Kind, order: number[]) => Promise<void>;
}) {
  const [order, setOrder] = useState(() => ranks.map((_, index) => saved[index] === undefined ? '' : String(saved[index])));
  const [error, setError] = useState('');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || busy) return;
    if (order.some(value => !/^[0-3]$/.test(value)) || new Set(order).size !== 4) {
      setError('Choose each priority once, from most to least important.');
      return;
    }
    setError('');
    void onSave(kind, order.map(Number));
  }
  return <form className="money-form" onSubmit={submit}>
    <h3 className="v7-subhead v7-editorial-subhead money-section-title">{kind === 'meal' ? 'Meal priorities' : 'Travel priorities'}</h3>
    <p className="money-meta">{saved.length ? 'Your initial order, from most to least important.' : 'No initial order set. Choose what matters to you before learning has enough choices.'}</p>
    <div className="money-form-columns">
      {ranks.map((rank, index) => <SelectField key={rank} label={`${rank} ${kind === 'meal' ? 'meal' : 'travel'} priority`}
        value={order[index]} required disabled={disabled || busy} onChange={event => {
          const next = event.target.value;
          setOrder(current => current.map((value, position) => position === index ? next : value));
          setError('');
        }}>
        <option value="">Choose a priority</option>
        {priorities[kind].map((label, dimension) => <option key={label} value={dimension}>{label}</option>)}
      </SelectField>)}
    </div>
    {error && <MoneyError>{error}</MoneyError>}
    <div className="money-actions">
      <Button type="submit" disabled={disabled} loading={busy}>Save {kind === 'meal' ? 'meal' : 'travel'} priorities</Button>
      {saved.length > 0 && <Button type="button" variant="ghost" disabled={disabled || busy} onClick={() => {
        setError(''); void onSave(kind, []);
      }}>Clear order</Button>}
    </div>
  </form>;
}
