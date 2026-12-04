import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { gzipSync, gunzipSync } from 'node:zlib'

const self = fileURLToPath(import.meta.url)
const payloads = ['LemmaTokens.kt', 'contracts.tar.gz', 'lemma-web.tar.gz']
const inventory = [...payloads, 'provenance.json', 'SHA256SUMS'].sort()
const maxBytes = 512 * 1024 * 1024
const profile = {
  name: 'android-isolated-v1', mode: 'android', base: '/lemma/',
  environment: { VITE_SUPABASE_URL: '', VITE_SUPABASE_PUBLISHABLE_KEY: '', VITE_VAPID_PUBLIC_KEY: '',
    VITE_TYPEAHEAD_FP16_URL: '', VITE_ALLOW_FLAG_OVERRIDES: '0', VITE_FLAGS: '' },
}
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const json = value => JSON.stringify(value, null, 2) + '\n'
const fail = message => { throw new Error(message) }
const equal = (a, b, message) => { if (JSON.stringify(a) !== JSON.stringify(b)) fail(message) }
const keys = (value, expected) => equal(Object.keys(value ?? {}).sort(), [...expected].sort(), 'Unexpected provenance fields')
const exists = path => { try { lstatSync(path); return true } catch (error) { if (error.code === 'ENOENT') return false; throw error } }
const cleanEnv = () => ({ PATH: process.env.PATH ?? '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C', TZ: 'UTC',
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ATTR_NOSYSTEM: '1' })

function safePath(path) {
  if (!/^[\x20-\x7e]+$/.test(path) || path.includes('\\') ||
      path.split('/').some(part => ['', '.', '..', '.git'].includes(part))) fail('Unsafe relative path: ' + path)
  return path
}

function files(directory, prefix = '') {
  if (!lstatSync(directory).isDirectory()) fail('Expected a real directory: ' + directory)
  return readdirSync(directory).sort().flatMap(name => {
    const path = safePath(prefix + name), absolute = join(directory, name), stat = lstatSync(absolute)
    if (stat.isDirectory()) return files(absolute, path + '/')
    if (!stat.isFile()) fail('Only regular files are permitted: ' + path)
    return [path]
  }).sort()
}

function readRegular(path, limit = maxBytes) {
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.size > limit) fail('Not a bounded regular file: ' + path)
  return readFileSync(path)
}

function sourceInfo(repo, revision) {
  if (!/^[a-f0-9]{40}$/.test(revision ?? '')) fail('A full lowercase Git revision is required')
  const git = (...args) => execFileSync('git', ['--no-replace-objects', '-C', repo, ...args], {
    env: cleanEnv(), maxBuffer: 16 * 1024 * 1024,
  })
  if (git('rev-parse', '--show-object-format').toString().trim() !== 'sha1' ||
      git('rev-parse', '--verify', revision + '^{commit}').toString().trim() !== revision) fail('Revision must identify a SHA-1 commit')
  const listing = git('ls-tree', '-r', '-z', revision)
  const entries = listing.toString('utf8').split('\0').filter(Boolean).map(line => {
    const match = /^(100644|100755) blob ([a-f0-9]{40})\t(.+)$/.exec(line)
    if (!match) fail('Source contains an unsupported entry (links and submodules are refused)')
    return { mode: match[1], blob: match[2], path: safePath(match[3]) }
  })
  const lockBytes = git('show', revision + ':package-lock.json'), lock = JSON.parse(lockBytes)
  const vite = lock.packages?.['node_modules/vite']
  const viteVersion = (vite?.link ? lock.packages?.[vite.resolved] : vite)?.version
  if (typeof viteVersion !== 'string' || !viteVersion) fail('Lockfile must pin Vite')
  const source = { revision, tree: git('rev-parse', revision + '^{tree}').toString().trim(),
    epoch: Number(git('show', '-s', '--format=%ct', revision).toString().trim()),
    inventorySha256: digest(listing), packageLockSha256: digest(lockBytes) }
  if (!Number.isSafeInteger(source.epoch) || source.epoch < 0 || source.epoch > 0o77777777777) fail('Unsupported commit timestamp')
  return { source, entries, git, viteVersion, checkout: git('rev-parse', '--show-toplevel').toString().trim() }
}

