// OS-L35. Uses the full migrations. Set NOTIF_TEST_DATABASE_URL to the existing
// isolated local fixture database to also exercise simultaneous backend claims.
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {tsImport} from 'tsx/esm/api';
import {openReaderDb,planBlocks,question,quote,readerCommand,section} from './fixtures/reader.mjs';

const {readerConnector}=await tsImport('../../../supabase/functions/mcp/reader-connector.ts',import.meta.url);
const {readReader}=await tsImport('../../../supabase/functions/mcp/reader-read.ts',import.meta.url);
const figures=JSON.parse(await readFile(new URL('../../../contracts/v2/reader-figure.fixtures.json',import.meta.url),'utf8'));
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL,{connector:true});
const connectSql='select public.reader_connector_command($1,$2,$3,$4::jsonb) as value';
const rpc={
  reader_connector_command:[connectSql,['p_owner','p_connector_hash','p_code','p_command']],
  reader_connector_write:['select public.reader_connector_write($1,$2,$3,$4,$5::jsonb) as value',
    ['p_owner','p_source','p_connector_hash','p_code','p_command']],
  reader_connector_read:['select public.reader_connector_read($1,$2,$3,$4,$5,$6,$7) as value',
    ['p_owner','p_connector_hash','p_what','p_id','p_layer','p_offset','p_limit']],
};

