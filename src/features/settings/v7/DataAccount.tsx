import {useState,useSyncExternalStore} from 'react';
import {Link} from 'react-router';
import {Download,FileText,LogOut,Trash2} from 'lucide-react';
import {Button,Checkbox,Field,Sheet} from '../../../ui/v7/components';
import {Checkbox as V8Checkbox, Sheet as V8Sheet} from '../../../ui/v8';
import {countMoneyOutbox,moneyOutboxBinding} from '../../../data/money/outbox';
import {authGeneration,onAccountChange} from '../../../data/authBoundary';
import {useAuth} from '../../../data/hooks';
import {useBackup} from '../v6/Export';
import {DELETE_CONFIRMATION,useAccountDeletion} from '../v6/DeleteAccount';
import {AccountDeletionSummary} from '../v8/AccountDeletionSummary';
import {SettingsGroup} from '../v8/SettingControls';
import {Group} from './SettingsLists';
import {InfoTip} from '../../../ui/v7/InfoTip';
import {isFlagOn} from '../../../flags';

const sharedBackup="Your backup is in Android's share sheet. Choose Files to keep it on this phone.";
type AccountProps={demo:boolean;onSignOut:()=>void;signingOut:boolean};

export function DataAccount(props:AccountProps){
 return isFlagOn('v8Look')?<V8DataAccount {...props}/>:<LegacyDataAccount {...props}/>;
}

function useAccountSignOut(deviceMoney:boolean,onSignOut:()=>void){
 const [checkingSignOut,setCheckingSignOut]=useState(false);
 const [pendingSignOut,setPendingSignOut]=useState<{count:number|null;binding:string}|null>(null);
 async function signOut(){
  const binding=deviceMoney?moneyOutboxBinding():null;
  if(!binding){onSignOut();return;}
  setCheckingSignOut(true);
  try{
   const count=await countMoneyOutbox();
   if(binding!==moneyOutboxBinding())return;
   if(count) setPendingSignOut({count,binding});
   else onSignOut();
  }catch{
   if(binding===moneyOutboxBinding())setPendingSignOut({count:null,binding});
  }finally{setCheckingSignOut(false);}
 }
 return {checkingSignOut,pendingSignOut,setPendingSignOut,signOut};
}

/**
 * V43 (v7 UX audit r3): Settings › Data and account was the old form inside a v7 page (12 px text in seven places, a
 * serif v7 does not load, a 13 px native checkbox, an underlined link and "Download a backup" three times). It is now
 * three grouped lists in the kit's sizes: Account (sign out), Export (one row, one sentence, one button) and Delete
 * account, whose confirmation moves into a sheet with the kit's checkbox and field.
 */
