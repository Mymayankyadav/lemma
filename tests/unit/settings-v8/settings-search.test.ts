import {describe, expect, it} from 'vitest';
import type {GoalRecord} from '../../../src/data/study-goals';
import type {PresetRecord} from '../../../src/data/presets';
import type {Settings} from '../../../src/data/types';
import {buildSettingsIndex, searchSettings, type SettingsIndexContext} from '../../../src/features/settings/v8/settingsIndex';

const recordTimes = {createdAt: '2026-12-07T00:00:00Z', updatedAt: '2026-12-07T00:00:00Z', archivedAt: null, version: 1};
const scope = {subjectId: null, projectId: null};
const activity: PresetRecord = {...recordTimes, ...scope, id: 'preset-one', label: 'Deep proofs', mode: 'pomodoro',
  checkpointId: null, focusMinutes: 50, breakMinutes: 10, longBreakMinutes: 20, cycles: 4, position: 2};
const goal = {...recordTimes, ...scope, id: 'goal-one', period: 'custom', timeZone: 'UTC', startDate: '2026-12-07',
  endDate: '2026-12-13', targetMinutes: 180} as GoalRecord;
const fixture: SettingsIndexContext = {
  life: true, universalSearch: true, captureTokens: true, beta: true, osNavigation: 'B', tutorChat: true, agenda: true, exam: true, atlas: true,
  demo: true, pad: true, native: true, serverReminders: true, muted: true, systemNight: false, hideLife: true,
  moneyChat: true, nativePlanning: {studyMode: true, calendarSync: true, busyCalendars: ['work', 'personal']},
  appearance: {mode: 'auto', dayTheme: 'catppuccin-latte', nightTheme: 'warm-graphite-oled', textSize: 175, highContrast: true},
  effects: {chime: false, sounds: true, reduceEffects: true, haptics: true},
  settings: {desiredRetention: .92, newPerDay: 15, clock24h: false, tutorRules: 'Ask for a definition first.',
    notify: {enabled: true, mode: 'daily', quiet: {start: '23:30', end: '06:30'}, studyTime: '07:05'}} as Settings,
  math: {recognition: true, automatic: false},
  writing: {scopeKey: 'demo', available: true, fasterTyping: true, mode: 'strict', surfaces: {words: true, replace: true, correction: false, ghost: false}},
  writingFull: true, writingExpanded: true, writingPersonalization: true,
  subjects: [{id: 'algebra-example', name: 'Linéar Algebra', position: 0, glyph: 'λ', hue: 'amber'}],
  goals: [goal], activities: [activity], weeklyCapacity: [0, 90, 30, 60, 90, 30, 0],
  integrations: [{provider: 'arxiv', status: 'ready', syncedAt: null, config: {queries: ['cat:math.GN']}},
    {provider: 'gmail', status: 'needs_auth', syncedAt: null, config: {}}],
  security: {connections: '1 active connection', devices: '1 registered phone', passkeys: 'Set up', sites: 'No sites with access',
    browserRules: {revision: 'test', defaultsRevision: null, sessionId: null, sessionRevision: null, targets: [],
      browserSafety: {smsCodes: false, passwordFill: true}},
    snapshot: {stopped: false, sessions: [], connections: [{id: 'demo-chat', label: 'Study assistant', state: 'active', scopes: ['life.items.read'], lastUse: null}],
      phones: [{id: 'demo-phone', label: 'Tablet', revokedAt: null, createdAt: recordTimes.createdAt, reachable: true}]}},
};

