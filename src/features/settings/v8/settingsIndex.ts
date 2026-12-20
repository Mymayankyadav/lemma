import type {Settings} from '../../../data/types';
import type {IntegrationState} from '../../../data/life/integrations';
import type {NotifyPrefs, Subject} from '../../../data/types';
import type {GoalRecord} from '../../../data/study-goals';
import type {PresetRecord} from '../../../data/presets';
import type {SiteAccessEntry} from '../../../contracts';
import type {AtlasSettings} from '../../../../supabase/functions/_shared/adaptive/policy';
import {requestedAlgorithm} from '../../../../supabase/functions/_shared/agenda/contract';
import {cardModes} from '../../../data/exam/contract';
import {formatDateTime, formatDuration} from '../../../lib/format';
import type {DeviceCalendar} from '../../../platform/bridge';
import {colourThemes} from '../../../styles/colourThemes';
import type {useTutorInputPreferences} from '../../tutor/input/inputPreferences';
import type {useWritingAidPreferences} from '../../tutor/writingAid/preferences';
import {browserLinkLabels} from '../../mini/browserPreferences';
import {browserLinksTitle, nativeBrowserSettingsTitle, type BrowserSettingsState} from '../browserSettings';
import {moneyGrantSettingId} from '../../security/activeMoneyGrants';
import {phoneStatus, type SecuritySnapshot} from '../../security/data';
import {browserFillSettings, passwordFillSitePrefix, passwordFillSites} from '../../security/BrowserSafety';
import type {RuleSnapshot} from '../../security/rules/model';
import {revokeAllGrantsLabel} from '../../security/revokeAllGrants';
import {scopedTutorGrantSettingId, type ScopedTutorGrant} from '../../security/tutorGrants';
import {REMINDER_KINDS, reminderKindRows} from '../v7/reminderKinds';
import {busyCalendarSettingPrefix, deviceCalendarLabel} from '../v7/PhoneSettings';
import type {appearanceEffects} from './Appearance';
import {activeColourTheme, colourThemeName, themeModeLabels, type resolveAppearancePreferences} from './appearancePreferences';
import {captureTokenExpiry, captureTokenSettingId, captureTokenState, type CaptureTokenMetadata} from './captureTokenMetadata';
import {subjectColour} from './Subjects';
import {atlasTuningRows} from './SettingsDiagnostics';
import {focusPresets, focusPresetSelected} from './SettingsPreferences';
import {reminderQuietHours} from './reminderQuietHours';
import {tutorConnectorStatus} from './TutorConnector';
import {writingAidModeOptions, writingAidSurfaceAvailable, writingAidSurfaces} from './TutorInput';
import {readShowArtwork} from '../../../ui/v12/Artwork';
import {v12On} from '../../../ui/v12/flag';

export const settingSections = {
  appearance: 'Appearance', tutor: 'Tutor', study: 'Study and review', planning: 'Planning', reminders: 'Reminders',
  subjects: 'Subjects', data: 'Data and account', advanced: 'Advanced', security: 'Security', integrations: 'Integrations',
  privacy: 'Privacy', browser: 'Browser',
};
export type SettingSection = keyof typeof settingSections;

export const settingsGroups: ReadonlyArray<{title: string; sections: readonly SettingSection[]}> = [
  {title: 'You and Lemma', sections: ['data']},
  {title: 'Study', sections: ['tutor', 'study', 'planning', 'subjects', 'reminders']},
  {title: 'Privacy and security', sections: ['security', 'privacy', 'integrations', 'browser']},
  {title: 'Appearance and accessibility', sections: ['appearance']},
  {title: 'Advanced', sections: ['advanced']},
];

export const securityTitles = {
  connections: 'Connections', sites: 'Sites Claude may use', devices: 'Devices', passkeys: 'Passkeys',
  audit: 'What Claude saw', rules: 'Site rules', 'browser-safety': 'Browser safety', blocked: 'Blocked for AI',
} as const;

export type SearchSetting = {
  id: string;
  label: string;
  breadcrumb: readonly string[];
  href: string;
  synonyms: string;
  value?: string;
  anchor: string;
  focusLabel?: string;
  focusGroup?: string;
};

type Options = {
  group?: string; params?: Record<string, string>; label?: string; anchor?: string; value?: string;
};

function setting(section: SettingSection | 'home', id: string, label: string, synonyms: string, options: Options = {}): SearchSetting {
  const {group, params = {}, value, anchor = id} = options;
  const href = new URLSearchParams(section === 'home' ? params : {section, ...params});
  href.set('setting', id);
  return {id, label, breadcrumb: ['Settings', ...(section === 'home' ? [] : [settingSections[section]]), ...(group ? [group] : [])],
    href: `/settings?${href}`, synonyms, value, anchor, focusLabel: options.label ?? label, focusGroup: group};
}

export type SettingsIndexContext = {
  settings?: Settings;
  subjects?: readonly Subject[];
  goals?: readonly GoalRecord[];
  activities?: readonly PresetRecord[];
  integrations?: readonly IntegrationState[];
  weeklyCapacity?: readonly number[] | number | null;
  life: boolean;
  universalSearch?: boolean;
  browser?: BrowserSettingsState;
  captureTokens: boolean;
  captureDevices?: readonly CaptureTokenMetadata[];
  beta: boolean;
  osNavigation: 'A' | 'B' | null;
  tutorChat: boolean;
  agenda: boolean;
  exam: boolean;
  atlas: boolean;
  atlasValues?: AtlasSettings;
  demo: boolean;
  pad: boolean;
  native: boolean;
  allowSecurityRecordNames?: boolean;
  moneyChat?: boolean;
  nativePlanning?: {studyMode?: boolean; calendarSync: boolean; busyCalendars: readonly string[]; calendars?: readonly DeviceCalendar[]};
  serverReminders: boolean;
  notificationPermission?: string;
  exactAlarmAccess?: string;
  appearance: ReturnType<typeof resolveAppearancePreferences>;
  effects: ReturnType<typeof appearanceEffects>;
  muted: boolean;
  systemNight: boolean;
  hideLife: boolean;
  math: ReturnType<typeof useTutorInputPreferences>;
  writing: ReturnType<typeof useWritingAidPreferences>;
  writingFull: boolean;
  writingExpanded: boolean;
  writingPersonalization: boolean;
  style?: string;
  security?: {connections?: string; sites?: string; devices?: string; passkeys?: string; snapshot?: SecuritySnapshot;
    moneyGrants?: readonly {id: string; label: string}[];
    siteRows?: readonly SiteAccessEntry[]; browserRules?: RuleSnapshot; tutorGrants?: readonly ScopedTutorGrant[]};
};

