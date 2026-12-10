import {describe,expect,it} from 'vitest'
import {estimateLevelStock,refreshSupplyLevelEstimates} from '../../../../supabase/functions/money-engine/stock'
import type {LevelStockInput} from '../../../../supabase/functions/money-engine/stock'

const day='2026-12-10'
const date=(offset:number)=>new Date(Date.parse(day+'T12:00:00Z')-offset*86400000).toISOString().slice(0,10)
const input=(id:string):LevelStockInput=>({
  id,on:day,version:1,sourceId:id+'-reading',expiresOn:null,dailyRate:1,lowAt:2,
  events:[{id:id+'-reading',on:day,kind:'level',quantity:10}],
})

describe('stock history freshness and worker pages',()=>{
  it('keeps a complete current window after a newly recorded older observation',()=>{
    const events:LevelStockInput['events']=Array.from({length:80},(_,index)=>({
      id:'event-'+index,on:date(79-index),kind:index===0?'level':'enough',quantity:index===0?100:0,
    }))
    const current={...input('stock'),events,sourceId:'event-79'}
    expect(estimateLevelStock(current)).not.toBeNull()
    const backfilled={...current,sourceId:'historical',sourceOn:date(80)}
    expect(estimateLevelStock(backfilled)).toMatchObject({sourceId:'historical',runout:expect.any(Object)})
    for(const sourceOn of [undefined,date(79),date(78),date(91),'not-a-date']) {
      expect(estimateLevelStock({...backfilled,sourceOn})).toBeNull()
    }
    expect(estimateLevelStock({...backfilled,events:events.slice(1)})).toBeNull()
    expect(estimateLevelStock({...backfilled,events:[events[1],events[0],...events.slice(2)]})).toBeNull()
  })

  it('stores every estimate in bounded pages and advances even if a whole page is unestimable',async()=>{
    for(const unestimable of [false,true]) {
      const pages=[Array.from({length:50},(_,n)=>({...input('item-'+n),dailyRate:unestimable?0:1})),[input('last')]]
      const reads:Array<{name:string;args:Record<string,unknown>}>=[]
      const batches:unknown[][]=[]
      const result=await refreshSupplyLevelEstimates(async(name,args)=>{
        if(name==='money_supply_level_store') {
          batches.push(args.p_results as unknown[])
          return {data:(args.p_results as unknown[]).length,error:null}
        }
        reads.push({name,args})
        return {data:pages.shift()??[],error:null}
      },'job','lease')
      expect(result).toBeNull()
      expect(reads.map(row=>row.name)).toEqual(['money_supply_level_inputs','money_supply_level_page'])
      expect(reads[1].args).toEqual({p_job_id:'job',p_lease_id:'lease',p_after:'item-49'})
      expect(batches.map(batch=>batch.length)).toEqual(unestimable?[1]:[50,1])
    }
  })

  it('propagates input and checkpoint failures before attempting the next page',async()=>{
    expect(await refreshSupplyLevelEstimates(async()=>({data:null,error:'failed'}),'job','lease'))
      .toBe('stock_inputs_unavailable')
    const names:string[]=[]
    expect(await refreshSupplyLevelEstimates(async(name)=>{
      names.push(name)
      return name==='money_supply_level_store'?{data:null,error:'failed'}:{data:[input('item')],error:null}
    },'job','lease')).toBe('stock_checkpoint_unavailable')
    expect(names).toEqual(['money_supply_level_inputs','money_supply_level_store'])
  })
})
