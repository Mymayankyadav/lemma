import type {Action} from '../../../src/actions';
import type {KnownNames} from '../../../src/actions/types';

export const known: KnownNames = {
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
const days = ['Monday','Tuesday','Friday','Sunday'];
/** Each group has 16 English examples followed by four with Hindi words. */
export const lines = {
  open: phrases(['_','open _','show my _','take me to _','_ kholo'],paths),
  openAddress: phrases(['_.example','https://_.example','http://_.example/a','https://_.example/p?q=x','https://_.example/kholo'],places),
  searchLemma: phrases(['find _','search my _','look for _','search lemma for _','_ dhundo'],phrasesToKeep),
  searchWeb: phrases(['google _','search the web for _','look up _','_ on the web','_ google karo'],phrasesToKeep),
  note: phrases(['note _','jot down _','note to self _','/note _','_ likh lo'],phrasesToKeep),
  thought: phrases(['later: _','park this: _','thought _','park a thought _','_ baad mein sochna'],phrasesToKeep),
  taskAdd: phrases(['buy graph paper _','remind me at 5 to call home _','finish problem 4 _ 30 min high','/task order notebooks _','print the list _ karna hai'],days),
  taskDone: phrases(['_ done','finished _','_ completed','tick off _','_ ho gaya'],tasks),
  taskMove: phrases(['_ to thursday','move _ to Friday','postpone _ to tomorrow','_ moved to Monday','_ kal shift karo'],tasks),
  taskRemove: phrases(['delete the task _','remove task _','trash _','remove the task _','_ hata do'],tasks),
  blockAdd: phrases(['dentist _ at 4','block 2 hours for analysis _','appointment _ noon','gym _ 17:15','_ shaam 6 baje gym'],days),
  blockMove: phrases(['_ moved to 8','move _ to 9','push _ to tomorrow','reschedule _ to Thursday','_ kal shift karo'],blocks),
  blockRemove: phrases(['cancel _','delete the _','drop _','_ is off','_ cancel karo'],blocks),
  deadlineAdd: phrases(['topology exam on _','assignment 4 due _','last date for the report _','deadline for project _','parso ka test _'],days),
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
