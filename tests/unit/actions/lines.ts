import {textSizeLines,dayNightLines,undoLastLines} from './lookLines';
import {taskEveryLines,tasksLateLines} from './taskLines';
import type {Action} from '../../../src/actions';
import type {KnownNames} from '../../../src/actions/types';

export const known: KnownNames = {
  money:{enabled:true,locked:false,supplies:true},
  accounts:[{id:'a1',label:'Cash',kind:'cash'}],
  bills:['Electricity','Rent','Internet','Water','Mobile','Library','Bus','College'].map((label,i) =>
    ({id:'bill'+i,label,dueOn:'2026-12-24',version:1})),
  supplies:['Milk','Rice','Soap','Tea','Bread','Apples','Pears','Eggs'].map((label,i) => ({id:'s'+i,label})),
  timer:{id:'running1',version:1,status:'running',title:'Morning study'},
  paths: [{id:'p1', slug:'topology', title:'Topology', steps:[
    {title:'Compactness', code:'c1'}, {title:'Compact maps',code:'c2'}, {title:'Diagonalization',code:'d1'},
  ]}, {id:'p2',slug:'analysis',title:'Analysis'}],
  tasks:['Buy graph paper','Problem set 6','Reading notes','Library books'].map((title,i) =>
    ({title,id:'t'+i,version:3,due:'2026-12-25'})),
  blocks:['Topology seminar','Dinner with friends','Gym','Project meeting'].map((title,i) =>
    ({title,id:'b'+i,version:2,startsAt:'2026-12-25T14:30:00Z', endsAt:'2026-12-25T15:30:00Z'})),
  places:[{title:'Calendar',to:'/calendar'},{title:'Tasks',to:'/tasks'}],
};

function phrases(templates: string[], names: string[]) {
  return templates.flatMap(t => names.map(n => t.replace('_',n)));
}
const paths = ['Topology','Analysis','Compactness','Diagonalization'];
const tasks = ['graph paper','problem set 6','reading notes','library books'];
const blocks = ['seminar','dinner','gym','project meeting'];
const phrasesToKeep = ['the first argument','two examples','questions for the group','a graph on five vertices'];
const places = ['proofs','groups','finite','fields'];
const bills = known.bills!.map(b => b.label);
const supplies = known.supplies!.map(b => b.label);
const timerPhrases = (verbs:string[],hindi:string) => [
  ...phrases(['_','please _'],verbs.flatMap(verb => [' timer',' my timer',' the timer'].map(end => verb+end))).slice(0,16),
  hindi, 'mera '+hindi, 'please '+hindi, 'mera '+hindi+' please',
];
const days = ['Monday','Tuesday','Friday','Sunday'];
export const briefLengthLines = [
  ...phrases(['_', 'Please _', '_ please', 'Please, _'],['shorter tomorrow','three lines','3 lines','longer again']),
  'teen lines','kal chhota','phir lamba','phir se lamba',
];
export const aimLines = [
  'Finish diagonalization','One proof, slowly','Catch up on cards','The problem set',
  'Read chapter 2','A quiet day','Understand the last example','See why the lemma needs a closed set',
  'Try the construction before checking the hint','One clear idea','Practice the first part',
  'Write the proof, then read it aloud','Bring my notes together','Finish the seminar slides',
  'Keep the afternoon free','Take a walk and read outside',
  'Aaj ek proof','Dheere se padhna','Aaj revision karna hai','Bas do sawaal',
];

