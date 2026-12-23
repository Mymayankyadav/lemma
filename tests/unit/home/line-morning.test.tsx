import {afterEach,expect,it,vi} from 'vitest';
import {dayItems,at,today,zone} from '../../fixtures/line/day';
import type {DayFacts} from '../../../src/features/home/line/dayThings';
import {morningDue,morningDefault,morningLines,morningPref,setBriefLength,usualWords} from '../../../src/features/home/line/morningLines';
import {deviceVoice,localVoice} from '../../../src/platform/speak';

const when=Date.parse(at('07:30'));
const facts:DayFacts={now:when,zone,items:[...dayItems.filter(i=>i.key==='notebooks'||i.kind==='cards'),
  {kind:'task',key:'t',title:'Diagonalization',minutes:25,due:today},
  {kind:'bill',key:'b',title:'Electricity',due:'2026-12-26'},
  {kind:'block',key:'m',title:'Meeting',at:at('15:00'),until:at('16:00')}],
  exam:{date:'2026-12-26',subject:'Algebra'}};
const extra={due:14,sleep:385,usual:415,moneyOn:true,safe:1465000,billMinor:124000};
afterEach(()=>{vi.unstubAllGlobals();localStorage.clear();});

it('chooses start, cards, near bill, sleep, then a parcel in that order',()=>{
  const brief=morningLines(facts,extra);
  expect(brief.title).toBe('Good morning. Three days to the exam.');
  expect(brief.date).toBe('Wednesday, 7:30');
  expect(brief.lines.map(l=>l.tone)).toEqual(['brick','neel','marigold-field','band','ground']);
  expect(brief.lines.map(l=>l.note)).toEqual(['25 min before the meeting at 3','Six minutes, mostly compactness',
    '₹1,240, and you stay ₹13,410 free','Half an hour under your usual','At the mailroom until 6']);
  expect(morningLines({...facts,items:[]},{due:1,sleep:400}).lines).toHaveLength(2);
  expect(morningLines({...facts,items:[]}).lines).toHaveLength(0);
});
it('never includes a hidden amount in visible or spoken lines',()=>{
  for(const patch of [{hidden:true},{blurAmounts:true},{moneyLocked:true}]){
    const rows=morningLines({...facts,...patch},extra).lines;
    expect(JSON.stringify(rows)).not.toContain('₹');
    const line=rows.find(r=>r.tone==='marigold-field');
    if('moneyLocked' in patch)expect(line).toBeUndefined();
    else expect(line?.note).toBe('Amounts are hidden');
  }
  expect(morningLines(facts,{...extra,moneyOn:false}).lines.some(l=>l.tone==='marigold-field')).toBe(false);
  expect(morningLines(facts,{...extra,billMinor:null}).lines.find(l=>l.tone==='marigold-field')?.note).toBeUndefined();
});
it('uses the owner day once, before noon, and never interrupts something running',()=>{
  expect(morningDue(facts,morningDefault,null)).toBe(true);
  expect(morningDue({...facts,zone:'UTC'},morningDefault,null)).toBe(false);
  expect(morningDue(facts,morningDefault,today)).toBe(false);
  expect(morningDue({...facts,now:Date.parse(at('12:00'))},morningDefault,null)).toBe(false);
  expect(morningDue({...facts,timer:{key:'t',seconds:30}},morningDefault,null)).toBe(false);
  expect(morningDue(facts,morningDefault,null,true)).toBe(false);
  expect(morningDue(facts,{...morningDefault,on:false},null)).toBe(false);
});
it('uses the first three available lines tomorrow, and restores the original device preference',async()=>{
  const change=setBriefLength(true);
  expect(morningLines(facts,{...extra,short:morningPref().short}).lines).toHaveLength(3);
  const longer=setBriefLength(false);
  expect(morningLines(facts,{...extra,short:morningPref().short}).lines).toHaveLength(5);
  await longer.undo();await change.undo();
  expect(localStorage.getItem('lemma.android.morningLines')).toBeNull();
});
it('rounds sleep differences to quarters of an hour, without inventing a baseline',()=>{
  expect(usualWords(440)).toBe('Last night');
  expect(usualWords(439,425)).toBe('About your usual');
  expect(usualWords(440,425)).toBe('15 minutes over your usual');
  expect(usualWords(336,425)).toBe('An hour and a half under your usual');
});
it('refuses a network voice, uses a local English voice and stops it',async()=>{
  const remote={lang:'en-GB',localService:false,voiceURI:'remote'} as SpeechSynthesisVoice;
  const local={lang:'en-IN',localService:true,voiceURI:'device'} as SpeechSynthesisVoice;
  expect(localVoice([remote])).toBeUndefined();
  expect(localVoice([{...local,lang:'de-DE'}])).toBeUndefined();
  const engine={getVoices:()=>[remote],speak:vi.fn(),cancel:vi.fn()};
  vi.stubGlobal('speechSynthesis',engine);
  vi.stubGlobal('SpeechSynthesisUtterance',class {constructor(public text:string){}});
  expect(await deviceVoice()).toBeNull();
  engine.getVoices=()=>[remote,local];
  const voice=await deviceVoice();
  const pending=voice!.read('Room for one more hour.');
  const line=engine.speak.mock.calls[0][0];
  expect(line.voice).toBe(local);
  voice!.stop();line.onend();
  await pending;
  expect(engine.cancel).toHaveBeenCalledTimes(1);
});
