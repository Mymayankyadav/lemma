import {useCallback,useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {Link,useSearchParams} from 'react-router';
import {DetailHeader} from '../../app/v7/PageHeaders';
import {ActionMenu} from '../../ui/v8/ActionMenu';
import {Button,Skeleton} from '../../ui/v7/components';
import {MathText} from '../../ui/MathText';
import type {ApprovalInboxRow} from '../../data/approval-inbox';
import type {Json} from '../../data/live/database.types';
import {authGeneration,onAccountChange} from '../../data/authBoundary';
import {readReceiptImages} from '../../data/ai-inbox';
import {captureSettingsOwner,assertSettingsOwner,settingsOwnerClient} from '../settings/v8/settingsOwnerWrite';
import {v12On} from '../../ui/v12/flag';
import {getMode} from '../../data/mode';
import {isFlagOn} from '../../flags';
import {useMoneyLocked} from '../money/appLock';
import {useAmountsRevealed} from '../money/amountReveal';
import {useMoneySnapshot} from '../../data/money/queries';
import {AiSettingsPanel} from '../settings/v8/AiSettings';
import {browserRequestId,canDecide,canUndo,categoryPreviewComplete,categoryTransactions,driveRequestLink,pendingRequest,secondsRemaining,splitInbox,type SpendingAccount} from './aiInboxModel';
import {useAiCommand,useApprovalInbox,useBrowserInboxAction} from './useAiInbox';
import './aiInbox.css';

const labels={study:'Study',money:'Money',life:'Life',access:'Access',browser:'Access'};
function object(value:unknown):Record<string,unknown>{return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};}
function field(value:unknown){return typeof value==='string'||typeof value==='number'?String(value):null;}
function transactionAmount(amount:unknown,currency:unknown){
 return typeof amount==='number'&&Number.isSafeInteger(amount)&&typeof currency==='string'&&/^[A-Z]{3}$/.test(currency)
  ?new Intl.NumberFormat('en-IN',{style:'currency',currency}).format(amount/100):'Not supplied';
}
function CategoryPreview({row}:{row:ApprovalInboxRow}){
 const transactions=categoryTransactions(row);
 return <section aria-label="Categorisation preview"><h4>Proposed categories</h4>
  {!categoryPreviewComplete(row)&&<p>Transaction details unavailable. Refresh the Inbox before approving.</p>}
  {transactions.map((transaction,index)=><article className="ai-preview-face" key={index}>
   <h5>Transaction {index+1}</h5><dl>
    <div><dt>Merchant</dt><dd>{transaction.merchant||'Not supplied'}</dd></div>
    <div><dt>Amount</dt><dd>{transactionAmount(transaction.amount_minor,transaction.currency)}</dd></div>
    <div><dt>Date</dt><dd>{transaction.value_on??'Not supplied'}</dd></div>
    <div><dt>Category</dt><dd>{Array.isArray(transaction.categories)&&transaction.categories.length?<ul>
     {transaction.categories.map((category,part)=><li key={part}>{category?.label??'Not supplied'}
      {category?.amount_minor!=null&&<> · {transactionAmount(category.amount_minor,transaction.currency)}</>}</li>)}
    </ul>:'Not supplied'}</dd></div>
   </dl>
  </article>)}
 </section>;
}
function ReceiptImages({origin}:{origin:string}){
 const [urls,setUrls]=useState<string[]>([]),[error,setError]=useState(false);
 useEffect(()=>{
  let active=true;
  const scope=captureSettingsOwner();
  setUrls([]);setError(false);
  const stop=onAccountChange(()=>{active=false;setUrls([]);});
  void (async()=>{
   try{const {db,owner,verify}=await settingsOwnerClient(scope);const images=await readReceiptImages(db,owner,origin);verify();if(active)setUrls(images);}
   catch{if(active)setError(true);}
  })();
  return ()=>{active=false;stop();};
 },[origin]);
 return <div className="ai-receipt-images">{urls.map((url,index)=><img key={url} src={url} alt={`Receipt photo ${index+1}`} referrerPolicy="no-referrer"/>)}{error&&<p role="status">Receipt photos unavailable.</p>}</div>;
}
function Preview({row,open}:{row:ApprovalInboxRow;open:boolean}){
 const preview=object(row.preview),payload=object(preview.payload??preview.patch);
 const card=row.family==='study'&&(row.kind==='card'||row.kind==='card_edit');
 const faces=card?['front','back']:['front','back'].filter(key=>typeof payload[key]==='string');
 const plan=row.family==='study'&&(row.kind==='plan'||row.kind==='plan_change');
 const steps=Array.isArray(payload.ops)?payload.ops:Array.isArray(payload.checkpoints)?payload.checkpoints:[];
 const spending=row.family==='money'&&row.kind==='spending';
 const categorise=row.family==='money'&&row.kind==='categorise';
 const moneyAmount=typeof payload.amount_minor==='number'?new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(payload.amount_minor/100):null;
 return <div className="ai-inbox-preview">
  <p>{row.summary}</p><p>Source: {row.origin_label}{row.origin_item_ref?.startsWith('mail:')&&<> · <Link to={'/life/mail?message='+encodeURIComponent(row.origin_item_ref.slice(5))}>Open message</Link></>}</p>
  {faces.map(key=>{const current=key==='front'?row.currentCard?.front:row.currentCard?.back;const proposed=field(payload[key])??current;return <div className="ai-preview-face" key={key}><strong>{key==='front'?'Front':'Back'}</strong>{current!=null&&current!==proposed&&<><small>Current</small><MathText source={current}/><small>Proposed</small></>}{proposed!=null?<MathText source={proposed}/>:<p>Not supplied</p>}</div>;})}
  {plan&&<section aria-label="Plan changes"><h4>Plan changes</h4>{steps.length?<ol>{steps.map((step,index)=>{const item=object(step);return <li key={index}><strong>{field(item.op)??field(item.title)??'Checkpoint'}</strong> {field(item.code)??''} {field(item.title)??''}<p>{JSON.stringify(item)}</p></li>;})}</ol>:<p>Review the proposed plan details below.</p>}</section>}
  {spending&&<section aria-label="Receipt preview" className="ai-preview-face"><h4>Receipt</h4><dl><div><dt>Merchant</dt><dd>{field(payload.merchant)??'Not supplied'}</dd></div><div><dt>Amount</dt><dd>{moneyAmount??'Not supplied'}</dd></div><div><dt>Date</dt><dd>{field(payload.value_on)??'Not supplied'}</dd></div><div><dt>Category</dt><dd>{field(payload.category)??field(payload.category_id)??'Not supplied'}</dd></div><div><dt>Evidence</dt><dd>{field(object(payload.evidence).kind)??field(payload.evidence)??'Not supplied'}</dd></div></dl>{open&&row.origin_item_ref?.startsWith('capture:')&&row.captureSource?.files.some(file=>file.mime.startsWith('image/'))&&<ReceiptImages key={row.origin_item_ref} origin={row.origin_item_ref}/>}</section>}
  {categorise&&<CategoryPreview row={row}/>}
  {row.family==='access'&&<p>{field(preview.client_label)} · {field(preview.scope)} · {field(preview.requested_seconds)} seconds</p>}
  {row.family==='browser'&&<p>{field(preview.origin)} · {field(preview.access_level)} · {field(preview.reason)}</p>}
  {row.family!=='access'&&row.family!=='browser'&&!categorise&&<dl>{Object.entries(payload).filter(([key])=>!faces.includes(key)).map(([key,value])=><div key={key}><dt>{key.replaceAll('_',' ')}</dt><dd>{field(value)??JSON.stringify(value)}</dd></div>)}</dl>}
  {preview.answer!=null&&<p>Answer: {JSON.stringify(preview.answer)}</p>}
  {preview.citations!=null&&<p>Evidence: {JSON.stringify(preview.citations)}</p>}
 </div>;
}
export function ApprovalRow({row,now,busy,hidden,onDecision,onUndo,onBrowser,accounts=[],accountsStatus='loading',onReloadAccounts,onEditingChange}:{row:ApprovalInboxRow;now:number;busy:boolean;hidden:boolean;onDecision:(row:ApprovalInboxRow,decision:'approve'|'reject',edits?:Json)=>void;onUndo:(row:ApprovalInboxRow)=>void;onBrowser?:(row:ApprovalInboxRow,action:'deny'|'allow')=>void;accounts?:readonly SpendingAccount[];accountsStatus?:'loading'|'error'|'ready';onReloadAccounts?:()=>void;onEditingChange?:(request:string,editing:boolean)=>void}){
 const [choice,setChoice]=useState(''),[text,setText]=useState(''),[open,setOpen]=useState(false);
 const pending=pendingRequest(row,now),preview=object(row.preview),payload=object(preview.payload);
 const clarify=row.kind==='clarify',choices=Array.isArray(payload.options)?payload.options.map(object):[];
 const [draft,setDraft]=useState<Record<string,string>|null>(null);
 const [chosenAccount,setChosenAccount]=useState<string|null>(null);
 const spending=row.family==='money'&&row.kind==='spending',activeAccounts=accountsStatus==='ready'?accounts.filter(account=>!account.archived):[];
 const account=chosenAccount??(typeof payload.account_id==='string'?payload.account_id:'');
 const editing=draft!==null||(chosenAccount!==null&&chosenAccount!==(payload.account_id??''));
 useEffect(()=>{onEditingChange?.(row.request_id,editing);},[row.request_id,editing,onEditingChange]);
 useEffect(()=>()=>onEditingChange?.(row.request_id,false),[row.request_id,onEditingChange]);
 function editFields(next:Record<string,string>|null){
  onEditingChange?.(row.request_id,next!==null||(chosenAccount!==null&&chosenAccount!==(payload.account_id??'')));setDraft(next);
 }
 function chooseAccount(next:string){
  onEditingChange?.(row.request_id,draft!==null||next!==(payload.account_id??''));setChosenAccount(next);
 }
 if(row.family==='drive_request'){
  const link=driveRequestLink(row,now);
  if(hidden||!link)return null;
  return <li className="ai-inbox-row">
   <span className="ai-family" data-family="drive_request">Drive</span>
   <p>Review this request in the browser on your enrolled phone.</p>
   <p>Expires in {secondsRemaining(row.expires_at,now)}</p>
   <a href={link} referrerPolicy="no-referrer" onClick={event=>{
    if(busy||driveRequestLink(row,Date.now())!==link)event.preventDefault();
   }}>Open Drive on phone</a>
  </li>;
 }
 const editable=row.family==='study'&&['card','card_edit'].includes(row.kind)?['front','back']:row.kind==='task'?['title','body']:row.kind==='tag'?['name','description']:row.kind==='watch'?['title','criteria']:row.kind==='spending'?['merchant','value_on','amount_minor']:[];
 const initial=(key:string)=>field(payload[key])??(key==='front'?row.currentCard?.front:key==='back'?row.currentCard?.back:undefined)??'';
 const changes:Record<string,Json>={};
 if(draft)for(const key of editable)if(draft[key]!==initial(key))changes[key]=key==='amount_minor'?Number(draft[key]):draft[key];
 if(spending&&chosenAccount!==null&&chosenAccount!==payload.account_id)changes.account_id=chosenAccount;
 const invalid=!!draft&&editable.some(key=>key==='amount_minor'? !/^[0-9]+$/.test(draft[key])||Number(draft[key])<=0||!Number.isSafeInteger(Number(draft[key]))||Number(draft[key])>999999999999:!['back','body','description'].includes(key)&&!draft[key].trim());
 const edits=clarify?(choice?{choice_id:choice}:text.trim()?{text:text.trim()}:undefined):Object.keys(changes).length?changes:undefined;
 const mayApprove=canDecide(row,now,'approve',activeAccounts,edits);
 return <li className="ai-inbox-row">
  <span className="ai-family" data-family={row.family}>{labels[row.family]}</span>
  {hidden?<p>Money request · amounts hidden</p>:<details onToggle={event=>setOpen(event.currentTarget.open)}><summary>{row.title}</summary><Preview row={row} open={open}/></details>}
  {!hidden&&row.live&&<p>Expires in {secondsRemaining(row.expires_at,now)??'—'}</p>}
  {!hidden&&pending&&clarify&&<fieldset><legend>Answer</legend>{choices.map(item=><label key={String(item.id)}><input type="radio" name={row.request_id} checked={choice===item.id} onChange={()=>{setChoice(String(item.id));setText('');}}/>{field(item.label)}</label>)}
   {payload.allow_text===true&&<label>Your answer<input value={text} maxLength={500} onChange={event=>{setText(event.target.value);setChoice('');}}/></label>}</fieldset>}
  {!hidden&&spending&&canDecide(row,now,'reject')&&<div className="ai-inbox-edit">
   <label>Account<select value={activeAccounts.some(item=>item.id===account)?account:''} disabled={busy||accountsStatus!=='ready'} onChange={event=>chooseAccount(event.target.value)}>
    <option value="">Choose an account</option>{activeAccounts.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}
   </select></label>
   {accountsStatus==='loading'?<p role="status">Loading accounts…</p>:accountsStatus==='error'?<p role="alert">Accounts could not load. <Button disabled={busy} onClick={onReloadAccounts}>Try again</Button></p>:!activeAccounts.length?<p>Add an account in <Link to="/money/accounts">Money</Link> before approving.</p>:!activeAccounts.some(item=>item.id===account)&&<p>Choose the account for this spending.</p>}
  </div>}
  {!hidden&&(spending?canDecide(row,now,'reject'):canDecide(row,now))&&editable.length>0&&<>{draft?<fieldset className="ai-inbox-edit"><legend>Edit proposal</legend>{editable.map(key=><label key={key}>{key.replaceAll('_',' ')}<textarea value={draft[key]} onChange={event=>setDraft({...draft,[key]:event.target.value})}/></label>)}<Button disabled={busy} onClick={()=>editFields(null)}>Cancel edits</Button></fieldset>:<Button disabled={busy} onClick={()=>editFields(Object.fromEntries(editable.map(key=>[key,initial(key)])))}>Edit fields</Button>}</>}
  {!hidden&&canDecide(row,now,'reject')&&<div className="ai-inbox-actions">
   <Button disabled={busy} onClick={()=>onDecision(row,'reject')}>{row.family==='life'&&row.kind==='capture'?'Discard capture':'Dismiss'}</Button>
   {(spending||mayApprove)&&<Button variant="primary" disabled={busy||invalid||!mayApprove||(clarify&&!edits)} onClick={()=>onDecision(row,'approve',edits)}>{row.family==='life'&&row.kind==='collection'?'Save collection':'Approve'}</Button>}
  </div>}
  {!hidden&&pending&&row.family==='browser'&&browserRequestId(row,now)&&onBrowser&&<div className="ai-inbox-actions"><Button disabled={busy} onClick={()=>onBrowser(row,'deny')}>Deny</Button><Button variant="primary" disabled={busy} onClick={()=>onBrowser(row,'allow')}>Allow once on phone</Button></div>}
  {!hidden&&pending&&(row.family==='access'||row.family==='browser')&&<p>{row.family==='browser'?'Allow once must be confirmed on the enrolled phone.':'Decide on the authorized device.'} <Link to="/settings?section=security">Open Security</Link></p>}
  {!hidden&&pending&&row.family==='life'&&!canDecide(row,now,'reject')&&<Link to="/life">Review in Life</Link>}
  {!hidden&&canUndo(row,now)&&<Button disabled={busy} onClick={()=>onUndo(row)}>Undo</Button>}
  {!pending&&row.status!=='approved'&&<small>{row.status==='pending'?'Expired':row.status}</small>}
 </li>;
}
export default function AiInbox(){
 const generation=useSyncExternalStore(onAccountChange,authGeneration,authGeneration);
 return <AiInboxPage key={generation}/>;
}
function AiInboxPage(){
 const [params,setParams]=useSearchParams();
 const rules=params.get('view')==='approval-rules';
 const locked=useMoneyLocked(),revealed=useAmountsRevealed(),money=useMoneySnapshot(!locked);
 const includeMoney=isFlagOn('money')&&!locked;
 const hidden=!(revealed||money.data?.settings.blurAmounts===false);
 const accountsStatus=money.isError?'error':money.isSuccess?'ready':'loading';
 const accounts:readonly SpendingAccount[]=includeMoney&&accountsStatus==='ready'?money.data?.accounts??[]:[];
 const query=useApprovalInbox(!rules,includeMoney),command=useAiCommand(),browser=useBrowserInboxAction();
 const [now,setNow]=useState(Date.now),[working,setWorking]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const workingRef=useRef(false),moneyVisible=useRef(false);
 const currentAccounts=useRef(accounts);currentAccounts.current=accounts;
 const [editingRows,setEditingRows]=useState<ReadonlySet<string>>(()=>new Set()),currentEditing=useRef(editingRows);
 const markEditing=useCallback((request:string,editing:boolean)=>{
  if(currentEditing.current.has(request)===editing)return;
  const next=new Set(currentEditing.current);if(editing)next.add(request);else next.delete(request);
  currentEditing.current=next;setEditingRows(next);
 },[]);
 moneyVisible.current=includeMoney&&!hidden;
 useEffect(()=>{const timer=window.setInterval(()=>setNow(Date.now()),1000);return()=>window.clearInterval(timer);},[]);
 const setRules=(value:boolean)=>{const next=new URLSearchParams(params);if(value)next.set('view','approval-rules');else next.delete('view');setParams(next);};
 const groups=splitInbox(query.data??[],now);
 async function decide(rows:ApprovalInboxRow[],decision:'approve'|'reject',edits?:Json){
  if(workingRef.current||rows.some(row=>!canDecide(row,Date.now(),decision,currentAccounts.current,edits)||(row.family==='money'&&(!includeMoney||hidden))||(rows.length>1&&currentEditing.current.has(row.request_id))))return;
  workingRef.current=true;setWorking(true);setError('');setNotice('');
  const scope=captureSettingsOwner();
  try{for(const row of rows){assertSettingsOwner(scope);if(!canDecide(row,Date.now(),decision,currentAccounts.current,edits)||(row.family==='money'&&!moneyVisible.current)||(rows.length>1&&currentEditing.current.has(row.request_id)))throw new Error('Request changed');await command.mutateAsync({name:'approval_decide',args:{p_request_id:row.request_id,p_decision:decision,...(edits!==undefined?{p_edits:edits}:{})}});}}
  catch{setError('A decision could not be confirmed. Review the remaining requests before trying again.');}
  finally{await query.refetch();workingRef.current=false;setWorking(false);}
 }
 async function undo(row:ApprovalInboxRow){
  if(workingRef.current||!canUndo(row,Date.now())||(row.family==='money'&&(!includeMoney||hidden)))return;
  workingRef.current=true;setWorking(true);setError('');
  try{await command.mutateAsync({name:'approval_undo',args:{p_request_id:row.request_id}});}
  catch{setError('Undo could not be confirmed.');}finally{await query.refetch();workingRef.current=false;setWorking(false);}
 }
 async function site(row:ApprovalInboxRow,action:'deny'|'allow'){
  if(workingRef.current||!browserRequestId(row,Date.now()))return;
  workingRef.current=true;setWorking(true);setError('');setNotice('');
  try{setNotice(await browser.mutateAsync({row,action}));}
  catch{setError('The site request could not be confirmed. Check the enrolled phone.');}
  finally{await query.refetch();workingRef.current=false;setWorking(false);}
 }
 const list=(rows:ApprovalInboxRow[])=><ul className="ai-inbox-list">{rows.map(row=><ApprovalRow key={row.request_id} row={row} now={now} busy={working} hidden={row.family==='money'&&hidden} accounts={accounts} accountsStatus={accountsStatus} onReloadAccounts={()=>void money.refetch()} onEditingChange={markEditing} onDecision={(item,decision,edits)=>void decide([item],decision,edits)} onUndo={item=>void undo(item)} onBrowser={(item,action)=>void site(item,action)}/>)}</ul>;
 const section=(title:string,rows:ApprovalInboxRow[])=>rows.length>0&&<section><h2>{title}</h2>{list(rows)}</section>;
 return <main id="main-content" className="v7-page v7-inbox ai-inbox" data-v12={v12On()} aria-label={rules?'Approval rules':'Inbox'}>
  <DetailHeader title={rules?'Approval rules':'Inbox'} back={rules?'/proposals':'/'} action={!rules?<ActionMenu label="Inbox options" items={[{label:'Approval rules',onClick:()=>setRules(true)}]}/>:undefined}/>
  {rules?<AiSettingsPanel rulesOnly/>:getMode()==='demo'?<p>AI processing requires a signed-in workspace.</p>:<>
   {!includeMoney&&isFlagOn('money')&&<Link to="/money">Unlock Money to review its requests</Link>}
   {includeMoney&&hidden&&<Link to="/money/to-review">Review hidden amounts in Money</Link>}
   {query.isPending?<section role="status" aria-label="Loading Inbox"><h2><Skeleton/></h2><ul className="ai-inbox-list">{[0,1,2].map(i=><li className="ai-inbox-row" key={i}><Skeleton/><Skeleton/></li>)}</ul></section>:query.isError?<p role="alert">Inbox could not load. <Button onClick={()=>void query.refetch()}>Try again</Button></p>:<>
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
    {section('Live',groups.live)}
    {[...groups.captures].map(([key,rows])=><section key={key}><h2>From your quick capture</h2><p>{rows[0].captureSource? <>{rows[0].captureSource.files.filter(file=>file.mime.startsWith('image/')).length===1?'1 photo':rows[0].captureSource.files.filter(file=>file.mime.startsWith('image/')).length+' photos'} · {new Date(rows[0].captureSource.createdAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}</>: 'Capture details unavailable'}</p>{list(rows)}
      {rows.length>1&&rows.every(row=>canDecide(row,now,'approve',accounts)&&row.kind!=='clarify'&&!editingRows.has(row.request_id)&&(row.family!=='money'||!hidden))&&<Button disabled={working} onClick={()=>{if(window.confirm('Approve all requests from this capture?'))void decide(rows,'approve');}}>{rows.length===2?'Approve both':'Approve all'}</Button>}</section>)}
    {section('Waiting for you',groups.waiting)}{section('Applied by AI',groups.applied)}{section('History',groups.history)}
    {!query.data?.length&&<p>No requests yet.</p>}
   </>}
  </>}
 </main>;
}
