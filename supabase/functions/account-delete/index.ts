// N103: verify the caller JWT, then use service credentials server-side only.
// Storage removal MUST use the Storage API, never DELETE storage.objects SQL.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import {createClient} from 'npm:@supabase/supabase-js@2.118.0';
import {verifyAppSession} from '../_shared/app-session.ts';
import {deleteOwnerAccount} from './purge.ts';

const CONFIRM='DELETE MY ACCOUNT';
const headers={
 'Access-Control-Allow-Origin':'*',
 'Access-Control-Allow-Headers':'authorization,apikey,x-client-info,content-type',
 'Access-Control-Allow-Methods':'POST,OPTIONS','Vary':'Origin',
};
const error=(status:number,message:string)=>Response.json({error:message},
 {status,headers});
Deno.serve(async(request:Request)=>{
 if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(request.method!=='POST')return error(405,'Method not allowed');
 const bearer=request.headers.get('Authorization')??'';
 if(!/^Bearer [A-Za-z0-9_.-]+$/i.test(bearer))
  return error(401,'Sign in required');
 let body:unknown;
 try{body=await request.json()}catch{return error(400,'Invalid confirmation')}
 if(!body||typeof body!=='object'||Array.isArray(body)||
  Object.keys(body).sort().join(',')!=='confirmation,exportAcknowledged'||
  (body as Record<string,unknown>).confirmation!==CONFIRM||
  (body as Record<string,unknown>).exportAcknowledged!==true)
  return error(400,'Typed confirmation and export acknowledgment required');
 const url=Deno.env.get('SUPABASE_URL'),secret=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
 if(!url||!secret)return error(503,'Account deletion temporarily unavailable');
 const admin=createClient(url,secret,{auth:{persistSession:false,
  autoRefreshToken:false,detectSessionInUrl:false}});
 try{
  // No user ID in request body. This verified user is the ONLY deletion target.
  const session=await verifyAppSession(bearer.slice(7),async token=>{
   const identity=await admin.auth.getUser(token);
   return identity.error?null:identity.data.user;
  });
  if(session.status!==200)
   return error(session.status,session.status===403?'Open Lemma to delete your account':'Sign in required');
  const userId=session.userId;
  await deleteOwnerAccount(admin,userId);
  return Response.json({deleted:true},{headers});
 }catch{
  // Partial Storage cleanup is retryable. Never claim that an account was
  // deleted until its Auth user was removed successfully.
  return error(503,'Account deletion could not complete; try again or contact support');
 }
});
