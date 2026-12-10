// Incident deduplication. Modes (first CLI arg):
//   pr         called by the PR gate `report` job on failure: record this PR's signatures, and when the same
//              signature is seen on 2+ open PRs (or a PR and main) open/update ONE `incident: <signature>`
//              issue (labels incident + S1).
//   main       called by ci.yml after a red main: open/update ONE S0 incident (title = primary signature).
//   main-green called by ci.yml after a green main: close the main incident, forget main's signatures, then reconcile.
//   reconcile  called by main-green and the sweep: close PR-origin incidents (S1, or S1 escalated to S0 by the sweep)
//              whose signature is no longer active (#1013). Main incidents are never touched here.
// State lives in one CLOSED issue labelled `ci-registry` whose body CI edits (agents never see it as work).
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { api, paginate, repoPath, ensureLabels, addLabels, GhError } from './gh.mjs';
import { readJson } from './lib.mjs';

const MAX_AGE_MS = 7 * 24 * 3600e3;
const REG_TITLE = 'ci-registry (maintained by CI, not work)';
const server = process.env.GITHUB_SERVER_URL || 'https://github.com';
const repoUrl = `${server}/${process.env.GITHUB_REPOSITORY}`;
const runUrl = (id) => `${repoUrl}/actions/runs/${id}`;
const hashOf = (sig) => createHash('sha1').update(sig).digest('hex').slice(0, 12);
const titleOf = (sig) => `incident: ${sig.length > 200 ? sig.slice(0, 200) + '…' : sig}`;

export async function loadRegistry() {
  // Other CI state issues carry the same label (chat sessions, agent-metrics, run-logs): match by title.
  const found = await api('GET', repoPath('/issues?labels=ci-registry&state=all&per_page=100'));
  let issue = found.find((i) => !i.pull_request && i.title === REG_TITLE);
  if (!issue) {
    issue = await api('POST', repoPath('/issues'), { title: REG_TITLE, body: renderRegistry({ version: 1, signatures: {} }), labels: ['ci-registry'] });
    issue = await api('PATCH', repoPath(`/issues/${issue.number}`), { state: 'closed', state_reason: 'not_planned' });
  }
  const m = /```json\n([\s\S]*?)\n```/.exec(issue.body || '');
  let data = { version: 1, signatures: {} };
  try { if (m) data = JSON.parse(m[1]); } catch { /* start fresh */ }
  data.signatures ||= {};
  return { issue, data };
}
export const renderRegistry = (data) => `CI-maintained state. **Not work; do not edit.** Closed on purpose.\n\n\`\`\`json\n${JSON.stringify(data)}\n\`\`\`\n`;

async function saveRegistry(issue, data, mustContain) {
  for (let attempt = 0; attempt < 5; attempt++) {
    await api('PATCH', repoPath(`/issues/${issue.number}`), { body: renderRegistry(data) });
    const back = await api('GET', repoPath(`/issues/${issue.number}`));
    const m = /```json\n([\s\S]*?)\n```/.exec(back.body || '');
    const now = m ? JSON.parse(m[1]) : { signatures: {} };
    if (!mustContain || mustContain.every(([sig, ctx]) => now.signatures?.[sig]?.contexts?.[ctx])) return;
    // a concurrent job overwrote us: merge what it wrote and try again
    for (const [sig, v] of Object.entries(now.signatures || {})) {
      data.signatures[sig] ||= v;
      data.signatures[sig].contexts = { ...v.contexts, ...data.signatures[sig].contexts };
    }
    await new Promise((r) => setTimeout(r, 500 + Math.random() * 1500));
  }
}

/** Drop stale contexts, closed PRs, and empty signatures. */
export function prune(data, openPrNumbers, now = Date.now()) {
  for (const [sig, v] of Object.entries(data.signatures)) {
    for (const [ctx, info] of Object.entries(v.contexts || {})) {
      const stale = now - new Date(info.at).getTime() > MAX_AGE_MS;
      const closed = ctx.startsWith('pr:') && !openPrNumbers.has(Number(ctx.slice(3)));
      if (stale || closed) delete v.contexts[ctx];
    }
    if (!Object.keys(v.contexts || {}).length) delete data.signatures[sig];
  }
}

const MAIN_TAG = '<!-- main-incident -->';
const SIG_RE = /<!--\s*sig:([0-9a-f]+)\s*-->/;

