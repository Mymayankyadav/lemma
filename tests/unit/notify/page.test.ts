import {expect, it, vi} from 'vitest';
import {pageNotice} from '../../../supabase/functions/notify/page';
import {runNoticeTick, type NoticeDb} from '../../../supabase/functions/push/tick';
import {sendPages,type PagesDb} from '../../../supabase/functions/push/pages';
import {decideNotifications} from '../../../supabase/functions/notify/rules';
import {noticePlan,type NoticePrefs} from '../../../supabase/functions/push/notice';

const owner = '11111111-1111-4111-8111-111111111111';
const now = Date.parse('2026-12-23T12:00:00Z');
const row = {id: '9223372036854775807', title: 'Covering spaces', created_at: '2026-12-23T11:00:00Z'};
const claimed = {...row, token: 'tablet', address: 'https://example.org/?private'};
const message = {type:'notice', ownerId:owner, id:row.id, kind:'page', title:row.title,
  url:'#/browser?send='+row.id, body:''};

function setup(prefs: NoticePrefs & {kinds?:{page?:boolean}} = {}, hold?: string, history: string[] = []) {
  const send = vi.fn(async () => 'sent' as const);
  const unused = vi.fn(async () => {throw new Error('No general outbox or broadcast');});
  const db: NoticeDb & PagesDb = {
    pending:async()=>[{owner_id:owner,send_id:row.id}],
    owners:async () => [owner],
    facts:async () => ({tz:'UTC', pages:{pending:row.id,history},
      holds:hold ? {[hold]:new Date(now+60_000).toISOString()} : {}}),
    prefs:async () => ({enabled:true,...prefs}),
    claimPage:vi.fn(async () => ({...claimed,quiet:prefs.quiet})),
    claim:async () => [],
    queue:unused, record:unused, tokens:unused, deleteToken:unused, webDevices:unused, webRecord:unused,
  };
  return {reminders:() => runNoticeTick(db,{send},now),run:() => sendPages(db,{send},now),send,db,unused};
}

it('sends only to the destination from the claim and never includes the page address', async () => {
  expect(pageNotice(owner,claimed)).toEqual(message);
  expect(() => pageNotice(owner,{...row,id:'1&address=external'})).toThrow();
  const {run,send,db,unused} = setup();
  expect(await run()).toMatchObject({sent:1,failed:0});
  expect(db.claimPage).toHaveBeenCalledWith(owner,row.id);
  expect(send).toHaveBeenCalledWith('tablet',message,{collapseKey:'page-'+row.id,ttlSeconds:23*3600});
  expect(unused).not.toHaveBeenCalled();
});

it('the reminder tick leaves pages untouched during quiet hours, holds, spacing and disabled schedules', async () => {
  for (const {reminders:run,send,db} of [
    setup({enabled:false}), setup({mode:'off'}), setup({mode:'daily',studyTime:'14:00'}), setup({kinds:{page:false}}),
    setup({quiet:{start:'11:00',end:'13:00'}}), setup({},'all'), setup({},'page'), setup({},'page:'+row.id),
    setup({},undefined,['2026-12-23T11:45:00Z']),setup({maxPerDay:1},undefined,['2026-12-23T09:00:00Z']),
  ]) {
    expect(await run()).toMatchObject({sent:0,failed:0});
    expect(db.claimPage).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  }
});

it('does not fall back to another device for an open, expired or missing destination', async () => {
  const {db,send,run,unused} = setup();
  for (const result of [null,{...claimed,created_at:'2026-12-22T12:00:00Z'},{...claimed,id:'123'}]) {
    db.claimPage = async () => result;
    expect(await run()).toMatchObject({sent:0,failed:0});
    expect(send).not.toHaveBeenCalled();
    expect(unused).not.toHaveBeenCalled();
  }
});

it('quiet hours silence an immediate send, even across midnight in the destination time zone', async () => {
  for (const zone of ['UTC','Pacific/Auckland']) {
    const quiet = zone==='UTC'?{start:'11:00',end:'13:00'}:{start:'22:00',end:'07:00'};
    const {db,send,run} = setup({quiet});
    db.claimPage = async()=>({...claimed,zone,quiet});
    expect(await run()).toEqual({sent:1,failed:0});
    expect(send).toHaveBeenCalledWith('tablet',{...message,silent:'true'},{collapseKey:'page-'+row.id,ttlSeconds:23*3600});
  }
});

it('two pages arrive in one minute even after five reminders, and never consume a due reminder',async()=>{
  for (const sentToday of [0,5]) {
    const facts = {tz:'UTC',due:{count:25,minutes:10},history:{sentToday},studiedToday:false};
    const prefs = {enabled:true,kinds:{due:true},dueThreshold:10,studyTime:'11:45',maxPerDay:5};
    const scheduled = () => {
      const {context,candidates} = noticePlan(facts,prefs,now);
      return decideNotifications(candidates,context).map(d=>d.status);
    };
    const before = scheduled();
    if (!sentToday) expect(before).toContain('send');
    else expect(before).not.toContain('send');
    const {run,db,send,unused} = setup(prefs);
    const ids = [row.id,'9223372036854775806'];
    db.pending = async()=>ids.map(send_id=>({owner_id:owner,send_id}));
    db.claimPage = async(_owner,id)=>({...claimed,id});
    expect(await run()).toEqual({sent:2,failed:0});
    expect(send).toHaveBeenCalledTimes(2);
    for (const id of ids) expect(send).toHaveBeenCalledWith('tablet',{...message,id,url:'#/browser?send='+id},
      {collapseKey:'page-'+id,ttlSeconds:23*3600});
    expect(scheduled()).toEqual(before);
    expect(unused).not.toHaveBeenCalled();
  }
});
