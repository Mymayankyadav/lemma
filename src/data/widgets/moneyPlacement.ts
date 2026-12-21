import {authGeneration,authOwner} from '../authBoundary'
import {addDays,studyDay} from '../../lib/calendar'
import {measures} from '../habits/registry'
import {approveMoney,type MoneyHost,type MoneyReading,type MoneyScope} from '../money/measures'
import {prepareReview,revokeWidget,rollbackWidget,widgetVersions} from './index'
import {measureRequest,readWidgetMeasures} from './measures'
import {packageDigest} from './package'
import {choice,layoutItem,proposalEnabled,type Choice,type LayoutItem,type Setting} from './moneyChoices'

/** OS-L98 owns ordering and persistence. The host saves display preferences only.
 * Account and goal choices remain local and must already be in the disclosed scope. */
export type MoneyLayoutPort = {
  current:()=>boolean
  signal:AbortSignal
  visible:()=>boolean
  canChoose:(choice:Choice,settings:Setting)=>boolean
  previous:(id:Choice['id'])=>LayoutItem|undefined
  commit:(item:LayoutItem,expected:LayoutItem|undefined)=>Promise<{current:()=>boolean;undo:()=>Promise<void>}>
}
export type PlacementReceipt={item:LayoutItem;previous?:LayoutItem;undo:()=>Promise<boolean>}

async function exactVersion(item:LayoutItem) {
  const ref=item.package
  if(!ref)throw Error('Missing version.')
  const version=(await widgetVersions(ref.id)).find(value=>value.digest===ref.digest&&value.revision===ref.revision)
  if(!version||version.artifact.manifest.history_days!==item.days||version.artifact.inputs.length!==1||
     version.artifact.inputs[0].source!==item.placement.slot||item.placement.placement!=='money.widget'||
     !version.slots.some(s=>s.placement===item.placement.placement&&s.slot===item.placement.slot))throw Error('Check the version.')
  return version
}

/** Add from either entry point always uses Money consent. Search cannot inherit the new pin. */
export async function addMoneyChoice(choice:Choice,settings:Setting,host:MoneyLayoutPort,
  signal:AbortSignal,enabled:()=>boolean=proposalEnabled):Promise<PlacementReceipt>{
  const generation=authGeneration(),owner=authOwner()
  const bound=()=>generation===authGeneration()&&owner===authOwner()&&!host.signal.aborted&&host.current()
  const current=()=>bound()&&!signal.aborted&&enabled()&&host.visible()&&host.canChoose(choice,settings)
  if(!current())throw Error('Access removed')
  const item=layoutItem(choice,settings),previous=host.previous(choice.id)
  const ref=item.package
  let approved=false
  async function unpin(){
    if(!approved||!ref||!bound())return
    const old=previous?.package
    if(old&&old.id===ref.id&&old.digest!==ref.digest)await rollbackWidget(old,item.placement,ref.digest,bound)
    else if(old?.digest!==ref.digest)await revokeWidget(ref,item.placement)
    approved=false
  }
  try {
    if(ref) {
      const version=await exactVersion(item)
      if(!current())throw Error('Access removed')
      const review=await prepareReview(version,item.placement,Date.now()+60_000,signal,current)
      if(!current()||review.view.digest!==ref.digest)throw Error('Check the version.')
      await review.choose('allow',ref.digest)
      approved=true
    }
    if(!current())throw Error('Access removed')
    const saved=await host.commit(item,previous)
    let locked=false
    return {item,previous,async undo(){
      if(locked||!bound()||!saved.current())return false
      locked=true
      try {
        await unpin()
        if(!bound()||!saved.current())return false
        await saved.undo()
        return true
      }finally{locked=false}
    }}
  }catch(error){
    await unpin()
    throw error
  }
}

export type ScopedReading =
  | {kind:'native';reading:MoneyReading;remove:()=>void}
  | {kind:'package';result:Awaited<ReturnType<typeof readWidgetMeasures>>}

/** Called only from the selected Money host. A preview never receives this reader. */
export async function readMoneyChoice(item:LayoutItem,zone:string,host:MoneyHost,selectionBinding?:string):Promise<ScopedReading|null>{
  const enabled=()=>proposalEnabled()&&host.current()&&!host.signal.aborted&&host.moneyVisible()
  if(!enabled()||item.version!==1||item.placement.placement!=='money.widget')return null
  if(choice(item.template).measure!==item.placement.slot)return null
  const last=studyDay(Date.now(),zone,0)
  if(item.package){
    const version=await exactVersion(item)
    const request=measureRequest(version,item.placement,last,zone)
    if(!enabled()||!request?.money)return null
    const result=await readWidgetMeasures(version,item.placement,request,{
      current:enabled,signal:host.signal,moneySources:host.sources,moneyVisible:host.moneyVisible,
    })
    if(!enabled()){result.close();return null}
    return {kind:'package',result}
  }
  const measure=item.placement.slot as MoneyScope['measure_id']
  if(!Object.hasOwn(measures,measure)||measures[measure].sensitivity!=='money'||![1,7].includes(item.days))return null
  const untilMonday=7-(new Date(last+'T00:00:00Z').getUTCDay()+6)%7
  const weekly=measure==='money.available'||measure==='money.goal'
  const scope:MoneyScope={
    measure_id:measure,alias:'total',unit:measures[measure].unit as MoneyScope['unit'],
    purpose:'widget',placement:'money',window:weekly?'rolling':item.days===1?'day':'rolling',
    start_on:weekly?addDays(last,measure==='money.goal'?untilMonday-7:0):addDays(last,1-item.days),
    end_on:addDays(last,weekly?untilMonday:1),zone,
    binding:selectionBinding??await packageDigest(JSON.stringify(item)),
  }
  if(!enabled())return null
  const grant=await approveMoney(scope,Date.now()+60_000,{...host,current:enabled})
  if(!grant)return null
  if(!enabled()){await grant.remove();return null}
  const reading=await grant.read()
  if(!enabled()){await grant.remove();return null}
  return {kind:'native',reading,remove:()=>{void grant.remove()}}
}