const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const switchValue = (checked: boolean | undefined) => checked === undefined ? undefined : checked ? 'On' : 'Off';
const duration = (minutes: number) => minutes ? formatDuration(minutes) : 'None';
const studyFocus = {pomodoro: 'Pomodoro', flowtime: 'Flowtime', open: 'Open'};
const schedules = {off: 'Off', live: 'As things happen', daily: 'Daily summary', weekly: 'Weekly digest'};
const sectionsKeywords: Record<SettingSection, string> = {
  appearance: 'visual display customize dark mode colours color themes font accessibility',
  tutor: 'chat teaching Claude ChatGPT connector', study: 'study defaults review memory retention FSRS advanced study',
  planning: 'calendar scheduling capacity goals availability', reminders: 'notifications alerts reminders push quiet hours digest',
  subjects: 'fields disciplines labels symbols', data: 'account storage data export backup', advanced: 'beta testing navigation diagnostics about',
  security: 'privacy grants access permissions passkeys devices connections', integrations: 'Gmail mail YouTube arXiv GitHub sources',
  privacy: 'search privacy history recents pins',
  browser: 'mini browser full browser open links site settings',
};

export function settingsSectionAvailable(section: SettingSection, context: Pick<SettingsIndexContext, 'life' | 'universalSearch' | 'browser'>) {
  if (section === 'integrations') return context.life;
  if (section === 'privacy') return !!context.universalSearch;
  if (section === 'browser') return !!(context.browser?.preference || context.browser?.showNativeSettings);
  return true;
}

export function settingsSectionValue(section: SettingSection, ctx: SettingsIndexContext): string | undefined {
  const {settings, appearance, systemNight, tutorChat} = ctx;
  switch (section) {
    case 'appearance': return `${colourThemeName(activeColourTheme(appearance, systemNight))} · ${themeModeLabels[appearance.mode]}`;
    case 'tutor': return tutorChat ? `Checkpoint chat · ${tutorConnectorStatus(settings)}` : tutorConnectorStatus(settings);
    case 'study': return settings ? `${Math.round(settings.desiredRetention * 100)}% target recall · ${settings.newPerDay} new cards a day` : undefined;
    case 'planning': return `Day starts ${settings?.planning?.window_start ?? '08:00'} · Ends ${settings?.planning?.window_end ?? '22:00'}`;
    case 'reminders': return settings?.notify?.enabled ? (schedules[settings.notify.mode ?? 'off']) : 'Off';
    case 'subjects': return `${ctx.subjects?.length ?? 0} ${ctx.subjects?.length === 1 ? 'subject' : 'subjects'}`;
    case 'data': return ctx.demo ? 'Local workspace' : 'Study record';
    case 'security': return ctx.security?.connections;
    case 'privacy': return 'Search history';
    case 'browser': return ctx.browser?.preference ? browserLinkLabels[ctx.browser.preference] : 'Privacy and site settings';
    case 'integrations': {
      const count = ctx.integrations?.filter(row => row.status === 'ready').length;
      return count === undefined ? undefined : `${count} connected`;
    }
    case 'advanced': return `Beta testing ${ctx.beta ? 'on' : 'off'}`;
  }
}

function appearanceRows(ctx: SettingsIndexContext) {
  const {appearance, effects, muted, life, hideLife} = ctx;
  const row = (id: string, label: string, synonyms: string, value: string | undefined, group?: string) =>
    setting('appearance', id, label, synonyms, {value, group});
  return [
    row('theme-mode', 'Theme mode', 'automatic system day night follow system dark mode light mode always', themeModeLabels[appearance.mode]),
    row('day-colour-theme', 'Day colour theme', 'light palette daytime colors color theme', colourThemeName(appearance.dayTheme)),
    row('night-colour-theme', 'Night colour theme', 'dark palette colors color theme OLED', colourThemeName(appearance.nightTheme)),
    ...colourThemes.map(theme => row(theme.id, theme.name, `${theme.mode} palette theme ${theme.family}`,
      (theme.mode === 'day' ? appearance.dayTheme : appearance.nightTheme) === theme.id ? 'Selected' : undefined,
      theme.mode === 'day' ? 'Day colour theme' : 'Night colour theme')),
    row('text-size', 'Text size', 'font scale zoom enlarge font accessibility readability', `${appearance.textSize}%`),
    row('reduce-motion', 'Reduce effects and motion', 'reduce animation motion movement blur glow', switchValue(effects.reduceEffects)),
    row('high-contrast', 'High contrast', 'increase contrast accessibility legibility', switchValue(appearance.highContrast)),
    ...(v12On()
      ? [row('show-artwork', 'Show artwork', 'grounds pictures illustrations scenes empty states first use milestones', switchValue(readShowArtwork()), 'Grounds')]
      : [row('muted-background', 'Muted background', 'quiet grounds illustrations artwork wallpaper texture', switchValue(muted))]),
    row('haptics', 'Haptics', 'vibration touch feedback', switchValue(effects.haptics), 'Sound and touch'),
    row('phase-chime', 'Phase chime', 'timer focus break bell sound', switchValue(effects.chime), 'Sound and touch'),
    row('sounds', 'Sounds', 'audio grades tick page turn day closing', switchValue(effects.sounds), 'Sound and touch'),
    ...(life ? [row('hide-life-on-today', 'Hide Life on Today', 'privacy home hide money mail personal', switchValue(hideLife), 'Today')] : []),
  ];
}