const expectedControls = {
  appearance: ['theme-mode', 'day-colour-theme', 'night-colour-theme', 'warm-paper', 'warm-graphite', 'warm-graphite-oled',
    'catppuccin-latte', 'catppuccin-latte-dark', 'catppuccin-latte-dark-oled', 'text-size', 'reduce-motion', 'high-contrast',
    'muted-background', 'haptics', 'phase-chime', 'sounds', 'hide-life-on-today'],
  tutor: ['checkpoint-chat', 'manual-handoff', 'chatgpt-plan', 'teaching-style', 'tutor-rules', 'reset-tutor-rules', 'math-input', 'draw-symbols',
    'automatic-insertion', 'writing-aid', 'faster-typing', 'suggestion-model', 'suggestion-mode', 'writing-aid-words', 'writing-aid-replace',
    'writing-aid-correction', 'writing-aid-ghost', 'personalize-suggestions', 'forget-writing-preferences', 'writing-aid-week'],
  study: ['target-recall', 'new-cards-a-day', 'focus-mode', 'focus-preset-25', 'focus-preset-50', 'focus-preset-90', 'focus-length',
    'break-length', 'long-break', 'focus-cycles', 'flowtime-break-ratio', 'long-session-guard', 'focus-drift', 'focus-urges', 'review-cards',
    'review-minutes', 'reserve-review-time', 'math-shortcuts', 'review-tuning', 'tune-to-my-reviews', 'activities', 'add-activity',
    'activity-preset-one', 'activity-name-preset-one', 'activity-mode-preset-one',
    'activity-focus-minutes-preset-one', 'activity-break-minutes-preset-one', 'activity-long-break-minutes-preset-one', 'activity-cycles-preset-one',
    'activity-order-preset-one', 'activity-archive-preset-one'],
  planning: ['scheduling-algorithm', 'exam-card-creation', 'daily-minimum', 'day-starts', 'day-ends', 'daily-intention', 'week-start', 'time-display',
    'weekly-capacity', 'capacity-0', 'capacity-1', 'capacity-2', 'capacity-3', 'capacity-4', 'capacity-5', 'capacity-6', 'capacity-copy-monday',
    'capacity-weekdays', 'capacity-weekends', 'capacity-copy-last-week', 'gap-between-blocks',
    'longest-stretch', 'study-mode', 'calendar-sync', 'busy-calendars', 'study-goals', 'add-goal', 'goal-goal-one', 'goal-period-goal-one',
    'goal-target-goal-one', 'goal-subject-goal-one', 'goal-starts-goal-one', 'goal-ends-goal-one', 'goal-archive-goal-one'],
  reminders: ['allow-reminders', 'reminder-schedule', 'preferred-study-time', 'reminder-daily-cap', 'reminder-kind-due',
    'reminder-kind-deadline', 'reminder-kind-behind', 'reminder-kind-resume', 'reminder-kind-tutor', 'reminder-kind-digest',
    'reminder-kind-plan', 'reminder-kind-rhythm', 'reminder-card-proposals', 'due-threshold', 'quiet-hours', 'quiet-hours-start',
    'quiet-hours-end', 'digest-day', 'digest-time', 'system-notification-settings', 'reminder-kind-examMorning', 'reminder-kind-examFollowup',
    'send-test-reminder', 'notification-permission', 'on-time-alarms'],
  subjects: ['subject-algebra-example', 'subject-algebra-example-name', 'subject-algebra-example-glyph', 'subject-algebra-example-colour'],
  data: ['account', 'sign-out', 'device-notes', 'backup', 'delete-account', 'capture-tokens', 'capture-device', 'create-capture-token',
    'app-version', 'check-for-updates', 'release-notes'],
  privacy: ['clear-search-history'],
  security: ['connections', 'tutor-connector', 'tutor-connector-status', 'tutor-grants', 'connector-address', 'replace-connector-address', 'site-access', 'devices', 'passkeys',
    'audit', 'what-claude-saw', 'site-rules', 'browser-safety', 'browser-sms-codes', 'browser-password-fill', 'browser-password-fill-sites',
    'money-chat-grants', 'blocked-for-ai', 'live-sessions', 'revoke-all', 'integration-gmail-grant',
    'integration-gmail-revoke', 'integration-arxiv-grant', 'integration-arxiv-revoke', 'manage-integration-grants'],
  integrations: ['integration-gmail', 'review-gmail-access', 'integration-youtube', 'integration-youtube-config', 'integration-arxiv',
    'integration-arxiv-config', 'integration-github', 'integration-github-config', 'all-integrations', 'set-up-integration', 'follow-youtube', 'follow-github',
    'gmail-consent-allow', 'gmail-consent-deny'],
  advanced: ['beta-testing', 'main-navigation', 'diagnostics', 'copy-diagnostics', 'decision-details', 'schedule-details', 'knowledge-by-area',
    'model-health', 'diagnostic-key', 'atlas-tuning', 'mastery-threshold', 'stretch-share', 'plan-first-minimum-minutes', 'card-quota-share', 'card-share-of-a-block',
    'card-weight-in-exam-utility', 'ask-confidence-before-problems'],
} as const;

