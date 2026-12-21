import { useState, type KeyboardEvent } from 'react'
import { CheckCircle } from 'lucide-react'
import type { MoneySnapshot, SupplyItem } from '../../../../data/money/contract'
import { refillDue, servingGoal } from '../../../../data/money/stockUsage'
import type { StockCommand } from '../../../../data/money/stockActivity'
import { makeMoneyCommand } from '../../../../data/money/value'
import { nextRevision } from '../../../../habits/rules'
import { Button, Sheet } from '../../../../ui/v7/components'
import { Banner } from '../../../../ui/v8'
import { MoneyField as Field } from '../../MoneyField'
import { MoneyError, MoneyLink, MoneyRow, MoneySection, useMoneyPrivacy } from '../../components'
import { SelectField } from '../../forms'
import { useMoneyAction } from '../../actions'
import { moneyDate } from '../../format'
import { units, inventoryEnabled, observedQuantity, StockForecast } from './StockWidget'
import { useStock } from './useStock'

type Props = {item:SupplyItem;snapshot:MoneySnapshot}
type Dialog = 'Link usage'|'Change goal'|'Log use'|'Correct serving'
const blockEnter=(event:KeyboardEvent)=>{
  if (event.key==='Enter' && !(event.target instanceof HTMLSelectElement)) event.preventDefault()
}

export function StockPanel(props:Props) {
  const {hidden}=useMoneyPrivacy()
  if (!inventoryEnabled()) return null
  if (hidden) return <p>Amount hidden</p>
  return <Activity {...props}/>
}

