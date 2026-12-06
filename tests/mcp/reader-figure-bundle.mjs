// Edge uses a deployment-local bundle of the exact OS-L31 validator. Deno and
// the web build resolve JSON imports differently, so verify the bundle in tests.
import { fileURLToPath } from 'node:url';
import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const destination = new URL('../../supabase/functions/_shared/reader-figure.generated.ts', import.meta.url);
const { outputFiles } = await build({
  absWorkingDir: root,
  stdin: { contents: `export { prepareReaderFigure } from "./src/reader/figures/model.ts";
    export { default as readerFigureSchema } from "./contracts/v2/reader-figure.schema.json";`, resolveDir: root },
  bundle: true, format: 'esm', platform: 'neutral', target: 'esnext', write: false,
  banner: { js: '// @ts-nocheck\n// Generated from the OS-L31 figure validator. To refresh: node tests/mcp/reader-figure-bundle.mjs --write' },
});
const generated = outputFiles[0].text;
if (process.argv.includes('--write')) await writeFile(destination, generated);
else assert.equal(await readFile(destination, 'utf8'), generated, 'Regenerate the MCP figure validator from the OS-L31 source.');
