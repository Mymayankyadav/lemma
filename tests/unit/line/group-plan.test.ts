import {expect,it} from 'vitest'
import type {PlanGroup} from '../../../src/contracts'
import {blankPlan,newStep,replaceRows} from '../../../src/features/workflows/outline'
import {preview} from '../../../src/features/workflows/preview'
import {compilePlan,eventFor,fakeClock,startRun,transition,type Checkpoint,type EventData} from '../../../src/workflows/interpreter'

function plan(fields:Partial<PlanGroup>={}) {
  const base=blankPlan('weekly')
  const [start,end]=base.root.nodes
  const group={...newStep('group',base) as PlanGroup,alias:'g_one',...fields}
  return replaceRows(base,base.root,[start,group,end])
}
const start={kind:'group_start',alias:'g_one',source_version:1,visible:true,
  pages:[{private:false},{private:false}]} as const

function stoppedAtGroup() {
  const program=compilePlan(plan())
  const clock=fakeClock()
  const apply=(state:Checkpoint,event:EventData)=>transition(program,state,eventFor(state,event),clock)
  const initial=startRun(program,'test',{ready:true},clock)
  const first=apply(initial,{kind:'tick'})
  const second=apply(first.checkpoint,{kind:'tick'})
  expect([...first.intents,...second.intents]).toEqual([])
  expect(second.checkpoint).toMatchObject({status:'waiting',reason:'group_start',spent:{reads:0}})
  return {apply,waiting:second.checkpoint}
}

it('only a visible Start for this version of the non-private group can issue one bounded read',()=>{
  const {apply,waiting}=stoppedAtGroup()
  const forbidden:EventData[]=[{kind:'tick'},{kind:'signal',signal:'owner',alias:'g_one',source_version:1},
    {...start,alias:'another'},{...start,source_version:2},{...start,visible:false},
    {...start,pages:[]},{...start,pages:Array(6).fill({private:false})},
    {...start,pages:[...start.pages.slice(1),{private:true}]}]
  for(const event of forbidden) {
    const result=apply(waiting,event)
    expect(result.intents).toEqual([])
    expect(result.checkpoint).toBe(waiting)
  }
  const active=apply(waiting,start)
  expect(active.checkpoint.spent.reads).toBe(5)
  expect(active.intents).toHaveLength(1)
  const [intent]=active.intents
  expect(intent).toMatchObject({operation:'group',inputs:{},expected:[{name:'pages',value_type:'table',unit:'none'}]})
  expect(apply(active.checkpoint,start).intents).toEqual([])
  const stopped=apply(active.checkpoint,{kind:'stop'}).checkpoint
  expect(stopped.status).toBe('stopped')
  const result={kind:'success',key:intent.key,attempt:0,values:{pages:'table_handle'}} as const
  expect(apply(stopped,result).checkpoint).toBe(stopped)
  const success=apply(active.checkpoint,result).checkpoint
  expect(success.values[intent.node_id]).toEqual({pages:'table_handle'})
  expect(apply(success,{kind:'tick'}).checkpoint.status).toBe('done')
})
it('validates alias type, word presence, output type, budgets, count and effect before publishing',()=>{
  const valid=plan({until:'changed',if_missing:'skip',what:'word',word:'fee'})
  expect(compilePlan(valid).maximum.reads).toBe(5)
  expect(()=>compilePlan({...valid,budgets:{...valid.budgets,reads:4}})).toThrow('Worst-case')
  expect(()=>compilePlan({...valid,resources:[]})).toThrow('alias')
  expect(()=>compilePlan({...valid,resources:[{...valid.resources[0],kind:'tab'}]})).toThrow('alias')
  expect(()=>compilePlan({...valid,resources:[{...valid.resources[0],ports:[]}]})).toThrow('table')
  for(const change of [{what:'word' as const},{what:'word' as const,word:' '},{word:'hidden'}]) {
    expect(()=>compilePlan(plan(change))).toThrow()
  }
  expect(()=>compilePlan(plan({effect:'write' as never}))).toThrow()
  expect(preview(valid,'sample').checkpoint.status).toBe('done')
})
