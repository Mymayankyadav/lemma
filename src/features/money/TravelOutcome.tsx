import { useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { authGeneration, authOwner } from '../../data/authBoundary';
import { getMoneyApi } from '../../data/money';
import { getDemoProfile, getMode } from '../../data/mode';
import type { MoneyApi, MoneySnapshot, ProofCard } from '../../data/money/contract';
import { moneyToday } from '../../data/money/value';
import { Button, Sheet } from '../../ui/v7/components';
import { MoneyField as Field } from './MoneyField';
import { Disclosure } from '../../ui/v7/Disclosure';
import { useOnline } from '../../ui/v7/savedCopy';
import { localClockInstant, localWallParts } from '../time-log/local-time';
import { Grade, MoneyError, MoneyRow, MoneySection } from './components';
import { MoneyDateChoices, formText, SelectField } from './forms';
import { moneyDate } from './format';

type Context = NonNullable<Awaited<ReturnType<MoneyApi['travelOutcome']>>>;
type TravelInput = Parameters<MoneyApi['saveTravelOutcome']>[1];
type ObservedLeg = NonNullable<TravelInput['legs']>[number];
const legLabels = { walk: 'Walk', wait: 'Wait', ride: 'Ride', pickup: 'Pickup', drive: 'Drive' };
const clockWithSeconds = (clock: string) => clock.length === 5 ? `${clock}:00` : clock.slice(0, 8);

function TravelOutcomeForm({ proof, context, zone, onSaved, onClose }: {
  proof: ProofCard; context: Context; zone: string; onSaved: () => void; onClose: () => void;
}) {
  const online = useOnline();
  const existing = context.outcome;
  const today = moneyToday(zone), earliest = localWallParts(proof.asOf, zone).day;
  const proposedDay = proof.neededOn && proof.neededOn <= today && proof.neededOn >= earliest ? proof.neededOn : today;
  const departed = existing ? localWallParts(existing.departedAt, zone) : null;
  const arrived = existing ? localWallParts(existing.arrivedAt, zone) : null;
  const [departure, setDeparture] = useState(departed ? clockWithSeconds(departed.clock) : '');
  const [arrival, setArrival] = useState(arrived ? clockWithSeconds(arrived.clock) : '');
  const [departedOn, setDepartedOn] = useState(departed?.day ?? proposedDay);
  const [arrivedOn, setArrivedOn] = useState(arrived?.day ?? departed?.day ?? proposedDay);
  const saving = useRef(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || !online) return;
    if (proof.neededOn && departedOn !== proof.neededOn) { setError('Record the departure on the selected travel date.'); return; }
    const departedAt = existing && departed?.day === departedOn && clockWithSeconds(departed.clock) === clockWithSeconds(departure)
      ? existing.departedAt : localClockInstant(departedOn, departure, zone);
    const arrivedAt = existing && arrived?.day === arrivedOn && clockWithSeconds(arrived.clock) === clockWithSeconds(arrival)
      ? existing.arrivedAt : localClockInstant(arrivedOn, arrival, zone);
    const duration = departedAt && arrivedAt ? (Date.parse(arrivedAt) - Date.parse(departedAt)) / 60_000 : 0;
    if (!departedAt || !arrivedAt || Date.parse(departedAt) < Date.parse(proof.asOf) || Date.parse(arrivedAt) > Date.now() || duration <= 0 || duration > 720) {
      setError('Enter the actual departure and arrival after the decision, up to 12 hours apart.'); return;
    }
    const fields = new FormData(event.currentTarget), legs: ObservedLeg[] = [];
    for (const [index, kind] of context.legTypes.entries()) {
      const text = formText(fields, `minutes-${index}`), delayed = formText(fields, `delayed-${index}`), delay = formText(fields, `delay-${index}`);
      if (!text && !delayed && !delay) continue;
      const minutes = Number(text), delayMinutes = delay ? Number(delay) : undefined;
      if (!/^\d{1,3}(?:\.\d)?$/.test(text) || minutes > duration ||
        delayMinutes !== undefined && (!/^\d{1,3}(?:\.\d)?$/.test(delay) || delayMinutes > minutes ||
          delayed === 'no' && delayMinutes > 0 || delayed === 'yes' && delayMinutes === 0)) {
        setError('Enter measured minutes for each reported leg. A delay must fit within that leg.'); return;
      }
      legs.push({ index, minutes, ...(kind === 'ride' && (delayed || delayMinutes !== undefined) ? {
        ...(delayed ? { delayed: delayed === 'yes' } : {}), ...(delayMinutes === undefined ? {} : { delayMinutes }),
      } : {}) });
    }
    if (legs.reduce((sum, leg) => sum + leg.minutes, 0) > duration + 0.01) {
      setError('The measured legs add up to more than the trip duration.'); return;
    }
    saving.current = true; setBusy(true); setError('');
    const generation = authGeneration(), mode = getMode(), profile = getDemoProfile();
    const current = () => generation === authGeneration() && mode === getMode() && (mode !== 'demo' || profile === getDemoProfile());
    try {
      await getMoneyApi().saveTravelOutcome(proof.id, { departedAt, arrivedAt, ...(legs.length ? { legs } : {}) }, existing?.version ?? 0);
      if (current()) onSaved();
    } catch { if (current()) setError('The trip times could not be saved. Check the current details and try again.'); }
    finally { saving.current = false; if (current()) setBusy(false); }
  }

  return <Sheet open title="Record actual trip times" className="money-sheet" onClose={() => { if (!busy) onClose(); }}>
    <form className="money-form" onSubmit={save}>
      <div className="money-form-columns">
        <MoneyDateChoices label="Departure date" name="departedOn" today={today} min={earliest} max={today} readOnly={!!proof.neededOn} value={departedOn} onChange={day => {
          if (arrivedOn === departedOn) setArrivedOn(day);
          setDepartedOn(day);
        }} required/>
        <Field label="Actual departure" type="time" step={1} value={departure} onChange={event => setDeparture(event.target.value)} disabled={busy} required/>
        <MoneyDateChoices label="Arrival date" name="arrivedOn" today={today} min={departedOn} max={today} value={arrivedOn} onChange={setArrivedOn} required/>
        <Field label="Actual arrival" type="time" step={1} value={arrival} onChange={event => setArrival(event.target.value)} disabled={busy} required/>
      </div>
      {context.legTypes.length > 0 && <Disclosure label="Report individual legs" defaultOpen={!!existing?.legs?.length}>
        <div className="money-form">
          <p className="money-meta">Enter times you observed. Leave the other legs blank.</p>
          {context.legTypes.map((kind, index) => {
            const prior = existing?.legs?.find(leg => leg.index === index), label = `${legLabels[kind]} ${index + 1}`;
            return <div className="money-form-columns" key={index}>
              <Field label={`${label} (minutes)`} name={`minutes-${index}`} type="number" min={0} max={720} step={0.1} defaultValue={prior?.minutes} optional/>
              {kind === 'ride' && <><SelectField label={`${label} delay`} name={`delayed-${index}`} defaultValue={prior?.delayed === undefined ? '' : prior.delayed ? 'yes' : 'no'}>
                <option value="">Not recorded</option><option value="no">No delay</option><option value="yes">Delayed</option>
              </SelectField><Field label={`${label} delay (minutes)`} name={`delay-${index}`} type="number" min={0} max={720} step={0.1} defaultValue={prior?.delayMinutes} optional/></>}
            </div>;
          })}
        </div>
      </Disclosure>}
      {error && <MoneyError>{error}</MoneyError>}
      <Button variant="primary" type="submit" disabled={!online} loading={busy}>Save trip times</Button>
    </form>
  </Sheet>;
}

