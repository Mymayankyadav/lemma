import type {ExamHomeSitting} from '../../data/exam/contract'
import type {ProjectSummary} from '../../data/types'
import type {FlagName} from '../../flags'
import {moneyAreas} from '../../features/money/MoneyAreas'
import {orderPaths} from '../../features/projects/v7/pathsModel'
import type {BrowserSettingsState} from '../../features/settings/browserSettings'
import {settingSections,settingsGroups,settingsSectionAvailable} from '../../features/settings/v8/settingsIndex'
import type {LineIconName} from '../../ui/line/iconPaths'
import {subjectClass} from '../../ui/line/subjects'
import type {Opened} from './opened'
import {LINE_PLACES} from './places'
import {ownPaths,pathPart,type Way} from './ways'

type Exam=Pick<ExamHomeSitting,'id'|'slug'|'starts_at'|'status'|'duration_minutes'>
export type WayTableInput={
  projects:readonly ProjectSummary[]
  books:readonly {id:string;name:string}[]
  enabled:(flag:FlagName)=>boolean
  browser:boolean
  sites:readonly {name:string;address:string}[]
  opened:Opened
  now:Date
  exams?:readonly Exam[]
  browserSettings?:BrowserSettingsState
}

const validSegment=(value:string)=>!!value.trim()&&!/^(?:\.|\.\.)$|[/\\\u0000-\u001f\u007f]/.test(value)
function siteAddress(raw:string){
  if(!/^https:\/\/[^/\\\s]/i.test(raw)||/[\\\u0000-\u001f\u007f]/.test(raw))return
  try{
    const url=new URL(raw)
    if(url.protocol==='https:'&&!url.username&&!url.password)return url.href
  }catch{/* A stale bookmark is not a destination. */}
}

function item(parent:string,name:string,to:string,sign:LineIconName,also?:string[]):Way{
  return {path:parent+'/'+pathPart(name),name,to,sign,...(also&&{also})}
}

/** Give each visit to its closest matching address. A tab beats its parent,
 * and a child route must start on a path boundary. */
function visits(ways:readonly Way[],opened:Opened){
  const seen=new Map<string,number>()
  const addresses=new Set(ways.map(way=>way.to))
  const pages=ways.filter(way=>way.to.startsWith('/')&&way.to!=='/').map(way=>{
    const [path,query]=way.to.split('?')
    return {to:way.to,path,parameters:Array.from(new URLSearchParams(query))}
  }).sort((a,b)=>b.path.length-a.path.length||b.parameters.length-a.parameters.length)
  for(const [address,at] of Object.entries(opened)){
    let to=addresses.has(address)?address:undefined
    if(!to&&address.startsWith('/')){
      const [here,query]=address.split('?')
      const params=new URLSearchParams(query)
      to=pages.find(page=>(here===page.path||here.startsWith(page.path+'/'))&&
        page.parameters.every(([key,value])=>params.get(key)===value))?.to
    }
    if(to&&Number.isFinite(at)&&at>(seen.get(to)??0))seen.set(to,at)
  }
  return (way:Way):Way=>seen.has(way.to)?{...way,seen:seen.get(way.to)}:way
}

