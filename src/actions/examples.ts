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

export type ExampleGroup={title:string;lines:string[]};
export const exampleGroups:ExampleGroup[]=[
  {title:'Money',lines:['chai 40 cash','arjun owes 400','bank has 22,720']},
  {title:'Time',lines:['25 min on compactness','seminar moved to 8','dentist friday at 4']},
  {title:'Things to do',lines:['buy graph paper friday','every sunday, call home','move the late ones']},
  {title:'Learning',lines:['quiz me on limits','teach me coverings','topology exam on 12 jan']},
  {title:'Web',lines:['kettle under 1500','google path lifting','topology.example']},
  {title:'Lemma',lines:['quiet till 6','bigger text','undo that','/life/money']},
  {title:'Several at once',lines:['seminar to 9, tell Arjun, compactness at 7']},
];

/** Only advertise readings that are available with the names this owner has. */
export function supportedExamples(input:ReadInput):ExampleGroup[]{
  const money=input.known.money?.enabled&&!input.known.money.locked;
  return exampleGroups.flatMap(group=>{
    if(group.title==='Money'&&!money)return [];
    const several=group.title==='Several at once';
    const supported=(line:string)=>{
      if(!money&&line==='/life/money')return false;
      const found=read(line,input);
      return !found.rest.trim()&&found.parts.length>=(several?2:1)&&
        found.parts.every(part=>part.sure>=CONFIDENT&&!part.asks.length);
    };
    const lines=group.lines.filter(supported);
    if(!lines.length){
      const alternatives:Record<string,string[]>={
        Time:['25 min','how much did I study?'],Learning:['review'],Web:['google path lifting'],
        'Several at once':['note find the proof, buy graph paper friday'],
      };
      lines.push(...(alternatives[group.title]??[]).filter(supported));
    }
    return lines.length?[{title:group.title,lines}]:[];
  });
}

/** A word row fills in the word only. Its example is never run by a tap. */
export const slashExamples:Readonly<Record<string,string>>={
  task:'/task buy graph paper Friday',
  note:'/note a proof with fewer words',
  timer:'/timer 25',
  log:'/log chai 40 cash',
  review:'/review 10',
  read:'/read Topology',
  settings:'/settings reminders',
  research:'/research history of knot tables',
};
export const slashWords=Object.keys(slashExamples);
