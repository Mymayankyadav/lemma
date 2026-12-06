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

export async function verifyLookupForget(psql,configuration) {
  const forgetting = connection(configuration);
  const claiming = connection(configuration);
  let claim;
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
    const deadline = Date.now() + 5_000;
    for (;;) {
      if (psql(`select ${forgetPid} = any(pg_blocking_pids(${claimPid}));`) === 't') break;
      if (Date.now() >= deadline) throw new Error('The phone claim did not wait for the connected site lock');
      await new Promise(resolve => setTimeout(resolve,25));
    }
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
  } finally {
    await Promise.allSettled([forgetting.close(),claiming.close()]);
    await claim?.catch(() => {});
  }
}
