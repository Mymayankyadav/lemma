import { useRef, useState, useSyncExternalStore } from 'react'
import { useQuery } from '@tanstack/react-query'
import { isFlagOn } from '../../../../flags'
import { getMoneyApi } from '../../../../data/money/api'
import { moneySessionKey } from '../../../../data/money/session'
import { useRefreshMoney } from '../../../../data/money/queries'
import { subscribeDeviceSession } from '../../../../data/deviceSession'
import { getDemoProfile, getMode } from '../../../../data/mode'
import { addDays } from '../../../../lib/calendar'
import { period } from '../../../../habits/rules'
import { checkActivity, stockGoalCommand, type StockCommand } from '../../../../data/money/stockActivity'
import { usagePeriod } from '../../../../data/money/stockUsage'
import type { MoneySnapshot, SupplyItem } from '../../../../data/money/contract'
import { moneyViewDate } from '../../format'
import { inventoryEnabled } from './StockWidget'

const sessionKey=()=>getMode()==='demo'?'demo-'+getDemoProfile():moneySessionKey()

export function useStock(snapshot:MoneySnapshot,item:SupplyItem) {
  const owner=useSyncExternalStore(subscribeDeviceSession,sessionKey,sessionKey)
  const goals=isFlagOn('habitGoals')
  const date=moneyViewDate(snapshot)
  const now=snapshot.mode==='demo'?Date.parse(snapshot.asOf):Date.now()
  const pending=useRef(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [receipt,setReceipt]=useState('')
  const refresh=useRefreshMoney()
  const current=()=>owner && owner===sessionKey() && inventoryEnabled() && goals===isFlagOn('habitGoals')
  const query=useQuery({
    queryKey:['money',owner,'stock-activity',item.id,item.version,date,goals],
    enabled:!!owner && inventoryEnabled(),retry:false,gcTime:0,staleTime:0,
    queryFn:async({signal})=>{
      const raw=await getMoneyApi().stockActivity?.(item.id,goals)
      if (!current() || signal.aborted || !raw || raw.version!==item.version) throw Error('Refresh stock')
      const stock=checkActivity(raw,date,goals)
      const goal=stock.goal
      if (!goal) return {...stock,week:null,previous:[]}
      const history={rows:stock.rows,version:String(stock.version),asOf:now}
      const read=()=>current()?history:null
      const week=await usagePeriod(goal,date,now,signal,read)
      const personal=stock.rows.filter(row=>row.goalId===goal.rule.id && !row.voided)
      const earlier=new Set([addDays(week.result.period.startOn,-7)])
      for (const day of stock.affected) earlier.add(period(goal.rule,day).startOn)
      for (const row of personal) if (row.stockOn && row.on!==row.stockOn) {
        earlier.add(period(goal.rule,row.on).startOn)
        earlier.add(period(goal.rule,row.stockOn).startOn)
      }
      earlier.delete(week.result.period.startOn)
      const previous=await Promise.all([...earlier].sort().reverse().map(day=>usagePeriod(goal,day,now,signal,read)))
      if (!current() || signal.aborted) throw Error('Refresh stock')
      return {...stock,week,previous}
    },
  })
  async function save(build:()=>Promise<StockCommand>|StockCommand,note:string) {
    if (pending.current || !current()) return false
    pending.current=true
    setBusy(true)
    setError('')
    setReceipt('')
    try {
      const cmd=await build()
      if (!current() || (stockGoalCommand(cmd.kind) && !isFlagOn('habitGoals'))) return false
      const ok=await getMoneyApi().recordStock?.(item.id,item.version,crypto.randomUUID(),cmd)
      if (!current()) return false
      if (!ok) {
        setError('Stock changed or the amount is unavailable. Check the count before trying again.')
        await refresh()
        return false
      }
      setReceipt(note)
      await refresh()
      return true
    } catch {
      setError('Check your connection and the serving details before trying again.')
      return false
    } finally {
      pending.current=false
      setBusy(false)
    }
  }
  return {stock:query.isError?null:query.data,query,goals,date,now,save,busy,error,receipt}
}
