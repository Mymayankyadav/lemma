import {recentSession} from '../../../ui/v7/recentScope';
import {openBar} from '../../../app/line/barText';
import {onAccountChange} from '../../../data/authBoundary';

let opened:{session:string;show:(text:string)=>void}|undefined;
let pending:{session:string;text:string}|undefined;
onAccountChange(()=>{pending=undefined;});
export function clearPendingNotesReading(session:string){if(pending?.session===session)pending=undefined;}
export const NOTES_CHANGED='lemma:kept-notes-changed';
export function notesChanged(){window.dispatchEvent(new Event(NOTES_CHANGED));}
/** The bar owns pasted readings. A notebook asks to open them, never to run them. */
export function registerNotesReading(show:(text:string)=>void,acceptPending:(text:string)=>boolean=()=>false){
  const entry={session:recentSession(),show};
  opened=entry;
  const waiting=pending;pending=undefined;
  if(waiting?.session===entry.session&&acceptPending(waiting.text))show(waiting.text);
  return ()=>{if(opened===entry)opened=undefined;};
}
export function openNotesReading(text:string):boolean{
  if(!text.trim())return false;
  const session=recentSession();
  if(opened?.session===session){opened.show(text);return true;}
  pending={session,text};
  if(openBar(text))return true;
  pending=undefined;
  return false;
}
