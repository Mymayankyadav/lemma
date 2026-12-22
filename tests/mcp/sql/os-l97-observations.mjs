import {randomUUID, db, q, value, call, owner, other, setup, checks, equal, denied,
  signedIn, admin, eraseOwner} from './fixtures/os-f14.mjs'

const flags = {money:true,fileIntake:true,moneyEvidence:true}
const bank = randomUUID(), savings = randomUUID()
const command = async (resource,operation,id,patch) => {
  const result = await call('money_command',[{schemaVersion:1,operationId:randomUUID(),resource,operation,
    target:{id},expectedVersion:0,patch}])
  equal(result.status,'applied')
}
const review = (action,body) => call('money_image_review',[action,body])
const check = async body => ({...body,proof:(await review('check',body)).proof})
const totals = async () => {
  await admin()
  const result = await q(`select sum(-p.amount_minor) filter(where e.value_on=lemma_money.owner_day($1))::int today,
    sum(-p.amount_minor)::int week from money_postings p join money_entries e on e.id=p.entry_id and e.user_id=p.user_id
    where p.user_id=$1 and p.account_id=$2 and e.kind='purchase' and e.status='posted'
      and e.value_on>=lemma_money.owner_day($1)-6`,[owner,bank])
  await signedIn(owner)
  return result
}

