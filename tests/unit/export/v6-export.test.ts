// @vitest-environment node
import {beforeEach,describe,expect,it,vi} from 'vitest';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {publishAuth} from '../../../src/data/authBoundary';
import {LiveAdapter} from '../../../src/data/live/adapter';
import {liveClient} from '../../../src/data/live/client';
import {readerOriginal,sourcePdf} from '../../../supabase/functions/reader-import/original';

vi.mock('../../../src/data/live/client',()=>({liveClient:vi.fn()}));
type Row=Record<string,unknown>;
const owner='11111111-1111-4111-8111-111111111111';
function harness(registered:string[],data:Record<string,Row[]>,error:string|null=null,foreign=false){
 const calls:Array<{table:string|null;cursor:string|null;limit:number}>=[];
 const from=vi.fn();
 const download=vi.fn<(key:string)=>Promise<{data:Blob|null;error:{message:string}|null}>>();
 const storage=vi.fn(()=>({download}));
 const getUser=vi.fn(async()=>({data:{user:{id:owner}},error:null}));
 const rpc=vi.fn(async(name:string,args:{p_table:string|null;p_offset:number;p_limit:number}={p_table:null,p_offset:0,p_limit:100})=>{
  if(name==='begin_owner_export')return {data:'snapshot-id',error:null};
  if(name==='end_owner_export')return {data:null,error:null};
  if(name!=='owner_export_page')throw Error('Unexpected RPC: '+name);
  const {p_table,p_offset,p_limit}=args;const p_cursor=p_offset===0?null:String(p_offset);
  calls.push({table:p_table,cursor:p_cursor,limit:p_limit});
  if(error)return {data:null,error:{message:error}};
  const all=p_table===null
   ?[...registered].sort().map(table_name=>({table_name}))
   :(data[p_table]??[]).filter(row=>foreign||row.user_id===owner);
  const start=p_offset;
  const rows=all.slice(start,start+p_limit).map(row=>{
   const {connector_secret:_secret,...safe}=row;void _secret;
   return safe;
  });
  return {data:{rows,nextCursor:start+rows.length<all.length?String(start+rows.length):null},error:null};
 });
 vi.mocked(liveClient).mockReturnValue({
  auth:{getUser},rpc,from,storage:{from:storage}
 } as never);
 return {rpc,from,calls,download,storage,getUser};
}
async function exportData(){
 const blob=await new LiveAdapter().exportAll();
 return JSON.parse(await blob.text()) as {
  format:string;schemaVersion:number;
  manifest:{registry:string;tables:Array<{table:string;count:number}>};
  tables:Record<string,Row[]>;
  sourceOriginals?:{id:string;sha256:string;data:string}[];
 };
}
beforeEach(()=>{vi.clearAllMocks();publishAuth({id:owner});});
const scanId='22222222-2222-4222-8222-222222222222';
const legacyId='33333333-3333-4333-8333-333333333333';
const filePath=(id:string)=>`${owner}/${id}.pdf`;
const scanRow={user_id:owner,id:scanId,filename:'Handwritten proof.pdf',storage_path:filePath(scanId),status:'ready',has_text:false};
const scanFixture=new URL('../../fixtures/scanned-source.pdf',import.meta.url);

