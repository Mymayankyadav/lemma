import { useState, type CSSProperties } from 'react'
import { CheckCircle } from 'lucide-react'
import { isFlagOn } from '../../../../flags'
import type { MoneySnapshot, SupplyItem } from '../../../../data/money/contract'
import { stockForecast } from '../../../../data/money/stockUsage'
import { Button, Meter, Sheet } from '../../../../ui/v7/components'
import { MoneyLink, MoneySection, useMoneyPrivacy } from '../../components'
import { moneyDate, moneyViewDate } from '../../format'
import { SelectField } from '../../forms'
import './stock.css'

import {inventoryLabel as inventoryTitle} from '../widgets'
export {inventoryTitle}
export const inventoryEnabled = () => isFlagOn('money') && isFlagOn('moneySupplies') &&
  isFlagOn('moneyWorkspace')
export const display = new Intl.NumberFormat('en-IN',{maximumFractionDigits:10}).format
export const units = (quantity:number,unit:string) => display(quantity)+' '+
  (quantity===1 && ['litres','items','packs','pieces','servings'].includes(unit)?unit.slice(0,-1):unit)
export const observedQuantity = (item: SupplyItem) => item.estimatedQuantity !== '' &&
  Number.isFinite(Number(item.estimatedQuantity)) ? Number(item.estimatedQuantity) : null

export function StockForecast({item,today}:{item:SupplyItem;today:string}) {
  const {hidden}=useMoneyPrivacy()
  if (!inventoryEnabled()) return null
  if (hidden) return <span>Amount hidden</span>
  const qty=observedQuantity(item)
  const forecast=stockForecast(item,today,qty,item.quantity && !item.levelState ? Number(item.quantity) : null)
  const {level,range}=forecast
  const marker=level ? {'--refill':(level.refill/level.full*100)+'%'} as CSSProperties : undefined
  return <div className="money-stack stock-forecast">
    <h3 className="v7-card-title">{forecast.text}</h3>
    {qty!==null && <p>{item.grade==='estimated'?'Estimated ':''}{units(qty,item.unit)} in stock</p>}
    {level && <div style={marker} className="stock-level">
      <Meter label={`Stock in ${item.unit} · refill at ${display(level.refill)}`} value={level.quantity} max={level.full}/>
    </div>}
    {range && item.levelEstimate && <p className="money-meta">Estimated quantity {display(item.levelEstimate.low)}–{units(item.levelEstimate.high,item.unit)}</p>}
    {range && <p className="money-meta">Estimated range {range.low}–{range.high} days</p>}
    {item.dailyRate>0 && <p className="money-meta">{units(item.dailyRate,item.unit)} per day · counted {moneyDate(item.observedOn)}</p>}
    {forecast.daysToRefill!==null && <p className="money-meta">{forecast.daysToRefill===0?'At or below refill level':
      `Estimated refill in ${forecast.daysToRefill} ${forecast.daysToRefill===1?'day':'days'}`}</p>}
    {item.expiresOn && <p className={forecast.expiryFirst?'money-supply-urgent':'money-meta'}>
      {item.expiresOn<today?'Use-by date passed':'Use by '+moneyDate(item.expiresOn)}
    </p>}
    {qty!==null && qty>item.reorderAt && item.grade!=='stale' && item.grade!=='missing' &&
      <p className="money-chip" data-tone="good"><CheckCircle aria-hidden="true"/>Above your refill level.</p>}
  </div>
}

export function InventoryWidget({snapshot,items}:{snapshot:MoneySnapshot;items:readonly SupplyItem[]}) {
  const {hidden}=useMoneyPrivacy()
  const [selected,select]=useState('')
  const [editing,edit]=useState(false)
  if (!inventoryEnabled() || !items.length) return null
  if (hidden) return <p>Amount hidden</p>
  const item=items.find(row=>row.id===selected) ?? items[0]
  return <MoneySection title={inventoryTitle}>
    <div className="v7-card money-stack">
      <div className="money-between"><h3 className="v7-card-title">Use first · {item.label}</h3>
        <Button onClick={()=>edit(true)}>Edit widget</Button></div>
      <StockForecast item={item} today={moneyViewDate(snapshot)}/>
      <MoneyLink to={'/money/supplies/'+item.id}>View stock</MoneyLink>
    </div>
    {editing && <Sheet open title="Edit widget" onClose={()=>edit(false)} className="money-sheet">
      <div className="money-form">
        <SelectField label="Supply to show" value={item.id} onChange={event=>select(event.target.value)}>
          {items.map(row=><option key={row.id} value={row.id}>{row.label}</option>)}
        </SelectField>
        <Button onClick={()=>edit(false)}>View inventory</Button>
      </div>
    </Sheet>}
  </MoneySection>
}

/** The workspace owns the link and the generic count. Keep the optional
 * forecast here noninteractive and clear it with the same source mask. */
export function InventorySummary({snapshot}:{snapshot:MoneySnapshot}) {
  const {hidden}=useMoneyPrivacy()
  if (hidden || !inventoryEnabled()) return null
  const today=moneyViewDate(snapshot)
  const items=snapshot.supplies.filter(item=>!item.archived).map(item=>{
    const qty=observedQuantity(item)
    const forecast=stockForecast(item,today,qty,null)
    return {item,qty,forecast,first:Math.min(forecast.expiresIn??Infinity,forecast.daysToEmpty??Infinity)}
  })
  const next=items.sort((a,b)=>a.first-b.first)[0]
  if (!next) return null
  const {item,qty,forecast}=next
  return <span>Use first · {item.label} · {forecast.text}
    {qty!==null && item.grade!=='stale' && item.grade!=='missing' &&
      ' · '+(item.grade==='estimated'?'Estimated ':'')+units(qty,item.unit)+' in stock'}
    {forecast.expiryFirst && item.expiresOn && ' · '+(item.expiresOn<today?'Use-by date passed':'Use by '+moneyDate(item.expiresOn))}
  </span>
}
