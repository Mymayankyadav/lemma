import {describe,expect,it} from 'vitest';
import type {Part} from '../../../src/actions';
import {choicePage,describePart,monthWords,preview,readForBar,replaceWord,tomorrowInstead,wordOptions,
  type PreviewInput} from '../../../src/features/search/line/readingWords';
import {known} from '../actions/lines';

const input:PreviewInput={page:'/',clock:'2026-12-23T04:11:00Z',zone:'Asia/Kolkata',
  source:'typed',known:{...known,timer:null}};
const read=(line:string,context:PreviewInput=input)=>readForBar(line,context);
const first=(line:string,context:PreviewInput=input)=>read(line,context).parts[0];
const model=(line:string,context:PreviewInput=input)=>preview(read(line,context),context);
const item=(id:string,amount:number,merchantText='Chai',valueOn='2026-12-14')=>({
  id,amountMinor:amount,merchantText,valueOn,status:'posted' as const,reversesEntryId:null,
  kind:amount<0?'expense' as const:'income' as const,
});
const cash=first('chai 40 cash') as Part<'spend'>;

describe('local action previews',()=>{
  it('defaults a task only on the list, preserving a day written by the owner',()=>{
    const list={...input,page:'/?view=list'};
    const line='answer the reading project 10 min';
    expect(first(line)).toMatchObject({action:'taskAdd',values:{minutes:10,date:null}});
    expect(first(line,list)).toMatchObject({action:'taskAdd',values:{minutes:10,date:'2026-12-23'},assumed:['date']});
    expect(first(line+' friday',list)).toMatchObject({values:{date:'2026-12-25'}});
  });
  it.each([['25 min','25:00','10:06'],['45','45:00','10:26'],['50 min','50:00','10:31']])(
    'starts %s without a topic',(line,amount,end)=>{
      expect(model(line).rows[0]).toMatchObject({title:'Focus',amount,detail:'Without a topic',until:'ends at '+end,button:'Start'});
    });
  it('refuses a timer above the limit and checks before replacing a running timer',()=>{
    const long=model('481 minutes');
    expect(long.rows[0].title).toBe('Up to 8 hours at a time.');
    expect(long).toMatchObject({disabled:true,canEnter:false});
    expect(model('25 min',{...input,known,timerSeconds:1260})).toMatchObject({
      canEnter:false,button:'Start this instead',rows:[{title:'Morning study is running, 21 min left'}],
    });
  });
  it('reflects the minute, the path match and a second possible title',()=>{
    const line='25 min on diagonal';
    const focus=first(line);
    expect(describePart(focus,input)).toMatchObject({title:'Diagonalization',amount:'25:00',until:'ends at 10:06'});
    expect(describePart(focus,{...input,clock:'2026-12-23T04:12:00Z'}).until).toBe('ends at 10:07');
    expect(first('25 min on compact').choices.map(choice=>choice.label)).toEqual(['Compactness','Compact maps']);
  });
  it('shows quiet hours in the owner zone, with a hard week limit',()=>{
    expect(model('quiet till 6').rows[0]).toMatchObject({title:'Quiet until 6:00',button:'Be quiet'});
    expect(first('quiet today')).toMatchObject({values:{until:'2026-12-23T18:30:00.000Z'}});
    expect(model('quiet for two hours').rows[0].title).toBe('Quiet until 11:41');
    const part=first('quiet today');
    expect(describePart({...part,action:'quietUntil',values:{until:'2027-01-01T00:00:00Z'}},input)).toMatchObject({disabled:true});
  });
  it('names the amount and account, and keeps hidden or locked money private',()=>{
    expect(model('chai 40 cash')).toMatchObject({button:'Log it',canEnter:true,
      rows:[{title:'₹40',chips:[{label:'Chai'},{label:'Cash'},{label:'Today'}]}]});
    expect(model('auto 120').rows[0].title).toBe('₹120');
    expect(model('got 2000 from dad').rows[0].title).toBe('₹2,000 in');
    expect(read('40 min chai').parts).toEqual([]);
    const none={...input,known:{...input.known,accounts:[]}};
    expect(model('auto 120',none)).toMatchObject({disabled:true,rows:[{chips:[{label:'Auto'},{label:'From where?',missing:true},{label:'Today'}]}]});
    const locked={...input,known:{...known,money:{enabled:true,locked:true}}};
    expect(model('chai 40 cash',locked)).toMatchObject({button:'Unlock',canEnter:false,rows:[{title:'Money is locked'}]});
    const hidden={...input,known:{...known,money:{enabled:true,locked:false,hidden:true}}};
    expect(describePart(cash,hidden).title).not.toContain('40');
  });
  it('includes this charge once and nets posted refunds, excluding reversal pairs and other months',()=>{
    const ledger:PreviewInput['ledger']={mode:'demo',entries:[
      item('1',-30000),item('2',3000),item('3',-800,'coffee'),item('4',-4000,'chai','2026-11-30'),
      item('5',-7500),{...item('6',7500),kind:'reversal',reversesEntryId:'5'},
    ]};
    expect(monthWords(cash,{...input,ledger})).toEqual({detail:'₹310 on chai this month',cardDetail:'₹310 this month'});
    expect(monthWords(cash,input)).toBeUndefined();
    expect(monthWords(cash,{...input,ledger,known:{money:{enabled:true,hidden:true,locked:false}}})).toBeUndefined();
    expect(monthWords(cash,{...input,ledger:{mode:'live',entries:Array.from({length:50},(_,i)=>item(String(i),-100))}})).toBeUndefined();
    const start={...input,clock:'2026-12-31T19:00:00Z',ledger};
    expect(monthWords(first('chai 40 cash',start) as Part<'spend'>,start)?.detail).toBe('the first this month');
  });
  it('edits only the requested field, including a missing day or a second part',()=>{
    const line='chai 40 cash, 25 min on diagonal';
    const {parts}=read(line);
    expect(replaceWord(line,parts[0],'amount','50')).toBe('chai 50 cash, 25 min on diagonal');
    expect(replaceWord(line,parts[0],'what','coffee')).toBe('coffee 40 cash, 25 min on diagonal');
    expect(replaceWord(line,parts[0],'date','yesterday')).toBe('chai 40 cash yesterday, 25 min on diagonal');
    expect(replaceWord(line,parts[0],'account','wallet')).toBe('chai 40 wallet, 25 min on diagonal');
    const options=wordOptions(parts[1],'minutes',input);
    expect(options.map(o=>o.words)).toEqual(['15 min','25 min','45 min','60 min']);
    expect(replaceWord(line,parts[1],'minutes',options[2].words)).toBe('chai 40 cash, 45 min on diagonal');
    expect(model(line).marks.map(m=>m.label)).toContain('Amount, 40, change');
  });
  it('keeps whole names, removes only marks for a left-out part, and disallows Enter on paste',()=>{
    const reading=read('chai 40 cash, 25 min on diagonal');
    const both=preview(reading,input);
    expect(both).toMatchObject({button:'Do both',canEnter:true});
    const one=preview(reading,input,new Set([1]));
    expect(one.button).toBe('Log it');
    expect(one.marks.every(m=>m.index===0)).toBe(true);
    expect(preview(reading,input)).toEqual(both);
    expect(preview({...reading,source:'pasted'},input).canEnter).toBe(false);
    expect(read('note bread and butter').parts).toHaveLength(1);
  });
  it('limits the choice list to five controls including the next page and exposes the selected value',()=>{
    const accounts=Array.from({length:9},(_,i)=>({id:'account-'+i,label:'Wallet '+i,kind:'cash'}));
    const context={...input,known:{...known,accounts}};
    const options=wordOptions({...cash,values:{...cash.values,account:accounts[6]}},'account',context);
    const page=choicePage(options);
    expect(page.visible).toHaveLength(4);
    const last=choicePage(options,page.next);
    expect(last.visible).toHaveLength(5);
    expect(last.visible.filter(option=>option.selected).map(option=>option.label)).toEqual(['Wallet 6']);
    expect(last.next).toBeUndefined();
    expect(wordOptions(cash,'account',{...input,known:{...known,money:{enabled:true,locked:true}}})).toEqual([]);
  });
  it('describes a conflict from the local calendar and excludes cancelled and adjacent blocks',()=>{
    const move=first('move topology seminar to 9') as Part<'blockMove'>;
    const at='2026-12-25T03:30:00Z';
    const values={...move.values,date:'2026-12-25',time:'09:00'};
    const other={id:'meal',title:'dinner',version:2,startsAt:at,endsAt:'2026-12-25T04:15:00Z'};
    const show=(blocks:typeof other[])=>describePart({...move,values},{...input,known:{blocks}});
    expect(show([other]).warning).toBe('It overlaps dinner by 45 minutes.');
    expect(show([{...other,startsAt:'2026-12-25T02:00:00Z',endsAt:at}]).warning).toBeUndefined();
    const cancelled={...other,status:'cancelled'};
    expect(show([cancelled]).warning).toBeUndefined();
  });
  it('uses a sufficient planner snapshot to find an uninterrupted opening, never a rendered gap',()=>{
    const part=first('25 min on diagonal') as Part<'timerStart'>;
    const planner={timeZone:input.zone,from:'2026-12-24',through:'2026-12-30',
      blocks:[{id:'b',kind:'busy' as const,status:'planned' as const,startsAt:'2026-12-24T02:30:00Z',endsAt:'2026-12-24T04:10:00Z'}]};
    expect(tomorrowInstead(part,input,null)).toBeUndefined();
    expect(tomorrowInstead(part,input,{...planner,through:planner.from})).toBeUndefined();
    expect(tomorrowInstead(part,input,planner)).toMatchObject({
      field:{title:'9:50',detail:'Diagonalization, tomorrow until 10:15',button:'Add it'},
    });
    expect(tomorrowInstead(part,input,{...planner,blocks:[{...planner.blocks[0],endsAt:'2026-12-24T16:30:00Z'}]})?.title)
      .toBe('Tomorrow is full. Friday at 8:00?');
    expect(tomorrowInstead(part,input,{...planner,blocks:[{...planner.blocks[0],endsAt:'2026-12-30T16:30:00Z'}]}))
      .toEqual({title:'No room this week'});
  });
});
