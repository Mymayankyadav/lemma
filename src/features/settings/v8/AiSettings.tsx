import {useState,type FormEvent} from 'react';
import {Link} from 'react-router';
import {useQueryClient} from '@tanstack/react-query';
import {useSettings} from '../../../data/hooks';
import {v12On} from '../../../ui/v12/flag';
import {isFlagOn} from '../../../flags';
import {useMoneySnapshot} from '../../../data/money/queries';
import {useMoneyLocked} from '../../money/appLock';
import {getMode} from '../../../data/mode';
import type {AiTag,AiWatch,AiPolicy,AiCommand,AiMailData,MoneyExclusions} from '../../../data/ai-inbox';
import type {SearchSetting} from './settingsIndex';
import {Button,Skeleton} from '../../../ui/v7/components';
import {useAiCommand,useAiSettings} from '../../proposals/useAiInbox';
import {useSettingsOwnerMutation,writeOwnerSettings} from './settingsOwnerWrite';
import '../../proposals/aiInbox.css';

type Save=(command:AiCommand)=>void;
export function aiSettingsSearchRows(enabled:boolean):SearchSetting[]{
 return enabled?[{id:'section-ai',label:'AI',breadcrumb:['Settings'],href:'/settings?section=ai',anchor:'settings-section-heading',
  synonyms:'AI processing intake connector tags watches approval rules merchant account exclusions run history pause automation mail'}]:[];
}
export const demoAiSettings:AiMailData['settings']={
 tags:[{id:'demo-seminar',name:'Seminar',description:'Seminar announcements',color:'grey',ai_applies:true,watch:false,rule_kind:'seminar',created_by:'owner'}],
 watches:[{id:'demo-watch',title:'Upcoming seminars',criteria:'Watch for seminar announcements',tag_ids:['demo-seminar'],status:'No updates yet',active:true,last_checked_at:null,next_check_hint:null}],
 policies:[],runs:[],paused:false,
};
const defaults=[{family:'life',kind:'tag',origin:'*'},{family:'life',kind:'watch',origin:'*'},{family:'life',kind:'task',origin:'mail'},{family:'money',kind:'spending',origin:'*'},{family:'money',kind:'categorise',origin:'*'},{family:'study',kind:'card',origin:'*'},{family:'study',kind:'plan',origin:'*'}];
const autoKinds=new Set(['life:tag','life:watch','life:task','money:spending','money:categorise']);
export function ApprovalRules({policies,save,busy}:{policies:AiPolicy[];save:Save;busy:boolean}){
 const rows=[...policies,...defaults.filter(item=>!policies.some(p=>p.family===item.family&&p.kind===item.kind&&p.origin===item.origin&&!p.tag_id)).map(item=>({...item,id:item.family+':'+item.kind,tag_id:null,mode:item.kind==='watch'||!autoKinds.has(item.family+':'+item.kind)?'ask' as const:'auto' as const,daily_cap:null,expires_at:null}))];
 return <section><h2>Approval rules</h2><p>Access: Always ask</p><p>Never automatic: sending messages, paying or moving money, deleting, sharing.</p><p>Daily caps reset at midnight UTC. Only supported, undoable requests with sufficient confidence can be automatic.</p>
 {rows.filter(row=>row.family!=='access'&&row.family!=='browser').map(row=><div key={row.id} className="ai-settings-form"><label>{row.family} · {row.kind} · {row.origin}{row.tag_id?' · tag-specific':''}
  <select value={row.mode} disabled={busy} onChange={event=>save({name:'ai_set_policy',args:{p_family:row.family,p_kind:row.kind,p_origin:row.origin,p_mode:event.target.value as AiPolicy['mode'],p_daily_cap:row.daily_cap,p_expires_at:row.expires_at,p_tag_id:row.tag_id}})}>
   <option value="ask">Ask</option>{(autoKinds.has(row.family+':'+row.kind)||row.mode!=='ask')&&<option value="auto" disabled={!autoKinds.has(row.family+':'+row.kind)}>Auto</option>}
   {row.mode==='auto_and_tell'&&<option value="auto_and_tell">Auto and tell</option>}
  </select></label>{row.daily_cap!==null&&<small>Cap: {row.daily_cap} per UTC day</small>}{row.expires_at&&<small>Expires {new Date(row.expires_at).toLocaleString()}</small>}</div>)}
 </section>;
}
export function MoneyExclusionEditor({value,accounts,save,busy}:{
 value:MoneyExclusions;accounts:ReadonlyArray<{id:string;label:string}>;save:Save;busy:boolean;
}){
 const [problem,setProblem]=useState('');
 // Keep previously saved exclusions even when an archived account is missing
 // from the current snapshot. Removing one always takes an explicit uncheck.
 const missing=value.accountIds.filter(id=>!accounts.some(account=>account.id===id));
 const choices=[...accounts,...missing.map((id,i)=>({id,label:'Unavailable account '+(i+1)}))];
 function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(busy)return;
  const data=new FormData(event.currentTarget);
  const merchants=String(data.get('merchants')).split('\n').map(name=>name.trim()).filter(Boolean);
  const accountIds=data.getAll('accounts').map(String);
  if(merchants.length>100||accountIds.length>100||merchants.some(name=>Array.from(name).length>120)){
   setProblem('Choose up to 100 merchants and 100 accounts. Each merchant name can have up to 120 characters.');
   return;
  }
  setProblem('');
  save({name:'ai_set_money_exclusions',args:{p_merchants:merchants,p_account_ids:accountIds}});
 }
 return <form className="ai-settings-form" onSubmit={submit}>
  <h3>Always ask me about these purchases</h3>
  <p>Spending and category changes for these merchants or accounts need your approval, even when you ask AI in chat.</p>
  <label>Merchant names, one per line<textarea name="merchants" rows={3} disabled={busy} defaultValue={value.merchants.join('\n')}/></label>
  <small>Names must match in full. Capitalisation and extra spaces are ignored.</small>
  <fieldset disabled={busy}><legend>Accounts</legend>
   {choices.map(({id,label})=><label key={id}><span><input type="checkbox" name="accounts" value={id} defaultChecked={value.accountIds.includes(id)}/> {label}</span></label>)}
   {!choices.length&&<p>No Money accounts yet.</p>}
  </fieldset>
  {problem&&<p role="alert">{problem}</p>}
  <Button type="submit" disabled={busy}>Save exclusions</Button>
 </form>;
}
function TagEditor({tag,save,busy}:{tag?:AiTag;save:Save;busy:boolean}){
 function submit(event:FormEvent<HTMLFormElement>){event.preventDefault();const data=new FormData(event.currentTarget);save({name:'ai_upsert_tag',args:{p_id:tag?.id??null,p_name:String(data.get('name')).trim(),p_description:String(data.get('description')),p_color:tag?.color??'grey',p_ai_applies:data.has('apply'),p_watch:data.has('watch')}});}
 return <form className="ai-settings-form" onSubmit={submit}><label>Name<input name="name" defaultValue={tag?.name??''} maxLength={80} required/></label><label>Description for the AI<textarea name="description" maxLength={1000} defaultValue={tag?.description??''}/></label><label><span><input type="checkbox" name="apply" defaultChecked={tag?.ai_applies??true}/> AI applies</span></label><label><span><input type="checkbox" name="watch" defaultChecked={tag?.watch??false}/> Watch</span></label><Button disabled={busy} type="submit">{tag?'Save tag':'Add tag'}</Button></form>;
}
function WatchEditor({watch,tags,save,busy}:{watch?:AiWatch;tags:AiTag[];save:Save;busy:boolean}){
 function submit(event:FormEvent<HTMLFormElement>){event.preventDefault();const data=new FormData(event.currentTarget);save({name:'ai_upsert_watch',args:{p_id:watch?.id??null,p_title:String(data.get('title')).trim(),p_criteria:String(data.get('criteria')).trim(),p_tag_ids:data.getAll('tags').map(String),p_active:data.has('active')}});}
 return <form className="ai-settings-form" onSubmit={submit}><label>Title<input name="title" maxLength={200} required defaultValue={watch?.title??''}/></label><label>Criteria<textarea name="criteria" maxLength={2000} required defaultValue={watch?.criteria??''}/></label><fieldset><legend>Tags</legend>{tags.map(tag=><label key={tag.id}><span><input type="checkbox" name="tags" value={tag.id} defaultChecked={watch?.tag_ids.includes(tag.id)??false}/> {tag.name}</span></label>)}</fieldset><label><span><input name="active" type="checkbox" defaultChecked={watch?.active??true}/> Active</span></label>{watch&&<p>{watch.status||'No status yet'}{watch.last_checked_at?' · Last checked '+new Date(watch.last_checked_at).toLocaleString():''}</p>}<Button disabled={busy} type="submit">{watch?'Save watch':'Add watch'}</Button></form>;
}
export function AiSettingsPanel({rulesOnly=false}:{rulesOnly?:boolean}){
 const demo=getMode()==='demo',locked=useMoneyLocked(),moneyOn=isFlagOn('money');
 const includeMoney=moneyOn&&!locked&&!demo;
 const money=useMoneySnapshot(includeMoney);
 const query=useAiSettings(true,includeMoney),command=useAiCommand(),settings=useSettings(),cache=useQueryClient(),[error,setError]=useState('');
 const enable=useSettingsOwnerMutation(async(value:boolean,scope)=>{if(!settings.data)throw new Error('Settings unavailable');await writeOwnerSettings({flags:{...settings.data.flags,aiIntake:value}},scope);},async()=>{await cache.invalidateQueries({queryKey:['settings']});});
 const busy=demo||command.isPending||enable.isPending;
 const save:Save=operation=>{if(busy)return;setError('');void command.mutateAsync(operation).catch(()=>setError('Could not confirm the change. Refresh before trying again.'));};
 if(!demo&&(query.isPending||(includeMoney&&money.isPending)||(!rulesOnly&&settings.isPending)))return <div className="v7-settings-body ai-settings-panel" data-v12={v12On()} role="status" aria-label="Loading AI settings">{(rulesOnly?['Approval rules']:['Approval rules','Tags','Watches','Run history']).map(title=><section key={title}><h2>{title}</h2><div className="ai-settings-form"><Skeleton/><Skeleton/></div></section>)}</div>;
 if(!demo&&(query.isError||(includeMoney&&money.isError)||(!rulesOnly&&settings.isError)||!query.data))return <p role="alert">AI settings could not load. <Button onClick={()=>{void query.refetch();void settings.refetch();if(includeMoney)void money.refetch();}}>Try again</Button></p>;
 const data=demo?demoAiSettings:query.data!;
 return <div className="v7-settings-body ai-settings-panel" data-v12={v12On()}>
  {demo&&<p role="status">Demo example · AI processing and changes require a signed-in workspace.</p>}
  {(error||enable.isError)&&<p role="alert">{error||'Could not update AI processing access.'}</p>}
  {!rulesOnly&&<label><input type="checkbox" checked={settings.data?.flags?.aiIntake===true} disabled={busy} onChange={event=>enable.mutate(event.target.checked)}/> Enable AI intake connector</label>}
  <label><input type="checkbox" checked={data.paused} disabled={busy} onChange={event=>save({name:'ai_set_paused',args:{p_paused:event.target.checked}})}/> Pause AI processing</label>
  <ApprovalRules policies={data.policies} save={save} busy={busy}/>
  {includeMoney&&data.exclusions&&money.data&&<MoneyExclusionEditor key={JSON.stringify(data.exclusions)} value={data.exclusions} accounts={money.data.accounts} save={save} busy={busy}/>}
  {moneyOn&&!demo&&locked&&<Link to="/money">Unlock Money to edit merchant and account exclusions</Link>}
  {!rulesOnly&&<><section><h2>Tags</h2>{data.tags.map(tag=><TagEditor key={tag.id+':'+tag.name+':'+tag.description+':'+tag.ai_applies+':'+tag.watch} tag={tag} save={save} busy={busy}/>)}<TagEditor key={'new:'+data.tags.length} save={save} busy={busy}/></section>
   <section><h2>Watches</h2>{data.watches.map(watch=><WatchEditor key={watch.id+':'+watch.title+':'+watch.criteria+':'+watch.active+':'+watch.tag_ids.join(',')} watch={watch} tags={data.tags} save={save} busy={busy}/>)}<WatchEditor key={'new:'+data.watches.length} tags={data.tags} save={save} busy={busy}/></section>
   <section><h2>Run history</h2>{!data.runs.length?<p>No runs yet.</p>:<ul>{data.runs.map(run=><li key={run.run_id}>{new Date(run.started_at).toLocaleString()} · {run.client} · {run.status} · {run.seen} seen · {run.tagged} tagged · {run.proposed} proposed · {run.auto_applied} applied</li>)}</ul>}</section>
   <Link to="/proposals?view=approval-rules">Open Approval rules</Link></>}
 </div>;
}