function exportSource(info, directory, temporary) {
  const archive = join(temporary, 'source.tar')
  // Git's export attributes may omit/substitute bytes; the complete blob check below refuses either.
  info.git('archive', '--format=tar', '--output=' + archive, info.source.revision)
  mkdirSync(directory)
  execFileSync('tar', ['-xf', archive, '-C', directory, '--no-same-owner', '--same-permissions'], { env: cleanEnv() })
  equal(files(directory), info.entries.map(entry => entry.path).sort(), 'Git export inventory differs from the revision')
  for (const entry of info.entries) {
    const path = join(directory, entry.path), bytes = readRegular(path)
    const blob = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex')
    if (blob !== entry.blob || Boolean(lstatSync(path).mode & 0o111) !== (entry.mode === '100755')) {
      fail('Git export differs from the revision: ' + entry.path)
    }
  }
}

// A deliberately small USTAR dialect: sorted regular files, no links or extension records.
function header(path, size, epoch) {
  safePath(path)
  let name = path, prefix = ''
  if (path.length > 100) {
    const split = path.lastIndexOf('/', 155)
    if (split < 1) fail('Path exceeds USTAR limits: ' + path)
    prefix = path.slice(0, split); name = path.slice(split + 1)
  }
  if (name.length > 100 || prefix.length > 155 || !Number.isSafeInteger(size) || size < 0 || size > maxBytes) fail('USTAR entry exceeds limits')
  const block = Buffer.alloc(512)
  const octal = (offset, width, value) => {
    const text = value.toString(8).padStart(width - 1, '0') + '\0'
    if (text.length !== width) fail('USTAR numeric overflow')
    block.write(text, offset, width, 'ascii')
  }
  block.write(name, 0, 100, 'ascii'); block.write(prefix, 345, 155, 'ascii')
  octal(100, 8, 0o644); octal(108, 8, 0); octal(116, 8, 0)
  octal(124, 12, size); octal(136, 12, epoch)
  block.fill(32, 148, 156); block.write('0', 156); block.write('ustar\0', 257); block.write('00', 263)
  octal(329, 8, 0); octal(337, 8, 0)
  block.write(block.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii')
  return block
}

function archive(directory, prefix, epoch) {
  const chunks = [], entries = []
  let size = 1024
  for (const path of files(directory)) {
    const bytes = readRegular(join(directory, path)), name = prefix + '/' + path
    const padding = (512 - bytes.length % 512) % 512
    size += 512 + bytes.length + padding
    if (size > maxBytes) fail('Archive exceeds the 512 MiB limit')
    chunks.push(header(name, bytes.length, epoch), bytes, Buffer.alloc(padding))
    entries.push({ path: name, bytes: bytes.length, sha256: digest(bytes) })
  }
  if (!entries.length) fail('Cannot package an empty tree')
  chunks.push(Buffer.alloc(1024))
  return { bytes: gzipSync(Buffer.concat(chunks), { level: 9 }), entries }
}

function archiveEntries(bytes, epoch) {
  const tar = gunzipSync(bytes, { maxOutputLength: maxBytes })
  if (tar.length < 1024 || tar.length % 512 || tar.subarray(-1024).some(byte => byte !== 0) ||
      !gzipSync(tar, { level: 9 }).equals(bytes)) fail('Noncanonical archive or compression toolchain mismatch')
  const entries = [], seen = new Set()
  const field = (block, start, length) => block.subarray(start, start + length).toString('ascii').split('\0')[0]
  let offset = 0, previous = '', indexHtml
  while (offset < tar.length - 1024) {
    const block = tar.subarray(offset, offset + 512)
    const prefix = field(block, 345, 155), name = field(block, 0, 100)
    const path = safePath((prefix ? prefix + '/' : '') + name), size = Number.parseInt(field(block, 124, 12), 8)
    if (!block.equals(header(path, size, epoch)) || path <= previous ||
        path.split('/').slice(0, -1).some((_, index, parts) => seen.has(parts.slice(0, index + 1).join('/')))) fail('Noncanonical archive member: ' + path)
    const end = offset + 512 + size, padded = end + (512 - size % 512) % 512
    if (padded > tar.length - 1024 || tar.subarray(end, padded).some(byte => byte !== 0)) fail('Invalid archive boundary')
    entries.push({ path, bytes: size, sha256: digest(tar.subarray(offset + 512, end)) })
    if (path === 'lemma/index.html') indexHtml = new TextDecoder('utf-8', { fatal: true }).decode(tar.subarray(offset + 512, end))
    seen.add(path); previous = path; offset = padded
  }
  if (!entries.length || offset !== tar.length - 1024) fail('Invalid archive trailer')
  return { entries, indexHtml }
}

const checksums = directory => [...payloads, 'provenance.json'].sort()
  .map(name => digest(readRegular(join(directory, name))) + '  ' + name + '\n').join('')

function contractPaths(manifest) {
  const paths = ['manifest.json', ...[manifest, ...(manifest.extensions ?? [])].flatMap(version => version.schemas.flatMap(entry => [entry.schema, entry.fixtures]))]
  if (new Set(paths).size !== paths.length) fail('Duplicate contracts manifest entry')
  for (const path of paths) {
    safePath(path)
    if (path !== 'manifest.json' && !/^v[12]\/[a-z-]+\.(schema|fixtures)\.json$/.test(path)) fail('Unexpected contracts manifest path')
  }
  return paths
}

function nonempty(entries, path) {
  if (!entries.some(entry => entry.path === path && entry.bytes > 0)) fail('Missing or empty required asset: ' + path)
}

export function validateWeb(entries, html) {
  const paths = entries.map(entry => entry.path)
  for (const path of ['index.html', 'icons/favicon.svg', 'icons/favicon-32.png', 'icons/apple-touch-icon.png']) {
    nonempty(entries, 'lemma/' + path)
  }
  if (paths.some(path => /(^|\/)(sw\.js|workbox-[^/]+\.js|manifest\.webmanifest)$/.test(path))) fail('Android bundle must not contain PWA registration assets')
  const base = new URL('https://lemma.invalid/lemma/')
  const reference = value => {
    if (!value) fail('Startup asset reference is empty')
    const decoded = value.replace(/&(?:amp|quot|apos|lt|gt|#\d+|#x[\da-f]+);/gi, entity => {
      const key = entity.slice(1, -1).toLowerCase()
      return key.startsWith('#') ? String.fromCodePoint(Number.parseInt(key.slice(key[1] === 'x' ? 2 : 1), key[1] === 'x' ? 16 : 10)) :
        ({ amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' })[key]
    })
    if (/^[a-z][a-z0-9+.-]*:/i.test(decoded.trim()) || decoded.trim().startsWith('//') || decoded.includes('\\')) fail('Startup assets must use local paths')
    const url = new URL(decoded, base)
    if (url.origin !== base.origin || url.username || url.password || !url.pathname.startsWith('/lemma/')) fail('Startup assets must be local to /lemma/')
    const path = safePath(decodeURIComponent(url.pathname.slice(1)))
    nonempty(entries, path)
    return path
  }
  const markup = String(html ?? '').replace(/<!--[\s\S]*?-->/g, '')
  const tags = /<(\/?)([a-z][a-z0-9:-]*)\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi
  let match, templates = 0, moduleEntry = false
  while ((match = tags.exec(markup))) {
    const closing = Boolean(match[1]), tag = match[2].toLowerCase()
    if (tag === 'template') { templates += closing ? -1 : 1; if (templates < 0) fail('Unbalanced HTML template'); continue }
    if (closing) continue
    // Raw-text contents and inert templates cannot supply the document's startup entry.
    if (['script', 'style', 'textarea', 'title', 'noscript', 'xmp', 'iframe', 'noembed', 'noframes'].includes(tag)) {
      const end = new RegExp('</' + tag + '\\s*>', 'gi'); end.lastIndex = tags.lastIndex
      if (!end.exec(markup)) fail('Unclosed HTML element: ' + tag)
      tags.lastIndex = end.lastIndex
    }
    if (templates) continue
    if (tag === 'base') fail('HTML base overrides are outside the isolated build profile')
    if (!['script', 'link'].includes(tag)) continue
    const attributes = {}
    let rest = match[3].trim().replace(/\/$/, '').trim()
    while (rest) {
      const attr = /^([a-z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+)))?/i.exec(rest)
      if (!attr || Object.hasOwn(attributes, attr[1].toLowerCase())) fail('Malformed or duplicate startup attribute')
      attributes[attr[1].toLowerCase()] = attr[2] ?? attr[3] ?? attr[4] ?? ''
      rest = rest.slice(attr[0].length).trimStart()
    }
    if (tag === 'script') {
      if (Object.hasOwn(attributes, 'src')) {
        const path = reference(attributes.src)
        if ((attributes.type ?? '').trim().toLowerCase() === 'module') {
          if (!/\.m?js$/.test(path)) fail('Entry module must reference a JavaScript asset')
          moduleEntry = true
        }
      }
    } else if ((attributes.rel ?? '').toLowerCase().split(/\s+/).some(rel => ['stylesheet', 'modulepreload', 'preload', 'icon', 'apple-touch-icon'].includes(rel))) reference(attributes.href)
  }
  if (templates || !moduleEntry) fail('Web page must reference a nonempty local entry module')
}

function verifyBundle(directory, info) {
  if (!lstatSync(directory).isDirectory()) fail('Expected a real artifact directory')
  equal(readdirSync(directory).sort(), inventory, 'Artifact inventory must contain exactly the five expected files')
  if (readRegular(join(directory, 'SHA256SUMS'), 4096).toString() !== checksums(directory)) fail('SHA256SUMS is malformed or a digest does not match')
  const raw = readRegular(join(directory, 'provenance.json'), 4 * 1024 * 1024)
  const provenance = JSON.parse(raw)
  keys(provenance, ['schemaVersion', 'kind', 'attested', 'source', 'profile', 'producerSha256', 'toolchain', 'artifacts'])
  if (!raw.equals(Buffer.from(json(provenance))) || provenance.schemaVersion !== 1 || provenance.kind !== 'lemma-local-build' || provenance.attested !== false) fail('Unsupported local provenance')
  equal(provenance.source, info.source, 'Provenance does not match the expected Git revision')
  equal(provenance.profile, profile, 'Provenance build profile mismatch')
  if (provenance.producerSha256 !== digest(readFileSync(self))) fail('Producer differs; verify with the exact producer script')
  const toolchain = provenance.toolchain
  keys(toolchain, ['node', 'zlib', 'platform', 'arch', 'npm', 'vite'])
  if (toolchain.node !== process.version || toolchain.zlib !== process.versions.zlib ||
      toolchain.platform !== process.platform || toolchain.arch !== process.arch ||
      typeof toolchain.npm !== 'string' || !/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(toolchain.npm) || toolchain.vite !== info.viteVersion) fail('Build toolchain mismatch')
  equal(Object.keys(provenance.artifacts).sort(), payloads, 'Provenance artifact inventory mismatch')
  const manifest = JSON.parse(info.git('show', info.source.revision + ':contracts/manifest.json'))
  const contractInputs = contractPaths(manifest).map(path => ['contracts/' + path, 'contracts/' + path])
  contractInputs.push(['contracts/typescript/index.ts', 'src/contracts/index.ts'])
  for (const name of payloads) {
    const bytes = readRegular(join(directory, name)), record = provenance.artifacts[name]
    keys(record, name.endsWith('.tar.gz') ? ['bytes', 'sha256', 'entries'] : ['bytes', 'sha256'])
    if (record.bytes !== bytes.length || record.sha256 !== digest(bytes)) fail('Provenance digest mismatch: ' + name)
    if (!bytes.length) fail('Artifact is empty: ' + name)
    if (name.endsWith('.tar.gz')) {
      const parsed = archiveEntries(bytes, info.source.epoch)
      equal(record.entries, parsed.entries, 'Archive member inventory mismatch: ' + name)
      const prefix = name === 'lemma-web.tar.gz' ? 'lemma/' : 'contracts/'
      if (record.entries.some(entry => !entry.path.startsWith(prefix))) fail('Archive root mismatch')
      if (name === 'lemma-web.tar.gz') validateWeb(record.entries, parsed.indexHtml)
      else {
        equal(record.entries.map(entry => entry.path), [...contractInputs.map(([path]) => path), 'contracts/kotlin/LemmaLifeContracts.kt'].sort(), 'Contracts archive inventory mismatch')
        nonempty(record.entries, 'contracts/kotlin/LemmaLifeContracts.kt')
        for (const [path, input] of contractInputs) {
          if (record.entries.find(entry => entry.path === path).sha256 !== digest(info.git('show', info.source.revision + ':' + input))) fail('Contracts differ from the revision: ' + path)
        }
      }
    }
  }
  return provenance
}

export function verifyArtifacts({ repo, revision, directory }) {
  return verifyBundle(resolve(directory), sourceInfo(resolve(repo), revision))
}

export function packArtifacts({ repo, revision, cache, out }) {
  const info = sourceInfo(resolve(repo), revision), parent = realpathSync(dirname(resolve(out)))
  const destination = join(parent, resolve(out).split('/').at(-1))
  const location = relative(realpathSync(info.checkout), parent)
  if (location === '' || (!isAbsolute(location) && location !== '..' && !location.startsWith('../'))) fail('Output must be outside the source checkout')
  if (exists(destination)) fail('Output already exists; choose a new directory')
  const temporary = mkdtempSync(join(parent, '.n311-'))
  try {
    // Explicit, fresh sibling staging ignores ambient TMPDIR/TMP/TEMP and never enters the checkout.
    const source = join(temporary, 'source'), bundle = join(temporary, 'bundle'), contracts = join(temporary, 'contracts')
    exportSource(info, source, temporary)
    mkdirSync(bundle); mkdirSync(contracts)
    const userConfig = join(temporary, 'npm-user.conf'), globalConfig = join(temporary, 'npm-global.conf')
    writeFileSync(userConfig, ''); writeFileSync(globalConfig, '')
    const env = { ...cleanEnv(), ...profile.environment, NODE_ENV: 'production', SOURCE_DATE_EPOCH: String(info.source.epoch),
      npm_config_userconfig: userConfig, npm_config_globalconfig: globalConfig }
    const run = (command, args) => execFileSync(command, args, { cwd: source, env, stdio: 'inherit' })
    run('npm', ['ci', '--offline', '--ignore-scripts', '--include=dev', '--include=optional', '--no-audit', '--no-fund', '--cache', resolve(cache)])
    run(process.execPath, ['scripts/generate-icons.mjs'])
    run(process.execPath, ['contracts/generate.mjs', '--check'])
    run(process.execPath, ['contracts/generate.mjs', '--ts-out', join(contracts, 'typescript/index.ts'), '--kotlin-out', join(contracts, 'kotlin/LemmaLifeContracts.kt')])
    const manifest = JSON.parse(readRegular(join(source, 'contracts/manifest.json')))
    for (const path of contractPaths(manifest)) {
      mkdirSync(dirname(join(contracts, path)), { recursive: true })
      copyFileSync(join(source, 'contracts', path), join(contracts, path))
    }
    run(process.execPath, ['scripts/tokens/kotlin.mjs', 'src/ui/v7/design-tokens.json', join(bundle, 'LemmaTokens.kt')])
    run(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--mode', 'android', '--outDir', 'dist-android/lemma', '--emptyOutDir'])
    const web = join(source, 'dist-android/lemma'), webFiles = files(web)
    validateWeb(webFiles.map(path => ({ path: 'lemma/' + path, bytes: lstatSync(join(web, path)).size })),
      new TextDecoder('utf-8', { fatal: true }).decode(readRegular(join(web, 'index.html'))))
    const artifacts = {}
    const tokens = readRegular(join(bundle, 'LemmaTokens.kt'))
    artifacts['LemmaTokens.kt'] = { bytes: tokens.length, sha256: digest(tokens) }
    for (const [name, directory, prefix] of [['contracts.tar.gz', contracts, 'contracts'], ['lemma-web.tar.gz', web, 'lemma']]) {
      const packed = archive(directory, prefix, info.source.epoch)
      writeFileSync(join(bundle, name), packed.bytes)
      artifacts[name] = { bytes: packed.bytes.length, sha256: digest(packed.bytes), entries: packed.entries }
    }
    const provenance = { schemaVersion: 1, kind: 'lemma-local-build', attested: false, source: info.source, profile,
      producerSha256: digest(readFileSync(self)), toolchain: { node: process.version, zlib: process.versions.zlib, platform: process.platform, arch: process.arch,
        npm: execFileSync('npm', ['--version'], { env }).toString().trim(),
        vite: JSON.parse(readRegular(join(source, 'node_modules/vite/package.json'))).version }, artifacts }
    writeFileSync(join(bundle, 'provenance.json'), json(provenance))
    writeFileSync(join(bundle, 'SHA256SUMS'), checksums(bundle))
    for (const name of inventory) chmodSync(join(bundle, name), 0o644)
    verifyBundle(bundle, info)
    if (exists(destination)) fail('Output appeared during the build; refusing to replace it')
    renameSync(bundle, destination)
    return provenance
  } finally { rmSync(temporary, { recursive: true, force: true }) }
}

if (process.argv[1] && resolve(process.argv[1]) === self) {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: Object.fromEntries(
      ['repo', 'revision', 'cache', 'out', 'dir'].map(name => [name, { type: 'string' }])) })
    if (positionals.length !== 1 || !values.repo || !values.revision ||
        (positionals[0] === 'pack' ? !values.cache || !values.out || values.dir :
          positionals[0] !== 'verify' || !values.dir || values.out || values.cache)) {
      fail('Usage: pack --repo PATH --revision SHA --cache PATH --out NEW_DIR | verify --repo PATH --revision SHA --dir DIR')
    }
    const result = positionals[0] === 'pack' ? packArtifacts(values) : verifyArtifacts({ ...values, directory: values.dir })
    console.log(json({ result: 'verified local artifacts', revision: result.source.revision, attested: result.attested }))
  } catch (error) { console.error('pack-artifacts: ' + error.message); process.exitCode = 1 }
}
