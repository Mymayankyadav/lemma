import {debtWords,balanceWords} from '../../../actions/accounts';
import {undoLastWords} from '../../../actions/undoLast';
import {textSizeWords,dayNightWords} from '../../../actions/deviceLook';
import {taskEveryWords} from '../../../actions/taskEvery';
import {tasksLateWords} from '../../../actions/tasksLate';
import {actions,type Part,type Reading} from '../../../actions';
import {reminderTime} from '../../../actions/tasks';
import {read} from '../../../actions/read';
import {pathPlace} from '../../../actions/open';
import {briefLengthTitle} from '../../../actions/morning';
import {limitTitle} from '../../../actions/today';
import {mayEnter} from '../../../actions/run';
import type {Choice,KnownBlock,Mark,PathValue,PlaceValue,ReadInput} from '../../../actions/types';
import {addDays,first,joined} from '../../../actions/words';
import type {Entry} from '../../../data/money/contract';
import {clock,dateOf,day,length,number} from '../../../ui/line/words';
import {instantInZone} from '../../calendar/block-sheet/blockTime';
import {hiddenAmount,moneyText} from '../../money/format';
import {findFreeTime,type PlannerAvailability} from '../../planner/model';
import {SNAPSHOT_ROW_LIMIT} from '../moneyProvider';

type LocalEntry = Pick<Entry,'id'|'status'|'kind'|'merchantText'|'amountMinor'|'valueOn'|'reversesEntryId'>;
export type PreviewInput = ReadInput & {
  ledger?: {mode:'live'|'demo';entries:readonly LocalEntry[]};
  timerSeconds?: number;
  historyError?: boolean;
  blurred?: boolean;
  clock24h?: boolean;
  progress?: Readonly<Record<string,{at:number;total:number;detail?:string}>>;
};
export interface Chip {field:string;label:string;missing?:boolean}
export interface PartWords {
  tone:'lotus'|'leaf'|'mint'|'brick'|'marigold-pale'|'hibiscus-pale'|'tint'|'neel';
  title:string;
  detail?:string;
  button:string;
  chips?:Chip[];
  amount?:string;
  until?:string;
  cardDetail?:string;
  warning?:string;
  disabled?:boolean;
}

/** The List page supplies a missing day. An explicit day, including an inferred
 * next morning for an elapsed time, takes precedence. Keep the typed line intact. */
export function readForBar(line:string,input:ReadInput):Reading {
  const reading = read(line,input);
  if(input.page.split('?')[0]==='/more/notebook'&&reading.kind==='find'&&!reading.parts.length&&!reading.offers.length&&
    line.trim()&&!/^find in notes:/i.test(line.trimStart())) {
    const text=line.trim(),start=line.indexOf(text);
    return {...reading,kind:'steps',rest:'',parts:[{action:'thought',values:{text},sure:1,
      start,end:start+text.length,marks:[],assumed:[],choices:[],asks:[]}]};
  }
  if (input.page.split('?')[0]!=='/' || new URLSearchParams(input.page.split('?')[1]).get('view')!=='list') return reading;
  const today = dateOf(input.clock,input.zone);
  return {...reading,parts:reading.parts.map(part => {
    if (part.action!=='taskAdd' || part.values.date) return part;
    return {...part,values:{...part.values,date:today},assumed:[...part.assumed,'date']};
  })};
}

function cash(value:number) {
  return moneyText(value,{detail:value%100!==0});
}
const fold = (value:string) => value.normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ');

/** Never fetch money to produce a preview. A partial month is not a total.
 * Reversing a charge cancels it, while a posted refund reduces the amount. */
export function monthWords(part:Part<'spend'>,input:PreviewInput) {
  const {ledger,known:{money}} = input;
  const {what,amount,date} = part.values;
  if (!ledger || !money?.enabled || money.locked || money.hidden || !what || !amount || !date) return;
  const month = dateOf(input.clock,input.zone).slice(0,7);
  if (!date.startsWith(month)) return;
  const {entries} = ledger;
  if (ledger.mode==='live' && entries.length>=SNAPSHOT_ROW_LIMIT && !entries.some(e=>e.valueOn<month+'-01')) return;
  const cancelled = new Set(entries.filter(e => e.kind==='reversal' && e.status==='posted').map(e=>e.reversesEntryId));
  const name=fold(what);
  let count=0,total=amount;
  for (const row of entries) {
    if (!row.valueOn.startsWith(month) || row.status!=='posted' || cancelled.has(row.id) ||
        (row.kind!=='expense' && row.kind!=='income') || fold(row.merchantText)!==name) continue;
    if (row.kind==='expense') count++;
    total-=row.amountMinor;
  }
  if (!Number.isSafeInteger(total)) return;
  return {detail:count ? cash(total)+' on '+what+' this month' : 'the first this month',
    cardDetail:cash(total)+' this month'};
}