/** Each natural-language group has 16 English examples followed by four with Hindi words. */
export const lines = {
  studyTime:[
    'how much did I study this week','how much did I study?','study time','my study time','time studied this week',
    'how much have I studied','study time in the last seven days','how much time did I study this week',
    ...phrases(['time on _ this week','study time for _ this week'],paths),
    'is hafte kitni padhai ki','iss hafte kitna padha','padhai ka time','kitna padha',
  ],
  freeTime:[
    'when am I free','when am I free tomorrow','free time','free today',
    ...phrases(['free until _','when am I free _','free time through _'],days),
    'aaj kab free hoon','kal kab free hoon','aaj free time kab hai','kal free time kab hai',
  ],
  spent:phrases(['how much on _ this month','how much did I spend on _ this month','spent on _ this month',
    'spending on _ this month','is mahine _ par kitna kharch hua'],['chai','auto','lunch','graph paper']),
  open: phrases(['_','open _','show my _','take me to _','_ kholo'],paths),
  openAddress: phrases(['_.example','https://_.example','http://_.example/a','https://_.example/p?q=x','https://_.example/kholo'],places),
  searchLemma: phrases(['find _','search my _','look for _','search lemma for _','_ dhundo'],phrasesToKeep),
  searchWeb: phrases(['google _','search the web for _','look up _','_ on the web','_ google karo'],phrasesToKeep),
  // Sums keep the existing calculator grammar. The final four use Indian digit grouping.
  sum: ['12% of 2400','15 * 24','2 + 3 × (4 − 1)','sqrt(16) + 2^3','max(1, 2, 3)','20 / 4',
    '5 km in miles','2 ounces in grams','32°F in Celsius','1h 20min in minutes','3 kg in grams',
    'days until 12 jan','days between 2024-02-28 and 2024-03-01','weeks since 2026-11-24',
    '3 days after 2026-12-31','2026-12-23','10% of 1,20,000','1,50,000 + 25','2,00,000 / 4','3,80,000 - 5,000'],
  note: phrases(['note _','jot down _','note to self _','/note _','_ likh lo'],phrasesToKeep),
  thought: phrases(['later: _','park this: _','thought _','park a thought _','_ baad mein sochna'],phrasesToKeep),
  owes:phrases(['_ owes 400','i owe _ 150','_ owes me ₹750','_ owes 42.50','_ se 350 lene hain'],['arjun','meera','nidhi','neel']),
  balance:phrases(['bank has _','cash has _','wallet has _','card has _','cash mein _ hai'],['22,720','150','₹40','14.75']),
  textSize:textSizeLines,dayNight:dayNightLines,undoLast:undoLastLines,
  taskEvery:taskEveryLines,
  tasksLate:tasksLateLines,
  taskAdd: phrases(['buy graph paper _','remind me at 5 to call home _','finish problem 4 _ 30 min high','/task order notebooks _','print the list _ karna hai'],days),
  taskDone: phrases(['_ done','finished _','_ completed','tick off _','_ ho gaya'],tasks),
  taskMove: phrases(['_ to thursday','move _ to Friday','postpone _ to tomorrow','_ moved to Monday','_ kal shift karo'],tasks),
  taskRemove: phrases(['delete the task _','remove task _','trash _','remove the task _','_ hata do'],tasks),
  blockAdd: phrases(['dentist _ at 4','block 2 hours for analysis _','appointment _ noon','gym _ 17:15','_ shaam 6 baje gym'],days),
  blockMove: phrases(['_ moved to 8','move _ to 9','push _ to tomorrow','reschedule _ to Thursday','_ kal shift karo'],blocks),
  blockRemove: phrases(['cancel _','delete the _','drop _','_ is off','_ cancel karo'],blocks),
  deadlineAdd: phrases(['topology exam on _','assignment 4 due _','last date for the report _','deadline for project _','parso ka test _'],days),
  spend: phrases(['chai _ cash','auto _','spent _ on tea','coffee _ cash','chai _ cash diya'],['40','1,240','1.2k','forty']),
  income: phrases(['got _ from dad','received _','income _','salary _','_ mila'],['40','1,240','1.2k','forty']),
  billPaid: [...phrases(['_ paid','_ paid today'],bills),...phrases(['_ bhar diya'],bills.slice(0,4))],
  buy: [...phrases(['buy _','get _'],supplies),...phrases(['lana _'],supplies.slice(0,4))],
  timerStart: phrases(['25 min on _','45 _','/timer 50 _','focus for an hour on _','25 min on _ abhi'],paths),
  timerPause: [...phrases(['_','please _'],['pause','pause timer','pause my timer','pause the timer','hold','hold timer','hold my timer','hold the timer']),
    'timer roko','mera timer roko','please timer roko','mera timer roko please'],
  timerResume: timerPhrases(['resume','continue','go on'],'timer chalao'),
  timerStop: timerPhrases(['stop','finish','end'],'timer band karo'),
  timeStudied: phrases(['studied _ 40 min yesterday','studied _ 45 min','I studied _ 20 min','read for 35 min on _','padhai ki _ 30 min kal'],paths),
  quiz: phrases(['quiz me on _','quiz me _','quiz on _','quiz _','quiz _ karo'],paths),
  teach: phrases(['teach me _','teach _','teach me the _','teach my _','teach _ sikhao'],paths),
  review: phrases(['review _','/review _','review my _','review the _','review _ karo'],paths),
  quietMinute: [...phrases(['_quiet minute','_a quiet minute','_one quiet minute'],['','start ','take ','open ','show me ','please ']).slice(0,16),
    'ek quiet minute','start ek quiet minute','take ek quiet minute','please ek quiet minute'],
  morningLength: briefLengthLines,
  // The two explicit task and calendar commands from aimLines are checked
  // separately as alternative aims. Keep twenty primary readings here too.
  todayAim: [...aimLines.slice(0,14),'An uninterrupted study session','Take a walk and read outside',
    'Aaj ek proof','Dheere se padhna','Padhai pe dhyan','Bas do sawaal'],
  todayLimit: phrases(['I only have _ hours','I have _ minutes today','_ hours is all','I have _ hours today','I only have _ ghante'],['one','two','three','four']),
  takeTodayOff: [...phrases(['_','please _','_ please'],['take today off','take the day off today','make today a rest day','mark today as a rest day','set today as a rest day']),
    'please, take today off','aaj rest day rakho','aaj rest day karo','aaj chhutti lo','aaj chhutti rakho'],
  quietUntil: phrases(['quiet for _ hours','quiet till _','quiet until _ pm','quiet for _ minutes','quiet for _ ghante'],['one','two','three','four']),
} satisfies Record<Action,string[]>;

export const negativeLines = [
  '40 min chai','under 1500','milk tea','may be friday','the seminar was good',
  'pay the phone bill','order pizza','grant access','give access to mail','delete my account',
  'delete file','delete my path','show my PIN','send money','transfer cash',
  'not done yet','move unicorn to tomorrow','cancel unicorn','unicorn ho gaya','not a task',
  'tomorrow','next Tuesday','yesterday','jan 12','noon',
  'bread and butter','before the rain','many friends','no time','for a while',
  'compact in Hausdorff','lecture notes','how are you','when was the seminar','what is topology?',
  'why does it work','who is next','which day','where did it go','late?',
  'strictly below 500','less than 90','milk below 100','minimum age','100k',
  'data set 6','theorem 2','chapter 4 exercise 10','2 notebooks','2019 report',
  'weekly chart','last three months','graphs and trees','sunset','a short break',
  'kya hua','kal ki baat','thoda aur','sab theek','abhi nahi',
];