function subjectRows({subjects, settings}: SettingsIndexContext) {
  if (!settings) return [];
  return (subjects ?? []).flatMap(subject => {
    const id = `subject-${subject.id}`, params = {subject: subject.id}, colour = subjectColour(subject, settings);
    return [
      setting('subjects', id, subject.name, `${subject.glyph} edit subject emblem colour`, {params, value: `${colour} · ${subject.glyph}`}),
      setting('subjects', `${id}-name`, 'Name', 'rename subject name', {group: subject.name, params, anchor: 'subject-name', value: subject.name}),
      setting('subjects', `${id}-glyph`, 'Glyph', 'subject symbol letter mark', {group: subject.name, params, anchor: 'subject-glyph', value: subject.glyph}),
      setting('subjects', `${id}-colour`, 'Colour and emblem', 'subject color swatch icon', {group: subject.name, params, anchor: 'subject-colour', value: colour}),
    ];
  });
}

function tutorRows(ctx: SettingsIndexContext) {
  const {settings, math, writing, writingFull, writingExpanded, writingPersonalization} = ctx;
  const row = (id: string, label: string, synonyms: string, value?: string, group?: string) => setting('tutor', id, label, synonyms, {group, value});
  return [
    ...(ctx.tutorChat ? [
      row('checkpoint-chat', 'Checkpoint chat', 'tutor reply proof messages connected', 'Available', 'Checkpoint tutor'),
      row('manual-handoff', 'Manual handoff', 'copy question import reply', 'Available', 'Checkpoint tutor'),
      row('chatgpt-plan', 'ChatGPT plan on this phone', 'connect ChatGPT plan provider approval', 'Unavailable', 'Checkpoint tutor'),
    ] : []),
    row('teaching-style', 'Teaching style', 'Socratic preferred default tutor method', ctx.style ?? settings?.defaultStyle),
    row('tutor-rules', 'Tutor rules', 'instructions custom guidance preferences', settings?.tutorRules ? 'Customized' : 'Default', 'Teaching style'),
    ...(settings?.tutorRules ? [row('reset-tutor-rules', 'Reset to default', 'clear custom tutor rules instructions', undefined, 'Teaching style')] : []),
    row('math-input', 'Math input', 'recognition handwriting one symbol choose match'),
    row('draw-symbols', 'Draw single symbols', 'recognize handwriting maths pen', switchValue(math.recognition), 'Math input'),
    row('automatic-insertion', 'Automatic insertion when qualified', 'insert recognized symbol automatically', switchValue(math.automatic), 'Math input'),
    row('writing-aid', 'Writing aid', 'text typing keyboard autocomplete suggestions'),
    row('faster-typing', 'Try faster typing', 'typing experiment experimental autocomplete typeahead', switchValue(writing.fasterTyping), 'Writing aid'),
    row('suggestion-model', 'Suggestion model', 'optional FP16 offline download install remove file package', undefined, 'Writing aid'),
    ...(writingFull ? [
      row('suggestion-mode', 'Suggestion mode', 'balanced faster strict off keyboard suggestions', writingAidModeOptions.find(option => option.value === writing.mode)?.label, 'Writing aid'),
      ...writingAidSurfaces.map(([key, label]) => row(`writing-aid-${key}`, label, 'writing aid suggestions',
        switchValue(writingAidSurfaceAvailable(writing, key) && writing.surfaces[key]), 'Writing aid')),
    ] : []),
    ...(writingFull || writing.fasterTyping ? [
      row('personalize-suggestions', 'Personalize suggestions', 'adaptation learning writing preferences typed history', switchValue(writingPersonalization), 'Writing aid'),
      row('forget-writing-preferences', 'Forget learned writing preferences', 'reset clear adaptation suggestions data', undefined, 'Writing aid'),
      ...(writingExpanded && writingPersonalization ? [row('writing-aid-week', 'This week on this device', 'typing statistics keystrokes suggestions', undefined, 'Writing aid')] : []),
    ] : []),
  ];
}

