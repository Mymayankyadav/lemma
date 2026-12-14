import test from 'node:test';
import assert from 'node:assert/strict';
import {driveWorkspaceCleanup} from '../../supabase/functions/push/drive-workspace-cleanup.ts';

test('a failed delete is counted and the next scheduled run removes the object', async () => {
  const candidate = {version:'version_ref',path:'staging/object',kind:'staging'};
  const objects = new Set([candidate.path]);
  let attempts = 0;
  const db = {
    candidates: async () => objects.size ? [candidate] : [],
    remove: async path => { if (!attempts) throw new Error('storage unavailable'); objects.delete(path); },
    record: async (c,removed) => { assert.equal(c,candidate); if (!removed) attempts++; },
  };
  assert.deepEqual(await driveWorkspaceCleanup(db),{removed:0,failed:1});
  assert.equal(objects.size,1);
  assert.equal(attempts,1);
  assert.deepEqual(await driveWorkspaceCleanup(db),{removed:1,failed:0});
  assert.equal(objects.size,0);
});
