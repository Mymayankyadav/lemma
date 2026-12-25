import {useEffect,useRef,useState} from 'react'
import {authGeneration,authOwner} from '../../../data/authBoundary'
import {widgetVersions} from '../../../data/widgets'
import {agentEnabled,type Choice} from '../../../data/widgets/moneyChoices'
import {MoneyViewReview,type MoneyViewIntent,type MoneyViewReply} from '../../search/AgentReview'
import {reviewRequest,reviewWidget,type CheckedProposal} from '../../../workflows/hosts/widgetReview'

/** OS-L89 owns the workspace binding, disclosure, Send and Cancel actions.
 * The only outbound data here is a closed intent and its local revision. */
function intentOf(choice:Choice):MoneyViewIntent {
  switch(choice.id){
    case 'left':return 'daily_cap'
    case 'goal':case 'stock':return 'stock_goal'
    case 'interest':case 'deposit':return 'account_terms'
    case 'balance':return 'balance'
    case 'trend':case 'spending':return 'spending'
    default:return 'other'
  }
}
export function ViewConsultation({choice,revision,onResult}:{
  choice:Choice;revision:number;onResult:(checked:CheckedProposal|null|undefined)=>void
}){
  const life=useRef(new AbortController())
  const [request]=useState(()=>reviewRequest(choice,revision,authGeneration(),Date.now()+60_000))
  const [owner]=useState(authOwner)
  const bound=()=>!!owner&&owner===authOwner()&&request.epoch===authGeneration()&&
    !life.current.signal.aborted&&agentEnabled()
  const finish=(result:CheckedProposal|null|undefined)=>{
    if(life.current.signal.aborted)return
    life.current.abort()
    onResult(result)
  }
  useEffect(()=>{
    life.current=new AbortController()
    const timer=setTimeout(()=>finish(null),Math.max(0,request.expiresAt-Date.now()))
    return ()=>{clearTimeout(timer);life.current.abort()}
  },[request])
  async function review(result:MoneyViewReply){
    if(!bound())return
    const tested=await reviewWidget(choice,request,{
      eligible:bound,current:value=>value===request&&bound(),
      async review(value,signal){
        if(!bound()||signal.aborted||result?.kind!=='View'||result.schemaVersion!==1||
          !['inline','sheet'].includes(result.placement)||!Number.isSafeInteger(result.version)||
          typeof result.packageRef!=='string'||!/^[a-zA-Z0-9_.-]{1,128}$/.test(result.packageRef))return null
        const match=(await widgetVersions(result.packageRef)).find(v=>v.revision===result.version)
        if(!match||!bound()||signal.aborted)return null
        return {...value,result,source:match.source}
      },
    },life.current.signal)
    finish(bound()?tested:null)
  }
  if(!bound())return null
  return <MoneyViewReview intent={intentOf(choice)} revision={revision}
    onReview={reply=>{void review(reply)}} onClose={()=>finish(undefined)}/>
}
