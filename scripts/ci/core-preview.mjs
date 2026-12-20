// Read-only core stack proof. Landing still requires taskIdentity,
// checkTaskBase and the normal scope and approval checks after retargeting.
import { appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { api, paginate, repoPath, appendSummary } from './gh.mjs';
import { loadBoard } from './board.mjs';
import { SESSIONS_TITLE } from './sessions.mjs';
import { CORE, INTEGRATION, taskBranchIdentity, taskFiles, checkTaskBase } from './core-route.mjs';
import { evaluateScope, scopeContext } from './scope.mjs';
import { existingFunctionNames, functionNames } from './migrations.mjs';
import { patchLines, matchesAny, readJson } from './lib.mjs';
import { focusedUnion } from './core-focused.mjs';

const requireProof = (ok, reason) => { if (!ok) throw Error(reason); };
const sameRepo = p => p.head?.repo?.full_name === CORE;
const label = (p, name) => p.labels?.some(l => l.name === name);
const task = ref => /^task\/.+/.test(ref);
const get = path => api('GET', repoPath(path));
const list = (path, key) => paginate(repoPath(path), key);

export async function stackLevels({number, head, baseRef, board, open, read = get}) {
  const seen = new Set(), levels = [];
  requireProof(task(baseRef), 'Not a stacked preview.');
  let p = await read('/pulls/' + number);
  requireProof(p.number === number && p.head.sha === head && p.base.ref === baseRef, 'Stale preview event.');
  for (;;) {
    const id = taskBranchIdentity(p, board);
    requireProof(id && board[id].done === false && p.state === 'open' && p.draft === false &&
      Array.isArray(p.labels) && !label(p,'hold') && !label(p,'changes-requested'), 'Missing or ineligible preview task.');
    requireProof(!seen.has(id) && levels.length < 12, 'Loop, duplicate task or more than 12 levels.');
    seen.add(id);
    const refs = open.filter(q => sameRepo(q) && q.head.ref === p.head.ref);
    requireProof(refs.length === 1 && refs[0].number === p.number && refs[0].head.sha === p.head.sha,
      'Missing, ambiguous or changed branch.');
    levels.unshift({id, pr:p});
    if (p.base.ref === INTEGRATION) break;
    const parent = open.filter(q => sameRepo(q) && q.head.ref === p.base.ref);
    requireProof(task(p.base.ref) && parent.length === 1 && parent[0].head.sha === p.base.sha,
      'Unmatched parent branch or revision.');
    const next = await read('/pulls/' + parent[0].number);
    requireProof(next.number === parent[0].number && next.head.sha === p.base.sha && next.head.ref === p.base.ref,
      'Parent moved during planning.');
    p = next;
  }
  return levels;
}

export async function checkLevels(levels, {board, protectedPaths, existing, scope, read = get, many = list}) {
  for (const {id, pr} of levels) {
    const proof = await read(`/compare/${pr.base.sha}...${pr.head.sha}?per_page=1`);
    requireProof(proof.base_commit?.sha === pr.base.sha && proof.merge_base_commit?.sha === pr.base.sha &&
      proof.status === 'ahead' && proof.behind_by === 0, id + ' must contain the current base.');
    const files = await many('/pulls/' + pr.number + '/files');
    const problem = taskFiles(pr,files,board[id],id);
    requireProof(!problem, id + ': ' + problem);
    requireProof(!files.some(f => [f.filename, f.previous_filename].some(p => p && matchesAny(p,protectedPaths))),
      'Protected path in ' + id);
    const result = await scope(pr,files,existing);
    // Only the landing target differs. Ordinary evaluateScope, verifyTask
    // and approve.mjs still reject non-integration bases for a task merge.
    const failures = result.failures.filter(f => f.rule !== 'CORE-BASE' || pr.base.ref === INTEGRATION);
    requireProof(['task','item','bug'].includes(result.kind) && failures.length === 0,
      id + ': ' + failures.map(f => f.msg).join(' '));
    for (const f of files) {
      if (/^supabase\/migrations\/.+\.sql$/.test(f.filename)) {
        requireProof(typeof f.patch === 'string', 'Missing migration patch.');
        for (const name of functionNames(patchLines(f.patch).added.join('\n'))) existing.add(name);
      }
    }
  }
  return focusedUnion(levels.map(({pr}) => pr.body));
}

// The normal session loader can initialize missing state. A read-only preview
// must instead refuse absent, ambiguous or malformed registry evidence.
export function previewSessions(issues) {
  const rows = issues.filter(i => !i.pull_request && i.title === SESSIONS_TITLE());
  requireProof(rows.length === 1 && rows[0].state === 'closed', 'Missing or ambiguous session registry.');
  const blocks = [...String(rows[0].body ?? '').matchAll(/```json\r?\n([\s\S]*?)\r?\n```/g)];
  requireProof(blocks.length === 1, 'Missing or ambiguous registry data.');
  const sessions = JSON.parse(blocks[0][1]);
  requireProof(sessions && typeof sessions === 'object' && !Array.isArray(sessions) &&
    Object.entries(sessions).every(([key,v]) => /^chat-\d+$/.test(key) && typeof v?.tag === 'string' &&
      /^[a-z0-9]{4}$/.test(v.tag) && typeof v.seen === 'string' && Number.isFinite(Date.parse(v.seen))),
    'Malformed chat session.');
  return sessions;
}

export function alreadyPreviewed(checks, head, runId) {
  return checks.some(c => c.name === 'core-preview' && c.head_sha === head && c.app?.id === 15368 &&
    c.conclusion !== 'skipped' && !c.details_url?.includes('/runs/' + runId + '/'));
}

async function main() {
  const {PR_NUMBER, TESTED_HEAD:head, BASE_REF:baseRef, GITHUB_OUTPUT, GITHUB_RUN_ID} = process.env;
  const number = Number(PR_NUMBER);
  requireProof(Number.isSafeInteger(number) && number > 0 && process.env.GITHUB_REPOSITORY === CORE,
    'Invalid core preview input.');
  const board = await loadBoard(), open = await list('/pulls?state=open');
  const levels = await stackLevels({number,head,baseRef,board,open});
  const lowest = levels[0].pr;
  const protectedPaths = readJson('ci/protected.json').paths;
  await checkTaskBase(lowest,protectedPaths);
  const base = execFileSync('git',['-C','integration-data','rev-parse','HEAD'],{encoding:'utf8'}).trim();
  requireProof(base === lowest.base.sha, 'Integration snapshot moved.');
  const existing = existingFunctionNames('integration-data/supabase/migrations/');
  requireProof(existing.size > 0, 'Missing base migration history.');
  const sessions = previewSessions(await list('/issues?labels=ci-registry&state=all'));
  const paths = await checkLevels(levels,{board,protectedPaths,existing,
    scope: async (pr,files,existingFunctions) => evaluateScope({
      ...await scopeContext(pr,files,board,null,false,pr.base.sha,open),existingFunctions,sessions
    })});
  const final = await list('/pulls?state=open');
  for (const {pr} of levels) {
    const refs = final.filter(q => sameRepo(q) && q.head.ref === pr.head.ref);
    const live = refs[0];
    requireProof(refs.length === 1 && live.number === pr.number && live.head.sha === pr.head.sha &&
      live.base.sha === pr.base.sha && live.base.ref === pr.base.ref && live.body === pr.body &&
      live.title === pr.title && !live.draft && !label(live,'hold') && !label(live,'changes-requested'),
      'Stack changed during planning.');
  }
  appendSummary(['## Preview only · no landing credit', ...levels.map(({id,pr}) =>
    `- ${id} · #${pr.number} · ${pr.head.sha}`), '', ...paths.map(path => '- ' + path)].join('\n'));
  const checks = await list('/commits/' + head + '/check-runs?filter=all','check_runs');
  if (alreadyPreviewed(checks,head,GITHUB_RUN_ID)) {
    console.log('This head already has a preview.');
    return;
  }
  appendFileSync(GITHUB_OUTPUT, 'paths=' + JSON.stringify(paths) + '\n');
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e); process.exitCode = 1; });
