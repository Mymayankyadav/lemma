import {useEffect, useState} from 'react'
import type {PlanGroup} from '../../contracts'
import {onAccountChange} from '../../data/authBoundary'
import type {NativeBrowserGroup as Group} from '../../platform/bridge'
import {isNative} from '../../platform/native'
import {platformPort} from '../../platform/port'
import {Button, Icon, KolamLine, Sheet, lineOn} from '../../ui/line'
import './group-step.css'

const choice = {
  until: {all:'One after another', changed:'Until one has changed'},
  what: {date:'The closing date', price:'The price', word:'What stands next to a word', changes:'Anything new'},
  changed_only: {yes:'If it changed, keep it', no:'Keep it every time'},
  if_missing: {skip:'Skip it, say which', stop:'Stop there'},
  afterwards: {close:'Close them again', keep:'Leave them open'},
} as const
const help = {
  date:'The date near “deadline”, “closes” or “apply by”', price:'The first amount with its currency',
  word:'A date, an amount or a number', changes:'More than a few words have changed',
}
const heading = {alias:'Choose a group',until:'Go through the pages',what:'On each page',
  changed_only:'What to keep',if_missing:'If a page won’t open',afterwards:'Afterwards'}
type Menu = keyof typeof heading
const numbers = ['','One','Two','Three','Four','Five']
const pages = (n:number) => (numbers[n]??n)+(n===1?' page':' pages')
const colours = ['brick','sea','marigold','neel','hibiscus','ochre','plum','violet']

type Props = {node:PlanGroup; save:(value:PlanGroup)=>void; close:()=>void}
export function GroupEditor({node,set}:{node:PlanGroup;set:Props['save']}) {
  const [open,show] = useState(false)
  if (!lineOn()) return null
  return <>
    <Button kind="quiet" onClick={()=>show(true)}>Edit group step</Button>
    {open && <GroupStep node={node} save={value=>{set(value);show(false)}} close={()=>show(false)}/>}
  </>
}

export function GroupStep({node, save, close}:Props) {
  const [list,load] = useState<readonly Group[]>()
  const [draft,edit] = useState(node)
  const [menu,show] = useState<Menu>()
  const [error,say] = useState('')
  const native = isNative()
  const enabled = lineOn()
  useEffect(()=>{
    if (!native || !enabled) return
    let active = true
    const off = onAccountChange(()=>{active=false;load([]);say('Choose your group again.')})
    void platformPort.life.browserGroups().then(result=>{
      if (!active) return
      if (!result.ok) { say('No groups here.');return }
      load(result.groups)
      if (!result.groups.length) say('Open a group of up to five pages in Web first.')
      else if (!result.groups.some(g=>g.alias===node.alias && g.count<=5)) show('alias')
    }).catch(()=>{if (active) say('No groups here.')})
    return ()=>{active=false;off()}
  },[native,enabled,node.alias])
  if (!enabled) return null
  const group = list?.find(g=>g.alias===draft.alias && g.count<=5)
  const changed = draft.changed_only?'yes':'no'
  const word = draft.word?.trim()
  function pick(field:Exclude<Menu,'alias'>,key:string) {
    if (field==='changed_only') edit({...draft,changed_only:key==='yes'})
    else if (field==='what') {
      const {word:previous,...rest}=draft
      edit({...rest,what:key as PlanGroup['what'],...(key==='word'&&{word:previous??''})})
    } else edit({...draft,[field]:key})
    show(undefined)
  }
  const inlineChoice = (key:'alias'|'until',text:string) => <a href={'#'+key} role="button"
    onClick={event=>{event.preventDefault();show(key)}}
    onKeyDown={event=>{if(event.key===' '){event.preventDefault();show(key)}}}>{text}</a>
  return <Sheet open title={menu?heading[menu]:'A group of pages'}
    onClose={()=>menu&&group?show(undefined):close()} className="ln-group-sheet">
    {!native ? <p>Your groups are on your phone. Open this there.</p> :
      error ? <p role="status">{error}</p> :
      !list ? <p role="status">Getting groups…</p> :
      menu==='alias' ? list.map(g=><button key={g.alias} type="button" className="ln-group-option"
        disabled={g.count>5} aria-pressed={draft.alias===g.alias} onClick={()=>{edit({...draft,alias:g.alias});show(undefined)}}>
        <span>{g.name}<small>{pages(g.count)}{g.count>5?' · Choose up to five pages in Web.':''}</small></span>{draft.alias===g.alias&&<Icon name="check"/>}
      </button>) :
      menu ? Object.entries(choice[menu]).map(([key,label])=>{
        const current=key===(menu==='changed_only'?changed:draft[menu])
        return <button key={key} type="button" className="ln-group-option" aria-pressed={current} onClick={()=>pick(menu,key)}>
          <span>{label}{menu==='what'&&<small>{help[key as keyof typeof help]}</small>}</span>{current&&<Icon name="check"/>}
        </button>
      }) :
      group && <>
        <p className="ln-group-sentence">Open {inlineChoice('alias',group.name+' pages')},{' '}
          {inlineChoice('until',choice.until[draft.until].toLowerCase())}, while I watch.</p>
        <div className="ln-group-card" style={{background:colours.includes(group.colour)?'var(--ln-'+group.colour+'-pale)':'var(--ln-tint)'}}>
          <div><KolamLine shape="row" unit={19} width={group.count*19+6} height={34} total={group.count} done={group.count} label={false}/>
            <strong>{pages(group.count)}</strong>
            <button type="button" onClick={()=>show('alias')}>Change</button>
          </div>
          <ul>{group.pages.map((p,i)=><li key={i}>{p.name}</li>)}</ul>
        </div>
        <h3>On each page</h3>
        <button type="button" className="ln-group-row" onClick={()=>show('what')}>
          <span><Icon name="eye" size={23}/></span>Read {choice.what[draft.what].toLowerCase()}
        </button>
        {draft.what==='word'&&<label className="ln-group-word">Word<input maxLength={64}
          value={draft.word??''} onChange={e=>edit({...draft,word:e.target.value})}/></label>}
        <button type="button" className="ln-group-row" onClick={()=>show('changed_only')}>
          <span><Icon name="split" size={23}/></span>{choice.changed_only[changed]}
        </button>
        {(['if_missing','afterwards'] as const).map(field=><button key={field} type="button"
          className="ln-group-option" onClick={()=>show(field)}>{heading[field]}
          <small>{field==='if_missing'?choice.if_missing[draft.if_missing]:choice.afterwards[draft.afterwards]}</small>
        </button>)}
        <Button grow disabled={draft.what==='word'&&!word} onClick={()=>save({...draft,...(word&&{word})})}>Done</Button>
      </>}
  </Sheet>
}
