process.on('uncaughtException',error=>{console.error(error.message);if(error.where)console.error(error.where);process.exit(1);});
// Differential test of the claim "Replaces function: save_progress ... same behaviour": until settings.atlas_migrated_at is set, the Atlas
// version must behave exactly like the previous one. Two disposable databases, one with every migration before Atlas v3 and one with all of them,
// receive the same legacy payloads under every flag combination; each result, error text and written row is compared.
import {tsImport} from 'tsx/esm/api';
import assert from 'node:assert/strict';
import {readdir,readFile} from 'node:fs/promises';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const {pairFingerprint,legacyFingerprint,fingerprint:strongFingerprint}=await tsImport('../../../supabase/functions/_shared/adaptive/items.ts',import.meta.url);
const stage210301=await tsImport('../../fixtures/bug2109-210301/items.ts',import.meta.url);
const itemCases=JSON.parse(await readFile(new URL('../../fixtures/bug1812-item-fingerprints.json',import.meta.url),'utf8'));
const owner='11111111-1111-1111-1111-111111111111',U=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [subject,project,cp,sess,cA,cB,otherSubject,cOther]=[1,2,3,4,5,6,7,8].map(U);
const dir=new URL('../../../supabase/migrations/',import.meta.url),all=(await readdir(dir)).filter(n=>n.endsWith('.sql')&&!n.includes('_storage')).sort();
async function build(names){
 const db=new PGlite(),q=async(s,a=[])=>(await db.query(s,a)).rows;
 await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema extensions; create table auth.users(id uuid primary key)");
 await db.exec(oauthProviderSchemaSql);
 await db.exec("create function auth.uid() returns uuid language sql as $a$ select nullif(current_setting('test.uid',true),'')::uuid $a$");
 await db.exec("create function extensions.gen_random_bytes(n int) returns bytea language sql as $b$select decode(repeat('00',n),'hex')$b$;grant usage on schema auth to authenticated,service_role;grant execute on function auth.uid() to authenticated");
 for(const n of names)try{await db.exec(await readFile(new URL(n,dir),'utf8'));}catch(e){throw Error(n+': '+e.message);}
 await q('insert into auth.users(id) values($1)',[owner]);
 await q("insert into public.settings(user_id,connector_secret) values($1,$2)",[owner,'a'.repeat(48)]);
 await q("insert into public.subjects(id,user_id,name,glyph,hue) values($1,$2,'Math','M','cyan'),($3,$2,'Other','O','cyan')",[subject,owner,otherSubject]);
 await q("insert into public.projects(id,user_id,subject_id,slug,title,goal) values($1,$2,$3,'topo','T','G')",[project,owner,subject]);
 // 'shared' exists in two subjects: the project's own subject must win
 await q("insert into public.concepts(id,user_id,subject_id,slug,name) values($1,$2,$3,'compactness','Compactness'),($4,$2,$3,'shared','Shared'),($5,$2,$6,'shared','Shared elsewhere')",[cA,owner,subject,cB,cOther,otherSubject]);
 await q("insert into public.checkpoints(id,user_id,project_id,code,position,title,objective,criterion,steps) values($1,$2,$3,'CP1',1,'T','O','C','[\"a\",\"b\",\"c\"]')",[cp,owner,project]);
 await q('insert into public.checkpoint_concepts(user_id,checkpoint_id,concept_id) values($1,$2,$3)',[owner,cp,cA]);
 await q("insert into public.sessions(id,user_id,project_id,number,goal,style,checkpoint_id) values($1,$2,$3,1,'g','s',$4)",[sess,owner,project,cp]);
 return {db,q};
}
const itemMigration='20261218022530_bug1812_item_fingerprints.sql';
const identityMigration='20261218031239_n239_item_identity.sql';
const nestedMigration='20261223210301_n239_hardening.sql';
const typedMigration='20261223210302_atlas_attempt_identity.sql';
const hardeningMigration='20261223210901_bug2109_item_identities.sql';
const progressMigration='20261223210902_bug2109_progress_admission.sql';
const before=all.filter(n=>n<'20261218'),A=await build(before),B=await build(all.filter(n=>n!==itemMigration&&n!==identityMigration&&n!==nestedMigration&&n!==typedMigration&&n!==hardeningMigration&&n!==progressMigration));
const call=async({q},payload)=>{await q('begin');try{const r=(await q('select public.save_progress($1,$2,$3,$4::jsonb) r',[owner,project,sess,JSON.stringify(payload)]))[0].r;
 const state={r,events:await q("select kind,body,outcome,hint_level from public.session_events order by id"),
  evidence:await q("select e.level,e.role,e.outcome,e.hint_level,e.novelty,e.kind,e.origin,e.confidence,c.slug,c.subject_id=$1 own_subject from public.evidence e left join public.concepts c on c.id=e.concept_id order by e.id",[subject]),
  items:await q('select count(*)::int n from public.items'),cps:await q('select status,current_step,recheck_level,needs_revisit from public.checkpoints'),
  misc:await q('select label,times,resolved_at is not null resolved from public.misconceptions order by label'),session:await q('select resume_step,resume_question from public.sessions')};
 return {ok:state};}catch(e){return {error:e.message};}finally{await q('rollback');}};
