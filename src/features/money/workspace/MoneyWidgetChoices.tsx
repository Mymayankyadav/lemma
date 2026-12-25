import {ChartNoAxesCombined,ChartNoAxesColumn,Rows3} from 'lucide-react'
import {lazy,Suspense,useEffect,useRef,useState,useSyncExternalStore} from 'react'
import {Link} from 'react-router'
import {subscribeSurfaceBeta} from '../../../app/surfaceBetaPreference'
import {authGeneration,authOwner,onAccountChange} from '../../../data/authBoundary'
import type {MoneySnapshot} from '../../../data/money/contract'
import {draftName} from '../../../data/money/terms'
import {agentEnabled,amountTarget,choice,consultationRevision,moneyChoices,proposalEnabled,sampleSpending,settingsFor,
  type Choice,type Entry,type LayoutItem,type Setting} from '../../../data/widgets/moneyChoices'
import {deviceViews,viewOwner} from '../../../data/widgets/moneyLayout'
import {addMoneyChoice,type PlacementReceipt} from '../../../data/widgets/moneyPlacement'
import {isFlagOn} from '../../../flags'
import {Button,Field} from '../../../ui/v7/components'
import type {CheckedProposal} from '../../../workflows/hosts/widgetReview'
import type {Projection} from '../../../widgets/view/layout'
import {Canvas,ViewBoundary} from '../../widgets/Canvas'
import {SelectField} from '../forms'
import './money-choices.css'

const ViewConsultation=lazy(()=>import('./ViewConsultation').then(module=>({default:module.ViewConsultation})))

type Props={
  entry:Entry; initialQuery?:string; snapshot?:MoneySnapshot; masked:boolean
  edit?:LayoutItem; previousSelection?:LocalSelection; done?:()=>void
}
type LocalSelection={targetMinor?:number;accountId?:string;itemId?:string}
// The chart and the total use the same fictional week.
const sample:Projection={
  source:'Preview',period:'Seven fictional days',asOf:'Preview',
  labels:['Day 1','Day 2','Day 3','Day 4','Day 5','Day 6','Today'],
  series:[{field:'spent',label:'Posted spending',unit:'minor_inr',values:sampleSpending()}],
}
const icons={number:ChartNoAxesColumn,trend:ChartNoAxesCombined,details:Rows3}
function Preview({item,checked,masked}:{item:Choice;checked?:CheckedProposal;masked:boolean}){
  const Icon=icons[item.kind]
  return <>
    <span className="money-meta">Preview · Fictional values</span>
    <h3><Icon aria-hidden="true"/>{item.package?'Workspace view':item.title}</h3>
    {masked?<strong>Amount hidden</strong>:checked?
      <div className="shared-widget"><ViewBoundary fallback={<p>Check inputs</p>}>
        <Canvas data={checked.projection} layout={checked.layout}/>
      </ViewBoundary></div>:
      <strong>{item.example}</strong>}
    {!masked&&!checked&&item.id==='trend'&&
      <div className="shared-widget"><Canvas data={sample} layout={{version:1,root:{kind:'plot',field:'spent'}}}/></div>}
    <span>Source · {item.source}</span>
    <p>{item.package?'Uses only the approved total. Review the tested calculation before adding.':item.calculation}</p>
    {checked&&<details><summary>View calculation · {checked.tests} checks passed</summary>
      <pre>{checked.calculation}</pre></details>}
  </>
}