describe('account backup source originals',()=>{
 it('recovers the PDF bytes from the backup when a scanned page has no extracted text',async()=>{
  const pdf=await readFile(scanFixture);
  const scanSha256=createHash('sha256').update(pdf).digest('hex');
  const legacy=new Uint8Array(50_000).map((_,index)=>index%256);
  const h=harness(['sources','source_pages'],{
   sources:[
    {...scanRow,bytes:pdf.length,sha256:scanSha256},
    {user_id:owner,id:legacyId,storage_path:filePath(legacyId),bytes:null,sha256:null},
    {user_id:owner,id:'text-only',filename:'Notes.md',storage_path:null},
   ],
   source_pages:[{user_id:owner,source_id:scanId,page:1,body:''}],
  });
  h.download.mockResolvedValueOnce({data:new Blob([pdf]),error:null});
  h.download.mockResolvedValueOnce({data:new Blob([legacy]),error:null});

  const backup=await exportData();
  expect(backup.tables.source_pages).toMatchObject([{source_id:scanId,body:''}]);
  expect(backup.sourceOriginals?.map(original=>original.id)).toEqual([scanId,legacyId]);
  expect(backup.sourceOriginals?.[0].sha256).toBe(scanSha256);
  expect(backup.sourceOriginals?.[0].data===`data:application/pdf;base64,${pdf.toString('base64')}`).toBe(true);
  expect(backup.sourceOriginals?.[1].data===`data:application/pdf;base64,${Buffer.from(legacy).toString('base64')}`).toBe(true);
  expect(h.storage).toHaveBeenCalledWith('sources');
  expect(h.download.mock.calls).toEqual([[filePath(scanId)],[filePath(legacyId)]]);
 });

 it('rejects a backup with an unavailable original and ends the snapshot',async()=>{
  const h=harness(['sources'],{sources:[scanRow]});
  h.download.mockResolvedValue({data:null,error:{message:'Object not found'}});
  await expect(new LiveAdapter().exportAll()).rejects.toThrow('Source PDF backup is incomplete');
  expect(h.rpc).toHaveBeenLastCalledWith('end_owner_export',{p_snapshot:'snapshot-id'});
 });

 it('backs up an attached PDF when the source checksum describes its original Markdown import',async()=>{
  const pdf=await readFile(scanFixture);
  const textSha256=createHash('sha256').update('# Markdown source').digest('hex');
  const source={...scanRow,filename:'Notes.md',bytes:pdf.length,sha256:textSha256};
  const h=harness(['sources'],{sources:[source]});
  h.download.mockResolvedValue({data:new Blob([pdf]),error:null});
  const backup=await exportData();
  expect(backup.tables.sources[0].sha256).toBe(textSha256);
  expect(backup.sourceOriginals).toEqual([{
   id:scanId,sha256:createHash('sha256').update(pdf).digest('hex'),data:`data:application/pdf;base64,${pdf.toString('base64')}`,
  }]);
 });

 it('backs up a Reader EPUB losslessly through the existing PDF export',async()=>{
  const epub=await readFile(new URL('../../fixtures/reader/book.epub',import.meta.url));
  const pdf=sourcePdf(new Blob([epub]),'epub');
  const source={...scanRow,filename:'Book.epub',bytes:pdf.size,sha256:createHash('sha256').update(epub).digest('hex')};
  const h=harness(['sources'],{sources:[source]});
  h.download.mockResolvedValue({data:pdf,error:null});
  const backup=await exportData();
  const original=backup.sourceOriginals?.[0];
  expect(original?.id).toBe(scanId);
  expect(original?.data.startsWith('data:application/pdf;base64,')).toBe(true);
  const bytes=Buffer.from(original!.data.split(',')[1],'base64');
  expect(original?.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
  const reopened=await readerOriginal(new Blob([bytes],{type:'application/pdf'}),source.filename);
  expect(reopened.type).toBe('application/epub+zip');
  expect(Buffer.from(await reopened.arrayBuffer()).equals(epub)).toBe(true);
 });

 it('rejects a truncated original when a byte count was recorded',async()=>{
  const h=harness(['sources'],{sources:[{...scanRow,bytes:50}]});
  h.download.mockResolvedValue({data:new Blob(['truncated PDF']),error:null});
  await expect(new LiveAdapter().exportAll()).rejects.toThrow('Source PDF backup is incomplete');
 });

 it('rejects a source path outside its owner folder before accessing storage',async()=>{
  const h=harness(['sources'],{sources:[{...scanRow,storage_path:`${legacyId}/${scanId}.pdf`}]});
  await expect(new LiveAdapter().exportAll()).rejects.toThrow('Source PDF backup is incomplete');
  expect(h.download).not.toHaveBeenCalled();
 });

 it('does not open a snapshot from an owner lookup completed after sign-out',async()=>{
  const h=harness(['sources'],{sources:[scanRow]});
  let completeLookup!:()=>void;
  h.getUser.mockImplementationOnce(()=>new Promise(resolve=>{
   completeLookup=()=>resolve({data:{user:{id:owner}},error:null});
  }));
  const pending=new LiveAdapter().exportAll();
  publishAuth(null);
  completeLookup();
  await expect(pending).rejects.toThrow('The export account changed');
  expect(h.rpc).not.toHaveBeenCalled();
 });
});

describe('N95 owner-only export RPC and stable keyset pages',()=>{
 it('exports every registered table, exact counts, and no connector secrets',async()=>{
  const h=harness(['settings','tasks','study_entries','parked_thoughts'],{
   settings:[{user_id:owner,connector_secret:'DO-NOT-SHARE',desired_retention:.9}],
   tasks:[{user_id:owner,id:'t'},{user_id:owner,id:'t2'}],
   study_entries:[{user_id:owner,id:'s'}],
   parked_thoughts:[{user_id:owner,id:'p'}]
  });
  const result=await exportData();
  expect(result.format).toBe('lemma-backup-v2');
  expect(result.schemaVersion).toBe(2);
  expect(result.manifest.registry).toBe('lemma_undo_tables');
  expect(result.manifest.tables).toEqual([
   {table:'parked_thoughts',count:1},{table:'settings',count:1},
   {table:'study_entries',count:1},{table:'tasks',count:2}
  ]);
  expect(JSON.stringify(result)).not.toContain('DO-NOT-SHARE');
  expect(h.from).not.toHaveBeenCalled();
  expect(h.calls.every(c=>c.limit===100)).toBe(true);
 });
 it('keyset-paginates more than 1200 rows instead of truncating',async()=>{
  const h=harness(['tasks'],{tasks:Array.from({length:1204},(_,i)=>({
   id:'task-'+i,user_id:owner,version:i+1
  }))});
  const output=await exportData();
  expect(output.tables.tasks).toHaveLength(1204);
  expect(output.manifest.tables[0].count).toBe(1204);
  const pages=h.calls.filter(c=>c.table==='tasks');
  expect(pages).toHaveLength(13);
  expect(pages[0].cursor).toBeNull();
  expect(pages[1].cursor).toBe('100');
  expect(pages[12].cursor).toBe('1200');
  expect(h.from).not.toHaveBeenCalled();
 });
 it('preserves archived rows and pages more than 100 registry names',async()=>{
  const names=['projects',...Array.from({length:101},(_,i)=>'resource_'+i)];
  const h=harness(names,{projects:[
   {user_id:owner,id:'a',status:'archived'},
   {user_id:owner,id:'b',status:'active'}]});
  const output=await exportData();
  expect(output.tables.projects).toHaveLength(2);
  expect(output.manifest.tables).toHaveLength(102);
  expect(h.calls.filter(c=>c.table===null)).toHaveLength(2);
 });
 it('fails closed when RPC denied or rows, names or owners are malformed',async()=>{
  harness([],{},'permission denied for function lemma_export_page');
  await expect(new LiveAdapter().exportAll()).rejects.toThrow();
  harness([],{});
  await expect(new LiveAdapter().exportAll()).rejects.toThrow(/Export registry is empty/);
  harness(['tasks','tasks'],{});
  await expect(new LiveAdapter().exportAll()).rejects.toThrow(/duplicate table/);
  harness(['tasks;DROP TABLE'],{});
  await expect(new LiveAdapter().exportAll()).rejects.toThrow(/invalid or duplicate/);
  harness(['tasks'],{tasks:[{user_id:'foreign-owner',id:'x'}]},null,true);
  await expect(new LiveAdapter().exportAll()).rejects.toThrow(/foreign owner/);
 });
 it('refuses a stalled cursor instead of hanging or truncating',async()=>{
  const h=harness(['tasks'],{});
  h.rpc.mockImplementation(async(name,args)=>{
   if(name==='begin_owner_export')return {data:'snapshot-id',error:null};
   if(name==='end_owner_export')return {data:null,error:null};
   if(args.p_table===null)
    return {data:{rows:[{table_name:'tasks'}],nextCursor:null},error:null};
   return {data:{
    rows:Array.from({length:100},()=>({user_id:owner,id:1})),
    nextCursor:'stalled'
   },error:null};
  });
  await expect(new LiveAdapter().exportAll()).rejects.toThrow(/cursor did not advance/);
 });
});
