import type {ReadInput} from './types';
import {CONFIDENT,read} from './read';

/** No saved utterances or private names are used as suggestions. Names must be present on this device. */
export function examples(input: ReadInput): string[] {
  const paths = input.known.paths ?? [];
  const path = paths.find(p => p.steps?.some(s => s.now)) ?? paths[0];
  const step = path?.steps?.find(s => s.now) ?? path?.steps?.[0];
  const title = (step?.title ?? path?.title)?.toLowerCase();
  const focus = title ? '25 min on '+title : '25 min';
  const cash = input.known.accounts?.some(row => row.kind==='cash' && row.label.toLowerCase()==='cash');
  const spend = input.known.money?.enabled && !input.known.money.locked && cash ? 'chai 40 cash' : null;
  const study = 'how much did I study?';
  const free = 'kettle under 1500';
  const quiet = 'quiet till 6';
  const task = 'buy graph paper Friday';
  const note = 'note a proof with fewer words';
  const block = 'dentist Friday at 4';
  const find = 'find comb space';
  const candidates = /^\/(study|p|review|projects)\b/.test(input.page)
    ? [focus,title && 'quiz me on '+title,study,'review',find,note,quiet]
    : /^\/(life|money)\b/.test(input.page) ? [spend,quiet,free,task,note,block,find]
    : input.page.startsWith('/calendar') ? [block,task,focus,quiet,'seminar Monday at 4',note,study]
    : input.page.startsWith('/tasks') ? [task,'remind me to call the library before six',focus,note,block,quiet,study]
    : [spend ?? task,focus,study,'25 min',quiet,free,note,find];
  return [...new Set(candidates)].filter((line): line is string => {
    if (!line) return false;
    const reading = read(line,input);
    if ((line===study || line===free) && reading.kind==='find') return true;
    const part = reading.parts[0];
    return !!part && part.sure >= CONFIDENT && !part.asks.length && !part.choices.length;
  });
}
