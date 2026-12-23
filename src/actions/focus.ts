import {lineOn} from '../ui/line/flag';
import {instantInZone} from '../features/calendar/block-sheet/blockTime';
import {clock,length} from '../ui/line/words';
import {checkPath} from './open';
import {parsedAction, type KnownNames, type PathValue, type ReadContext, type RunContext} from './types';
import {matchNames,readDay,readLength} from './words';

type Timer = NonNullable<KnownNames['timer']>;
type Focus = {path:PathValue|null; minutes:number; date:string; timer?:Timer|null};
const scope = (path:PathValue|null) => path ? {projectId:path.id,subjectId:path.subjectId,checkpointId:path.step?.id} : {};
const refresh = (c:RunContext) => c.invalidate?.(['study-entries','active-study-entry','home']);
const name = (path:PathValue|null) => path?.step?.title ?? path?.title ?? 'Focus';
const stale = {ok:false,why:'changed',says:'The timer changed.'} as const;

function focusWords(text:string,c:ReadContext,studied:boolean) {
  const prefix = studied ? /^(?:i studied|studied|read for|padhai ki)\s+/i : /^(?:\/?timer|focus|start a timer)(?: for)?\s+/i;
  const cue = prefix.exec(text);
  if (studied && !cue) return null;
  const day = studied ? readDay(text,c,undefined,'past') : null;
  const stated = readLength(text);
  const bare = !stated && /\b(\d{1,3})\b/.exec(text);
  const duration = stated ?? (bare ? {value:Number(bare[1]),start:bare.index,end:bare.index+bare[1].length} : null);
  if (!duration) return null;
  const marks = [{field:'minutes',start:duration.start,end:duration.end}];
  if (day) marks.push({field:'date',start:day.start,end:day.end});
  let rest = text;
  for (const m of marks) rest = rest.slice(0,m.start)+' '.repeat(m.end-m.start)+rest.slice(m.end);
  const query = rest.replace(prefix,'').trim().replace(/^(?:on|for)\s+|\s+(?:now|abhi)$/gi,'').trim();
  const paths = query ? matchNames(query,'path',c) : [];
  if (query && !paths.length) return null;
  if (!stated && !cue && !paths.length && !/^\d{1,3}$/.test(text)) return null;
  if (query) marks.push({field:'path',start:text.indexOf(query),end:text.indexOf(query)+query.length});
  const path = paths.length ? paths[0].value as PathValue : null;
  return {values:{minutes:duration.value,path,date:day?.value ?? c.today,timer:studied ? null : c.known.timer},marks,
    choices:paths.length > 1 ? paths : [],assumed:studied && !day ? ['date'] : []};
}

export const timerStart = parsedAction<Focus>({
  name:'Start a timer',area:'timer',says:['25 min','25 min on diagonalization'],class:'one-yes',undo:'tested',leaves:'account',offline:'works',
  parse:(line,c) => focusWords(line,c,false),
  needs:[{field:'minutes',slot:'minutes',ask:'How long?'}],
  touches:() => 'timer',button:v => v.timer ? 'Start this instead' : 'Start',
  tells:v => length(v.minutes)+(v.path ? ' on '+name(v.path) : ''),
  async check(v,c) {
    if (!Number.isInteger(v.minutes) || v.minutes < 1 || v.minutes > 480) return {ok:false,why:'not-allowed',says:'Up to 8 hours at a time.'};
    if (v.timer && !c.confirmed) return {ok:false,why:'busy',says:'Another timer is running.'};
    if (c.online === false) return {ok:true};
    return await checkPath(v.path) ?? {ok:true};
  },
  async run(v,c) {
    if(lineOn()&&(c.online===false||v.timer)){
      const {startLocal,localTimer}=await import('./localTimer');
      c.assertCurrent();
      if(c.online===false||await localTimer())return startLocal(v.minutes,name(v.path),scope(v.path),c,v.timer);
    }
    const {startTimer} = await import('../features/search/commands/startTimer');
    if (v.timer) {
      const study = (await import('../data/study')).getStudyApi();
      const active = await study.activeStudyEntry();
      c.assertCurrent();
      if (!c.confirmed || active?.id !== v.timer.id || active.version !== v.timer.version) throw Error('The timer changed.');
      await study.saveStudyEntry(active.id,active.version);
    }
    c.assertCurrent();
    const result = await startTimer({invocationId:c.operationId,minutes:v.minutes,intent:name(v.path),links:scope(v.path),assertCurrent:c.assertCurrent});
    const timer = result.kind === 'uncertain' ? await result.check() : result;
    if (timer.kind !== 'started') throw Error('Check the current timer.');
    refresh(c);
    return {message:length(v.minutes)+(v.path ? ' on '+name(v.path) : ''),undo:async () => {await timer.undo();refresh(c);}};
  },
});