describe('Settings search coverage', () => {
  it('indexes every Settings section and each editable or navigable row by label with a destination and breadcrumb', () => {
    const rows = buildSettingsIndex(fixture);
    for (const [section, ids] of Object.entries(expectedControls)) {
      for (const id of [`section-${section}`, ...ids]) {
        const entry = rows.find(row => row.id === id);
        expect(entry, id).toBeDefined();
        const url = new URL(entry!.href, 'https://example.invalid');
        expect(url.pathname, id).toBe('/settings');
        expect(url.searchParams.get('section'), id).toBe(section);
        expect(url.searchParams.get('setting'), id).toBe(id);
        expect(entry!.breadcrumb[0], id).toBe('Settings');
        expect(searchSettings(rows, entry!.label).map(row => row.id), id).toContain(id);
        expect(entry!.synonyms.length, id).toBeGreaterThan(0);
      }
    }
    expect(new Set(rows.map(row => row.id)).size).toBe(rows.length);
    expect(rows.find(row => row.id === 'safety-check')?.href).toBe('/settings?setting=safety-check');
  });

  it('ranks names and synonyms, shows the saved value and opens the right duplicate field', () => {
    const rows = buildSettingsIndex(fixture);
    expect(searchSettings(rows, 'FÓNT SCALE')[0]).toMatchObject({id: 'text-size', value: '175%', breadcrumb: ['Settings', 'Appearance']});
    expect(searchSettings(rows, 'reminders')[0]).toMatchObject({id: 'section-reminders', value: 'Daily summary'});
    expect(searchSettings(rows, 'quiet hours start')[0]).toMatchObject({id: 'quiet-hours-start', value: '23:30', breadcrumb: ['Settings', 'Reminders', 'Quiet hours']});
    expect(searchSettings(rows, 'quiet hours starts')[0]).toMatchObject({id: 'quiet-hours-start', focusLabel: 'Starts',
      href: '/settings?section=reminders&setting=quiet-hours-start'});
    expect(searchSettings(rows, 'linear algebra glyph')[0]).toMatchObject({id: 'subject-algebra-example-glyph', anchor: 'subject-glyph', value: 'λ'});
    expect(searchSettings(rows, 'deep proofs cycles')[0]).toMatchObject({id: 'activity-cycles-preset-one', anchor: 'activity-cycles', value: '4'});
    expect(searchSettings(rows, 'arxiv search queries')[0]).toMatchObject({id: 'integration-arxiv-config', value: 'cat:math.GN'});
    const web = buildSettingsIndex({...fixture, native: false});
    expect(searchSettings(web, 'study assistant')[0]).toMatchObject({id: 'connection-demo-chat', value: 'Active'});
    expect(searchSettings(web, 'tablet')[0]).toMatchObject({id: 'security-device-demo-phone', value: 'Reachable'});
    expect(searchSettings(rows, 'study assistant')).toEqual([]);
    expect(searchSettings(rows, 'tablet')).toEqual([]);
    expect(searchSettings(rows, 'weekly capacity Monday')[0]).toMatchObject({id: 'capacity-1', href: '/settings?section=planning&capacity=1&setting=capacity-1'});
    expect(searchSettings(rows, 'scheduling algorithm')[0]).toMatchObject({id: 'scheduling-algorithm', value: 'New'});
    expect(searchSettings(rows, 'grant console web search database name')).toEqual([]);
  });

  it('only indexes feature- and platform-specific control rows where they can be opened', () => {
    const settings = buildSettingsIndex({...fixture, life: false, universalSearch: false, native: false, captureTokens: false, beta: false,
      osNavigation: null, agenda: false, exam: false, atlas: false, pad: false, writingFull: false, moneyChat: false,
      writing: {...fixture.writing, fasterTyping: false}, serverReminders: false});
    const app = buildSettingsIndex({...fixture, serverReminders: false});
    for (const id of ['section-integrations', 'hide-life-on-today', 'capture-tokens', 'exam-card-creation', 'send-test-reminder',
      'atlas-tuning', 'app-version', 'personalize-suggestions', 'main-navigation', 'what-claude-saw', 'money-chat-grants',
      'section-privacy', 'clear-search-history']) {
      expect(settings.some(row => row.id === id), id).toBe(false);
    }
    expect(settings.some(row => row.id === 'passkeys')).toBe(true);
    expect(settings.some(row => row.id === 'tutor-connector')).toBe(true);
    expect(app.some(row => row.id === 'reminders-inbox-only')).toBe(true);
    expect(app.some(row => row.id === 'reminder-card-proposals')).toBe(false);
  });

  it('finds the connection and site rows by their action labels', () => {
    const security = fixture.security!;
    const snapshot = security.snapshot!;
    const origin = 'https://catalogue.example.invalid';
    const rows = buildSettingsIndex({...fixture, native: false, security: {...security,
      snapshot: {...snapshot, connections: snapshot.connections.map(connection => ({...connection, state: 'suspended'}))},
      siteRows: [{origin, source: 'installed', level: 'read-only', duration: 'installed', since: recordTimes.createdAt, grant_id: null, status: 'active'}],
    }});
    for (const query of ['Resume Study assistant', 'Revoke Study assistant']) {
      expect(searchSettings(rows, query)[0]).toMatchObject({id: 'connection-demo-chat', value: 'Suspended'});
    }
    expect(searchSettings(rows, `Revoke ${origin}`)[0]).toMatchObject({id: `site-access-${origin}`, value: 'Active'});
  });

  it('reports expired connection permissions and active phone sessions', () => {
    const security = fixture.security!;
    const snapshot = security.snapshot!;
    const [phone] = snapshot.phones;
    const rows = buildSettingsIndex({...fixture, native: false, security: {...security,
      snapshot: {
        ...snapshot, connections: snapshot.connections.map(connection => ({...connection, scopes: []})),
        sessions: [{id: 'session-one', mode: 'watch', expiresAt: '2026-12-08T12:00:00Z', deviceId: phone.id, device: phone.label}],
      },
    }});
    expect(searchSettings(rows, 'Revoke Study assistant')[0]).toMatchObject({id: 'connection-demo-chat', value: 'No active permissions'});
    expect(searchSettings(rows, 'Tablet')[0]).toMatchObject({id: 'security-device-demo-phone', value: 'In session'});
  });

  it('finds archived Exam tutor access and reports its revocation status', () => {
    const rows = buildSettingsIndex({...fixture, native: false, security: {...fixture.security!, tutorGrants: [{
      kind: 'exam', id: 'archived-exam', turnId: 'exam-turn', version: 1, targetId: 'exam-sitting', expiresAt: '2026-12-09T12:00:00Z',
      title: 'Practice exam', pathTitle: 'Algebra', pathSlug: 'algebra', archivedExamPath: true,
    }]}});
    expect(searchSettings(rows, 'Practice exam')[0]).toMatchObject({
      id: 'tutor-grant-exam-archived-exam', href: '/settings?section=security&view=connections&setting=tutor-grant-exam-archived-exam',
      value: expect.stringMatching(/^Algebra · Expires .+ · Revocation unavailable$/),
    });
  });

  it('reports the effective writing aids when Strict or an unavailable workspace disables a saved preference', () => {
    const strict = {...fixture.writing, surfaces: {...fixture.writing.surfaces, ghost: true}};
    const rows = buildSettingsIndex({...fixture, writing: strict});
    expect(searchSettings(rows, 'faded continuations')[0]).toMatchObject({id: 'writing-aid-ghost', value: 'Off'});
    expect(searchSettings(rows, 'keyboard word suggestions')[0]).toMatchObject({id: 'writing-aid-words', value: 'On'});

    const unavailable = buildSettingsIndex({...fixture, writing: {...strict, available: false, mode: 'balanced'}});
    expect(searchSettings(unavailable, 'keyboard word suggestions')[0]).toMatchObject({id: 'writing-aid-words', value: 'Off'});
  });

  it.each([
    {native: false, serverReminders: false, range: '22:00 – 07:00', start: '22:00', end: '07:00'},
    {native: true, serverReminders: true, range: '22:00 – 07:00 (server reminders)', start: '22:00', end: '07:00'},
    {native: true, serverReminders: false, range: 'No quiet hours set', start: undefined, end: undefined},
  ])('reports effective quiet hours ($native, $serverReminders)', ({native, serverReminders, range, start, end}) => {
    const rows = buildSettingsIndex({...fixture, native, serverReminders,
      settings: {...fixture.settings!, notify: {enabled: true, mode: 'daily'}}});
    expect(rows.find(row => row.id === 'quiet-hours')?.value).toBe(range);
    expect(rows.find(row => row.id === 'quiet-hours-start')?.value).toBe(start);
    expect(rows.find(row => row.id === 'quiet-hours-end')?.value).toBe(end);
  });

  it('reports the server fallback for only an invalid endpoint from legacy settings', () => {
    const settings = {...fixture.settings!, notify: {enabled: true, mode: 'daily', quiet: {start: '23:30', end: 'invalid'}}} as Settings;
    const rows = buildSettingsIndex({...fixture, native: false, settings});
    expect(rows.find(row => row.id === 'quiet-hours')?.value).toBe('23:30 – 07:00');
    expect(searchSettings(rows, 'quiet hours ends')[0]).toMatchObject({id: 'quiet-hours-end', value: '07:00'});
  });
});
