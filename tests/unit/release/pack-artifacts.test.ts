// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync, gunzipSync } from 'node:zlib'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { packArtifacts, validateWeb, verifyArtifacts } from '../../../scripts/release/pack-artifacts.mjs'
import { generateContracts } from '../../../contracts/generate.mjs'
import { renderKotlin } from '../../../scripts/tokens/kotlin.mjs'

const root = resolve(fileURLToPath(new URL('../../../', import.meta.url)))
const script = fileURLToPath(new URL('../../../scripts/release/pack-artifacts.mjs', import.meta.url))
const temporary = mkdtempSync(join(tmpdir(), 'n311-test-'))
const repo = join(temporary, 'repo'), cache = join(temporary, 'cache'), first = join(temporary, 'first'), second = join(temporary, 'second')
const names = ['LemmaTokens.kt', 'SHA256SUMS', 'contracts.tar.gz', 'lemma-web.tar.gz', 'provenance.json']
const webHtml = `<!doctype html><html><head>
<link rel="icon" href="/lemma/icons/favicon.svg">
<link rel="stylesheet" href="/lemma/assets/app.css">
<link rel="modulepreload" href="/lemma/assets/shared.js">
<script>window.fixture = 'inline prepaint';</script>
<script type="module">window.fixture = 'inline module';</script>
<script type="module" crossorigin src="/lemma/assets/app.js"></script>
</head><body>Android fixture</body></html>`
const webPaths = ['assets/app.css', 'assets/app.js', 'assets/shared.js', 'icons/apple-touch-icon.png', 'icons/favicon-32.png', 'icons/favicon.svg', 'index.html'].map(path => 'lemma/' + path)
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
const write = (path: string, value: string | Buffer) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, value) }
const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: {
  ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid', GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  GIT_AUTHOR_DATE: '1700000000 +0000', GIT_COMMITTER_DATE: '1700000000 +0000',
} }).trim()
let revision: string

function refresh(directory: string, mutate?: (value: ReturnType<typeof readJson>) => void) {
  const path = join(directory, 'provenance.json'), provenance = readJson(path)
  for (const name of ['LemmaTokens.kt', 'contracts.tar.gz', 'lemma-web.tar.gz']) {
    const bytes = readFileSync(join(directory, name))
    provenance.artifacts[name].bytes = bytes.length; provenance.artifacts[name].sha256 = sha(bytes)
  }
  mutate?.(provenance)
  writeFileSync(path, JSON.stringify(provenance, null, 2) + '\n')
  writeFileSync(join(directory, 'SHA256SUMS'), names.filter(name => name !== 'SHA256SUMS').sort()
    .map(name => sha(readFileSync(join(directory, name))) + '  ' + name + '\n').join(''))
}

function damaged(change: (directory: string) => void, expected: RegExp) {
  const directory = mkdtempSync(join(temporary, 'damaged-'))
  cpSync(first, directory, { recursive: true }); change(directory)
  expect(() => verifyArtifacts({ repo, revision, directory })).toThrow(expected)
}

