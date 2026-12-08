import {useEffect, useRef, useState, type ReactNode} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {readCapacityOverrides} from '../../../data/adaptive/capacity-override';
import {authGeneration} from '../../../data/authBoundary';
import {liveClient} from '../../../data/live/client';
import {checked, owner} from '../../../data/live/helpers';
import {getDemoProfile, getMode} from '../../../data/mode';
import {readWeekdayMinutes, saveWeekdayMinutes, weekdayOwner, type WeekdayValue} from '../../../data/study-weekdays';
import type {Settings} from '../../../data/types';
import {addDays, studyDay} from '../../../lib/calendar';
import {formatDuration} from '../../../lib/format';
import {Skeleton, useSnackbar} from '../../../ui/v8';
import {SettingLink, SettingStepper} from './SettingControls';
import {settingsValuesEqual, SettingsSaveError, useSettingsAutoSave} from './useSettingsAutoSave';

const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const asWeek = (value: WeekdayValue, minimum: number): number[] =>
  Array.isArray(value) ? value : Array<number>(7).fill(value ?? minimum);

interface InitialWeekEdit {
  previous: number | null;
  saved: number[];
  actionNo?: number;
}

async function writeWeek(ownerId: string, previous: WeekdayValue, next: number[]) {
  const operationId = crypto.randomUUID();
  if (getMode() === 'demo') return {status: await saveWeekdayMinutes({operationId, ownerId, previous, minutes: next})};
  const db = liveClient(), generation = authGeneration();
  if (await owner(db) !== ownerId || generation !== authGeneration()) throw new Error('Account changed');
  // Retain the existing command's journal receipt to undo a first edit back to a null or scalar value.
  const result = checked(await db.rpc('set_study_weekday_minutes', {
    p_operation_id: operationId, p_expected_owner: ownerId, p_previous: previous, p_minutes: next,
  }));
  if (result.operationId !== operationId || weekdayOwner() !== ownerId || generation !== authGeneration()) throw new Error('Availability could not be verified');
  return result as {status: 'applied' | 'conflict'; actionNo?: number};
}

async function undoInitialWeek(ownerId: string, edit: InitialWeekEdit) {
  if (!settingsValuesEqual(await readWeekdayMinutes(), edit.saved) || weekdayOwner() !== ownerId) {
    throw new SettingsSaveError('Availability changed elsewhere.');
  }
  if (getMode() === 'demo') {
    const key = `lemma.study.weekday-minutes.demo.${getDemoProfile()}`;
    if (edit.previous === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(edit.previous));
    return;
  }
  const db = liveClient(), generation = authGeneration();
  if (await owner(db) !== ownerId || generation !== authGeneration() || !Number.isSafeInteger(edit.actionNo)) throw new Error('Availability could not be undone');
  const {error} = await db.rpc('undo_action', {p_user: ownerId, p_no: edit.actionNo});
  if (error || generation !== authGeneration()) throw new Error('Availability could not be undone');
}