export function MoneyWidgetChoices(props:Props){
  const enabled=useSyncExternalStore(subscribeSurfaceBeta,proposalEnabled,()=>false)
  const generation=useSyncExternalStore(onAccountChange,authGeneration,authGeneration)
  if(!enabled)return null
  return <Choices key={generation} {...props}/>
}
function Choices({entry,initialQuery='',snapshot,masked,edit,previousSelection,done}:Props){
  const [text,change]=useState(initialQuery)
  const [revision,bump]=useState(1)
  const [selected,pick]=useState<Choice|undefined>(()=>edit?{...choice(edit.template),package:edit.package}:undefined)
  const [review,consult]=useState<Choice>()
  const [checked,approve]=useState<CheckedProposal>()
  const [saved,setSaved]=useState<PlacementReceipt>()
  const [notice,say]=useState('')
  const [busy,wait]=useState(false)
  const [editing,editRequest]=useState(entry==='money')
  const pending=useRef(false),life=useRef<AbortController|null>(null)
  const question=moneyChoices(text,entry)
  const items=checked?[checked.choice,...question.choices.filter(v=>v.id!==checked.choice.id)].slice(0,3):question.choices
  function revise(value:string){
    life.current?.abort()
    change(value);pick(undefined);approve(undefined);consult(undefined);say('');setSaved(undefined)
  }
  useEffect(()=>()=>{
    life.current?.abort()
  },[])
  // Hiding amounts stops a save in progress. The typed request and settings stay.
  useEffect(()=>{
    if(!masked||!pending.current)return
    life.current?.abort()
    wait(false)
  },[masked])
  async function add(item:Choice,settings:Setting,itemId:string,accountId:string){
    if(pending.current||masked)return
    const owner=viewOwner()
    if(!owner){say('Sign in to add a view.');return}
    const operation=new AbortController()
    life.current=operation
    pending.current=true;wait(true);say('')
    try {
      const views=deviceViews(owner)
      const bound=()=>viewOwner()===owner&&!operation.signal.aborted
      const port=views.port(bound,operation.signal,()=>!masked&&document.visibilityState==='visible',
        {targetMinor:settings.targetMinor,itemId,accountId})
      const receipt=await addMoneyChoice(item,settings,port,operation.signal)
      if(bound()){setSaved(receipt);say(edit?'Widget settings saved':'Added to Money')}
    }catch{if(!operation.signal.aborted)say('Not saved — check the settings and try again.')}
    finally{pending.current=false;if(!operation.signal.aborted)wait(false)}
  }
  async function undo(){
    if(!saved||pending.current)return
    pending.current=true;wait(true)
    try {
      if(!await saved.undo())throw Error()
      setSaved(undefined);say('Previous layout restored')
    } catch {say('Layout changed. Open Money to review.')}
    finally {pending.current=false;wait(false)}
  }
  const status=notice&&<p role="status">{notice}</p>
  if(saved)return <section aria-label="Saved widget" className="mw-choices v7-card">
    {status}<Button loading={busy} onClick={undo}>Undo</Button>
    <Button onClick={()=>done?done():revise('')}>Done</Button>
  </section>
  if(selected)return <section aria-label="Edit widget" className="mw-choices v7-card">
    <Preview item={selected} checked={checked?.choice===selected?checked:undefined} masked={masked}/>
    {masked&&<p>Show amounts before changing this view.</p>}
    <div className="mw-settings" hidden={masked}>
      <Settings item={selected} previous={edit} selection={previousSelection} snapshot={snapshot} save={add} busy={busy}/>
    </div>
    {status}
    <Button disabled={busy} onClick={()=>edit?done?.():pick(undefined)}>{edit?'Cancel':'Compare views'}</Button>
  </section>
  return <section className="mw-choices" aria-label={entry==='money'?'Ask Money':'Money views'}>
    {editing&&<Field label="Describe it in your words" value={text} maxLength={500} autoComplete="off"
      onChange={event=>revise(event.target.value)} onKeyDown={event=>{if(event.key==='Enter')event.preventDefault()}}/>}
    {text.trim()&&<>
      <h2>{question.product?'From your request — '+question.product:'Choose a view'}</h2>
      {!items.length&&<p role="status">Lemma has no view for that yet.</p>}
      {question.product&&<>
        <p>Check the product before using its terms. No account changes or income entries will be made.</p>
        <Button onClick={()=>{editRequest(true);revise(text)}}>Edit request</Button>
        <Button onClick={()=>{
          const owner=viewOwner()
          if(owner&&question.product){draftName(owner,question.product);say('Draft kept for this session.')}
        }}>Keep draft only</Button>
        {isFlagOn('moneyTerms')&&<Link className="mw-link" to="/money/accounts">Check terms</Link>}
      </>}
      {items.map(item=><article className="mw-choices v7-card" key={item.id}>
        <Preview item={item} masked={masked} checked={item===checked?.choice?checked:undefined}/>
        <Button onClick={()=>{consult(undefined);pick(item);say('')}}>Edit widget</Button>
      </article>)}
      {!!items.length&&!review&&!checked&&!!authOwner()&&agentEnabled()&&
        <Button onClick={()=>{bump(consultationRevision());consult(items[0]);say('')}}>Ask workspace for a view</Button>}
      {review&&<Suspense fallback={<p role="status">Opening review…</p>}><ViewConsultation key={revision} choice={review} revision={revision} onResult={result=>{
        consult(undefined)
        if(result)approve(result)
        else if(result===null)say('That view is unavailable or out of date. Your request is still here.')
      }}/></Suspense>}
      {status}
    </>}
  </section>
}

