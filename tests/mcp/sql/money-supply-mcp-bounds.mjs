import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {openReaderDb} from './fixtures/reader.mjs';

const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL,{connector:true});
try {
  const {owner}=await f.student('supply-share');
  const {owner:other}=await f.student('other-supply');
  const command=async(actor,resource,operation,id,expectedVersion,patch)=>{
    const receipt=await f.as(actor,()=>f.value('select money_command($1) value',[{
      schemaVersion:1,operationId:randomUUID(),resource,operation,target:{id},expectedVersion,patch,
    }]));
    assert.equal(receipt.status,'applied',JSON.stringify(receipt));
    return receipt;
  };
  const createItem=(actor,label)=>command(actor,'supply_items','create',randomUUID(),0,{
    label,area:'Pantry',unit:'pack',quantity:'5',dailyRate:'1',reorderAt:'1',
  });
  for(let i=0;i<51;i++)await createItem(owner,'Pantry item '+String(i).padStart(2,'0'));
  await createItem(owner,'Z https://private.test/item');
  await createItem(other,'Other owner item');
  const grantId=randomUUID();
  const grant=await command(owner,'money_grants','create',grantId,0,{
    label:'Synthetic meal connection',days:1,purposes:['meal'],
    scopes:['money.context.basic','money.context.supplies'],
  });
  const tokenHash=createHash('sha256').update(grant.result.token).digest('hex');
  const call=(tool,payload)=>f.as(null,()=>f.value('select money_mcp_call($1,$2,$3,$4,$5) value',[
    tokenHash,null,null,tool,payload,
  ]),'service_role');
  const query=await call('query',{purpose:'meal',resource:'supplies',limit:50});
  assert.equal(query.error,undefined,JSON.stringify(query));
  assert.equal(query.items.length,50,'the supplies query retains its existing 50-row bound');
  const context=await call('context',{purpose:'meal',include:['supplies']});
  assert.equal(context.error,undefined,JSON.stringify(context));
  assert.equal(context.facts.supplies.length,50,'meal context retains its existing 50-row bound');
  const audited=await f.value("select row_count value from money_grant_uses where grant_id=$1 and tool='money_query'",[grantId]);
  assert.equal(audited,query.items.length,'the audit counts every returned query row');
  assert.deepEqual(context.facts.supplies.map(row=>row.item),query.items.map(row=>row.item),'both projections keep deterministic inventory order');
  for(const response of [query,context]) {
    assert(!JSON.stringify(response).includes('private.test'),'unsafe labels remain redacted');
    assert(!JSON.stringify(response).includes('Other owner'),'the grant cannot read another owner');
    assert(!JSON.stringify(response).includes(grant.result.token),'the grant bearer is never returned by reads');
  }
  await assert.rejects(f.as(owner,()=>f.value('select money_mcp_call($1,$2,$3,$4,$5) value',[
    tokenHash,null,null,'query',{purpose:'meal',resource:'supplies',limit:50},
  ])),/permission denied|authorization required/i);
  assert.equal((await call('query',{purpose:'meal',resource:'entries',limit:50})).error.code,'scope_denied');
  await command(owner,'money_grants','revoke',grantId,1,{});
  assert.equal((await call('query',{purpose:'meal',resource:'supplies',limit:50})).error.code,'scope_denied');
  console.log('PASS scoped supply query/context bounds, complete audit counts, redaction, owner isolation and revocation');
} finally {await f.db.close();}
