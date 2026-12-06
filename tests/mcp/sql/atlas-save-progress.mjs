process.on('uncaughtException',error=>{console.error(error.message);if(error.where)console.error(error.where);process.exit(1);});
// Differential test of the claim "Replaces function: save_progress ... same behaviour": until settings.atlas_migrated_at is set, the Atlas
// version must behave exactly like the previous one. Two disposable databases, one with every migration before Atlas v3 and one with all of them,
// receive the same legacy payloads under every flag combination; each result, error text and written row is compared.
import {tsImport} from 'tsx/esm/api';
import assert from 'node:assert/strict';
import {readdir,readFile} from 'node:fs/promises';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const {fingerprint,legacyFingerprint}=await tsImport('../../../supabase/functions/_shared/adaptive/items.ts',import.meta.url);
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
const before=all.filter(n=>n<'20261218'),A=await build(before),B=await build(all.filter(n=>n!==itemMigration));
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
const forms=['[0,1]','(0,1)','[0,1)','(0,1]'];
const scaled=forms.map(interval=>'Is zero in 2'+interval+'?');
const grouped=forms.map(interval=>'Is zero in ${2}'+interval+'$?');
const tex=forms.map(interval=>String.raw`Is $0\text{ in the interval }${interval}$?`);
const written=['Is zero in (0, positive infinity)?','Is zero in [0, positive infinity)?'];
const writtenLegacy=legacyFingerprint(written[0]);
const vectors=['Find the magnitude of the vector [3,4].','Find the magnitude of the vector (3,4).'];
const vectorLegacy='10-1ojqslv';
const graph=['[3,4]','(3,4)'].map(vertex=>`Is ${vertex} connected to [1,2] in the grid graph?`);
const namedFunction=['[0,1]','(0,1)'].map(args=>`Evaluate the function interval${args}.`);
const indexedSet=['[0,1]','(0,1)'].map(index=>`Given the matrix A of sets, is 0 ∈ A${index}?`);
const indexedSetAfter=['[0,1]','(0,1)'].map(index=>`Is 0 ∈ A${index} if A is a matrix of sets?`);
const editorialTask=['[give reasons, please]','(give reasons, please)'].map(pair=>`Compare the intervals [0,1] ${pair}.`);
const compactVector=['[3,4]','(3,4)'].map(pair=>`Is ${pair} a compact representation of the vector from the origin?`);
const firstCoordinate=['[3,4]','(3,4)'].map(pair=>`Does ${pair} contain 3 as its first coordinate?`);
const wrappedUnion='Is zero in ((2,3) ∪ [0,1])?';
const declaredLists=['Given two coordinate lists, find [0,1] ∩ [1,2].',
 'Given two coordinate lists, find (0,1) ∩ [1,2].','Given two coordinate lists find [0,1] ∩ [1,2].'];
const listResult=['[0,1]','(0,1)'].map(pair=>`Find ${pair} ∩ [1,2] as lists.`);
const listDirective=['Treat both pairs as lists. Find [3,4] ∩ [1,2].',
 'Treat both pairs as lists. Find (3,4) ∩ [1,2].','Treat both pairs as lists find [3,4] ∩ [1,2].'];
const distance='Evaluate distance(x,y).';
const matrix='Find the value in $A[0,1]$.';
const greek='Evaluate ΟΣ(x,y).';
const mixedWriters='Evaluate slope(a,b).';
const heading='Exercise 5: Evaluate $f(2)$.';
const multipartHeading='Exercise 5, part B: Evaluate $f(2)$.';
const optionalHeading='Exercise 5, part B (optional): Evaluate $f(2)$.';
const instruction='Calculate x. Show your work, please.';
const itemHistory=async({q})=>({
 items:await q('select * from public.items order by id'),
 evidence:await q('select * from public.evidence order by id'),
});

