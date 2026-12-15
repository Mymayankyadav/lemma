import { Context, scoped } from './db.ts';
import { visibleProjects } from './v3.ts';
export async function project(c: Context, name?: string): Promise<any> {
  const data:any[]=[];
  for(let offset=0;;offset+=100){
    const page=await scoped(c,'projects').order('id').range(offset,offset+99);
    if(page.error)throw Error(page.error.message);
    data.push(...page.data||[]);if((page.data||[]).length<100)break;
  }
  const items=visibleProjects(data);
  // The authenticated owner never sees system projects. The internal self-test
  // may resolve only the exact throwaway IDs created in this request.
  if(c.selftestProjectIds)for(const item of data||[])
   if(c.selftestProjectIds.has(item.id)&&!items.some((p:any)=>p.id===item.id))items.push(item);
  if (!name) {
    if (items.length===1) return items[0];
    throw new Error('Specify project. Projects: '+items.map((p:any)=>p.slug).join(', '));
  }
  const n=name.toLowerCase().trim();
  const matches=items.filter((p:any)=>p.slug===n || p.title.toLowerCase()===n);
  if (matches.length===1) return matches[0];
  const prefixes=items.filter((p:any)=>p.slug.startsWith(n)||p.title.toLowerCase().startsWith(n));
  if(prefixes.length===1) return prefixes[0];
  throw new Error('No unique project "'+name+'". Projects: '+items.map((p:any)=>p.slug).join(', '));
}
export async function checkpoints(c: Context,p: any): Promise<any[]> {
  const {data,error}=await scoped(c,'checkpoints').eq('project_id',p.id).order('position');
  if(error) throw new Error(error.message);
  return data||[];
}
export async function checkpointPrerequisites(c: Context, checkpointIds: string[]): Promise<{checkpoint_id: string; prereq_id: string}[]> {
  const edges: {checkpoint_id: string; prereq_id: string}[] = [];
  // Keep each URL short and page through every matching edge on its composite key.
  for (let start = 0; start < checkpointIds.length; start += 32) {
    const ids = checkpointIds.slice(start, start + 32);
    for (let offset = 0; ; offset += 500) {
      const {data, error} = await scoped(c, 'checkpoint_prereqs', 'checkpoint_id,prereq_id')
        .in('checkpoint_id', ids).order('checkpoint_id').order('prereq_id').range(offset, offset + 499);
      if (error) throw new Error(error.message);
      edges.push(...(data ?? []));
      if ((data ?? []).length < 500) break;
    }
  }
  return edges;
}
export async function checkpoint(c: Context,p: any, code?: string): Promise<any> {
  const items=await checkpoints(c,p);
  if (!items.length) return null;
  if (!code) {
    const current=items.find((x:any)=>x.status==='in_progress');
    if(current)return current;
    const done=new Set(items.filter((x:any)=>x.status==='demonstrated').map((x:any)=>x.id));
    const edges = await checkpointPrerequisites(c, items.map((x:any) => x.id));
    return items.find((x:any)=>x.status==='not_started'&&edges.filter((e:any)=>e.checkpoint_id===x.id).every((e:any)=>done.has(e.prereq_id)))||null;
  }
  const found=items.find((x:any)=>x.code.toLowerCase()===code.toLowerCase());
  if(!found) throw new Error('No checkpoint '+code+'. Valid: '+items.map((x:any)=>x.code).join(', '));
  return found;
}
export async function session(c: Context,p: any, code: string): Promise<any> {
  const match=/^S(\d+)$/i.exec(code);
  if(!match) throw new Error('Session must be S plus a number, e.g. S8');
  const {data,error}=await scoped(c,'sessions').eq('project_id',p.id).eq('number',Number(match[1])).maybeSingle();
  if(error) throw new Error(error.message);
  if(!data) throw new Error('No session '+code+' in '+p.slug);
  return data;
}
export async function source(c: Context,p:any,short?:string):Promise<any> {
  const query=scoped(c,'sources').eq('project_id',p.id);
  const {data,error}=short?await query.eq('short',short).limit(1):await query.order('created_at').limit(1);
  if(error)throw Error(error.message);
  const items=data||[];
  const hit=short?items.find((x:any)=>x.short===short):items[0];
  if(!hit)throw new Error('Source not found. Sources: '+items.map((x:any)=>x.short).join(', '));
  return hit;
}