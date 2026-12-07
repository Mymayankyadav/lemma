import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';

// Keep two real transactions open against the runner's disposable PostgreSQL
// cluster. Markers are psql commands, so a statement error exits instead of
// being mistaken for a successful result or a synchronization signal.
function connection({container,database}) {
  const child = spawn('docker',['--host=unix:///var/run/docker.sock','exec','-i',container,
    'psql','-XqAtw','-U','postgres','-d',database,'-v','ON_ERROR_STOP=1'],{stdio:['pipe','pipe','pipe']});
  let pending;
  let buffer = '';
  let errors = '';
  let failure;
  let closed = false;
  const ended = new Promise(resolve => {
    child.on('error',error => {
      failure = error;
      closed = true;
      pending?.reject(error);
      resolve();
    });
    child.on('exit',(code,signal) => {
      closed = true;
      if (code !== 0 || pending) {
        failure = new Error(`Concurrent psql exited (${code ?? signal}): ${errors}`);
        pending?.reject(failure);
      }
      resolve();
    });
  });
  child.stdin.on('error',error => {
    failure = error;
    pending?.reject(error);
    child.kill();
  });
  child.stderr.setEncoding('utf8').on('data',chunk => { errors += chunk; });
  child.stdout.setEncoding('utf8').on('data',chunk => {
    buffer += chunk;
    if (!pending) return;
    const end = buffer.indexOf(pending.marker + '\n');
    if (end < 0) return;
    const result = buffer.slice(0,end).trim();
    buffer = buffer.slice(end + pending.marker.length + 1);
    const active = pending;
    pending = undefined;
    active.resolve(result);
  });
  return {
    query(statement) {
      if (failure || closed) return Promise.reject(failure ?? new Error('The psql connection is closed'));
      if (pending) return Promise.reject(new Error('A query is already running on this connection'));
      return new Promise((resolve,reject) => {
        const timer = setTimeout(() => {
          failure = new Error(`Concurrent psql timed out: ${errors}`);
          pending = undefined;
          child.kill();
          reject(failure);
        },15_000);
        pending = {
          marker:'lookup_sync_' + randomUUID().replaceAll('-',''),
          resolve:value => { clearTimeout(timer); resolve(value); },
          reject:error => { clearTimeout(timer); pending = undefined; reject(error); },
        };
        child.stdin.write(statement + '\n\\echo ' + pending.marker + '\n');
      });
    },
    async close() {
      if (!closed && !child.killed && child.stdin.writable) child.stdin.end('\\q\n');
      await ended;
    },
  };
}

async function waitForBlock(psql,blocker,blocked,message) {
  const deadline = Date.now() + 5_000;
  for (;;) {
    if (psql(`select ${blocker} = any(pg_blocking_pids(${blocked}));`) === 't') return;
    if (Date.now() >= deadline) throw new Error(message);
    await new Promise(resolve => setTimeout(resolve,25));
  }
}

