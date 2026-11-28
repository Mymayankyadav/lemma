// Keep timed probes sequential. Every run has a fresh manifest and stage reports.
import {spawn, spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pickDevices, profiles, schemes, SCRATCH} from './lib.mjs';
import {imageMode} from './evidence.mjs';
import {selectScenes} from './selection.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => args.find(arg => arg.startsWith('--' + name + '='))?.slice(name.length + 3) ?? fallback;
const csv = value => [...new Set(value.split(',').filter(Boolean))];
const devices = pickDevices(option('devices', process.env.AUDIT_DEVICES));
const selectedProfiles = csv(option('profiles', process.env.AUDIT_PROFILE ?? (process.env.AUDIT_BETA === '1' ? 'beta' : profiles.join(','))));
const selectedSchemes = csv(option('schemes', process.env.AUDIT_SCHEME ?? schemes.join(',')));
const sceneIds = csv(option('scenes', ''));
const caseIds = csv(option('cases', ''));
const skip = new Set(csv(option('skip', '')));
const dry = args.includes('--dry');
const stages = ['capture', 'keyboard', 'sweep', 'motion', 'states', 'extra', 'kbdgroups', 'perf', 'preview', 'zip'];
const here = 'scripts/ui-audit/';
if (!selectedProfiles.length || selectedProfiles.some(item => !profiles.includes(item))) throw new Error('Select profiles from ' + profiles);
if (!selectedSchemes.length || selectedSchemes.some(item => !schemes.includes(item))) throw new Error('Select schemes from ' + schemes);
for (const name of skip) if (!stages.includes(name)) throw new Error('Unknown audit stage ' + name);
selectScenes(sceneIds);

if (!dry) mkdirSync(SCRATCH, {recursive: true});
const out = dry ? join(SCRATCH, '<run>') : mkdtempSync(join(SCRATCH, 'run-'));
const report = {devices, schemes: selectedSchemes, profiles: selectedProfiles, images: imageMode, scenes: sceneIds, cases: caseIds, skip: [...skip], completed: [], failures: []};
function save() {
  if (!dry) writeFileSync(join(out, 'run.json'), JSON.stringify(report, null, 2));
}
function run(command, argv, env={}) {
  console.log('$', command, ...argv, env.AUDIT_PROFILE ?? '', env.AUDIT_SCHEME ?? '');
  if (dry) return true;
  const result = spawnSync(command, argv, {stdio: 'inherit', env: {...process.env, ...env}});
  const item = {command: [command, ...argv], scheme: env.AUDIT_SCHEME, profile: env.AUDIT_PROFILE, status: result.status};
  if (result.status === 0) report.completed.push(item);
  else {
    report.failures.push({...item, error: result.error?.message ?? result.signal});
    process.exitCode = 1;
  }
  save();
  return result.status === 0;
}
const node = (name, argv=[], env={}) => run(process.execPath, [here + name + '.mjs', ...argv], env);
let server;
async function main() {
  save();
  if (!node('coverage')) return;
  if (!process.env.AUDIT_URL) {
    const build = join(out, 'build');
    if (!run('npm', ['run', 'prebuild'])) return;
    if (!run(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', build], {VITE_ALLOW_FLAG_OVERRIDES: '1', VITE_FLAGS: ''})) return;
    if (!dry) {
      server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--outDir', build, '--host', '127.0.0.1', '--port', '4177', '--strictPort'], {stdio: 'inherit'});
      let ready = false;
      for (let attempt = 0; attempt < 80 && server.exitCode === null; attempt++) {
        if (await fetch('http://127.0.0.1:4177/lemma/').then(response => response.ok).catch(() => false)) {
          ready = true;
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      if (!ready || server.exitCode !== null) throw new Error('The audit preview did not start');
    }
  }

  const summaryDirectories = [];
  for (const colorScheme of selectedSchemes) {
    for (const profile of selectedProfiles) {
      const directory = join(out, 'schemes', colorScheme, 'profiles', profile);
      const env = {AUDIT_OUT: directory, AUDIT_PROFILE: profile, AUDIT_SCHEME: colorScheme,
        AUDIT_IMAGES: imageMode, AUDIT_SCENES: sceneIds.join(',')};
      const applicable = device => selectScenes(sceneIds).some(scene => !scene.devices || scene.devices.includes(device));
      for (const device of devices) {
        for (const stage of stages.slice(0, 5)) {
          if (skip.has(stage)) continue;
          if (['capture', 'sweep', 'states'].includes(stage) && !applicable(device)) continue;
          const filters = stage === 'motion' ? caseIds : stage === 'keyboard' ? [] : sceneIds;
          node(stage, [device, ...filters], env);
        }
      }
      if (!skip.has('capture')) {
        run('python3', [here + 'agg.py'], env);
        summaryDirectories.push(directory);
      }
    }
    // Additional probes are independent of motion profile. Use reference inputs when selected.
    const env = {AUDIT_OUT: join(out, 'schemes', colorScheme, 'supplemental'), AUDIT_PROFILE: 'reduced',
      AUDIT_SCHEME: colorScheme, AUDIT_IMAGES: imageMode};
    const references = devices.filter(device => ['phone-p', 'ipad-l'].includes(device));
    const measured = references.length ? references : devices.slice(0, 1);
    if (!skip.has('extra')) for (const device of measured) node('extra', [device, ...sceneIds], env);
    if (!skip.has('kbdgroups')) node('kbdgroups', [devices.includes('desktop') ? 'desktop' : measured[0], ...sceneIds], env);
    if (!skip.has('perf')) node('perf', [devices.includes('phone-p') ? 'phone-p' : measured[0]], env);
    if (!skip.has('preview') && imageMode !== 'none') node('preview', ['--dev=' + measured.join(','), '--themes=' + colorScheme], env);
  }
  if (summaryDirectories.length) run('python3', [here + 'analyze.py', ...summaryDirectories], {AUDIT_OUT: out});
  if (!skip.has('zip')) run('python3', [here + 'package.py'], {AUDIT_OUT: out, AUDIT_IMAGES: imageMode});
}

try { await main(); }
catch (error) {
  report.failures.push({error: error.message});
  process.exitCode = 1;
  console.error(error.message);
} finally {
  server?.kill();
  save();
}
console.log(report.failures.length ? 'Incomplete audit:' : 'Audit output:', out);