const setFlags=async(flags)=>{for(const {q} of [A,B])await q('update public.settings set flags=$1::jsonb',[JSON.stringify(flags)]);};
const ev=(over={})=>({kind:'attempt',text:'tried it',outcome:'demonstrated',...over});
const saveItemEvents=({q},events,fields={})=>q('select public.save_progress($1,$2,$3,$4::jsonb)',[
 owner,project,sess,JSON.stringify({...fields,events}),
]);
const savePrompts=async (db,prompts,keyFor)=>{
 for(let index=0;index<prompts.length;index+=10){
  await saveItemEvents(db,prompts.slice(index,index+10).map(item=>ev({item,fp:keyFor(item)})));
 }
};
const itemHistory=async({q})=>({
 items:(await q('select * from public.items order by id')).map(row=>({identity_fingerprint:null,...row})),
 evidence:await q('select * from public.evidence order by id'),
});

// Use the deployed RPC to seed the legacy item and evidence for each case before installing BUG1812.
const [closedPrompt,openPrompt]=['Is zero in [0,1]?','Is zero in (0,1)?'];
const originalKey='e-lmljmr';
const basePrompts=itemCases.map(({groups})=>groups[0][0]);
await setFlags({recheck_v2:true,items:true});
for(const db of [A,B]) await savePrompts(db,[...basePrompts,openPrompt],legacyFingerprint);
const legacyHistory=await itemHistory(B);
const seeded=new Map(legacyHistory.items.map(row=>[row.fingerprint,row]));
const originalAttempts=legacyHistory.evidence.filter(e=>[closedPrompt,openPrompt].includes(e.ctx.item));
assert.equal(seeded.size,itemCases.length,'each shared case has its own legacy item');
assert.deepEqual(originalAttempts.map(e=>e.item_id),[seeded.get(originalKey).id,seeded.get(originalKey).id],
 'the pre-migration RPC reproduces the conflated item in issue #1812');
await B.db.exec(await readFile(new URL(itemMigration,dir),'utf8'));
await B.db.exec(await readFile(new URL(identityMigration,dir),'utf8'));
await B.db.exec(await readFile(new URL(nestedMigration,dir),'utf8'));
// Keep the actual 210301 JavaScript and SQL stage observable before the
// typed writer is replaced. These are canonical keys, not storage slots.
for(const text of ['Is zero in [f(0),g(1)]?','Is zero in (f(0),g(1))?',
 'Is zero in [f(0),g(1))?','Is zero in (f(0),g(1)]?',
 'Find the determinant of [[62804,2],[17,26180]]']){
 const [{fp}]=await B.q('select public.n239_item_identity($1) fp',[text]);
 assert.match(fp,/^v4-[a-f0-9]{36}$/);
 assert.equal(fp,await stage210301.fingerprint(text),'historical 210301 JS and SQL agree for '+text);
}
await B.db.exec(await readFile(new URL(typedMigration,dir),'utf8'));
assert.deepEqual(await itemHistory(B),legacyHistory,'applying the migration preserves the full item and evidence history');

const events=[];
for(const kind of ['pretest','attempt','hint','explanation','evidence','recheck','note'])
 for(const outcome of [undefined,'demonstrated','partial','failed'])
  for(const extra of [{},{recall:true},{level:'transfer'},{concept:'compactness'},{concept:'shared'},{concept:'nonexistent'},{hint_level:2},{role:'secondary'},{novelty:'familiar'},{item:'Prove [0,1] is compact',fp:'1f-abc123'},{recall:true,concept:'compactness',hint_level:3},{checkpoint:'CP1'},{checkpoint:'CP9'},{concepts:['compactness']}])
   events.push(ev({kind,...(outcome?{outcome}:{outcome:undefined}),...extra}));