function Activity({snapshot,item}:Props) {
  const activity=useStock(snapshot,item)
  const {stock,query,date,goals,save,error,receipt}=activity
  const [dialog,open]=useState<Dialog|null>(null)
  const [direction,choose]=useState<'lte'|'gte'>('lte')
  const [pack,setPack]=useState('')
  const [servings,setServings]=useState('')
  const [target,setTarget]=useState('')
  const [amount,setAmount]=useState('')
  const [on,setOn]=useState('')
  const action=useMoneyAction()
  const busy=activity.busy || action.busy
  if (query.isError) return <Banner kind="error" title="Stock activity unavailable" onRetry={()=>void action.refresh()}/>
  if (!stock) return <p role="status">Updating stock…</p>
  const {summary,goal,week,previous}=stock
  const condition=goal?.rule.condition.op==='count'?goal.rule.condition:null
  const count=week?.count??null
  const last=goal && [...stock.rows].reverse().find(row=>row.kind==='personal' && row.goalId===goal.rule.id && !row.voided)
  const shelf=summary.inStock
  const known=observedQuantity(item)
  const conversion=goal?.size
  const one=conversion ? conversion.packQuantity/conversion.servingsPerPack : null
  const canLog=known!==null && item.grade!=='missing' && item.grade!=='stale'
  const logPersonal=goal && !goal.rule.paused && canLog && one!==null && known>=one
  const goalNote=count!==null && condition && week?.result.trace?.result===true ?
    condition.compare==='gte'?'Goal met for this week.':count===condition.target?'You are at your limit for this week.':null : null
  const totals:[string,number|null][]=[['Bought',summary.bought],['Counted at home',summary.adjustment],
    ['Eaten by you',summary.personal],['Shared at home',summary.shared],['Wasted',summary.wasted],
    ['Lost',summary.lost],['Remaining at home',summary.remaining]]
  const due=canLog && refillDue(item,date,known,snapshot.shoppingList??[],stock.snooze)
  const targetValid=Number.isSafeInteger(Number(target)) && Number(target)>0 && Number(target)<=999999
  async function submit(build:()=>StockCommand|Promise<StockCommand>,note:string) {
    if (await save(build,note)) open(null)
  }
  const add=()=>action.doCommand(makeMoneyCommand('supply_list_items','add',{itemId:item.id,quantity:'1'}),
    {label:'Added to shopping list',undo:receipt=>{
      const created=receipt.changed.find(row=>row.resource==='supply_list_items')
      return created?makeMoneyCommand('supply_list_items','remove',{},created.id,created.version):null
    }})
  return <div className="money-stack stock-summary" onKeyDown={blockEnter}>
    <div className="v7-card money-stack">
      <StockForecast item={item} today={date}/>
      {due && <div className="money-actions">
        <Button disabled={busy} onClick={()=>void add()}>Add to shopping list</Button>
        <Button disabled={busy} onClick={()=>void submit(()=>({kind:'snooze'}),'Refill reminder snoozed until tomorrow.')}>Snooze until tomorrow</Button>
      </div>}
      <MoneyLink to="/money/receipt">Link expense to stock</MoneyLink>
    </div>
    {goals && <MoneySection title="Personal-use goal">
      <div className="v7-card money-stack">
        {!goal && <><p>Serving conversion unknown. Define the pack and servings to link a goal.</p>
          <Button disabled={busy} onClick={()=>open('Link usage')}>Link usage</Button></>}
        {goal && condition && <>
          <MoneyRow title={count===null?'Goal unavailable':`${count} of ${condition.target} this week`}
            meta={condition.compare==='lte'?'At most':'At least'} trailing={shelf===null?'Quantity unknown':shelf+' in stock'}/>
          {one!==null && <p className="money-meta">One serving is {units(one,item.unit)}.</p>}
          {goalNote && <p className="money-chip" data-tone="good"><CheckCircle aria-hidden="true"/>{goalNote}</p>}
          {previous.map(row=><p key={row.result.period.startOn} className="money-meta">
            Week of {moneyDate(row.result.period.startOn)} · {row.count===null?'Unavailable':units(row.count,'servings')}
          </p>)}
          <div className="money-list">
            {totals.map(([label,n])=>n!==0 && <MoneyRow key={label} title={label}
              trailing={n===null?'Quantity unknown':units(n,item.unit)}/>)}
          </div>
          <p className="money-meta">Only “Eaten by you” counts toward this goal.</p>
          <div className="money-actions">
            <Button disabled={busy} onClick={()=>{choose(condition.compare==='gte'?'gte':'lte');setTarget(String(condition.target));open('Change goal')}}>Change goal</Button>
            {last && <Button disabled={busy} onClick={()=>{setOn(last.on);open('Correct serving')}}>Correct serving</Button>}
            {last && <Button disabled={busy} onClick={()=>void submit(()=>({kind:'undo',servingId:last.id}),
              'Last serving undone in stock and your goal.')}>Undo last serving</Button>}
          </div>
        </>}
      </div>
    </MoneySection>}
    {receipt && <p role="status">{receipt}</p>}
    {!dialog && (error || action.error) && <MoneyError>{error||action.error}</MoneyError>}
    {!canLog && <p>Update stock to log use.</p>}
    <Button variant="primary" disabled={busy || !canLog} loading={busy} onClick={()=>{setAmount('');open('Log use')}}>Log use</Button>
    {dialog && (dialog==='Log use' || goals) && <Sheet open title={dialog} onClose={()=>{if(!busy)open(null)}} className="money-sheet">
      <div className="money-form" onKeyDown={blockEnter}>
        {(dialog==='Link usage'||dialog==='Change goal') && <>
          {!goal && <>
            <Field label={`Pack size (${item.unit})`} type="number" step="any" value={pack} onChange={e=>setPack(e.target.value)}/>
            <Field label="Servings per pack" type="number" value={servings} onChange={e=>setServings(e.target.value)}/>
          </>}
          <SelectField label="Weekly goal" value={direction} onChange={event=>choose(event.target.value==='gte'?'gte':'lte')}>
            <option value="lte">At most</option><option value="gte">At least</option>
          </SelectField>
          <Field label="Servings per week" type="number" value={target} onChange={e=>setTarget(e.target.value)}/>
          {goal && <p>Changes apply from next week.</p>}
          <Button variant="primary" loading={busy} disabled={!targetValid || (!goal && !(Number(pack)>0 && Number(servings)>0))}
            onClick={()=>void submit(async()=>{
              if (goal && condition) return {kind:'change',rule:nextRevision({...goal.rule,
                condition:{...condition,compare:direction,target:Number(target)}},[goal.rule],activity.now)}
              const size={packQuantity:Number(pack),servingsPerPack:Number(servings)}
              return {kind:'link',...size,rule:await servingGoal(item.id,snapshot.settings.timeZone,date,size,direction,Number(target))}
            },goal?'Goal change saved for next week.':'Personal-use goal linked to stock.')}>{goal?'Save goal':'Link usage'}</Button>
        </>}
        {dialog==='Correct serving' && last && <>
          <Field label="Serving date" type="date" value={on} max={date} onChange={e=>setOn(e.target.value)}/>
          <Button variant="primary" loading={busy} disabled={!on || on>date || on===last.on}
            onClick={()=>void submit(()=>({kind:'correct',servingId:last.id,on}),'Serving date corrected in your goal.')}>Save correction</Button>
        </>}
        {dialog==='Log use' && <>
          {goal && goals && one!==null && <>
            <p>One serving is {units(one,item.unit)}.</p>
            <Button variant="primary" loading={busy} disabled={!logPersonal}
              onClick={()=>void submit(()=>({kind:'personal',goalId:goal.rule.id}),'Serving saved to stock and your goal.')}>I ate one</Button>
          </>}
          <Field label={`Other use (${item.unit})`} type="number" step="any" value={amount} onChange={e=>setAmount(e.target.value)}/>
          {(['household','waste','lost'] as const).map(kind=>
            <Button key={kind} disabled={busy || !(Number(amount)>0) || known===null || Number(amount)>known}
              onClick={()=>void submit(()=>({kind,quantity:Number(amount)}),'Stock updated.')}>
              {{household:'Shared at home',waste:'Record waste',lost:'Record loss'}[kind]}
            </Button>)}
        </>}
        {error && <MoneyError>{error}</MoneyError>}
      </div>
    </Sheet>}
  </div>
}
