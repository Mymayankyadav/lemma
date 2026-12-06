// @vitest-environment node
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {createHash,webcrypto} from 'node:crypto';
import {LiveAdapter} from '../../../src/data/live/adapter';
import {liveClient} from '../../../src/data/live/client';
import {BackupTooLargeError} from '../../../src/data/api';
import {publishAuth} from '../../../src/data/authBoundary';

vi.mock('../../../src/data/live/client',()=>({liveClient:vi.fn()}));
vi.mock('../../../src/features/pad/padDraftStore',()=>({exportSavedPadDrafts:async()=>[]}));
const owner='11111111-1111-4111-8111-111111111111';
const scanId='22222222-2222-4222-8222-222222222222';
const otherId='33333333-3333-4333-8333-333333333333';
const dataPrefix='data:application/pdf;base64,';
const scan=Buffer.from('%PDF-1.7\nScanned mathematical proof: \u0000\u00ff\n%%EOF','utf8');
function fixture(options:{missing?:boolean;wrongSize?:boolean;emptyLegacyFile?:boolean;markdown?:boolean;foreignPath?:boolean;noPath?:boolean;switchOwner?:boolean;placeholder?:boolean;emptySources?:boolean;additionalScan?:Buffer}={}){
 const legacy=options.placeholder||options.emptyLegacyFile;
 const source={id:scanId,user_id:owner,filename:options.markdown?'proof.md':'proof.pdf',status:'ready',has_text:Boolean(options.markdown),bytes:legacy?null:scan.length,
  storage_path:options.noPath||options.placeholder?null:(options.foreignPath?'other-owner':owner)+`/${scanId}.pdf`,
  sha256:legacy?null:createHash('sha256').update(options.markdown?'# Earlier Markdown import':scan).digest('hex')};
 const originals=options.additionalScan?[scan,options.additionalScan]:[scan];
 const sources=options.additionalScan?[source,{...source,id:otherId,filename:'Proof "2" ‒ Δ.pdf',bytes:options.additionalScan.length,
  storage_path:owner+`/${otherId}.pdf`,sha256:createHash('sha256').update(options.additionalScan).digest('hex')}]:[source];
 const download=vi.fn(async(path:string)=>{
  if(options.switchOwner)publishAuth(null);
  const original=originals[sources.findIndex(row=>row.storage_path===path)];
  const body=options.emptyLegacyFile?[]:[options.wrongSize?original.subarray(0,3):original];
  return options.missing?{data:null,error:{message:'Object missing'}}:
   {data:new Blob(body,{type:'application/pdf'}),error:null};
 });
 const rpc=vi.fn(async(name:string,args?:Record<string,unknown>)=>{
  if(name==='begin_owner_export')return {data:'snapshot',error:null};
  if(name==='end_owner_export')return {data:null,error:null};
  const rows=args?.p_table===null?[{table_name:'sources'},{table_name:'source_pages'}]:
   options.emptySources?[]:args?.p_table==='sources'?sources:[{user_id:owner,source_id:source.id,page:1,body:''}];
  return {data:{rows,nextCursor:null},error:null};
 });
 const getUser=vi.fn(async()=>({data:{user:{id:owner}},error:null}));
 vi.mocked(liveClient).mockReturnValue({auth:{getUser},rpc,
  storage:{from:vi.fn(()=>({download}))}} as never);
 return {download,rpc,source,sources,getUser};
}
beforeEach(()=>{vi.clearAllMocks();vi.stubGlobal('crypto',webcrypto);publishAuth({id:owner});});
afterEach(()=>vi.unstubAllGlobals());
it('backs up exact original PDF bytes even when extracted text is empty',async()=>{
 const h=fixture();const result=JSON.parse(await (await new LiveAdapter().exportAll()).text());
 expect(h.download).toHaveBeenCalledWith(owner+`/${scanId}.pdf`);
 expect(result.sourceOriginals).toEqual([{id:scanId,sha256:h.source.sha256,data:dataPrefix+scan.toString('base64')}]);
 expect(result.tables.sources[0]).toMatchObject({id:scanId,filename:'proof.pdf',bytes:scan.length});
 expect(result.manifest.originals).toEqual({complete:true,count:1,bytes:scan.length});
 expect(h.rpc).toHaveBeenLastCalledWith('end_owner_export',{p_snapshot:'snapshot'});
});
it('writes one complete JSON backup without combining the originals into a single string',async()=>{
 const other=Buffer.from('%PDF-1.7\nA second diagram.\n%%EOF');
 const {sources}=fixture({additionalScan:other});
 const originals=[scan,other];
 const encodings=originals.map(file=>file.toString('base64'));
 // Simulate a string ceiling at the combined payload without allocating hundreds of MiB in CI.
 const guard=(value:unknown)=>{
  if(typeof value==='string'&&encodings.every(encoding=>value.includes(encoding)))
   throw new RangeError('Invalid string length');
 };
 const nativeStringify=JSON.stringify,nativeBlob=Blob;
 const stringify=vi.spyOn(JSON,'stringify').mockImplementation((...args)=>{
  const value=nativeStringify(...args);guard(value);return value;
 });
 vi.stubGlobal('Blob',class extends nativeBlob {
  constructor(parts:BlobPart[]=[],options?:BlobPropertyBag){
   for(const part of parts)guard(part);
   super(parts,options);
  }
 });
 let backup:Blob;
 try {backup=await new LiveAdapter().exportAll();} finally {stringify.mockRestore();}
 const result=JSON.parse(await backup.text());
 expect(result).toMatchObject({format:'lemma-backup-v2',schemaVersion:2});
 expect(result.tables.sources).toEqual(sources);
 expect(result.manifest.originals).toEqual({complete:true,count:2,bytes:scan.length+other.length});
 expect(result.sourceOriginals).toHaveLength(originals.length);
 for(const [index,file] of originals.entries()){
  const stored=result.sourceOriginals[index],source=sources[index];
  expect(stored).toEqual({id:source.id,sha256:source.sha256,data:dataPrefix+file.toString('base64')});
 }
});
it('records the attached PDF checksum while keeping the earlier Markdown import checksum',async()=>{
 const h=fixture({markdown:true});
 const result=JSON.parse(await (await new LiveAdapter().exportAll()).text());
 expect(result.tables.sources[0].sha256).toBe(h.source.sha256);
 expect(result.sourceOriginals).toEqual([{id:scanId,sha256:createHash('sha256').update(scan).digest('hex'),data:dataPrefix+scan.toString('base64')}]);
});
it('avoids downloading originals that already exceed a requested export size limit',async()=>{
 const h=fixture();
 await expect(new LiveAdapter().exportAll({maxBytes:scan.length})).rejects.toBeInstanceOf(BackupTooLargeError);
 expect(h.download).not.toHaveBeenCalled();
 expect(h.rpc).toHaveBeenLastCalledWith('end_owner_export',{p_snapshot:'snapshot'});
});
it.each([{missing:true},{wrongSize:true},{emptyLegacyFile:true},{foreignPath:true},{noPath:true}])('refuses an incomplete or unowned original: %j',async options=>{
 const h=fixture(options);
 await expect(new LiveAdapter().exportAll()).rejects.toThrow('Source PDF backup is incomplete');
 if(options.foreignPath||options.noPath)expect(h.download).not.toHaveBeenCalled();
 expect(h.rpc).toHaveBeenLastCalledWith('end_owner_export',{p_snapshot:'snapshot'});
});
it('discards the backup if the account changes during original download',async()=>{
 fixture({switchOwner:true});
 await expect(new LiveAdapter().exportAll()).rejects.toMatchObject({code:'auth'});
});
it('rejects a stale owner lookup that completes after sign-out, even without source files',async()=>{
 const h=fixture({emptySources:true});
 h.getUser.mockImplementationOnce(async()=>{publishAuth(null);return {data:{user:{id:owner}},error:null};});
 await expect(new LiveAdapter().exportAll()).rejects.toMatchObject({code:'auth'});
 expect(h.rpc).not.toHaveBeenCalled();expect(h.download).not.toHaveBeenCalled();
});
it('keeps a registered book without an uploaded file exportable',async()=>{
 const h=fixture({placeholder:true});
 const result=JSON.parse(await (await new LiveAdapter().exportAll()).text());
 expect(result.tables.sources).toHaveLength(1);expect(result.manifest.originals).toEqual({complete:true,count:0,bytes:0});
 expect(result.sourceOriginals).toBeUndefined();
 expect(h.download).not.toHaveBeenCalled();
});
it('preserves every byte across base64 chunk boundaries',async()=>{
 const {backupSourceOriginals}=await import('../../../src/data/live/source-backup');
 const bytes=Uint8Array.from({length:50003},(_,i)=>i%256);
 const db={storage:{from:()=>({download:async()=>({data:new Blob([bytes]),error:null})})}};
 const {json}=await backupSourceOriginals(db as never,owner,[{id:scanId,storage_path:owner+`/${scanId}.pdf`,bytes:bytes.length}],()=>{});
 const [file]=JSON.parse(await json.text());
 expect(new Uint8Array(Buffer.from(file.data.slice(dataPrefix.length),'base64'))).toEqual(bytes);
});
