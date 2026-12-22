import {isFlagOn} from '../../flags'
import {previewMoney,type MoneyId} from '../money/measures/project'
import type {WidgetSlot,WidgetRef} from './package'

export type Entry = 'money'|'search'
export type Kind = 'number'|'trend'|'details'
type Template = {
  title:string; kind:Kind; measure:MoneyId; source:string; calculation:string; days:1|7
}

const templates = {
  left:{title:'Left today',kind:'number',measure:'money.expense',source:'Posted spending',
    calculation:'Daily display target less posted spending today.',days:1},
  spending:{title:'Spending today',kind:'details',measure:'money.expense',source:'Posted spending',
    calculation:'Total posted expenses. Transfers and pending payments are excluded.',days:1},
  trend:{title:'Seven-day spending',kind:'trend',measure:'money.expense',source:'Posted spending',
    calculation:'Total posted expenses for the last seven days, including today.',days:7},
  balance:{title:'Available now',kind:'number',measure:'money.available',source:'Available balance',
    calculation:'Liquid funds through Sunday less uncovered bills and reserved money.',days:1},
  interest:{title:'Interest credited',kind:'details',measure:'money.interest',source:'Recorded credits',
    calculation:'Interest credits recorded in the selected period.',days:7},
  deposit:{title:'Available deposits',kind:'trend',measure:'money.maturity',source:'Deposits',
    calculation:'Deposit proceeds available today, excluding uncredited interest.',days:1},
  goal:{title:'My serving goal',kind:'number',measure:'money.goal',source:'Personal use',
    calculation:'Only servings eaten by you count toward this goal.',days:7},
  stock:{title:'Remaining at home',kind:'details',measure:'money.stock',source:'Inventory',
    calculation:'Bought less personal use, household use and waste.',days:1},
  portfolio:{title:'Market value',kind:'number',measure:'money.portfolio',source:'Quoted holdings',
    calculation:'Value of the priced holdings. This excludes spendable cash.',days:1},
  change:{title:'Unrealised change',kind:'details',measure:'money.unrealised',source:'Holdings and cost basis',
    calculation:'Market value less cost basis where both are known.',days:1},
} as const satisfies Record<string,Template>
export type TemplateId=keyof typeof templates
export type Choice=Template & {id:TemplateId; example:string; package?:WidgetRef}
export type Question={topic:'spending'|'inventory'|'accounts'|'investments'|'unknown'; product?:'slice account'|'SBI account'; choices:Choice[]}
export type Preferences={
  days:1|7; size:'standard'|'large'; account:'all'|'selected'; goal:'none'|'selected'
}
export type Setting = Preferences & {targetMinor?:number}
export const proposalEnabled=()=>isFlagOn('moneyWidgetProposals')&&isFlagOn('money')&&
  isFlagOn('moneyWorkspace')&&isFlagOn('customViews')
export const agentEnabled=()=>proposalEnabled()&&isFlagOn('actionBarAgents')&&
  isFlagOn('actionBar')&&isFlagOn('universalSearch')&&isFlagOn('workflows')&&isFlagOn('workflowHosts')

export const moneySlot=(measure:MoneyId):WidgetSlot=>({placement:'money.widget',slot:measure})
export const searchSlot=(measure:MoneyId):WidgetSlot=>({placement:'search.result',slot:measure})
const rupees=new Intl.NumberFormat('en-IN')
export function amount(minor:number) {
  if(!Number.isSafeInteger(minor))throw Error('Invalid amount.')
  const value=BigInt(Math.abs(minor))
  const fraction=value%100n
  return (minor<0?'Shortfall ':'')+'₹'+rupees.format(value/100n)+(fraction?'.'+String(fraction).padStart(2,'0'):'')
}
export const sampleSpending=()=>{
  const today=previewMoney('money.expense').value
  return [3000,-2000,-5000,5000,2000,-3000,0].map(delta=>today+delta)
}