function studyRows({settings, activities}: SettingsIndexContext) {
  const focus = settings?.focusDefaults, budget = settings?.reviewBudget;
  const row = (id: string, label: string, synonyms: string, value?: string, group?: string) => setting('study', id, label, synonyms, {group, value});
  return [
    row('target-recall', 'Target recall', 'desired retention FSRS memory percentage', settings ? `${Math.round(settings.desiredRetention * 100)}%` : undefined, 'Memory'),
    row('new-cards-a-day', 'New cards a day', 'daily fresh cards limit', String(settings?.newPerDay ?? 0), 'Memory'),
    row('focus-mode', 'Default mode', 'focus timer Pomodoro Flowtime open stopwatch', studyFocus[focus?.mode ?? 'pomodoro'], 'Focus'),
    ...focusPresets.map(preset => row(preset.id, preset.label,
      `${preset.focusMinutes} / ${preset.breakMinutes} min Pomodoro focus presets`,
      focusPresetSelected(focus, preset) ? 'Selected' : undefined, 'Focus defaults')),
    row('focus-length', 'Focus minutes', 'session duration Pomodoro focus length', duration(focus?.focus_minutes ?? 25), 'Focus defaults'),
    row('break-length', 'Break minutes', 'pause rest break length', duration(focus?.break_minutes ?? 5), 'Focus defaults'),
    row('long-break', 'Long break minutes', 'rest longer pause long break length', duration(focus?.long_break_minutes ?? 15), 'Focus defaults'),
    row('focus-cycles', 'Cycles before long break', 'Pomodoro cycles repetitions', String(focus?.cycles ?? 4), 'Focus defaults'),
    row('flowtime-break-ratio', 'Flowtime break ratio', 'focus proportion duration', `${Math.round((focus?.flowtime_break_ratio ?? 0.2) * 100)}%`, 'Focus'),
    row('long-session-guard', 'Long-session guard', 'focus session maximum safety guard', duration(focus?.long_session_guard_minutes ?? 120), 'Focus'),
    row('focus-drift', 'Ask about drifting during focus', 'attention distraction prompt', switchValue(settings?.attention?.drift_prompt ?? false), 'Focus'),
    row('focus-urges', 'Ask about urges to switch', 'attention switching prompt', switchValue(settings?.attention?.urge_prompt ?? false), 'Focus'),
    row('review-cards', 'Cards a day', 'review budget daily number', String(budget?.cards ?? 20), 'Review time'),
    row('review-minutes', 'Minutes a day', 'review budget daily duration time', duration(budget?.minutes ?? 20), 'Review time'),
    row('reserve-review-time', 'Keep review time in day plans', 'reserve budget agenda schedule', switchValue(budget?.reserve_in_plans ?? true), 'Review time'),
    row('math-shortcuts', 'Math shortcuts', 'KaTeX macros LaTeX notation', settings?.macros ? 'Customized' : 'Default'),
    row('review-tuning', 'Memory model tuning', 'review history tuning optimizer optimise FSRS weights', settings?.fsrsTunedAt ? 'Personalized' : 'Default'),
    row('tune-to-my-reviews', 'Tune to my reviews', 'optimize FSRS weights from review history', undefined, 'Memory model tuning'),
    row('activities', 'Activities', 'focus presets timer defaults routines'),
    row('add-activity', 'Add activity', 'new focus preset create', undefined, 'Activities'),
    ...(activities ?? []).flatMap(activity => {
      const params = {activity: activity.id}, group = `Activities › ${activity.label}`;
      const field = (anchor: string, label: string, value?: string) => setting('study', `${anchor}-${activity.id}`, label,
        'activity focus preset timer', {params, group, anchor, value});
      return [
        setting('study', `activity-${activity.id}`, activity.label, 'activity preset edit time focus break',
          {params, value: activity.archivedAt ? 'Archived' : `${studyFocus[activity.mode]} · ${duration(activity.focusMinutes)} focus`, group: 'Activities'}),
        ...(!activity.archivedAt ? [field('activity-name', 'Activity name', activity.label), field('activity-mode', 'Activity mode', studyFocus[activity.mode]),
          field('activity-focus-minutes', 'Focus minutes', duration(activity.focusMinutes)), field('activity-break-minutes', 'Break minutes', duration(activity.breakMinutes)),
          field('activity-long-break-minutes', 'Long break minutes', duration(activity.longBreakMinutes)), field('activity-cycles', 'Cycles', String(activity.cycles)),
          field('activity-order', `Order ${activity.label}`, String(activity.position))] : []),
        field('activity-archive', activity.archivedAt ? 'Restore activity' : 'Archive activity'),
      ];
    }),
  ];
}

