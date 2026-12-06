import {existsSync} from 'node:fs';
import {createRequire, registerHooks} from 'node:module';
import {afterEach, test} from 'node:test';
import {pathToFileURL} from 'node:url';

const holderKey = 'lemma.reader.plan-data-test';
const holder = {current: null};
globalThis[Symbol.for(holderKey)] = holder;
const storage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
const sharedStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
afterEach(() => {
  holder.current = null;
  if (storage) Object.defineProperty(globalThis, 'sessionStorage', storage);
  else Reflect.deleteProperty(globalThis, 'sessionStorage');
  if (sharedStorage) Object.defineProperty(globalThis, 'localStorage', sharedStorage);
  else Reflect.deleteProperty(globalThis, 'localStorage');
});

function boundary(path, body) {
  const context = `const holder = globalThis[Symbol.for(${JSON.stringify(holderKey)})];`;
  return [new URL(path, import.meta.url).href, 'data:text/javascript,' + encodeURIComponent(context + body)];
}

const boundaries = new Map([
  boundary('../../src/data/authBoundary.ts', `
    export const authGeneration = () => 1;
    export const authOwner = () => holder.current?.ownerId ?? null;
    export const authSignedOut = () => !holder.current;
    export const onAccountChange = () => () => {};
  `),
  boundary('../../src/data/deviceSession.ts', `
    export const readDeviceSession = () => holder.current
      ? {ownerId: holder.current.ownerId, sessionId: holder.current.sessionId} : null;
  `),
  boundary('../../src/data/exam/queries.ts', 'export const getExamApi = () => holder.current?.exam;'),
  boundary('../../src/data/reader.ts', `
    export const reader = new Proxy({}, {get: (_target, property) => Reflect.get(holder.current.reader, property)});
  `),
  boundary('../../src/features/reader/shared/liveReader.ts', `
    export const liveReader = new Proxy({}, {get: (_target, property) => Reflect.get(holder.current.liveReader, property)});
  `),
]);
const require = createRequire(import.meta.url);
const marked = pathToFileURL(require.resolve('marked')).href;
registerHooks({resolve(specifier, context, nextResolve) {
  if (specifier === 'marked') return nextResolve(marked, context);
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const source = new URL(specifier.endsWith('.ts') ? specifier : specifier + '.ts', context.parentURL);
    const mock = boundaries.get(source.href);
    if (mock) return nextResolve(mock, context);
    if (existsSync(source)) return nextResolve(source.href, context);
  }
  return nextResolve(specifier, context);
}});

const planData = await import('../../src/features/reader/plan/planData.ts');
const {registerPlanDataCases} = await import('../unit/reader/plan/data-fixture.ts');
registerPlanDataCases(test, planData, (fixture, fakeStorage, shared = fakeStorage) => {
  holder.current = fixture;
  Object.defineProperty(globalThis, 'sessionStorage', {value: fakeStorage, configurable: true});
  Object.defineProperty(globalThis, 'localStorage', {value: shared, configurable: true});
}, () => import(new URL('../../src/features/reader/plan/planData.ts?device=' + crypto.randomUUID(), import.meta.url).href));
