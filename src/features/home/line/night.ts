import {useEffect, useState} from 'react';
import {clock, shortName} from '../../../ui/line/words';
import {localMinute} from '../v7/todayModel';
import type {DayFacts} from './dayThings';

export function dayColour(now: number, zone: string) {
  const minute = localMinute(new Date(now),zone);
  return minute < 240 || minute >= 1200 ? 'night' : minute < 720 ? 'lotus' : 'marigold-field';
}

/** An open page never repaints the sky under the reader's eyes. */
export function useDayColour(now: number, zone: string) {
  const [snapshot, set] = useState({now,zone});
  useEffect(() => {
    const update = () => {
      if (document.visibilityState === 'visible') set({now:Date.now(),zone});
    };
    document.addEventListener('visibilitychange',update);
    window.addEventListener('pageshow',update);
    return () => {
      document.removeEventListener('visibilitychange',update);
      window.removeEventListener('pageshow',update);
    };
  },[zone]);
  useEffect(() => {
    if (zone !== snapshot.zone) set({now,zone});
  }, [now,zone,snapshot.zone]);
  return dayColour(snapshot.now, snapshot.zone);
}

export function tomorrowWords(facts: DayFacts) {
  const tomorrow = facts.tomorrow ?? [];
  const first = tomorrow.find(item => item.kind === 'block') ?? tomorrow.find(item => item.kind === 'task');
  if (!first) return 'Nothing is planned for tomorrow.';
  const title = first.kind === 'block' ? shortName(first.title) : first.title;
  return 'Tomorrow opens with ' + title[0].toLowerCase() + title.slice(1) +
    (first.at ? ' at ' + clock(first.at,{...facts,in:'sentence'}) : '') + '.';
}

export function timerProgress(timer: NonNullable<DayFacts['timer']>) {
  if (!timer.minutes) return;
  const perLoop = timer.minutes > 40 ? 5 : 1, total = Math.ceil(timer.minutes / perLoop);
  const part = Math.min(1, Math.max(0, 1 - timer.seconds / (timer.minutes * 60)));
  return {total, part, done:Math.floor(part * total)};
}

export type DayConflict = {
  key: string;
  field: 'clock' | 'title' | 'minutes' | 'due';
  here: string;
  there: string;
  device?: string;
  retry: () => Promise<void>;
};

export function conflictWords(conflict: DayConflict, title: string, facts: DayFacts) {
  if (conflict.here === conflict.there) return;
  const name = shortName(title).toLowerCase();
  const heading = {clock:'When is the ' + name + '?',title:'What is it called?', minutes:'How long is it?', due:'When is it due?'};
  const value = (text: string) => conflict.field === 'clock' ? clock(text,facts) : text;
  return {title:heading[conflict.field],
    sub:'You moved it here and on ' + (conflict.device ? 'the ' + conflict.device : 'another device') + '.',
    here:value(conflict.here) + ', here', there:value(conflict.there) + ', ' + (conflict.device ?? 'there')};
}