function planningRows(ctx: SettingsIndexContext) {
  const {settings, goals, weeklyCapacity, agenda, exam, native} = ctx;
  const archived = goals?.filter(goal => goal.archivedAt) ?? [];
  const phone = ctx.nativePlanning;
  const busyCalendarCount = phone?.busyCalendars.length ?? 0;
  const planning = settings?.planning;
  const row = (id: string, label: string, synonyms: string, value?: string, group?: string, params?: Record<string, string>) =>
    setting('planning', id, label, synonyms, {group, params, value});
  const total = typeof weeklyCapacity === 'number' ? weeklyCapacity * 7 : weeklyCapacity?.reduce((sum, value) => sum + value, 0);
  return [
    ...(agenda ? [row('scheduling-algorithm', 'Scheduling algorithm', 'calendar agenda planner legacy adaptive',
      requestedAlgorithm(settings?.schedulingAlgorithm, agenda) === 'new' ? 'New' : 'Legacy', 'Scheduling')] : []),
    ...(exam ? [row('exam-card-creation', 'Card creation during exam prep', 'exam mode flashcards', cardModes.find(option => option.value === (planning?.exam_card_mode ?? 'later'))?.label, 'Scheduling')] : []),
    row('daily-minimum', 'Daily minimum', 'study availability target minimum minutes per day', duration(planning?.daily_minimum_minutes ?? 20), 'Your day'),
    row('day-starts', 'Day starts', 'start working hours availability open early', planning?.window_start ?? '08:00', 'Your day'),
    row('day-ends', 'Day ends', 'end working hours availability cutoff', planning?.window_end ?? '22:00', 'Your day'),
    row('daily-intention', 'Ask for an intention each morning', 'planning day morning ritual', switchValue(planning?.daily_intention ?? true), 'Your day'),
    row('week-start', 'Week starts on', 'first weekday weekly calendar', weekdays[settings?.weekStart ?? 1], 'Calendar'),
    row('time-display', 'Time display', '24-hour 12-hour clock format AM PM', (settings?.clock24h ?? true) ? '24-hour' : '12-hour', 'Calendar'),
    row('weekly-capacity', 'Weekly study capacity', 'weekday minutes available study time weekend weekly capacity', total == null ? 'Set weekday minutes' : `${duration(total)} a week`, 'Study availability'),
    ...weekdays.map((day, i) => row(`capacity-${i}`, `${day} capacity`, `${day} weekly capacity weekday minutes`,
      duration((typeof weeklyCapacity === 'number' ? weeklyCapacity : weeklyCapacity?.[i]) ?? (planning?.daily_minimum_minutes ?? 20)), 'Weekly capacity', {capacity: '1'})),
    ...[
      ['capacity-copy-monday', 'Copy Monday to all', 'same Monday minutes every day copy weekly capacity'],
      ['capacity-weekdays', 'Weekdays 1 h', 'one hour Monday to Friday quick fill weekly capacity'],
      ['capacity-weekends', 'Weekends 2 h', 'two hours Saturday and Sunday quick fill weekly capacity'],
      ['capacity-copy-last-week', 'Copy last week', 'repeat previous week availability weekly capacity'],
    ].map(([id, label, synonyms]) => row(id, label, synonyms, undefined, 'Weekly capacity', {capacity: '1'})),
    row('gap-between-blocks', 'Gap between blocks', 'calendar buffer break spacing', duration(planning?.gap_minutes ?? 10), 'Advanced planning'),
    row('longest-stretch', 'Longest stretch of study', 'maximum consecutive minutes uninterrupted', duration(planning?.max_consecutive_minutes ?? 120), 'Advanced planning'),
    ...(native ? [
      row('study-mode', 'Study mode during focus', 'Android Do Not Disturb native phone', switchValue(phone?.studyMode), 'On this phone'),
      row('calendar-sync', 'Show time blocks in this phone’s calendar', 'Android sync device events', switchValue(phone?.calendarSync), 'On this phone'),
      ...(phone?.calendarSync ? [row('busy-calendars', 'Avoid busy times from', 'Android busy calendar block scheduling', busyCalendarCount
        ? `${busyCalendarCount} ${busyCalendarCount === 1 ? 'calendar' : 'calendars'}` : 'None', 'On this phone'),
        ...(phone.calendars ?? []).map(calendar => row(busyCalendarSettingPrefix + calendar.id, deviceCalendarLabel(calendar),
          'Android busy calendar scheduling avoid events', switchValue(phone.busyCalendars.includes(calendar.id)), 'On this phone › Avoid busy times from'))] : []),
    ] : []),
    row('study-goals', 'Goals', 'study goals progress target weekly monthly', goals ? `${goals.filter(goal => !goal.archivedAt).length} active` : undefined),
    row('add-goal', 'Add a goal', 'create new target study goal', undefined, 'Goals'),
    ...(goals ?? []).filter(goal => !goal.archivedAt).flatMap(goal => {
      const period = goal.period === 'week' ? 'Weekly' : goal.period === 'month' ? 'Monthly' : 'Custom';
      const group = `${period} goal · ${goal.startDate}`;
      const params = {goal: goal.id};
      const subject = ctx.subjects?.find(row => row.id === goal.subjectId)?.name;
      return [
        setting('planning', `goal-${goal.id}`, `${period} goal`, `target edit study goal ${goal.startDate}`,
          {group: 'Goals', params, anchor: 'goal-target', value: `${duration(goal.targetMinutes)} · ${subject ?? 'All subjects'}`}),
        row(`goal-archive-${goal.id}`, `Archive goal ${goal.startDate}`, 'remove active study goal', duration(goal.targetMinutes), 'Goals'),
        setting('planning', `goal-period-${goal.id}`, 'Goal period', 'weekly monthly custom repeat', {group, params, anchor: 'goal-period', value: period}),
        setting('planning', `goal-target-${goal.id}`, 'Focus target', 'study minutes hours goal length', {group, params, anchor: 'goal-target', value: duration(goal.targetMinutes)}),
        ...(!goal.projectId ? [setting('planning', `goal-subject-${goal.id}`, 'Subject', 'study goal scope all subjects', {group, params, anchor: 'goal-subject', value: subject ?? 'All subjects'})] : []),
        ...(goal.period === 'custom' ? ['Starts', 'Ends'].map((label, i) => setting('planning', `goal-${label.toLowerCase()}-${goal.id}`, label,
          'goal dates custom start end', {group, params, anchor: `goal-${label.toLowerCase()}`, value: i === 0 ? goal.startDate : goal.endDate})) : []),
      ];
    }),
    ...(archived.length ? [row('archived-goals', 'Archived goals', 'restore old study goal', `${archived.length} archived`, 'Goals'),
      ...archived.map(goal => row(`goal-restore-${goal.id}`, `Restore goal ${goal.startDate}`, 'unarchive past study target',
        `${duration(goal.targetMinutes)} · Archived`, 'Goals › Archived goals'))] : []),
  ];
}

const reminderAliases: Record<(typeof REMINDER_KINDS)[number][0], string> = {
  due: 'review cards flashcards due threshold', deadline: 'deadlines due dates checkpoint', behind: 'catch up overdue',
  resume: 'continue paused session', tutor: 'AI chat proposal approval', digest: 'weekly schedule summary',
  plan: 'time blocks calendar plan', rhythm: 'study habit cadence',
};