function LegacyDataAccount({demo,onSignOut,signingOut}:AccountProps){
 const backup=useBackup();
 const deletion=useAccountDeletion();
 const [confirming,setConfirming]=useState(false);
 const padAvailable=isFlagOn('padLocal');
 const devicePads=!demo&&padAvailable;
 const deviceMoney=!demo&&isFlagOn('money');
 const {checkingSignOut,pendingSignOut,setPendingSignOut,signOut}=useAccountSignOut(deviceMoney,onSignOut);
 return <div className="v7-settings-body v7-data">
  <Group title="Account" info={demo?'You are exploring the example workspace. Sign in with Google to open your own record.':undefined}>
   <li className="v7-data-row"><span className="v7-set-text"><span className="v7-set-label">{demo?'Example workspace':'Your study record'}</span></span>
    <Button small loading={signingOut||checkingSignOut} onClick={()=>void signOut()}><LogOut aria-hidden="true"/>Sign out</Button></li>
  </Group>
  {padAvailable&&<Group title="Device notes">
   <li className="v7-data-row"><span className="v7-set-text"><span className="v7-set-label">Saved Pad notes<InfoTip label="Saved Pad notes">Open or export notes and drawings saved on this device.</InfoTip></span></span>
    <Link className="v7-button v7-secondary v7-small" to="/pad">Open saved notes</Link></li>
  </Group>}
  <Group title="Export">
   <li className="v7-data-row"><span className="v7-set-text"><span className="v7-set-label">Backup<InfoTip label="Backup">{backup.app?'A JSON copy of your whole record. Android asks where to keep it: Files keeps it on this phone; Drive or email keeps a copy elsewhere.'
     :'A JSON copy of your whole record. Keep it somewhere only you can open.'}{devicePads&&' Includes saved Local Pad revisions on this device.'}</InfoTip></span></span>
    <Button small loading={backup.busy} onClick={()=>{void backup.run();}}><Download aria-hidden="true"/>{backup.busy?'Preparing backup…':backup.label}</Button></li>
   {!confirming&&backup.shared&&<li className="v7-data-status" role="status">{sharedBackup}</li>}
   {!confirming&&backup.error&&<li className="v7-data-status" role="alert">{backup.error}</li>}
  </Group>
  <Group title="Delete account">
   <li className="v7-data-row"><span className="v7-set-text"><span className="v7-set-label">Delete account<InfoTip label="Delete account">Removes your study record, files, tutor connection and sign-in for good.</InfoTip></span></span>
    <Button small destructive onClick={()=>setConfirming(true)}><Trash2 aria-hidden="true"/>Delete…</Button></li>
  </Group>
  <Sheet open={confirming} onClose={()=>setConfirming(false)} eyebrow="Data and account" page="Data and account" title="Delete your account?"
   footer={<><Button variant="ghost" onClick={()=>setConfirming(false)}>Keep account</Button>
    <Button variant="primary" destructive loading={deletion.busy} disabled={!deletion.allowed} onClick={()=>{void deletion.requestDeletion();}}>Delete account permanently</Button></>}>
   <div className="v7-data-sheet">
    <p>This permanently deletes your study record, uploaded files, tutor connection and sign-in. It cannot be undone.{devicePads&&' Saved Local Pads on this device are also removed. Clear Pad data on your other devices separately.'}{deviceMoney&&' Pending Money entries on this device are also removed. Review them in Spend before deleting your account.'}</p>
    <Button onClick={()=>{void backup.run();}} loading={backup.busy}><Download aria-hidden="true"/>{backup.label} first</Button>
    {backup.shared&&<p className="v7-meta" role="status">{sharedBackup}</p>}
    {backup.error&&<p className="v7-error" role="alert">{backup.error}</p>}
    <Checkbox label="I have a backup, or I chose not to keep one." checked={deletion.exported} disabled={deletion.busy||deletion.mode!=='live'} onChange={deletion.setExported}/>
    <Field label={'Type '+DELETE_CONFIRMATION+' to confirm'} aria-label="Type delete confirmation" autoComplete="off" value={deletion.confirmation}
     disabled={deletion.busy||deletion.mode!=='live'} onChange={event=>deletion.setConfirmation(event.target.value)}/>
    {deletion.mode!=='live'&&<p className="v7-meta" role="status">The example workspace has no account to delete.</p>}
    {deletion.error&&<p className="v7-error" role="alert">{deletion.error}</p>}
   </div>
  </Sheet>
  {pendingSignOut&&pendingSignOut.binding===moneyOutboxBinding()&&<Sheet open onClose={()=>setPendingSignOut(null)} title="Pending money entries"
   footer={<><Link className="v7-button v7-secondary" to="/money/spend">Review in Spend</Link>
    <Button variant="primary" onClick={()=>{if(pendingSignOut.binding!==moneyOutboxBinding())return;setPendingSignOut(null);onSignOut();}}>Sign out and keep entries</Button></>}>
   <p>{pendingSignOut.count===null?'We could not check your saved entries.':`${pendingSignOut.count} ${pendingSignOut.count===1?'entry is':'entries are'} waiting on this device.`} Pending entries stay encrypted here. Sign back into this account to review them in Spend.</p>
  </Sheet>}
 </div>;
}

