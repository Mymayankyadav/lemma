import type { CommandPreview, SearchCommand } from './types';

export const taskCommand: SearchCommand = {
  name: 'task', usage: '/task Buy filter',
  preview: title => title && title.length <= 200 ? {
    title: 'Add task', detail: title,
    async execute(context) {
      const { getTaskApi } = await import('../../../data/tasks');
      context.assertCurrent();
      const api = getTaskApi();
      const { record } = await api.createTask({ title });
      context.assertCurrent();
      context.invalidate?.(['tasks', 'home', 'calendar']);
      return { message: 'Task added', async undo() {
        await api.deleteTask(record.id, record.version);
        context.invalidate?.(['tasks', 'home', 'calendar']);
      } };
    },
  } : null,
};

export const noteCommand: SearchCommand = {
  name: 'note', usage: '/note Ideas for the next reading session',
  preview: body => body && body.length <= 4000 ? {
    title: 'Capture a note', detail: body,
    async execute(context) {
      const [captures, model] = await Promise.all([import('../../../data/quick-captures'), import('../../../data/quick-captures/model')]);
      context.assertCurrent();
      const api = captures.getQuickCaptureApi();
      const { id } = await api.save({ id: model.quickCaptureId(), body, files: [] });
      context.assertCurrent();
      context.invalidate?.(['quick-captures', 'home', 'proposals']);
      return { message: 'Note captured', async undo() {
        await api.discard(id);
        context.invalidate?.(['quick-captures', 'home', 'proposals']);
      } };
    },
  } : null,
};

export function deadlinePreview(date: string, detail: string): CommandPreview {
  return { id: 'deadline', title: 'Add deadline', detail, async execute(context) {
    const { getDeadlineApi } = await import('../../../data/deadlines');
    context.assertCurrent();
    const api = getDeadlineApi();
    const { record } = await api.createDeadline({ title: `Deadline · ${detail}`, kind: 'other', due: { kind: 'date', date } });
    context.assertCurrent();
    context.invalidate?.(['deadlines', 'home', 'calendar']);
    return { message: 'Deadline added', async undo() {
      await api.deleteDeadline(record.id, record.version);
      context.invalidate?.(['deadlines', 'home', 'calendar']);
    } };
  } };
}

const sections = new Map<string, { title: string; section: string }>([
  ['appearance', { title: 'Appearance', section: 'appearance' }], ['tutor', { title: 'Tutor', section: 'tutor' }],
  ['study', { title: 'Study and review', section: 'study' }], ['review', { title: 'Study and review', section: 'study' }],
  ['planning', { title: 'Planning', section: 'planning' }], ['reminders', { title: 'Reminders', section: 'reminders' }],
  ['notifications', { title: 'Reminders', section: 'reminders' }], ['subjects', { title: 'Subjects', section: 'subjects' }],
  ['privacy', { title: 'Privacy', section: 'privacy' }], ['data', { title: 'Data and account', section: 'data' }],
  ['account', { title: 'Data and account', section: 'data' }], ['advanced', { title: 'Advanced', section: 'advanced' }],
  ['beta', { title: 'Beta testing', section: 'advanced' }], ['beta testing', { title: 'Beta testing', section: 'advanced' }],
  ['security', { title: 'Connections and security', section: 'security' }], ['integrations', { title: 'Integrations', section: 'integrations' }],
]);

export const settingsCommand: SearchCommand = {
  name: 'settings', usage: '/settings privacy',
  preview(args) {
    const target = sections.get(args.toLowerCase());
    if (args && !target) return null;
    return { title: target ? `Open ${target.title} settings` : 'Open Settings', detail: target?.title ?? 'Settings overview',
      async execute(context) {
        const previous = context.getLocation();
        const to = target ? `/settings?section=${target.section}` : '/settings';
        context.navigate(to);
        return { message: 'Settings opened', async undo() {
          if (context.getLocation() === to) context.navigate(previous, { replace: true });
        } };
      },
    };
  },
};
