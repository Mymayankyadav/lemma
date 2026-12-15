// Bundle the same TypeScript handlers the Edge runtime serves, for plain Node's SQL runner.
// Each test supplies its own database context; creating a network client is an error.
import {build} from 'esbuild'
import {fileURLToPath} from 'node:url'

export async function edgeModules() {
  const root = fileURLToPath(new URL('../../../../', import.meta.url))
  const {outputFiles} = await build({
    stdin: {
      resolveDir: root,
      contents: `
        export {edit, add, grade, review} from './supabase/functions/mcp/tools/control.ts'
        export {createProject} from './supabase/functions/mcp/tools/write.ts'
        export {commitBatch} from './supabase/functions/mcp/db.ts'
        export {storeOriginal} from './supabase/functions/reader-import/source.ts'
        export {importTitle, uploadProblem} from './src/features/reader/library/model.ts'
        export {fakeContext} from './tests/unit/adaptive/fakedb.ts'
      `,
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    write: false,
    plugins: [{
      name: 'offline-edge-client',
      setup(builder) {
        builder.onLoad({filter: /\/supabase\/functions\/mcp\/deps\.ts$/}, () => ({
          contents: "export function createClient() { throw new Error('Unexpected network client in SQL fixture') }",
        }))
      },
    }],
  })
  return import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
}
