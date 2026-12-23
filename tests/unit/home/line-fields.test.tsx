import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {expect, it, vi} from 'vitest';
import {OpenThoughts, Timer, WaitingField} from '../../../src/features/home/line/Fields';
import {conflictWords, dayColour, timerProgress} from '../../../src/features/home/line/night';
import {dayThings, type DayFacts} from '../../../src/features/home/line/dayThings';
import {at,dayItems,dayStates,morning,openThoughts,zone} from '../../fixtures/line/day';

const facts:DayFacts = {zone,now:Date.parse(morning),items:dayItems};
const actions = {go:vi.fn(),start:vi.fn(),tick:vi.fn(),keep:vi.fn(),retry:vi.fn(),thought:vi.fn(),toggle:vi.fn(),stop:vi.fn(),resolve:vi.fn()};
const timer = {key:'step2',seconds:1002,minutes:25};
function show(ui:React.ReactNode) {
  const host=document.createElement('div'), root=createRoot(host);
  act(()=>root.render(<MemoryRouter>{ui}</MemoryRouter>));
  return {host,close:()=>act(()=>root.unmount())};
}
it.each([['03:59','night'],['04:00','lotus'],['11:59','lotus'],['12:00','marigold-field'],['19:59','marigold-field'],['20:00','night']])('uses the owner clock at %s', (time,expected)=>{
  expect(dayColour(Date.parse(at(time)),zone)).toBe(expected);
});
it('only shows three thoughts and sends a single choice to the owner action',()=>{
  const ideas = Array.from({length:4},(_,i)=>({...openThoughts[0],key:String(i)}));
  const view = show(<OpenThoughts facts={{...facts,openThoughts:ideas}} actions={actions}/>);
  expect(view.host.querySelectorAll('article')).toHaveLength(3);
  expect(view.host.textContent).toContain('One more');
  view.host.querySelector('button')!.click();
  expect(actions.thought).toHaveBeenCalledWith(ideas[0],true);
  view.close();
});
it('draws elapsed minutes, rounds long sessions by five, and omits loops for an open session',()=>{
  expect(timerProgress(timer)).toMatchObject({total:25,done:8});
  expect(timerProgress({...timer,seconds:0,minutes:90})).toMatchObject({total:18,done:18,part:1});
  expect(timerProgress({...timer,minutes:undefined})).toBeUndefined();
  const item = dayThings(facts).now!;
  for(const paused of [false,true]) {
    const view = show(<Timer facts={{...facts,timer:{...timer,paused}}} actions={actions} item={item}/>);
    expect(view.host.textContent).toContain('16:42');
    expect(view.host.querySelector('button')!.getAttribute('aria-label')).toBe(paused?'Go on':'Pause');
    view.close();
  }
});
it('the first question takes precedence and counts other questions with the correct words',()=>{
  for(const count of [1,2,5]) {
    const view = show(<WaitingField facts={{...facts,question:{...dayStates.question,count},reading:dayStates.reading}} actions={actions}/>);
    expect(view.host.textContent).toContain(count===1?'Both are tonight.':count===2?'One more can wait.':'4 more can wait.');
    expect(view.host.textContent).not.toContain('Stop');
    view.close();
  }
  const page = show(<WaitingField facts={{...facts,reading:dayStates.reading,pageAside:true}} actions={actions}/>);
  expect(page.host.textContent).toBe('');
  page.close();
});
it('shows the two times in device order and drops identical values',()=>{
  const conflict = {...dayStates.conflict,field:'clock' as const,retry:async()=>{}};
  expect(conflictWords({...conflict,there:conflict.here},'Seminar',facts)).toBeUndefined();
  const view = show(<WaitingField facts={{...facts,conflict}} actions={actions}/>);
  const buttons = [...view.host.querySelectorAll('button')];
  expect(buttons.map(b=>b.textContent)).toEqual(['8:00, here','8:30, iPad']);
  buttons.forEach(b=>b.click());
  expect(actions.resolve.mock.calls).toEqual([[true],[false]]);
  view.close();
});