function reminderRows({settings, native, serverReminders, exam, notificationPermission, exactAlarmAccess}: SettingsIndexContext) {
  const prefs: NotifyPrefs = settings?.notify ?? {};
  const {range: quiet, serverOnly} = reminderQuietHours(prefs, native, serverReminders);
  const quietHoursValue = quiet && quiet.start !== quiet.end
    ? `${quiet.start} – ${quiet.end}${serverOnly ? ' (server reminders)' : ''}` : 'No quiet hours set';
  const categories = reminderKindRows(native, serverReminders);
  const row = (id: string, label: string, synonyms: string, value?: string, group?: string, focusLabel?: string) =>
    setting('reminders', id, label, synonyms, {group, value, label: focusLabel});
  return [
    row('allow-reminders', 'Allow reminders', 'notifications alerts reminders master enable disable turn on turn off', switchValue(prefs.enabled ?? false)),
    row('reminder-schedule', 'Schedule', 'frequency how often live daily digest', schedules[prefs.mode ?? 'off']),
    row('preferred-study-time', 'Preferred study time', 'notification hour reminder time', prefs.studyTime ?? '09:00'),
    row('reminder-daily-cap', 'Maximum per day', 'at most daily reminder limit notification cap', `${prefs.maxPerDay ?? 5} a day`),
    ...categories.switches.map(({key, label}) => row(`reminder-kind-${key}`, label, reminderAliases[key], switchValue(prefs.kinds?.[key] ?? false), 'Remind me about')),
    ...(categories.proposalsSwitch ? [row('reminder-card-proposals', 'New card proposals', 'approve review cards tutor proposals', switchValue(prefs.approveCards ?? false), 'Remind me about')] : []),
    ...(categories.inbox.length ? [row('reminders-inbox-only', 'In your Inbox on this phone', categories.inbox.join(' '), categories.inbox.join(' · '))] : []),
    row('due-threshold', 'When cards due reach', 'due threshold notify number flashcards', `${prefs.dueThreshold ?? 10} cards`, 'Remind me about'),
    row('quiet-hours', 'Quiet hours', 'sleep do not disturb silence mute hours', quietHoursValue),
    row('quiet-hours-start', 'Quiet hours start', 'sleep do not disturb silence begins', quiet?.start, 'Quiet hours', 'Starts'),
    row('quiet-hours-end', 'Quiet hours end', 'sleep do not disturb silence ends', quiet?.end, 'Quiet hours', 'Ends'),
    row('digest-day', 'Digest day', 'weekly digest weekday', weekdays[prefs.digest?.weekday ?? 0], 'Weekly digest', 'Day'),
    row('digest-time', 'Digest time', 'weekly digest local hour', prefs.digest?.time ?? '09:00', 'Weekly digest', 'Time'),
    row('system-notification-settings', native ? 'Open system notification settings' : 'System notification settings',
      'Android browser push channel device permission', notificationPermission),
    ...(exam && (!native || serverReminders) ? [
      row('reminder-kind-examMorning', 'Morning of the exam', 'exam reminder test morning', switchValue(prefs.kinds?.examMorning ?? false), 'Exam reminders'),
      row('reminder-kind-examFollowup', 'Ask how the exam went', 'exam follow-up result reminder', switchValue(prefs.kinds?.examFollowup ?? false), 'Exam reminders'),
    ] : []),
    ...(serverReminders ? [row('send-test-reminder', 'Send a test reminder', 'test notification push')] : []),
    ...(native ? [
      row('notification-permission', 'Notifications', 'permission Android app notify', notificationPermission, 'On this phone'),
      row('on-time-alarms', 'On-time alarms', 'exact alarms device', exactAlarmAccess, 'On this phone'),
    ] : []),
  ];
}

function accountRows(ctx: SettingsIndexContext) {
  const row = (id: string, label: string, synonyms: string, group?: string, value?: string) => setting('data', id, label, synonyms, {group, value});
  return [
    row('account', 'Account', 'profile Google sign in email', undefined, ctx.demo ? 'Local workspace' : 'Signed in'),
    row('sign-out', 'Sign out', 'log out exit switch account', 'Account'),
    ...(ctx.pad ? [row('device-notes', 'Open saved Pad notes', 'device notes local drawings')] : []),
    row('backup', ctx.native ? 'Share a backup' : 'Download a backup', 'backup back up now download export archive JSON local all data', 'Backup'),
    row('delete-account', 'Delete account', 'erase remove permanently close account', 'Danger zone'),
    ...(ctx.captureTokens ? [
      row('capture-tokens', 'Capture tokens', 'devices API token shortcut Inbox'),
      row('capture-device', 'Device name', 'create capture token shortcut', 'Capture tokens'),
      row('create-capture-token', 'Create token', 'capture device API generate', 'Capture tokens'),
      ...((ctx.allowSecurityRecordNames ?? !ctx.native) ? (ctx.captureDevices ?? []).map(device =>
        row(captureTokenSettingId(device.id), device.label, 'capture device token shortcut inbox revoke expiration', 'Capture tokens',
          `${captureTokenState(device)} · Expires ${captureTokenExpiry(device)}`)) : []),
    ] : []),
    ...(ctx.native ? [
      row('app-version', 'Version', 'about release current installed APK', 'About this app'),
      row('check-for-updates', 'Check for updates', 'install latest release Android app upgrade', 'About this app'),
      row('release-notes', 'What changed', 'changelog release notes', 'About this app'),
    ] : []),
  ];
}

