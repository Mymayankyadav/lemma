import {parsedAction,type ReadContext} from './types';
import {addDays,readDay} from './words';

export type Question =
  | {kind:'studyTime';query:string;subject?:string}
  | {kind:'freeTime';query:string;from:string;through:string}
  | {kind:'spent';query:string;what:string};
export type QuestionKind=Question['kind'];
export const questionKinds=['studyTime','freeTime','spent'] as const;

const plain=(query:string)=>query.trim().replace(/\?$/,'').replace(/\s+/g,' ').trim();
function study(query:string):Question|null {
  if (/^(?:how much (?:time )?(?:did I study|have I studied)|(?:my )?study time|time studied)(?: (?:this week|in the last (?:7|seven) days))?$/i.test(query) ||
      /^(?:is hafte |iss hafte )?(?:kitni padhai ki|kitna padha|padhai ka time)$/i.test(query)) return {kind:'studyTime',query};
  const subject=/^(?:time on|study time (?:on|for)|time spent on) ([\p{L}\p{M}][\p{L}\p{M} '&-]{0,70}?) this week$/iu.exec(query)?.[1];
  return subject ? {kind:'studyTime',query,subject}:null;
}
function free(query:string,c:Pick<ReadContext,'today'|'clock'>):Question|null {
  const hindi=/^(aaj|kal) (?:kab free (?:hoon|hu)|free time kab hai)$/i.exec(query);
  const english=/^(?:when am I free|when is my free time|free time|free)(?: (until |through )?(today|tomorrow|Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday))?$/i.exec(query);
  if (!hindi && (!english || /^free$/i.test(query))) return null;
  const day=hindi?.[1]??english?.[2];
  const through=day?readDay(day,c)?.value:c.today;
  if (!through || through<c.today || through>addDays(c.today,7)) return null;
  return {kind:'freeTime',query,from:english?.[1]?c.today:through,through};
}
export function moneyQuestion(line:string):boolean {
  return !!spentOn(plain(line));
}
function spentOn(query:string):Question|null {
  const what=/^(?:how much(?: did I spend| have I spent)?|spent|spending) on (.+?) this month$/i.exec(query)?.[1]
    ?? /^is mahine (.+?) (?:par|pe) kitna kharch hua$/i.exec(query)?.[1];
  return what && what.length<=80 ? {kind:'spent',query,what}:null;
}

/** Only an explicit question gets the local answer panel. No title, numbered
 * line or fragment enters the registry as a write or a remote search. */
export function questionOf(line:string,c:Pick<ReadContext,'today'|'clock'>) {
  const query=plain(line);
  if (!query || query.length>200) return null;
  const question=study(query)??free(query,c)??spentOn(query);
  return question && {...question,query:line.trim()};
}

function question(kind:QuestionKind,name:string,example:string) {
  return parsedAction<{question:Question}>({
    name,area:kind==='spent'?'money':'search',says:[example],
    class:'runs',undo:'none',offline:'works',leaves:'nothing',
    parse(line,c) {
      const parsed=questionOf(line,c);
      return parsed?.kind===kind && (kind!=='spent'||c.known.money?.enabled) ? {values:{question:parsed}} : null;
    },
    needs:[{field:'question',slot:'text',ask:'What are you looking for?'}],
    button:()=> 'Show',touches:()=>null,tells:values=>values.question.query,
    async check(values,ctx) {
      return values.question.kind===kind && ctx.showAnswer ? {ok:true}:{ok:false,why:'not-allowed',says:'Open this in the bar.'};
    },
    async run({question},ctx) {
      ctx.assertCurrent();
      ctx.showAnswer!(question);
      return {message:question.query,undo:null};
    },
  });
}
export const studyTime=question('studyTime','Study time','how much did I study this week');
export const freeTime=question('freeTime','Free time','when am I free tomorrow');
export const spent=question('spent','Spending','how much on chai this month');