function minutesText(seconds:number) {
  const total=Math.max(0,Math.ceil(seconds));
  return Math.floor(total/60)+':'+String(total%60).padStart(2,'0');
}

function overlap(blocks:readonly KnownBlock[],startsAt:string,minutes:number,except?:string) {
  const from=Date.parse(startsAt),to=from+minutes*60_000;
  for (const block of blocks) {
    if (block.id===except || ('status' in block && block.status==='cancelled')) continue;
    const duration=Math.min(to,Date.parse(block.endsAt))-Math.max(from,Date.parse(block.startsAt));
    if (duration>0) return 'It overlaps '+block.title+' by '+length(Math.ceil(duration/60_000),{in:'sentence'})+'.';
  }
}

const when = (input:PreviewInput,t:string | number,alone=false) =>
  clock(t,{in:alone?'alone':'list',zone:input.zone,clock24h:input.clock24h,now:input.clock});
const labelDay = (input:ReadInput,t?:string|null) => t ? day(t,input.clock,input.zone) : '';
const shortDay = (input:ReadInput,t?:string|null) => {
  const label=first(labelDay(input,t));
  return /day$/.test(label) && !['Today','Yesterday'].includes(label) ? label.slice(0,3) : label;
};

function localTime(input:PreviewInput,date?:string|null,time?:string|null) {
  if (!time || !date) return;
  const instant=instantInZone(date+'T'+time,input.zone);
  if (!instant) return;
  const elapsed=Date.parse(instant)-new Date(input.clock).getTime();
  return {instant,text:when(input,instant,elapsed<0 || elapsed>=12*60*60_000)};
}