const shapes=[{},{step:2},{step:9},{step:'2'},{events:'x'},{events:{}},{events:['attempt']},{events:[null]},{events:[1]},{events:[]},{nope:1},{misconception:'sign error'},{misconception:''},{resolved:'sign error'},{next_question:'what next?'},{next_question:'x'.repeat(301)},
 {events:Array.from({length:11},()=>ev())},{events:[ev({text:''})]},{events:[ev({kind:'bogus'})]},{events:[ev({level:'bogus'})]},{events:[ev({role:'bogus'})]},{events:[ev({recall:'yes'})]},{events:[ev({concept:''})]},{step:2,events:[ev(),ev({kind:'evidence'})],misconception:'m',next_question:'q'},
 {events:[ev({kind:'evidence',outcome:'demonstrated'}),ev({kind:'recheck',outcome:'partial'})]}];
const cases=[...shapes,...events.map(e=>({events:[e]})),...[0,7,13,41,97,150,200].map(i=>({events:[events[i],events[(i*7+3)%events.length],events[(i*11+5)%events.length]],step:1+i%3}))];
async function compareLegacy(label){
let compared=0;const differences=[];
for(const flags of [{},{recheck_v2:true},{recheck_v2:true,items:true},{items:true}]){
 await setFlags(flags);
 for(const payload of cases){
  const a=await call(A,payload),b=await call(B,payload);compared++;
  try{assert.deepEqual(b,a);}catch{differences.push({flags,payload:JSON.stringify(payload).slice(0,160),main:JSON.stringify(a).slice(0,200),atlas:JSON.stringify(b).slice(0,200)});}
 }
}
console.log(label,'compared',compared,'legacy cases;',differences.length,'differ');
assert.deepEqual(differences,[],'the Atlas save_progress must equal the previous one before cutover: '+JSON.stringify(differences.slice(0,3),null,1));
 return compared;
}
const compared=await compareLegacy('historical N239');
// The one intended difference before cutover: a structured attempt is refused, never silently dropped.
await setFlags({});
const structured={events:[ev({attempt:{kind:'practice',stages:[{stage:'E',result:'ok',tags:[{concept:'compactness',facet:'use',role:'target'}]}]}})]};
assert.deepEqual(await call(B,structured),{error:'Atlas v2 not migrated'});
assert.equal(Object.keys((await call(A,structured)).ok??{}).length>0,true,'the previous function ignored the unknown key');
// `concepts[]` on an explanation is ignored before cutover in both
for(const c of [A,B])assert.ok((await call(c,{events:[{kind:'explanation',text:'Compactness explained',concepts:['compactness']}]})).ok);
console.log('PASS save_progress before cutover equals the previous function on '+compared+' legacy payloads (only a structured attempt is refused)');

// Replay the same cases as the production handler test, with current and legacy connector payloads.
await setFlags({recheck_v2:true,items:true});
const [{id:lastLegacyEvent}]=await B.q('select max(id) id from public.session_events');
const otherOwner=U(9);
const vectorKey='10-1ojqslv';
const vectorPrompt=itemCases.find(c=>c.baseKey===vectorKey).groups[0][1];
let foreignItem;
for(const db of [A,B]){
 await db.q('insert into auth.users(id) values($1)',[otherOwner]);
 const [item]=await db.q(`
 insert into public.items(user_id,origin,text,fingerprint) values($1,'tutor_generated',$2,$3) returning *
`,[otherOwner,vectorPrompt,vectorKey]);
 if(db===B)foreignItem=item;
}
const beforeHistoricalReplay=await itemHistory(B);
// Keep the foreign seed in its own transaction: an audited action has one owner.
// Isolate only the owner replay so both databases keep comparable seed histories.
await B.q('begin');