try {
  await setup('os_l97_observations.sql',flags)
  await q('insert into public.settings(user_id,connector_secret,flags) values ($1,$2,$3)',[other,'b'.repeat(48),flags])
  await q('select lemma_money.seed_money_categories($1)',[owner])
  const categoryId = await value("select id as result from money_categories where user_id=$1 and key='food'",[owner])
  const {today,earlier} = await q('select lemma_money.owner_day($1)::text today,(lemma_money.owner_day($1)-2)::text earlier',[owner])
  await signedIn(owner)
  for (const id of [bank,savings]) await command('money_accounts','create',id,{
    label:id===bank ? 'Bank' : 'Savings',kind:'bank',openingOn:'2000-01-01',balanceMinor:1211400})
  for (const [day,amount] of [[earlier,96000],[today,16000]]) {
    await command('money_entries','create_manual',randomUUID(),{accountId:bank,valueOn:day,amountMinor:-amount})
  }
  equal(await totals(),{today:16000,week:112000})
  const payment = {id:randomUUID(),accountId:bank,at:new Date(Date.now()-1000).toISOString(),
    merchant:'Corner Market',currency:'INR',categoryId,valueMinor:18600,reference:'ABC12329',
    direction:'expense',status:'successful',type:'payment',sourceHash:'a'.repeat(64)}
  for (const change of [{direction:'refund'},{direction:'transfer'},{status:'failed'},{status:'pending'}]) {
    const note = await check({...payment,id:randomUUID(),...change})
    await denied(review('save',note),'22023')
    equal((await review('note',note)).state,'note')
  }
  equal(await totals(),{today:16000,week:112000})
  const first = await check(payment)
  await denied(review('save',{...first,valueMinor:999}),'22023')
  const entry = await review('save',first)
  equal(entry.state,'created')
  equal(await review('save',first),entry,'lost acknowledgement')
  equal(await totals(),{today:34600,week:130600})
  const statement = await call('money_import_preview',[{
    accountId:bank,template:'bank',fileName:'Bank.csv',fileHash:'f'.repeat(64),fromOn:today,toOn:today,
    openingMinor:100000,closingMinor:81400,rows:[{valueOn:today,amountMinor:-18600,reference:payment.reference}]
  }])
  await admin()
  equal(await value('select linked_entry_id as result from money_import_rows where user_id=$1 and batch_id=$2',[owner,statement.id]),entry.entryId)
  const alert = {id:randomUUID(),source:'notification',sender:'bank',bodyHash:'e'.repeat(64),amountMinor:-18600,
    currency:'INR',occurredAt:payment.at,reference:payment.reference,templateVersion:'in-bank-v1'}
  for (let i=0;i<2;i++) await q('select lemma_money.record_alert($1,$2)',[owner,alert])
  equal(await value('select count(*)::int as result from money_observations where user_id=$1 and raw_hash=$2',[owner,alert.bodyHash]),1)
  await signedIn(owner)
  const duplicate = {...payment,id:randomUUID(),sourceHash:'b'.repeat(64)}
  equal((await review('check',duplicate)).match.entryId,entry.entryId)
  const cropped = await check({...duplicate,reference:null})
  await denied(review('save',cropped),'22023')
  const linked = await review('link',cropped)
  equal(linked.entryId,entry.entryId)
  equal(await totals(),{today:34600,week:130600})
  await admin()
  await q('insert into storage.objects(bucket_id,name) values ($1,$2)',['money-evidence',owner+'/review/'+linked.id])
  await signedIn(owner)
  equal((await review('keep',cropped)).kept,true)
  await admin()
  await q('delete from storage.objects where bucket_id=$1 and name=$2',['money-evidence',owner+'/review/'+linked.id])
  await signedIn(owner)
  equal((await review('forget',{id:linked.id})).kept,false)
  equal(await totals(),{today:34600,week:130600})
  await admin()
  const before = await value('select lemma_money.account_balance($1,a,lemma_money.owner_day($1)) as result from money_accounts a where a.id=$2',[owner,savings])
  await signedIn(owner)
  const observation = {id:randomUUID(),accountId:savings,at:before.asOf,currency:'INR',valueMinor:1205000,type:'ledger',sourceHash:'c'.repeat(64)}
  for (const change of [{type:'available'},{at:new Date(Date.parse(before.asOf)-1000).toISOString()}]) {
    const different = await review('check',{...observation,...change})
    equal(different.state,'incompatible')
    equal(different.differenceMinor,null)
  }
  const receipt = await review('save',await check(observation))
  equal(receipt.state,'difference')
  equal(receipt.recordedMinor,1211400)
  equal(receipt.differenceMinor,-6400)
  const queue = await call('money_review_queue',[5])
  equal(queue.find(item=>item.refId===observation.id)?.meta.differenceMinor,-6400)
  equal(await totals(),{today:34600,week:130600})
  await admin()
  equal(await value('select lemma_money.account_balance($1,a,lemma_money.owner_day($1)) as result from money_accounts a where a.id=$2',[owner,savings]),before)
  await signedIn(other)
  await denied(review('check',observation))
  await denied(review('receipt',{id:observation.id}))
  await denied(review('undo',{id:observation.id}))
  equal(await call('money_image_export',[]),[])
  await signedIn(owner)
  equal((await call('money_image_export',[])).length,7)
  equal((await review('undo',{id:observation.id})).undone,true)
  equal((await call('money_review_queue',[5])).some(item=>item.refId===observation.id),false)
  equal((await review('undo',{id:linked.id})).undone,true)
  equal((await review('undo',{id:entry.id})).undone,true)
  equal(await totals(),{today:16000,week:112000})
  // Two payments of one amount on one day, each with its own bank reference.
  const twin = (reference,n) => ({...payment,id:randomUUID(),valueMinor:25000,reference,sourceHash:n.repeat(64)})
  const one = await review('save',await check(twin('512345678901','1')))
  const two = await review('save',await check(twin('512345678902','2')))
  equal([one.state,two.state],['created','created'])
  equal(one.entryId===two.entryId,false)
  equal(await totals(),{today:66000,week:162000})
  // The same reference, a cropped one, none, or the same image still finds the saved payment.
  for (const [again,entryId] of [[twin('512345678902','3'),two.entryId],[twin('5123-4567-8902','4'),two.entryId],
    [twin('678902','5'),two.entryId],[twin(null,'6'),one.entryId],[twin('512345678903','2'),two.entryId]]) {
    const found = await review('check',again)
    equal([found.state,found.match.entryId],['linked',entryId],again.reference)
  }
  // An entry without a reference stays a possible match for a full one.
  const plain = randomUUID()
  await command('money_entries','create_manual',plain,{accountId:bank,valueOn:today,amountMinor:-31000})
  equal((await review('check',{...twin('512345678904','7'),valueMinor:31000})).match.entryId,plain)
  await eraseOwner()
  equal(await value('select count(*)::int as result from lemma_money.image_reviews where user_id=$1',[owner]),0)
  console.log('PASS OS-L97',checks,'database checks')
} finally { await db.close() }
