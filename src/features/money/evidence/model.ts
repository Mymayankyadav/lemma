import type {Account} from '../../../data/money/contract';
import type {Direction, PaymentStatus, Purpose, ReviewRequest} from '../../../data/money/evidence';
import {localClockInstant, localWallParts} from '../../time-log/local-time';
import {moneyText, parseRupees} from '../format';

export function masked(text:string) {
  return text.replace(/[0-9][0-9 -]{1,}[0-9]/g, value => '••'+value.slice(-2));
}
export function referenceLabel(value:string) {
  return value ? 'Ref ••'+value.slice(-2) : 'No reference read';
}
export function differenceLabel(value:number | null) {
  if (value===null) return 'These are different kinds of balance, so they are not compared.';
  if (value===0) return 'The balances match.';
  return moneyText(Math.abs(value),{detail:value%100!==0})+' '+(value<0?'lower':'higher')+' than recorded';
}
export function wallTime(at:string,zone:string) {
  const {day,clock}=localWallParts(at,zone);
  return day+'T'+clock;
}
export type Fields = {
  amount:string; account:string; time:string; category:string; merchant:string; reference:string;
  status:PaymentStatus | ''; direction:Direction | ''; currency:'INR' | ''; kind:'ledger' | 'available' | '';
};
export const empty:Fields={amount:'',account:'',time:'',category:'',merchant:'',reference:'',
  status:'',direction:'',currency:'',kind:''};

export function reviewFields(purpose:Purpose, fields:Fields, account:Account | undefined,
  zone:string, now=Date.now()):Omit<ReviewRequest,'id'|'sourceHash'> | null {
  const valueMinor=parseRupees(fields.amount);
  const [day,clock]=fields.time.split('T');
  const at=account && purpose==='balance' && fields.time===wallTime(account.asOf,zone)
    ? account.asOf : localClockInstant(day,clock,zone);
  if (!account || account.id!==fields.account || account.archived || fields.currency!==account.currency ||
    valueMinor===null || !at || Date.parse(at)>now) return null;
  const base={valueMinor,at,accountId:account.id,currency:account.currency};
  if (purpose==='balance') return fields.kind ? {...base,type:fields.kind} : null;
  if (!fields.direction || !fields.status || valueMinor<=0 ||
    (fields.direction==='expense' && fields.status==='successful' && !fields.category)) return null;
  const ref=fields.reference.trim();
  const merchant=fields.merchant.trim();
  if (merchant && /[0-9]{3}|@|[\/]/.test(merchant)) return null;
  return {...base,type:'payment',direction:fields.direction,status:fields.status,
    categoryId:fields.category || undefined,merchant:merchant || undefined,
    reference:/^[A-Za-z0-9-]{6,64}$/.test(ref) ? ref : undefined};
}
