import type {ReadInput} from './types';
import {minuteOfDay,readLength,readTime,wall} from './words';

type Clock = Pick<ReadInput,'clock'|'zone'>;

/** Only a complete request changes today's limit. Zero is reserved for an
 * explicit rest day. A lone duration always belongs to focus. */
export function readTodayLimit(line:string,input:Clock):number|null {
  const text=line.trim().replace(/[.!]$/,'').trim().toLowerCase().replace(/\s+/g,' ');
  const request=text.replace(/^please,? /,'').replace(/,? please$/,'');
  if (/^(?:take today off|take the day off today|make today a rest day|(?:mark|set) today as a rest day)$/.test(request)) return 0;
  if (/^aaj (?:rest day (?:rakho|karo)|chhutti (?:lo|rakho))$/.test(request)) return 0;
  const limit=/^i (?:only )?have (.+?)(?: today)?$/.exec(request) ?? /^(.+?) is all$/.exec(request);
  if (limit) {
    const span=readLength(limit[1]);
    return span && span.start===0 && span.end===limit[1].length && span.value<=1440 ? span.value : null;
  }
  if (!request.startsWith('until ')) return null;
  const at=request.slice(6).trim();
  const {time}=wall(input.clock,input.zone);
  const stop=readTime(at,time,undefined,true);
  if (!stop || stop.start!==0 || stop.end!==at.length) return null;
  const minutes=minuteOfDay(stop.value)-minuteOfDay(time);
  return minutes>0 ? minutes : null;
}
