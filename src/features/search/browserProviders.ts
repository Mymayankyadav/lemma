import {
  browserSearchSupported, searchBrowserLocal, suggestBrowser,
} from '../../platform/browser';
import type {SearchProvider} from './types';

export {openBrowserSearchSettings} from '../../platform/browser';

export const hasBrowserSearch = () => browserSearchSupported('browserSearchLocal');
export const hasBrowserSuggestions = () => browserSearchSupported('browserSuggest');
export const hasBrowserSearchSettings = () => browserSearchSupported('browserSettingsOpen');

const matchLabels = {tab: 'Tab', bookmark: 'Bookmark', history: 'History'};

export const browserSearchProviders: readonly SearchProvider[] = [
  {
    id: 'browser',
    budgetMs: 50,
    localOnly: true,
    providesSavedLinks: true,
    async search({query, scope, kind, privateMoney}, signal) {
      if (signal.aborted || privateMoney || !query || (kind !== 'text' && kind !== 'url') ||
          (scope !== 'all' && scope !== 'browser' && scope !== 'tabs')) return [];
      const matches = await searchBrowserLocal(query);
      if (signal.aborted) return [];
      const rows = scope === 'tabs' ? matches.filter(match => match.kind === 'tab') : matches;
      return rows.map((match, index) => ({
        id: `browser:${match.kind}:${match.url}`,
        group: match.kind === 'bookmark' && scope === 'all' ? 'Saved links' : 'Browser',
        title: match.title.trim() || match.url,
        subtitle: `${matchLabels[match.kind]} · on this phone`,
        score: 0.75 / (1 + index / 10),
        action: {type: 'browser', url: match.url},
        remember: false,
      }));
    },
  },
  {
    id: 'web-suggestions',
    budgetMs: 300,
    async search({query, scope, kind, privateMoney}, signal) {
      if (signal.aborted || privateMoney || !query || kind !== 'text' || (scope !== 'all' && scope !== 'web')) return [];
      const suggestions = await suggestBrowser(query);
      if (signal.aborted) return [];
      const distinct = new Set(suggestions.map(text => text.trim()).filter(Boolean));
      return Array.from(distinct, (text, index) => ({
        id: `web:suggestion:${text}`,
        group: 'Web',
        title: text,
        subtitle: 'Search suggestion',
        score: 0.65 / (1 + index / 10),
        action: {type: 'web', query: text},
        remember: false,
      }));
    },
  },
];
