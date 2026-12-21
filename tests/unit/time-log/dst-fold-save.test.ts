import {expect,it} from 'vitest';
import {intervalRows,intervalsFromRows} from '../../../src/features/time-log/interval-editor';

const zone='America/New_York';
it.each([
  ['2026-11-01T06:10:00.000Z','2026-11-01T07:10:00.000Z'],
  ['2026-11-01T05:50:00.000Z','2026-11-01T06:10:00.000Z'],
])('preserves the exact focus interval starting at %s when saving a reflection', (start,end)=>{
  const original=[{kind:'focus' as const,start,end}];
  const rows=intervalRows(original,zone);
  expect(intervalsFromRows(rows,zone)).toEqual({intervals:original,errors:[null]});
});
it('re-resolves an edited endpoint and retains the other endpoint in the repeated hour',()=>{
  const [row]=intervalRows([{kind:'focus',start:'2026-11-01T05:05:00.000Z',end:'2026-11-01T06:25:00.000Z'}],zone);
  const changed={...row,startTime:'00:50'};
  expect(intervalsFromRows([changed],zone).intervals).toEqual([
    {kind:'focus',start:'2026-11-01T04:50:00.000Z',end:'2026-11-01T06:25:00.000Z'},
  ]);
});
