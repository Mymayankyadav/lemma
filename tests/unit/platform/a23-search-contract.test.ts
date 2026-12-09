// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {afterEach, expect, it, vi} from 'vitest';
import {
  BROWSER_SEARCH_LOCAL_LIMIT, BROWSER_SEARCH_QUERY_LIMIT, type LemmaLifePlugin,
} from '../../../src/platform/bridge';
import {platformPort} from '../../../src/platform/port';
import {browserSearchProviders} from '../../../src/features/search/browserProviders';
import fixture from '../../fixtures/android/a23-search.json';

const methods = [
  'browserSearchLocal', 'browserSuggest', 'browserSettingsOpen', 'browserOpenTab',
] as const satisfies readonly (keyof LemmaLifePlugin)[];
type BrowserContract = Pick<LemmaLifePlugin, typeof methods[number]>;

afterEach(() => vi.unstubAllGlobals());

it('matches the A23 exports, deadlines, and input limits', () => {
  expect(fixture.plugin).toBe('LemmaLife');
  expect(Object.keys(fixture.methods)).toEqual(methods);
  expect(fixture.methods.browserSearchLocal).toEqual({
    budgetMs: browserSearchProviders.find(provider => provider.id === 'browser')?.budgetMs,
    maxQueryLength: BROWSER_SEARCH_QUERY_LIMIT,
    maxLimit: BROWSER_SEARCH_LOCAL_LIMIT,
  });
  expect(fixture.methods.browserSuggest).toEqual({
    budgetMs: browserSearchProviders.find(provider => provider.id === 'web-suggestions')?.budgetMs,
    maxQueryLength: BROWSER_SEARCH_QUERY_LIMIT,
  });
});

it.each(fixture.cases)('$name', async ({method, request, result}) => {
  const nativePromise = vi.fn().mockResolvedValue(result);
  vi.stubGlobal('androidBridge', {postMessage: vi.fn()});
  vi.stubGlobal('Capacitor', {
    isNativePlatform: () => true, getPlatform: () => 'android', nativePromise,
    PluginHeaders: [{name: fixture.plugin, methods: methods.map(name => ({name, rtype: 'promise'}))}],
  });
  const life: BrowserContract = platformPort.life;
  if (!result.ok) {
    // Invalid native fixtures deliberately cross the typed request boundary.
    expect(methods).toContain(method);
    const invalid = life[method as keyof BrowserContract];
    await expect(Reflect.apply(invalid, life, [request])).resolves.toEqual(result);
    expect(nativePromise).not.toHaveBeenCalled();
    return;
  }
  switch (method) {
    case 'browserSearchLocal': {
      if (typeof request.q !== 'string' || typeof request.limit !== 'number') throw new Error('Invalid local search fixture');
      await expect(life.browserSearchLocal({q: request.q, limit: request.limit})).resolves.toEqual(result);
      break;
    }
    case 'browserSuggest': {
      if (typeof request.q !== 'string') throw new Error('Invalid suggestions fixture');
      await expect(life.browserSuggest({q: request.q})).resolves.toEqual(result);
      break;
    }
    case 'browserSettingsOpen':
      await expect(life.browserSettingsOpen()).resolves.toEqual(result);
      break;
    case 'browserOpenTab': {
      if (typeof request.url !== 'string' || (request.background !== undefined && typeof request.background !== 'boolean')) {
        throw new Error('Invalid tab fixture');
      }
      const options = request.background === undefined ? {url: request.url} : {url: request.url, background: request.background};
      await expect(life.browserOpenTab(options)).resolves.toEqual(result);
      break;
    }
    default:
      throw new Error(`Unknown native browser fixture method ${method}`);
  }
  expect(nativePromise).toHaveBeenCalledExactlyOnceWith(fixture.plugin, method, request);
});