function securityRows({settings, life, native, allowSecurityRecordNames, moneyChat, security}: SettingsIndexContext) {
  const row = (id: string, label: string, synonyms: string, view?: string, value?: string, anchor?: string) =>
    setting('security', id, label, synonyms, {params: view ? {view} : undefined, value, anchor});
  const disabledLifeAnchor = life ? undefined : 'settings-section-heading';
  const mayReadRecords = allowSecurityRecordNames ?? !native;
  const fill = security?.browserRules?.browserSafety;
  const fillSites = fill ? passwordFillSites(security?.browserRules) : [];
  const deviceProtection = native ? 'screen lock' : 'passkey';
  const connectionActions = {active: 'revoke', suspended: 'resume revoke', revoked: ''};
  const connectionStatus = {active: 'Active', suspended: 'Suspended', revoked: 'Revoked'};
  const snapshot = security?.snapshot;
  const browserRow = (id: string, label: string, synonyms: string, value?: string) =>
    setting('security', id, label, synonyms, {params: {view: 'browser-safety'}, group: 'Browser safety', value});
  return [
    setting('home', 'safety-check', 'Safety check', 'access status check safety account protection'),
    row('connections', 'Connections', 'chat grants privileges authorized scopes access', 'connections', security?.connections, disabledLifeAnchor),
    row('tutor-connector', 'Private MCP connector address', 'Study tutor connector setup connect account Claude ChatGPT MCP integration tutor URL', 'connections', tutorConnectorStatus(settings)),
    row('tutor-grants', 'Scoped tutor grants', 'study tutor grant checkpoint exam access handoff revoke expiry bearer', 'connections'),
    row('revoke-all', revokeAllGrantsLabel,
      'stop AI access cancel grants checkpoint exam handoff', 'connections'),
    row('tutor-connector-status', 'Last connector activity', 'tutor linked Claude ChatGPT connection status last used', 'connections', tutorConnectorStatus(settings)),
    row('connector-address', 'Connector address', 'MCP URL show hide copy private secret address', 'connections'),
    row('replace-connector-address', 'Replace address', 'revoke Tutor rotate new connector secret', 'connections'),
    row('site-access', 'Sites Claude may use', 'website permissions domains AI idle lookup grants', 'sites', security?.sites, disabledLifeAnchor),
    row('devices', 'Devices', 'phone registered paired device sessions', 'devices', security?.devices, disabledLifeAnchor),
    row('passkeys', 'Passkeys', `set up ${deviceProtection} remove ${deviceProtection} PIN screen lock fingerprint biometric authentication`, 'passkeys', security?.passkeys),
    row('blocked-for-ai', 'Blocked for AI', 'password codes PIN cards sensitive payments excluded', 'blocked'),
    ...(moneyChat ? [row('money-chat-grants', 'Money chat grants', 'money AI chat permissions scopes expiry disconnect', 'connections')] : []),
    ...(moneyChat && mayReadRecords ? (security?.moneyGrants ?? []).map(grant =>
      setting('security', moneyGrantSettingId(grant.id), grant.label, 'money chat grant permissions revoke', {
        params: {view: 'connections'}, group: 'Money chat grants',
      })) : []),
    ...(life ? [
      row('audit', 'Audit log', 'history access activity tools actions what Claude did', 'audit'),
      row('what-claude-saw', 'What Claude saw', 'audit AI history activity evidence', 'audit'),
      row('site-rules', 'Site rules', 'rules permissions phone origins', 'rules'),
      row('browser-safety', 'Browser safety', 'watch drive lookup secure mode safeguards', 'browser-safety'),
      ...(fill ? [
        ...browserFillSettings.map(({setting, id, label, description}) => browserRow(id, label, description, switchValue(fill[setting]))),
        browserRow('browser-password-fill-sites', 'Password fill sites', 'password manager per website blocking domains', `${fillSites.length} ${fillSites.length === 1 ? 'site' : 'sites'}`),
      ] : []),
      row('live-sessions', 'Live sessions', 'active watch drive lookup expires'),
    ] : []),
    // Android search can index exact records only while it holds an acknowledged secure-window lease.
    ...(life && mayReadRecords ? [
      ...(snapshot?.connections ?? []).map(connection => row(`connection-${connection.id}`, connection.label,
        `chat connection grant AI access ${connectionActions[connection.state]}`,
        'connections', connection.state === 'active' && !connection.scopes.length ? 'No active permissions' : connectionStatus[connection.state])),
      ...(snapshot?.phones ?? []).map(phone => row(`security-device-${phone.id}`, phone.label, 'Android phone registered device',
        'devices', phoneStatus(phone, snapshot?.sessions ?? []))),
      ...(security?.siteRows ?? []).map(site => row(`site-access-${site.origin}`, site.origin, 'Claude site access revoke visited domain rules',
        'sites', site.status === 'active' ? 'Active' : site.status)),
      ...fillSites.map(({site, decision}) => browserRow(`${passwordFillSitePrefix}${site.target}`, new URL(site.target).host,
        `${site.target} password fill site passkey`, switchValue(decision === 'passkey'))),
    ] : []),
    ...(mayReadRecords ? (security?.tutorGrants ?? []).map(grant => setting('security', scopedTutorGrantSettingId(grant), grant.title,
      `${grant.kind} revoke tutor grant for ${grant.pathTitle} handoff access expiry`, {params: {view: 'connections'}, group: 'Scoped tutor grants',
        value: `${grant.pathTitle} · Expires ${formatDateTime(grant.expiresAt)}${grant.archivedExamPath ? ' · Revocation unavailable' : ''}`})) : []),
  ];
}

export const providerNames = {gmail: 'Gmail', youtube: 'YouTube', arxiv: 'arXiv', github: 'GitHub'} as const;
const providerStates = {ready: 'Connected', disconnected: 'Disconnected', needs_auth: 'Needs sign-in', quota: 'Waiting for provider quota', error: 'Sync failed'};

function integrationRows(ctx: SettingsIndexContext) {
  if (!ctx.life) return [];
  const grants = {view: 'connections'};
  return [
    setting('security', 'manage-integration-grants', 'Manage grants in Security', 'data integrations connections revoke disconnect providers scope',
      {params: grants, anchor: 'integration-grants', group: 'Connections'}),
    setting('integrations', 'all-integrations', 'All integrations', 'all providers connections mail public sources', {anchor: 'settings-section-heading'}),
    setting('integrations', 'set-up-integration', 'Set up an integration', 'new connections configure provider sources add integration', {anchor: 'settings-section-heading'}),
    ...(Object.entries(providerNames) as [keyof typeof providerNames, string][]).flatMap(([provider, label]) => {
    const state = ctx.integrations?.find(row => row.provider === provider);
    const id = `integration-${provider}`, params = {provider};
    const connected = !!state && state.status !== 'disconnected';
    const status = ctx.integrations ? providerStates[state?.status ?? 'disconnected'] : undefined;
    return [setting('integrations', id, label, `${provider} follow source sync connect disconnect sign in`, {params, value: status}),
      ...(connected ? [
        setting('security', `${id}-grant`, `${label} access`, `${provider} integration grant permissions consent`,
          {params: grants, group: 'Data integrations', value: status}),
        setting('security', `${id}-revoke`, provider === 'gmail' ? 'Disconnect Gmail' : `Stop following ${label}`,
          `${provider} revoke remove integration disconnect stop following`, {params: grants, group: 'Data integrations', value: status}),
      ] : []),
      ...(provider === 'gmail' ? [
        state?.status === 'ready' ? setting('integrations', 'open-life-mail', 'Open Life Mail', 'view Gmail indexed mail', {params, group: label}) :
          setting('integrations', 'review-gmail-access', 'Review Gmail access', 'authorize mail read only allow deny scope', {params, group: label}),
        ...(state?.status !== 'ready' ? [
          setting('integrations', 'gmail-consent-allow', 'Allow read-only', 'accept Gmail consent authorize mail read only', {params: {...params, consent: '1'}, group: label}),
          setting('integrations', 'gmail-consent-deny', 'Deny Gmail access', 'deny decline Gmail consent reject mail', {params: {...params, consent: '1'}, group: label}),
        ] : []),
      ] : [
        setting('integrations', `${id}-config`, provider === 'github' ? 'GitHub username' : provider === 'arxiv' ? 'Search queries, one per line' : 'Search query',
          `${provider} config public source follow search account`, {params, group: label, value: state?.config.login ?? state?.config.queries?.join(' · ') ?? 'Not configured'}),
        ...(!connected ? [setting('integrations', `follow-${provider}`, `Follow ${label}`, `${provider} follow source connect public`,
          {params, group: label, label: 'Follow source'})] : []),
      ]),
    ];
  })];
}

