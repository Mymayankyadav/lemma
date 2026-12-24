import {defineAction} from './types';
import {notesChanged} from '../features/search/line/noteReadings';

export interface TextValues {text: string}
const needs = [{field: 'text' as const, slot: 'text' as const, ask: 'What should the note say?'}];
const NOTE_KEYS = ['quick-captures', 'home', 'proposals'];

export const note = defineAction<TextValues>({
  name: 'Keep a note', area: 'notes', says: ['note the comb space is not locally connected', 'write down ask about the exam hall'],
  class: 'one-yes', undo: 'tested', offline: 'waits', leaves: 'account', knows: [],
  reads: {
    cues: [{words: '^note', weight: .94}, {words: '^note to self', weight: .96}, {words: '^note that', weight: .95}, {words: '^note down', weight: .95},
      {words: '^write down', weight: .9}, {words: '^jot down', weight: .92}, {words: '^make a note', weight: .94}, {words: '^make a note that', weight: .95},
      {words: '^keep a note', weight: .94}, {words: '^take a note', weight: .94}, {words: '^likh lo', weight: .92}, {words: 'likh lo$', weight: .9},
      {words: 'note kar lo$', weight: .92}, {words: 'note karo$', weight: .92}, {words: '^remember that', weight: .82}],
    slots: {}, text: 'needs', make: ({text}) => ({values: {text}}),
  },
  needs, touches: () => null, button: () => 'Keep note', tells: values => values.text,
  async check(values) {
    const {quickCaptureProblem} = await import('../data/quick-captures/model');
    const problem = quickCaptureProblem(values.text, []);
    return problem ? {ok: false, why: 'missing', says: problem} : {ok: true};
  },
  async run(values, context) {
    const {getQuickCaptureApi} = await import('../data/quick-captures');
    context.assertCurrent();
    const api = getQuickCaptureApi(), saved = await api.save({id: context.operationId, body: values.text, files: []});
    context.invalidate?.(NOTE_KEYS);
    notesChanged();
    return {message: 'Kept as a note', undo: async () => {
      if (!api.undoCreate) throw Error('Undo unavailable.');
      if (await api.undoCreate(saved) === 'changed') throw Error('This note has changed since. It was kept.');
      context.invalidate?.(NOTE_KEYS);
      notesChanged();
    }};
  },
});

export const thought = defineAction<TextValues>({
  name: 'Park a thought', area: 'notes', says: ['park this: does compact imply sequentially compact', 'later: look at the assumption again'],
  class: 'one-yes', undo: 'tested', offline: 'waits', leaves: 'account', knows: [],
  reads: {
    cues: [{words: '^park', weight: .9}, {words: '^park this', weight: .94}, {words: '^park a thought', weight: .96}, {words: '^park the thought', weight: .95},
      {words: '^thought', weight: .8}, {words: '^later', weight: .68}, {words: '^think about', weight: .5}, {words: 'baad mein sochna$', weight: .8}],
    slots: {}, text: 'needs', make: ({text}) => ({values: {text}}),
  },
  needs: [{field: 'text', slot: 'text', ask: 'What is the thought?'}], touches: () => null, button: () => 'Park it', tells: values => values.text,
  async check(values) {
    return values.text.length <= 500 ? {ok: true} : {ok: false, why: 'not-allowed', says: 'Keep a thought under 500 letters, or save it as a note.'};
  },
  async run(values, context) {
    const [{getThoughtApi}, {getStudyApi}] = await Promise.all([import('../data/parked-thoughts'), import('../data/study')]);
    const active = context.waited ? null : await getStudyApi().activeStudyEntry().catch(() => null);
    context.assertCurrent();
    const api = getThoughtApi(), {record,actionNo} = await api.createThought({
      studyEntryId: context.waited?.studyEntryId ?? active?.id ?? null, text: values.text,
      ...(context.waited&&{operationId:context.operationId}),
    });
    notesChanged();
    return {actionNo, message: 'Kept for later', undo: async () => {
      await api.deleteThought(record.id, record.version);
      notesChanged();
    }};
  },
});
