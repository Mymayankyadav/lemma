import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {drawShareCard,SHARE_H,SHARE_W,type ShareCard} from '../../../src/ui/v7/shareImage';

beforeEach(()=>vi.stubGlobal('Path2D',class {}));
afterEach(()=>{vi.unstubAllGlobals();history.replaceState(null,'','/');});

const cards:ShareCard[]=[
  {kind:'brand'},
  {kind:'day',date:'9 November',figure:'3',line:'proofs completed',aim:'Study topology'},
  {kind:'path',title:'Topology',subject:'Analysis',done:4,total:4,date:'9 November'},
  {kind:'week',minutes:120,reviews:8,demonstrated:3,days:[10,20,0,30,15,25,20],range:'3–9 November'},
];

function recordingCanvas(){
  const lines:number[][]=[],words:string[]=[],fills:number[][]=[];
  let point=[0,0],path:number[][]=[];
  const context={
    beginPath(){path=[];},moveTo(x:number,y:number){point=[x,y];},
    lineTo(x:number,y:number){path.push([...point,x,y]);point=[x,y];},stroke(){lines.push(...path);},
    fillRect(...rect:number[]){fills.push(rect);},fillText(text:string){words.push(text);},
    measureText(text:string){return {width:text.length*20};},
    arc(){},save(){},restore(){},translate(){},scale(){},fill(){},
  } as unknown as CanvasRenderingContext2D;
  return {context,lines,words,fills};
}

describe.each(cards)('v8 $kind share card',card=>{
  it.each([true,false])('draws a complete card with the requested v8 appearance: %s',v8=>{
    history.replaceState(null,'',`/?flags=${v8?'':'-'}v8Look`);
    const {context,lines,words,fills}=recordingCanvas();
    drawShareCard(context,card);
    const pageRules=lines.filter(([x1,y1,x2,y2])=>(y1===0&&y2===SHARE_H)||(x1===0&&x2===SHARE_W));
    if(v8)expect(pageRules).toEqual([]);
    else expect(pageRules).toHaveLength(60);
    expect(fills[0]).toEqual([0,0,SHARE_W,SHARE_H]);
    expect(words.length).toBeGreaterThanOrEqual(4);
    expect(words.some(word=>word.includes('Lemma')||word==='LEMMA')).toBe(true);
  });
});
