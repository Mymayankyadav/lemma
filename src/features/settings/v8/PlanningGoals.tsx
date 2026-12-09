import {useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {useSearchParams} from 'react-router';
import {authGeneration, onAccountChange} from '../../../data/authBoundary';
import {useSettings, useSubjects} from '../../../data/hooks';
import {getMode} from '../../../data/mode';
import {getGoalApi, type GoalRecord, type GoalPeriod, type NewGoal} from '../../../data/study-goals';
import {readWeekdayMinutes, weekdayOwner} from '../../../data/study-weekdays';
import {formatDuration, ownerZone} from '../../../lib/format';
import {dayKey} from '../../calendar/model';
import {goalDates} from '../../insights/v7/GoalEditor';
import {Banner, Segmented, Skeleton, useSnackbar, useUndo} from '../../../ui/v8';
import {restoreChangedSettings, settingsValuesEqual, SettingsSaveError, useSettingsAutoSave} from './useSettingsAutoSave';
import {captureSettingsOwner, isSettingsOwnerCurrent, type SettingsOwnerScope} from './settingsOwnerWrite';
import {cacheStudyRecord, changedStudyFields, settingsGoalWrites} from './studySettingsWrites';
import './planning-goals.css';

const goalValue = (goal: GoalRecord): NewGoal => ({
  period: goal.period, startDate: goal.startDate, endDate: goal.endDate,
  timeZone: goal.timeZone, targetMinutes: goal.targetMinutes,
  subjectId: goal.subjectId ?? null, projectId: goal.projectId ?? null,
});

/** Shared with Settings search and the capacity warning; one cache for goal rows. */
export function planningGoalsQuery(generation = authGeneration()) {
  return {queryKey: ['settings-goals-v8', getMode(), generation] as const, queryFn: async () => {
    const api = getGoalApi(), rows: GoalRecord[] = [], cursors = new Set<string>();
    let cursor: string | null = null;
    do {
      const page = await api.listGoals({includeArchived: true, limit: 50, cursor});
      rows.push(...page.items); cursor = page.nextCursor;
      if (cursor && cursors.has(cursor)) throw new Error('Could not finish loading goals.');
      if (cursor) cursors.add(cursor);
    } while (cursor);
    return rows;
  }};
}

function GoalFields({value, onChange, disabled = false, weekStart}: {
  value: NewGoal; onChange: (change: (current: NewGoal) => NewGoal) => void; disabled?: boolean; weekStart: number;
}) {
  const subjects = useSubjects();
  const changePeriod = (period: GoalPeriod) => onChange(current => ({...current, period,
    ...goalDates(dayKey(new Date(), current.timeZone), period, weekStart)}));
  return <fieldset className="settings-goal-fields" disabled={disabled}>
    <legend className="v7-sr-only">Goal settings</legend>
    <div data-setting-id="goal-period"><Segmented label="Goal period" value={value.period}
      options={[{value: 'week', label: 'Week'}, {value: 'month', label: 'Month'}, {value: 'custom', label: 'Custom'}]}
      onChange={changePeriod}/></div>
    {value.period === 'custom' ? <div className="settings-goal-dates">
      <label>Starts<input className="v8-control" type="date" value={value.startDate}
        onChange={event => {const startDate = event.currentTarget.value; if (startDate) onChange(current => ({...current,
          startDate, endDate: current.endDate < startDate ? startDate : current.endDate}));}}/></label>
      <label>Ends<input className="v8-control" type="date" min={value.startDate} value={value.endDate}
        onChange={event => {const endDate = event.currentTarget.value; if (endDate) onChange(current => ({...current, endDate}));}}/></label>
    </div> : <p>{value.startDate} – {value.endDate}</p>}
    <div data-setting-id="goal-target" className="settings-goal-target">
      <label htmlFor="settings-goal-minutes">Focus target <strong>{formatDuration(value.targetMinutes)}</strong></label>
      <div className="settings-goal-stepper">
        <button type="button" className="v8-control" aria-label="Decrease focus target" disabled={disabled || value.targetMinutes <= 5}
          onClick={() => onChange(current => ({...current, targetMinutes: Math.max(5, current.targetMinutes - 5)}))}>−</button>
        <input id="settings-goal-minutes" type="range" min={5} max={Math.max(2400, value.targetMinutes)} step={5}
          value={value.targetMinutes} onChange={event => {const targetMinutes = Number(event.currentTarget.value);
            onChange(current => ({...current, targetMinutes}));}}/>
        <button type="button" className="v8-control" aria-label="Increase focus target" disabled={disabled || value.targetMinutes >= 100000}
          onClick={() => onChange(current => ({...current, targetMinutes: Math.min(100000, current.targetMinutes + 5)}))}>+</button>
      </div>
    </div>
    {!value.projectId && <label data-setting-id="goal-subject">Subject
      <select className="v8-control" value={value.subjectId ?? ''} onChange={event => {
        const subjectId = event.currentTarget.value || null; onChange(current => ({...current, subjectId}));
      }}><option value="">All subjects</option>{subjects.data?.map(subject => <option key={subject.id} value={subject.id}>{subject.name}</option>)}</select>
    </label>}
    <p className="v7-meta">{value.timeZone} · {value.projectId ? 'This path' : 'Across your paths'}</p>
  </fieldset>;
}

function EditGoal({goal, generation, onSaved, onClose, weekStart}: {
  goal: GoalRecord; generation: number; onSaved: (goal: GoalRecord, scope: SettingsOwnerScope) => Promise<boolean>;
  onClose: () => void; weekStart: number;
}) {
  const latest = useRef(goal);
  if (goal.version > latest.current.version) latest.current = goal;
  const edit = useSettingsAutoSave({value: goalValue(goal), equal: settingsValuesEqual, restore: restoreChangedSettings,
    persist: async (next, previous) => {
      if (generation !== authGeneration()) throw new SettingsSaveError('The signed-in account changed.');
      if (next.endDate < next.startDate) throw new SettingsSaveError('The goal must end on or after its start.');
      const scope = captureSettingsOwner();
      const patch = changedStudyFields(previous, next);
      const {record} = await settingsGoalWrites(scope).updateGoal(goal.id, latest.current.version, patch);
      if (record.version > latest.current.version) latest.current = record;
      await onSaved(record, scope);
    }});
  return <section aria-label="Edit goal" className="settings-goal-editor">
    <div className="settings-goal-heading"><h3>Edit goal</h3><button type="button" className="v8-control" onClick={onClose}>Done</button></div>
    <p>Changes save as you make them.</p>
    <GoalFields value={edit.value} onChange={next => {void edit.save(next);}} weekStart={weekStart}/>
    {edit.pending && <p role="status">Saving goal…</p>}
  </section>;
}

function NewGoalForm({generation, onCreated, onClose, weekStart, zone}: {
  generation: number; onCreated: (goal: GoalRecord, scope: SettingsOwnerScope) => Promise<void>;
  onClose: () => void; weekStart: number; zone: string;
}) {
  const [value, setValue] = useState<NewGoal>(() => ({period: 'week', targetMinutes: 300, timeZone: zone,
    ...goalDates(dayKey(new Date(), zone), 'week', weekStart), subjectId: null, projectId: null}));
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const lock = useRef(false);
  async function create() {
    if (lock.current || generation !== authGeneration()) return;
    lock.current = true; setBusy(true); setError('');
    try {
      const scope = captureSettingsOwner();
      const {record} = await settingsGoalWrites(scope).createGoal(value);
      await onCreated(record, scope);
    } catch (failure) {
      if (generation === authGeneration()) setError(failure instanceof Error ? failure.message : 'Could not create the goal.');
    } finally {lock.current = false; setBusy(false);}
  }
  return <form className="settings-goal-editor" aria-label="New goal" onSubmit={event => {event.preventDefault(); void create();}}>
    <div className="settings-goal-heading"><h3>Add a goal</h3><button type="button" className="v8-control" disabled={busy} onClick={onClose}>Cancel</button></div>
    <GoalFields value={value} onChange={setValue} disabled={busy} weekStart={weekStart}/>
    {error && <p role="alert">{error}</p>}
    <button type="submit" className="v8-control v8-action-button" disabled={busy || value.endDate < value.startDate}>{busy ? 'Creating…' : 'Create goal'}</button>
  </form>;
}

/** One editable goal source in Settings; uses the existing versioned goal command API. */
export function PlanningGoalsV8() {
  const generation = useSyncExternalStore(onAccountChange, authGeneration, authGeneration);
  return <Goals key={generation + ':' + getMode()} generation={generation}/>;
}

function Goals({generation}: {generation: number}) {
  const settings = useSettings(), subjects = useSubjects(), cache = useQueryClient();
  const [params, setParams] = useSearchParams();
  const undo = useUndo(), snackbar = useSnackbar();
  const [creating, setCreating] = useState(false), [busy, setBusy] = useState<string | null>(null);
  const operation = useRef(false);
  const options = planningGoalsQuery(generation), key = options.queryKey;
  const capacityOwner = weekdayOwner();
  const capacityQuery = useQuery({queryKey: ['study-weekdays', capacityOwner], queryFn: readWeekdayMinutes, enabled: !!capacityOwner});
  const query = useQuery(options);
  const selected = query.data?.find(goal => goal.id === params.get('goal') && !goal.archivedAt);
  function select(id: string | null) {
    const next = new URLSearchParams(params);
    if (id) next.set('goal', id); else {next.delete('goal'); if (next.get('setting') === 'goal-target') next.delete('setting');}
    setParams(next, {replace: true});
  }
  function saved(goal: GoalRecord, scope: SettingsOwnerScope) {
    return cacheStudyRecord(cache, key, goal, () => generation === authGeneration() && isSettingsOwnerCurrent(scope));
  }
  function archive(goal: GoalRecord) {
    if (operation.current || generation !== authGeneration()) return;
    const scope = captureSettingsOwner();
    operation.current = true; setBusy(goal.id);
    let archived: GoalRecord | undefined;
    undo({message: 'Goal archived', apply: async () => {
      try {
        archived = (await settingsGoalWrites(scope).archiveGoal(goal.id, goal.version)).record;
        if (await saved(archived, scope) && params.get('goal') === goal.id) select(null);
      } finally {operation.current = false; setBusy(null);}
    }, revert: async () => {
      if (!archived || !isSettingsOwnerCurrent(scope)) return;
      const {record} = await settingsGoalWrites(scope).restoreGoal(archived.id, archived.version);
      await saved(record, scope);
    }, onError: failure => {
      if (generation === authGeneration()) snackbar.show({message: failure instanceof Error ? failure.message : 'Could not change the goal.'});
    }});
  }
  async function restore(goal: GoalRecord) {
    if (operation.current || generation !== authGeneration()) return;
    const scope = captureSettingsOwner();
    operation.current = true; setBusy(goal.id);
    try {
      const {record} = await settingsGoalWrites(scope).restoreGoal(goal.id, goal.version);
      if (await saved(record, scope)) snackbar.show({message: 'Goal restored'});
    } catch (failure) {
      if (isSettingsOwnerCurrent(scope)) snackbar.show({message: failure instanceof Error ? failure.message : 'Could not restore the goal.'});
    }
    finally {operation.current = false; setBusy(null);}
  }
  const active = query.data?.filter(goal => !goal.archivedAt) ?? [], archived = query.data?.filter(goal => goal.archivedAt) ?? [];
  const weekStart = settings.data?.weekStart ?? 1;
  const capacity = typeof capacityQuery.data === 'number' ? capacityQuery.data * 7 :
    capacityQuery.data?.reduce((sum, value) => sum + value, 0);
  const today = dayKey(new Date(), ownerZone(settings.data));
  const currentWeeklyTarget = active.filter(goal => goal.period === 'week' && goal.startDate <= today && goal.endDate >= today)
    .reduce((sum, goal) => sum + goal.targetMinutes, 0);
  // Search can open the first existing goal without manufacturing a second editor.
  useEffect(() => {
    if (params.get('setting') === 'goal-target' && !params.get('goal') && active[0]) select(active[0].id);
  });
  return <section aria-label="Goals" className="settings-goals-v8" data-setting-id="study-goals">
    <div className="settings-goal-heading"><h2>Goals</h2><button type="button" className="v8-control" onClick={() => {select(null); setCreating(true);}}>Add a goal</button></div>
    {query.isPending && <Skeleton rows={2} label="Loading goals"/>}
    {query.isError && <Banner kind="error" title="Could not load goals" onRetry={() => {void query.refetch();}}/>}
    {capacity !== undefined && currentWeeklyTarget > capacity && <p className="settings-goal-warning" role="status">
      This week’s goals total {formatDuration(currentWeeklyTarget)}; your capacity is {formatDuration(capacity)}. Goals can share study time when their scopes overlap.
    </p>}
    {query.data && !active.length && <p>No goals yet. Add a target for your study time.</p>}
    <ul>{active.map(goal => <li key={goal.id} data-goal-id={goal.id}>
      <button type="button" className="v8-control settings-goal-open" aria-label={'Edit ' + (goal.period === 'week' ? 'weekly' : goal.period === 'month' ? 'monthly' : 'custom') + ' goal ' + goal.startDate}
        onClick={() => {setCreating(false); select(goal.id);}}>
        <strong>{goal.period === 'week' ? 'Weekly' : goal.period === 'month' ? 'Monthly' : 'Custom'} · {formatDuration(goal.targetMinutes)}</strong>
        <span>{subjects.data?.find(subject => subject.id === goal.subjectId)?.name ?? 'All subjects'} · {goal.startDate} – {goal.endDate}</span>
      </button>
      <button type="button" className="v8-control" aria-label={'Archive goal ' + goal.startDate} disabled={busy !== null || selected?.id === goal.id}
        data-setting-id={`goal-archive-${goal.id}`} onClick={() => archive(goal)}>Archive</button>
    </li>)}</ul>
    {selected && <EditGoal key={selected.id} goal={selected} generation={generation} onSaved={saved} onClose={() => select(null)} weekStart={weekStart}/>}
    {creating && <NewGoalForm generation={generation} weekStart={weekStart} zone={ownerZone(settings.data)} onClose={() => setCreating(false)}
      onCreated={async (goal, scope) => {
        if (await saved(goal, scope)) {setCreating(false); select(goal.id); snackbar.show({message: 'Goal created'});}
      }}/>}
    {!!archived.length && <details data-setting-id="archived-goals"><summary>Archived goals ({archived.length})</summary><ul>{archived.map(goal => <li key={goal.id}>
      <span>{goal.startDate} · {formatDuration(goal.targetMinutes)}</span><button type="button" className="v8-control" disabled={busy !== null}
        aria-label={'Restore goal ' + goal.startDate} data-setting-id={`goal-restore-${goal.id}`} onClick={() => {void restore(goal);}}>Restore</button>
    </li>)}</ul></details>}
  </section>;
}
