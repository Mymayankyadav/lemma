import {authGeneration,authOwner,authSignedOut,onAccountChange} from '../../../data/authBoundary';
import {readDeviceSession,subscribeDeviceSession} from '../../../data/deviceSession';
import {getDemoProfile,getMode} from '../../../data/mode';
import {isFlagOn} from '../../../flags';
import {uploadProblem} from './model';

const lifetime=2*60*1000;
type Staged={id:string;file:File;pathSlug:string|null;scope:string;generation:number;expires:number;revision:number};
let pending:Staged|null=null;
let revision=0;
let watching=false;
const enabled=()=>isFlagOn('lineLook')&&isFlagOn('fileIntake')&&isFlagOn('reader');

function scope(){
  if(getMode()==='demo')return 'demo:'+getDemoProfile();
  const session=readDeviceSession();
  return !authSignedOut()&&session&&session.ownerId===authOwner()?session.ownerId+':'+session.sessionId:null;
}
function watch(){
  if(watching)return;
  watching=true;
  const clear=()=>{
    if(pending&&(pending.scope!==scope()||pending.generation!==authGeneration()))pending=null;
  };
  onAccountChange(clear);
  subscribeDeviceSession(clear);
}
function pathFrom(page:string){
  const match=/^\/p\/([^/?#]+)(?:[/?#]|$)/.exec(page);
  try{return match?decodeURIComponent(match[1]):null;}catch{return null;}
}

/** The caller resolves an eligible intake reference first. Only an opaque key enters navigation state. */
export function stageLibrary(file:File,sourcePage:string):{to:string;state:{lineBook:string}}{
  if(!enabled())throw Error('Open Library to add a file.');
  const owner=scope();
  if(!owner)throw Error('Open your account again.');
  const problem=uploadProblem(file);
  if(problem)throw Error(problem);
  watch();
  const id=crypto.randomUUID();
  pending={id,file,pathSlug:pathFrom(sourcePage),scope:owner,generation:authGeneration(),expires:Date.now()+lifetime,revision:++revision};
  setTimeout(()=>{if(pending?.id===id)pending=null;},lifetime);
  return {to:'/read',state:{lineBook:id}};
}

/** Consume once; the import sheet checks the same boundary again before its explicit Add action. */
export function takeLibraryStage(id:string){
  const staged=pending;
  if(!staged||staged.id!==id)return null;
  pending=null;
  const current=()=>enabled()&&staged.scope===scope()&&staged.generation===authGeneration()&&
    staged.revision===revision&&Date.now()<staged.expires;
  if(!current())return null;
  return {file:staged.file,pathSlug:staged.pathSlug,current};
}
