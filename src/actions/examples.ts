import type {ReadInput} from './types';
import {read} from './read';

/** A suggestion must resolve against the names on this device before it is shown. */
export function examples(input: ReadInput): string[] {
  const path = input.known.paths?.[0], task = input.known.tasks?.[0], block = input.known.blocks?.[0];
  const lines = [path && 'open '+path.title, task && task.title+' done', block && 'move '+block.title+' to tomorrow',
    'buy graph paper Friday','dentist Friday at 4','note a proof with fewer words','find comb space'];
  return lines.filter((line): line is string => {
    if (!line) return false;
    const part = read(line,input).parts[0];
    return !!part && !part.asks.length && !part.choices.length;
  });
}