for(const [caseIndex,{name,groups,legacy,legacyGroup,baseKey,shapes}] of itemCases.entries()){
 const prompts=groups.flat();
 const key=legacyFingerprint(prompts[0]);
 if(baseKey) assert.equal(key,baseKey,name);
 assert.ok(prompts.every(prompt=>legacyFingerprint(prompt)===key),name+' shares one base key');

 const compatibilityWriters=caseIndex%2===0 ? [pairFingerprint,legacyFingerprint] : [legacyFingerprint,pairFingerprint];
 for(const writer of compatibilityWriters) await savePrompts(B,prompts,writer);
 const evidence=await B.q(`
  select e.ctx->>'item' prompt,e.ctx->>'fp' fp,i.id,i.user_id,i.fingerprint,
   public.lemma_item_delimiter_shape(e.ctx->>'item') shape
  from public.evidence e join public.items i on i.id=e.item_id
  where e.user_id=$1 and e.session_event_id>$2 and e.ctx->>'item'=any($3::text[])
 `,[owner,lastLegacyEvent,prompts]);

 const ids=groups.map((group,groupIndex)=>{
  const useLegacy=legacy||legacyGroup===groupIndex;
  const [first]=evidence.filter(row=>row.prompt===group[0]);
  assert.ok(first,name+' has evidence for '+group[0]);
  for(const prompt of group){
   const attempts=evidence.filter(row=>row.prompt===prompt);
   assert.equal(attempts.length,2,name+' saves both writer versions for '+prompt);
   for(const attempt of attempts){
    assert.equal(attempt.id,first.id,name+' uses the same item for '+prompt);
    assert.equal(attempt.user_id,owner,name+' links to the correct owner');
    assert.equal(attempt.fp,attempt.fingerprint,name+' records the stored fingerprint in evidence');
    assert.equal(attempt.shape===null,useLegacy,name+' classifies '+prompt);
    if(shapes) assert.equal(attempt.shape,shapes[groupIndex],name+' records the written shape of '+prompt);
   }
  }
  if(groupIndex===0) assert.equal(first.id,seeded.get(key).id,name+' reuses the pre-migration item');
  if(legacy) assert.equal(first.fingerprint,key,name+' preserves the original fingerprint');
  return first.id;
 });
 assert.equal(new Set(ids).size,groups.length,name+' keeps the expected item identities distinct');
}
assert.deepEqual(await B.q('select * from public.items where user_id=$1',[otherOwner]),[foreignItem]);

const allWrites=async()=>({
 ...await itemHistory(B),
 events:await B.q('select * from public.session_events order by id'),
 checkpoint:await B.q('select current_step from public.checkpoints where id=$1',[cp]),
});
const beforeRejectedSave=await allWrites();
const rolledBackItem='Is zero in [0,10)?';
await B.q('savepoint rejected_item');
await assert.rejects(saveItemEvents(B,[ev({item:rolledBackItem,fp:pairFingerprint(rolledBackItem)}),ev({kind:'bogus'})],{step:2}),/Invalid event kind/);
await B.q('rollback to savepoint rejected_item');
assert.deepEqual(await allWrites(),beforeRejectedSave,'a later invalid event rolls back the item and linked writes');
console.log('PASS BUG1812 shared item fingerprints across '+itemCases.length+' cases, including migration history, mixed writers, owner isolation, and rollback');

// Keep the historical assertions above, then exercise the deployed replacement
// against the exact same generic matrix, with comparable initial histories.
await B.q('rollback');
assert.deepEqual(await itemHistory(B),beforeHistoricalReplay,'the historical replay leaves its seed history unchanged');
const exactPrompt='Prove that $f$ is continuous.';
for(const db of [A,B]) await savePrompts(db,[exactPrompt],legacyFingerprint);
const beforeHardening=await itemHistory(B);
await B.db.exec(await readFile(new URL(hardeningMigration,dir),'utf8'));
assert.deepEqual(await itemHistory(B),beforeHardening,'hardening does not rewrite existing item/evidence rows');
await B.db.exec(await readFile(new URL(progressMigration,dir),'utf8'));
assert.deepEqual(await itemHistory(B),beforeHardening,'admission does not rewrite existing item/evidence rows');
await compareLegacy('BUG2109 deployed replacement');
await setFlags({});
assert.deepEqual(await call(B,structured),{error:'Atlas v2 not migrated'});
for(const db of [A,B]) assert.ok((await call(db,{events:[{kind:'explanation',text:'Compactness explained',concepts:['compactness']}]})).ok);
await setFlags({recheck_v2:true,items:true});

