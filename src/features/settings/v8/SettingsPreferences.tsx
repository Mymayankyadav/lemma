import {Suspense, useRef, useState} from 'react';
import {CalendarDays, Bell, ExternalLink} from 'lucide-react';
import {retryNamed} from '../../../app/lazyModule';
import {cardMode, cardModes} from '../../../data/exam/contract';
import type {NotifyPrefs, Settings} from '../../../data/types';
import {getMode} from '../../../data/mode';
import {usePlanRelease} from '../../../data/usePlanRelease';
import {isFlagOn} from '../../../flags';
import {formatDuration, zoneLongName} from '../../../lib/format';
import {isNative} from '../../../platform/native';
import {requestNotificationPermission} from '../../../platform/permissions';
import {requestTestNotice, serverDelivers} from '../../../platform/push';
import {Chip, Sheet, useSnackbar} from '../../../ui/v8';
import {requestedAlgorithm, type SchedulingAlgorithm} from '../../../../supabase/functions/_shared/agenda/contract';
import {reminderKindRows} from '../v7/reminderKinds';
import {SettingLink, SettingSelect, SettingSlider, SettingStepper, SettingSwitch, SettingTime, SettingsGroup} from './SettingControls';
import {useAutoSaveSettings} from './useAutoSaveSettings';
import {SettingsSaveError} from './useSettingsAutoSave';
import {reminderQuietHours, withDefaultReminderQuietHours} from './reminderQuietHours';
import {captureSettingsOwner, isSettingsOwnerCurrent, settingsOwnerClient} from './settingsOwnerWrite';
import {WeekdayCapacitySettings} from './WeekdayCapacitySettings';

const PhoneReminders = retryNamed(() => import('../v7/PhoneSettings'), module => module.PhoneReminders);
const PhonePlanning = retryNamed(() => import('../v7/PhoneSettings'), module => module.PhonePlanning);

export const settingWeekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const focusModes = [{value: 'pomodoro', label: 'Pomodoro'}, {value: 'flowtime', label: 'Flowtime'}, {value: 'open', label: 'Open'}] as const;
const weekdays = settingWeekdays.map((label, value) => ({value, label}));
const minutes = (value: number) => `${value} min`;

export const focusPresets = [[25, 5], [50, 10], [90, 15]].map(([focusMinutes, breakMinutes]) => ({
  id: `focus-preset-${focusMinutes}`,
  label: `${focusMinutes} minutes focus, ${breakMinutes} minutes break`,
  focusMinutes,
  breakMinutes,
}));

export function focusPresetSelected(focus: Settings['focusDefaults'], {focusMinutes, breakMinutes}: (typeof focusPresets)[number]) {
  return (focus?.mode ?? 'pomodoro') === 'pomodoro' &&
    (focus?.focus_minutes ?? 25) === focusMinutes && (focus?.break_minutes ?? 5) === breakMinutes;
}

