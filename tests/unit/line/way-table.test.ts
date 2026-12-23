import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import {wayTable,type WayTableInput} from '../../../src/app/line/wayTable'
import {readOpened,rememberOpened} from '../../../src/app/line/opened'
import {findWays,inside,pathPart} from '../../../src/app/line/ways'
import {linePlaceFor} from '../../../src/app/line/places'
import {publishAuth} from '../../../src/data/authBoundary'
import type {ProjectSummary} from '../../../src/data/types'
import {setSuggestFromOpened} from '../../../src/features/search/history'
import {LINE_ICONS} from '../../../src/ui/line/iconPaths'

const now=new Date('2026-12-23T08:00:00Z')
function project(slug:string,title:string,change:Partial<ProjectSummary>={}):ProjectSummary{
  return {id:slug,slug,title,status:'active',done:0,total:0,current:null,lastActivityAt:null,
    subject:{id:'algebra',name:'Algebra',position:1,glyph:'A',hue:'cyan'},cardsCount:0,sessionsCount:0,sourcesCount:0,...change}
}
const data:WayTableInput={
  enabled:()=>true,browser:true,now,opened:{},
  browserSettings:{preference:undefined,showNativeSettings:true},
  projects:[project('linear','Linear Algebra'),project('topology','Topology')],
  books:[{id:'b1',name:'Difference Equations'}],
  sites:[{name:'arXiv',address:'https://arxiv.example/'}],
  exams:[{id:'exam-one',slug:'topology',status:'active',starts_at:'2026-12-25T08:00:00Z'}],
}
const list=(input:Partial<WayTableInput>={})=>wayTable({...data,...input})
const paths=(input:Partial<WayTableInput>={})=>list(input).map(way=>way.path)

describe('one address table for the bar and the browser',()=>{
  it('uses complete and unique paths, known signs and matching places, including nested pages',()=>{
    const table=list(),all=new Set(table.map(row=>row.path))
    expect(all.size).toBe(table.length)
    expect(inside(table,'').map(row=>row.path)).toEqual(['/today','/tutor','/life','/web','/settings'])
    for(const row of table){
      expect(row.path.split('/').at(-1),row.path).toBe(pathPart(row.name))
      expect(row.to).toMatch(/^(?:\/(?!\/)|web:|https:\/\/)/)
      expect(Object.hasOwn(LINE_ICONS,row.sign),row.sign).toBe(true)
      const parent=row.path.slice(0,row.path.lastIndexOf('/'))
      if(parent)expect(all.has(parent),row.path).toBe(true)
      if(row.to.startsWith('/')){
        const place=({today:0,tutor:1,life:2,settings:2,web:3} as Record<string,number>)[row.path.split('/')[1]]
        expect(linePlaceFor(row.to),row.to).toBe(place)
      }
    }
    expect(table.find(row=>row.to==='/p/linear')).toMatchObject({tone:'brick'})
    expect(table.find(row=>row.path==='/tutor/exam')?.to).toBe('/p/topology?exam=exam-one')
    expect(inside(table,'/tutor/topology').map(row=>row.name)).toEqual(['Cards','Sessions','Sources','Exam'])
    expect(inside(table,'/tutor/linear-algebra').map(row=>row.name)).toEqual(['Cards','Sessions','Sources'])
    expect(table.filter(row=>row.to==='/money/supplies').map(row=>row.path)).toEqual(['/life/supplies'])
    expect(findWays(table,'/notes')?.opens?.to).toBe('/more/notebook')
    expect(findWays(table,'/bookmarks')?.opens?.to).toBe('web:stars')
  })

  it.each([
    ['reader','/tutor/library'],['padLocal','/tutor/pads'],['money','/life/money'],
    ['moneyInvest','/life/money/investments'],['moneySupplies','/life/supplies'],['habitGoals','/life/goals'],
    ['workflows','/life/routines'],['examMode','/tutor/exam'],['life','/settings/integrations'],
    ['universalSearch','/settings/privacy'],
  ])('removes the %s destinations when unavailable',(off,path)=>{
    expect(paths()).toContain(path)
    const filtered=paths({enabled:flag=>flag!==off})
    expect(filtered.some(value=>value===path||value.startsWith(path+'/'))).toBe(false)
    if(off==='money')expect(filtered).not.toContain('/life/supplies')
    if(off==='examMode')expect(filtered.some(value=>value.endsWith('/exam'))).toBe(false)
  })

  it('has no placeholder subjects, unavailable browser lists or exams for absent, archived or expired subjects',()=>{
    const empty=paths({projects:[]})
    expect(empty).not.toContain('/tutor/exam')
    expect(empty).toContain('/tutor/library/difference-equations')
    const removed={requestedAt:now.toISOString(),purgeAfter:now.toISOString()}
    expect(paths({projects:[project('old','Old',{status:'archived'}),project('hidden','Hidden',{system:true}),
      project('lost','Lost',{deletion:removed}),project('..','Invalid'),project('x/a','Invalid')]})).toEqual(empty)
    for(const exam of [
      {...data.exams![0],status:'finished' as const},
      {...data.exams![0],status:'cancelled' as const},
      {...data.exams![0],starts_at:now.toISOString()},
      {...data.exams![0],starts_at:null},
    ])expect(paths({exams:[exam]}).some(value=>value.endsWith('/exam'))).toBe(false)
    expect(paths({browser:false,browserSettings:undefined}).filter(path=>path.startsWith('/web'))).toEqual(['/web'])
    expect(paths({browserSettings:undefined})).not.toContain('/settings/browser')
  })

  it('keeps like-named subjects and their tabs stable as use changes, reserving permanent destinations',()=>{
    const projects=[project('a','Topology'),project('b','Topology'),project('c','Topology'),project('d','Cards')]
    const table=list({projects,opened:{'/p/c':900,'/p/a':800}})
    expect(inside(table,'/tutor').slice(0,4).map(row=>row.to)).toEqual(['/p/c','/p/a','/p/d','/p/b'])
    expect(table.find(row=>row.path==='/tutor/cards')?.to).toBe('/cards')
    for(const [slug,part] of [['a','topology'],['b','topology-2'],['c','topology-3'],['d','cards-2']]){
      expect(table.find(row=>row.path==='/tutor/'+part)?.to).toBe('/p/'+slug)
      expect(table.find(row=>row.path==='/tutor/'+part+'/cards')?.to).toBe('/p/'+slug+'?tab=cards')
    }
    expect(findWays(table,'/topol')?.opens?.to).toBe('/p/c')
    expect(findWays(table,'/tutor/topology')?.opens?.to).toBe('/p/a')
  })

  it('matches the most specific address, with path boundaries and structured query keys',()=>{
    const table=list({opened:{'/p/linear?x=a&tab=cards':5,'/p/linear-long':10,'/p/linear/checkpoint/1':4,
      '/settings?section=privacy':6,'/money/bills/4':9,'/calendar?view=week':8}})
    const at=(to:string)=>table.find(row=>row.to===to)?.seen
    expect(at('/p/linear')).toBe(4)
    expect(at('/p/linear?tab=cards')).toBe(5)
    expect(at('/money/bills')).toBe(9)
    expect(at('/money')).toBeUndefined()
    expect(at('/settings?section=privacy')).toBe(6)
    expect(at('/settings')).toBeUndefined()
    expect(at('/calendar?view=week')).toBe(8)
    expect(at('/calendar?view=day')).toBeUndefined()
  })

  it('keeps only the first 24 valid HTTPS sites and prevents a bookmark from taking a built-in path',()=>{
    const sites=[...['javascript:void(0)','https://user@example.org','http://insecure.example','/path'].map(address=>({address,name:'Bad'})),
      ...Array.from({length:30},(_,i)=>({name:'History',address:'https://saved.example/'+i}))]
    const web=inside(list({sites}),'/web')
    expect(web.filter(row=>row.to.startsWith('https:'))).toHaveLength(24)
    expect(web.find(row=>row.path==='/web/history')?.to).toBe('web:history')
    expect(web.find(row=>row.path==='/web/history-2')?.to).toBe('https://saved.example/0')
    expect(web.some(row=>row.name==='Bad')).toBe(false)
  })
})

