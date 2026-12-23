import {NotesList} from '../../../../src/features/search/line/Notes';
import type {KeptNote} from '../../../../src/features/search/line/keptNotes';
const noop=()=>{};
const names=[
  ['Look at the lemma’s assumption again','Parked during focus, today','spark'],
  ['A counterexample on the comb space','Parked while reading, yesterday','spark'],
  ['Whiteboard from office hours','A photo. Yesterday','cam'],
  ['Idea for the reading project','Said out loud. Monday','mic'],
  ['Drawing the comb space','Shared from another app. Sunday','link'],
] as const;
const rows:KeptNote[]=names.map(([title,detail,sign],i)=>({id:String(i),sourceId:String(i),kind:i<2?'thought':'capture',
  title,text:title,detail,sign,version:1,createdAt:'2026-12-23T10:00:00Z'}));
export function KeptNotesExample(){
  return <NotesList rows={rows} suggestions={rows.slice(0,2)} back={noop} search={noop} open={noop} menu={noop}
    makeTasks={noop} leave={noop}/>;
}
export const screens={'34':{view:KeptNotesExample,path:'/more/notebook'}};
