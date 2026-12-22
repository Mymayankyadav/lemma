import {isFlagOn} from '../../flags';
import {bindShareSession} from '../../platform/share';
import {onAccountChange} from '../authBoundary';
import {subscribeDeviceSession} from '../deviceSession';
import {getMode} from '../mode';
import {sha256Hex} from '../live/source-backup';
import {getMoneyOwnerSession} from './session';

export type Purpose = 'payment' | 'balance';
export type Direction = 'expense' | 'transfer' | 'refund';
export type PaymentStatus = 'successful' | 'pending' | 'failed';
export type ReviewRequest = {
  id: string; type: 'payment' | 'ledger' | 'available'; at: string; valueMinor: number;
  accountId: string; sourceHash: string; currency: 'INR';
  direction?: Direction; status?: PaymentStatus; categoryId?: string; merchant?: string; reference?: string;
};
type MatchState = 'matched' | 'difference' | 'incompatible' | 'created' | 'linked' | 'note';
export type Comparison = {
  state: MatchState; recordedMinor: number | null; recordedAt: string | null; differenceMinor: number | null;
};
export type Checked = Comparison & {
  proof: string; match: null | {entryId:string; on:string; amountMinor:number; merchant:string | null};
};
export type Receipt = Comparison & {
  id:string; version:number; type:ReviewRequest['type']; valueMinor:number; at:string;
  entryId:string | null; reviewId:string | null; kept:boolean; undone:boolean;
};
export type Screenshot = {
  fromBar?:boolean; file:File; purpose:Purpose; current:() => boolean; origin:string; restore:() => void; id:string;
};

export const evidenceOn = () => isFlagOn('money') && isFlagOn('fileIntake') && isFlagOn('moneyEvidence');
export const imageAllowed = (file: File) => /^image\/(jpeg|png|webp)$/.test(file.type) && file.size > 0 && file.size<=12*1024*1024;

let selection: Screenshot | undefined;
export function stageScreenshot(file: File, purpose: Purpose, origin: string, restore: () => void, available?: () => boolean) {
  if (!evidenceOn() || !imageAllowed(file)) throw new Error('Image unavailable');
  const session=bindShareSession();
  selection={file,purpose,origin,restore,current:()=>session() && (available?.()??true),id:crypto.randomUUID(),
    fromBar:!!available};
  return '/money/evidence/'+purpose;
}
export function takeScreenshot(purpose: Purpose) {
  if (!selection?.current() || selection.purpose!==purpose || !evidenceOn()) return;
  return selection;
}
export function releaseScreenshot(draft: Screenshot) {
  if (selection===draft) selection=undefined;
}
onAccountChange(() => { if (!selection?.current()) selection=undefined; });
if (typeof window!=='undefined') subscribeDeviceSession(() => { if (!selection?.current()) selection=undefined; });

async function connect(current: () => boolean) {
  if (!current() || getMode()!=='live' || !evidenceOn()) throw new Error('Review unavailable');
  const session=await getMoneyOwnerSession();
  function verify() {
    session.assertCurrent();
    if (!current() || !session.sessionId || !evidenceOn()) throw new Error('Review changed');
  }
  verify();
  async function rpc(action: string, doc: object) {
    verify();
    const {data,error}=await session.client.rpc('money_image_review',{p_action:action,p_doc:doc});
    verify();
    if (error || !data) throw new Error('Review unavailable');
    return data;
  }
  const receipt=async (action:string, doc:{id:string}) => {
    const row=await rpc(action,doc);
    if (row.id!==doc.id || !Number.isSafeInteger(row.version) || typeof row.kept!=='boolean' ||
      typeof row.undone!=='boolean') throw new Error('Review changed');
    return row as Receipt;
  };
  return {session,verify,rpc,receipt};
}

export async function checkImage(draft: Screenshot, fields: Omit<ReviewRequest,'id'|'sourceHash'>) {
  const {rpc}=await connect(draft.current);
  const request:ReviewRequest={...fields,id:draft.id,sourceHash:await sha256Hex(await draft.file.arrayBuffer())};
  const checked:Checked=await rpc('check',request);
  if (!/^[a-f0-9]{64}$/.test(checked.proof) || !['created','note','linked','difference','matched','incompatible'].includes(checked.state))
    throw new Error('Check again');
  return {request,checked};
}
export type Review = Awaited<ReturnType<typeof checkImage>>;
export async function saveImageReview(draft:Screenshot,{request,checked}:Review) {
  const {receipt}=await connect(draft.current);
  const action=checked.state==='note'?'note':checked.state==='linked'?'link':'save';
  const body={...request,proof:checked.proof};
  return receipt(action,body);
}
export async function keepImage(draft:Screenshot,review:Review) {
  const {session,receipt,verify}=await connect(draft.current);
  const path=session.owner+'/review/'+draft.id;
  const {error}=await session.client.storage.from('money-evidence').upload(path,draft.file,{upsert:false,contentType:draft.file.type});
  verify();
  // A response can be lost after the object is stored. Recheck the exact
  // private object before linking it. Never overwrite an existing object.
  if (error) {
    const {data}=await session.client.storage.from('money-evidence').download(path);
    verify();
    if (!data || data.size!==draft.file.size || await sha256Hex(await data.arrayBuffer())!==review.request.sourceHash)
      throw new Error('Image save unconfirmed');
  }
  return receipt('keep',review.request);
}
export async function receiptAction(current:()=>boolean,id:string,action:'undo'|'forget'|'receipt') {
  const {session,receipt,verify}=await connect(current);
  if (action==='forget') {
    const {error}=await session.client.storage.from('money-evidence').remove([session.owner+'/review/'+id]);
    verify();
    if (error) throw new Error('Discard unconfirmed');
  }
  return receipt(action,{id});
}
