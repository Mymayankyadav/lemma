import {defineAction, parsedAction} from './types';
import {parseSearchAnswer, type SearchAnswer} from '../features/search/answers';
import {dateOf} from '../ui/line/words';

export interface QueryValues {query: string}
const ask = [{field: 'query' as const, slot: 'text' as const, ask: 'What are you looking for?'}];

export const searchLemma = defineAction<QueryValues>({
  name: 'Search Lemma', area: 'search', says: ['find comb space', 'search my notes for lindelof'],
  class: 'runs', undo: 'none', offline: 'works', leaves: 'account', knows: [],
  reads: {
    cues: [{words: '^find', weight: .72}, {words: '^search', weight: .78}, {words: '^search for', weight: .78}, {words: '^search lemma for', weight: .9},
      {words: '^search in lemma', weight: .9}, {words: '^search my', weight: .84}, {words: '^look for', weight: .74}, {words: '^where is', weight: .7},
      {words: '^where is my', weight: .74}, {words: '^dhundo', weight: .74}, {words: 'dhundo$', weight: .74}, {words: 'dhundho$', weight: .74}],
    slots: {}, text: 'needs', make: ({text}) => ({values: {query: text}}),
  },
  needs: ask, touches: () => null, button: () => 'Find', tells: values => '“' + values.query + '”',
  async check(values) {return values.query.trim().length > 1 ? {ok: true} : {ok: false, why: 'missing', says: 'What are you looking for?'};},
  async run(values, context) {
    const {searchEverything} = await import('../data/search/searchEverything');
    const found = await searchEverything(values.query, {});
    context.assertCurrent();
    return {message: found.length === 1 ? '1 result' : found.length + ' results', undo: null, found};
  },
});

export const searchWeb = defineAction<QueryValues>({
  name: 'Search the web', area: 'search', says: ['google path lifting lemma', 'search the web for kettle reviews'],
  class: 'runs', undo: 'none', offline: 'needs', leaves: 'web', knows: [],
  reads: {
    cues: [{words: '^google', weight: .92}, {words: '^search the web for', weight: .96}, {words: '^search the web', weight: .9}, {words: '^search web for', weight: .94},
      {words: '^search online for', weight: .94}, {words: '^web', weight: .6}, {words: '^look up', weight: .84}, {words: 'google karo$', weight: .9},
      {words: 'on google$', weight: .86}, {words: 'on the web$', weight: .84}, {words: '^search google for', weight: .96}],
    slots: {}, text: 'needs', make: ({text}) => ({values: {query: text}}),
  },
  needs: ask, touches: () => null, button: () => 'Search', tells: values => 'The web, for “' + values.query + '”',
  async check(values, context) {
    const [{looksLikeMoneyQuery}, {looksLikeBrowserSearchSecret}] = await Promise.all([
      import('../features/search/intent'), import('../platform/browser')]);
    if (looksLikeMoneyQuery(values.query) || looksLikeBrowserSearchSecret(values.query))
      return {ok: false, why: 'private', says: 'This stays on this device, so Lemma does not search the web for it.'};
    return context.openAddress ? {ok: true} : {ok: false, why: 'not-allowed', says: 'Pages cannot be opened here.'};
  },
  async run(values, context) {
    const {webSearchUrl} = await import('../features/search/engine');
    await context.openAddress!(webSearchUrl(values.query));
    return {message: 'Searching the web', undo: null};
  },
});

/** The same local grammar as Search. Copy is a separate, explicit panel action. */
export const sum = parsedAction<QueryValues & {answer: SearchAnswer}>({
  name: 'Sums and units', area: 'search', says: ['12% of 2400', '5 km in miles', 'days until 12 jan'],
  class: 'runs', undo: 'none', offline: 'works', leaves: 'nothing',
  parse(query, {today}) {
    const answer = parseSearchAnswer(query,new Date(today+'T12:00:00'));
    return answer ? {values: {query, answer}} : null;
  },
  needs: [...ask, {field: 'answer', slot: 'text', ask: 'What do you want to calculate?'}],
  touches: () => null, button: () => 'Copy', tells: values => values.answer.title,
  async check({query,answer}, context) {
    const today = dateOf(context.now?.() ?? new Date(),context.zone);
    const result = parseSearchAnswer(query,new Date(today+'T12:00:00'));
    return result && result.title === answer.title && result.date === answer.date && result.subtitle === answer.subtitle
      ? {ok:true} : {ok:false, why:'changed', says:'Check this line first.'};
  },
  async run({answer}) {return {message:answer.title,detail:answer.subtitle,undo:null};},
});
