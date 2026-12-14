import test from 'node:test';
import assert from 'node:assert/strict';
import {driveWorkspaceCleanup} from '../../supabase/functions/push/drive-workspace-cleanup.ts';

test('a failed delete is counted and the next scheduled run removes the object', async () => {
  const candidate = {version:'version_ref',path:'staging/object',kind:'staging'};
  const objects = new Set([candidate.path]);
  let attempts = 0;
  const db = {
    candidates: async () => objects.size ? [candidate] : [],
    claim: async c => {assert.equal(c,candidate);return 'claim_ref';},
    remove: async path => { if (!attempts) throw new Error('storage unavailable'); objects.delete(path); },
    record: async (c,removed,claim) => { assert.equal(c,candidate); assert.equal(claim,'claim_ref'); if (!removed) attempts++; },
  };
  assert.deepEqual(await driveWorkspaceCleanup(db),{removed:0,failed:1});
  assert.equal(objects.size,1);
  assert.equal(attempts,1);
  assert.deepEqual(await driveWorkspaceCleanup(db),{removed:1,failed:0});
  assert.equal(objects.size,0);
});

test('a stale candidate listed before admission cannot delete the admitted object',async()=>{
  const candidate={version:'version_ref',path:'admitted/task_ref/file_ref/version_ref',kind:'object'};
  const objects=new Set([candidate.path]);
  let admitted=false,claims=0;
  const db={
    candidates:async()=>{
      // Snapshot taken while the old stage expiry was visible; admission commits before claim.
      const snapshot=[candidate];
      admitted=true;
      return snapshot;
    },
    claim:async c=>{assert.equal(c,candidate);claims++;return admitted?null:'claim_ref';},
    remove:async()=>assert.fail('Unclaimed object must not be deleted'),
    record:async()=>assert.fail('Unclaimed candidate has no result'),
  };
  assert.deepEqual(await driveWorkspaceCleanup(db),{removed:0,failed:0});
  assert.equal(claims,1);
  assert.equal(admitted,true);
  assert.equal(objects.has(candidate.path),true);
});
