import {describe,expect,it} from 'vitest';
import type {AtlasGraph} from '../../../src/data/types';
import {focusAtlas} from '../../../src/features/atlas/v7/focusedLayout';
import type {LayoutResult} from '../../../src/features/atlas/v7/layout';
import {buildAtlasModel} from '../../../src/features/atlas/v7/model';

const concept=(id:string,subjectId='analysis',parentId?:string):AtlasGraph['concepts'][number]=>({
 id,slug:id,name:id,subjectId,parentId,blurb:null,status:'not_started',pinX:null,pinY:null,checkpointRefs:[],dueCards:0,
});
const graph:AtlasGraph={
 subjects:[{id:'analysis',name:'Analysis',glyph:'∫',hue:'slate',position:0},{id:'topology',name:'Topology',glyph:'τ',hue:'lime',position:1}],
 concepts:[concept('metric'),concept('open'),concept('compactness'),concept('continuity'),
  concept('uniform'),concept('subcover','analysis','compactness'),concept('hausdorff','topology')],
 links:[
  {fromId:'metric',toId:'open',kind:'prereq'},
  {fromId:'open',toId:'compactness',kind:'prereq'},
  {fromId:'compactness',toId:'continuity',kind:'prereq'},
  {fromId:'continuity',toId:'uniform',kind:'prereq'},
  {fromId:'hausdorff',toId:'compactness',kind:'prereq'},
 ],
};
const original:LayoutResult={
 key:'fixture',x:[6,12,18,24,30,36,400],y:[10,20,30,40,50,60,400],centres:[[18,30],[400,400]],
 bounds:{minX:6,maxX:400,minY:10,maxY:400},
};

describe('focused Atlas neighbourhood',()=>{
 it('places prerequisites above and dependents below the focus, with its supporting concept beside it',()=>{
  const model=buildAtlasModel(graph);
  const focus=focusAtlas(model,original,2)!;
  const ys=focus.layout.y;
  expect([...focus.members].sort()).toEqual([0,1,2,3,4,5]);
  expect(focus.supports).toEqual([5]);
  expect(ys[0]).toBeLessThan(ys[1]);
  expect(ys[1]).toBeLessThan(ys[2]);
  expect(ys[2]).toBeLessThan(ys[3]);
  expect(ys[3]).toBeLessThan(ys[4]);
  expect(focus.layout.x[5]).toBeGreaterThan(focus.layout.x[2]);
  expect(focus.layout.x[6]).toBe(original.x[6]);
  expect(original.y).toEqual([10,20,30,40,50,60,400]);
 });

 it('keeps the original map when a member has a manually pinned position',()=>{
  const pinned=buildAtlasModel({...graph,concepts:graph.concepts.map((entry,index)=>index===0?{...entry,pinX:12,pinY:24}:entry)});
  expect(focusAtlas(pinned,original,2)).toBeNull();
 });
});
