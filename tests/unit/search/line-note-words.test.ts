import {expect,it} from 'vitest';
import {captureNote,mergeKeptNotes,noteAge,noteTitle,thoughtNote,type KeptNote} from '../../../src/features/search/line/keptNotes';
import {looksLikeTask,suggestedNotes} from '../../../src/features/search/line/words';
import type {ParkedThought} from '../../../src/data/parked-thoughts/contract';
import type {QuickCapture} from '../../../src/data/quick-captures/contract';

it('suggests four of ten made-up notes and never performs their actions',()=>{
  const lines=['Call the library about the loan','Buy graph paper','The seminar is tomorrow','Room 214 at 10:30',
    'The comb space is connected','A counterexample to the claim','Idea for the reading project','Topology glossary',
    'A photo of the blackboard','Do not send the unfinished proof'];
  expect(lines.map(looksLikeTask)).toEqual([true,true,true,true,false,false,false,false,false,false]);
  const rows=lines.map((text,id)=>({id:String(id),text}));
  expect(suggestedNotes(rows,new Set(['1','3'])).map(row=>row.id)).toEqual(['0','2']);
});

it('orders all 200 records across three kinds and deduplicates repeated pages',()=>{
  const rows:KeptNote[]=Array.from({length:200},(_,i)=>({id:'row:'+String(i).padStart(3,'0'),sourceId:String(i),
    kind:(['thought','capture','note'] as const)[i%3],title:'Note '+i,text:'Note '+i,createdAt:new Date(Date.UTC(2026,11,1,0,i)).toISOString(),
    detail:'A note',sign:'spark',version:1}));
  const merged=mergeKeptNotes(rows.filter(row=>row.kind==='thought'),rows.filter(row=>row.kind==='capture'),
    rows.filter(row=>row.kind==='note'),rows.slice(0,50));
  expect(merged).toHaveLength(200);
  expect([0,1,2,3].map(page=>merged.slice(page*50,page*50+50).length)).toEqual([50,50,50,50]);
  expect(merged[0].title).toBe('Note 199');expect(merged.at(-1)?.title).toBe('Note 0');
});

it('keeps complete words and distinguishes the actual source without inventing voice or reading provenance',()=>{
  const now=new Date('2026-12-23T10:00:00Z');
  const thought:ParkedThought={id:'same',studyEntryId:'entry',text:'Look at the lemma’s assumption again\nThe whole thought.',
    status:'open',destinationKind:null,destinationId:null,resolvedAt:null,version:1,createdAt:now.toISOString(),updatedAt:now.toISOString()};
  const note:QuickCapture={id:'same',body:'A note with the full name',attachments:[],status:'open',outcome:null,resolvedAt:null,version:1,createdAt:'2026-12-22T10:00:00Z'};
  const first=thoughtNote(thought,now,'UTC'),second=captureNote(note,now,'UTC');
  expect(first).toMatchObject({title:'Look at the lemma’s assumption again',text:thought.text,detail:'Parked during focus, today'});
  expect(second).toMatchObject({kind:'note',detail:'A note. Yesterday'});
  expect(mergeKeptNotes([first],[second])).toHaveLength(2);
  expect(captureNote({...note,attachments:[{id:'photo',name:'board.jpg',mime:'image/jpeg',bytes:123}]},now,'UTC'))
    .toMatchObject({kind:'capture',detail:'A photo. Yesterday',sign:'cam'});
});

it('uses calendar days in the chosen zone across midnight and daylight-saving changes',()=>{
  expect(noteAge('2026-12-23T18:29:00Z',new Date('2026-12-23T18:31:00Z'),'Asia/Kolkata')).toBe('yesterday');
  expect(noteAge('2026-11-01T04:30:00Z',new Date('2026-11-02T05:30:00Z'),'America/New_York')).toBe('yesterday');
});

it('merges fractional server timestamps and demo timestamps by their actual instants',()=>{
  const row:KeptNote={id:'z',sourceId:'z',kind:'note',title:'Earlier',text:'Earlier',createdAt:'2026-12-23T10:00:00.000Z',
    detail:'A note',sign:'spark',version:1};
  expect(mergeKeptNotes([row],[{...row,id:'a',createdAt:'2026-12-23T15:30:00.000123+05:30',title:'Later'}])
    .map(note=>note.title)).toEqual(['Later','Earlier']);
});

it('uses whole opening words for a list name while keeping the complete reading',()=>{
  const text='One two three four five six seven eight nine ten eleven twelve thirteen fourteen.\nAnother paragraph.';
  expect(noteTitle(text)).toBe('One two three four five six seven eight nine ten eleven twelve');
  const capture:QuickCapture={id:'one',body:text,attachments:[],status:'open',outcome:null,resolvedAt:null,version:1,createdAt:'2026-12-23T10:00:00Z'};
  expect(captureNote(capture,new Date(capture.createdAt),'UTC').text).toBe(text);
});