export async function verifyLookupForget(psql,configuration) {
  const forgetting = connection(configuration);
  const claiming = connection(configuration);
  let claim;
  let forgetAfterApproval;
  let approveAfterForget;
  try {
    const forgetPid = Number(await forgetting.query('select pg_backend_pid();'));
    const claimPid = Number(await claiming.query('select pg_backend_pid();'));
    assert.ok(Number.isSafeInteger(forgetPid) && Number.isSafeInteger(claimPid) && forgetPid > 0 && claimPid > 0);
    // Pause the ordinary delete after its first lock, before its recipe FK
    // cascade. The phone must wait here without already locking the recipe.
    await forgetting.query(`begin;
      select id from public.life_sites where user_id = life_test.id('security-fixture')
        and origin = 'https://reference.fixture.invalid' for update;
      set local role authenticated;
      select life_test.claim('security-fixture');`);
    await claiming.query(`begin;
      set local role authenticated;
      select life_test.claim('security-fixture');`);
    claim = claiming.query(`select public.life_phone_command(phone,task,1) is null from life_test.lookup_race;
      commit;`);
    claim.catch(() => {});
    await waitForBlock(psql,forgetPid,claimPid,'The phone claim did not wait for the connected site lock');
    const forgotten = await forgetting.query(`select public.life_command(jsonb_build_object(
      'operationId',gen_random_uuid(),'resource','life_sites','operation','delete','id',id))->>'status'
      from public.life_sites where origin = 'https://reference.fixture.invalid';
      commit;`);
    assert.equal(forgotten,'applied','Forget must finish without a recipe/connection deadlock');
    assert.equal(await claim,'t','a claim that waited for Forget must reject the removed source');
    assert.equal(psql(`begin; set local role service_role;
      select public.life_lookup_release(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
        extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),task,null,true)->>'code'
        from life_test.lookup_race;
      commit;`),'denied','Forget must also prevent result release');
    console.log('OS-L21 concurrent Forget and Lookup claim passed');

    const forgetApprovalSite = `select public.life_command(jsonb_build_object(
      'operationId',gen_random_uuid(),'resource','life_sites','operation','delete','id',id))->>'status'
      from public.life_sites where origin = 'https://approval-b.fixture.invalid';
      commit;`;
    await claiming.query('begin; set local role service_role;');
    assert.equal(await claiming.query(`select public.life_phone_decide_access(owner,phone,approve_first,true,null)
      from life_test.lookup_race;`),'t','approval can lock and snapshot both connected sources');
    await forgetting.query(`begin; set local role authenticated; select life_test.claim('security-fixture');`);
    forgetAfterApproval = forgetting.query(forgetApprovalSite);
    forgetAfterApproval.catch(() => {});
    await waitForBlock(psql,claimPid,forgetPid,'Forget did not wait for the multi-source approval snapshot');
    await claiming.query('commit;');
    assert.equal(await forgetAfterApproval,'applied','Forget completes after the approval commits');
    assert.equal(psql(`select r.decision = 'approved' and (select array_agg(a.source order by a.source)
      from lemma_life.lookup_approved_recipes a where (a.user_id,a.request_id) = (f.owner,f.approve_first)) =
      array['approval-a','approval-b']::text[] from life_test.lookup_race f join public.life_access_requests r
      on (r.user_id,r.id) = (f.owner,f.approve_first);`),'t','the approved window captures both recipes before Forget');

    await forgetting.query(`begin; set local role authenticated; select life_test.claim('security-fixture');
      select public.life_command('{"operationId":"${randomUUID()}","resource":"life_sites","operation":"save",
        "patch":{"origin":"https://approval-b.fixture.invalid","label":"approval-b"}}')->>'status';
      select public.life_lookup_source_register(phone,'approval-b','search','recipe-fixture','approval-b',
        'https://approval-b.fixture.invalid') from life_test.lookup_race;
      commit;`);
    await forgetting.query(`begin;
      select id from public.life_sites where user_id = life_test.id('security-fixture')
        and origin = 'https://approval-b.fixture.invalid' for update;
      set local role authenticated; select life_test.claim('security-fixture');`);
    await claiming.query('begin; set local role service_role;');
    approveAfterForget = claiming.query(`select public.life_phone_decide_access(owner,phone,forget_first,true,null)
      from life_test.lookup_race;
      commit;`);
    approveAfterForget.catch(() => {});
    await waitForBlock(psql,forgetPid,claimPid,'Approval did not wait for the site being forgotten');
    assert.equal(await forgetting.query(forgetApprovalSite),'applied','Forget finishes while approval waits');
    assert.equal(await approveAfterForget,'f','approval revalidates the entire set after Forget');
    assert.equal(psql(`select r.decision = 'pending' and not exists (select 1 from public.life_grants g
      where (g.user_id,g.request_id) = (f.owner,f.forget_first)) and not exists (
      select 1 from lemma_life.lookup_approved_recipes a where (a.user_id,a.request_id) = (f.owner,f.forget_first))
      from life_test.lookup_race f join public.life_access_requests r on (r.user_id,r.id) = (f.owner,f.forget_first);`),
      't','a losing approval leaves no grant or partial recipe snapshot');
    console.log('OS-L21 concurrent Forget and explicit multi-source Lookup approvals passed');
  } finally {
    await Promise.allSettled([forgetting.close(),claiming.close()]);
    await Promise.allSettled([claim,forgetAfterApproval,approveAfterForget]);
  }
}