function advancedRows(ctx: SettingsIndexContext) {
  const row = (id: string, label: string, synonyms: string, value?: string, group?: string, view?: string) =>
    setting('advanced', id, label, synonyms, {group, value, params: view ? {view} : undefined});
  return [
    row('beta-testing', 'Beta testing', 'experiments early access updates', switchValue(ctx.beta)),
    ...(ctx.osNavigation && ctx.beta ? [row('main-navigation', 'Main navigation layout', 'tabs dock option A B browser more',
      ctx.osNavigation === 'A' ? 'Life and Progress' : 'Browser and More')] : []),
    row('diagnostics', 'Stats for nerds', 'diagnostics decision schedule algorithm health analyze', undefined, undefined, 'diagnostics'),
    row('copy-diagnostics', 'Copy diagnostics', 'share information debug scheduling policy', undefined, 'Stats for nerds', 'diagnostics'),
    row('decision-details', 'Scheduling decision', 'agenda schedule model algorithm policy', undefined, 'Stats for nerds', 'diagnostics'),
    row('schedule-details', 'Schedule details', 'plan calendar Today schedule', undefined, 'Stats for nerds', 'diagnostics'),
    ...(ctx.atlas ? [
      row('knowledge-by-area', 'Knowledge by area', 'Atlas mastery select execute transfer', undefined, 'Stats for nerds', 'diagnostics'),
      row('model-health', 'Model health', 'calibration track record predicted outcomes', undefined, 'Stats for nerds', 'diagnostics'),
      row('diagnostic-key', 'Diagnostic key', 'Atlas tests baseline calibration D1 D2 D3 D4 D5', undefined, 'Stats for nerds › Model health', 'diagnostics'),
      row('atlas-tuning', 'Atlas tuning', 'mastery adaptive parameters optimization', undefined, 'Stats for nerds', 'diagnostics'),
      ...atlasTuningRows.map(([key, id, label]) => row(id, label, 'Atlas adaptive tuning',
        ctx.atlasValues ? `${Math.round(ctx.atlasValues[key] * 1000) / 10}%` : undefined, 'Atlas tuning', 'diagnostics')),
      row('plan-first-minimum-minutes', 'Plan-first minimum minutes', 'Atlas adaptive tuning',
        ctx.atlasValues ? duration(ctx.atlasValues.plan_first_min) : undefined, 'Atlas tuning', 'diagnostics'),
      row('ask-confidence-before-problems', 'Ask confidence before problems', 'Atlas adaptive tuning', switchValue(ctx.atlasValues?.ask_confidence), 'Atlas tuning', 'diagnostics'),
    ] : []),
  ];
}

export function buildSettingsIndex(ctx: SettingsIndexContext): SearchSetting[] {
  const summaries: SearchSetting[] = settingsGroups.flatMap(group => group.sections.filter(section => settingsSectionAvailable(section, ctx)).map(section => ({
    id: `section-${section}`, label: settingSections[section], breadcrumb: ['Settings', group.title],
    href: `/settings?section=${section}&setting=section-${section}`, synonyms: sectionsKeywords[section], anchor: 'settings-section-heading',
    value: settingsSectionValue(section, ctx),
  })));
  if (ctx.universalSearch) summaries.push(setting('privacy', 'clear-search-history', 'Clear search history',
    'delete recent results erase pins remove frequently opened items', {value: 'On this device'}));
  if (ctx.browser?.preference) summaries.push(setting('browser', 'browser-link-destination', browserLinksTitle,
    'mini browser full browser ask each time external links', {group: 'On this device', value: browserLinkLabels[ctx.browser.preference]}));
  if (ctx.browser?.showNativeSettings) summaries.push(setting('browser', 'open-browser-settings', nativeBrowserSettingsTitle,
    'Android native browser privacy site settings', {group: 'On this device'}));
  return summaries.concat(appearanceRows(ctx), subjectRows(ctx), tutorRows(ctx), studyRows(ctx), planningRows(ctx), reminderRows(ctx),
    accountRows(ctx), securityRows(ctx), integrationRows(ctx), advancedRows(ctx));
}

function normalize(value: string): string {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase().replace(/[^\p{L}\p{N}\p{S}]+/gu, ' ').trim();
}

export function searchSettings(rows: readonly SearchSetting[], input: string): SearchSetting[] {
  const query = normalize(input), terms = query.split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  return rows.flatMap(row => {
    const labels = [normalize(row.label), normalize(row.focusLabel ?? '')];
    const labelIncludes = (term: string) => labels.some(label => label.includes(term));
    const description = normalize(`${row.synonyms} ${row.value ?? ''}`);
    const breadcrumb = normalize(row.breadcrumb.join(' '));
    if (!terms.every(term => labelIncludes(term) || description.includes(term) || breadcrumb.includes(term))) return [];
    const rank = labels.includes(query) ? 0 : labels.some(label => label.startsWith(query)) ? 1 : labelIncludes(query) ? 2 :
      terms.every(labelIncludes) ? 3 : description.includes(query) ? 4 : terms.every(term => description.includes(term)) ? 5 : 6;
    const sectionPenalty = rank >= 4 && row.id.startsWith('section-') ? 1 : 0;
    return [{row, rank: rank + sectionPenalty}];
  }).sort((left, right) => left.rank - right.rank).map(result => result.row);
}
