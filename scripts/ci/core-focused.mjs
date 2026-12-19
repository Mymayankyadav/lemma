// Core selectors are literal tracked paths. No shell, flags, regex, globs,
// aggregate defaults or --passWithNoTests fallback are accepted.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, appendFileSync } from 'node:fs';

const families = [
  ['vitest', /^tests\/unit\/.+\.test\.tsx?$/],
  ['node', /^tests\/(?:mcp|node)\/.+\.test\.mjs$/],
  ['sql', /^tests\/mcp\/sql\/[\w-]+\.mjs$/],
  ['deno', /^tests\/mcp\/.+\.test\.ts$/],
  ['playwright', /^tests\/e2e\/.+\.spec\.ts$/],
];
function family(path) {
  if (typeof path !== 'string' || path.length > 255 ||
      !/^tests\/(?:[\w][\w.-]*\/)*[\w][\w.-]*\/?$/.test(path) || path.includes('..')) return null;
  if (path.startsWith('tests/unit/') && path.endsWith('/') && path !== 'tests/unit/') return 'directory';
  return families.find(([,pattern]) => pattern.test(path))?.[0] ?? null;
}

export function focusedTests(body) {
  const lines = String(body ?? '').split(/\r?\n/).filter(s => /^\s*Focused tests:/i.test(s));
  if (lines.length !== 1 || !lines[0].startsWith('Focused tests:') || lines[0].length > 8192)
    throw Error('Expected one Focused tests line, at most 8192 characters.');
  const paths = lines[0].slice('Focused tests:'.length).split(',').map(s => s.trim());
  if (!paths.every(family)) throw Error('Unsupported or empty core focused selector.');
  return [...new Set(paths)];
}

export function focusedUnion(bodies) {
  const paths = [...new Set(bodies.flatMap(focusedTests))];
  if (!paths.length || JSON.stringify(paths).length > 32768) throw Error('Invalid focused union size.');
  return paths;
}

export function expandPaths(paths, files) {
  if (!Array.isArray(paths) || !paths.length || !paths.every(family)) throw Error('Invalid focused plan.');
  const chosen = new Set();
  for (const path of paths) {
    const matches = family(path) === 'directory'
      ? [...files.keys()].filter(name => name.startsWith(path) && /\.test\.tsx?$/.test(name))
      : [path];
    if (!matches.length) throw Error('Empty focused directory: ' + path);
    for (const name of matches) {
      if (!family(name) || !['100644','100755'].includes(files.get(name)))
        throw Error('Missing or non-regular focused test: ' + name);
      chosen.add(name);
    }
  }
  return [...chosen];
}

export function commands(paths) {
  const batches = [];
  for (const path of paths) {
    const kind = family(path);
    if (!kind || kind === 'directory') throw Error('Expected an expanded test path.');
    const last = batches.at(-1);
    if (kind !== 'sql' && last?.kind === kind) last.files.push(path);
    else batches.push({kind,files:[path]});
  }
  return batches.map(({kind, files}) => {
    switch (kind) {
      case 'vitest': return ['node', 'node_modules/vitest/vitest.mjs', 'run', ...files];
      case 'node': return ['node', '--import', 'tsx', '--test', ...files];
      case 'sql': return ['node', ...files];
      case 'deno': return ['deno', 'test', '--no-check', '--allow-env', '--allow-read', ...files];
      case 'playwright': return ['node', 'node_modules/@playwright/test/cli.js', 'test', '--retries=0',
        ...files.map(name => name.replaceAll('.', '\\.') + '$')];
    }
  });
}

// A missing runtime or invalid selector is a setup failure. Check the
// actual selected tools before the three command groups can start.
export function checkRunners(paths, run = execFileSync) {
  const probes = {
    vitest: ['node', 'node_modules/vitest/vitest.mjs', '--version'],
    node: ['node', '--import', 'tsx', '-e', ''],
    sql: ['node', '--input-type=module', '-e', "await import('@electric-sql/pglite'); await import('pg')"],
    deno: ['deno', '--version'],
    playwright: ['node', 'node_modules/@playwright/test/cli.js', '--version'],
  };
  for (const kind of new Set(paths.map(family))) {
    const [program,...args] = probes[kind];
    run(program,args,{stdio:'inherit',shell:false,timeout:30_000});
  }
}

export function runRound(paths, run = spawnSync, completed = () => {}) {
  const failed = [];
  let exited = true;
  for (const [program, ...args] of commands(paths)) {
    console.log('::group::' + [program,...args].join(' '));
    const env = {...process.env};
    delete env.GITHUB_OUTPUT;
    const result = run(program, args, {stdio:'inherit', shell:false, env, timeout: 15 * 60_000});
    console.log('::endgroup::');
    if (result.error || result.signal || ![0,1].includes(result.status)) exited = false;
    if (result.error || result.signal || result.status !== 0) failed.push([program,...args].join(' '));
  }
  if (exited) completed();
  if (failed.length) throw Error('Failed focused commands: ' + failed.join(', '));
}

function main() {
  const git = (...args) => execFileSync('git',args,{encoding:'utf8',maxBuffer:8*1024*1024});
  const { TESTED_HEAD, FOCUS_PATHS } = process.env;
  if (git('rev-parse', 'HEAD').trim() !== TESTED_HEAD) throw Error('Wrong test checkout.');
  git('diff', '--quiet', 'HEAD', '--', 'tests/');
  const files = new Map(git('ls-tree','-rz','HEAD','--','tests/').split('\0').filter(Boolean).map(row =>
    [row.slice(row.indexOf('\t')+1), row.split(' ')[0]]));
  const paths = expandPaths(JSON.parse(FOCUS_PATHS),files);
  const perf = JSON.parse(readFileSync('ci/perf-checks.json','utf8'));
  const excluded = new Set([...perf.unit,...perf.e2e].map(item => item.path));
  for (const path of paths) {
    if ((process.env.LEMMA_PERF === 'off' && excluded.has(path)) ||
        /\/ui-(?:baselines|design-lint|accessibility)\.spec\.ts$/.test(path))
      throw Error('This file runs only in its dedicated suite: ' + path);
  }
  if (process.env.FOCUS_PREPARE === 'true') return checkRunners(paths);
  console.log('Testing', TESTED_HEAD, paths);
  runRound(paths,spawnSync,() => {
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT,'exited=true\n');
  });
}

if (import.meta.url === `file://${process.argv[1]}`) main();