// Save through the deployed version before applying BUG1812 to the second database.
await setFlags({recheck_v2:true,items:true});
for(const db of [A,B]){
 await saveItemEvents(db,[
  ev({item:scaled[0],fp:'g-p1sus9'}),ev({item:scaled[1],fp:'g-p1sus9'}),
  ev({item:written[0],fp:writtenLegacy}),ev({item:vectors[0],fp:vectorLegacy}),
  ev({item:distance,fp:'l-1mfpnn6'}),ev({item:matrix,fp:'n-15k56hn'}),
  ev({item:graph[0],fp:'15-192pwfl'}),ev({item:namedFunction[0],fp:legacyFingerprint(namedFunction[0])}),
  ev({item:indexedSet[0],fp:legacyFingerprint(indexedSet[0])}),
  ev({item:indexedSetAfter[0],fp:legacyFingerprint(indexedSetAfter[0])}),
 ]);
 await saveItemEvents(db,[
  ev({item:greek,fp:legacyFingerprint(greek)}),ev({item:heading,fp:'n-eobo63'}),
  ev({item:multipartHeading,fp:'u-z88jqy'}),ev({item:optionalHeading,fp:'13-3twqrw'}),
  ev({item:instruction,fp:'x-g3awf2'}),ev({item:editorialTask[0],fp:'19-yb07hk'}),
  ev({item:compactVector[0],fp:'1p-gf86f5'}),ev({item:firstCoordinate[0],fp:'16-yjnxte'}),
  ev({item:wrappedUnion,fp:'k-4sie2e'}),ev({item:declaredLists[0],fp:'15-2p6c4v'}),
 ]);
 await saveItemEvents(db,[
  ev({item:listResult[0],fp:legacyFingerprint(listResult[0])}),ev({item:listDirective[0],fp:'14-yrc4eo'}),
 ]);
}
const legacyHistory=await itemHistory(B);
const seeded=new Map(legacyHistory.items.map(row=>[row.text,row.id]));
assert.deepEqual(legacyHistory.evidence.slice(0,2).map(e=>e.item_id),[seeded.get(scaled[0]),seeded.get(scaled[0])]);
await B.db.exec(await readFile(new URL(itemMigration,dir),'utf8'));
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
let compared=0;const differences=[];
for(const flags of [{},{recheck_v2:true},{recheck_v2:true,items:true},{items:true}]){
 await setFlags(flags);
 for(const payload of cases){
  const a=await call(A,payload),b=await call(B,payload);compared++;
  try{assert.deepEqual(b,a);}catch{differences.push({flags,payload:JSON.stringify(payload).slice(0,160),main:JSON.stringify(a).slice(0,200),atlas:JSON.stringify(b).slice(0,200)});}
 }
}
console.log('compared',compared,'legacy cases;',differences.length,'differ');
assert.deepEqual(differences,[],'the Atlas save_progress must equal the previous one before cutover: '+JSON.stringify(differences.slice(0,3),null,1));
// The one intended difference before cutover: a structured attempt is refused, never silently dropped.
await setFlags({});
const structured={events:[ev({attempt:{kind:'practice',stages:[{stage:'E',result:'ok',tags:[{concept:'compactness',facet:'use',role:'target'}]}]}})]};
assert.deepEqual(await call(B,structured),{error:'Atlas v2 not migrated'});
assert.equal(Object.keys((await call(A,structured)).ok??{}).length>0,true,'the previous function ignored the unknown key');
// `concepts[]` on an explanation is ignored before cutover in both
for(const c of [A,B])assert.ok((await call(c,{events:[{kind:'explanation',text:'Compactness explained',concepts:['compactness']}]})).ok);
console.log('PASS save_progress before cutover equals the previous function on '+compared+' legacy payloads (only a structured attempt is refused)');

// BUG1812: the stored evidence follows the production fingerprint across separate saves.
await setFlags({recheck_v2:true,items:true});
const saveItems=items=>saveItemEvents(B,items.map(item=>ev({item,fp:fingerprint(item)})));
const itemIds=async items=>(await B.q(`
 select distinct item_id from public.evidence where user_id=$1 and ctx->>'item'=any($2::text[]) order by item_id
`,[owner,items])).map(row=>row.item_id);
const otherOwner=U(9);
await B.q('insert into auth.users(id) values($1)',[otherOwner]);
const foreignItem=(await B.q(`
 insert into public.items(user_id,origin,text,fingerprint) values($1,'tutor_generated',$2,$3) returning *
`,[otherOwner,vectors[1],vectorLegacy]))[0];