export function wayTable({projects,books,enabled,browser,sites,opened,now,exams=[],browserSettings}:WayTableInput):Way[]{
  const [today,tutor,life,web]=LINE_PLACES
  const root=(place:typeof LINE_PLACES[number],sign:LineIconName,also?:string[])=>item('',place.label,place.to,sign,also)
  const days=root(today,'sun',['home'])
  const day=(name:string,to:string,sign:LineIconName,also?:string[])=>item(days.path,name,to,sign,also)
  const table:Way[]=[days,
    day('Day','/calendar?view=day','cal',['calendar']),
    day('Week','/calendar?view=week','cal',['calendar']),
    day('Month','/calendar?view=month','cal',['calendar']),
    day('Coming up','/calendar?view=agenda','cal',['calendar','agenda']),
    day('Tasks','/tasks','check',['todo']),
    day('Focus','/focus','clock',['timer']),
    day('What needs you','/proposals','hand',['inbox','approvals']),
    day('Close the day','/today/close','moon',['evening']),
  ]

  const study=root(tutor,'chat',['study'])
  const hub=(name:string,to:string,sign:LineIconName,also?:string[])=>item(study.path,name,to,sign,also)
  const paths=orderPaths(projects.filter(project=>!project.system&&!project.deletion&&
    project.status!=='archived'&&validSegment(project.slug)&&project.title.trim()))
  const slugs=new Set(paths.map(path=>path.slug))
  const upcoming=enabled('examMode')?exams.filter(exam=>slugs.has(exam.slug)&&exam.status!=='cancelled'&&
    exam.status!=='finished'&&exam.starts_at&&Date.parse(exam.starts_at)+(exam.duration_minutes??0)*60000>now.getTime())
    .sort((a,b)=>Date.parse(a.starts_at!)-Date.parse(b.starts_at!)):[]
  const fixed=[hub('Cards','/cards','cards')]
  if(enabled('reader')){
    const library=hub('Library','/read','book',['reader','books'])
    fixed.push(library)
    for(const book of books)if(validSegment(book.id)&&book.name.trim())
      fixed.push(item(library.path,book.name,'/read/'+encodeURIComponent(book.id),'book'))
  }
  fixed.push(hub('Atlas','/atlas','map'),hub('Plans','/projects','list',['paths']),hub('Review','/review','redo'))
  const next=upcoming[0]
  if(next)fixed.push(hub('Exam','/p/'+encodeURIComponent(next.slug)+'?exam='+encodeURIComponent(next.id),'flag'))
  fixed.push(hub('Practice','/practice','pencil'))
  if(enabled('padLocal'))fixed.push(hub('Pads','/pad','tablet'))
  fixed.push(hub('Sessions','/log','clock',['log','time']))

  // Reserve permanent destinations first. Assign suffixes before sorting by
  // recent use, so a visit cannot swap two identically named subjects.
  const subjects=ownPaths([...fixed,...paths.map(project=>({
    ...hub(project.title,'/p/'+encodeURIComponent(project.slug),'layers'),tone:subjectClass(project.subject.name),
  }))]).slice(fixed.length)
  const groups=subjects.map((subject,index)=>{
    const tab=(name:string,sign:LineIconName)=>item(subject.path,name,subject.to+'?tab='+pathPart(name),sign)
    const rows=[subject,tab('Cards','cards'),tab('Sessions','clock'),tab('Sources','file')]
    if(upcoming.some(exam=>exam.slug===paths[index].slug))rows.push(tab('Exam','flag'))
    return rows
  })
  const seen=visits([...groups.flat(),...fixed],opened)
  groups.sort((a,b)=>(seen(b[0]).seen??0)-(seen(a[0]).seen??0))
  table.push(study,...groups.flat(),...fixed)

  const home=root(life,'home')
  const daily=(name:string,to:string,sign:LineIconName,also?:string[])=>item(home.path,name,to,sign,also)
  table.push(home)
  if(enabled('money')){
    const money=daily('Money','/money','bag')
    table.push(money)
    for(const area of moneyAreas){
      if(area.to==='/money/supplies'||('flag' in area&&!enabled(area.flag)))continue
      table.push(item(money.path,area.label,area.to,'bag'))
    }
  }
  table.push(daily('Mail','/life/mail','mail'))
  if(enabled('habitGoals'))table.push(daily('Goals','/goals','target',['habits']))
  table.push(daily('Sleep','/insights/life','moon'))
  if(enabled('money')&&enabled('moneySupplies'))table.push(daily('Supplies','/money/supplies','bag',['stock']))
  if(enabled('workflows'))table.push(daily('Routines','/life?section=workflows','play',['workflows']))
  table.push(daily('Notebook','/more/notebook','pencil',['notes']),daily('Memory','/life/memory','info'))

  const internet=root(web,'globe',['browser'])
  table.push(internet)
  if(browser){
    const lists=[
      item(internet.path,'Open pages','web:pages','layers'),
      item(internet.path,'Stars','web:stars','star',['bookmarks']),
      item(internet.path,'Reading list','web:reading','bookmark'),
      item(internet.path,'History','web:history','clock'),
      item(internet.path,'Downloads','web:downloads','down2'),
    ]
    const own=sites.flatMap(({address,name})=>{
      const to=siteAddress(address)
      return to&&name.trim()?[item(internet.path,name,to,'globe')]:[]
    }).slice(0,24)
    table.push(...ownPaths([...lists,...own]).slice(lists.length),...lists)
  }

  const settings=item('','Settings','/settings','tune',['preferences'])
  table.push(settings)
  const context={life:enabled('life'),universalSearch:enabled('universalSearch'),browser:browserSettings}
  for(const {sections} of settingsGroups)for(const section of sections)if(settingsSectionAvailable(section,context))
    table.push(item(settings.path,settingSections[section],'/settings?section='+section,'tune'))
  return ownPaths(table).map(visits(table,opened))
}