function example(id:TemplateId) {
  const sample=previewMoney(templates[id].measure)
  switch(id) {
    case 'left':return amount(20000-sample.value)+' left of '+amount(20000)
    case 'trend':return amount(sampleSpending().reduce((sum,v)=>sum+v,0))+' in seven days'
    case 'stock':return sample.value+' in stock'
    case 'goal':return sample.value+' of 2 this week'
    default:return amount(sample.value)
  }
}
export function choice(id:TemplateId):Choice {
  return {...templates[id],id,example:example(id)}
}
/** Both entry points use the same pure selector. No source reads, agent calls or request history. */
export function moneyChoices(raw:string,entry:Entry):Question {
  const unknown:Question={topic:'unknown',choices:[]}
  if(entry!=='money'&&entry!=='search')return unknown
  const text=raw.normalize('NFC').toLowerCase().trim()
  if(!text||text.length>500||/\b(?:buy|pay|purchase|place (?:an? )?order|transfer|send|sell|trade|delete|withdraw|deposit (?:rs|inr|₹|\d)|move money|execute)\b/.test(text))return unknown
  if(/\b(?:inventory|stock goal|stock at home|servings?|eaten|eat|groceries|household use)\b/.test(text)){
    return {topic:'inventory',choices:[choice('goal'),choice('stock')]}
  }
  if(/\b(?:portfolio|investment|holdings?|unrealised|unrealized)\b/.test(text)){
    return {topic:'investments',choices:[choice('portfolio'),choice('change')]}
  }
  if(/\b(?:daily cap|daily limit|spending|spent|expense[s]?|left today|spend|budget)\b/.test(text)){
    return {topic:'spending',choices:[choice('left'),choice('spending'),choice('trend')]}
  }
  if(/\b(?:slice|sbi|account|cash|available|balance|interest|deposits?|maturity)\b/.test(text)){
    const product=/\bslice\b/.test(text)?'slice account':/\bsbi\b/.test(text)?'SBI account':undefined
    return {topic:'accounts',product,choices:[choice('balance'),choice('interest'),choice('deposit')]}
  }
  return unknown
}
export function settingsFor(choice:Choice):Setting {
  return {days:choice.days,size:'standard',account:'all',goal:choice.measure==='money.goal'?'selected':'none'}
}
/** Only these preferences belong in the layout. Source choices and amounts stay with the trusted host. */
export function layoutItem(value:Choice,settings:Setting) {
  if(!Object.hasOwn(templates,value.id)||value.measure!==templates[value.id].measure||
    ![1,7].includes(settings.days)||!['standard','large'].includes(settings.size)||
    !['all','selected'].includes(settings.account)||!['none','selected'].includes(settings.goal))throw Error('Check settings.')
  if(settings.targetMinor!==undefined&&(!Number.isSafeInteger(settings.targetMinor)||settings.targetMinor<=0))throw Error('Check target.')
  if((value.package||value.id!=='spending')&&settings.days!==templates[value.id].days)throw Error('Check window.')
  const {days,size,account,goal}=settings
  const placement=moneySlot(value.measure)
  const ref=value.package
  return {version:1 as const,placement,template:value.id,days,size,account,goal,
    package:ref?{id:ref.id,revision:ref.revision,digest:ref.digest}:undefined}
}
export type LayoutItem=ReturnType<typeof layoutItem>

/** Goal, stock, account and interest are ordinary words too, so a view of them needs the word widget. */
const moneyView=/^(?=.*\bview\b)(?=.*\b(?:money|balance|spending|expenses?|holdings|investments?|inventory|cash|budget)\b)/
export function viewQuery(text:string,scope:string) {
  if(!['all','money','life'].includes(scope)||/^\s*(?:note|task|\/)/i.test(text))return false
  const words=text.trim().toLowerCase()
  if(!words||/^(?:money )?(?:expense|spending) widget[?.!]*$/.test(words))return false
  if(/\b(?:daily cap|daily limit|stock goal|serving goal|slice account)\b/.test(words)||moneyView.test(words))return true
  return scope==='money'?/\b(?:widget|view)\b/.test(words):/\bwidget\b/.test(words)&&
    /\b(?:account|goal|stock|spend|interest|money|balance|spending|expenses?|holdings|investments?|inventory|cash|budget)\b/.test(words)
}
/** Explicit widget and Money view searches stay local even when no view can be offered.
 * "daily limit" alone is ordinary text. It still offers the views, beside the normal results. */
export function privateViewQuery(text:string,scope:string) {
  const words=text.trim().toLowerCase()
  return viewQuery(text,scope)&&(scope==='money'||moneyView.test(words)||/\b(?:widget|slice account)\b|\d/.test(words))
}

export function amountTarget(text:string) {
  if(!/^\d{1,10}(?:\.\d{1,2})?$/.test(text.trim()))return
  const [major,minor='']=text.trim().split('.')
  const value=Number(major)*100+Number(minor.padEnd(2,'0'))
  return value>0?value:undefined
}

// L89 can reopen a matching pending receipt. Key each explicit consultation
// separately so a second request with the same intent cannot inherit it.
let sequence:number|undefined
export function consultationRevision(){
  sequence??=crypto.getRandomValues(new Uint32Array(1))[0]%2147483647
  sequence=sequence%2147483647+1
  return sequence
}