export function describePart(part:Part,input:PreviewInput,compact=false):PartWords {
  const {money}=input.known;
  if (actions[part.action].area==='money' && (!money?.enabled || money.locked)) {
    return {tone:'tint',title:'Money is locked',button:'Unlock'};
  }
  switch (part.action) {
    case 'balance':
      return {tone:'lotus',...balanceWords(part.values,money?.hidden)};
    case 'owes':
      return {tone:'lotus',title:debtWords(part.values,money?.hidden),button:'Log it',
        detail:part.values.account?.label??(part.values.kind==='receivable'?'Owed to me':'I owe')};
    case 'spend':
    case 'income': {
      const {what,amount,account,date}=part.values;
      const income=part.action==='income';
      const total=income ? undefined : monthWords(part,input);
      const value=money?.hidden ? hiddenAmount : amount ? cash(amount) : 'How much?';
      const title=value+(income && amount ? ' in':'');
      const chips:Chip[]=[
        ...(what ? [{field:'what',label:first(what)}] : []),
        {field:'account',label:account?.label || 'From where?',missing:!account},
        {field:'date',label:first(labelDay(input,date))},
      ];
      return {tone:income?'mint':'lotus',title,button:'Log it',chips,
        detail:compact ? joined(first(what||''),account?.label.toLowerCase(),labelDay(input,date)) : total?.detail,
        cardDetail:total?.cardDetail,disabled:!amount || !account};
    }
    case 'billPaid': {
      const bill=part.values.bill;
      return {tone:'lotus',title:money?.hidden ? hiddenAmount : moneyText(bill?.amountMinor),
        detail:bill && bill.label+', paid today',button:'Mark paid'};
    }
    case 'buy':
      return {tone:'mint',title:part.values.supply?.label ?? '',button:'Add it'};
    case 'timerStart':
    case 'timeStudied': {
      const {minutes,path,date,timer}=part.values;
      const name=path?.step?.title ?? path?.title ?? 'Focus';
      if (!minutes || minutes<1 || minutes>480) return {
        tone:'brick',title:'Up to 8 hours at a time.',button:part.action==='timerStart'?'Start':'Log it',disabled:true,
      };
      if (part.action==='timeStudied') return {
        tone:'brick',title:length(minutes),detail:joined(name,labelDay(input,date)),button:'Log it',
      };
      if (timer) return {tone:'brick',title:joined(timer.title+' is '+timer.status,
        input.timerSeconds==null ? '' : length(Math.ceil(input.timerSeconds/60))+' left'),button:'Start this instead'};
      const amount=minutesText(minutes*60);
      if (compact) return {tone:'brick',title:amount,detail:name+', starts now',button:'Start'};
      const step=path?.step && input.progress?.[path.slug+'/'+path.step.code];
      const progress=step && joined('Step '+step.at+' of '+step.total,step.detail);
      return {tone:'brick',title:name,detail:progress || (path?.step ? path.title : path ? undefined : 'Without a topic'),
        amount,until:'ends at '+when(input,new Date(input.clock).getTime()+minutes*60_000),button:'Start'};
    }
    case 'timerPause':
    case 'timerResume':
    case 'timerStop':
      return {tone:'brick',title:input.timerSeconds==null ? '' : minutesText(input.timerSeconds),
        detail:part.values.timer?.title,button:part.action==='timerPause'?'Pause':part.action==='timerResume'?'Go on':'Stop'};
    case 'morningLength':
      return {tone:'tint',title:briefLengthTitle(!!part.values.short),button:'Set it'};
    case 'todayAim':
      return {tone:'tint',title:'For today: '+part.values.text,button:'Set it',
        ...(part.asks.length ? {disabled:true,warning:'Choose an aim of up to 200 letters.'} : {})};
    case 'todayLimit':
      return {tone:'tint',title:part.values.minutes ? limitTitle(part.values.minutes) : 'How long?',button:'Set it'};
    case 'takeTodayOff':
      return {tone:'leaf',title:'Take today off',button:'Take today off'};
    case 'quietUntil': {
      const until=part.values.until;
      const span=until ? Date.parse(until)-new Date(input.clock).getTime() : NaN;
      if (!(span>0 && span<=7*86_400_000)) return {tone:'tint',title:'Up to seven days at a time.',button:'Be quiet',disabled:true};
      return {tone:'tint',title:'Quiet until '+when(input,until!),detail:'Lemma’s own notices wait. Your other apps go on.',button:'Be quiet'};
    }
    case 'undoLast':
      if(input.historyError)return {tone:'brick',title:'Could not check your last change.',button:'Undo',disabled:true};
      return {tone:'tint',...undoLastWords(part.values,input)};
    case 'textSize':
      return {tone:'tint',...textSizeWords(part.values,input)};
    case 'dayNight':
      return {tone:'tint',...dayNightWords(part.values,input)};
    case 'taskEvery':
      return {tone:'mint',...taskEveryWords(part.values,input),disabled:!!part.values.at};
    case 'tasksLate':
      return {tone:'mint',...tasksLateWords(part.values,input)};
    case 'taskAdd': {
      const {date,time,title,minutes}=part.values;
      const at=localTime(input,date,time);
      const name=title ?? '';
      return {tone:'mint',title:at?.text || (date ? shortDay(input,date) : name),
        detail:joined(date && name,at&&part.values.remind&&part.values.beforeTime?
          'reminder at '+when(input,reminderTime(at.instant,part.values)):time && labelDay(input,date),minutes && length(minutes)),
        button:'Add it',disabled:!!time && !at};
    }
    case 'taskDone':
      return {tone:'mint',title:joined(part.values.task?.title,'done'),button:'Mark done'};
    case 'taskMove': {
      const {date,time,task}=part.values;
      const at=localTime(input,date,time);
      return {tone:'mint',title:at?.text || shortDay(input,date),
        detail:joined(task?.title,task?.due && 'it was '+labelDay(input,task.due)),button:'Move it',disabled:!!time && !at};
    }
    case 'blockAdd':
    case 'blockMove': {
      const {date,time}=part.values;
      const at=localTime(input,date,time);
      const block=part.action==='blockMove' ? part.values.block : undefined;
      const minutes=part.action==='blockAdd' ? part.values.minutes :
        block && (Date.parse(block.endsAt)-Date.parse(block.startsAt))/60_000;
      const detail=part.action==='blockAdd' ? joined(part.values.title,labelDay(input,date),minutes && length(minutes)) :
        joined(block?.title,block && 'it was at '+when(input,block.startsAt));
      return {tone:'marigold-pale',title:at?.text ?? '',detail,
        warning:at && minutes ? overlap(input.known.blocks ?? [],at.instant,minutes,block?.id) : undefined,
        button:part.action==='blockAdd'?'Add it':'Move it',disabled:!at};
    }
    case 'deadlineAdd': {
      const {date,title}=part.values;
      const days=date ? (Date.parse(date)-Date.parse(dateOf(input.clock,input.zone)))/86_400_000 : 0;
      const detail=days>1 ? 'in '+days+' days' : labelDay(input,date);
      const stamp=date ? new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',day:'numeric',month:'short'}).format(new Date(date)) : '';
      return {tone:'marigold-pale',title:stamp,detail:joined(title,detail),button:'Add it'};
    }
    case 'note':
    case 'thought':
      return {tone:'tint',title:part.values.text ?? '',button:'Keep it'};
    case 'taskRemove':
    case 'blockRemove':
      return {tone:'hibiscus-pale',title:(part.action==='taskRemove'?part.values.task:part.values.block)?.title ?? '',
        detail:actions[part.action].undo==='tested' ? 'You can undo it.' : 'This can’t be undone.',button:'Delete'};
    case 'open':
      return {tone:'neel',title:part.values.title ?? '',detail:part.values.path?.title,button:'Open'};
    case 'quietMinute':
    case 'quiz':
    case 'review':
    case 'teach': {
      const path=part.action!=='quietMinute' ? part.values.path : null;
      return {tone:'neel',title:path?.step?.title ?? path?.title ?? actions[part.action].name,
        detail:path?.step ? path.title : undefined,button:part.action==='review'?'Start':'Open'};
    }
    case 'openAddress': return {tone:'neel',title:part.values.host ?? '',button:'Go'};
    case 'studyTime':
    case 'spent':
    case 'freeTime': return {tone:'tint',title:part.values.question?.query??'',button:'Show'};
    case 'sum': return {tone:'tint',title:part.values.answer?.title ?? '',detail:part.values.answer?.subtitle,button:'Copy'};
    case 'searchWeb':
    case 'searchLemma': return {tone:'tint',title:part.values.query ?? '',button:'Search'};
  }
}

