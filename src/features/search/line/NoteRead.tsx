import {useEffect,useState} from 'react';
import type {QuickCaptureFile} from '../../../data/quick-captures';
import {Button,Coming,Sheet} from '../../../ui/line';
import type {KeptNote} from './keptNotes';
import {readNoteFile} from './noteFiles';

function NoteFile({captureId,file,session}:{captureId:string;file:QuickCaptureFile;session:string}){
  const [url,setUrl]=useState<string>(),[error,setError]=useState(''),[attempt,again]=useState(0);
  useEffect(()=>{
    let current=true,objectUrl:string|undefined;
    setUrl(undefined);setError('');
    void readNoteFile(captureId,file.id,session).then(blob=>{
      if(!current)return;
      objectUrl=URL.createObjectURL(blob);setUrl(objectUrl);
    },reason=>{if(current)setError(reason instanceof Error?reason.message:'The file could not be opened.');});
    return ()=>{current=false;if(objectUrl)URL.revokeObjectURL(objectUrl);};
  },[captureId,file.id,session,attempt]);
  return <figure className="ln-note-file">
    {url&&file.mime.startsWith('image/')&&<img src={url} alt={file.name}/>}
    {url&&<a href={url} download={file.name}>{file.name}</a>}
    {!url&&!error&&<Coming rows={1} height={72}/>}
    {error&&<><p role="alert">{error}</p><Button small kind="outline" onClick={()=>again(value=>value+1)}>Try again</Button></>}
  </figure>;
}

export function NoteRead({note,session,close,menu}:{note:KeptNote;session:string;close:()=>void;menu:()=>void}){
  return <Sheet open full title={note.title} sub={note.detail} onClose={close}
    footer={<Button kind="outline" onClick={menu}>Note actions</Button>}>
    <div className="ln-note-reading">
      {!!note.text&&<p>{note.text}</p>}
      {note.capture?.attachments.map(file=><NoteFile key={file.id} captureId={note.sourceId} file={file} session={session}/>)}
    </div>
  </Sheet>;
}
