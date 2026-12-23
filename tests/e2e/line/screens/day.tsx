import {useNavigate} from 'react-router';
import {useState, type ComponentType} from 'react';
import {TodayView} from '../../../../src/features/home/line/Today';
import type {DayFacts, DayItem} from '../../../../src/features/home/line/dayThings';
import {at, dayItems, dayStates, morning, today, weekMinutes, zone} from '../../../fixtures/line/day';
import type {DayActions} from '../../../../src/features/home/line/actions';
import {done} from '../../../../src/app/line/doneCard';

const basic: DayFacts = {
  ...dayStates.morning, now:Date.parse(morning), zone, week:weekMinutes,
  subjects:[{name:'Topology',minutes:135},{name:'Analysis',minutes:70}],
};
const complete = (key: string, items: readonly DayItem[]) =>
  items.map(item => item.key === key ? {...item,doneAt:item.doneAt ? undefined : morning} : item);
const afternoon = dayItems.map(item => ['step2','step3','meeting','electricity','project'].includes(item.key) ?
  {...item, doneAt:at('16:58')} : item);
const long = dayItems.map(item => {
  if (item.key === 'step2') return {...item, title:'The tubular neighbourhood theorem, second proof'};
  if (item.key === 'meeting') return {...item, title:'Reading the grant application with the whole review committee'};
  if (item.key === 'seminar') return {...item, title:'Topology seminar: covering spaces and what they are good for'};
  if (item.kind === 'parcel' || item.kind === 'supply') return {...item, kind:'task' as const, due:today};
  return item;
});

function fixture(changes: Partial<DayFacts>): ComponentType {
  return function Example() {
    const go = useNavigate();
    const [facts, set] = useState<DayFacts>({...basic, ...changes});
    const actions: DayActions = {
      go, start: item => go(item.open), retry: () => set(basic),
      keep: () => {
        set({...facts, cards:undefined});
        done({title:'5 cards kept',detail:'The first one comes tomorrow',onUndo:()=>set(facts)});
      },
      tick: item => {
        if (!item.tick) return void go(item.open);
        set({...facts,items:complete(item.key,facts.items)});
        done({title:item.title + ', done',onUndo:()=>set(facts)});
      },
    };
    return <TodayView facts={facts} actions={actions}/>;
  };
}

export const DayOne = fixture({cards:dayStates.cards, update:true});
export const screens = {
  '1': DayOne,
  '2': fixture({items:afternoon, now:Date.parse(dayStates.afternoon.now), current:'review',due:dayStates.afternoon.due}),
  '15': fixture({cards:dayStates.cards}),
  'today-tick': fixture({items:complete('step2',dayItems), current:'review', justDone:{title:'Step 2',at:Date.parse(morning)}}),
  'today-load': fixture({loading:true}),
  'today-wait': fixture({waiting:'calendar'}),
  'today-offline': fixture({offline:dayStates.offline}),
  'today-error': fixture({failed:'calendar'}),
  'today-long': fixture({items:long,exam:{subject:'Differential Geometry and Lie Groups',date:'2026-12-26'}}),
};