try {
  const alice=await f.student('algebra'), bob=await f.student('geometry');
  const book=alice.book;
  const longMarkdown='$$Av=\\lambda v$$\n\n'+('An eigenvector stays on its line. '.repeat(430));
  const first=section({body:longMarkdown}), second=section({ord:1,parent_id:first.id,kind:'section',title:'Examples',label:'1.1'});
  const strangersSection=section();
  const aliceBook=(resource,op,version,target,patch)=>readerCommand(resource,op,book,version,target,patch);
  const app=(...args)=>f.call(alice.owner,aliceBook(...args));
  await app('reader_sections','replace',0,{}, {sections:[first,second]});
  await f.call(bob.owner,readerCommand('reader_sections','replace',bob.book,0,{}, {sections:[strangersSection]}));
  const otherBook=await f.source(alice.owner,alice.project,'topology');
  await f.call(alice.owner,readerCommand('reader_sections','replace',otherBook,0,{}, {sections:[section()]}));
  const passage={section_id:first.id,layer:'original',anchor:quote};
  const initialPosition=await app('reader_positions','set',0,{},passage);
  await app('reader_progress','set',0,{section_id:first.id,layer:'original'},{status:'done',seconds_read:60});
  for(const kind of ['highlight','bookmark','note']) await app('reader_marks','create',0,{}, {...passage,kind});

  const appHandoff=(p,owner=alice.owner)=>f.as(owner,()=>f.value('select public.reader_handoff_command($1::jsonb) as value',[JSON.stringify(p)]));
  const start={operation:'start',sourceId:book,operationId:randomUUID()};
  const enable=owner=>f.q("update public.settings set flags=' {\"reader\":true}'::jsonb where user_id=$1",[owner]);
  const secret=owner=>f.value('select connector_secret as value from public.settings where user_id=$1',[owner]);
  const hash=s=>createHash('sha256').update(s).digest('hex');
  const aliceSecret=await secret(alice.owner);
  const aliceHash=hash(aliceSecret);
  const bobHash=hash(await secret(bob.owner));
  const service=run=>f.as('',run,'service_role');
  const sqlConnector=(code,cmd,owner=alice.owner,digest=aliceHash)=>service(()=>
    f.value(connectSql,[owner,digest,code,JSON.stringify(cmd)]));
  const ctx={userId:alice.owner,db:{rpc:async(name,params)=>{
    const [sql,fields]=rpc[name];
    try {
      const data=await service(()=>f.value(sql,fields.map(field=>field==='p_command'?JSON.stringify(params[field]):params[field])));
      return {data,error:null};
    } catch (error) {return {data:null,error:{message:error.message,code:error.code}};}
  }}};
  const read=async args=>JSON.parse(await readReader(ctx,args,aliceHash));
  await assert.rejects(appHandoff(start),{code:'42501'});
  await assert.rejects(read({what:'reader_books'}),/unavailable/i);
  await enable(alice.owner);
  await enable(bob.owner);
  await assert.rejects(appHandoff(start,bob.owner),{code:'42501'});
  const handoff=await appHandoff(start);
  assert.equal(handoff.state,'waiting');
  assert.match(handoff.code,/^[A-F0-9]{8}-[A-F0-9]{8}$/);
  assert.deepEqual(await appHandoff(start),handoff);
  assert.equal((await appHandoff({...start,sourceId:otherBook})).status,'conflict');
  await assert.rejects(appHandoff({operation:'status',id:handoff.id},bob.owner),{code:'42501'});
  await assert.rejects(f.as(alice.owner,()=>f.q('select * from public.reader_handoffs')),{code:'42501'});
  await assert.rejects(f.as(alice.owner,()=>f.value(connectSql,[alice.owner,aliceHash,handoff.code,'{"operation":"next"}'])),{code:'42501'});
  await assert.rejects(sqlConnector('00000000-00000000',{operation:'next'}),{code:'42501'});
  await assert.rejects(sqlConnector(handoff.code,{operation:'next'},alice.owner,bobHash),{code:'42501'});
  await assert.rejects(sqlConnector(handoff.code,{operation:'next'},bob.owner,bobHash),{code:'42501'});
  assert.equal(await f.value("select result ? 'code' as value from public.command_receipts where user_id=$1 and operation_id=$2",[alice.owner,start.operationId]),false);
  const firstPoll=await sqlConnector(handoff.code,{operation:'next'});
  assert.equal(firstPoll.event,null);
  const listeningExpires=firstPoll.expiresAt;

  const connector=readerConnector(ctx,aliceSecret);
  const next=async (cursor)=>JSON.parse(await connector.next(handoff.code,cursor,new AbortController().signal));
  const content=(resource,operation,expectedVersion,patch,targetId)=>connector.write({command:{schemaVersion:1,
    operationId:randomUUID(),resource,operation,expectedVersion,patch:{source_id:book,...patch},
    ...(targetId?{target:{id:targetId}}:{})}});

  const startList=await read({what:'reader_books',limit:1});
  assert.equal(startList.books[0].id,book);
  assert.equal(startList.books[0].progress.original.done,1);
  assert.equal(startList.books[0].progress.original.seconds,60);
  assert.equal((await read({what:'reader_books',limit:1,cursor:startList.nextCursor})).books[0].id,otherBook);
  const tree=await read({what:'reader_book',id:book,limit:1});
  assert.deepEqual(tree.position.anchor,quote);
  assert.deepEqual(tree.markCounts,{highlight:1,bookmark:1,note:1});
  assert.deepEqual(tree.sections.map(({id,label,minutes})=>({id,label,minutes})),[{id:first.id,label:'1',minutes:{original:1}}]);
  assert.equal((await read({what:'reader_book',id:book,limit:1,cursor:tree.nextCursor})).sections[0].parentId,first.id);
  assert.deepEqual((await read({what:'reader_position',id:book})).position,tree.position);
  assert.equal((await read({what:'reader_position',id:otherBook})).position,null);
  const sectionPage=await read({what:'reader_section',id:first.id});
  assert.equal(sectionPage.pageFrom,1);
  assert.match(sectionPage.blocks[0].markdown,/\$\$Av=\\lambda v\$\$/);
  assert.equal(sectionPage.blocks[0].markdown+(await read({what:'reader_section',id:first.id,cursor:sectionPage.nextCursor})).blocks[0].markdown,longMarkdown);
  const marks=await read({what:'reader_marks',id:first.id,limit:1});
  assert.equal(marks.marks.length,1);
  assert.equal((await read({what:'reader_marks',id:first.id,limit:1,cursor:marks.nextCursor})).marks.length,1);
  for(const args of [{what:'reader_book',id:bob.book},{what:'reader_marks',id:bob.book},
    {what:'reader_section',id:strangersSection.id},{what:'reader_position',id:bob.book}]) {
    await assert.rejects(read(args),/unavailable/i);
  }

  const layerPatch={layer:'crash',body:'Keep $Av=\\lambda v$.',structure_version:tree.sections[0].structureVersion,handoff:handoff.code,
    refs:[{kind:'section',section_id:first.id},{kind:'page',page:2}]};
  await assert.rejects(content('reader_layers','set',0,{...layerPatch,refs:[{kind:'page',page:11}]},first.id),/page reference/i);
  await assert.rejects(content('reader_layers','set',0,{...layerPatch,refs:[{kind:'section',section_id:strangersSection.id}]},first.id),/section reference/i);
  const layer=await content('reader_layers','set',0,layerPatch,first.id);
  assert.equal(layer.status,'ok');
  assert.equal((await appHandoff({operation:'status',id:handoff.id})).expiresAt,listeningExpires,
    'saving a layer must not restart the listening window');
  assert.equal((await read({what:'reader_books',limit:1})).books[0].coverage.crash,1);
  assert.equal((await read({what:'reader_section',id:first.id,layer:'crash'})).revision.author,'claude');
  await f.undo(alice.owner,layer.actionNo);
  await assert.rejects(read({what:'reader_section',id:first.id,layer:'crash'}),/layer unavailable/i);
  const reset=await content('reader_layers','set',0,layerPatch,first.id);
  const clear=await content('reader_layers','clear',reset.changed[0].version,{layer:'crash'},first.id);
  assert.equal(clear.status,'ok');
  const cleared=(await read({what:'reader_book',id:book})).sections[0].layers.crash;
  assert.deepEqual([cleared.present,cleared.version],[false,clear.changed[0].version]);
  assert.ok(cleared.version>reset.changed[0].version);

  const figure=await content('reader_figures','create',0,{section_id:first.id,anchor:quote,spec:figures.valid[0]});
  const figureId=figure.changed[0].id;
  const revised=await content('reader_figures','update',figure.changed[0].version,{spec:figures.valid[1],caption:'Unit vectors'},figureId);
  assert.ok(revised.changed[0].version>figure.changed[0].version);
  const pendingFigure=(await read({what:'reader_section',id:first.id,cursor:sectionPage.nextCursor})).figures[0];
  assert.deepEqual(pendingFigure.spec,figures.valid[1]);
  const removeFigure={schemaVersion:1,operationId:randomUUID(),resource:'reader_figures',operation:'delete',expectedVersion:revised.changed[0].version,
    target:{id:figureId},patch:{source_id:book}};
  const removed=await connector.write({command:removeFigure});
  assert.equal(removed.status,'ok');
  assert.deepEqual(await connector.write({command:removeFigure}),removed);
  await f.undo(alice.owner,removed.actionNo);
  assert.equal((await f.q('select id from public.reader_figures where user_id=$1',[alice.owner])).length,1);
  assert.equal((await content('reader_checks','create',0,{section_id:first.id,questions:[question()]})).status,'ok');
  await assert.rejects(content('reader_checks','create',0,{section_id:first.id,questions:[question({answer:'missing'})]}),/questions.*choice answers must match.*options/i);
  const plan=await content('reader_plans','create',0,{goal:'exam',ends_at:'2026-12-31T12:00:00Z',minutes:15,
    blocks:planBlocks(first.id),exam_id:alice.exam});
  const planId=plan.changed[0].id;
  const updatedPlan=await content('reader_plans','update',plan.changed[0].version,{goal:'skim',minutes:16},planId);
  assert.ok(updatedPlan.changed[0].version>plan.changed[0].version);
  assert.deepEqual((await read({what:'reader_book',id:book})).plans.map(({id,version,minutes})=>({id,version,minutes})),
    [{id:planId,version:updatedPlan.changed[0].version,minutes:16}]);
  await assert.rejects(content('reader_plans','update',updatedPlan.changed[0].version,{blocks:planBlocks(strangersSection.id)},planId),/sections must belong/i);

  const discovered=(await read({what:'reader_book',id:book})).plans.find(p=>p.id===planId);
  assert.deepEqual(discovered.blocks,[{id:'first',title:'Eigenvectors'}]);
  assert.equal((await content('reader_checks','create',0,{plan_id:discovered.id,block_id:discovered.blocks[0].id,
    questions:[question()]})).status,'ok');

  // All app actions appear as a typed request with the same stored passage.
  const askCommand=(text='Why this vector?')=>aliceBook('reader_turns','ask',0,{}, {...passage,question:text});
  const ask=(intent,command=askCommand())=>f.as(alice.owner,()=>f.value('select public.reader_handoff_ask($1::jsonb,$2) as value',[
    JSON.stringify(command),intent]));
  const exact=askCommand('Explain: why this vector?');
  const selection = 'An eigenvector stays on its line. '.repeat(24).trim();
  exact.patch.anchor = {exact: selection.slice(0, 500).trimEnd(), prefix: '', suffix: '', start: 0, end: selection.length};
  exact.patch.passage_text = selection;
  const askedAsQuestion=await ask('question',exact);
  assert.equal(await f.as(alice.owner, () => f.value('select passage_text as value from public.reader_turns where id=$1',
    [askedAsQuestion.changed[0].id])), selection);
  const ordinary=(await next()).event;
  assert.equal(await f.value('select extract(epoch from expires_at-connected_at)::int as value from public.reader_handoffs where id=$1',
    [handoff.id]),600,'listening lasts ten minutes from the first connection');
  assert.deepEqual([ordinary.id,ordinary.kind,ordinary.question,ordinary.version],
    [askedAsQuestion.changed[0].id,'question',exact.patch.question,askedAsQuestion.changed[0].version]);
  assert.deepEqual(await ask('question',exact),askedAsQuestion);
  assert.equal((await ask('explain',exact)).status,'conflict');
  await app('reader_turns','cancel',ordinary.version,{id:ordinary.id});
  const longQuestion='q'.repeat(4000);
  await ask('explain',askCommand(longQuestion));
  const explicit=(await next()).event;
  assert.deepEqual([explicit.kind,explicit.question],['explain',longQuestion]);
  await app('reader_turns','cancel',explicit.version,{id:explicit.id});
  for(const kind of ['question','explain','example','visualise','quiz']) {
    const asked=await ask(kind);
    const event=(await next()).event;
    assert.equal(event.kind,kind);
    assert.equal(event.id,asked.changed[0].id);
    assert.deepEqual(event.anchor,quote);
    await app('reader_turns','cancel',event.version,{id:event.id});
  }
  await app('reader_positions','set',initialPosition.changed[0].version,{}, {...passage,section_id:second.id});
  const moved=await next();
  assert.deepEqual(moved.event,{kind:'move',sectionId:second.id,layer:'original'});
  assert.equal(moved.expiresAt,listeningExpires,'moving sections must not restart the listening window');
  assert.equal((await sqlConnector(handoff.code,{operation:'next',cursor:moved.cursor})).event,null);
  const idleExpires=(await appHandoff({operation:'status',id:handoff.id})).expiresAt;
  await sqlConnector(handoff.code,{operation:'next',cursor:moved.cursor});
  assert.equal((await appHandoff({operation:'status',id:handoff.id})).expiresAt,idleExpires);

  // Scripted read-along: the signed-in app asks, the connector sees and claims
  // the exact turn, and the signed-in app can read its committed answer.
  const asked=await ask('visualise');
  const turnId=asked.changed[0].id;
  const pending=(await next(moved.cursor)).event;
  assert.deepEqual([pending.id,pending.version],[turnId,asked.changed[0].version]);
  const turnCommand=(operation,expectedVersion,patch={},id=turnId)=>({schemaVersion:1,
    resource:'reader_turns',operation,operationId:randomUUID(),expectedVersion,target:{id},patch});
  const claimCommand=turnCommand('claim',pending.version);
  let claimed;
  if (f.db.native) {
    const execute=async (client,command)=>{
      await client.query('set local role service_role');
      return (await client.query(connectSql,[alice.owner,aliceHash,handoff.code,command])).rows[0].value;
    };
    const firstDone=Promise.withResolvers(), release=Promise.withResolvers(), secondBackend=Promise.withResolvers();
    const firstClaim=f.db.transaction(async client=>{
      const response=await execute(client,claimCommand);
      firstDone.resolve(response);
      await release.promise;
      return response;
    });
    firstClaim.catch(firstDone.reject);
    claimed=await firstDone.promise;
    const secondClaim=f.db.transaction(async client=>{
      secondBackend.resolve(client.processID);
      return execute(client,turnCommand('claim',pending.version));
    });
    secondClaim.catch(secondBackend.reject);
    try {
      const pid=await secondBackend.promise;
      let waiting=false;
      for(let attempt=0;attempt<80&&!waiting;attempt++) {
        waiting=await f.value("select wait_event_type='Lock' as value from pg_stat_activity where pid=$1",[pid]);
        if(!waiting)await delay(15);
      }
      assert.equal(waiting,true,'the second backend must wait on the first transaction');
    } finally { release.resolve(); }
    assert.equal((await secondClaim).status,'conflict');
    await firstClaim;
  } else {
    claimed=await sqlConnector(handoff.code,claimCommand);
    assert.equal((await sqlConnector(handoff.code,turnCommand('claim',pending.version))).status,'conflict');
  }
  assert.equal(claimed.status,'claimed');
  assert.equal((await appHandoff({operation:'status',id:handoff.id})).expiresAt,listeningExpires,
    'claiming must not restart the listening window');
  assert.deepEqual(await sqlConnector(handoff.code,claimCommand),claimed);
  assert.equal((await sqlConnector(handoff.code,{...claimCommand,expectedVersion:claimed.version})).status,'conflict');
  const lease=claim=>({claimId:claim.claimId,generation:claim.generation});
  const toolWrite=command=>connector.write({command:{...command,patch:{...command.patch,handoff:handoff.code}}});
  const future=turnCommand('renew',claimed.version+1,lease(claimed));
  const recordedConflict=await toolWrite(future);
  assert.equal(recordedConflict.status,'conflict');
  assert.equal((await toolWrite({...future,expectedVersion:claimed.version})).status,'conflict');
  const renewed=await toolWrite(turnCommand('renew',claimed.version,lease(claimed)));
  assert.equal((await appHandoff({operation:'status',id:handoff.id})).expiresAt,listeningExpires,
    'renewing a claim must not restart the listening window');
  assert.equal(renewed.version,future.expectedVersion);
  const staleReply=turnCommand('reply',claimed.version,{...lease(renewed),answer:'A direction.',
    refs:[{kind:'page',page:1}]});
  assert.equal((await toolWrite(staleReply)).status,'conflict');
  assert.deepEqual(await toolWrite(future),recordedConflict);
  await f.q("update public.reader_connector_claims set expires_at=clock_timestamp()-interval '1 second' where turn_id=$1",[turnId]);
  await assert.rejects(toolWrite(turnCommand('renew',renewed.version,lease(renewed))),/expired or unavailable/);
  assert.equal((await next(moved.cursor)).event.version,renewed.version);
  const reclaimed=await toolWrite(turnCommand('claim',renewed.version));
  assert.equal(reclaimed.generation,claimed.generation+1);
  assert.notEqual(reclaimed.claimId,claimed.claimId);
  const replyData={...lease(reclaimed),
    answer:String.raw`The direction stays fixed: $Av=\lambda v$. Spectral deflation subtracts $\lambda v v^\top$.`,
    refs:[{kind:'page',page:2},{kind:'section',section_id:first.id}],figure:figures.valid[0],check:{questions:[question()]}};
  await assert.rejects(toolWrite(turnCommand('reply',reclaimed.version,{...replyData,...lease(renewed)})),/expired or unavailable/);
  await assert.rejects(toolWrite(turnCommand('reply',reclaimed.version,{...replyData,refs:[{kind:'page',page:11}]})),/page reference/i);
  await assert.rejects(toolWrite(turnCommand('reply',reclaimed.version,{...replyData,check:{questions:[]}})),/check/i);
  const replyCommand=turnCommand('reply',reclaimed.version,replyData);
  const answered=await toolWrite(replyCommand);
  assert.equal(answered.status,'answered');
  assert.equal((await appHandoff({operation:'status',id:handoff.id})).expiresAt,listeningExpires,
    'replying must not restart the listening window');
  assert.deepEqual(await toolWrite(replyCommand),answered);
  const appRead=(owner)=>f.as(owner,()=>f.q(`select id,section_id,layer,anchor,question,state,answer,answer_refs,figure_id,check_id,version
    from public.reader_turns where source_id=$1 and section_id=$2 and id=$3`,[book,first.id,turnId]));
  const [visible]=await appRead(alice.owner);
  assert.deepEqual([visible.id,visible.answer,visible.answer_refs,visible.state],[turnId,replyData.answer,replyData.refs,'answered']);
  assert.ok(visible.figure_id&&visible.check_id);
  assert.deepEqual(await appRead(bob.owner),[]);
  assert.deepEqual(await f.q('select source,tool,summary from public.actions where no=$1',[answered.actionNo]),
    [{source:'claude',tool:'study',summary:'reader_turns reply'}]);
  assert.deepEqual((await f.q('select table_name from public.action_changes where action_no=$1 order by seq',[answered.actionNo])).map(r=>r.table_name),
    ['reader_figures','reader_checks','reader_turns']);

  const replySearch = [
    ['spectral deflation', 'Spectral deflation'],
    [String.raw`\lambda vv^{\top}`, String.raw`\lambda v v^\top`],
  ];
  const search = (owner, term, scope = null) => f.as(owner, () => f.q(`select hit_id, book_id, section_id, layer, kind, quote
    from public.reader_search($1,$2,0,31)`, [term, scope]));
  const assertReplySearch = async visible => {
    for (const [term, expectedQuote] of replySearch) {
      assert.deepEqual(await search(alice.owner, term), visible ? [{
        hit_id: turnId, book_id: book, section_id: first.id, layer: 'original', kind: 'answer', quote: expectedQuote,
      }] : [], term);
    }
  };
  await assertReplySearch(true);
  for (const [term] of replySearch) {
    assert.deepEqual(await search(bob.owner, term), [], term);
    assert.deepEqual(await search(bob.owner, term, book), [], term);
  }
  const undone=await f.undo(alice.owner,answered.actionNo);
  assert.equal((await appRead(alice.owner))[0].state,'claimed');
  await assertReplySearch(false);
  await f.undo(alice.owner,undone.as);
  assert.equal((await appRead(alice.owner))[0].answer,replyData.answer);
  await assertReplySearch(true);

  await f.q("update public.reader_handoffs set expires_at=clock_timestamp()-interval '1 second' where id=$1",[handoff.id]);
  await assert.rejects(sqlConnector(handoff.code,{operation:'next'}),{code:'42501'});
  await assert.rejects(toolWrite({...replyCommand,operationId:randomUUID()}),/unavailable/);
  const ended=await appHandoff({operation:'stop',id:handoff.id,operationId:randomUUID()});
  assert.equal(ended.state,'stopped');
  await assert.rejects(sqlConnector(handoff.code,{operation:'next'}),{code:'42501'});
  const fresh=await appHandoff({...start,operationId:randomUUID()});
  await f.q("update public.reader_handoffs set expires_at=clock_timestamp()-interval '1 second' where id=$1",[fresh.id]);
  await assert.rejects(sqlConnector(fresh.code,{operation:'next'}),{code:'42501'});
  const rotating=await appHandoff({...start,operationId:randomUUID()});
  const newSecret=randomUUID().replaceAll('-','')+'1'.repeat(16);
  const rotateSql='update public.settings set connector_secret=$2 where user_id=$1';
  if (f.db.native) {
    // Force the connector to wait on the source while an ordinary deletion or
    // rotation still has work to do in the other transaction.
    const raceSource=async (sourceId, mutate, code, turn)=>{
      const locked=Promise.withResolvers(), release=Promise.withResolvers(), claimant=Promise.withResolvers();
      const writer=f.db.transaction(async client=>{
        await client.query('select id from public.sources where user_id=$1 and id=$2 for update',[alice.owner,sourceId]);
        locked.resolve();
        await release.promise;
        await mutate(client);
      });
      writer.catch(locked.reject);
      await locked.promise;
      const pending=f.db.transaction(async client=>{
        await client.query('set local role service_role');
        claimant.resolve(client.processID);
        return client.query(connectSql,[alice.owner,aliceHash,code,turnCommand('claim',turn.version,{},turn.id)]);
      }).then(()=>null,error=>{claimant.reject(error);return error.code;});
      try {
        const pid=await claimant.promise;
        let blocked=false;
        for (let attempt=0;attempt<200&&!blocked;attempt++) {
          blocked=await f.value('select cardinality(pg_blocking_pids($1))>0 as value',[pid]);
          if (!blocked) await delay(20);
        }
        assert.equal(blocked,true,'the source transaction must block the claim');
      } finally {release.resolve();}
      const [,rejection]=await Promise.all([writer,pending]);
      assert.equal(rejection,'42501');
    };
    const otherSection=await f.value('select id as value from public.reader_sections where user_id=$1 and source_id=$2',[alice.owner,otherBook]);
    const otherTurn=await f.call(alice.owner,readerCommand('reader_turns','ask',otherBook,0,{}, {
      ...passage,section_id:otherSection,question:'Can you still read this?',
    }));
    const otherGrant=await appHandoff({...start,sourceId:otherBook,operationId:randomUUID()});
    await raceSource(otherBook,async client=>{
      await client.query('delete from public.sources where user_id=$1 and id=$2',[alice.owner,otherBook]);
      await client.query('update public.settings set connector_last_seen_at=now() where user_id=$1',[alice.owner]);
    },otherGrant.code,otherTurn.changed[0]);
    const rotationTurn=(await ask('question')).changed[0];
    await raceSource(book,client=>client.query(rotateSql,[alice.owner,newSecret]),rotating.code,rotationTurn);
    assert.equal(await f.value('select state as value from public.reader_turns where id=$1',[rotationTurn.id]),'waiting');
    assert.equal(await f.value('select count(*)::int as value from public.reader_connector_claims where turn_id=$1',[rotationTurn.id]),0);
  } else {
    await f.q(rotateSql,[alice.owner,newSecret]);
  }
  assert.equal((await appHandoff({operation:'status',id:rotating.id})).state,'stopped');
  await assert.rejects(read({what:'reader_books'}),/unavailable/i);
  await assert.rejects(service(()=>f.value('select public.reader_connector_access($1,$2) as value',[alice.owner,aliceHash])),{code:'42501'});
  await assert.rejects(sqlConnector(rotating.code,{operation:'next'}),{code:'42501'});
  await assert.rejects(sqlConnector(rotating.code,{operation:'next'},alice.owner,hash(await secret(alice.owner))),{code:'42501'});
  console.log('PASS reader grants, owner checks, limits, all reads and edits, expiry, and scripted read-along with search, undo and redo');
  if(f.db.native)console.log('PASS independent PostgreSQL races for claims, deletion and credential rotation');
} finally {await f.db.close();}
