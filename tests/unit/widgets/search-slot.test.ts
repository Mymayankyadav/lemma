import {afterEach,beforeEach,describe,expect,it} from 'vitest'
import {validSlot} from '../../../src/data/widgets/package'
import {readPackage,type Version} from '../../../src/data/widgets'
import {searchRef,supportsSearch} from '../../../src/data/widgets/searchPlacement'
import {measureRequest} from '../../../src/data/widgets/measures'
import {duration,studyWeek} from '../../../src/widgets/view/studyWeek'
import type {Projection} from '../../../src/widgets/view/layout'

const shape={unit:'minutes',shape:'series',nullable:true} as const
const input={alias:'minutes',source:'study.week',field:'minutes_by_subject',...shape} as const
const destination={placement:'search.result',slot:'study.week'} as const
const artifact={
  id:'Study',revision:1,host_version:1,manifest:{title:'Weekly study',history_days:7,purpose:'summary',placements:[destination]},
  inputs:[input],calculation:JSON.stringify({version:1,inputs:{minutes:shape},expression:{op:'read',name:'minutes'}}),
  layout:JSON.stringify({version:1,root:{kind:'plot',field:'minutes'}}),output:{field:'minutes',...shape},
  fixtures:[{sample:'boundary',expect:[1,2,3]}],
}
const digest='a'.repeat(64)
const source=JSON.stringify(artifact)
const version:Version={id:'Study',revision:1,source,digest,passed:1,artifact:readPackage(source),
  slots:[{...destination,current:digest,expires_ms:99999,revoked:false,denied:false}]}
const data:Projection={source:'Study',period:'This week',asOf:'Today',labels:Array(7).fill(['Topology','Analysis']).flat(),
  series:[{field:'minutes',unit:'minutes',label:'Minutes',values:[90,0,60,0,45,0,0,90,0,0,0,0,0,0]}]}
const flags=(s:string)=>history.replaceState(null,'','/?flags='+s)
beforeEach(()=>flags('actionBar,universalSearch,customViews'))
afterEach(()=>flags(''))

describe('search placement and weekly source',()=>{
  it('pins the approved host, digest, fixtures, exact slot, revision and expiry',()=>{
    expect(validSlot(destination)).toBe(true)
    expect(supportsSearch(version.artifact,'study.week')).toBe(true)
    expect(searchRef(version,'study.week',10)).toMatchObject({placement:'search.result',digest,revision:1})
    expect(searchRef(version,'study.week',99999)).toBeNull()
    expect(searchRef(version,'other',10)).toBeNull()
    for (const change of [{digest:'b'.repeat(64)},{revision:2},{passed:0},{id:'Other'}]) {
      expect(searchRef({...version,...change},'study.week',10)).toBeNull()
    }
    for(const change of [{denied:true},{revoked:true},{current:null},{expires_ms:null}]) {
      expect(searchRef({...version,slots:[{...version.slots[0],...change}]},'study.week',10)).toBeNull()
    }
    for(const placement of ['money.widget','tutor','goal','run'] as const) {
      expect(searchRef({...version,slots:[{...version.slots[0],placement}]},'study.week',10)).toBeNull()
    }
    for(const set of ['actionBar,universalSearch','customViews','actionBar,customViews']) {
      flags(set)
      expect(searchRef(version,'study.week',10)).toBeNull()
    }
  })
  it('refuses a broader study source, write-capable fields and query props',()=>{
    for(const patch of [
      {manifest:{...artifact.manifest,history_days:8}}, {query:'sample'},
      {inputs:[{...input,field:'raw'}]}, {inputs:[{...input,action:'open'}]},
      {manifest:{...artifact.manifest,placements:[{placement:'run',slot:'study.week'}]}},
    ]) expect(()=>readPackage(JSON.stringify({...artifact,...patch}))).toThrow()
  })
  it('keeps search and Money reads separate even for an identical digest',()=>{
    const slots=[{placement:'search.result',slot:'money.expense'},{placement:'money.widget',slot:'money.expense'}] as const
    const measure={unit:'minor_inr',shape:'series',nullable:true}
    const source=JSON.stringify({...artifact,manifest:{...artifact.manifest,placements:slots},
      inputs:[{...measure,alias:'minutes',source:'money.expense',field:'total'}],
      calculation:JSON.stringify({version:1,inputs:{minutes:measure},expression:{op:'read',name:'minutes'}}),
      output:{field:'minutes',...measure}})
    const plans=slots.map(slot=>measureRequest({...version,source},slot,'2020-01-07','UTC'))
    expect(plans[0]?.sources[0].scopes.map(scope=>scope.placement)).toEqual(Array(7).fill('search'))
    expect(plans[1]?.sources[0].scopes.map(scope=>scope.placement)).toEqual(Array(7).fill('money'))
  })
  it('derives the 285-minute answer, legend, rows and totals from one partition',()=>{
    const week=studyWeek(data)!
    expect(week).toMatchObject({total:285,totals:[195,90],summary:'4h 45m studied this week',
      legend:'Topology 3h 15m · Analysis 1h 30m',recorded:4})
    expect(week.columns.flatMap(row=>row.values)).toEqual(data.series[0].values)
    expect(duration(0)).toBe('0m')
    expect(duration(60)).toBe('1h')
    expect(studyWeek({...data,series:[{...data.series[0],values:Array(14).fill(0)}]})?.summary).toBe('No study time recorded this week')
  })
  it('withholds ambiguous or over-budget results',()=>{
    for(const patch of [{unit:'count' as const},{values:Array(14).fill(null)},{values:Array(14).fill(-1)}])
      expect(studyWeek({...data,series:[{...data.series[0],...patch}]})).toBeNull()
    expect(studyWeek({...data,labels:Array(14).fill('duplicate')})).toBeNull()
    expect(studyWeek({...data,labels:Array(504).fill('x'),series:[{...data.series[0],values:Array(504).fill(1)}]})).toBeNull()
  })
})
