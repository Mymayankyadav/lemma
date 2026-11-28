import {execFileSync} from 'node:child_process';
import {readFileSync, readdirSync, mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {countsOf, increases, validateRatchet} from './ratchet.mjs';
import {scanSource} from './design-static.mjs';
import {baselineDevices, scenesFor, schemes} from './gate-scenes.mjs';

const file = 'tests/e2e/ui-lint-ratchet.json';
const [,, command, arg, sourceCheckout] = process.argv;
if (command === 'compare') {
 try {
  if (!arg) throw new Error('Provide the base ref for the ratchet comparison');
  execFileSync('git', ['rev-parse', '--verify', arg + '^{commit}'], {encoding:'utf8',stdio:'pipe'});
  const files = execFileSync('git', ['ls-tree', '--name-only', arg, file], {encoding: 'utf8'});
  if (files.trim()) {
    const previous = validateRatchet(JSON.parse(execFileSync('git', ['show', arg + ':' + file], {encoding: 'utf8'})));
    const next = validateRatchet(JSON.parse(readFileSync(file, 'utf8')));
    const raised = increases(previous, next);
    if (raised.length) throw new Error('UI lint ratchet increased:\n' + JSON.stringify(raised, null, 2));
  }
 } catch(error) {
   // This check precedes Playwright. Give the normal CI feedback collector a
   // structured failure as well, so a bad base/ref cannot disappear from JUnit.
   if(process.env.CI_JUNIT_DIR) {
     const escape=value=>String(value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
     const detail=String(error.stderr??error.message).trim();
     mkdirSync(process.env.CI_JUNIT_DIR,{recursive:true});
     writeFileSync(join(process.env.CI_JUNIT_DIR,'ui-audit-ratchet.xml'),
       '<testsuites tests="1" failures="1"><testsuite name="UI design ratchet" tests="1" failures="1"><testcase classname="scripts/ui-audit/ratchet-files.mjs" name="Compare design limits to the base"><failure message="'+escape(detail.split('\n')[0])+'">'+escape(detail)+'</failure></testcase></testsuite></testsuites>');
   }
   throw error;
 }
} else if (command === 'collect') {
  if (!arg) throw new Error('Provide the Playwright output directory');
  const rows = readdirSync(arg, {recursive: true, withFileTypes: true})
    .filter(entry => entry.isFile() && entry.name === 'ui-lint-observed.json')
    .map(entry => JSON.parse(readFileSync(join(entry.parentPath, entry.name), 'utf8')))
    .sort((a, b) => a.key.localeCompare(b.key));
  if (!rows.length) throw new Error('No UI lint observations in ' + arg);
  const seen = new Set();
  const baseline = {version: 1, static: {}, scenes: {}};
  for (const {key, counts} of rows) {
    if (seen.has(key)) throw new Error('Duplicate UI lint observation ' + key);
    seen.add(key);
    const nonzero = Object.fromEntries(Object.entries(counts).filter(([, count]) => count !== 0));
    if (key === 'static') baseline.static = nonzero;
    else if (Object.keys(nonzero).length) baseline.scenes[key] = nonzero;
  }
  const expected = ['static', ...baselineDevices.flatMap(device => schemes.flatMap(scheme =>
    scenesFor(device).map(scene => [device, scheme, scene.id].join('/'))))];
  const missing = expected.filter(key => !seen.has(key));
  if (missing.length) throw new Error('Missing ' + missing.length + ' UI lint observations: ' + missing.slice(0, 10).join(', '));
  if (sourceCheckout) {
    process.chdir(sourceCheckout);
    baseline.static = countsOf(scanSource());
  }
  console.log(JSON.stringify(baseline, null, 2));
} else {
  throw new Error('Usage: ratchet-files.mjs compare <base-ref> | collect <test-results> [source-checkout]');
}
