// The SQL gate runs plain Node. Older Edge modules also need type-only import
// elision when the original import omits the type keyword.
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const repo = new URL('../../../../', import.meta.url).href;
const deps = new URL('supabase/functions/mcp/deps.ts', repo).href;
registerHooks({
  load(url, context, nextLoad) {
    if (url === deps) {
      // The handlers receive an explicit test Context. No Deno SDK or service credentials are needed.
      return { format: 'module', shortCircuit: true, source:
        "export function createClient() { throw Error('Inject the test database client'); }" };
    }
    if (!url.startsWith(repo) || !url.endsWith('.ts') || url.includes('/node_modules/')) {
      return nextLoad(url, context);
    }
    const fileName = fileURLToPath(url);
    const { outputText } = ts.transpileModule(readFileSync(fileName, 'utf8'), {
      fileName, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    });
    return { format: 'module', source: outputText, shortCircuit: true };
  },
});
