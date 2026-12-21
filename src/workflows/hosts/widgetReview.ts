import type {Result} from '../../features/search/actionRegistry'
import type {MoneyId} from '../../data/money/measures/project'
import {measures} from '../../data/habits/registry'
import {agentEnabled,moneySlot,type Choice} from '../../data/widgets/moneyChoices'
import {testPackage,type FixtureRunner,type WidgetSlot} from '../../data/widgets/package'
import {runCalculation} from '../../widgets/calculation'
import {readLayout,type Projection} from '../../widgets/view/layout'

export type WidgetReviewRequest=Readonly<{
  requestId:string; revision:number; epoch:number; expiresAt:number; schemaVersion:1
  intent:'summarise'|'compare'|'showTrend'; placement:WidgetSlot
  permitted:{alias:'total'; measure:MoneyId; unit:'minor_inr'|'count'; days:1|7}
}>
type Response=Pick<WidgetReviewRequest,'requestId'|'revision'|'epoch'|'expiresAt'>&{
  result:Extract<Result,{kind:'View'}>; source:string
}
/** OS-L89 owns the signed binding, disclosure screen, Send request and cancellation.
 * This adapter accepts only a confirmed response for the same live binding. */
export type WidgetReviewPort={
  eligible:()=>boolean; current:(request:WidgetReviewRequest)=>boolean
  review:(request:WidgetReviewRequest,signal:AbortSignal)=>Promise<Response|null>
}
export function reviewRequest(choice:Choice,revision:number,epoch:number,expiresAt:number):WidgetReviewRequest {
  const unit=measures[choice.measure].unit
  if(unit!=='minor_inr'&&unit!=='count')throw Error('Unsupported measure.')
  return Object.freeze({
    requestId:crypto.randomUUID(),revision,epoch,expiresAt,schemaVersion:1,
    intent:choice.kind==='number'?'summarise':choice.kind==='trend'?'showTrend':'compare',
    placement:Object.freeze(moneySlot(choice.measure)),
    permitted:Object.freeze({alias:'total',measure:choice.measure,unit,days:choice.days}),
  } as const)
}
export async function checkedProposal(choice:Choice,request:WidgetReviewRequest,reply:Response,
  run:FixtureRunner,valid:()=>boolean) {
  const result=reply.result
  if(!valid()||Date.now()>=request.expiresAt||reply.requestId!==request.requestId||
    reply.epoch!==request.epoch||reply.revision!==request.revision||reply.expiresAt!==request.expiresAt||
    result?.schemaVersion!==1||result.kind!=='View'||!['inline','sheet'].includes(result.placement)||
    !Array.isArray(result.allowedMeasureAliases)||result.allowedMeasureAliases.length!==1||result.allowedMeasureAliases[0]!==request.permitted.alias||
    choice.measure!==request.permitted.measure||request.placement.placement!=='money.widget'||
    request.placement.slot!==choice.measure)return null
  try {
    const tested=await testPackage(reply.source,run)
    const {artifact,sample,digest,id,revision}=tested
    const {placements,history_days}=artifact.manifest
    const [input]=artifact.inputs
    if(!valid()||Date.now()>=request.expiresAt||id!==result.packageRef||revision!==result.version||
      placements.length!==1||placements[0].placement!==request.placement.placement||
      placements[0].slot!==request.placement.slot||history_days!==request.permitted.days||
      artifact.inputs.length!==1||input.source!==request.permitted.measure||input.alias!==request.permitted.alias||
      ((choice.measure==='money.available'||choice.measure==='money.goal')&&input.shape!=='scalar')||
      input.unit!==request.permitted.unit||artifact.output.unit!==request.permitted.unit)return null
    const projection:Projection={
      source:'Preview',period:'Fictional inputs',asOf:'Preview',labels:sample.map((_,i)=>'Example '+(i+1)),
      series:[{field:artifact.output.field,label:choice.title,unit:artifact.output.unit,values:sample}],
    }
    const layout=readLayout(artifact.layout,projection)
    if(!layout)return null
    return {choice:{...choice,package:{id,revision,digest}},projection,layout,calculation:artifact.calculation,
      tests:tested.passed}
  } catch {return null}
}
export type CheckedProposal=NonNullable<Awaited<ReturnType<typeof checkedProposal>>>
export async function reviewWidget(choice:Choice,request:WidgetReviewRequest,host:WidgetReviewPort,
  signal:AbortSignal,enabled:()=>boolean=agentEnabled):Promise<CheckedProposal|null> {
  const life=new AbortController()
  const active=()=>!signal.aborted&&!life.signal.aborted&&enabled()&&host.eligible()&&host.current(request)&&Date.now()<request.expiresAt
  if(!active())return null
  const cancelled=new Promise<null>(resolve=>{
    life.signal.addEventListener('abort',()=>resolve(null),{once:true})
  })
  const close=()=>life.abort()
  const timer=setTimeout(close,Math.max(0,request.expiresAt-Date.now()))
  signal.addEventListener('abort',close,{once:true,signal:life.signal})
  try{
    const response=await Promise.race([host.review(request,life.signal),cancelled])
    if(!response||!active())return null
    return await Promise.race([checkedProposal(choice,request,response,
      input=>runCalculation(input,life.signal),active),cancelled])
  } catch {return null}
  finally {clearTimeout(timer);close()}
}
