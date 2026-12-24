import {recentSession} from '../../../ui/v7/recentScope';
import type {KeptNote} from './keptNotes';
import {readNoteFile} from './noteFiles';

/** Copy never reads or saves the previous clipboard. Its confirmation has no Undo. */
export async function copyNote(note:KeptNote,session=recentSession()){
  const current=()=>{if(session!==recentSession())throw Error('Reopen your notes.');};
  current();
  if(note.text){
    if(!navigator.clipboard?.writeText)throw Error('Copy is not available here.');
    await navigator.clipboard.writeText(note.text);
  }else{
    const file=note.capture?.attachments[0];
    if(!file?.mime.startsWith('image/')||!navigator.clipboard?.write||typeof ClipboardItem==='undefined'||
      (ClipboardItem.supports&&!ClipboardItem.supports(file.mime)))throw Error('Open the file to copy it.');
    // The promise retains the direct user gesture while the owned file is read.
    const image=readNoteFile(note.sourceId,file.id,session).then(blob=>{current();return new Blob([blob],{type:file.mime});});
    await navigator.clipboard.write([new ClipboardItem({[file.mime]:image})]);
  }
  current();
}
