import {existsSync} from 'node:fs';
import {createRequire, registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import test from 'node:test';

const require = createRequire(import.meta.url);
const marked = pathToFileURL(require.resolve('marked')).href;
let katex;
try {katex = import.meta.resolve('katex');}
catch {
  // These reference-navigation cases contain no formula rendering.
  katex = 'data:text/javascript,export class ParseError extends Error {} export default {};';
}
registerHooks({resolve(specifier, context, nextResolve) {
  if (specifier === 'marked') return nextResolve(marked, context);
  if (specifier === 'katex') return nextResolve(katex, context);
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    for (const suffix of ['.ts', '/index.ts']) {
      const source = new URL(specifier + suffix, context.parentURL);
      if (existsSync(source)) return nextResolve(source.href, context);
    }
  }
  return nextResolve(specifier, context);
}});

const {registerCitationCases} = await import('../unit/reader/ask-citation-cases.ts');
registerCitationCases(test);