function V8DataAccount({demo,onSignOut,signingOut}:AccountProps){
 const auth=useAuth(),backup=useBackup();
 const generation=useSyncExternalStore(onAccountChange,authGeneration,authGeneration);
 const [confirmationGeneration,setConfirmationGeneration]=useState<number|null>(null);
 const confirming=confirmationGeneration===generation;
 const padAvailable=isFlagOn('padLocal');
 const deviceMoney=!demo&&isFlagOn('money');
 const {checkingSignOut,pendingSignOut,setPendingSignOut,signOut}=useAccountSignOut(deviceMoney,onSignOut);
 const backupLabel=backup.app?'Share a backup':'Download a backup';
 return <div className="v7-settings-body">
  <SettingsGroup title="Account" id="account">
   <div>
    <strong>{demo?'Demo workspace':auth.data?.email??'Your account'}</strong>
    <p className="v8-settings-note">{demo?'Sign in to open your own workspace.':'Signed in with Google'}</p>
   </div>
   <div className="v8-settings-actions" data-setting-id="sign-out">
    <button type="button" className="v8-control" disabled={signingOut||checkingSignOut} onClick={()=>void signOut()}>
     <LogOut size={18} aria-hidden="true"/>{checkingSignOut?'Checking pending entries…':'Sign out'}
    </button>
   </div>
  </SettingsGroup>
  <SettingsGroup title={padAvailable?'Local notes and backup':'Backup'}>
   {padAvailable&&<div className="v8-settings-actions" data-setting-id="device-notes">
    <Link className="v8-control" to="/pad"><FileText size={18} aria-hidden="true"/>Open saved notes</Link>
   </div>}
   <div data-setting-id="backup">
    <p className="v8-settings-note">Export a JSON copy of your workspace{!demo&&padAvailable?' and saved Pad notes on this device':''}.</p>
    <div className="v8-settings-actions">
     <button className="v8-control" type="button" disabled={backup.busy} onClick={()=>void backup.run()}><Download size={18} aria-hidden="true"/>{backup.busy?'Preparing backup…':backupLabel}</button>
    </div>
   </div>
   {backup.shared&&!confirming&&<p className="v8-settings-note" role="status">{sharedBackup}</p>}
   {backup.error&&!confirming&&<p role="alert">{backup.error}</p>}
  </SettingsGroup>
  <SettingsGroup title="Delete account" id="delete-account" note="Permanently remove your workspace and sign-in.">
   <div className="v8-settings-actions">
    <button type="button" className="v8-control v8-settings-danger" onClick={()=>setConfirmationGeneration(generation)}>
     <Trash2 size={18} aria-hidden="true"/>Delete account
    </button>
   </div>
  </SettingsGroup>
  {confirming&&<DeleteAccountSheet generation={generation} demo={demo} backup={backup} backupLabel={backupLabel}
   onClose={()=>setConfirmationGeneration(null)} devicePads={!demo&&padAvailable} deviceMoney={deviceMoney}/>}
  <V8Sheet open={!!pendingSignOut&&pendingSignOut.binding===moneyOutboxBinding()} onClose={()=>setPendingSignOut(null)} title="Pending money entries" cancelLabel="Stay signed in">
   <p>{pendingSignOut?.count===null?'We could not check your saved entries.':`${pendingSignOut?.count} ${pendingSignOut?.count===1?'entry is':'entries are'} waiting on this device.`} Pending entries stay encrypted here. Sign back into this account to review them in Spend.</p>
   <div className="v8-settings-actions">
    <Link className="v8-control" to="/money/spend">Review in Spend</Link>
    <button type="button" className="v8-control v8-primary" onClick={()=>{if(pendingSignOut?.binding!==moneyOutboxBinding())return;setPendingSignOut(null);onSignOut();}}>Sign out and keep entries</button>
   </div>
  </V8Sheet>
 </div>;
}

function DeleteAccountSheet({generation,demo,backup,backupLabel,onClose,devicePads,deviceMoney}:{
 generation:number;demo:boolean;backup:ReturnType<typeof useBackup>;backupLabel:string;onClose:()=>void;devicePads:boolean;deviceMoney:boolean;
}){
 const deletion=useAccountDeletion(true);
 return <V8Sheet open onClose={()=>{if(!deletion.busy)onClose();}} title="Delete your account?" cancelLabel="Keep account" initialDetent="full">
  <div className="v7-data-sheet">
   <p><strong>Account deletion is permanent.</strong> It removes your workspace and sign-in and revokes chat and site access.</p>
   <AccountDeletionSummary demo={demo} generation={generation}/>
   {(devicePads||deviceMoney)&&<p className="v8-settings-note">{devicePads&&'Saved Pads on this device are removed. Clear Pad data on other devices separately. '}{deviceMoney&&'Pending Money entries on this device are removed. Review them in Spend before deleting your account.'}</p>}
   <div className="v8-settings-actions">
    <button type="button" className="v8-control" disabled={backup.busy||deletion.busy} onClick={()=>void backup.run()}><Download size={18} aria-hidden="true"/>{backup.busy?'Preparing backup…':`${backupLabel} first`}</button>
   </div>
   {backup.shared&&<p role="status" className="v8-settings-note">{sharedBackup}</p>}
   {backup.error&&<p role="alert">{backup.error}</p>}
   <V8Checkbox label="I have a backup, or I chose not to keep one." checked={deletion.exported} disabled={deletion.busy} onChange={deletion.setExported}/>
   <label className="v8-setting-field">Type <strong>{DELETE_CONFIRMATION}</strong> to confirm
    <input type="text" className="v8-control v8-setting-input" aria-label="Type delete confirmation" autoComplete="off" spellCheck={false} disabled={deletion.busy}
     value={deletion.confirmation} onChange={event=>deletion.setConfirmation(event.currentTarget.value)}/>
   </label>
   {demo&&<p role="status" className="v8-settings-note">Deletion requires a signed-in account.</p>}
   {deletion.error&&<p role="alert">{deletion.error}</p>}
   <div className="v8-settings-actions">
    <button type="button" className="v8-control v8-settings-danger" disabled={demo||!deletion.allowed} onClick={()=>void deletion.requestDeletion()}>
     {deletion.busy?'Deleting account…':'Delete account permanently'}
    </button>
   </div>
  </div>
 </V8Sheet>;
}
