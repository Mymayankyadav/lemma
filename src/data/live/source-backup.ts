import {BackupTooLargeError,LemmaError} from '../api';
import {uuidCardPageId} from '../card-cursor';
import type {Row} from './helpers';
import type {liveClient} from './client';

export async function sha256Hex(bytes:ArrayBuffer):Promise<string> {
 const digest=await crypto.subtle.digest('SHA-256',bytes);
 return Array.from(new Uint8Array(digest),value=>value.toString(16).padStart(2,'0')).join('');
}

/** Encode the shipped v2 originals as separate Blob parts to bound string allocation. */
export async function backupSourceOriginals(db:ReturnType<typeof liveClient>,uid:string,sources:Row[],checkAccount:()=>void,maxBytes=Infinity){
 checkAccount();
 const parts:BlobPart[]=['['];
 const chunkSize=24*1024; // A multiple of three keeps intermediate Base64 chunks unpadded.
 let count=0,bytes=0,serializedBytes=2;
 const incomplete=()=>new LemmaError('server','Source PDF backup is incomplete');
 const checkEncodedSize=(fileSize:number)=>{
  if(serializedBytes+4*Math.ceil(fileSize/3)>maxBytes)throw new BackupTooLargeError();
 };
 for(const source of sources){
  checkAccount();
  const path=source.storage_path;
  if(path==null||path===''){
   // Registered books and text-only sources can have no PDF to preserve.
   if(source.status==='ready'&&(Number(source.bytes)>0||source.sha256)&&/\.pdf$/i.test(String(source.filename??'')))
    throw incomplete();
   continue;
  }
  const id=source.id;
  if(typeof id!=='string'||!uuidCardPageId.test(id)||path!==`${uid}/${id}.pdf`)throw incomplete();
  const expectedBytes=source.bytes==null?null:Number(source.bytes);
  if(expectedBytes!==null){
   if(!Number.isSafeInteger(expectedBytes)||expectedBytes<1)throw incomplete();
   checkEncodedSize(expectedBytes);
  }
  const {data:file,error}=await db.storage.from('sources').download(path);
  checkAccount();
  if(error||!file||file.size===0||(expectedBytes!==null&&file.size!==expectedBytes))throw incomplete();
  checkEncodedSize(file.size);
  const buffer=await file.arrayBuffer();
  // The row can retain the checksum of an earlier Markdown or LaTeX import.
  const sha256=await sha256Hex(buffer);
  checkAccount();
  const content=new Uint8Array(buffer);
  const fileParts:BlobPart[]=[`{"id":${JSON.stringify(id)},"sha256":"${sha256}","data":"data:application/pdf;base64,`];
  for(let offset=0;offset<content.length;offset+=chunkSize)
   fileParts.push(btoa(String.fromCharCode(...content.subarray(offset,offset+chunkSize))));
  fileParts.push('"}');
  const original=new Blob(fileParts);
  serializedBytes+=original.size+Number(count>0);
  if(serializedBytes>maxBytes)throw new BackupTooLargeError();
  if(count>0)parts.push(',');
  parts.push(original);
  count++;
  bytes+=file.size;
 }
 parts.push(']');
 return {json:new Blob(parts),count,bytes};
}
