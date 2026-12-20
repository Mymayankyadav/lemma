import { appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { checkLevels, previewSessions } from './core-preview.mjs';
import { scopeContext, evaluateScope, verifyIntegration } from './scope.mjs';
import { existingFunctionNames } from './migrations.mjs';
import { api, paginate, repoPath, appendSummary } from './gh.mjs';
import { loadBoard } from './board.mjs';
import { CORE, INTEGRATION, FINAL_TITLE, taskIdentity, checkTaskBase } from './core-route.mjs';
import { readJson } from './lib.mjs';
import { focusedTests } from './core-focused.mjs';
import { earlierFinals, focusDigest, taskHistory } from './focused-proof.mjs';

const labels = (pr,name) => pr.labels?.some(l => l.name === name);
export function focusPlan({pr,role,head,number,board}) {
  if (pr.number !== number || !Number.isSafeInteger(number) || number < 1 || pr.head.sha !== head ||
      !/^[0-9a-f]{40}$/.test(head) || pr.state !== 'open' || pr.draft !== false ||
      !Array.isArray(pr.labels) || labels(pr,'hold') || labels(pr,'changes-requested') ||
      pr.user?.id !== 69465219 || pr.user.login !== 'Mymayankyadav' ||
      [pr.head,pr.base].some(r => r.repo?.id !== 1434114168 || r.repo.full_name !== CORE))
    throw Error('Missing or ineligible current core PR.');
  if (role === 'task') {
    const id = taskIdentity(pr,board);
    if (!id || board[id].done !== false) throw Error('Not a board task into integration/lemma.');
  } else if (role !== 'final' || pr.head.ref !== INTEGRATION || pr.title !== FINAL_TITLE || pr.base.ref !== 'main')
    throw Error('Not the final integration route.');
  return {paths:focusedTests(pr.body),digest:focusDigest(number,pr.base.ref,head,pr.body)};
}

async function main() {
  const {PR_NUMBER,TESTED_HEAD:head,ROLE:role,GITHUB_OUTPUT} = process.env;
  const number = Number(PR_NUMBER);
  if (process.env.GITHUB_REPOSITORY !== CORE || !Number.isSafeInteger(number) || number < 1)
    throw Error('Invalid core focus input.');
  const read = path => api('GET',repoPath(path));
  const pr = await read('/pulls/' + number);
  const board = await loadBoard();
  const plan = focusPlan({pr,role,number,head,board});
  const current = Number(process.env.GITHUB_RUN_ID);
  if (!Number.isSafeInteger(current) || current < 1 || process.env.GITHUB_RUN_ATTEMPT !== '1')
    throw Error('Expected an original Actions attempt.');
  if (role === 'task') {
    const protectedPaths = readJson('ci/protected.json').paths;
    await checkTaskBase(pr,protectedPaths);
    const actual = execFileSync('git',['-C','integration-data','rev-parse','HEAD'],{encoding:'utf8'}).trim();
    if (actual !== pr.base.sha) throw Error('Integration moved during task planning.');
    const existing = existingFunctionNames('integration-data/supabase/migrations/');
    if (!existing.size) throw Error('Missing integration migrations.');
    const sessions = previewSessions(await paginate(repoPath('/issues?labels=ci-registry&state=all')));
    const id = taskIdentity(pr,board);
    await checkLevels([{id,pr}],{board,existing,protectedPaths,
      scope: async (pr,files,existingFunctions) => evaluateScope({
        ...await scopeContext(pr,files,board),existingFunctions,sessions
      })});
    const runs = await paginate(repoPath('/commits/' + head + '/check-runs?filter=all'),'check_runs');
    const history = await taskHistory(pr,runs,0,Infinity,undefined,current);
    if (!history) throw Error('Earlier focused jobs are red, incomplete or unverified.');
    if (history.latest?.key === plan.digest) {
      console.log('This exact selection has already completed three passes.');
      return;
    }
  } else {
    await verifyIntegration(pr,board);
    const runs = await paginate(repoPath('/actions/runs?head_sha=' + head + '&event=pull_request'),'workflow_runs');
    if (!await earlierFinals(number,head,runs,current))
      throw Error('Earlier integration jobs are red, incomplete or unverified.');
  }
  const live = await read('/pulls/' + number);
  if (focusPlan({pr:live,role,number,head,board}).digest !== plan.digest || live.base.sha !== pr.base.sha ||
      live.head.ref !== pr.head.ref || live.body !== pr.body) throw Error('PR changed during planning.');
  appendSummary(['## Three focused runs · ' + head,...plan.paths.map(p => '- ' + p)].join('\n'));
  appendFileSync(GITHUB_OUTPUT, 'paths=' + JSON.stringify(plan.paths) + '\ndigest=' + plan.digest + '\n');
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e); process.exitCode = 1; });
