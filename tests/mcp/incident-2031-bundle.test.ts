import assert from 'node:assert/strict'

const root = new URL('../../', import.meta.url)
const functions = new URL('supabase/functions/', root)
const entrypoint = new URL('mcp/index.ts', functions)
const MAX_MODULE_BYTES = 10_000_000

async function* files(directory: URL): AsyncGenerator<URL> {
  for await (const entry of Deno.readDir(directory)) {
    const path = new URL(entry.name + (entry.isDirectory ? '/' : ''), directory)
    if (entry.isDirectory) yield* files(path)
    else if (entry.isFile) yield path
  }
}

function resolutionErrors(value: unknown): string[] {
  if (value === null || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, entry]) =>
    key === 'error' ? [String(entry)] : resolutionErrors(entry))
}

Deno.test('incident #2031: the reader type-checks against the vendored page API', async () => {
  const result = await new Deno.Command(Deno.execPath(), {
    args: ['check', '--node-modules-dir=none', '--no-lock', 'supabase/functions/mcp/reader-pdf.ts'],
    cwd: root,
    stderr: 'piped',
  }).output()
  assert.equal(result.code, 0, new TextDecoder().decode(result.stderr))
})

Deno.test('incident #2031: Edge functions never import the whole PDF.js npm package', async () => {
  const imports = []
  for await (const path of files(functions)) {
    if ((await Deno.readTextFile(path)).includes('npm:pdfjs-dist')) {
      imports.push(path.href.slice(root.href.length))
    }
  }
  assert.deepEqual(imports, [], 'Use only the vendored PDF.js runtime files in Edge functions.')
})

Deno.test('incident #2031: the MCP module graph stays within 10 MB', async () => {
  const result = await new Deno.Command(Deno.execPath(), {
    args: ['info', '--json', 'supabase/functions/mcp/index.ts'],
    cwd: root,
    stdout: 'piped',
    stderr: 'piped',
  }).output()
  const decoder = new TextDecoder()
  assert.equal(result.code, 0, decoder.decode(result.stderr))
  const graph = JSON.parse(decoder.decode(result.stdout)) as {
    roots: string[]
    modules: { specifier: string; kind?: string; size?: number; error?: string }[]
  }
  assert.ok(graph.roots.includes(entrypoint.href), 'Measure the MCP entrypoint itself.')
  assert.ok(graph.modules.length > 0, 'Deno must resolve a nonempty module graph.')
  assert.deepEqual(resolutionErrors(graph), [], 'Every graph module and dependency must resolve.')
  for (const name of ['pdf.min.mjs', 'pdf.worker.min.mjs']) {
    const specifier = new URL(`_shared/vendor/pdfjs-6.4.299/${name}`, functions).href
    assert.ok(graph.modules.some(module => module.specifier === specifier && (module.size ?? 0) > 0),
      `${name} must be included in the MCP module graph, not loaded as an external worker.`)
  }
  let bytes = 0
  for (const module of graph.modules) {
    if (module.size === undefined) {
      // Deno lists Node builtins and npm package references without source
      // sizes. The separate import guard prevents the PDF.js package packing
      // regression; the graph budget includes both vendored runtime modules.
      assert.ok(['node', 'npm', 'external'].includes(module.kind ?? ''),
        `Missing source size for ${module.specifier}`)
      continue
    }
    assert.ok(Number.isSafeInteger(module.size) && module.size >= 0,
      `Invalid source size for ${module.specifier}`)
    bytes += module.size
  }
  assert.ok(bytes > 0, 'Deno must report source sizes.')
  console.log(`MCP module graph: ${bytes} bytes across ${graph.modules.length} modules`)
  assert.ok(bytes <= MAX_MODULE_BYTES,
    `MCP module graph is ${bytes} bytes; maximum is ${MAX_MODULE_BYTES} bytes (10 MB).`)
})
