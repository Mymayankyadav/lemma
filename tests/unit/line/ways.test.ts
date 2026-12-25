import {describe,expect,it} from 'vitest';
import {findWays,inside,ownPaths,pathPart,stepInto} from '../../../src/app/line/ways';
import fixture from '../../fixtures/line/ways.test.json';

describe('The web and phone place matcher',()=>{
  for(const sample of fixture.cases)it('reads '+JSON.stringify(sample.line),()=>{
    const found=findWays(fixture.table,sample.line,fixture.words);
    if(sample.way===false){
      expect(found).toBeNull();
      return;
    }
    expect(found).not.toBeNull();
    expect(found?.rows.map(row=>row.path)).toEqual(sample.rows);
    expect(found?.best?.path??null).toBe(sample.best);
    expect(found?.opens?.path??null).toBe(sample.opens);
    expect(found?.runs).toBe(sample.runs??null);
    expect(found?.words).toEqual(sample.words);
  });
  for(const [name,part] of fixture.names)it('names '+JSON.stringify(name),()=>{
    expect(pathPart(name)).toBe(part);
  });
  it('keeps every address distinct for three subjects named Topology',()=>{
    const same=fixture.twice.map((_,index)=>({path:'/tutor/topology',name:'Topology',sign:'layers',to:'/p/'+index}));
    const table=ownPaths(same);
    expect(table.map(row=>row.path)).toEqual(fixture.twice);
    expect(table.map(row=>row.to)).toEqual(same.map(row=>row.to));
    expect(findWays(table,fixture.twice[1])?.opens?.to).toBe('/p/1');
  });
  it('keeps the arrow one level below the current path',()=>{
    for(const row of fixture.table){
      const children=inside(fixture.table,row.path);
      expect(findWays(fixture.table,stepInto(row))?.rows).toEqual(children);
    }
  });
});
