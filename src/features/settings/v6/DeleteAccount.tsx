// N103: deliberate live-account deletion request. Backend owns all deletion.
import {useRef,useState} from 'react';
import {useNavigate} from 'react-router';
import {getMode} from '../../../data/mode';
import {authGeneration,authOwner} from '../../../data/authBoundary';
import {liveClient} from '../../../data/live/client';
import {removeDeletedOwnerTutorData} from '../../../data/tutor/local-storage';
import {useToast} from '../../../ui/Toast';
import {captureSettingsOwner,isSettingsOwnerCurrent,settingsOwnerClient} from '../v8/settingsOwnerWrite';
export const DELETE_CONFIRMATION='DELETE MY ACCOUNT';
export function canDeleteAccount(confirm:string,exported:boolean,busy:boolean,mode:string){
 return mode==='live'&&!busy&&exported&&confirm===DELETE_CONFIRMATION;
}
/** V43: the deletion request, shared by this (v6) section and the v7 Data and account sheet. Backend owns all deletion. */
export function useAccountDeletion(bindOwner=false){
 const mode=getMode(),navigate=useNavigate(),notify=useToast();
 const scope=bindOwner?captureSettingsOwner():null;
 const [confirmation,setConfirmation]=useState('');
 const [exported,setExported]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const pending=useRef(false);
 async function requestDeletion(){
  if(!canDeleteAccount(confirmation,exported,busy,mode)||pending.current)return;
  pending.current=true;
  setBusy(true);setError('');
  try{
   const owner=liveClient();
   const ownerId=authOwner(),generation=authGeneration();
   const bound=scope?await settingsOwnerClient(scope):null;
   const response=await (bound?.db??owner).functions.invoke('account-delete',{
    body:{confirmation:DELETE_CONFIRMATION,exportAcknowledged:true},
   });
   bound?.verify();
   if(response.error||response.data?.deleted!==true)
    throw Error('Could not verify complete account deletion. Your account may still exist.');
   if(authGeneration()!==generation||authOwner()!==ownerId){
    notify('Account deleted. Local Pad, tutor and Money data may remain on this device because the active account changed.');
    return;
   }
   // Fence tutor callbacks synchronously, then clear each device store before signing out.
   const [tutorRemoved,padsRemoved,moneyRemoved,moneyIntakeRemoved]=await Promise.all([
    !ownerId||removeDeletedOwnerTutorData(ownerId,generation),
    !ownerId||import('../../pad/padCheckpoint').then(pad=>pad.removeDeletedOwnerPads(ownerId,generation)).catch(()=>false),
    !ownerId||import('../../../data/money/outbox').then(money=>money.removeDeletedOwnerMoneyOutbox(ownerId,generation)).catch(()=>false),
    !ownerId||import('../../../platform/money').then(money=>money.removeDeletedOwnerMoneyIntake(ownerId,generation)).catch(()=>false),
   ]);
   const remaining=[!(tutorRemoved&&padsRemoved)&&'local Pad and tutor data',!moneyRemoved&&'pending Money entries'].filter(Boolean).join(' and ');
   if(authGeneration()!==generation||authOwner()!==ownerId)return;
   bound?.verify();
   await owner.auth.signOut();
   if(bound&&authOwner()&&authOwner()!==ownerId)return;
   const alertNotice=!moneyIntakeRemoved?' Clear Lemma’s app storage in Android settings to remove the remaining alert data.':'';
   const siteNotice=remaining?` Clear this site’s storage to remove remaining ${remaining}.`:'';
   const cleanupNotice=siteNotice+alertNotice;
   notify(cleanupNotice?`Account deleted.${cleanupNotice}`:'Account deleted',{tone:cleanupNotice?'normal':'success'});
   navigate('/sign-in',{replace:true});
  }catch(e){
   if(!scope||isSettingsOwnerCurrent(scope))setError(e instanceof Error?e.message:'Account deletion could not be verified');
  }finally{pending.current=false;setBusy(false)}
 }
 return {mode,confirmation,setConfirmation,exported,setExported,busy,error,requestDeletion,allowed:canDeleteAccount(confirmation,exported,busy,mode)};
}
export default function DeleteAccount({onExport}:{onExport:()=>void}){
 const {mode,confirmation,setConfirmation,exported,setExported,busy,error,requestDeletion}=useAccountDeletion();
 return <section aria-label="Delete account" className="mt-5 border-t border-edge pt-4">
  <h3 className="text-body font-semibold text-[var(--danger)]">Delete account</h3>
  <p className="mt-2 text-label text-ink-2">
   Permanently delete your study record, uploaded files, connector access and sign-in.
   This cannot be undone. Export a copy before continuing.
  </p>
  <button type="button" onClick={onExport} className="mt-2 inline-flex min-h-11 items-center text-label font-semibold underline">
   Open export settings
  </button>
  <label className="mt-2 flex min-h-11 items-center gap-2 text-label">
   <input type="checkbox" checked={exported} disabled={busy||mode!=='live'}
    onChange={e=>setExported(e.target.checked)}/>
   I have downloaded or deliberately declined an export.
  </label>
  <label className="mt-2 block text-label">
   Type <strong>{DELETE_CONFIRMATION}</strong> to confirm permanent deletion
   <input className="mt-2 min-h-11 w-full rounded-ctl border border-edge bg-fill-1 p-3"
    aria-label="Type delete confirmation" autoComplete="off" value={confirmation}
    disabled={busy||mode!=='live'}
    onChange={e=>setConfirmation(e.target.value)}/>
  </label>
  {mode!=='live'&&<p role="status" className="text-caption">Demo data cannot delete a live account.</p>}
  {error&&<p role="alert" className="mt-2 text-label text-[var(--danger)]">{error}</p>}
  <button type="button" className="mt-3 min-h-11 rounded-ctl border border-[var(--danger)] px-4 text-label font-semibold text-[var(--danger)] disabled:opacity-50"
   disabled={!canDeleteAccount(confirmation,exported,busy,mode)}
   onClick={()=>{void requestDeletion()}}>
   {busy?'Deleting account…':'Delete account permanently'}
  </button>
 </section>;
}
