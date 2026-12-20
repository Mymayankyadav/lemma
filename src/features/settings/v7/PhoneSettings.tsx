/**
 * N123 · settings that describe this Android phone, shown only inside the app: notification permission and on-time
 * alarms (Reminders), Study mode and the device calendar (Planning). They are device-local, never synced, and every
 * one is opt-in and off by default (Owner decision D13). AW3 adds "About this app" (Data and account).
 */
import {useCallback,useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {useQuery} from '@tanstack/react-query';
import {useLocation} from 'react-router';
import {authGeneration,onAccountChange} from '../../../data/authBoundary';
import {useDevicePrefValue} from '../../../platform/useDevicePref';
import {Sheet} from '../../../ui/v7/components';
import {useToast} from '../../../ui/Toast';
import {Group,InfoRow,LinkRow,SwitchRow,ValueRow} from './SettingsLists';
import type {DeviceCalendar,PermissionWord} from '../../../platform/bridge';
import {platformPort} from '../../../platform/port';
import {readDevicePref,releaseLinks,writeDevicePref} from '../../../platform/device';
import {requestNotificationPermission} from '../../../platform/permissions';
import {studyModeOnReturn} from '../../../platform/studyMode';
import {isFlagOn} from '../../../flags';
import {Banner,Skeleton,useSnackbar} from '../../../ui/v8';
import {SettingLink,SettingSwitch,SettingsGroup} from '../v8/SettingControls';
import {settingsValuesEqual,SettingsSaveError,useSettingsAutoSave} from '../v8/useSettingsAutoSave';

/** Re-read a native status now and whenever the learner comes back from system settings. */
function useStatus<T>(read:()=>Promise<T>,enabled=true):[T|null,()=>void]{
 const [value,setValue]=useState<T|null>(null);
 const revision=useRef(0);
 const refresh=useCallback(()=>{const request=++revision.current;
  void read().then(result=>{if(request===revision.current)setValue(result);},()=>{if(request===revision.current)setValue(null);});
 },[read]);
 useEffect(()=>{if(!enabled)return;
  refresh();const onShow=()=>{if(document.visibilityState==='visible')refresh();};
  document.addEventListener('visibilitychange',onShow);return ()=>{revision.current++;document.removeEventListener('visibilitychange',onShow);};},[enabled,refresh]);
 return [value,refresh];
}
const permissionWord=(value:PermissionWord|undefined)=>value==='granted'?'Allowed':value==='denied'?'Off':'Not asked yet';
const readNotificationStatus=async()=>(await platformPort.native()).notificationStatus();

export function useNativeNotificationLabels(enabled=true){
 const [status,refresh]=useStatus(readNotificationStatus,enabled);
 return {
  permission:status?permissionWord(status.permission):'Checking permission…',
  alarms:status?(status.exactAlarms?'Allowed':'Within a minute'):'Checking alarm access…',
  channelsBlocked:!!status?.channelsBlocked.length,
  refresh,
 };
}

export const busyCalendarSettingPrefix='busy-calendar-';
export const deviceCalendarLabel=(item:DeviceCalendar)=>item.name+(item.account&&item.account!==item.name?' · '+item.account:'');

export function busyCalendarsQuery(generation:number){
 return {queryKey:['settings-busy-calendars',generation] as const,networkMode:'always' as const,queryFn:async()=>{
  const {calendars}=await (await platformPort.native()).calendarList();
  return Array.isArray(calendars)?calendars:[];
 }};
}

export function PhoneReminders({remindersEnabled=true}:{remindersEnabled?:boolean}={}){
 return isFlagOn('v8Look')?<V8PhoneReminders remindersEnabled={remindersEnabled}/>:<LegacyPhoneReminders/>;
}

function LegacyPhoneReminders(){
 const read=useCallback(async()=>(await platformPort.native()).notificationStatus(),[]);
 const [status,refresh]=useStatus(read);
 return <Group title="On this phone" info="Lemma reminds you from this phone about cards due at your study time and about planned time blocks. Tutor and digest messages stay in the Inbox. Each kind has its own channel in Android settings.">
  <ValueRow label="Notifications" value={status?permissionWord(status.permission):'…'} hint={status?.channelsBlocked.length?'Some kinds are off in Android settings':undefined}
   onOpen={()=>{void (async()=>{
    if(status?.permission==='prompt'){await requestNotificationPermission();refresh();return;}
    await (await platformPort.native()).openNotificationSettings({});
   })();}}/>
  <ValueRow label="On-time alarms" value={!status?'…':status.exactAlarms?'On':'Within a minute'}
   onOpen={()=>{void platformPort.native().then(native=>native.openExactAlarmSettings());}}/>
 </Group>;
}

export function PhonePlanning(){
 return isFlagOn('v8Look')?<V8PhonePlanning/>:<LegacyPhonePlanning/>;
}

function LegacyPhonePlanning(){
 const notify=useToast();
 const readMode=useCallback(async()=>(await platformPort.native()).studyModeStatus(),[]);
 const readCalendar=useCallback(async()=>(await platformPort.native()).calendarStatus(),[]);
 const [mode,refreshMode]=useStatus(readMode),[calendar]=useStatus(readCalendar);
 const [sync,setSync]=useState(()=>readDevicePref('calendarSync',false)),[busy,setBusy]=useState<string[]>(()=>readDevicePref<string[]>('busyCalendars',[]));
 const [picking,setPicking]=useState<DeviceCalendar[]|null>(null);
 async function studyMode(on:boolean){
  const native=await platformPort.native();
  // AW9: remember the request, so coming back with access granted finishes it (one trip, not two).
  if(on&&!mode?.access){writeDevicePref('studyModeRequestedAt',Date.now());notify('Allow Lemma under “Do Not Disturb access”, then come back: Study mode turns on by itself.');await native.openStudyModeSettings();return;}
  await native.studyModeSetEnabled({enabled:on});writeDevicePref('studyMode',on);writeDevicePref('studyModeRequestedAt',null);refreshMode();
 }
 useEffect(()=>{
  const step=studyModeOnReturn(readDevicePref<number|null>('studyModeRequestedAt',null),mode,Date.now());
  if(step==='forget')writeDevicePref('studyModeRequestedAt',null);
  if(step!=='enable')return;
  void (async()=>{
   const native=await platformPort.native();
   await native.studyModeSetEnabled({enabled:true});writeDevicePref('studyMode',true);writeDevicePref('studyModeRequestedAt',null);
   notify('Study mode is on.',{tone:'success'});refreshMode();
  })().catch(()=>undefined);
 },[mode,notify,refreshMode]);
 async function calendarSync(on:boolean){
  const native=await platformPort.native();
  if(on){
   const permission=calendar?.permission==='granted'?'granted':(await native.calendarRequest()).permission;
   if(permission!=='granted'){notify('Lemma needs calendar access to show your blocks there. Nothing changed.',{tone:'danger'});return;}
   writeDevicePref('calendarSync',true);setSync(true);notify('Your time blocks will appear in a “Lemma” calendar.',{tone:'success'});
  }else{
   writeDevicePref('calendarSync',false);setSync(false);
   const {deleted}=await native.calendarRemoveAll().catch(()=>({deleted:0}));
   notify(deleted?'Removed '+deleted+' blocks from this phone’s calendar.':'Calendar sync is off.');
  }
 }
 async function pick(){
  const {calendars}=await (await platformPort.native()).calendarList();
  setPicking(Array.isArray(calendars)?calendars:[]);
 }
 function toggleBusy(id:string,on:boolean){
  const next=on?[...new Set([...busy,id])]:busy.filter(item=>item!==id);
  setBusy(next);writeDevicePref('busyCalendars',next);
 }
 return <Group title="On this phone" info="Study mode turns on Do Not Disturb while you focus and off when you pause or finish. Calendar sync writes your Lemma blocks to a “Lemma” calendar here; busy times you choose are read on this phone only and never uploaded.">
  <SwitchRow label="Study mode during focus" checked={!!mode?.enabled&&!!mode.access} onChange={on=>{void studyMode(on);}}/>
  <SwitchRow label="Show time blocks in this phone’s calendar" checked={sync} onChange={on=>{void calendarSync(on);}}/>
  {sync&&<ValueRow label="Avoid busy times from" value={busy.length?busy.length+(busy.length===1?' calendar':' calendars'):'None'} onOpen={()=>{void pick();}}/>}
  {picking&&<Sheet open onClose={()=>setPicking(null)} eyebrow="Planning" page="Planning" title="Avoid busy times from">
   {picking.length?<ul className="v7-settings-card v7-set-list">{picking.map(item=><SwitchRow key={item.id} label={item.name+(item.account&&item.account!==item.name?' · '+item.account:'')}
    checked={busy.includes(item.id)} onChange={on=>toggleBusy(item.id,on)}/>)}</ul>:<p className="v7-meta">No other calendars on this phone.</p>}
  </Sheet>}
 </Group>;
}

function V8PhoneReminders({remindersEnabled}:{remindersEnabled:boolean}){
 const {permission,alarms,channelsBlocked,refresh}=useNativeNotificationLabels(),snackbar=useSnackbar();
 return <SettingsGroup title="On this phone">
  <p className="v8-settings-note" data-setting-id="notification-permission">Notifications · {permission}
   {channelsBlocked&&' · Some notification kinds are off in Android settings'}</p>
  <SettingLink id="system-notification-settings" label="Open system notification settings" onOpen={()=>{
   void platformPort.native().then(native=>native.openNotificationSettings({})).then(refresh,
    ()=>snackbar.show({message:'Could not open Android notification settings.'}));
  }}/>
  <div className="v8-settings-actions" data-setting-id="on-time-alarms">
   <button className="v8-control" type="button" disabled={!remindersEnabled} onClick={()=>{
    void platformPort.native().then(native=>native.openExactAlarmSettings()).then(refresh,
     ()=>snackbar.show({message:'Could not open Android alarm settings.'}));
   }}>On-time alarms</button>
   <p className="v8-settings-note">{alarms}</p>
  </div>
 </SettingsGroup>;
}

function V8PhonePlanning(){
 const snackbar=useSnackbar();
 const location=useLocation();
 const target=new URLSearchParams(location.search).get('setting');
 const generation=useSyncExternalStore(onAccountChange,authGeneration,authGeneration);
 const readMode=useCallback(async()=>(await platformPort.native()).studyModeStatus(),[]);
 const readCalendar=useCallback(async()=>(await platformPort.native()).calendarStatus(),[]);
 const [mode,refreshMode]=useStatus(readMode),[calendar,refreshCalendar]=useStatus(readCalendar);
 const [picking,setPicking]=useState(false);
 const modeEdit=useSettingsAutoSave({value:!!mode?.enabled&&mode.access,persist:async enabled=>{
  const native=await platformPort.native();
  await native.studyModeSetEnabled({enabled});
  writeDevicePref('studyMode',enabled);writeDevicePref('studyModeRequestedAt',null);refreshMode();
 }});
 const syncSource=useDevicePrefValue('calendarSync',false);
 const syncEdit=useSettingsAutoSave({value:syncSource,persist:async(enabled,previous)=>{
  const native=await platformPort.native();
  if(enabled){
   const permission=calendar?.permission==='granted'?'granted':(await native.calendarRequest()).permission;
   refreshCalendar();
   if(permission!=='granted')throw new SettingsSaveError('Allow calendar access to show Lemma time blocks there.');
  }
  writeDevicePref('calendarSync',enabled);
  try{
   if(readDevicePref('calendarSync',false)!==enabled)throw new Error('Calendar preference was not saved');
   if(!enabled)await native.calendarRemoveAll();
  }catch(error){writeDevicePref('calendarSync',previous);throw error;}
 }});
 const busySource=useDevicePrefValue<string[]>('busyCalendars',[]);
 const busyEdit=useSettingsAutoSave({value:busySource,equal:settingsValuesEqual,persist:next=>{
  writeDevicePref('busyCalendars',next);
  if(!settingsValuesEqual(readDevicePref<string[]>('busyCalendars',[]),next))throw new Error('Calendar preference was not saved');
 }});
 const calendars=useQuery({...busyCalendarsQuery(generation),enabled:syncEdit.value&&picking});
 useEffect(()=>{
  if(target?.startsWith(busyCalendarSettingPrefix))setPicking(true);
 },[location.key,target]);
 useEffect(()=>{
  const step=studyModeOnReturn(readDevicePref<number|null>('studyModeRequestedAt',null),mode,Date.now());
  if(step==='forget'||step==='enable')writeDevicePref('studyModeRequestedAt',null);
  if(step==='enable')void modeEdit.save(true);
 },[mode]);
 async function toggleStudyMode(on:boolean){
  if(!on||mode?.access){void modeEdit.save(on);return;}
  try{
   writeDevicePref('studyModeRequestedAt',Date.now());
   await (await platformPort.native()).openStudyModeSettings();
   snackbar.show({message:'Allow Lemma under Do Not Disturb access, then return to turn on Study mode.'});
  }catch{writeDevicePref('studyModeRequestedAt',null);snackbar.show({message:'Could not open Android Study mode settings.'});}
 }
 return <SettingsGroup title="On this phone">
  <SettingSwitch id="study-mode" label="Study mode during focus" checked={modeEdit.value} disabled={!mode} onChange={on=>void toggleStudyMode(on)}/>
  <SettingSwitch id="calendar-sync" label="Show time blocks in this phone’s calendar" checked={syncEdit.value} onChange={on=>void syncEdit.save(on)}/>
  {syncEdit.value&&<>
   <SettingLink id="busy-calendars" label="Avoid busy times from" value={busyEdit.value.length?`${busyEdit.value.length} ${busyEdit.value.length===1?'calendar':'calendars'}`:'None'}
    onOpen={()=>setPicking(open=>!open)}/>
   {picking&&<>
    {calendars.isPending&&<Skeleton label="Loading calendars" rows={1}/>}
    {calendars.isError&&<Banner kind="error" title="Could not read calendars on this phone" onRetry={()=>void calendars.refetch()}/>}
    {calendars.data?.map(item=><SettingSwitch key={item.id} id={busyCalendarSettingPrefix+item.id} label={deviceCalendarLabel(item)}
     checked={busyEdit.value.includes(item.id)} onChange={on=>void busyEdit.save(current=>on?[...new Set([...current,item.id])]:current.filter(id=>id!==item.id))}/>)}
    {calendars.isSuccess&&!calendars.data.length&&<p className="v8-settings-note">No other calendars on this phone.</p>}
   </>}
  </>}
 </SettingsGroup>;
}

/**
 * AW3 (v7 UX audit r3, Owner decision E15): the app has no store and no updater, and every web fix reaches the phone
 * only with a new APK on GitHub Releases. This group shows the installed version, opens the newest release ("Check for
 * updates") and this version's release ("What changed"). N157 adds the second stage: one quiet check a day, whose
 * result names the newer version here and puts a dot on Settings (privacy page: "Updates in the Android app").
 */
export function PhoneAbout(){
 const read=useCallback(async()=>{const {App}=await import('@capacitor/app');return App.getInfo();},[]);
 const [info]=useStatus(read);
 const links=releaseLinks(info?.version),update=useDevicePrefValue<number|null>('updateAvailable',null);
 const open=(url:string)=>{void import('@capacitor/browser').then(({Browser})=>Browser.open({url})).catch(()=>window.open(url,'_blank','noopener'));};
 if(isFlagOn('v8Look'))return <SettingsGroup title="About this app" id="about-app">
  <p className="v8-settings-note" data-setting-id="app-version">Version {info?.version??'…'}</p>
  <SettingLink id="check-for-updates" label="Check for updates" value={update?'Lemma 2.0.'+update+' is available':'Opens the newest release'} onOpen={()=>open(links.latest)}/>
  {links.thisVersion&&<SettingLink id="release-notes" label={'What changed in '+info!.version} onOpen={()=>open(links.thisVersion!)}/>}
 </SettingsGroup>;
 return <Group title="About this app" info="Lemma for Android is installed from GitHub Releases. A newer Lemma.apk installs over this one and keeps your data.">
  <InfoRow label="Version" value={info?.version??'…'}/>
  {/* AW3 second stage (E15): the day's quiet check found a newer APK. */}
  <LinkRow label="Check for updates" hint={update?'Lemma 2.0.'+update+' is available':'Opens the newest release'} onOpen={()=>open(links.latest)}/>
  {links.thisVersion&&<LinkRow label={'What changed in '+info!.version} onOpen={()=>open(links.thisVersion!)}/>}
 </Group>;
}
