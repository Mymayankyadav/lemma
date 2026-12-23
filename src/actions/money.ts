import {makeMoneyCommand} from '../data/money/value';
import type {MoneyCommand} from '../data/money/contract';
import {hiddenAmount,moneyText} from '../features/money/format';
import {parsedAction, type KnownAccount, type KnownBill, type KnownSupply, type Mark, type ReadContext, type RunContext} from './types';
import {first, readAmount, readDay} from './words';

interface Entry {amount:number; what:string; account:KnownAccount; date:string; category?:string}
const moved = {ok:false,why:'changed',says:'This changed in Money.'} as const;
const locked = {ok:false,why:'locked',says:'Money is locked'} as const;
function changed(c:RunContext) {
  c.invalidate?.(['money','home','calendar']);
  window.dispatchEvent(new Event('lemma:money-changed'));
}
function labelMatch(text:string,label:string) {
  const i = (' '+text.toLowerCase()+' ').indexOf(' '+label.toLowerCase()+' ');
  return i < 0 ? null : {start:i,end:i+label.length};
}
// A partial debt or account report must not be interpreted as an expense.
export function accountWords(text:string) {
  return /\bowes?\b|\b(?:has|mein)\s+(?:₹\s*|rs\.?\s*|inr\s*)?\p{Nd}|\b(?:se|ko)\s+.*\b(?:lene|dene)\b/iu.test(text);
}
function readEntry(text:string,c:ReadContext,income:boolean) {
  const {money,accounts = [],shops = []} = c.known;
  if (!money?.enabled || accountWords(text)) return null;
  if (!income && /^\/log$/i.test(text)) {
    if (money.locked) return {values:{},asks:['unlock']};
    return {values:{what:'',date:c.today,account:accounts.length===1 ? accounts[0]:undefined},assumed:['date']};
  }
  const incoming = /\b(?:got|income|received|salary|mila|mile|refund)\b/i.test(text);
  if (income !== incoming || /^(?:note|later|find|google|task|search|buy)\b/i.test(text)) return null;
  const day = readDay(text,c,undefined,'past');
  const withoutDay = !day ? text : text.slice(0,day.start)+' '.repeat(day.end-day.start)+text.slice(day.end);
  const amount = readAmount(withoutDay,[...shops,...accounts.map(row => row.label)]);
  if (!amount) return null;
  if (money.locked) return {values:{},asks:['unlock']};
  const matches = accounts.flatMap(account => {
    const mark = labelMatch(text,account.label);
    return mark ? [{account,mark}] : [];
  });
  const account = matches[0]?.account ?? (accounts.length === 1 ? accounts[0] : accounts.find(a => a.id === money.usualAccount));
  const marks:Mark[] = [{field:'amount',start:amount.start,end:amount.end}];
  if (day) marks.push({field:'date',start:day.start,end:day.end});
  if (matches.length) marks.push({field:'account',...matches[0].mark});
  let rest = text;
  for (const m of marks) rest = rest.slice(0,m.start)+' '.repeat(m.end-m.start)+rest.slice(m.end);
  const what = rest.replace(/\b(?:spent|paid|received|from|on|for|got|diya|mila|mile|rupees?|cash|inr)\b|\/log/gi,' ')
    .replace(/\s+/g,' ').trim();
  if (what && text.includes(what)) marks.push({field:'what',start:text.indexOf(what),end:text.indexOf(what)+what.length});
  const category = c.known.categories?.find(row => row.label.toLowerCase() === what.toLowerCase());
  return {values:{what,amount:amount.value,account,category:category?.id,date:day?.value ?? c.today},marks,
    assumed:[...(!day ? ['date'] : []),...(!matches.length && account ? ['account'] : [])],
    choices:matches.length > 1 ? matches.map(({account:value}) => ({field:'account',label:value.label,value})) : []};
}

function ledger(income:boolean) {
  const name = income ? 'Log income' : 'Log money';
  return parsedAction<Entry>({
    name,area:'money',says:[income ? 'got 2000 from dad' : 'chai 40 cash'],class:'one-yes',undo:'tested',offline:'waits',leaves:'account',
    parse:(line,c) => readEntry(line,c,income),
    needs:[{field:'amount',slot:'amount',ask:'How much?'},{field:'account',slot:'account',ask:'From where?'},
      {field:'date',slot:'date',ask:'Which day?'}],
    button:() => 'Log it',tells:v => v.what,touches:() => null,
    async check(v,c) {
      if (c.moneyLocked !== false) return locked;
      if (!Number.isSafeInteger(v.amount) || v.amount <= 0) return {ok:false,why:'missing',says:'Check the amount.'};
      const snapshot = await (await import('../data/money/api')).getMoneyApi().snapshot();
      return snapshot.accounts.some(a => a.id === v.account.id && !a.archived && a.label === v.account.label &&
        (v.account.version == null || a.version === v.account.version)) ? {ok:true} : moved;
    },
    async run(v,c) {
      const command = entryCommand(v,c.operationId,income);
      const amount = c.moneyHidden ? hiddenAmount : moneyText(v.amount,{detail:v.amount%100!==0});
      const words = income ? amount+' from '+first(v.what) : amount+' for '+v.what+', '+v.account.label.toLowerCase();
      return write(command,c,words,(id,version) => makeMoneyCommand('money_entries','reverse',{reasonText:'Undo entry'},id,version));
    },
  });
}

