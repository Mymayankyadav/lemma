import {makeMoneyCommand,parseMoney} from '../data/money/value';
import type {MoneyCommand} from '../data/money/contract';
import {hiddenAmount,moneyText} from '../features/money/format';
import {entryCommand} from './money';
import {first} from './words';
import {parsedAction,type KnownAccount,type RunContext} from './types';

type Debt={amount:number;what:string;kind:'payable'|'receivable';date:string;account?:KnownAccount};
type Balance={account:KnownAccount;amount:number};
const name=(v:Pick<Debt,'kind'>)=>v.kind==='receivable'?'Owed to me':'I owe';
const amount=(n:number,hidden?:boolean)=>hidden?hiddenAmount:moneyText(n,{detail:n%100!==0});
const changed={ok:false,why:'changed',says:'This changed in Money.'} as const;
const locked={ok:false,why:'locked',says:'Money is locked'} as const;
const liability=(row:KnownAccount)=>['credit_card','loan','bnpl','payable'].includes(row.kind);
const ledger=(v:Balance)=>liability(v.account)?-Math.abs(v.amount):v.amount;
const numeric=/^(?:₹\s*|(?:rs\.?|inr)\s*)?\d[\d,]*(?:\.\d{1,2})?k?$/iu;
function price(text:string){
  if(!numeric.test(text))return null;
  try{return parseMoney(text);}catch{return null;}
}
function targets(accounts:readonly KnownAccount[]){
  if(accounts.length<2)return {account:accounts[0]};
  return {account:undefined,choices:accounts.map(value=>({field:'account',value,label:value.label+(value.mask?' '+value.mask:'')}))};
}
function guard(c:RunContext){
  c.assertCurrent();
  if(c.moneyLocked!==false)throw Error(locked.says);
}
function refresh(c:RunContext) {
  c.invalidate?.(['money','home','calendar']);
  window.dispatchEvent(new Event('lemma:money-changed'));
}
async function services(c:RunContext){
  const [{getMoneyApi},{commandApplied},{moneyUndoMs}]=await Promise.all([
    import('../data/money/api'),import('../features/money/actions'),import('../features/money/pendingMoneyChanges'),
  ]);
  guard(c);
  return {api:getMoneyApi(),commandApplied,moneyUndoMs};
}