// The current MCP writer carries both keys. SQL independently checks the digest,
// preserving exact old identities without accepting a 32-bit/case-folded alias.
for(const {groups} of itemCases){
 for(const prompt of groups.flat()){
  const [{fp}]=await B.q('select public.n239_item_identity($1) fp',[prompt]);
  assert.equal(fp,await strongFingerprint(prompt),'JS/SQL strong identity: '+prompt);
 }
}
const casePrompt='Prove that $F$ is continuous.';
await savePrompts(B,[exactPrompt],legacyFingerprint);
const [{id:originalId}]=await B.q('select id from public.items where user_id=$1 and fingerprint=$2',[owner,legacyFingerprint(exactPrompt)]);
const currentEvent=async item=>ev({item,fp:pairFingerprint(item),item_identity:await strongFingerprint(item)});
const [{last}]=await B.q('select max(session_event_id) last from public.evidence');
for(const prompt of [exactPrompt,casePrompt,exactPrompt.replace('that ','that  '),casePrompt]){
 await saveItemEvents(B,[await currentEvent(prompt)]);
}
const identityEvidence=await B.q('select item_id from public.evidence where user_id=$1 and session_event_id>$2 order by session_event_id',[owner,last]);
assert.equal(identityEvidence[0].item_id,originalId,'a verified old item keeps its identity');
assert.equal(identityEvidence[2].item_id,originalId,'a whitespace retry keeps that identity');
assert.notEqual(identityEvidence[1].item_id,originalId,'a case-folded legacy key cannot alias a different question');
assert.equal(identityEvidence[1].item_id,identityEvidence[3].item_id,'a current retry reuses its own strong identity');
await savePrompts(B,[casePrompt],legacyFingerprint);
const [{item_id:oldWriterId}]=await B.q('select item_id from public.evidence where user_id=$1 order by session_event_id desc limit 1',[owner]);
assert.equal(oldWriterId,identityEvidence[1].item_id,'the old writer can find a current strong identity');
const beforeBadIdentity=await allWrites();
await assert.rejects(saveItemEvents(B,[{...await currentEvent(casePrompt),item_identity:await strongFingerprint(exactPrompt)}]),/Item identity does not match/);
assert.deepEqual(await allWrites(),beforeBadIdentity,'a forged or mismatched digest rolls back all writes');
console.log('PASS N239 strong identity parity, exact legacy reuse, case separation, mixed writers, and digest validation');

for(const pair of [
 [String.raw`Prove $A \leftarrow B$.`,String.raw`Prove $A \rightarrow B$.`],
 [String.raw`Evaluate \quadruple x.`, 'Evaluate ruple x.'],
]){
 const keys=[];
 for(const prompt of pair){
  const [{fp}]=await B.q('select public.n239_item_identity($1) fp',[prompt]);
  assert.equal(fp,await strongFingerprint(prompt),'JS/SQL TeX operator identity');
  keys.push(fp);
  await saveItemEvents(B,[await currentEvent(prompt)]);
 }
 assert.notEqual(keys[0],keys[1],'layout commands cannot erase a mathematical operator prefix');
 const rows=await B.q('select item_id from public.evidence where user_id=$1 order by session_event_id desc limit 2',[owner]);
 assert.notEqual(rows[0].item_id,rows[1].item_id,'different TeX operators retain their own attempt history');
}
console.log('PASS N239 TeX command boundaries through SQL item/evidence identity');

// Exercise the current payload through the same deployed RPC, alongside both
// prior wire versions. Mathematical case/punctuation stay conservative; the
// explicit written-pair shapes and vector override still have one shared rule.
const intervalIds=[];
for(const form of ['[0,1]','(0,1)','[0,1)','(0,1]']){
 const plain='Is zero in '+form+'?';
 const layout=String.raw`Is zero in $\left${form[0]} 0,\,1\right${form.at(-1)}$?`;
 for(const event of [await currentEvent(plain),await currentEvent(layout),ev({item:plain,fp:legacyFingerprint(plain)}),ev({item:plain,fp:pairFingerprint(plain)})]){
  await saveItemEvents(B,[event]);
 }
 const ids=(await B.q('select item_id from public.evidence where user_id=$1 order by session_event_id desc limit 4',[owner])).map(row=>row.item_id);
 assert.equal(new Set(ids).size,1,'current/legacy/pair writers reuse the same written interval '+form);
 intervalIds.push(ids[0]);
}
assert.equal(new Set(intervalIds).size,4,'the current writer keeps all four written interval shapes distinct');
assert.equal(intervalIds[0],seeded.get(originalKey).id,'the original closed interval retains its pre-migration identity');
const vectorIds=[];
for(const prompt of ['Find the magnitude of the vector [3,4].','Find the magnitude of the vector (3,4).']){
 await saveItemEvents(B,[await currentEvent(prompt)]);
 vectorIds.push((await B.q('select item_id from public.evidence where user_id=$1 order by session_event_id desc limit 1',[owner]))[0].item_id);
}
assert.equal(vectorIds[0],vectorIds[1],'the current writer retains the prompt-wide vector override');
assert.equal(vectorIds[0],seeded.get(vectorKey).id,'the vector override reuses the seeded item');
console.log('PASS current N239 payload with all written pair shapes, vector override, mixed writers, and seeded IDs');
