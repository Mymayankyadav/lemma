import { useRef } from 'react';
import type { TransportLeg } from '../../../supabase/functions/_shared/money/options';
import { Button } from '../../ui/v7/components';
import { MoneyField as Field } from './MoneyField';
import { Disclosure } from '../../ui/v7/Disclosure';
import { SelectField } from './forms';

const modes: Record<TransportLeg['type'], string> = { walk: 'Walk', wait: 'Wait for transit', ride: 'Ride transit', pickup: 'Cab pickup', drive: 'Drive' };
const maximumVariationPercent = Math.sqrt(Math.expm1(4)) * 100;
export type RouteLegDraft = { key: number; type: TransportLeg['type']; duration: string; spread: string;
  delayChance: string; delayMinutes: string; empirical?: readonly number[];
};

export function routeLegDraft(key: number, leg?: TransportLeg): RouteLegDraft {
  const base: RouteLegDraft = { key, type: leg?.type ?? 'walk', duration: '', spread: '0', delayChance: '', delayMinutes: '' };
  if (!leg) return base;
  if (leg.type === 'wait') return { ...base, duration: String(leg.headway), empirical: leg.empirical };
  if ('median' in leg) return { ...base, duration: String(leg.median), spread: String(Math.sqrt(Math.expm1(leg.logSd ** 2)) * 100) };
  return { ...base, duration: String(leg.mean), spread: String(leg.sd),
    delayChance: leg.delayProbability === undefined ? '' : String(leg.delayProbability * 100),
    delayMinutes: leg.delayMean === undefined ? '' : String(leg.delayMean) };
}

function bounded(text: string, maximum: number): number | null {
  const number = Number(text);
  return text.trim() && Number.isFinite(number) && number >= 0 && number <= maximum ? number : null;
}

export function readRouteLeg(row: RouteLegDraft): TransportLeg | null {
  const duration = bounded(row.duration, row.type === 'wait' ? 180 : 360);
  if (duration === null) return null;
  if (row.type === 'wait') return { type: row.type, headway: duration, ...(row.empirical ? { empirical: row.empirical } : {}) };
  if (row.type === 'pickup' || row.type === 'drive') {
    const variation = bounded(row.spread, maximumVariationPercent);
    return variation === null ? null : { type: row.type, median: duration, logSd: Math.min(2, Math.sqrt(Math.log1p((variation / 100) ** 2))) };
  }
  const sd = bounded(row.spread, 120);
  if (sd === null) return null;
  const chance = row.delayChance ? bounded(row.delayChance, 100) : undefined;
  const delayMean = row.delayMinutes ? bounded(row.delayMinutes, 240) : undefined;
  if (chance === null || delayMean === null) return null;
  return { type: row.type, mean: duration, sd,
    ...(chance === undefined ? {} : { delayProbability: chance / 100 }), ...(delayMean === undefined ? {} : { delayMean }) };
}

export function RouteLegEditor({ rows, onChange }: { rows: RouteLegDraft[]; onChange: (next: RouteLegDraft[]) => void }) {
  const sequence = useRef(Math.max(-1, ...rows.map(row => row.key)) + 1);
  function update(row: RouteLegDraft) { onChange(rows.map(candidate => candidate.key === row.key ? row : candidate)); }
  return <Disclosure label="Route legs" defaultOpen={rows.length > 0}>
    <div className="money-form">
      {rows.map((row, index) => {
        const logScale = row.type === 'pickup' || row.type === 'drive';
        return <fieldset key={row.key} className="money-form">
          <legend>Leg {index + 1}</legend>
          <SelectField label="Mode" value={row.type} onChange={event => update({ ...routeLegDraft(row.key), type: event.target.value as RouteLegDraft['type'] })}>
            {Object.entries(modes).map(([type, label]) => <option value={type} key={type}>{label}</option>)}
          </SelectField>
          <div className="money-form-columns">
            <Field label={row.type === 'wait' ? 'Time between services (minutes)' : 'Typical duration (minutes)'} type="number" min={0}
              max={row.type === 'wait' ? 180 : 360} step="any" value={row.duration} onChange={event => update({ ...row, duration: event.target.value })}/>
            {row.type !== 'wait' && <Field label={logScale ? 'Duration variation (%)' : 'Variation (minutes)'} type="number" min={0}
              max={logScale ? maximumVariationPercent : 120} step="any" value={row.spread} onChange={event => update({ ...row, spread: event.target.value })}/>}
          </div>
          {row.type === 'ride' && <div className="money-form-columns">
            <Field label="Chance of delay (%)" type="number" min={0} max={100} step="any" value={row.delayChance}
              onChange={event => update({ ...row, delayChance: event.target.value })} optional/>
            <Field label="Average delay when delayed (minutes)" type="number" min={0} max={240} step="any" value={row.delayMinutes}
              onChange={event => update({ ...row, delayMinutes: event.target.value })} optional/>
          </div>}
          <Button type="button" variant="ghost" onClick={() => onChange(rows.filter(candidate => candidate.key !== row.key))}>Remove leg {index + 1}</Button>
        </fieldset>;
      })}
      <Button type="button" disabled={rows.length >= 12} onClick={() => onChange([...rows, routeLegDraft(sequence.current++)])}>Add leg</Button>
    </div>
  </Disclosure>;
}
