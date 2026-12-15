import assert from 'node:assert/strict'
import {openReaderDb} from './fixtures/reader.mjs'
import {edgeModules} from './fixtures/bug2140-edge.mjs'
const {storeOriginal, importTitle, uploadProblem} = await edgeModules()
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL)
try{
 const {owner,project}=await f.student('native-source')
 const blobs=new Map(),pristine=()=>({data:null,error:null})
 let pgError=null
 const local={
  from:(table)=>{
   if(table!=='sources')throw Error(table)
   let mode='read',payload,filters=[],single=false
   const chain={
    select:()=>chain,insert:(v)=>{mode='insert';payload=v;return chain},update:(v)=>{mode='update';payload=v;return chain},
    limit:()=>chain,eq:(key,value)=>{filters.push([key,value]);return chain},
    single:()=>{single=true;return chain},maybeSingle:()=>{single=true;return chain},
    then:(res,rej)=>(async()=>{
     if(mode==='insert'){
      const cols=['id','user_id','project_id','title','filename','kind','bytes','sha256','status','has_text']
      const defs=['uuid','uuid','uuid','text','text','text','bigint','text','text','boolean']
      try{
       const [row]=await f.q('insert into sources('+cols.join(',')+') select * from jsonb_to_record($1::jsonb) as input('+cols.map((k,i)=>k+' '+defs[i]).join(',')+') returning to_jsonb(sources) result',[JSON.stringify(payload)])
       return {data:row.result,error:null}
      }catch(e){pgError={code:e.code,message:e.message};return {data:null,error:pgError}}
     }
     const args=[],p=v=>{args.push(v);return '$'+args.length}
     const cols=['id','user_id','project_id','sha256','status','version']
     const where=filters.map(([key,v])=>{if(!cols.includes(key))throw Error(key);return key+'='+p(v)}).join(' and ')
     const q=mode==='read'?'select to_jsonb(s) result from sources s where '+where:
      'update sources s set '+Object.entries(payload).map(([k,v])=>{if(!['storage_path','status'].includes(k))throw Error(k);return k+'='+p(v)}).join(',')+' where '+where+' returning to_jsonb(s) result'
     const data=(await f.q(q,args)).map(x=>x.result)
     return {data:single?data[0]??null:data,error:null}
    })().then(res,rej)
   }
   return chain
  },
  storage:{from:()=>({upload:async(path,blob)=>{blobs.set(path,blob);return pristine()},download:async(path)=>({data:blobs.get(path),error:null})})}
 }
 for(const [label,stem] of [
  ['119 ASCII + astral','a'.repeat(119)+'𝔸'],
  ['118 ASCII + astral','b'.repeat(118)+'𝔸'],
  ['119 ASCII + BMP','c'.repeat(119)+'Δ']
 ]){
  pgError=null
  const file=new File(['\\section{Proof}\n'+label],stem+'.tex',{type:'text/x-tex'})
  const title=importTitle(file.name),admission=uploadProblem(file)
  let result,error
  try{result=await storeOriginal(local,owner,project,{file,filename:file.name,title,extension:'tex'})}catch(e){error=e.message}
  const stored=await f.q('select title,status from sources where user_id=$1 and filename=$2',[owner,file.name])
  assert.equal(admission,null,label)
  assert.equal(error,undefined,label+' '+JSON.stringify(pgError))
  assert(result)
  assert.deepEqual(stored,[{title:Array.from(title.trim()).slice(0,120).join(''),status:'ready'}])
  console.log('PASS source title stored after normal upload admission',label)

 }
}finally{await f.db.close()}
