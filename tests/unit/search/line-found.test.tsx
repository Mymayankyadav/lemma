import {renderToStaticMarkup} from 'react-dom/server';
import {expect,it,vi} from 'vitest';
import {read} from '../../../src/actions/read';
import {areaOf,choices,mergeRows,results,type FoundModel,type Row} from '../../../src/features/search/line/rows';
import {Found} from '../../../src/features/search/line/Found';
import {Sum,copyNumber} from '../../../src/features/search/line/Sum';
import {parseSearchAnswer} from '../../../src/features/search/answers';
import type {SearchRow} from '../../../src/features/search/types';
import {known} from '../actions/lines';

const input={page:'/',clock:'2026-12-23T04:11:00Z',zone:'Asia/Kolkata',source:'typed',known} as const;
const top:Row={id:'first',icon:'layers',button:'Open',title:'Compactness',detail:'Real Analysis, step 3 of 4',step:{at:3,total:4}};
const model:FoundModel={query:'compact',scope:'all',hits:[top],assistant:'Claude',web:true};
function item(id:string,extra:Partial<SearchRow>={}):SearchRow {
  return {id,title:id,group:'Lemma',score:1,action:{type:'navigate',to:'/review'},...extra};
}
function markup(data:Partial<FoundModel>) {
  return renderToStaticMarkup(<Found model={{...model,...data}} pulled={false} pick={vi.fn()} filter={vi.fn()}/>);
}
it('separates a web question from a spend and a task',() => {
  const query='kettle under 1500';
  expect(read(query,input).parts).toEqual([]);
  expect(choices({...model,query,hits:[]},false).best?.button).toBe('Search');
  expect(choices(model,false).best?.button).toBe('Open');
});
it('groups due cards and retains earlier rows when another provider replies',() => {
  const cards = results([2,3,4].map(n => item('lemma:card:'+n,{trailing:n+' due'})),'study');
  expect(cards).toHaveLength(1);
  expect(cards[0]).toMatchObject({title:'Cards that mention it',end:'9 due'});
  const book=results([item('lemma:book:a',{subtitle:'Book · page 36'})],'study')[0];
  expect(book.end).toBe('p. 36');
  expect(mergeRows([top,book],[...cards,book,top])).toEqual([top,book,...cards]);
});
it('shows provider errors and offers no assistant or web action for private results',() => {
  expect(markup({loading:true})).toContain('Still looking in your books');
  expect(markup({failed:true})).toContain('Your books didn’t answer');
  expect(markup({hits:[],query:'kettel'})).toContain('Nothing here is called “kettel”.');
  expect(markup({assistant:undefined})).not.toContain('Ask Claude');
  expect(markup({privateMoney:true,hits:[],query:'private account'})).not.toMatch(/Search the web|Claude|private account|note/);
});
it('keeps the same words in two scopes and preserves masked amounts',() => {
  expect(areaOf('money chai')).toEqual({scope:'money',query:'chai'});
  expect(areaOf('study chai')).toEqual({scope:'study',query:'chai'});
  const rows=[item('money:entry:1',{group:'Money',title:'••••'}),item('lemma:note:2')];
  expect(results(rows,'money').map(row=>row.title)).toEqual(['••••']);
  expect(results(rows,'study').map(row=>row.title)).toEqual(['lemma:note:2']);
});
it('copies just the number and uses the current answer parser',() => {
  const answer=parseSearchAnswer('12% of 2400')!;
  expect(copyNumber(answer)).toBe('288');
  expect(copyNumber(parseSearchAnswer('5 km in miles')!)).toMatch(/^3\.[0-9]+$/);
  expect(renderToStaticMarkup(<Sum query="12% of 2400" answer={answer} write={vi.fn()}/>)).toContain('12% of 2,400');
});
it('recognises the existing eight slash words while leaving a slash alone',() => {
  const lines=['/task','/note','/timer 25','/log ₹250 lunch','/review','/read','/settings','/research'];
  expect(lines.map(line=>read(line,input).parts[0]?.action)).toEqual(['taskAdd','note','timerStart','spend','review','open','open','open']);
  expect(read('/log',input).parts[0]).toMatchObject({action:'spend',asks:['amount']});
  expect(read('/',input).parts).toEqual([]);
});
