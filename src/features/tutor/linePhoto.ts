import {onAccountChange} from '../../data/authBoundary';
import {fileBarEnabled} from '../../data/attachments/lineFiles';
import {image,propose,type Intake} from '../../data/attachments/intake';
import {isFlagOn} from '../../flags';
import {recentSession} from '../../ui/v7/recentScope';
import {tutorHref} from './tutorHref';

type Token={linePhoto:string};
type Waiting={id:string;owner:string;expires:number;file:File;path:string;current:()=>boolean};
let waiting:Waiting|undefined,expires:ReturnType<typeof setTimeout>|undefined;
export function clearLinePhoto() {
  waiting=undefined;
  clearTimeout(expires);
}
onAccountChange(clearLinePhoto);
if (typeof window!=='undefined') {
  window.addEventListener('lemma:locked',clearLinePhoto);
  window.addEventListener('pagehide',clearLinePhoto);
}
const permitted=()=>fileBarEnabled()&&isFlagOn('tutorThreads')&&isFlagOn('tutorScratch');

/** This handoff only populates the local photo editor. The URL/state may
 * outlive the photo. Back and reload cannot attach the same picture twice. */
export async function stageTutorPhoto(draft:Intake,revision:number,ref:string,slug:string,step:string) {
  const item=draft.get().items.find(row=>row.ref===ref);
  if (!permitted() || !slug || !step || !item || !image(item) || !propose([item],'localTab').acceptedRefs.length)
    throw Error('Pick a photo.');
  const owner=recentSession();
  const file=await draft.resolveOne('localTab',revision,ref);
  if (!permitted() || !draft.current() || draft.get().revision!==revision || owner!==recentSession())
    throw Error('Pick again.');
  const path=tutorHref(slug,step),id=crypto.randomUUID();
  clearLinePhoto();
  waiting={id,path,file,owner,current:draft.current,expires:Date.now()+60_000};
  expires=setTimeout(clearLinePhoto,60_000);
  return {to:path,state:{linePhoto:id} satisfies Token};
}
export function takeLinePhoto(state:unknown,path:string) {
  if (!waiting || !state || typeof state!=='object' || !('linePhoto' in state) ||
      state.linePhoto!==waiting.id || path!==waiting.path) return;
  const next=waiting;
  clearLinePhoto();
  if (permitted()&&next.owner===recentSession()&&next.current()&&next.expires>Date.now()) return next.file;
}