export function TravelOutcomePanel({ proof, snapshot }: { proof: ProofCard; snapshot: MoneySnapshot }) {
  const [editing, setEditing] = useState(false);
  const online = useOnline();
  const read = useQuery({ queryKey: ['money', snapshot.mode === 'live' ? authOwner() : `demo:${getDemoProfile()}`, 'travel-outcome', proof.id],
    queryFn: () => getMoneyApi().travelOutcome(proof.id), retry: false, enabled: online });
  if (read.isError) return <MoneyError retry={() => void read.refetch()}>Trip times could not be loaded.</MoneyError>;
  const context = read.data;
  if (!context) return null;
  const zone = context.timeZone;
  const timing = context.outcome;
  if (!timing && proof.neededOn && proof.neededOn > moneyToday(zone)) return null;
  const departed = timing ? localWallParts(timing.departedAt, zone) : null;
  const arrived = timing ? localWallParts(timing.arrivedAt, zone) : null;
  return <MoneySection title="Trip times"><div className="v7-card money-stack">
    {departed && arrived ? <div className="money-list">
      <MoneyRow title="Departed" meta={`${moneyDate(departed.day)} · ${departed.clock}`} trailing={<Grade grade="reported"/>}/>
      <MoneyRow title="Arrived" meta={`${moneyDate(arrived.day)} · ${arrived.clock}`} trailing={<Grade grade="reported"/>}/>
    </div> : <p>Made it on time?</p>}
    <Button disabled={!online} onClick={() => setEditing(true)}>{timing ? 'Edit trip times' : 'Record trip times'}</Button>
    {editing && <TravelOutcomeForm proof={proof} context={context} zone={zone} onClose={() => setEditing(false)} onSaved={() => {
      setEditing(false); void read.refetch();
    }}/>}
  </div></MoneySection>;
}