function control(command:'pause'|'resume'|'stop',cue:RegExp,label:string) {
  return parsedAction<{timer:Timer}>({
    name:label,area:'timer',says:[label],class:command === 'stop' ? 'own-yes' : 'one-yes',
    undo:command === 'stop' ? 'none' : 'tested',leaves:'account',offline:'works',touches:() => 'timer',button:() => label,tells:v => v.timer.title,
    parse:(text,c) => cue.test(text.replace(/^please\s+|\s+please$/gi,'')) ? {values:{timer:c.known.timer ?? undefined}} : null,
    needs:[{field:'timer',slot:'text',ask:'Which timer?'}],
    async check({timer},c) {
      const local=lineOn()?await (await import('./localTimer')).localTimer():null;
      if(!local&&c.online===false)return {ok:false,why:'offline',says:'This needs a connection.'};
      const current = local??await (await import('../data/study')).getStudyApi().activeStudyEntry();
      return current?.id === timer.id && current.version === timer.version &&
        (command === 'stop' || current.status === (command === 'pause' ? 'running' : 'paused')) ? {ok:true} : stale;
    },
    async run({timer},c) {
      if(lineOn()){
        const {localTimer,controlLocal}=await import('./localTimer');
        const active=await localTimer();
        c.assertCurrent();
        if(active)return controlLocal(timer,command,c);
        if(c.online===false)throw Error('This needs a connection.');
      }
      const api = (await import('../data/study')).getStudyApi();
      c.assertCurrent();
      const {id,version} = timer;
      if (command === 'stop') {
        const {record,actionNo} = await api.saveStudyEntry(id,version);
        const ms = record.intervals.reduce((sum,i) => sum+(i.kind === 'focus' && i.end ? Date.parse(i.end)-Date.parse(i.start) : 0),0);
        refresh(c);
        return {message:length(Math.round(ms/60_000))+' saved',actionNo,undo:null};
      }
      const pause = command === 'pause';
      const {record,actionNo} = await (pause ? api.pauseStudyEntry(id,version) : api.resumeStudyEntry(id,version));
      refresh(c);
      return {message:pause ? 'Paused at '+clock(c.now?.() ?? new Date(),{in:'list',zone:c.zone}) : 'Going on',actionNo,
        undo:async () => {
          await (pause ? api.resumeStudyEntry(id,record.version) : api.pauseStudyEntry(id,record.version));
          refresh(c);
        }};
    },
  });
}
export const timerPause = control('pause',/^(?:pause|hold)(?: (?:the |my )?timer)?$|^(?:mera )?timer roko$/i,'Pause');
export const timerResume = control('resume',/^(?:resume|go on|continue)(?: (?:the |my )?timer)?$|^(?:mera )?timer chalao$/i,'Go on');
export const timerStop = control('stop',/^(?:stop|end|finish)(?: the| my)? timer$|^(?:mera )?timer band karo$/i,'Stop');

export const timeStudied = parsedAction<Focus>({
  name:'Log study time', area:'study',says:['studied analysis 40 min yesterday'],class:'one-yes',undo:'tested',leaves:'account',offline:'waits',
  parse:(line,c) => focusWords(line,c,true),
  needs:[{field:'minutes',slot:'minutes',ask:'How long?'},{field:'date',slot:'date',ask:'Which day?'}],
  touches:() => null,button:() => 'Log it',tells:v => length(v.minutes)+' of '+name(v.path),
  async check(v) {
    if (!Number.isInteger(v.minutes) || v.minutes < 1) return {ok:false,why:'missing',says:'How long?'};
    return await checkPath(v.path) ?? {ok:true};
  },
  async run(v,c) {
    const study = (await import('../data/study')).getStudyApi();
    const limit = instantInZone(v.date+'T23:59',c.zone);
    if (!limit) throw Error('This time does not exist.');
    const end = Math.min(Date.parse(limit),c.waited?.at ?? (c.now?.() ?? new Date()).getTime());
    c.assertCurrent();
    const {record,actionNo} = await study.createManualStudyEntry({...scope(v.path),intent:name(v.path),
      ...(c.waited&&{operationId:c.operationId}),
      intervals:[{kind:'focus',start:new Date(end-v.minutes*60_000).toISOString(),end:new Date(end).toISOString()}]});
    refresh(c);
    return {message:length(v.minutes)+' of '+name(v.path),actionNo,undo:async () => {await study.voidStudyEntry(record.id,record.version);refresh(c);}};
  },
});
