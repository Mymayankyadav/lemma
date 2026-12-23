import {getApi} from '../../../data';
import {authGeneration,authOwner} from '../../../data/authBoundary';
import {getThoughtApi} from '../../../data/parked-thoughts';
import {getQuickCaptureApi} from '../../../data/quick-captures';
import {getTaskApi} from '../../../data/tasks';
import {recentSession} from '../../../ui/v7/recentScope';
import type {EditorValue} from '../../cards/Editor';
import type {KeptNote} from './keptNotes';

function scope() {
  const session=recentSession();
  return ()=>{if(session!==recentSession()) throw Error('Your account changed.');};
}
async function verifySource(note:KeptNote,current:()=>void) {
  const source=note.kind==='thought'?await getThoughtApi().getThought(note.sourceId):
    await getQuickCaptureApi().read?.(note.sourceId);
  current();
  const sameCreated=source&&(note.kind==='thought'?Date.parse(source.createdAt)===Date.parse(note.createdAt):source.createdAt===note.createdAt);
  if(source?.version!==note.version || source.status!=='open' || !sameCreated ||
    ('text' in source ? source.text : source.body)!==note.text) throw Error('This note changed. Open it again.');
}

export async function taskFromNote(note:KeptNote,title:string,operationId:string) {
  const current=scope(),tasks=getTaskApi();
  const name=title.trim();
  if(!name || name.length>200) throw Error('Give the task a title of up to 200 letters.');
  if(note.kind!=='thought') {
    await verifySource(note,current);
    const {record}=await tasks.createTask({title:name,operationId});
    current();
    return {taskId:record.id,undo:async()=>{
      current();
      await tasks.deleteTask(record.id,record.version);
      current();
    }};
  }
  const thoughts=getThoughtApi();
  // The conversion has its own stable command envelope and checks the
  // thought version. No second createTask call, even after a lost reply.
  const {record:{task,thought},actionNo}=await thoughts.convertToTask(note.sourceId,note.version,{title:name});
  current();
  return {taskId:task.id,undo:async()=>{
    current();
    if(thoughts.mode==='demo') {
      const {undoDemoThoughtTask}=await import('../../../data/parked-thoughts/demo');
      current();
      undoDemoThoughtTask(thought.id,thought.version,task.id,task.version);
      return;
    }
    const {liveClient}=await import('../../../data/live/client');
    current();
    const owner=authOwner();
    if(!owner || !actionNo) throw Error('Check the task before Undo.');
    const {data,error}=await liveClient().rpc('undo_action',{p_user:owner,p_no:actionNo});
    current();
    if(error || data?.undone!==actionNo) throw Error('The task or thought changed.');
  }};
}

export type NoteCardInput=Pick<EditorValue,'projectSlug'|'front'|'back'|'type'|'kind'|'checkpointCode'|'tags'> & {operationId:string};
export async function cardFromNote(note:KeptNote,input:NoteCardInput) {
  const current=scope(),ownerId=authOwner(),generation=authGeneration(),api=getApi();
  await verifySource(note,current);
  const {tags,front,back,type,kind,projectSlug,checkpointCode,operationId}=input;
  const {noteNo}=await api.createNote({front,back,type,kind,projectSlug,checkpointCode,operationId});
  current();
  let card=await api.getCard(noteNo);
  current();
  if(card.note.status!=='active' || card.note.front!==front || card.note.back!==back ||
    card.note.type!==type || card.note.kind!==kind || card.note.projectSlug!==projectSlug ||
    card.note.checkpointCode!==(checkpointCode ?? null)) throw Error('The card changed.');
  const {noteId}=card.note;
  if(tags.length && JSON.stringify(card.note.tags)!==JSON.stringify(tags)) {
    if(card.note.version!==1) throw Error('The card changed.');
    await api.updateNote(noteNo,{tags},card.note.version,noteId);
    current();
    card=await api.getCard(noteNo);
    current();
    if(card.note.noteId!==noteId || card.note.version!==2 || JSON.stringify(card.note.tags)!==JSON.stringify(tags))
      throw Error('The card changed.');
  }
  const version=card.note.version;
  return {noteNo,undo:async()=>{
    current();
    const fresh=await api.getCard(noteNo);
    current();
    if(!version || fresh.note.version!==version || fresh.note.noteId!==noteId || fresh.note.status!=='active' ||
      fresh.history.length || fresh.comments.length) throw Error('The card changed.');
    await api.setNoteStatus(noteNo,'deleted',{noteId,expectedStatus:'active',expectedVersion:version,ownerId,generation});
    current();
  }};
}