export function StudyPreferences({settings}: {settings: Settings}) {
  const {settings: current, update} = useAutoSaveSettings(settings);
  const {focusDefaults: focus, reviewBudget: budget, attention} = current;
  return <div className="v7-settings-body">
    <SettingsGroup title="Memory" note="Higher recall schedules reviews more often.">
      <SettingSlider id="target-recall" label="Target recall" min={80} max={97} value={Math.round(current.desiredRetention * 100)}
        format={value => `${value}%`} onChange={value => void update({desiredRetention: value / 100})}/>
      <SettingStepper id="new-cards-a-day" label="New cards a day" min={0} max={200} value={current.newPerDay}
        onChange={value => void update({newPerDay: value})}/>
    </SettingsGroup>
    <SettingsGroup title="Focus defaults">
      <SettingSelect id="focus-mode" label="Default mode" value={focus.mode} options={focusModes}
        onChange={mode => void update({focusDefaults: {mode}})}/>
      <div className="v8-settings-actions" aria-label="Focus presets" role="group">
        {focusPresets.map(preset => {
          const {id, label, focusMinutes, breakMinutes} = preset;
          return <Chip key={id} data-setting-id={id} selected={focusPresetSelected(focus, preset)} aria-label={label}
            onClick={() => void update({focusDefaults: {mode: 'pomodoro', focus_minutes: focusMinutes, break_minutes: breakMinutes}})}>
            {focusMinutes} / {breakMinutes} min
          </Chip>;
        })}
      </div>
      <div className="v8-setting-grid">
        <SettingStepper id="focus-length" label="Focus minutes" value={focus.focus_minutes} min={1} max={480}
          onChange={focus_minutes => void update({focusDefaults: {focus_minutes}})}/>
        <SettingStepper id="break-length" label="Break minutes" value={focus.break_minutes} min={1} max={180}
          onChange={break_minutes => void update({focusDefaults: {break_minutes}})}/>
        <SettingStepper id="long-break" label="Long break minutes" value={focus.long_break_minutes} min={1} max={240}
          onChange={long_break_minutes => void update({focusDefaults: {long_break_minutes}})}/>
        <SettingStepper id="focus-cycles" label="Cycles before long break" value={focus.cycles} min={1} max={24}
          onChange={cycles => void update({focusDefaults: {cycles}})}/>
      </div>
      <SettingSwitch id="focus-drift" label="Ask about drifting during focus" checked={attention.drift_prompt}
        onChange={drift_prompt => void update({attention: {drift_prompt}})}/>
      <SettingSwitch id="focus-urges" label="Ask about urges to switch" checked={attention.urge_prompt}
        onChange={urge_prompt => void update({attention: {urge_prompt}})}/>
      <SettingSlider id="flowtime-break-ratio" label="Flowtime break ratio" value={Math.round(focus.flowtime_break_ratio * 100)} min={1} max={100}
        format={value => `${value}%`} onChange={value => void update({focusDefaults: {flowtime_break_ratio: value / 100}})}/>
      <SettingStepper id="long-session-guard" label="Long-session guard" value={focus.long_session_guard_minutes} min={30} max={720} step={5}
        format={minutes} onChange={long_session_guard_minutes => void update({focusDefaults: {long_session_guard_minutes}})}/>
    </SettingsGroup>
    <SettingsGroup title="Review time">
      <div className="v8-setting-grid">
        <SettingStepper id="review-cards" label="Cards a day" value={budget.cards} min={0} max={2000}
          onChange={cards => void update({reviewBudget: {cards}})}/>
        <SettingStepper id="review-minutes" label="Minutes a day" value={budget.minutes} min={0} max={720}
          onChange={minutes => void update({reviewBudget: {minutes}})}/>
      </div>
      <SettingSwitch id="reserve-review-time" label="Keep review time in day plans" checked={budget.reserve_in_plans}
        onChange={reserve_in_plans => void update({reviewBudget: {reserve_in_plans}})}/>
    </SettingsGroup>
  </div>;
}

export function PlanningPreferences({settings, capacityRequested, onCapacityOpen}: {
  settings: Settings; capacityRequested?: boolean; onCapacityOpen?: () => void;
}) {
  const {settings: current, update} = useAutoSaveSettings(settings, (next, previous) => {
    const {window_start, window_end} = next.planning;
    if ((window_start !== previous.planning.window_start || window_end !== previous.planning.window_end) && window_start >= window_end) {
      throw new SettingsSaveError('The day has to end after it starts.');
    }
  });
  const agendaReleased = usePlanRelease('atlasAgendaV1');
  const algorithm = requestedAlgorithm(current.schedulingAlgorithm, agendaReleased);
  const planning = current.planning;
  return <div className="v7-settings-body">
    <SettingsGroup title="Study availability">
      <SettingStepper id="daily-minimum" label="Daily minimum" value={planning.daily_minimum_minutes} min={0} max={600} step={5}
        format={value => value ? formatDuration(value) : 'None'} onChange={daily_minimum_minutes => void update({planning: {daily_minimum_minutes}})}/>
      <div className="v8-setting-grid">
        <SettingTime id="day-starts" label="Day starts" value={planning.window_start} onChange={window_start => void update({planning: {window_start}})}/>
        <SettingTime id="day-ends" label="Day ends" value={planning.window_end} onChange={window_end => void update({planning: {window_end}})}/>
      </div>
      <SettingSwitch id="daily-intention" label="Ask for an intention each morning" checked={planning.daily_intention}
        onChange={daily_intention => void update({planning: {daily_intention}})}/>
      <WeekdayCapacitySettings settings={current} requested={capacityRequested} onOpen={onCapacityOpen} icon={<CalendarDays size={20}/>}/>
    </SettingsGroup>
    <SettingsGroup title="Scheduling">
      {agendaReleased && <SettingSelect id="scheduling-algorithm" label="Scheduling algorithm" value={algorithm}
        options={[{value: 'new', label: 'New'}, {value: 'legacy', label: 'Legacy'}] as const}
        onChange={(schedulingAlgorithm: SchedulingAlgorithm) => void update({schedulingAlgorithm})}/>}
      {isFlagOn('examMode') && <SettingSelect id="exam-card-creation" label="Card creation during exam prep" value={cardMode(planning.exam_card_mode)}
        options={cardModes} onChange={exam_card_mode => void update({planning: {exam_card_mode}})}/>}
      <div className="v8-setting-grid">
        <SettingStepper id="gap-between-blocks" label="Gap between blocks" value={planning.gap_minutes} min={0} max={120} step={5}
          format={minutes} onChange={gap_minutes => void update({planning: {gap_minutes}})}/>
        <SettingStepper id="longest-stretch" label="Longest stretch of study" value={planning.max_consecutive_minutes} min={15} max={600} step={5}
          format={minutes} onChange={max_consecutive_minutes => void update({planning: {max_consecutive_minutes}})}/>
      </div>
    </SettingsGroup>
    <SettingsGroup title="Calendar">
      <SettingSelect id="week-start" label="Week starts on" value={current.weekStart} options={weekdays} onChange={weekStart => void update({weekStart})}/>
      <SettingSelect id="time-display" label="Time display" value={current.clock24h ? '24' : '12'}
        options={[{value: '24', label: '24-hour'}, {value: '12', label: '12-hour'}]}
        onChange={display => void update({clock24h: display === '24'})}/>
    </SettingsGroup>
    {isNative() && <Suspense fallback={null}><PhonePlanning/></Suspense>}
  </div>;
}

