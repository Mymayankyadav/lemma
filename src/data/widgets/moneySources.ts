import {onAccountChange} from '../authBoundary'
import {getMoneyApi} from '../money/api'
import {estimateInput} from '../money/terms'
import type {MoneySource,MoneySources} from '../money/measures'
import {stockSource} from '../money/measures/stock'
import {termsSource} from '../money/measures/terms'
import {workspaceSource} from '../money/measures/workspace'

type Input=NonNullable<ReturnType<Parameters<typeof workspaceSource>[0]['current']>>
type Selection={accountId?:string;itemId?:string}

/** Defer inventory and credit lookups until L102 has approved this exact
 * source and placement. Neither the projection nor the pin contains an ID. */
export function selectedSources(input:Input,selection:Selection,current:()=>boolean):MoneySources {
  const {owner,binding,snapshot,today,zone}=input
  const subscribe=onAccountChange
  const totals=workspaceSource({current:()=>current()?input:null,subscribe})
  const account=snapshot.accounts.find(a=>!a.archived&&a.id===selection.accountId)
  const stock=snapshot.supplies.find(a=>!a.archived&&a.id===selection.itemId)
  const matches:MoneySource['revision']=(id,scope)=>id===owner&&scope.binding===binding&&
    scope.zone===zone&&current()?'selected':null
  const terms:MoneySource|undefined=account&&{
    subscribe,revision:matches,
    async read(id,scope,signal){
      if(!matches(id,scope)||signal.aborted||scope.measure_id!=='money.interest')return null
      const data=await getMoneyApi().accrualInputs()
      const row=data.accounts.find(value=>value.id===account.id)
      if(!matches(id,scope)||signal.aborted||!row||row.grade==='missing'||row.grade==='stale'||
        !row.movementsComplete||data.fromOn>scope.start_on||data.asOfOn!==today)return null
      const dated=estimateInput(account,snapshot,today,data)
      const state={owner,binding,zone,currency:account.currency,version:account.version,asOf:Date.parse(row.asOf),
        input:dated,history:[],creditsComplete:dated.creditsComplete!==false}
      const source=termsSource({current:()=>current()?state:null,subscribe})
      const value=await source.read(id,scope,signal)
      return value&&value.revision===source.revision(id,scope)?{...value,revision:'selected'}:null
    },
  }
  const inventory:MoneySource|undefined=stock&&{
    subscribe,revision:matches,
    async read(id,scope,signal){
      if(!matches(id,scope)||signal.aborted||!['money.goal','money.stock'].includes(scope.measure_id))return null
      const activity=await getMoneyApi().stockActivity?.(stock.id,true)
      if(!activity?.goal||activity.version!==stock.version||!matches(id,scope)||signal.aborted)return null
      const {rule}=activity.goal
      const selected={owner,binding,itemId:stock.id,itemVersion:stock.version,goalId:rule.id,goalVersion:rule.version}
      const source=stockSource({selected:()=>current()?selected:null,subscribe})
      const value=await source?.read(id,scope,signal)
      return value&&value.revision===source?.revision(id,scope)?{...value,revision:'selected'}:null
    },
  }
  return {totals,terms,stock:inventory}
}
export type Commitments=Input['commitments']
