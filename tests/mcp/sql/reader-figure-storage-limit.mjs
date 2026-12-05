// OS-L35 regression for the shared 64 KiB compact UTF-8 figure contract.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { tsImport } from 'tsx/esm/api';
import { openReaderDb, quote, readerCommand, section } from './fixtures/reader.mjs';

const { prepareReaderFigure }=await tsImport('../../../supabase/functions/_shared/reader-figure.generated.ts',import.meta.url);
const { readerConnector }=await tsImport('../../../supabase/functions/mcp/reader-connector.ts',import.meta.url);
const db=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL,{connector:true});
const vertices=n=>Array.from({length:n},(_,i)=>({kind:'xy',x:String(i%2).padEnd(496,' '),y:String(+(i%3===2))}));
const figure={version:1,title:'Polygon example',description:'Two polygons in a common plot.',
  view_box:{x_min:'-2',x_max:'2',y_min:'-2',y_max:'2'},elements:[
    {kind:'polygon',id:'first',vertices:vertices(100)}, {kind:'polygon',id:'second',vertices:vertices(24)},
  ]};

try {
  assert.equal(prepareReaderFigure(figure).ok,true);
  const json=JSON.stringify(figure);
  assert.ok(Buffer.byteLength(json)<65536);
  assert.ok(await db.value('select octet_length($1::jsonb::text) as value',[json])>65536);
  const {owner,book}=await db.student('figure-boundary');
  const s=section();
  await db.call(owner,readerCommand('reader_sections','replace',book,0,{}, {sections:[s]}));
  await db.q("update public.settings set flags=jsonb_build_object('reader',true) where user_id=$1",[owner]);
  const secret=await db.value('select connector_secret as value from public.settings where user_id=$1',[owner]);
  const hash=createHash('sha256').update(secret).digest('hex');
  const cmd=readerCommand('reader_figures','create',book,0,{}, {source_id:book,section_id:s.id,anchor:quote,spec:figure});
  delete cmd.target;
  const bridge={
    from(){throw Error('Use the owner-bound reader RPC');},
    async rpc(name,args){
      assert.equal(name,'reader_connector_write');
      assert.equal(args.p_owner,owner);
      assert.equal(args.p_connector_hash,hash);
      try {
        return {data:await db.as('',()=>db.value('select public.reader_connector_write($1,$2,$3,$4,$5::jsonb) as value',
          [owner,args.p_source,hash,args.p_code,JSON.stringify(args.p_command)]),'service_role'),error:null};
      } catch(error) {return {data:null,error:{message:error.message,code:error.code}};}
    },
  };
  const saved=await readerConnector({userId:owner,db:bridge},secret).write({command:cmd});
  assert.equal(saved.status,'ok');
  assert.deepEqual(await db.value('select spec as value from public.reader_figures where user_id=$1 and id=$2',
    [owner,saved.changed[0].id]),figure);
  console.log('PASS the connector stores a renderer-valid figure near the compact 64 KiB limit');
} finally {await db.db.close();}