export function entryCommand(v:Entry,id:string,income:boolean):MoneyCommand {
  return {...makeMoneyCommand('money_entries','create_manual',{
    amountMinor:income ? v.amount : -v.amount,accountId:v.account.id,valueOn:v.date,currency:'INR',
    merchantText:v.what,noteText:'',categoryId:v.category ?? null,
  },id),operationId:id};
}

async function write(command: MoneyCommand,c:RunContext,message:string,reverse:(id:string,version:number) => MoneyCommand) {
  const [{getMoneyApi},{commandApplied},{moneyUndoMs}] = await Promise.all([
    import('../data/money/api'),import('../features/money/actions'),import('../features/money/pendingMoneyChanges'),
  ]);
  c.assertCurrent();
  const api = getMoneyApi();
  const receipt = await api.command({...command,operationId:c.operationId});
  if (!commandApplied(receipt)) throw Error('Could not save this entry.');
  c.assertCurrent();
  const row = receipt.changed.find(r => r.resource === command.resource);
  if (!row) throw Error('Check this entry in Money.');
  const undoCommand = reverse(row.id,row.version);
  changed(c);
  const open = () => c.navigate(command.resource === 'money_entries' ? '/money/spend/e/'+row.id : '/money/supplies/list');
  return {message,actionNo:receipt.actionNo,undoUntil:Date.now()+moneyUndoMs,open,undo:async () => {
    if (!commandApplied(await api.command(undoCommand))) throw Error('This entry changed.');
    changed(c);
  }};
}

export const spend = ledger(false);
export const income = ledger(true);
export const billPaid = parsedAction<{bill:KnownBill}>({
  name:'Mark paid',area:'money',says:['electricity paid'],class:'one-yes',undo:'tested',leaves:'account',offline:'waits',
  parse(text,c) {
    if (!c.known.money?.enabled) return null;
    const m = /^(.+?)\s+(?:paid|paid today|bhar diya)$/i.exec(text);
    if (!m) return null;
    const found = c.known.bills?.filter(b => b.label.toLowerCase() === m[1].toLowerCase()) ?? [];
    if (!found.length) return null;
    if (c.known.money.locked) return {values:{},asks:['unlock']};
    return {values:{bill:found[0]},marks:[{field:'bill',start:0,end:m[1].length}],
      choices:found.length > 1 ? found.map(value => ({field:'bill',label:value.label,value})) : []};
  },
  needs:[{field:'bill',slot:'bill',ask:'Which bill?'}],
  button:() => 'Mark paid',tells:v => v.bill.label,touches:v => 'bill:'+v.bill.id,
  async check(v,c) {
    if (c.moneyLocked !== false) return locked;
    const snapshot = await (await import('../data/money/api')).getMoneyApi().snapshot();
    return snapshot.obligations.some(b => b.id === v.bill.id && b.version === v.bill.version && b.status === 'scheduled') ? {ok:true} : moved;
  },
  async run({bill},c) {
    const {stageMoneyChange,cancelPendingMoneyChange} = await import('../features/money/pendingMoneyChanges');
    c.assertCurrent();
    const command = {...makeMoneyCommand('money_obligations','mark_paid',{},bill.id,bill.version),operationId:c.operationId};
    const message = bill.label+', paid';
    const row = await stageMoneyChange({commands:[command],kind:'bill',refs:['bill:'+bill.id+':'+bill.version],message});
    changed(c);
    const open = () => c.navigate('/money/bills',{state:{lineBillId:bill.id}});
    return {message,undoUntil:row.deadline,open,undo:async () => {
      if (!await cancelPendingMoneyChange(row.id)) throw Error('This bill changed.');
      changed(c);
    }};
  },
});
export const buy = parsedAction<{supply:KnownSupply}>({
  name:'Shopping list',area:'money',says:['buy milk'],class:'one-yes',undo:'tested',leaves:'account',offline:'waits',
  parse(text,c) {
    if (!c.known.money?.enabled || !c.known.money.supplies) return null;
    const q = /^(?:buy|get|lana)\s+(.+)$/i.exec(text)?.[1];
    const supply = c.known.supplies?.find(s => s.label.toLowerCase() === q?.toLowerCase());
    if (!q || !supply) return null;
    return {values:{supply},marks:[{field:'supply',start:text.indexOf(q),end:text.length}]};
  },
  needs:[{field:'supply',slot:'supply',ask:'What to buy?'}],
  button:() => 'Add it',tells:v => v.supply.label,touches:v => 'supply:'+v.supply.id,
  async check(v,c) {
    if (c.moneyLocked !== false) return locked;
    const snapshot = await (await import('../data/money/api')).getMoneyApi().snapshot();
    return snapshot.supplies.some(s => s.id === v.supply.id && !s.archived && s.label === v.supply.label) ? {ok:true} : moved;
  },
  async run({supply},c) {
    const demo = (await import('../data/mode')).getMode() === 'demo';
    const item = demo ? {title:supply.label,supplyId:supply.id} : {itemId:supply.id};
    const command = makeMoneyCommand('supply_list_items','add',{...item,quantity:'1'},c.operationId);
    return write(command,c,supply.label+', on the list',(id,version) => makeMoneyCommand('supply_list_items',demo ? 'dismiss' : 'remove',{},id,version));
  },
});
