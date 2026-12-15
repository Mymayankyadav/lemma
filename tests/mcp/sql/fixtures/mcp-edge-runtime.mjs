import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

// Edge Functions use Deno's versioned npm: specifiers. SQL CI installs the web
// app's pinned packages, but does not install the Edge transport or its schemas.
const edgePackages = new Map([
  ['npm:@modelcontextprotocol/server@2.4.0', '@modelcontextprotocol/server'],
  ['npm:zod@4.3.6', 'zod'],
  ['npm:@supabase/supabase-js@2.118.0', '@supabase/supabase-js'],
]);
const transport = new URL('./mcp-test-transport.mjs', import.meta.url).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    const name = edgePackages.get(specifier);
    if (!name) return nextResolve(specifier, context);
    try {
      return nextResolve(name, context);
    } catch (error) {
      if (error.code !== 'ERR_MODULE_NOT_FOUND' || name === '@supabase/supabase-js') throw error;
      return {url: transport, shortCircuit: true};
    }
  },
  load(url, context, nextLoad) {
    if (!url.startsWith('file:') || !url.endsWith('.ts')) return nextLoad(url, context);
    const source = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
      compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022},
    }).outputText;
    return {format: 'module', source, shortCircuit: true};
  },
});
