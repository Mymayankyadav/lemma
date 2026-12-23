import {authSignedOut} from '../../../data/authBoundary';
import {subscribeDeviceSession} from '../../../data/deviceSession';
import {outboxBinding} from '../../../data/outbox';
import {recentSession} from '../../../ui/v7/recentScope';

const prefix='lemma.notes.left.v1:';
const valid=(id:unknown):id is string=>typeof id==='string'&&/^(?:thought|capture):[^\s:]{1,100}$/.test(id);
let watching=false;
function watch(){
  if(watching||typeof window==='undefined')return;
  watching=true;
  subscribeDeviceSession(()=>{
    const current=outboxBinding();
    if(!authSignedOut()&&!current)return;
    try{
      for(const key of Object.keys(localStorage)){
        if(key.startsWith(prefix)&&(authSignedOut()||key!==prefix+current?.key))localStorage.removeItem(key);
      }
    }catch{/* The next open still requires its own current session key. */}
  });
}
function key(session:string){
  watch();
  if(session!==recentSession())throw Error('Reopen your notes.');
  const binding=outboxBinding();
  if(!binding)throw Error('Sign in again to keep this choice.');
  return prefix+binding.key;
}
/** Opaque source IDs only; no words, dates or note content are copied to this preference. */
export function notesLeft(session=recentSession()):Set<string>{
  const name=key(session);
  try{
    const rows:unknown=JSON.parse(localStorage.getItem(name)??'[]');
    return new Set(Array.isArray(rows)?rows.filter(valid):[]);
  }catch{return new Set();}
}
export function leaveNotes(ids:readonly string[],session=recentSession()):Set<string>{
  const name=key(session),left=notesLeft(session);
  for(const id of ids)if(valid(id))left.add(id);
  try{localStorage.setItem(name,JSON.stringify([...left]));}
  catch{throw Error('This choice could not be kept on this device.');}
  return left;
}
