import {BackupTooLargeError,LemmaError} from '../api';
import {checked,type Row} from './helpers';
import type {liveClient} from './client';

/** Original scans are the only readable copy when OCR/transcription is empty. */
export async function backupSourceFiles(db:ReturnType<typeof liveClient>,uid:string,sources:Row[],checkAccount:()=>void,maxBytes=Infinity){
 checkAccount();
 const parts:BlobPart[]=['['];
 let count=0,bytes=0,serializedBytes=2;
 const checkEncodedSize=(fileSize:number)=>{
  if(serializedBytes+4*Math.ceil(fileSize/3)>maxBytes)throw new BackupTooLargeError();
 };
 for(const source of sources){
  checkAccount();
  const path=source.storage_path;
  if(path===null||path===undefined){
   // MCP can register a book before any original file is supplied. Its
   // placeholder filename alone does not establish that PDF bytes existed.
   if(source.status==='ready'&&(Number(source.bytes)>0||source.sha256)&&/\.pdf$/i.test(String(source.filename??'')))
    throw new LemmaError('server','Original PDF is missing; the backup is incomplete.');
   continue;
  }
  if(typeof path!=='string'||!path.startsWith(uid+'/')||path.split('/').some(part=>!part||part==='.'||part==='..'))
   throw new LemmaError('server','Source backup contains an invalid owner path.');
  const expectedBytes=source.bytes==null?null:Number(source.bytes);
  if(expectedBytes!==null){
   if(!Number.isSafeInteger(expectedBytes)||expectedBytes<0)
    throw new LemmaError('server','Original PDF size is invalid; the backup is incomplete.');
   checkEncodedSize(expectedBytes);
  }
  const blob=checked(await db.storage.from('sources').download(path));
  checkAccount();
  if(expectedBytes!==null&&blob.size!==expectedBytes)
   throw new LemmaError('server','Original PDF size does not match; the backup is incomplete.');
  checkEncodedSize(blob.size);
  const buffer=await blob.arrayBuffer();
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buffer)),value=>value.toString(16).padStart(2,'0')).join('');
  if(source.sha256!==null&&source.sha256!==undefined&&String(source.sha256).toLowerCase()!==hash)
   throw new LemmaError('server','Original PDF checksum does not match; the backup is incomplete.');
  checkAccount();
  const metadata=JSON.stringify({sourceId:String(source.id),storagePath:path,filename:String(source.filename??source.id+'.pdf'),
   mimeType:blob.type||'application/pdf',bytes:blob.size,sha256:hash,encoding:'base64'});
  const content=new Uint8Array(buffer),fileParts:BlobPart[]=[metadata.slice(0,-1),',"data":"'];
  // A multiple of three preserves base64 boundaries without a huge argument list.
  for(let offset=0;offset<content.length;offset+=24576)
   fileParts.push(btoa(String.fromCharCode(...content.subarray(offset,offset+24576))));
  fileParts.push('"}');
  // Retain a Blob per source so the full export never needs one JavaScript string.
  const file=new Blob(fileParts);
  serializedBytes+=file.size+Number(count>0);
  if(serializedBytes>maxBytes)throw new BackupTooLargeError();
  if(count>0)parts.push(',');
  parts.push(file);
  count++;
  bytes+=blob.size;
 }
 parts.push(']');
 return {json:new Blob(parts),count,bytes};
}
