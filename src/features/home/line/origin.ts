import {authGeneration,authOwner} from '../../../data/authBoundary';
import {getMode} from '../../../data/mode';
import {clock,dateOf,day} from '../../../ui/line/words';

export type Origin={text:string;href?:string};
export type FirstAction={
  source:string;tool:string|null;created_at:string;
  weekly?:boolean;messageId?:string;lineId?:string;session?:string;
};

const mailLink=(id:string)=>'/life/mail?message='+encodeURIComponent(id);

/** An action name is evidence of how an item arrived. An unknown origin stays absent. */
export function originWords(first:FirstAction|null,now:number,zone:string):Origin|undefined{
  if(!first||!Number.isFinite(Date.parse(first.created_at)))return;
  const date=day(first.created_at,now,zone);
  const when=(date==='today'||date==='yesterday'?date:'on '+date);
  const at=when+', '+clock(first.created_at,{zone});
  if(first.messageId)return {text:'A mail '+at,href:mailLink(first.messageId)};
  if(first.tool==='task_series_scheduler'&&first.weekly)return {text:'It repeats every week'};
  if(first.tool==='course_import')return {text:'From the course page, '+when};
  if(first.source==='claude'||first.source==='chatgpt')return {
    text:(first.source==='claude'?'Claude':'ChatGPT')+' suggested it '+when,
    ...(first.session&&{href:'/proposals?session='+encodeURIComponent(first.session)}),
  };
  if(first.source!=='app')return;
  if(first.lineId)return {text:'A line you wrote '+at,href:'/?view=lines&id='+encodeURIComponent(first.lineId)};
  if(first.tool==='task_command'||first.tool==='bill_command')return {text:'You wrote it '+at};
}

export async function readOrigin(kind:string,id:string,now:number,zone:string):Promise<Origin|undefined>{
  const owner=authOwner(),generation=authGeneration();
  if(!owner||getMode()!=='live'||!id)return;
  const table=kind==='task'?'tasks':kind==='bill'?'money_obligations':undefined;
  if(!table)return;
  const {liveClient}=await import('../../../data/live/client');
  if(generation!==authGeneration())return;
  const {data,error}=await liveClient().from('action_changes')
    .select('actions!inner(source,tool,created_at)')
    .eq('actions.user_id',owner).eq('table_name',table).eq('row_pk',JSON.stringify({id}))
    .eq('op','insert').order('action_no',{ascending:true}).limit(1).maybeSingle();
  if(error||generation!==authGeneration()||!data)return;
  const first=Array.isArray(data.actions)?data.actions[0]:data.actions;
  if(!first?.created_at||dateOf(first.created_at,zone)>dateOf(now,zone))return;
  return originWords(first,now,zone);
}
