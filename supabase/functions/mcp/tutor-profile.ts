import {McpServer,createMcpHandler,z} from './deps.ts'
import type {Db} from './db.ts'
import {tutorCommandRpc,tutorWidgetHelp} from '../_shared/tutor-widget.ts'
import {tutorGrantHash} from '../_shared/tutor-connector.ts'
import {examTutorImageRows,tutorFollowupFields,tutorImageRows,tutorTurnContent} from './tutor-images.ts'

const uuid=z.string().uuid()
const base={turnId:uuid,operationId:uuid}
const leased={...base,claimId:uuid,generation:z.number().int().positive()}
const replyText=z.string().min(1).max(12000)
const suggestion=z.union([
 z.object({kind:z.literal('card'),front:z.string().min(1).max(1500),back:z.string().max(3000),summary:z.string().min(1).max(300)}).strict(),
 z.object({kind:z.literal('plan'),summary:z.string().min(1).max(300),checkpoints:z.array(z.object({title:z.string().min(1).max(80),objective:z.string().min(1).max(400),criterion:z.string().min(1).max(400),steps:z.array(z.string().min(1).max(80)).min(1).max(8)}).strict()).min(1).max(5)}).strict(),
 z.object({kind:z.literal('change'),objective:z.string().min(1).max(400),version:z.number().int().positive(),summary:z.string().min(1).max(300)}).strict(),
])
export const tutorInputSchemas={
 get:z.object({turnId:uuid,cursor:z.string().min(1).max(77).optional()}).strict(),
 claim:z.object({...base,expectedVersion:z.number().int().positive()}).strict(),
 renew:z.object(leased).strict(),
 reply:z.object({...leased,expectedVersion:z.number().int().positive(),messageId:uuid,
  body:replyText,
  // Decode separately so a malformed optional proposal cannot discard valid text.
  widgetRef:z.unknown().optional().describe(tutorWidgetHelp),
  nextQuestion:replyText.describe('Full next question copied verbatim from body, including display math and paragraph breaks.').optional(),
  timedSeconds:z.number().int().min(1).max(36000).optional(),
  reportedHost:z.string().min(1).max(100).optional(),
  citations:z.array(z.union([z.object({kind:z.literal('checkpoint'),refId:uuid,version:z.string().max(20)}).strict(),
   z.object({kind:z.literal('source'),refId:uuid,page:z.number().int().positive(),version:z.string().max(20)}).strict()])).max(8).optional(),
  suggestions:z.array(suggestion).max(4).optional()}).strict(),
}
const tools=[
 ['get_tutor_turn','get'],
 ['claim_tutor_turn','claim'],
 ['renew_tutor_claim','renew'],
 ['submit_tutor_reply','reply'],
] as const

/** A separate server and hashed per-turn bearer. Every call revalidates its grant inside its transaction. */
export async function serveTutor(req:Request,db:Db):Promise<Response>{
 const auth=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.get('Authorization')??'')
 if(!auth)return new Response(null,{status:401})
 const digest=await tutorGrantHash(auth[1])
 const active=await db.rpc('tutor_grant_active',{p_token_hash:digest})
 if(active.error)return new Response(null,{status:503})
 if(active.data!==true)return new Response(null,{status:401})
 const handler=createMcpHandler(()=>{
  const server=new McpServer({name:'lemma-checkpoint-tutor',version:'1.0'},
   {instructions:'Answer the specified pending question with its selected context and any learnerFollowUps. A claim lasts five minutes. Suggestions wait for the learner to review.'})
  for(const [name,operation] of tools){
   server.registerTool(name,{description:operation==='get'
    ?'Read the granted turn with any drawings and photos in composition order.'
    :name.replaceAll('_',' '),inputSchema:tutorInputSchemas[operation],annotations:{readOnlyHint:operation==='get'}},async(args:Record<string,unknown>)=>{
    const call=tutorCommandRpc({p_token_hash:digest},{...args,operation})
    const {data,error}=await db.rpc(call.name,call.args)
    const pending=operation==='get'&&data?.status==='pending'
    if(error?.code==='P2281')return {isError:true,content:[{type:'text' as const,text:'The learner posted more messages. Use get_tutor_turn to read them before replying.'}]}
    if(error||pending&&(typeof args.turnId!=='string'||data.turnId!==args.turnId.toLowerCase())) {
     return {isError:true,content:[{type:'text' as const,text:'Turn, grant or claim unavailable, changed, or invalid. Read the turn before retrying.'}]}
    }
    if(!pending)return {content:[{type:'text' as const,text:JSON.stringify(data)}]}
    try {
     // The RPC matched the bearer to this exact turn's primary key. Its attachment
     // rows carry the corresponding owner via the (user_id, turn_id) foreign key.
     const {examAttachmentOwner,...visible}=data
     const rows=data.examProjectId ? (examAttachmentOwner ? examTutorImageRows(data,examAttachmentOwner) : [])
       : await tutorImageRows(db,{turnId:data.turnId})
     return {content:await tutorTurnContent(db,visible,rows,undefined,async()=>{
      const {data:extra,error:followupError}=await db.rpc('tutor_grant_followups',{p_token_hash:digest,p_turn:data.turnId})
      return followupError?{followupWarning:'Follow-ups could not be loaded. Read the turn again before replying.'}:tutorFollowupFields(extra?.followups)
     })}
    } catch {
     return {isError:true,content:[{type:'text' as const,text:'Tutor images are unavailable. Read the turn again before replying.'}]}
    }
   })
  }
  return server
 })
 return handler.fetch(req)
}
