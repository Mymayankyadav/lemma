import type { QueueFilter } from '../../../data/types';
import { isFlagOn } from '../../../flags';
import type { SearchCommand } from './types';

async function undoStartedReview(run: { id: string; version: number }, assertCurrent: () => void) {
  const { getMode, getDemoProfile } = await import('../../../data/mode');
  assertCurrent();
  if (getMode() !== 'demo') {
    const { getReviewRunApi } = await import('../../../data/review-runs');
    assertCurrent();
    await getReviewRunApi().abandonRun(run.id, run.version);
    return;
  }
  // The v6 demo adapter has a separate run representation and no abandon method.
  // Remove only the untouched round created by this command, preserving other runs.
  const key = 'lemma.v6.demo.review-runs.v1' + (getDemoProfile() === 'first-use' ? '.first-use' : '');
  const stored = sessionStorage.getItem(key);
  const snapshot = stored ? JSON.parse(stored) as { schema: number; runs: { id: string; version: number; position: number }[] } : null;
  const current = snapshot?.schema === 1 && Array.isArray(snapshot.runs) ? snapshot.runs.find(item => item.id === run.id) : null;
  if (!current || current.version !== run.version || current.position !== 0) throw Error('This review has changed. Its progress was kept.');
  sessionStorage.setItem(key, JSON.stringify({ ...snapshot, runs: snapshot!.runs.filter(item => item.id !== run.id) }));
}

export const timerCommand: SearchCommand = {
  name: 'timer', usage: '/timer 25',
  preview(args) {
    const match = /^(\d{1,3})(?:\s*(?:minutes?|mins?|m))?(?:\s+(.+))?$/i.exec(args);
    const minutes = Number(match?.[1]);
    if (!match || minutes < 1 || minutes > 480) return null;
    const intent = match[2]?.trim().slice(0, 200) || 'Focused study';
    return {
      title: `Start a ${minutes}-minute timer`, detail: intent,
      async execute(context) {
        const [{ getStudyApi }, { getPresetApi }, { announceFocusChange }] = await Promise.all([
          import('../../../data/study'), import('../../../data/presets'), import('../../../app/v7/focus'),
        ]);
        context.assertCurrent();
        const study = getStudyApi(), presets = getPresetApi();
        const active = await study.activeStudyEntry();
        context.assertCurrent();
        if (active) throw Error('Finish or discard your current timer first.');
        const { record: preset } = await presets.createPreset({ label: `${minutes}-minute focus`, mode: 'pomodoro', focusMinutes: minutes,
          breakMinutes: 5, longBreakMinutes: 15, cycles: 1 });
        context.assertCurrent();
        const { record } = await study.startStudyEntry({ intent, source: 'timer', presetId: preset.id }).catch(async error => {
          context.assertCurrent();
          await presets.deletePreset(preset.id, preset.version).catch(() => undefined);
          throw error;
        });
        context.assertCurrent();
        // The timer captured the configuration. Archive this one-use preset so it stays out of Activities.
        const archived = await presets.archivePreset(preset.id, preset.version).then(() => true, () => false);
        context.assertCurrent();
        const previous = context.getLocation();
        announceFocusChange();
        context.navigate('/focus');
        return { message: 'Focus timer started', async undo() {
          await study.discardStudyEntry(record.id, record.version);
          context.assertCurrent();
          if (!archived) await presets.archivePreset(preset.id, preset.version);
          context.assertCurrent();
          announceFocusChange();
          if (context.getLocation() === '/focus') context.navigate(previous, { replace: true });
        } };
      },
    };
  },
};

const allReviews: QueueFilter = { decks: [], sessionId: null, conceptSlug: null, includeNew: true, newOnly: false };

export const reviewCommand: SearchCommand = {
  name: 'review', usage: '/review',
  preview(args) {
    if (args) return null;
    return { title: 'Start or resume a review', detail: 'Review the cards in your current queue.',
      async execute(context) {
        const [review, { getApi }] = await Promise.all([import('../../review-run/v6/adapter'), import('../../../data')]);
        context.assertCurrent();
        const previous = context.getLocation();
        const active = await review.resumeRun();
        context.assertCurrent();
        if (active) {
          const to = `/review/run?run=${encodeURIComponent(active.id)}`;
          context.navigate(to);
          return { message: 'Review opened', async undo() {
            if (context.getLocation() === to) context.navigate(previous, { replace: true });
          } };
        }
        const api = getApi();
        const queue = await api.getReviewItems(allReviews);
        context.assertCurrent();
        if (!queue.length) throw Error('There are no cards ready to review.');
        const settingsVersion = await review.currentSettingsVersion();
        context.assertCurrent();
        const run = await review.startRun({ selectedDeckIds: [], filters: { sessionId: null, conceptSlug: null, includeNew: true, newOnly: false },
          cardBudget: Math.min(queue.length, 2000), minuteBudget: Math.min(queue.length, 1440), schedulerVersion: 'fsrs-v6', settingsVersion }, queue);
        context.assertCurrent();
        const to = `/review/run?run=${encodeURIComponent(run.id)}`;
        context.navigate(to);
        return { message: 'Review started', async undo() {
          await undoStartedReview(run, context.assertCurrent);
          context.assertCurrent();
          if (context.getLocation() === to) context.navigate(previous, { replace: true });
        } };
      },
    };
  },
};

export const readCommand: SearchCommand = {
  name: 'read', usage: '/read or /read book title',
  preview(args) {
    if (!isFlagOn('reader')) return { title: 'Open Reader', detail: 'Enable Reader to open books.' };
    return { title: args ? 'Open a book' : 'Resume reading', detail: args || 'Continue your last book, or open the library.',
      async execute(context) {
        const [library, model, { libraryBookHref }] = await Promise.all([
          import('../../reader/library/data'), import('../../reader/library/model'), import('../../reader/library/entry'),
        ]);
        context.assertCurrent();
        const previous = context.getLocation();
        const { books, recent } = model.libraryBooks(await library.loadLibrary());
        context.assertCurrent();
        const needle = args.toLowerCase();
        const book = args ? books.find(row => row.source.title.toLowerCase() === needle)
          ?? books.find(row => row.source.title.toLowerCase().includes(needle)) : recent[0];
        if (args && !book) throw Error('No book with that title is in your library.');
        const to = book ? book.sections.length ? `/read/${encodeURIComponent(book.source.id)}` : libraryBookHref(book.source.id) : '/read';
        context.navigate(to);
        return { message: book ? 'Book opened' : 'Reader opened', async undo() {
          if (context.getLocation() === to) context.navigate(previous, { replace: true });
        } };
      },
    };
  },
};