const scheduleOptions = [
  {value: 'live', label: 'As things happen'}, {value: 'daily', label: 'Daily summary'}, {value: 'weekly', label: 'Weekly digest'},
] as const;

export function browserNotificationLabel() {
  if (typeof Notification === 'undefined') return 'Unavailable in this browser';
  return Notification.permission === 'granted' ? 'Allowed' : Notification.permission === 'denied' ? 'Blocked' : 'Ask first';
}

export function ReminderPreferences({settings}: {settings: Settings}) {
  const {settings: current, update} = useAutoSaveSettings(settings);
  const snackbar = useSnackbar();
  const [browserHelp, setBrowserHelp] = useState(false);
  const value = current.notify ?? {};
  const enabled = value.enabled === true;
  const masterChoice = useRef(enabled);
  masterChoice.current = enabled;
  const disabled = !enabled;
  const app = isNative(), server = app && getMode() === 'live' && serverDelivers();
  const rows = reminderKindRows(app, server);
  const {range: quiet, serverOnly} = reminderQuietHours(value, app, server);
  const quietNote = enabled && (!quiet || quiet.start === quiet.end) ? 'No quiet hours set.' :
    serverOnly ? 'Server reminders pause during these hours. Change either time to apply quiet hours to time blocks on this phone.' :
      'Pause reminders during these hours.';
  const digest = {weekday: 0 as NonNullable<NotifyPrefs['digest']>['weekday'], time: '09:00', ...value.digest};

  function toggleReminders(on: boolean) {
    const scope = captureSettingsOwner();
    masterChoice.current = on;
    void update(current => ({notify: {enabled: on,
      ...(on && (!current.notify?.mode || current.notify.mode === 'off') ? {mode: 'daily'} : {}),
      ...(on ? {quiet: withDefaultReminderQuietHours(current.notify?.quiet)} : {}),
    }})).then(saved => { if (saved && on && masterChoice.current && isSettingsOwnerCurrent(scope)) void requestNotificationPermission(); });
  }

  async function sendTest() {
    const scope = captureSettingsOwner();
    try {
      const {db, verify} = await settingsOwnerClient(scope);
      await requestTestNotice(() => Promise.resolve(db));
      verify();snackbar.show({message: 'Test reminder sent.'});
    } catch (error) {
      if (isSettingsOwnerCurrent(scope)) snackbar.show({message: error instanceof Error && error.message ? error.message : 'Could not send a test reminder.'});
    }
  }

  return <div className="v7-settings-body">
    <SettingsGroup title="Schedule" note={<>Times use {settings.timeZone ? zoneLongName(settings.timeZone) : 'your device’s time zone'}.</>}>
      <SettingSwitch id="allow-reminders" label="Allow reminders" checked={enabled} onChange={toggleReminders}/>
      {disabled && <p className="v8-settings-note" role="status">Reminders are off.</p>}
      <SettingSelect id="reminder-schedule" label="Schedule" disabled={disabled} value={value.mode ?? 'off'}
        options={value.mode === 'off' || !value.mode ? [{value: 'off', label: 'Off'}, ...scheduleOptions] : scheduleOptions}
        onChange={mode => void update({notify: {mode}})}/>
      <div className="v8-setting-grid">
        <SettingTime id="preferred-study-time" label="Preferred study time" disabled={disabled} value={value.studyTime ?? '09:00'}
          onChange={studyTime => void update({notify: {studyTime}})}/>
        <SettingStepper id="reminder-daily-cap" label="Maximum per day" disabled={disabled} value={value.maxPerDay ?? 5} min={1} max={50}
          onChange={maxPerDay => void update({notify: {maxPerDay}})}/>
      </div>
    </SettingsGroup>
    <SettingsGroup title="Remind me about">
      {rows.switches.map(({key, label}) => <SettingSwitch key={key} id={`reminder-kind-${key}`} label={label} checked={value.kinds?.[key] ?? false}
        disabled={disabled} onChange={next => void update({notify: {kinds: {[key]: next}}})}/>)}
      {rows.proposalsSwitch && <SettingSwitch id="reminder-card-proposals" label="New card proposals" checked={value.approveCards === true}
        disabled={disabled} onChange={approveCards => void update({notify: {approveCards}})}/>}
      <SettingSelect id="due-threshold" label="When cards due reach" value={value.dueThreshold ?? 10} disabled={disabled}
        options={([1, 10, 25, 50] as const).map(value => ({value, label: `${value} ${value === 1 ? 'card' : 'cards'}`}))}
        onChange={dueThreshold => void update({notify: {dueThreshold}})}/>
    </SettingsGroup>
    {isFlagOn('examMode') && (!app || server) && <SettingsGroup title="Exam reminders">
      <SettingSwitch id="reminder-kind-examMorning" label="Morning of the exam" checked={value.kinds?.examMorning === true} disabled={disabled}
        onChange={examMorning => void update({notify: {kinds: {examMorning}}})}/>
      <SettingSwitch id="reminder-kind-examFollowup" label="Ask how the exam went" checked={value.kinds?.examFollowup === true} disabled={disabled}
        onChange={examFollowup => void update({notify: {kinds: {examFollowup}}})}/>
    </SettingsGroup>}
    <SettingsGroup title="Quiet hours" id="quiet-hours" note={quietNote}>
      <div className="v8-setting-grid">
        <SettingTime id="quiet-hours-start" label="Starts" value={quiet?.start ?? ''} disabled={disabled} onChange={start => void update(current => ({
          notify: {quiet: {...withDefaultReminderQuietHours(current.notify?.quiet), start}},
        }))}/>
        <SettingTime id="quiet-hours-end" label="Ends" value={quiet?.end ?? ''} disabled={disabled} onChange={end => void update(current => ({
          notify: {quiet: {...withDefaultReminderQuietHours(current.notify?.quiet), end}},
        }))}/>
      </div>
    </SettingsGroup>
    <SettingsGroup title="Weekly digest">
      <div className="v8-setting-grid">
        <SettingSelect id="digest-day" label="Day" value={digest.weekday} options={weekdays} disabled={disabled}
          onChange={weekday => void update(current => ({notify: {digest: {
            weekday: weekday as typeof digest.weekday, time: current.notify?.digest?.time ?? '09:00',
          }}}))}/>
        <SettingTime id="digest-time" label="Time" value={digest.time} disabled={disabled} onChange={time => void update(current => ({
          notify: {digest: {weekday: current.notify?.digest?.weekday ?? 0, time}},
        }))}/>
      </div>
    </SettingsGroup>
    {server && <SettingsGroup title="Test reminder">
      <div className="v8-settings-actions" data-setting-id="send-test-reminder">
        <button className="v8-control" type="button" disabled={disabled} onClick={() => void sendTest()}><Bell size={18}/>Send a test reminder</button>
      </div>
    </SettingsGroup>}
    {app && <Suspense fallback={null}><PhoneReminders remindersEnabled={enabled}/></Suspense>}
    {app && !server && <SettingsGroup title="In your Inbox on this phone">
      <p className="v8-settings-note">{rows.inbox.join(' · ')}</p>
    </SettingsGroup>}
    {!app && <SettingsGroup title="On this device">
      <SettingLink id="system-notification-settings" label="System notification settings" value={browserNotificationLabel()}
        leading={<ExternalLink size={18}/>} onOpen={() => setBrowserHelp(true)}/>
      <Sheet open={browserHelp} onClose={() => setBrowserHelp(false)} title="System notification settings" cancelLabel="Done" initialDetent="peek">
        <p>Open your browser’s site settings for Lemma to manage notification permission. You can also choose how your browser alerts you in your device’s notification settings.</p>
      </Sheet>
    </SettingsGroup>}
  </div>;
}