export function WeekdayCapacitySettings({settings, requested = false, onOpen, icon}: {
  settings: Settings; requested?: boolean; onOpen?: () => void; icon?: ReactNode;
}) {
  const ownerId = weekdayOwner(), cache = useQueryClient(), snackbar = useSnackbar();
  const key = ['study-weekdays', ownerId] as const;
  const week = useQuery({queryKey: key, queryFn: readWeekdayMinutes, enabled: !!ownerId});
  const [open, setOpen] = useState(requested);
  const [copying, setCopying] = useState(false);
  const lastRequested = useRef(false);
  const initialEdit = useRef<InitialWeekEdit | null>(null);
  const {value, save, pending} = useSettingsAutoSave<WeekdayValue>({
    value: week.data ?? null,
    equal: settingsValuesEqual,
    persist: async (next, previous) => {
      if (!ownerId || weekdayOwner() !== ownerId) throw new Error('Account changed');
      try {
        if (Array.isArray(next)) {
          const result = await writeWeek(ownerId, previous, next);
          if (result.status === 'conflict') throw new SettingsSaveError('Availability changed elsewhere. The latest values have been loaded.');
          if (result.status !== 'applied') throw new Error('Availability was not saved');
          if (!Array.isArray(previous)) initialEdit.current = {previous, saved: next, actionNo: 'actionNo' in result ? result.actionNo : undefined};
        } else if (initialEdit.current && initialEdit.current.previous === next && settingsValuesEqual(initialEdit.current.saved, previous)) {
          await undoInitialWeek(ownerId, initialEdit.current);
        } else {
          throw new Error('Availability could not be undone');
        }
        const saved = await readWeekdayMinutes();
        if (!settingsValuesEqual(saved, next) || weekdayOwner() !== ownerId) throw new Error('Availability could not be verified');
        cache.setQueryData(key, saved);
      } finally {
        if (weekdayOwner() === ownerId) {
          void cache.invalidateQueries({queryKey: key});
          void cache.invalidateQueries({queryKey: ['atlas-model']});
          void cache.invalidateQueries({queryKey: ['agenda']});
          void cache.invalidateQueries({predicate: query => String(query.queryKey[0]).startsWith('adaptive')});
        }
      }
    },
  });
  useEffect(() => {
    if (requested && !lastRequested.current) {setOpen(true); onOpen?.();}
    lastRequested.current = requested;
  }, [requested, onOpen]);

  const today = studyDay(Date.now(), settings.timeZone, settings.rolloverHour);
  const day = new Date(`${today}T12:00:00Z`).getUTCDay();
  const first = settings.weekStart ?? 1;
  const order = weekdays.map((_, index) => (first + index) % 7);
  const minimum = settings.planning?.daily_minimum_minutes ?? 20;
  const weekValues = asWeek(value, minimum);
  const total = weekValues.reduce((sum, minutes) => sum + minutes, 0);

  async function copyLastWeek() {
    if (copying || pending) return;
    setCopying(true);
    try {
      const start = addDays(today, -7 - (day - first + 7) % 7);
      const overrides = await readCapacityOverrides(start, addDays(start, 6));
      if (weekdayOwner() === ownerId) await save(current => asWeek(current, minimum).map((minutes, index) =>
        overrides[addDays(start, (index - first + 7) % 7)] ?? minutes));
    } catch {
      if (weekdayOwner() === ownerId) snackbar.show({message: 'Could not read last week. Try again.'});
    } finally {setCopying(false);}
  }

  return <div className="v8-settings-capacity">
    <SettingLink id="weekly-capacity" label="Weekly study capacity" value={value === null ? 'Use daily minimum' : `${formatDuration(total)} a week`}
      leading={icon} onOpen={() => setOpen(now => !now)}/>
    {open && <div className="v8-settings-capacity-editor" role="region" aria-label="Weekly study capacity">
      {week.isPending && <Skeleton label="Loading study availability" rows={3}/>}
      {week.isError && <div role="alert">Could not load study availability. <button type="button" className="v8-control" onClick={() => void week.refetch()}>Retry</button></div>}
      {week.isSuccess && <>
        <p className="v8-settings-note">Set minutes for each day. Use 0 on days when you plan no study.</p>
        <div className="v8-setting-grid">{order.map(index => <SettingStepper key={index} id={`capacity-${index}`} label={weekdays[index]} value={weekValues[index]}
          min={0} max={1440} step={15} disabled={copying} onChange={minutes => void save(current =>
            asWeek(current, minimum).map((previous, at) => index === at ? minutes : previous))}/>)}</div>
        <p className="v8-settings-note">Weekly total <strong>{formatDuration(total)}</strong></p>
        <div className="v8-settings-actions">
          <button type="button" className="v8-control" data-setting-id="capacity-copy-monday" disabled={copying} onClick={() => void save(current => Array<number>(7).fill(asWeek(current, minimum)[1]))}>Copy Monday to all</button>
          <button type="button" className="v8-control" data-setting-id="capacity-weekdays" disabled={copying} onClick={() => void save(current => asWeek(current, minimum).map((minutes, index) => index >= 1 && index <= 5 ? 60 : minutes))}>Weekdays 1 h</button>
          <button type="button" className="v8-control" data-setting-id="capacity-weekends" disabled={copying} onClick={() => void save(current => asWeek(current, minimum).map((minutes, index) => index === 0 || index === 6 ? 120 : minutes))}>Weekends 2 h</button>
          <button type="button" className="v8-control" data-setting-id="capacity-copy-last-week" disabled={pending || copying} onClick={() => void copyLastWeek()}>Copy last week</button>
        </div>
      </>}
    </div>}
  </div>;
}