/**
 * Pure: which open incident issues are resolved (#1013). Only PR-origin incidents are considered: an issue with a
 * `<!-- sig:HASH -->` marker and neither `<!-- main-incident -->` nor any other marker-owned lifecycle (deploy
 * incidents carry no sig marker). A PR context is ACTIVE only while its PR is open and the failing run is not older
 * than the PR's current head commit (a newer push has not failed with this signature yet). The incident is resolved
 * when main does not report the signature and fewer than 2 active PR contexts remain (the rule that opened it).
 * Returns { close: [{number, why}], drop: [[sig, ctx], …] } where `drop` lists registry contexts to forget.
 */
export function reconcilePlan(data, incidents, openPrs, now = Date.now()) {
  const heads = new Map(openPrs.map((p) => [p.number, p.headDate ? new Date(p.headDate).getTime() : 0]));
  const bySig = new Map(Object.keys(data.signatures || {}).map((sig) => [hashOf(sig), sig]));
  const close = [];
  const drop = [];
  const seen = new Set();
  for (const i of incidents) {
    if (i.pull_request) continue;
    const body = i.body || '';
    if (body.includes(MAIN_TAG)) continue;
    const m = SIG_RE.exec(body);
    if (!m) continue;
    const sig = bySig.get(m[1]);
    const contexts = sig ? data.signatures[sig].contexts || {} : {};
    let main = false;
    let active = 0;
    for (const [ctx, info] of Object.entries(contexts)) {
      if (ctx === 'main') { main = true; continue; }
      const n = Number(ctx.slice(3));
      const at = new Date(info.at).getTime();
      const live = heads.has(n) && (!heads.get(n) || at >= heads.get(n)) && now - at <= MAX_AGE_MS;
      if (live) active++;
      else if (!seen.has(`${sig}\n${ctx}`)) { seen.add(`${sig}\n${ctx}`); drop.push([sig, ctx]); }
    }
    if (main || active >= 2) continue;
    close.push({ number: i.number, why: active ? `only ${active} open PR still reports it` : 'no open PR reports it any more' });
  }
  return { close, drop };
}

async function reconcile(data, openPulls, incidents) {
  const openPrs = [];
  const reports = new Map();
  for (const signature of Object.values(data.signatures)) {
    for (const [context, info] of Object.entries(signature.contexts || {})) {
      if (!context.startsWith('pr:')) continue;
      const number = Number(context.slice(3));
      if (!reports.has(number)) reports.set(number, []);
      reports.get(number).push({ signature, context, info });
    }
  }
  const checkedRuns = new Map();
  for (const p of openPulls) {
    let headDate = null;
    if (reports.has(p.number)) {
      try { const c = await api('GET', repoPath(`/commits/${p.head.sha}`)); headDate = c.commit?.committer?.date || c.commit?.author?.date || null; } catch { /* unknown head: treat as live */ }
      for (const { signature, context, info } of reports.get(p.number)) {
        if (!/^\d+$/.test(String(info.run)) || headDate && Date.parse(info.at) < Date.parse(headDate)) continue;
        if (!checkedRuns.has(info.run)) {
          let result = null;
          try { result = await api('GET', repoPath(`/actions/runs/${info.run}`)); } catch { /* retain an unverified failure */ }
          checkedRuns.set(info.run, result);
        }
        const run = checkedRuns.get(info.run);
        // The exact workflow run which reported the failure now has a successful attempt for this same head.
        if (run?.status === 'completed' && run.conclusion === 'success' && run.run_attempt > 1 && run.head_sha === p.head.sha) {
          delete signature.contexts[context];
        }
      }
    }
    openPrs.push({ number: p.number, headDate });
  }
  const plan = reconcilePlan(data, incidents, openPrs);
  for (const [sig, ctx] of plan.drop) delete data.signatures[sig]?.contexts?.[ctx];
  prune(data, new Set(openPrs.map((p) => p.number)));
  return plan;
}

async function findIncident(hash) {
  const open = await paginate(repoPath('/issues?labels=incident&state=open'));
  return open.find((i) => !i.pull_request && (i.body || '').includes(`<!-- sig:${hash} -->`));
}