await saveItems(written);
await saveItemEvents(B,written.map(item=>ev({item,fp:writtenLegacy})));
await saveItems(vectors);
assert.deepEqual({writtenIds:(await itemIds(written)).length,vectorIds:await itemIds(vectors)},
 {writtenIds:2,vectorIds:[seeded.get(vectors[0])]},
 'Written endpoints split interval evidence, while both vector spellings reuse the seeded item');
assert.deepEqual(await itemIds([written[0]]),[seeded.get(written[0])]);
assert.deepEqual(await B.q('select * from public.items where user_id=$1',[otherOwner]),[foreignItem]);
const writtenLayout=['Is zero in "[0, positive infinity)"?','Is zero in `[0, positive infinity)`?',
 'Is zero in: [0, positive infinity)?'];
await saveItems(writtenLayout);
assert.deepEqual(await itemIds(writtenLayout),await itemIds([written[1]]),'interval typography preserves the item ID');

await saveItems(scaled);
await saveItems(grouped);
await saveItems(tex);
await saveItems([String.raw`Is zero in $2\left[0, 1 \right]$?`,distance,matrix]);
await saveItems(['Evaluate distance (x,y).','Find the value in ${A}[0,1]$.','Find the value in $A\u202f[0,1]$.','Evaluate ος (x,y).']);
await saveItems([mixedWriters]);
await saveItems([
 '[Exercise 5] Evaluate $f(2)$.','[Exercise 5, part B] Evaluate $f(2)$.',
 '[Exercise 5, part B (optional)] Evaluate $f(2)$.','Calculate x. (Show your work, please.)',
]);
await saveItemEvents(B,[
 ev({item:'Evaluate slope (a,b).',fp:legacyFingerprint(mixedWriters)}),
 ev({item:grouped[1],fp:'g-p1sus9'}),
]);
const registered=await B.q(`
 select i.id,i.text,i.fingerprint,count(e.id)::int attempts,bool_and(e.ctx->>'fp'=i.fingerprint) aligned
 from public.items i join public.evidence e on e.item_id=i.id
 group by i.id
`);
assert.equal(registered.length,30);
const byText=new Map(registered.map(row=>[row.text,row]));
assert.deepEqual(scaled.map(text=>byText.get(text)?.attempts),[5,3,2,2]);
assert.deepEqual(tex.map(text=>byText.get(text)?.attempts),[1,1,1,1]);
assert.deepEqual(written.map(text=>byText.get(text)?.attempts),[3,5]);
assert.ok(registered.every(row=>row.aligned));
const expectedReuse=[
 [scaled[0],'g-p1sus9',5],[distance,'l-1mfpnn6',3],[matrix,'n-15k56hn',4],
 [vectors[0],vectorLegacy,3],[written[0],writtenLegacy,3],
 [greek,legacyFingerprint(greek),2],[heading,'n-eobo63',2],[multipartHeading,'u-z88jqy',2],
 [optionalHeading,'13-3twqrw',2],[instruction,'x-g3awf2',2],
];
for(const [text,fp,attempts] of expectedReuse){
 assert.deepEqual(byText.get(text),{id:seeded.get(text),text,fingerprint:fp,attempts,aligned:true});
}
assert.equal(byText.get(mixedWriters)?.attempts,2,'the old writer reuses an item created by the new writer');