function Settings({item,previous,selection,snapshot,busy,save}:{
  item:Choice;previous?:LayoutItem;selection?:LocalSelection;snapshot?:MoneySnapshot;busy:boolean
  save:(item:Choice,settings:Setting,itemId:string,accountId:string)=>Promise<void>
}){
  const [settings,update]=useState<Setting>(previous?{
    days:previous.days,account:previous.account,goal:previous.goal,size:previous.size,
  }:settingsFor(item))
  const [target,setTarget]=useState(selection?.targetMinor?String(selection.targetMinor/100):'')
  const [itemId,link]=useState(selection?.itemId??''),[accountId,account]=useState(selection?.accountId??'')
  const stock=item.id==='goal'||item.id==='stock'
  const accountBased=item.id==='interest'
  const requireTarget=item.id==='left'&&!item.package
  const targetMinor=amountTarget(target)
  const eligible=(!requireTarget||!!targetMinor)&&
    (!stock||!!snapshot?.supplies.some(row=>!row.archived&&row.id===itemId))&&
    (!accountBased||!!snapshot?.accounts.some(row=>!row.archived&&row.id===accountId))
  return <>
    <SelectField label="Window" value={settings.days}
      onChange={event=>update({...settings,days:event.target.value==='7'?7:1})}>
      {item.id==='spending'&&!item.package?<><option value="1">Today</option><option value="7">Last seven days</option></>:
        <option value={settings.days}>{item.id==='goal'?'This week':item.id==='balance'?'Through Sunday':
          settings.days===7?'Last seven days':'Today'}</option>}
    </SelectField>
    {stock?<SelectField label="Goal link" value={itemId} onChange={event=>link(event.target.value)}>
      <option value="">Choose an inventory item with a serving goal</option>
      {snapshot?.supplies.filter(row=>!row.archived).map(row=><option key={row.id} value={row.id}>{row.label}</option>)}
    </SelectField>:<SelectField label="Accounts" value={accountId} onChange={event=>account(event.target.value)}>
      <option value="">{accountBased?'Choose a recorded account':'All eligible accounts'}</option>
      {accountBased&&snapshot?.accounts.filter(row=>!row.archived).map(row=>
        <option key={row.id} value={row.id}>{row.label.replace(/\d{3,}/g,'••')}</option>)}
    </SelectField>}
    <SelectField label="Size" value={settings.size} onChange={event=>update({...settings,size:event.target.value==='large'?'large':'standard'})}>
      <option value="standard">Standard</option><option value="large">Large</option>
    </SelectField>
    {requireTarget&&<Field label="Daily display target in rupees" inputMode="decimal" value={target} autoComplete="off"
      onChange={event=>setTarget(event.target.value)} error={target&&!targetMinor?'Enter a positive rupee amount.':undefined}/>}
    <p>Money home only. This changes the display, never a rule or goal. Targets and source choices stay in this session.</p>
    <p>{item.package?'Approve this view for one minute. ':''}Choose when to read the selected total for one minute on Money home.</p>
    <Button variant="primary" disabled={!eligible} loading={busy} onClick={()=>save(item,{
      ...settings,targetMinor,goal:stock?'selected':'none',account:accountBased?'selected':'all',
    },itemId,accountId)}>{previous?'Apply settings':'Add to Money'}</Button>
  </>
}
