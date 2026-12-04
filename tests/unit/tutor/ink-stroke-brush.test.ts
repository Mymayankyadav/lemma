import {expect, test} from 'vitest';
import {initializePadInk,replacePadStrokes,undoPadInk,withPadStrokeBrush} from '../../../src/ui/v7/ink/ink';
import {eraseStrokesPartial} from '../../../src/ui/v7/ink/pixelEraser';

test('stroke brushes survive serialization, eraser splits and undo alongside older XY-only strokes',()=>{
  const legacy=[{x:20,y:30},{x:120,y:30}];
  const accent=withPadStrokeBrush([{x:20,y:65},{x:120,y:65}],{accent:true,width:7});
  const saved=initializePadInk(JSON.parse(JSON.stringify([legacy,accent])))!;
  expect(saved.strokes).toEqual([legacy,accent]);

  const cut=eraseStrokesPartial(saved.strokes,{x:70,y:65},{x:70,y:65},10);
  expect(cut).toHaveLength(3);
  expect(cut[0]).toBe(saved.strokes[0]);
  expect(cut.slice(1).map(stroke=>stroke[0].brush)).toEqual([{accent:true,width:7},{accent:true,width:7}]);
  expect(undoPadInk(replacePadStrokes(saved,cut)).strokes).toBe(saved.strokes);
});
