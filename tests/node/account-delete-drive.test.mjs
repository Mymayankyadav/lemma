import test from 'node:test';
import assert from 'node:assert/strict';
import {deleteOwnerAccount} from '../../supabase/functions/account-delete/purge.ts';

const owner='11111111-1111-4111-8111-111111111111';
const other='22222222-2222-4222-8222-222222222222';
const task='task_fixture_owner',otherTask='task_fixture_owner_other';
const roots=['staging/'+task,'admitted/'+task];
function fixture({failPath,rootData=roots,failRoots=false}={}){
 const events=[],objects=new Map([
  ['sources',new Set([owner+'/notes/a.pdf',other+'/notes/b.pdf'])],
  ['drive-workspace',new Set([
   ...Array.from({length:101},(_,i)=>roots[0]+'/file_fixture/v'+String(i).padStart(3,'0')),
   roots[1]+'/file_fixture/admitted_version',
   'staging/'+otherTask+'/file_fixture/keep',
   'admitted/'+otherTask+'/file_fixture/keep',
  ])],
  ['other-bucket',new Set([roots[0]+'/file_fixture/keep'])],
 ]);
 let failing=failPath;
 const admin={
  rpc:async(name,args)=>{
   assert.deepEqual(args,{p_owner:owner});
   events.push(name);
   if(name==='lemma_begin_account_delete')return {data:null,error:null};
   if(name==='lemma_account_drive_storage_roots')return {data:rootData,error:failRoots?Error('RPC offline'):null};
   assert.equal(name,'lemma_purge_account_rows');
   assert.ok([...(objects.get('drive-workspace')??[])].every(p=>!roots.some(root=>p.startsWith(root+'/'))));
   return {data:{status:'purged'},error:null};
  },
  storage:{
   listBuckets:async()=>({data:[...objects.keys()].map(id=>({id})),error:null}),
   from:bucket=>({
    list:async(parent,{limit,offset})=>{
     events.push('list:'+bucket+':'+parent+':'+offset);
     const found=new Map();
     for(const path of objects.get(bucket)){
      if(!path.startsWith(parent+'/'))continue;
      const [name,...rest]=path.slice(parent.length+1).split('/');
      found.set(name,{id:rest.length?null:path,name});
     }
     return {data:[...found.values()].sort((a,b)=>a.name.localeCompare(b.name)).slice(offset,offset+limit),error:null};
    },
    remove:async paths=>{
     assert.ok(paths.length > 0 && paths.length <= 100);
     events.push('remove:'+bucket+':'+paths[0]+':'+paths.length);
     if(failing&&paths.some(p=>p.startsWith(failing+'/'))){failing=null;return {error:Error('Storage unavailable')};}
     for(const path of paths)objects.get(bucket).delete(path);
     return {error:null};
    },
   }),
  },
  auth:{admin:{deleteUser:async(id,soft)=>{
   assert.equal(id,owner);assert.equal(soft,false);
   events.push('auth-delete');return {error:null};
  }}},
 };
 return {admin,events,objects};
}

function assertIsolation({objects}){
 assert.deepEqual([...objects.get('sources')],[other+'/notes/b.pdf']);
 assert.deepEqual([...objects.get('drive-workspace')],[
  'staging/'+otherTask+'/file_fixture/keep','admitted/'+otherTask+'/file_fixture/keep',
 ]);
 assert.deepEqual([...objects.get('other-bucket')],[roots[0]+'/file_fixture/keep']);
}

test('permanent deletion sweeps both Drive roots and legacy UUID paths before rows and Auth',async()=>{
 const f=fixture();
 await deleteOwnerAccount(f.admin,owner);
 assertIsolation(f);
 assert.deepEqual(f.events.slice(0,2),['lemma_begin_account_delete','lemma_account_drive_storage_roots']);
 // Removing the first 100 entries moves the remaining version to offset zero.
 // Require both real removals in order, including the last item on page two.
 const folder='drive-workspace:'+roots[0]+'/file_fixture';
 assert.deepEqual(f.events.filter(event=>event.includes(folder)),[
  'list:'+folder+':0','remove:'+folder+'/v000:100',
  'list:'+folder+':0','remove:'+folder+'/v100:1',
 ]);
 assert.deepEqual(f.events.slice(-2),['lemma_purge_account_rows','auth-delete']);
});

test('a failed workspace removal blocks row and Auth deletion; retry removes only remaining owned objects',async()=>{
 const f=fixture({failPath:roots[0]});
 await assert.rejects(deleteOwnerAccount(f.admin,owner),/Owner Storage cleanup failed/);
 assert.ok(!f.events.includes('lemma_purge_account_rows'));
 assert.ok(!f.events.includes('auth-delete'));
 assert.ok([...f.objects.get('drive-workspace')].some(p=>p.startsWith(roots[0]+'/')));
 assert.ok(![...f.objects.get('drive-workspace')].some(p=>p.startsWith(roots[1]+'/')),'admitted root was already removed before the failure');
 await deleteOwnerAccount(f.admin,owner);
 assertIsolation(f);
 assert.equal(f.events.filter(e=>e==='auth-delete').length,1);
});

test('failed or invalid root discovery fails closed before any storage or database deletion',async()=>{
 for(const options of [{failRoots:true},{rootData:['staging/../other']},{rootData:['admitted/']},{rootData:null}]){
  const f=fixture(options);
  await assert.rejects(deleteOwnerAccount(f.admin,owner),/Cannot resolve Drive workspace roots/);
  assert.deepEqual(f.events,['lemma_begin_account_delete','lemma_account_drive_storage_roots']);
  assert.equal(f.objects.get('drive-workspace').size,104);
 }
});


test('legacy deletion without a Drive bucket preserves UUID cleanup and skips unavailable Drive RPC',async()=>{
 const f=fixture();
 f.objects.delete('drive-workspace');
 await deleteOwnerAccount(f.admin,owner);
 assert.ok(!f.events.includes('lemma_account_drive_storage_roots'));
 assert.deepEqual([...f.objects.get('sources')],[other+'/notes/b.pdf']);
 assert.deepEqual(f.events.slice(-2),['lemma_purge_account_rows','auth-delete']);
});
