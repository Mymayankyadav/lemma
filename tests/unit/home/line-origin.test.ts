import {expect,it} from 'vitest';
import {originWords} from '../../../src/features/home/line/origin';

const created_at='2026-12-21T04:10:00Z',now=Date.parse('2026-12-23T10:00:00Z');
const owner={source:'app',tool:'task_command',created_at};
it.each([
  [owner,'You wrote it on Monday, 4:10'],
  [{...owner,messageId:'m'},'A mail on Monday, 4:10'],
  [{...owner,lineId:'line',created_at:'2026-12-23T09:04:00Z'},'A line you wrote today, 9:04'],
  [{...owner,source:'claude'},'Claude suggested it on Monday'],
  [{...owner,tool:'task_series_scheduler',weekly:true},'It repeats every week'],
  [{...owner,tool:'course_import'},'From the course page, on Monday'],
] as const)('names the original event %#',(action,text)=>{
  expect(originWords(action,now,'UTC')?.text).toBe(text);
});
it('omits unknown, missing and invalid sources, and only opens known references',()=>{
  expect(originWords(null,now,'UTC')).toBeUndefined();
  expect(originWords({...owner,source:'unknown'},now,'UTC')).toBeUndefined();
  expect(originWords({...owner,created_at:'invalid'},now,'UTC')).toBeUndefined();
  expect(originWords(owner,now,'UTC')?.href).toBeUndefined();
  expect(originWords({...owner,messageId:'a&b'},now,'UTC')?.href).toBe('/life/mail?message=a%26b');
});