describe('local opened addresses',()=>{
  const flags='/?demo=0&flags=v7Shell,v8Look,v12Look,lineLook'
  beforeEach(()=>{
    history.replaceState({},'',flags)
    localStorage.clear();sessionStorage.clear()
    publishAuth({id:'owner-a'})
  })
  afterEach(()=>{
    publishAuth(null);history.replaceState({},'','/')
    localStorage.clear();sessionStorage.clear();vi.restoreAllMocks()
  })
  it('keeps forty most recent addresses on this device, not search text, and clears on sign out',()=>{
    for(let i=0;i<45;i++)rememberOpened('/p/path-'+i,i+1)
    rememberOpened('/p/path-5?tab=cards&q=secret#token',50)
    rememberOpened('/p/path-5?q=otherText',51)
    expect(Object.keys(readOpened())).toHaveLength(40)
    expect(readOpened()['/p/path-5']).toBe(51)
    expect(readOpened()['/p/path-5?tab=cards']).toBe(50)
    expect(readOpened()['/p/path-4']).toBeUndefined()
    const stored=localStorage.getItem('lemma.ways.opened.v1.owner-a')
    expect(stored).not.toMatch(/secret|token|otherText/)
    publishAuth(null)
    expect(readOpened()).toEqual({})
    expect(localStorage.getItem('lemma.ways.opened.v1.owner-a')).toBeNull()
  })
  it('does not import another account, lose visits when suggestions are off, or write with the flag off',()=>{
    rememberOpened('/p/linear',2)
    setSuggestFromOpened(false)
    expect(readOpened()).toEqual({})
    setSuggestFromOpened(true)
    expect(readOpened()).toEqual({'/p/linear':2})
    publishAuth({id:'owner-b'})
    expect(readOpened()).toEqual({})
    history.replaceState({},'',flags.replace(',lineLook',',-lineLook'))
    rememberOpened('/tasks',3)
    expect(localStorage.getItem('lemma.ways.opened.v1.owner-b')).toBeNull()
  })
  it('ignores unreadable storage, invalid targets and unrelated keys',()=>{
    localStorage.setItem('lemma.ways.opened.v1.owner-a','broken JSON')
    expect(readOpened()).toEqual({})
    for(const target of ['//host','anything','/\\bad','web:unavailable','https://unlisted.invalid'])rememberOpened(target)
    expect(readOpened()).toEqual({})
    vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw Error('quota')})
    expect(()=>rememberOpened('/tasks')).not.toThrow()
  })
})