const markNames:Record<string,string>={
  amount:'Amount',what:'What',date:'Day',minutes:'Length',path:'Name',time:'Time',account:'Account',
};
export interface ChangeMark extends Mark {index:number;label:string}

export function preview(reading:Reading,input:PreviewInput,omitted:ReadonlySet<number>=new Set()) {
  const compact=reading.parts.length>1;
  const rows=reading.parts.map((part,index)=>{
    const words=describePart(part,input,compact);
    if(part.action==='taskEvery'&&part.values.at)words.title=reading.line.slice(part.start,part.end);
    return {part,index,omitted:omitted.has(index),...words};
  });
  const active=rows.filter(row=>!row.omitted);
  const parts=active.map(row=>row.part);
  const marks:ChangeMark[]=active.flatMap(({part,index})=>part.marks.map(mark=>{
    const name=markNames[mark.field] ?? first(mark.field);
    return {...mark,index,label:name+', '+reading.line.slice(mark.start,mark.end)+', change'};
  }));
  const money=input.known.money;
  const locked=(!money?.enabled || money.locked) && active.some(({part})=>actions[part.action].area==='money'||
    part.action==='undoLast'&&part.values.change?.money);
  const count=active.length;
  const button=locked?'Unlock':count===1 ? active[0].button : count===2 ? 'Do both' :
    count===0 ? 'Do it' : 'Do all '+number(count,{in:'sentence'});
  const disabled=!count || !locked && active.some(row=>row.disabled || row.part.asks.length>0 && !row.part.choices.length);
  const selected={...reading,parts};
  const ambiguous=parts.find(part=>part.choices.length>0);
  const enter=!disabled && !locked && ambiguous ? 'choose' :
    !disabled && !locked && mayEnter(selected) &&
    !parts.some(part=>part.action==='undoLast'&&!part.values.change?.onDevice) ? 'apply' : 'focus';
  return {rows,selected,marks,button,disabled,ambiguous,locked,canEnter:enter==='apply',enter};
}

/** Mark offsets refer to the original line, not just the text of this part. */
export function replaceWord(line:string,part:Part,field:string,words:string) {
  const mark=part.marks.find(item=>item.field===field);
  if (!mark) return line.slice(0,part.end)+' '+words+line.slice(part.end);
  return line.slice(0,mark.start)+words+line.slice(mark.end);
}

