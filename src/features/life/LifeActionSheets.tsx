import {useId, useRef, useState, type FormEvent} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {CalendarDays, Clock3, CalendarRange} from 'lucide-react';
import {authGeneration} from '../../data/authBoundary';
import {getDemoProfile, getMode} from '../../data/mode';
import {lifeDraftInstant, saveLifeAction} from '../../data/life/createAction';
import {lifeActionDraft, type LifeActionDraft} from '../../data/life/prefill';
import {getStudyApi} from '../../data/study';
import {useCalendarIdentity} from '../../data/study/calendarRange';
import {formatDateTime, formatShortDate, zoneLongName} from '../../lib/format';
import {Segmented, Sheet, useUndo} from '../../ui/v8';
import {dayKey, shiftDay} from '../calendar/model';
import {instantInZone, zonedInput} from '../calendar/block-sheet/blockTime';
import type {LifeActions, LifeActionTarget} from './LifeActions';
import {LifeItemDetail} from './LifeItem';
import {useLifePendingWrites} from './pendingWrites';

const snoozeLabels = ['Later today', 'Tomorrow', 'Next week'] as const;
const calendarDurations = ['30', '60', '90', 'custom'] as const;

export function lifeSnoozeOptions(now: Date, zone: string, end = Infinity) {
  const date = dayKey(now, zone);
  const evening = instantInZone(date + 'T23:59', zone);
  const latest = evening ? Date.parse(evening) : NaN;
  const later = Math.min(now.getTime() + 3 * 3_600_000, latest);
  const usualNextWeek = instantInZone(shiftDay(date, 7) + 'T09:00', zone);
  const retentionLimited = usualNextWeek !== null && Date.parse(usualNextWeek) >= end;
  // Leave time for a returned item to be seen before its existing retention ends.
  const beforeExpiry = end - 3_600_000;
  let nextWeek = usualNextWeek;
  if (retentionLimited) nextWeek = beforeExpiry > now.getTime() ? new Date(beforeExpiry).toISOString() : null;
  const weekday = new Date(date + 'T12:00:00Z').getUTCDay();
  const nextMonday = shiftDay(date, 7 - ((weekday + 6) % 7));
  return {
    choices: [later > now.getTime() ? new Date(later).toISOString() : null,
      instantInZone(shiftDay(date, 1) + 'T09:00', zone), nextWeek],
    retentionLimited,
    beforeNextWeek: retentionLimited && nextWeek !== null && dayKey(new Date(nextWeek), zone) < nextMonday,
  };
}

