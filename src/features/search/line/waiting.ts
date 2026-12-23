import type {Draft} from '../../../actions/drafts';
import type {Waiting} from '../../../data/outbox';
import {clock,number} from '../../../ui/line/words';

export type WaitingRow={
  id:string;title:string;detail:string;
  sign:'pencil'|'check'|'clip'|'lemma'|'clock';
  remove?:string;inert?:boolean;
};
export type DraftInfo={kind?:'note'|'task'|'files';fileNames?:readonly string[];missing?:boolean};

export function draftRow(draft:Draft,zone?:string,info:DraftInfo={}):WaitingRow{
  const text=draft.text.trim();
  const files=info.fileNames??draft.files??[];
  const first=files[0]?.split(/[\\/]/).pop()??'';
  const total=files.length;
  const count=(n:number)=>number(n,{in:'sentence',through:20});
  const kind=info.kind??(!text&&total?'files':draft.page.startsWith('/tasks')?'task':'note');
  const title=text||first+(total>1?' and '+count(total-1)+' more':'');
  const written='from '+clock(draft.at,{zone});
  const media=files.every(file=>/\.(png|jpe?g|webp|heic|avif)$/i.test(file))?'photo':'file';
  const detail=kind==='files'?'You hadn’t said what for':(kind==='note'?'A note':'Something to do')+', '+
    (total?'with '+count(total)+' '+media+(total===1?'':'s'):written);
  return {
    id:draft.id,title,detail:info.missing?'The photo is gone. The words are here.':detail,
    sign:kind==='files'?'clip':kind==='task'?'check':'pencil',
    remove:kind==='task'?'Throw away what to do':kind==='note'?'Throw away the note':
      total===1?'Let go of the file':'Let go of the '+count(total)+' files',
  };
}

export function waitingRow(job:Waiting,zone?:string,titleFor?:(job:Waiting)=>string|undefined):WaitingRow{
  const label=job.kind==='line'?job.part.action:job.kind;
  const note=label==='note'||label==='thought';
  const time=label==='timeStudied';
  const title=titleFor?.(job)||(job.kind==='line'?job.text:job.kind==='task'?'Something to do':'A plan');
  return {id:job.operationId,title,sign:note?'pencil':time?'clock':'check',
    detail:job.reason||'Written at '+clock(job.queuedAt,{zone}),remove:'Take it back'};
}