for(const prompt of [String.raw`Is zero in $2\pi%s$?`,'Evaluate $s%s$ for $s=2$.','Is 0 ∈ t %s?',
 'Why is $%s$ connected?','Is %s an open interval?','Cover %s with the intervals (−1, ¾) and (¼, 2).',
 'Is zero in (2,3) ∪ %s?','Find all integers in %s.','Write %s in inequality notation.',
 'In ℝ, is %s ∩ [1,2] empty?','Does %s intersect the interval [1,2]?','Is %s closed in ℝ?','Write %s as an inequality.',
 'Given the matrix A of sets, is 0 ∈ t%s?','Given two coordinate lists, is zero in %s?',
 'Is zero included in %s?','In %s, is zero included?','Find %s ∩ [1,2]. Compare those results as lists.']){
 const items=forms.map(form=>prompt.replace('%s',form));
 await saveItems(items);
 assert.equal((await itemIds(items)).length,4,prompt);
}
for(const items of [graph,namedFunction,indexedSet,indexedSetAfter,editorialTask,compactVector,firstCoordinate,declaredLists,listResult,listDirective]){
 await saveItems(items);
 assert.deepEqual(await itemIds(items),[seeded.get(items[0])],items[0]);
}
const listedChain=['[0,1]','(0,1)'].map(pair=>`Find ${pair} ∩ [1,2] ∩ [0,3] as lists.`);
await saveItems(listedChain);
assert.equal((await itemIds(listedChain)).length,1,'a type label applies to the complete set expression');
for(const form of forms){
 const groupedUnion=[`Is zero in (2,3) ∪ ${form}?`,`Is zero in ((2,3) ∪ ${form})?`];
 const continuedUnion=[`Is zero in (2,3) ∪ (4,5) ∪ ${form}?`,`Is zero in ((2,3) ∪ (4,5)) ∪ ${form}?`];
 await saveItems([...groupedUnion,...continuedUnion]);
 assert.equal((await itemIds(groupedUnion)).length,1,'round grouping preserves interval union identity');
 assert.equal((await itemIds(continuedUnion)).length,1,'an outer set operator continues a grouped interval expression');
}
assert.deepEqual(await itemIds([wrappedUnion,'Is zero in (2,3) ∪ [0,1]?']),[seeded.get(wrappedUnion)]);
const mixedContext=vectors.map(vector=>'For the interval [0,1], '+vector.toLowerCase());
await saveItems(mixedContext);
assert.equal((await itemIds(mixedContext)).length,1,'an interval cue does not apply to a separate vector');
for(const endpoint of ['square root of two','one half']){
 const items=['[','('].map(left=>`Is zero in ${left}0, ${endpoint})?`);
 await saveItems(items);
 assert.equal((await itemIds(items)).length,2,`written endpoint ${endpoint}`);
}
const editorial=['[','('].map(left=>`What is in ${left}chapter one, example two]?`);
await saveItems(editorial);
assert.equal((await itemIds(editorial)).length,1,'a prose reference keeps its legacy item across bracket styles');
const intervalList=[', ','; ',' '].map(separator=>`Compare the intervals [0,1]${separator}[2,3].`);
const openedList='Compare the intervals [0,1], (2,3).';
await saveItems([...intervalList,openedList]);
assert.equal((await itemIds(intervalList)).length,1,'list punctuation preserves the interval items');
assert.equal((await itemIds([...intervalList,openedList])).length,2,'boundaries of successive intervals remain significant');
const editorialList=['[show work, please]','(show work, please)'].map(pair=>`Compare the intervals [0,1] ${pair}.`);
const writtenList=['[','('].map(left=>`Compare the intervals [0,1] ${left}square root of two, positive infinity).`);
await saveItems([...editorialList,...writtenList]);
assert.equal((await itemIds(editorialList)).length,1,'an editorial pair after an interval list keeps the same item');
assert.equal((await itemIds(writtenList)).length,2,'written endpoints in successive intervals remain significant');

const allWrites=async()=>({
 ...await itemHistory(B),
 events:await B.q('select * from public.session_events order by id'),
 checkpoint:await B.q('select current_step from public.checkpoints where id=$1',[cp]),
});
const beforeRejectedSave=await allWrites();
const rolledBackItem='Is zero in [0,10)?';
await assert.rejects(saveItemEvents(B,[ev({item:rolledBackItem,fp:fingerprint(rolledBackItem)}),ev({kind:'bogus'})],{step:2}),/Invalid event kind/);
assert.deepEqual(await allWrites(),beforeRejectedSave,'a later invalid event rolls back the interval item and linked writes');
console.log('PASS BUG1812 keeps interval evidence distinct, preserves legacy item identities, and rolls back invalid saves');