function SnoozeSheet({item, zone, offline, onSnooze, onClose}: {
  item: LifeActionTarget;
  zone: string;
  offline: boolean;
  onSnooze: (until: string) => void;
  onClose: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const [time, setTime] = useState('');
  const [error, setError] = useState('');
  const form = useRef<HTMLFormElement>(null);
  const now = new Date();
  const icons = [Clock3, CalendarDays, CalendarRange];
  const expiry = Date.parse(item.row.expires_at ?? '');
  const end = Number.isFinite(expiry) ? expiry : Infinity;
  const {choices, retentionLimited, beforeNextWeek} = lifeSnoozeOptions(now, zone, end);
  const validTime = (value: string) => Date.parse(value) > Date.now() && Date.parse(value) < end;

  function submit(event: FormEvent) {
    event.preventDefault();
    const until = instantInZone(time, zone);
    if (!until || !validTime(until)) {
      setError(Number.isFinite(end) ? 'Choose a future time before this item expires.' : 'Choose a valid future time.');
      return;
    }
    onSnooze(until);
  }

  return <Sheet open onClose={onClose} title="Snooze" initialDetent="half"
    primary={picking ? {label: 'Snooze', onClick: () => form.current?.requestSubmit(), disabled: offline} : undefined}>
    <div className="life-v8-snooze">
      <p>{item.kind === 'mail' ? item.row.subject : item.row.title}</p>
      {picking ? <form ref={form} className="life-v8-form" onSubmit={submit}>
        <label>Date and time
          <input type="datetime-local" value={time} required autoFocus
            onChange={event => {setTime(event.target.value); setError('');}}/>
        </label>
        <p className="life-v8-muted">{zoneLongName(zone)}</p>
        {error && <p role="alert">{error}</p>}
      </form> : <div className="life-v8-snooze-options">
        {snoozeLabels.map((label, index) => {
          const choice = choices[index];
          const Icon = icons[index];
          const limited = index === 2 && retentionLimited;
          return <button key={label} type="button" className="v8-control v8-action-button"
            aria-description={choice ? formatDateTime(choice, {zone}) : undefined}
            disabled={offline || !choice || !validTime(choice)} onClick={() => {if (choice) onSnooze(choice);}}>
            <Icon size={18} aria-hidden="true"/><span>{limited && beforeNextWeek ? 'Before expiry' : label}</span>
            {choice && <small aria-hidden="true">{limited && `${formatShortDate(choice, {zone})} · `}{zonedInput(choice, zone).slice(11)}</small>}
          </button>;
        })}
        {retentionLimited && <p className="life-v8-muted">This item expires {formatDateTime(new Date(end), {zone})}.</p>}
        <button type="button" className="v8-control v8-action-button" disabled={offline}
          onClick={() => setPicking(true)}><Clock3 size={18} aria-hidden="true"/>Pick a time</button>
      </div>}
    </div>
  </Sheet>;
}

function CalendarConflict({draft, zone}: {draft: LifeActionDraft; zone: string}) {
  const startsAt = lifeDraftInstant(draft, zone);
  const duration = draft.durationMinutes;
  const endsAt = startsAt && Number.isInteger(duration) && duration > 0 && duration <= 1440
    ? new Date(Date.parse(startsAt) + duration * 60_000).toISOString() : null;
  const calendar = useQuery({
    queryKey: ['life-v8-calendar-conflict', startsAt, endsAt],
    enabled: !!startsAt && !!endsAt,
    queryFn: () => getStudyApi().listCalendarBlocks({start: startsAt!, end: endsAt!}),
  });
  const overlap = calendar.data?.find(block => block.status !== 'cancelled' && startsAt && endsAt &&
    Date.parse(block.startsAt) < Date.parse(endsAt) && Date.parse(block.endsAt) > Date.parse(startsAt));
  return overlap ? <p role="status" className="life-v8-conflict">
    Overlaps {overlap.title} at {formatDateTime(overlap.startsAt, {zone})}.
  </p> : null;
}

function SaveSheet({kind, item, zone, offline, onClose}: {
  kind: 'task' | 'calendar';
  item: LifeActionTarget;
  zone: string;
  offline: boolean;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(() => lifeActionDraft(item.row, zone));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [customDuration, setCustomDuration] = useState(!calendarDurations.includes(String(draft.durationMinutes) as typeof calendarDurations[number]));
  const working = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const durationLabel = useId();
  const client = useQueryClient();
  const identity = useCalendarIdentity();
  const undo = useUndo();
  const pending = useLifePendingWrites(getMode() === 'demo');
  const resource = `create:${kind}:${item.kind}:${item.row.id}`;
  const calendar = kind === 'calendar';
  const title = calendar ? 'Add to calendar' : 'Add as task';

  function edit(key: 'title' | 'date' | 'time' | 'place' | 'link', value: string) {
    setDraft(current => ({...current, [key]: value}));
    setError('');
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (offline || working.current || pending.has(resource)) return;
    working.current = true;
    setSaving(true);
    setError('');
    const mode = getMode(), profile = getDemoProfile();
    const generation = authGeneration();
    const sameOwner = () => mode === getMode() && (mode === 'demo' ? profile === getDemoProfile() : generation === authGeneration());
    function refresh() {
      void client.invalidateQueries({queryKey: ['home']});
      if (calendar) {
        void client.invalidateQueries({queryKey: ['calendar-ranges', identity], refetchType: 'all'});
        void client.invalidateQueries({queryKey: ['calendar', 'life-details', identity], refetchType: 'all'});
        void client.invalidateQueries({queryKey: ['life-v8-calendar-conflict']});
      } else {
        void client.invalidateQueries({queryKey: ['calendar-dues', identity], refetchType: 'all'});
      }
    }
    const frozen = {...draft};
    const write = () => saveLifeAction(kind, frozen, zone);
    try {
      const saved = await write();
      if (!sameOwner()) return;
      undo({
        message: calendar ? 'Added to calendar' : 'Task added',
        apply: () => {
          refresh();
          onClose();
        },
        revert: async () => {
          await saved.undo();
          if (sameOwner()) refresh();
        },
      });
    } catch (failure) {
      if (sameOwner()) {
        if (pending.remember(failure, resource, calendar ? 'Added to calendar' : 'Task added', write)) onClose();
        else setError(failure instanceof Error ? failure.message : 'Could not save this item.');
      }
    } finally {
      working.current = false;
      setSaving(false);
    }
  }

  return <Sheet open onClose={onClose} title={title} initialDetent="full"
    primary={{label: saving ? 'Saving…' : calendar ? 'Add to calendar' : 'Add task',
      disabled: offline || saving || pending.has(resource) || !draft.title.trim(), onClick: () => form.current?.requestSubmit()}}>
    <form ref={form} className="life-v8-form" onSubmit={event => void submit(event)} aria-busy={saving}>
      <label>Title
        <input type="text" value={draft.title} onChange={event => edit('title', event.target.value)} maxLength={240} required/>
      </label>
      <div className="life-v8-form-grid">
        <label>Date<input type="date" value={draft.date} required={calendar}
          onChange={event => edit('date', event.target.value)}/></label>
        <label>Time<input type="time" value={draft.time} required={calendar}
          onChange={event => edit('time', event.target.value)}/></label>
      </div>
      {draft.time && <p className="life-v8-muted">{zoneLongName(zone)}</p>}
      <label>Place<input type="text" value={draft.place} maxLength={240}
        onChange={event => edit('place', event.target.value)}/></label>
      <label>Link<input type="url" value={draft.link} maxLength={2048}
        onChange={event => edit('link', event.target.value)}/></label>
      {calendar && <>
        <Segmented label="Duration" value={customDuration ? 'custom' : String(draft.durationMinutes)}
          options={calendarDurations.map(value => ({value, label: value === 'custom' ? 'Custom' : value + ' min'}))}
          onChange={value => {
            setCustomDuration(value === 'custom');
            if (value !== 'custom') setDraft(current => ({...current, durationMinutes: Number(value)}));
          }}/>
        {customDuration && <label htmlFor={durationLabel}>Duration in minutes
          <input id={durationLabel} type="number" min={1} max={1440} value={draft.durationMinutes || ''}
            onChange={event => setDraft(current => ({...current, durationMinutes: Number(event.target.value)}))} required/>
        </label>}
        <CalendarConflict draft={draft} zone={zone}/>
      </>}
      {offline && <p role="status">Connect to save this item.</p>}
      {error && <p role="alert">{error}</p>}
    </form>
  </Sheet>;
}

export function LifeActionSheets({actions, zone, offline}: {actions: LifeActions; zone: string; offline: boolean}) {
  const request = actions.sheet;
  if (!request) return null;
  const onClose = () => actions.close(request);
  const key = request.type + ':' + request.item.row.id;
  if (request.type === 'snooze') return <SnoozeSheet key={key} item={request.item} zone={zone} offline={offline} onClose={onClose}
    onSnooze={until => actions.perform(request.item, {type: 'snooze', until})}/>;
  if (request.type === 'activity') return <Sheet key={key} open onClose={onClose} title={request.item.row.title}
    cancelLabel="Close" initialDetent="full">
    <LifeItemDetail item={request.item} zone={zone} offline={offline} actions={actions}/>
  </Sheet>;
  return <SaveSheet key={key} kind={request.type} item={request.item} zone={zone} offline={offline} onClose={onClose}/>;
}