// The account and entry each use a distinct receipt. A lost reply must not
// turn a retry of the same reviewed line into another account creation.
const creations=new WeakMap<Debt,MoneyCommand>();
const observations=new WeakMap<Balance,MoneyCommand>();
export function debtWords(v:Partial<Debt>,hidden?:boolean){
  const person=first(v.what??'');
  const value=amount(v.amount??0,hidden);
  return v.kind==='payable'?'You owe '+person+' '+value:person+' owes you '+value;
}
export const owes=parsedAction<Debt>({
  name:'Record a debt',area:'money',class:'one-yes',undo:'tested',leaves:'account',offline:'waits',
  knows:['money','accounts'],says:['arjun owes 400','i owe meera 150'],
  parse(text,c){
    if(!c.known.money?.enabled)return null;
    const from=/^(.+?) owes(?: me)? (.+)$/iu.exec(text)??/^(.+?) se (.+?) lene (?:hai|hain)$/iu.exec(text);
    const to=/^i owe (.+?) ((?:₹\s*|(?:rs\.?|inr)\s*)?\d[\d,.]*k?)$/iu.exec(text)??/^(.+?) ko (.+?) dene (?:hai|hain)$/iu.exec(text);
    const match=from??to;
    if(!match||!/^\p{L}[\p{L}\p{M}’'. -]{0,59}$/u.test(match[1]))return null;
    const value=price(match[2]);
    if(!value)return null;
    if(c.known.money.locked)return {values:{},asks:['unlock']};
    const kind=from?'receivable':'payable';
    const candidates=(c.known.accounts??[]).filter(row=>row.kind===kind);
    const named=candidates.filter(row=>row.label.toLowerCase()===name({kind}).toLowerCase());
    const {account,choices}=targets(named.length?named:candidates);
    const start=text.lastIndexOf(match[2]),who=text.indexOf(match[1]);
    return {values:{kind,date:c.today,amount:value,what:match[1],account},choices,
      marks:[{field:'what',start:who,end:who+match[1].length},{field:'amount',start,end:start+match[2].length}]};
  },
  needs:[{field:'amount',slot:'amount',ask:'How much?'},{field:'what',slot:'text',ask:'Who?'}],
  button:()=> 'Log it',tells:v=>debtWords(v),touches:v=>v.account?'account:'+v.account.id:'new:'+v.kind,
  async check(v,c){
    if(c.moneyLocked!==false)return locked;
    const {api}=await services(c);
    const accounts=(await api.snapshot()).accounts.filter(row=>!row.archived&&row.kind===v.kind);
    guard(c);
    const prior=creations.get(v);
    const valid=v.account?accounts.some(row=>row.id===v.account!.id&&row.version===v.account!.version&&row.label===v.account!.label):
      accounts.length===0||accounts.length===1&&accounts[0].id===prior?.target.id;
    return valid?{ok:true}:changed;
  },
  async run(v,c){
    const {api,commandApplied,moneyUndoMs}=await services(c);
    let account=v.account;
    if(!account){
      const command=creations.get(v)??makeMoneyCommand('money_accounts','create',{
        kind:v.kind,label:name(v),currency:'INR',openingBalanceMinor:0,openingOn:v.date,
        liquidity:v.kind==='receivable'?'delayed':'instant',includeInAvailable:false,
      });
      creations.set(v,command);
      const receipt=await api.command(command);
      guard(c);
      const row=receipt.changed.find(row=>row.resource==='money_accounts'&&row.id===command.target.id);
      if(!commandApplied(receipt)||!row)throw Error(changed.says);
      account={id:row.id,label:name(v),kind:v.kind,version:row.version};
      refresh(c);
    }
    const target=account;
    const close=makeMoneyCommand('money_accounts','archive',{},target.id,target.version);
    const archive=async()=>{
      guard(c);
      if(!commandApplied(await api.command(close)))throw Error(changed.says);
      refresh(c);
    };
    const entry=entryCommand({...v,account:target},c.operationId,v.kind==='receivable');
    const receipt=await api.command(entry);
    guard(c);
    if(!commandApplied(receipt)){
      if(!v.account&&receipt.status==='rejected')await archive();
      throw Error('Check this entry in Money.');
    }
    const row=receipt.changed.find(row=>row.resource==='money_entries'&&row.id===entry.target.id);
    if(!row)throw Error('Check this entry in Money.');
    const reverse=makeMoneyCommand('money_entries','reverse',{reasonText:'Undo entry'},row.id,row.version);
    refresh(c);
    const preflight=async()=>{
      guard(c);
      if(v.account)return;
      const snapshot=await api.snapshot();
      guard(c);
      const live=snapshot.accounts.find(a=>a.id===target.id);
      if(!live||live.archived||live.version!==target.version||live.balanceMinor!==entry.patch.amountMinor||
          snapshot.entries.some(e=>e.accountId===target.id&&e.id!==row.id&&e.kind!=='opening'))throw Error(changed.says);
    };
    return {message:debtWords(v,c.moneyHidden),actionNo:receipt.actionNo,undoUntil:Date.now()+moneyUndoMs,
      open:()=>c.navigate('/money/spend/e/'+row.id),preflight,undo:async()=>{
        await preflight();
        guard(c);
        if(!commandApplied(await api.command(reverse)))throw Error(changed.says);
        refresh(c);
        if(!v.account)await archive();
      }};
  },
});

export function balanceWords(v:Partial<Balance>,hidden?:boolean){
  const account=v.account;
  if(!account||account.balanceMinor===undefined)return {title:'Which account?',button:'Record balance',disabled:true};
  const old=amount(account.balanceMinor,hidden);
  const next=amount(ledger({account,amount:v.amount??0}),hidden);
  return {title:account.label+' · '+old+' to '+next,
    detail:hidden?'Reveal amounts in Money first.':'Record this reported balance? This can’t be undone.',
    button:'Record balance',disabled:!!hidden};
}
export const balance=parsedAction<Balance>({
  name:'Record a balance',area:'money',class:'own-yes',undo:'none',leaves:'account',offline:'needs',
  knows:['money','accounts'],says:['bank has 22,720'],
  parse(text,c){
    if(!c.known.money?.enabled)return null;
    const match=/^(.+?) has (.+)$/iu.exec(text)??/^(.+?) mein (.+?) (?:hai|hain)$/iu.exec(text);
    if(!match)return null;
    const value=price(match[2]);
    if(value===null)return null;
    const label=match[1].toLowerCase();
    const rows=c.known.accounts??[];
    const named=rows.filter(row=>row.label.toLowerCase()===label);
    if(!named.length&&!['bank','cash','wallet','card'].includes(label))return null;
    if(c.known.money.locked)return {values:{},asks:['unlock']};
    const byKind=rows.filter(row=>row.kind===(label==='card'?'credit_card':label));
    const {account,choices}=targets(named.length?named:byKind);
    const start=text.lastIndexOf(match[2]);
    return {values:{account,amount:value},choices,marks:[
      {field:'account',start:0,end:label.length},{field:'amount',start,end:start+match[2].length},
    ]};
  },
  needs:[{field:'amount',slot:'amount',ask:'How much?'},{field:'account',slot:'account',ask:'Which account?'}],
  button:()=> 'Record balance',tells:()=> 'Balance recorded',touches:v=>'account:'+v.account.id,
  async check(v,c){
    if(c.moneyLocked!==false||c.moneyHidden)return locked;
    const {api}=await services(c);
    const row=(await api.snapshot()).accounts.find(account=>!account.archived&&account.id===v.account.id);
    guard(c);
    return row&&row.label===v.account.label&&row.version===v.account.version&&row.kind===v.account.kind&&
      row.balanceMinor===v.account.balanceMinor?{ok:true}:changed;
  },
  async run(v,c){
    const {api,commandApplied}=await services(c);
    if(!c.confirmed||c.moneyHidden)throw Error('Check this balance first.');
    const command=observations.get(v)??{
      ...makeMoneyCommand('money_accounts','observe_balance',{
        ledgerMinor:ledger(v),asOf:(c.now?.()??new Date()).toISOString(),source:'manual',
      },v.account.id,v.account.version),operationId:c.operationId,
    };
    observations.set(v,command);
    const receipt=await api.command(command);
    guard(c);
    if(!commandApplied(receipt))throw Error(changed.says);
    refresh(c);
    return {message:'Balance recorded',undo:null,open:()=>c.navigate('/money/accounts/'+v.account.id)};
  },
});