export interface WordOption {label:string;words:string;selected:boolean}
export function wordOptions(part:Part,field:string,input:ReadInput):WordOption[] {
  const {known}=input;
  const current=Reflect.get(part.values,field);
  if (field==='account') {
    if (!known.money?.enabled || known.money.locked) return [];
    return (known.accounts ?? []).map(account=>({label:account.label,words:account.label,selected:current?.id===account.id}));
  }
  if (field==='minutes') return [15,25,45,60].map(n=>({label:n+' min',words:n+' min',selected:current===n}));
  if (field==='date') {
    const today=dateOf(input.clock,input.zone);
    const past=['spend','income','timeStudied'].includes(part.action);
    return [0,1,2,3,4].map(i=>{
      const date=addDays(today,past?-i:i);
      const label=first(labelDay(input,date));
      return {label,words:label.toLowerCase(),selected:current===date};
    });
  }
  const matches=part.choices.filter(choice=>choice.field===field);
  const names=matches.length ? matches.map(choice=>choice.label) :
    field==='path' ? (known.paths ?? []).flatMap(path=>[path.title,...(path.steps ?? []).map(step=>step.title)]) :
    field==='block' ? (known.blocks ?? []).map(block=>block.title) :
    field==='task' ? (known.tasks ?? []).map(task=>task.title) : [];
  return names.map(label=>({label,words:label,selected:(current?.step?.title ?? current?.title)===label}));
}

// Leave a row for “Pick another” when the current page cannot fit all the choices.
export function choicePage(options:readonly WordOption[],offset=0) {
  const start=offset>=options.length || offset<0 ? 0 : offset;
  const more=options.length-start>5;
  const visible=options.slice(start,start+(more ? 4 : 5));
  return {visible,next:more ? start+4 : undefined};
}

export function whichOne(reading:Reading,part:Part,input:PreviewInput) {
  const choices=part.choices.slice(0,4).map(choice=>{
    const value=choice.value;
    let detail='';
    if (value && typeof value==='object') {
      if ('startsAt' in value && typeof value.startsAt==='string') detail=when(input,value.startsAt,true);
      else if ('due' in value && typeof value.due==='string') detail=first(labelDay(input,value.due));
      else if ('step' in value && value.step && 'title' in value && typeof value.title==='string') detail=value.title;
    }
    return {...choice,detail};
  });
  return {title:'“'+first(reading.line.trim())+'”. Which one?',choices,
    neither:part.choices.length===2?'Neither, keep it as a note':'None of them, keep it as a note'};
}

export function chooseOne(reading:Reading,part:Part,choice:Choice):Reading {
  const selected=part.choices.find(c=>c.field===choice.field && c.value===choice.value);
  if (!selected) return reading;
  // Use the candidate that was read, including its own date, time or destination.
  const target=part.action==='open' && selected.field==='path' ? pathPlace(selected.value as PathValue) :
    part.action==='open' && selected.field==='place' ? selected.value as PlaceValue : undefined;
  const slot=selected.field==='block' && (part.action==='taskAdd' || part.action==='blockAdd') ||
    selected.field==='place' ? {} : {[selected.field]:selected.value};
  return {...reading,parts:reading.parts.map(item=>item===part ? {
    ...item,values:{...item.values,...slot,...selected.timing,...target},
    choices:item.choices.filter(c=>c.field!==choice.field),asks:item.asks.filter(key=>key!==choice.field),
  } as Part : item)};
}

/** A suggestion, never a booking. No usable planner snapshot means no offer. */
export function tomorrowInstead(part:Part<'timerStart'>,input:PreviewInput,planner:PlannerAvailability|null) {
  const {minutes,path}=part.values;
  if (!planner || !minutes || minutes<1 || minutes>480 || planner.timeZone!==input.zone) return;
  const today=dateOf(input.clock,input.zone);
  const from=addDays(today,1),through=addDays(today,7);
  if (planner.from>from || planner.through<through) return;
  const result=findFreeTime({...planner,from,through},minutes);
  if (result.status!=='available') return result.status==='full' ? {title:'No room this week'} : undefined;
  const {placement}=result;
  const {date,start,end}=placement;
  const at=when(input,start);
  const title=date===from ? 'Find '+length(minutes,{in:'sentence'})+' tomorrow instead' :
    'Tomorrow is full. '+first(labelDay(input,date))+' at '+at+'?';
  const name=path?.step?.title ?? path?.title ?? 'Focus';
  return {title,placement,field:{tone:'marigold-pale',title:at,button:'Add it',
    detail:name+', '+labelDay(input,date)+' until '+when(input,end)} satisfies PartWords};
}