beforeAll(() => {
  mkdirSync(repo); mkdirSync(cache)
  for (const path of ['contracts', 'src/contracts', 'scripts/tokens/kotlin.mjs', 'src/ui/v7/design-tokens.json']) {
    mkdirSync(dirname(join(repo, path)), { recursive: true }); cpSync(join(root, path), join(repo, path), { recursive: true })
  }
  write(join(repo, 'input.txt'), 'pinned source\n')
  write(join(repo, '.env.production'), 'VITE_SUPABASE_URL=https://pinned.invalid\nVITE_SUPABASE_PUBLISHABLE_KEY=fixture-publishable-key\nVITE_FLAGS=poison\n')
  write(join(repo, 'package.json'), JSON.stringify({ name: 'n311-fixture', version: '1.0.0', private: true, type: 'module', devDependencies: { vite: 'file:fixture-vite' } }))
  write(join(repo, 'fixture-vite/package.json'), JSON.stringify({ name: 'vite', version: '0.0.0', type: 'module', scripts: { install: 'node -e "process.exit(99)"' } }))
  write(join(repo, 'package-lock.json'), JSON.stringify({ name: 'n311-fixture', version: '1.0.0', lockfileVersion: 3, requires: true, packages: {
    '': { name: 'n311-fixture', version: '1.0.0', devDependencies: { vite: 'file:fixture-vite' } },
    'fixture-vite': { name: 'vite', version: '0.0.0', dev: true, hasInstallScript: true },
    'node_modules/vite': { resolved: 'fixture-vite', link: true },
  } }))
  write(join(repo, 'scripts/generate-icons.mjs'), `import {mkdirSync,writeFileSync} from 'node:fs';
mkdirSync('public/icons',{recursive:true});
for(const name of ['favicon.svg','favicon-32.png','apple-touch-icon.png'])writeFileSync('public/icons/'+name,'generated icon');`)
  write(join(repo, 'fixture-vite/bin/vite.js'), `import assert from 'node:assert/strict';
import {cpSync,mkdirSync,readFileSync,writeFileSync,existsSync,chmodSync,utimesSync} from 'node:fs';
import {parseEnv} from 'node:util';
assert.deepEqual(process.argv.slice(2),['build','--mode','android','--outDir','dist-android/lemma','--emptyOutDir']);
const production=parseEnv(readFileSync('.env.production','utf8'));
assert.equal(process.env.VITE_SUPABASE_URL ?? production.VITE_SUPABASE_URL,'https://pinned.invalid');
assert.equal(process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? production.VITE_SUPABASE_PUBLISHABLE_KEY,'fixture-publishable-key');
for(const name of ['VITE_VAPID_PUBLIC_KEY','VITE_TYPEAHEAD_FP16_URL'])assert.equal(process.env[name],undefined);
assert.equal(process.env.VITE_FLAGS,'');
assert.equal(process.env.VITE_ALLOW_FLAG_OVERRIDES,'0');assert.equal(process.env.TZ,'UTC');assert.equal(process.env.LC_ALL,'C');
assert.equal(process.env.SOURCE_DATE_EPOCH,'1700000000');assert.equal(process.env.NODE_OPTIONS,undefined);assert.equal(process.env.VITE_POISON,undefined);
assert.equal(existsSync('.env.local'),false);assert.equal(existsSync('.npmrc'),false);
assert.equal(process.cwd().startsWith(${JSON.stringify(repo + '/')}),false);
mkdirSync('dist-android/lemma/assets',{recursive:true});
writeFileSync('dist-android/lemma/index.html',${JSON.stringify(webHtml)});
writeFileSync('dist-android/lemma/assets/app.js',readFileSync('input.txt'));
writeFileSync('dist-android/lemma/assets/shared.js','export const fixture = true;');
writeFileSync('dist-android/lemma/assets/app.css','body { color: black; }');
chmodSync('dist-android/lemma/assets/app.js',0o755);utimesSync('dist-android/lemma/assets/app.js',new Date(0),new Date(0));
cpSync('public/icons','dist-android/lemma/icons',{recursive:true});`)
  git('init', '-q'); git('add', '.'); git('commit', '-qm', 'Pinned build fixture'); revision = git('rev-parse', 'HEAD')
  write(join(repo, 'input.txt'), 'dirty checkout\n'); write(join(repo, '.env.local'), 'VITE_POISON=local'); write(join(repo, '.npmrc'), 'registry=https://unused.invalid')
  write(join(repo, 'dist-android/lemma/sentinel'), 'keep me')
  const previous = process.env.NODE_OPTIONS
  process.env.NODE_OPTIONS = '--require=/nonexistent/ambient-hook.cjs'
  try { packArtifacts({ repo, revision, cache, out: first }) } finally {
    if (previous === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = previous
  }
  chmodSync(join(repo, 'input.txt'), 0o755); utimesSync(join(repo, 'input.txt'), new Date(0), new Date(0))
  const command = spawnSync(process.execPath, [script, 'pack', '--repo', repo, '--revision', revision, '--cache', cache, '--out', second], {
    cwd: temporary, encoding: 'utf8', env: {
      ...process.env, VITE_POISON: 'ambient', VITE_FLAGS: 'poison', VITE_ALLOW_FLAG_OVERRIDES: '1',
      VITE_SUPABASE_URL: 'https://ambient.invalid', VITE_SUPABASE_PUBLISHABLE_KEY: 'ambient-fixture-key',
      GIT_DIR: '/nonexistent/ambient-git', TZ: 'Pacific/Honolulu', TMPDIR: repo,
    },
  })
  expect(command.status, command.stderr + command.stdout).toBe(0)
}, 60000)

afterAll(() => rmSync(temporary, { recursive: true, force: true }))

describe('N311 startup asset validation', () => {
  const entries = webPaths.map(path => ({ path, bytes: 10 }))

  it('accepts the generated entry, inline scripts and relative startup links with query strings', () => {
    expect(() => validateWeb(entries, webHtml)).not.toThrow()
    expect(() => validateWeb(entries, webHtml.replace('/lemma/assets/app.js', './assets/app.js?v=1&amp;mode=android'))).not.toThrow()
  })

  it.each(['assets/app.js', 'assets/shared.js', 'assets/app.css', 'icons/favicon.svg'].flatMap(path =>
    ['missing', 'empty'].map(kind => ({ path: 'lemma/' + path, kind }))))('refuses $kind startup asset $path', ({ path, kind }) => {
    const incomplete = kind === 'missing' ? entries.filter(entry => entry.path !== path) :
      entries.map(entry => entry.path === path ? { ...entry, bytes: 0 } : entry)
    expect(() => validateWeb(incomplete, webHtml)).toThrow(/Missing or empty required asset/)
  })

  it.each([
    '<html><body>No startup module</body></html>',
    '<script type="module">window.fixture = true;</script>',
    '<template><script type="module" src="/lemma/assets/app.js"></script></template>',
    '<!-- <script type="module" src="/lemma/assets/app.js"></script> -->',
  ])('requires an active external entry module in %s', html => {
    expect(() => validateWeb(entries, html)).toThrow(/must reference a nonempty local entry module/)
  })

  it('requires startup paths to resolve inside the local /lemma/ bundle', () => {
    expect(() => validateWeb(entries, webHtml.replace('/lemma/assets/app.js', 'https://cdn.example.invalid/app.js'))).toThrow(/local paths/)
    expect(() => validateWeb(entries, webHtml.replace('/lemma/assets/app.js', '/assets/app.js'))).toThrow(/local to \/lemma\//)
  })

  it('refuses a page accidentally configured as its own module entry', () => {
    expect(() => validateWeb(entries, webHtml.replace('/lemma/assets/app.js', '/lemma/index.html'))).toThrow(/JavaScript asset/)
  })
})

describe('N311 complete producer and verifier', () => {
  it('reproduces every output from the pin and preserves dirty caller files', () => {
    expect(readdirSync(first).sort()).toEqual(names)
    for (const name of names) expect(readFileSync(join(first, name)).equals(readFileSync(join(second, name))), name).toBe(true)
    const provenance = verifyArtifacts({ repo, revision, directory: first })
    expect(provenance.source.revision).toBe(revision); expect(provenance.attested).toBe(false)
    expect(provenance.artifacts['lemma-web.tar.gz'].entries.map((entry: { path: string }) => entry.path)).not.toContain('lemma/sentinel')
    expect(readFileSync(join(repo, 'input.txt'), 'utf8')).toBe('dirty checkout\n')
    expect(readFileSync(join(repo, 'dist-android/lemma/sentinel'), 'utf8')).toBe('keep me')
    expect(readFileSync(join(first, 'SHA256SUMS'), 'utf8').trim().split('\n')).toHaveLength(4)
    const verify = spawnSync(process.execPath, [script, 'verify', '--repo', repo, '--revision', revision, '--dir', relative(temporary, first)], { cwd: temporary, encoding: 'utf8' })
    expect(verify.status, verify.stderr).toBe(0)
    expect(JSON.parse(verify.stdout)).toMatchObject({ revision, attested: false })
  })

  it('packs and verifies the pinned v3 browser schemas and fixtures', () => {
    const { entries } = verifyArtifacts({ repo, revision, directory: first }).artifacts['contracts.tar.gz']
    for (const name of ['browser-step', 'browser-snapshot', 'browser-screenshot']) {
      for (const kind of ['schema', 'fixtures']) {
        const path = `contracts/v3/${name}.${kind}.json`
        const bytes = readFileSync(join(repo, path))
        expect(entries).toContainEqual({ path, bytes: bytes.length, sha256: sha(bytes) })
      }
    }
  })

  it('round-trips through independent GNU tar with all real generated contracts and tokens', () => {
    const extracted = join(temporary, 'extracted'); mkdirSync(extracted)
    for (const name of ['contracts.tar.gz', 'lemma-web.tar.gz']) {
      execFileSync('tar', ['-xzf', join(first, name), '-C', extracted])
      const listing = execFileSync('tar', ['-tvzf', join(first, name), '--numeric-owner', '--full-time'], { encoding: 'utf8', env: { PATH: process.env.PATH, TZ: 'UTC', LC_ALL: 'C' } })
      expect(listing.split('\n').filter(Boolean).every(line => /^-rw-r--r-- 0\/0\s+\d+ 2023-11-14 22:13:20 /.test(line))).toBe(true)
      const paths = execFileSync('tar', ['-tzf', join(first, name)], { encoding: 'utf8' }).trim().split('\n')
      const expected = name === 'lemma-web.tar.gz' ? webPaths :
        ['contracts/manifest.json', 'contracts/typescript/index.ts', 'contracts/kotlin/LemmaLifeContracts.kt',
          ...[readJson(join(repo, 'contracts/manifest.json')), ...readJson(join(repo, 'contracts/manifest.json')).extensions]
            .flatMap(version => version.schemas.flatMap((entry: { schema: string; fixtures: string }) => ['contracts/' + entry.schema, 'contracts/' + entry.fixtures]))].sort()
      expect(paths).toEqual(expected)
    }
    expect(readFileSync(join(extracted, 'lemma/assets/app.js'), 'utf8')).toBe('pinned source\n')
    expect(readFileSync(join(extracted, 'lemma/icons/favicon.svg'), 'utf8')).toBe('generated icon')
    const generated = generateContracts(join(repo, 'contracts'))
    expect(readFileSync(join(extracted, 'contracts/typescript/index.ts'), 'utf8')).toBe(generated.ts)
    expect(readFileSync(join(extracted, 'contracts/kotlin/LemmaLifeContracts.kt'), 'utf8')).toBe(generated.kotlin)
    for (const version of [readJson(join(repo, 'contracts/manifest.json')), ...readJson(join(repo, 'contracts/manifest.json')).extensions]) {
      for (const entry of version.schemas) for (const path of [entry.schema, entry.fixtures]) {
        expect(readFileSync(join(extracted, 'contracts', path)).equals(readFileSync(join(repo, 'contracts', path)))).toBe(true)
      }
    }
    expect(readFileSync(join(first, 'LemmaTokens.kt'), 'utf8')).toBe(renderKotlin(readJson(join(repo, 'src/ui/v7/design-tokens.json'))))
    expect(existsSync(join(extracted, 'lemma/sw.js'))).toBe(false); expect(existsSync(join(extracted, 'lemma/manifest.webmanifest'))).toBe(false)
    expect(spawnSync('sha256sum', ['--check', '--strict', 'SHA256SUMS'], { cwd: first }).status).toBe(0)
  })

  it.each(names.filter(name => name !== 'SHA256SUMS'))('refuses corrupted %s', name => {
    damaged(directory => { const path = join(directory, name), bytes = readFileSync(path); bytes[0] ^= 1; writeFileSync(path, bytes) }, /digest/)
  })

  it.each(['missing', 'extra', 'empty-directory', 'file-symlink', 'directory-symlink'])('refuses %s inventory entries', kind => {
    damaged(directory => {
      if (kind === 'missing') rmSync(join(directory, 'LemmaTokens.kt'))
      if (kind === 'extra') write(join(directory, 'extra'), 'unexpected')
      if (kind === 'empty-directory') mkdirSync(join(directory, 'extra'))
      if (kind === 'file-symlink') { rmSync(join(directory, 'LemmaTokens.kt')); symlinkSync(join(first, 'LemmaTokens.kt'), join(directory, 'LemmaTokens.kt')) }
      if (kind === 'directory-symlink') { rmSync(directory, { recursive: true }); symlinkSync(first, directory) }
    }, /inventory|regular file|real artifact directory/)
  })

  it.each(['duplicate', 'omitted', 'malformed', 'traversal'])('refuses %s checksum records', kind => {
    damaged(directory => {
      const path = join(directory, 'SHA256SUMS'), original = readFileSync(path, 'utf8')
      writeFileSync(path, kind === 'duplicate' ? original + original.split('\n')[0] + '\n' : kind === 'omitted' ? original.split('\n').slice(1).join('\n') :
        kind === 'malformed' ? original.replace('  ', ' ') : original.replace('LemmaTokens.kt', '../LemmaTokens.kt'))
    }, /SHA256SUMS/)
  })

  it.each(['source', 'profile', 'toolchain', 'npm-type', 'unknown-field'])('refuses recomputed checksums with mismatched %s provenance', kind => {
    damaged(directory => refresh(directory, provenance => {
      if (kind === 'source') provenance.source.tree = '0'.repeat(40)
      if (kind === 'profile') provenance.profile.environment.VITE_FLAGS = 'poison'
      if (kind === 'toolchain') delete provenance.toolchain
      if (kind === 'npm-type') provenance.toolchain.npm = [provenance.toolchain.npm]
      if (kind === 'unknown-field') provenance.trusted = true
    }), /Provenance|provenance|toolchain/)
  })

  it.each(['../outside', '/absolute', 'contracts/link'])('refuses unsafe/nonregular tar member %s even with recomputed digests', path => {
    damaged(directory => {
      const file = join(directory, 'contracts.tar.gz'), tar = gunzipSync(readFileSync(file))
      tar.fill(0, 0, 100); tar.write(path, 0, 'ascii')
      if (path.endsWith('link')) tar.write('2', 156)
      tar.fill(32, 148, 156)
      const checksum = tar.subarray(0, 512).reduce((sum, byte) => sum + byte, 0)
      tar.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii')
      writeFileSync(file, gzipSync(tar, { level: 9 })); refresh(directory)
    }, /Unsafe|Noncanonical/)
  })

  it('refuses concatenated gzip, an empty token, and an unpinned revision', () => {
    damaged(directory => { const path = join(directory, 'contracts.tar.gz'); writeFileSync(path, Buffer.concat([readFileSync(path), gzipSync(Buffer.alloc(0))])); refresh(directory) }, /Noncanonical/)
    damaged(directory => { writeFileSync(join(directory, 'LemmaTokens.kt'), ''); refresh(directory) }, /empty/)
    expect(() => verifyArtifacts({ repo, revision: 'HEAD', directory: first })).toThrow(/full lowercase/)
    expect(() => packArtifacts({ repo, revision, cache, out: first })).toThrow(/already exists/)
    expect(() => packArtifacts({ repo, revision, cache, out: join(repo, 'output') })).toThrow(/outside the source checkout/)
  })

  it.each(['v2-schema', 'web-icon', 'changed-contract'])('refuses internally consistent replacement of %s', kind => {
    damaged(directory => {
      const name = kind === 'web-icon' ? 'lemma-web.tar.gz' : 'contracts.tar.gz'
      const path = join(directory, name), tar = gunzipSync(readFileSync(path)), provenance = readJson(join(directory, 'provenance.json'))
      const wanted = kind === 'web-icon' ? 'lemma/icons/favicon.svg' : kind === 'v2-schema' ? 'contracts/v2/browser-tab-act.schema.json' : 'contracts/manifest.json'
      let offset = 0
      const entry = provenance.artifacts[name].entries.find((value: { path: string; bytes: number }) => {
        if (value.path === wanted) return true
        offset += 512 + Math.ceil(value.bytes / 512) * 512; return false
      })
      const end = offset + 512 + Math.ceil(entry.bytes / 512) * 512
      if (kind === 'changed-contract') {
        const content = tar.subarray(offset + 512, offset + 512 + entry.bytes)
        const start = content.indexOf(Buffer.from('"protocolVersion": 1'))
        expect(start).toBeGreaterThan(-1); content[start + '"protocolVersion": '.length] = '2'.charCodeAt(0)
        entry.sha256 = sha(content)
        writeFileSync(path, gzipSync(tar, { level: 9 }))
      } else {
        writeFileSync(path, gzipSync(Buffer.concat([tar.subarray(0, offset), tar.subarray(end)]), { level: 9 }))
        provenance.artifacts[name].entries = provenance.artifacts[name].entries.filter((value: { path: string }) => value.path !== wanted)
      }
      refresh(directory, value => { value.artifacts[name].entries = provenance.artifacts[name].entries })
    }, /Contracts archive inventory|Missing or empty required asset|Contracts differ from the revision/)
  })

  it('refuses export attributes, tracked links and late build failures without publishing partial output', () => {
    for (const path of ['.env.local', '.npmrc', 'dist-android']) rmSync(join(repo, path), { recursive: true, force: true })
    for (const kind of ['ignored', 'substituted', 'symlink', 'build-failure', 'pwa', 'empty-kotlin']) {
      git('reset', '--hard', revision)
      if (kind === 'ignored') write(join(repo, '.gitattributes'), 'input.txt export-ignore\n')
      if (kind === 'substituted') { write(join(repo, '.gitattributes'), 'input.txt export-subst\n'); write(join(repo, 'input.txt'), '$Format:%H$\n') }
      if (kind === 'symlink') symlinkSync('input.txt', join(repo, 'tracked-link'))
      if (kind === 'build-failure') write(join(repo, 'fixture-vite/bin/vite.js'), 'process.exit(23)\n')
      if (kind === 'pwa') write(join(repo, 'fixture-vite/bin/vite.js'), readFileSync(join(repo, 'fixture-vite/bin/vite.js'), 'utf8') + "\nwriteFileSync('dist-android/lemma/assets/sw.js','forbidden');\n")
      if (kind === 'empty-kotlin') {
        const path = join(repo, 'contracts/generate.mjs'), generator = readFileSync(path, 'utf8')
        const empty = generator.replace("kotlin: kt.join('\\n') + '\\n'", "kotlin: ''")
        expect(empty).not.toBe(generator); write(path, empty)
      }
      git('add', '-A')
      git('commit', '-qm', kind)
      const out = join(temporary, kind)
      const expected = { ignored: /Git export inventory/, substituted: /Git export differs/, symlink: /unsupported entry/,
        'build-failure': /vite\.js build --mode android/, pwa: /must not contain PWA/, 'empty-kotlin': /Missing or empty required asset: contracts\/kotlin\/LemmaLifeContracts\.kt/ }[kind]
      expect(() => packArtifacts({ repo, revision: git('rev-parse', 'HEAD'), cache, out })).toThrow(expected)
      expect(existsSync(out)).toBe(false)
      expect(readdirSync(temporary).filter(name => name.startsWith('.n311-'))).toEqual([])
    }
    git('reset', '--hard', revision)
  }, 60000)
})