function incidentBody(sig, v, extra = '') {
  const lines = Object.entries(v.contexts).map(([ctx, i]) => `- ${ctx === 'main' ? '`main`' : `PR #${ctx.slice(3)}`} — [run](${runUrl(i.run)}) (${i.at})`);
  return `<!-- sig:${hashOf(sig)} -->\n${extra}**Signature:** \`${sig}\`\n\n**Seen on**\n${lines.join('\n')}\n\nMaintained by CI. It closes when main is green, or when a fix lands and the signature stops appearing.\n`;
}

/**
 * Pure: the `extra` text for an incident body rewrite. A PR run that reports the signature of an open main incident
 * rewrites that issue with no extra text; without this the `<!-- main-incident -->` tag was lost, main-green could not
 * find the incident to close it, and the S0 merge freeze stayed on after main was green again (#877).
 */
export function keepMainMarker(existingBody, extra = '') {
  const tag = '<!-- main-incident -->';
  return String(existingBody || '').includes(tag) && !extra.includes(tag) ? `${tag}\n${extra}` : extra;
}

async function upsertIncident(sig, v, labels, extra = '') {
  const found = await findIncident(hashOf(sig));
  if (found) {
    const body = incidentBody(sig, v, keepMainMarker(found.body, extra));
    if (body !== found.body) await api('PATCH', repoPath(`/issues/${found.number}`), { body });
    const have = new Set(found.labels.map((l) => l.name));
    await addLabels(found.number, labels.filter((l) => !have.has(l)));
    return found.number;
  }
  const issue = await api('POST', repoPath('/issues'), { title: titleOf(sig), body: incidentBody(sig, v, extra), labels });
  console.log(`opened incident #${issue.number}`);
  return issue.number;
}

function loadSigs(file) {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
}

async function main() {
  const mode = process.argv[2];
  const sigsFile = process.env.SIGNATURES || 'signatures.json';
  const run = process.env.GITHUB_RUN_ID;
  const at = new Date().toISOString();
  await ensureLabels(readJson('ci/labels.json'));
  const { issue, data } = await loadRegistry();
  const open = await paginate(repoPath('/pulls?state=open'));
  const openNums = new Set(open.map((p) => p.number));
  prune(data, openNums);

  if (mode === 'main-green' || mode === 'reconcile') {
    if (mode === 'main-green') for (const v of Object.values(data.signatures)) delete v.contexts.main;
    const incidents = await paginate(repoPath('/issues?labels=incident&state=open'));
    const plan = await reconcile(data, open, incidents.filter((x) => !x.pull_request));
    await saveRegistry(issue, data);
    if (mode === 'main-green') {
      for (const i of incidents.filter((x) => !x.pull_request && (x.body || '').includes(MAIN_TAG))) {
        await api('POST', repoPath(`/issues/${i.number}/comments`), { body: `main is green again at ${process.env.GITHUB_SHA}. Closing automatically.` });
        await api('PATCH', repoPath(`/issues/${i.number}`), { state: 'closed', state_reason: 'completed' });
        console.log(`closed incident #${i.number}`);
      }
    }
    for (const c of plan.close) {
      await api('POST', repoPath(`/issues/${c.number}/comments`), { body: `Resolved: ${c.why} (a newer head, successful rerun, or closed PR retired the failure). Closing automatically; if the signature fails again on 2+ PRs a new incident opens.` });
      await api('PATCH', repoPath(`/issues/${c.number}`), { state: 'closed', state_reason: 'completed' });
      console.log(`reconciled incident #${c.number}: ${c.why}`);
    }
    return;
  }

  const sigs = loadSigs(sigsFile);
  const ctx = mode === 'main' ? 'main' : `pr:${process.env.PR_NUMBER}`;
  if (mode === 'pr' && !process.env.PR_NUMBER) { console.log('no PR number; nothing to record'); return; }
  const mustContain = [];
  for (const s of sigs) {
    data.signatures[s.sig] ||= { first: at, contexts: {} };
    data.signatures[s.sig].contexts[ctx] = { run, at, sha: process.env.GITHUB_SHA };
    mustContain.push([s.sig, ctx]);
  }
  await saveRegistry(issue, data, mustContain);

  if (mode === 'pr') {
    for (const s of sigs) {
      const v = data.signatures[s.sig];
      if (Object.keys(v.contexts).length >= 2) {
        const n = await upsertIncident(s.sig, v, ['incident', 'S1']);
        console.log(`signature seen in ${Object.keys(v.contexts).join(', ')} -> incident #${n}`);
      }
    }
    return;
  }
  // main: ONE S0 incident, titled with the primary signature, listing all of them.
  const primary = sigs[0]?.sig || `ci/${process.env.FAILED_JOBS || 'main'}:: job failed with no test report`;
  const v = data.signatures[primary] || { contexts: { main: { run, at, sha: process.env.GITHUB_SHA } } };
  const all = sigs.length > 1 ? `**All failing signatures (${sigs.length}):**\n${sigs.slice(0, 20).map((s) => `- \`${s.sig}\``).join('\n')}\n\n` : '';
  const revert = process.env.REVERT_NOTE ? `**Revert:** ${process.env.REVERT_NOTE}\n\n` : '';
  const n = await upsertIncident(primary, v, ['incident', 'S0'], `<!-- main-incident -->\n${revert}${all}`);
  console.log(`main incident #${n}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e instanceof GhError ? e.message : e); process.exit(1); });
